import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from native_store import cold_move_manifest, durable_cold_copies, grouped_name_removal, relocate_cold_root as relocation_command
from native_store.cold_file_moves import ColdArtifactsError
from native_store.cold_move_manifest import (COLD_ARTIFACTS_MOVE_KIND, COLD_MANIFEST_NAME, LANE_HISTORY_MOVE_KIND, SERVED_PRUNE_MOVE_KIND,
                                             run_cold_folder_restore)
from native_store.cold_move_schedule import ColdMoveStoppedForWindowError
from native_store.cold_move_manifest import RELOCATED_FILES_LISTING_NAME, RELOCATION_IN_PROGRESS_NAME
from native_store.relocate_cold_root import main
from native_store.unit_ledger import BATCH_MINIMUM_FREE_BYTES
from native_store.verified_file_writes import sha256_hex
from support.cold_move_windows import FakeColdMoveSchedule, WindowAfterTheFirstCall, cold_root_with_free_bytes
from support.cold_root_relocation_fixture import (COPIED_PAYLOADS, HISTORY_FOLDER, LISTED_FOLDER, LISTED_PAYLOADS, ColdRootRelocationFixture)
from support.shared_lane_fixture import payload_of, write_file

HISTORY_BYTES, LISTED_BYTES = sum(map(len, COPIED_PAYLOADS.values())), sum(map(len, LISTED_PAYLOADS.values()))


def interrupted_removal():
    return patch.object(relocation_command, 'remove_name_groups', side_effect=OSError('the hard drive stopped answering'))


class RelocateColdRootTests(ColdRootRelocationFixture):
    def test_every_folder_moves_to_the_ssd_root_with_its_pointer_rewritten_and_the_hard_drive_root_removed(self):
        report = self.relocate()
        self.assertEqual([(result['folder'], result['state']) for result in report['results']],
                         [(HISTORY_FOLDER, 'relocated'), (LISTED_FOLDER, 'relocated')])
        self.assert_history_is_on_the_target()
        listing = json.loads((self.target_root / LISTED_FOLDER / RELOCATED_FILES_LISTING_NAME).read_bytes())
        self.assertEqual((listing['sourceFolder'], sorted((row[0], row[1], row[2]) for row in listing['files'])),
                         ((self.source_root / LISTED_FOLDER).as_posix(),
                          sorted((relative, len(payload), sha256_hex(payload)) for relative, payload in LISTED_PAYLOADS.items())))
        for relative, payload in LISTED_PAYLOADS.items():
            self.assertEqual((self.target_root / LISTED_FOLDER / relative).read_bytes(), payload)
        self.assertEqual(sorted(path.name for path in (self.target_root / LISTED_FOLDER).iterdir()), ['native-parity', RELOCATED_FILES_LISTING_NAME])
        self.assertFalse(self.source_root.exists())
        self.assertEqual(self.schedule.requested_drives, [self.target_root.drive.upper(), self.source_root.drive.upper()])

    def test_every_restore_tool_restores_from_the_rewritten_pointer(self):
        for move_kind in (LANE_HISTORY_MOVE_KIND, COLD_ARTIFACTS_MOVE_KIND, SERVED_PRUNE_MOVE_KIND):
            with self.subTest(move_kind=move_kind):
                self.tearDown_and_set_up_with(move_kind)
                self.relocate()
                run_cold_folder_restore(self.pointer, move_kind, lambda: None)
                for relative, payload in {**COPIED_PAYLOADS, 'actors/first-linked.bin': COPIED_PAYLOADS['actors/first.bin']}.items():
                    self.assertEqual((self.restore_folder / relative).read_bytes(), payload)

    def tearDown_and_set_up_with(self, move_kind):
        self.doCleanups()
        self.move_kind = move_kind
        self.setUp()

    def test_a_plan_reports_both_folders_and_writes_nothing(self):
        report = self.plan()
        self.assertEqual([(folder['folder'], folder['state'], folder['files'], folder['problemCount']) for folder in report['folders']],
                         [(HISTORY_FOLDER, 'to copy', 2, 0), (LISTED_FOLDER, 'to copy', 2, 0)])
        listing_bytes_bound = sum(len(relative.encode()) + 200 for relative in LISTED_PAYLOADS)
        self.assertEqual((report['bytesToCopy'], report['freeSpace']['bytesAlreadyOnColdRoot']),
                         (HISTORY_BYTES + LISTED_BYTES + len(self.pointer_bytes) + listing_bytes_bound, 0))
        self.assertEqual((self.target_root.exists(), self.pointer.read_bytes()), (False, self.pointer_bytes))
        self.assertEqual(main(['--from', str(self.source_root), '--to', str(self.target_root), '--pointer', str(self.pointer), '--plan']), 0)

    def test_a_copy_that_differs_from_its_manifest_refuses_only_its_folder_and_keeps_its_pointer_and_source(self):
        (self.source_root / HISTORY_FOLDER / 'world/second.bin').write_bytes(payload_of('flipped history file', 3000))
        report = self.relocate()
        self.assertEqual([(result['folder'], result['state']) for result in report['results']], [(HISTORY_FOLDER, 'refused'), (LISTED_FOLDER, 'relocated')])
        self.assertIn('not its pin', report['results'][0]['problems'][0])
        self.assertEqual((self.pointer.read_bytes(), (self.source_root / HISTORY_FOLDER / 'actors/first.bin').is_file()), (self.pointer_bytes, True))
        self.assertFalse((self.target_root / HISTORY_FOLDER / COLD_MANIFEST_NAME).exists())
        self.assertEqual(main(['--from', str(self.source_root), '--to', str(self.target_root), '--pointer', str(self.pointer)]), 1)

    def test_a_copy_that_reads_back_otherwise_refuses_its_folder_and_a_re_run_reuses_the_copies_that_read_back_right(self):
        disk_sha256 = durable_cold_copies.sha256_of_file_from_disk

        def misread_the_second_copy(path):
            if Path(path).is_relative_to(self.target_root) and Path(path).name == 'second.bin':
                return '0' * 64
            return disk_sha256(path)

        with patch.object(durable_cold_copies, 'sha256_of_file_from_disk', side_effect=misread_the_second_copy):
            report = self.relocate()
        self.assertEqual([result['state'] for result in report['results']], ['refused', 'relocated'])
        self.assertIn('reads back from disk as 0000', report['results'][0]['problems'][0])
        self.assertEqual(self.pointer.read_bytes(), self.pointer_bytes)
        report = self.relocate()
        self.assertEqual([(result['state'], result['reusedCopies']) for result in report['results']], [('relocated', 2)])
        self.assert_history_is_on_the_target()

    def test_a_window_that_starts_after_the_copies_keeps_the_pointer_and_a_re_run_reuses_every_verified_copy(self):
        window = WindowAfterTheFirstCall(self, relocation_command, 'cold_copies_of')
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'cold root relocation stopped before the window'):
            self.relocate()
        self.assertEqual((len(window.calls_made), self.pointer.read_bytes(), (self.source_root / HISTORY_FOLDER).is_dir()), (1, self.pointer_bytes, True))
        window.end()
        FakeColdMoveSchedule(self)
        self.assertEqual(self.plan()['freeSpace']['bytesAlreadyOnColdRoot'], HISTORY_BYTES)
        report = self.relocate()
        self.assertEqual([(result['state'], result['reusedCopies']) for result in report['results']], [('relocated', 2), ('relocated', 0)])
        self.assert_history_is_on_the_target()

    def test_a_re_run_after_a_window_stop_counts_the_copies_already_on_the_target_against_the_floor(self):
        window = WindowAfterTheFirstCall(self, relocation_command, 'cold_copies_of')
        with self.assertRaises(ColdMoveStoppedForWindowError):
            self.relocate()
        window.end()
        FakeColdMoveSchedule(self)
        cold_root_with_free_bytes(self, self.target_root, BATCH_MINIMUM_FREE_BYTES + LISTED_BYTES + 4000)
        self.assertFalse(self.plan()['freeSpace']['coldFloorRefusesTheMove'])
        self.assertEqual([result['state'] for result in self.relocate()['results']], ['relocated', 'relocated'])

    def test_a_window_that_starts_during_the_removal_stops_it_and_a_re_run_finishes_it(self):
        window = WindowAfterTheFirstCall(self, grouped_name_removal, 'remove_name_group')
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'cold root relocation stopped before the window'):
            self.relocate()
        self.assertEqual(len(window.calls_made), 1)
        self.assertEqual(sum(1 for path in (self.source_root / HISTORY_FOLDER).rglob('*') if path.is_file()), 2)
        window.end()
        FakeColdMoveSchedule(self)
        self.assertEqual([folder['state'] for folder in self.plan()['folders']], ['removal pending', 'to copy'])
        self.assertEqual([result['state'] for result in self.relocate()['results']], ['relocated', 'relocated'])
        self.assertFalse(self.source_root.exists())
        self.assert_history_is_on_the_target()

    def test_a_removal_stopped_after_each_commit_finishes_on_a_re_run_after_re_hashing_every_source_name_and_copy(self):
        with interrupted_removal():
            with self.assertRaisesRegex(OSError, 'the hard drive stopped answering'):
                self.relocate()
        self.assert_history_is_on_the_target()
        self.assertEqual([folder['state'] for folder in self.plan()['folders']], ['removal pending', 'to copy'])
        disk_reads, disk_sha256 = [], cold_move_manifest.sha256_of_file_from_disk

        def record_disk_read(path):
            disk_reads.append(Path(path))
            return disk_sha256(path)

        with patch.object(cold_move_manifest, 'sha256_of_file_from_disk', side_effect=record_disk_read):
            report = self.relocate()
        self.assertEqual([result['state'] for result in report['results']], ['relocated', 'relocated'])
        self.assertEqual(sorted(path.relative_to(self.source_root / HISTORY_FOLDER).as_posix() for path in disk_reads
                                if path.is_relative_to(self.source_root)), sorted(COPIED_PAYLOADS))
        self.assertEqual(sum(path.is_relative_to(self.target_root) for path in disk_reads), len(COPIED_PAYLOADS))
        self.assertFalse(self.source_root.exists())

    def test_a_pending_removal_keeps_a_source_name_whose_bytes_differ_from_its_copy(self):
        with interrupted_removal():
            with self.assertRaises(OSError):
                self.relocate()
        changed = self.source_root / HISTORY_FOLDER / 'world/second.bin'
        changed.write_bytes(payload_of('other bytes on the hard drive', 3000))
        report = self.relocate()
        self.assertEqual([result['state'] for result in report['results']], ['source names left', 'relocated'])
        self.assertIn('differs from its cold copy', report['results'][0]['sourceNamesLeft'][0])
        self.assertEqual((changed.is_file(), (self.source_root / HISTORY_FOLDER / COLD_MANIFEST_NAME).is_file()), (True, True))

    def test_a_pending_removal_keeps_a_source_manifest_that_differs_from_the_one_it_verified(self):
        with interrupted_removal():
            with self.assertRaises(OSError):
                self.relocate()
        source_manifest = self.source_root / HISTORY_FOLDER / COLD_MANIFEST_NAME
        source_manifest.write_bytes(source_manifest.read_bytes().replace(b'"schemaVersion": 3', b'"schemaVersion": 4'))
        report = self.relocate()
        self.assertEqual([result['state'] for result in report['results']], ['source names left', 'relocated'])
        self.assertIn('differs from the manifest this relocation verified, so it stays', report['results'][0]['sourceNamesLeft'][0])
        self.assertEqual([path.name for path in (self.source_root / HISTORY_FOLDER).rglob('*') if path.is_file()], [COLD_MANIFEST_NAME])

    def test_a_pending_removal_is_refused_while_the_target_manifest_differs_from_its_pointer(self):
        with interrupted_removal():
            with self.assertRaises(OSError):
                self.relocate()
        target_manifest = self.target_root / HISTORY_FOLDER / COLD_MANIFEST_NAME
        target_manifest.write_bytes(target_manifest.read_bytes().replace(b'"schemaVersion": 3', b'"schemaVersion": 4'))
        target_folder = (self.target_root / HISTORY_FOLDER).as_posix().replace('/', '.')
        with self.assertRaisesRegex(ColdArtifactsError, f'{target_folder} already exists and holds files this relocation did not write'):
            self.relocate()
        self.assertTrue((self.source_root / HISTORY_FOLDER / 'actors/first.bin').is_file())

    def test_a_target_listing_that_names_another_source_is_not_taken_as_this_folders_commit(self):
        write_file(self.target_root / LISTED_FOLDER / RELOCATED_FILES_LISTING_NAME,
                   json.dumps({'schemaVersion': 1, 'sourceFolder': 'E:/l2b-cold/main-checkout/artifacts-20261130', 'files': []}).encode())
        listed_folder = (self.target_root / LISTED_FOLDER).as_posix().replace('/', '.')
        with self.assertRaisesRegex(ColdArtifactsError, f'{listed_folder} already exists and holds files this relocation did not write'):
            self.relocate()
        self.assertTrue((self.source_root / LISTED_FOLDER / 'native-parity/run.log').is_file())

    def test_a_listing_from_an_earlier_relocation_is_never_copied_or_taken_for_this_commit(self):
        stale_listing = json.dumps({'schemaVersion': 1, 'sourceFolder': 'E:/l2b-cold/main-checkout/artifacts-20261130', 'files': []}).encode()
        write_file(self.source_root / LISTED_FOLDER / RELOCATED_FILES_LISTING_NAME, stale_listing)
        disk_sha256 = durable_cold_copies.sha256_of_file_from_disk

        def misread_the_proof_copy(path):
            if Path(path).is_relative_to(self.target_root) and Path(path).name == 'proof.json':
                return '0' * 64
            return disk_sha256(path)

        with patch.object(durable_cold_copies, 'sha256_of_file_from_disk', side_effect=misread_the_proof_copy):
            report = self.relocate()
        self.assertEqual([result['state'] for result in report['results']], ['relocated', 'refused'])
        self.assertEqual(((self.target_root / LISTED_FOLDER / RELOCATED_FILES_LISTING_NAME).exists(),
                          (self.source_root / LISTED_FOLDER / 'native-parity/research/proof.json').is_file()), (False, True))
        self.assertEqual([folder['state'] for folder in self.plan()['folders']], ['relocated', 'to copy'])
        report = self.relocate()
        self.assertEqual([result['state'] for result in report['results']], ['relocated', 'source names left'])
        self.assertIn('lists other names, sizes or hashes than', report['results'][1]['sourceNamesLeft'][0])
        self.assertEqual(json.loads((self.target_root / LISTED_FOLDER / RELOCATED_FILES_LISTING_NAME).read_bytes())['sourceFolder'],
                         (self.source_root / LISTED_FOLDER).as_posix())
        self.assertEqual([path.name for path in (self.source_root / LISTED_FOLDER).rglob('*') if path.is_file()], [RELOCATED_FILES_LISTING_NAME])

    def test_an_earlier_listing_that_lists_the_same_names_and_hashes_is_removed_with_its_folder(self):
        rows = [[relative, len(payload), sha256_hex(payload), 0] for relative, payload in LISTED_PAYLOADS.items()]
        write_file(self.source_root / LISTED_FOLDER / RELOCATED_FILES_LISTING_NAME,
                   json.dumps({'schemaVersion': 1, 'sourceFolder': 'E:/l2b-cold/main-checkout/artifacts-20261130', 'files': rows}).encode())
        self.assertEqual([result['state'] for result in self.relocate()['results']], ['relocated', 'relocated'])
        self.assertFalse(self.source_root.exists())

    def test_a_removal_of_a_listed_folder_stopped_after_its_commit_finishes_on_a_re_run(self):
        remove_name_groups = relocation_command.remove_name_groups

        def stop_in_the_listed_folder(groups, require_before_next_window):
            if any(file.path.is_relative_to(self.source_root / LISTED_FOLDER) for group in groups for file in group):
                raise OSError('the hard drive stopped answering')
            return remove_name_groups(groups, require_before_next_window)

        with patch.object(relocation_command, 'remove_name_groups', side_effect=stop_in_the_listed_folder):
            with self.assertRaises(OSError):
                self.relocate()
        self.assertEqual([folder['state'] for folder in self.plan()['folders']], ['relocated', 'removal pending'])
        self.assertEqual([result['state'] for result in self.relocate()['results']], ['relocated', 'relocated'])
        self.assertFalse(self.source_root.exists())

    def test_a_re_run_with_another_letter_case_of_the_source_root_still_removes_the_verified_source_manifest(self):
        with interrupted_removal():
            with self.assertRaises(OSError):
                self.relocate()
        report = relocation_command.relocate_cold_root(Path(str(self.source_root).upper()), self.target_root, [self.pointer])
        self.assertEqual([result['state'] for result in report['results']], ['relocated', 'relocated'])
        self.assertFalse(self.source_root.exists())

    def test_an_interrupted_marker_write_leaves_a_target_folder_a_re_run_still_resumes(self):
        write_file(self.target_root / HISTORY_FOLDER / f'{RELOCATION_IN_PROGRESS_NAME}.abc123.tmp', b'')
        self.assertEqual([result['state'] for result in self.relocate()['results']], ['relocated', 'relocated'])
        self.assertEqual(sorted(path.name for path in (self.target_root / HISTORY_FOLDER).iterdir()), ['actors', COLD_MANIFEST_NAME, 'world'])

    def test_a_finished_relocation_reports_a_pointer_whose_source_folder_is_gone_as_relocated(self):
        self.relocate()
        self.assertEqual([result['state'] for result in self.relocate()['results']], ['relocated'])
        self.assertEqual(main(['--from', str(self.source_root), '--to', str(self.target_root), '--pointer', str(self.pointer)]), 0)

    def test_the_in_progress_marker_lives_only_until_the_commit(self):
        window = WindowAfterTheFirstCall(self, relocation_command, 'cold_copies_of')
        with self.assertRaises(ColdMoveStoppedForWindowError):
            self.relocate()
        window.end()
        self.assertTrue((self.target_root / HISTORY_FOLDER / RELOCATION_IN_PROGRESS_NAME).is_file())
        FakeColdMoveSchedule(self)
        self.relocate()
        self.assertFalse(any(path.name == RELOCATION_IN_PROGRESS_NAME for path in self.target_root.rglob('*')))


if __name__ == '__main__':
    unittest.main()
