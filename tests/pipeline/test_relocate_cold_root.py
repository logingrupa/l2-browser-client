import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from native_store import durable_cold_copies, relocate_cold_root as relocation_command
from native_store.canonical_json import canonical_json_bytes
from native_store.cold_file_moves import ColdArtifactsError
from native_store.cold_move_manifest import COLD_MANIFEST_NAME, LANE_HISTORY_MOVE_KIND
from native_store.cold_move_schedule import ColdMoveStoppedForWindowError
from native_store.relocate_cold_root import RELOCATED_FILES_LISTING_NAME, planned_relocation, relocate_cold_root
from native_store.verified_file_writes import sha256_hex
from support.cold_move_windows import FakeColdMoveSchedule, WindowAfterTheFirstCall, cold_roots_allowed_on_the_ssd_drive_of
from support.shared_lane_fixture import payload_of, write_file

HISTORY_FOLDER = 'lane-checkout/history-2026-12-01'
LISTED_FOLDER = 'main-checkout/artifacts-20261130'
COPIED_PAYLOADS = {'actors/first.bin': payload_of('first history file', 5000), 'world/second.bin': payload_of('second history file', 3000)}
LINKED_NAME = 'actors/first-linked.bin'
LISTED_PAYLOADS = {'native-parity/research/proof.json': payload_of('pinned proof', 900), 'native-parity/run.log': payload_of('old log', 400)}
COPY_MODIFICATION_TIME_NS = 1_700_000_000_000_000_000


class RelocateColdRootTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        root = Path(temporary_directory.name).resolve()
        self.source_root, self.target_root = root / 'hard-drive-cold', root / 'ssd-cold'
        self.pointer = root / 'lane-checkout' / 'artifacts' / 'cold-moves' / 'history-2026-12-01.json'
        cold_roots_allowed_on_the_ssd_drive_of(self, self.target_root)
        self.schedule = FakeColdMoveSchedule(self)
        rows = []
        for relative, payload in COPIED_PAYLOADS.items():
            os.utime(write_file(self.source_root / HISTORY_FOLDER / relative, payload), ns=(COPY_MODIFICATION_TIME_NS, COPY_MODIFICATION_TIME_NS))
            rows.append([relative, len(payload), sha256_hex(payload), COPY_MODIFICATION_TIME_NS, None, 2 if relative == 'actors/first.bin' else 1, []])
        first = COPIED_PAYLOADS['actors/first.bin']
        rows.append([LINKED_NAME, len(first), sha256_hex(first), COPY_MODIFICATION_TIME_NS, 'actors/first.bin', 2, []])
        self.pointer_bytes = canonical_json_bytes({'schemaVersion': 3, 'moveKind': LANE_HISTORY_MOVE_KIND, 'sourceFolder': 'C:/lane-checkout/artifacts/lane-store',
                                                   'coldFolder': (self.source_root / HISTORY_FOLDER).as_posix(), 'files': rows})
        write_file(self.pointer, self.pointer_bytes)
        write_file(self.source_root / HISTORY_FOLDER / COLD_MANIFEST_NAME, self.pointer_bytes)
        for relative, payload in LISTED_PAYLOADS.items():
            write_file(self.source_root / LISTED_FOLDER / relative, payload)

    def relocate(self):
        return relocate_cold_root(self.source_root, self.target_root, [self.pointer])

    def assert_history_is_on_the_target(self):
        target_folder = self.target_root / HISTORY_FOLDER
        pointer_bytes = self.pointer.read_bytes()
        self.assertEqual((json.loads(pointer_bytes)['coldFolder'], (target_folder / COLD_MANIFEST_NAME).read_bytes()),
                         (target_folder.as_posix(), pointer_bytes))
        self.assertEqual(json.loads(pointer_bytes)['files'], json.loads(self.pointer_bytes)['files'])
        for relative, payload in COPIED_PAYLOADS.items():
            self.assertEqual(((target_folder / relative).read_bytes(), (target_folder / relative).stat().st_mtime_ns), (payload, COPY_MODIFICATION_TIME_NS))
        self.assertFalse((target_folder / LINKED_NAME).exists())

    def test_every_folder_moves_to_the_ssd_root_with_its_pointer_rewritten_and_the_hard_drive_root_removed(self):
        report = self.relocate()
        self.assertEqual([(result['folder'], result['state']) for result in report['results']],
                         [(HISTORY_FOLDER, 'relocated'), (LISTED_FOLDER, 'relocated')])
        self.assert_history_is_on_the_target()
        listing = json.loads((self.target_root / LISTED_FOLDER / RELOCATED_FILES_LISTING_NAME).read_bytes())
        self.assertEqual(sorted((row[0], row[1], row[2]) for row in listing['files']),
                         sorted((relative, len(payload), sha256_hex(payload)) for relative, payload in LISTED_PAYLOADS.items()))
        for relative, payload in LISTED_PAYLOADS.items():
            self.assertEqual((self.target_root / LISTED_FOLDER / relative).read_bytes(), payload)
        self.assertFalse(self.source_root.exists())
        self.assertEqual(self.schedule.requested_drives, [self.target_root.drive.upper()])

    def test_a_plan_reports_both_folders_and_writes_nothing(self):
        pointer_before = self.pointer.read_bytes()
        report = planned_relocation(self.source_root, self.target_root, [self.pointer])[1]
        self.assertEqual([(folder['folder'], folder['state'], folder['files'], folder['problemCount']) for folder in report['folders']],
                         [(HISTORY_FOLDER, 'to copy', 3, 0), (LISTED_FOLDER, 'to copy', 2, 0)])
        self.assertEqual(report['bytesToCopy'], sum(map(len, [*COPIED_PAYLOADS.values(), *LISTED_PAYLOADS.values()])) + len(self.pointer_bytes))
        self.assertEqual((self.target_root.exists(), self.pointer.read_bytes()), (False, pointer_before))

    def test_a_hard_drive_target_is_refused_before_the_schedule_is_read(self):
        with self.assertRaisesRegex(ColdArtifactsError, 'a cold root lives only on the SSDs'):
            relocate_cold_root(self.source_root, Path('Y:/l2b-cold'), [self.pointer])
        self.assertEqual(self.schedule.requested_drives, [])

    def test_a_copy_that_differs_from_its_manifest_refuses_only_its_folder_and_keeps_its_pointer_and_source(self):
        (self.source_root / HISTORY_FOLDER / 'world/second.bin').write_bytes(payload_of('flipped history file', 3000))
        report = self.relocate()
        self.assertEqual([(result['folder'], result['state']) for result in report['results']], [(HISTORY_FOLDER, 'refused'), (LISTED_FOLDER, 'relocated')])
        self.assertIn('hashes to', report['results'][0]['problems'][0])
        self.assertEqual((self.pointer.read_bytes(), (self.source_root / HISTORY_FOLDER / 'actors/first.bin').is_file()), (self.pointer_bytes, True))
        self.assertFalse((self.target_root / HISTORY_FOLDER / COLD_MANIFEST_NAME).exists())

    def test_a_copy_that_reads_back_from_the_ssd_otherwise_refuses_its_folder_and_a_re_run_reuses_the_copies_that_read_back_right(self):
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

    def test_a_manifest_folder_without_its_pointer_or_with_a_name_outside_its_manifest_is_refused_before_any_copy(self):
        with self.assertRaisesRegex(ColdArtifactsError, 'holds a cold manifest but no --pointer names it'):
            relocate_cold_root(self.source_root, self.target_root, [])
        write_file(self.source_root / HISTORY_FOLDER / 'actors/stray.bin', b'stray')
        with self.assertRaisesRegex(ColdArtifactsError, 'refused before any copy: .*stray.bin is not in its manifest'):
            self.relocate()
        self.assertFalse(self.target_root.exists())

    def test_a_pointer_that_differs_from_the_manifest_in_its_cold_folder_is_refused_before_any_copy(self):
        (self.source_root / HISTORY_FOLDER / COLD_MANIFEST_NAME).write_bytes(self.pointer_bytes.replace(b'"schemaVersion": 3', b'"schemaVersion": 3 '))
        with self.assertRaisesRegex(ColdArtifactsError, 'refused before any copy: .*cold-manifest.json differs from its pointer'):
            self.relocate()
        self.assertFalse(self.target_root.exists())

    def test_a_window_that_starts_after_the_copies_keeps_the_pointer_and_a_re_run_reuses_every_verified_copy(self):
        window = WindowAfterTheFirstCall(self, relocation_command, 'copied_rows')
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'cold root relocation stopped before the window'):
            self.relocate()
        self.assertEqual((len(window.calls_made), self.pointer.read_bytes(), (self.source_root / HISTORY_FOLDER).is_dir()), (1, self.pointer_bytes, True))
        window.end()
        FakeColdMoveSchedule(self)
        report = self.relocate()
        self.assertEqual([(result['state'], result['reusedCopies']) for result in report['results']], [('relocated', 2), ('relocated', 0)])
        self.assert_history_is_on_the_target()

    def test_a_removal_stopped_after_the_pointer_rewrite_finishes_on_a_re_run(self):
        with patch.object(relocation_command, 'remove_verified_source_names', side_effect=OSError('the hard drive stopped answering')):
            with self.assertRaisesRegex(OSError, 'the hard drive stopped answering'):
                self.relocate()
        self.assert_history_is_on_the_target()
        plan = planned_relocation(self.source_root, self.target_root, [self.pointer])[1]
        self.assertEqual([folder['state'] for folder in plan['folders']], ['removal pending', 'to copy'])
        report = self.relocate()
        self.assertEqual([result['state'] for result in report['results']], ['relocated', 'relocated'])
        self.assertFalse(self.source_root.exists())
        self.assert_history_is_on_the_target()

    def test_a_pending_removal_is_refused_while_the_target_manifest_differs_from_its_pointer(self):
        with patch.object(relocation_command, 'remove_verified_source_names', side_effect=OSError('the hard drive stopped answering')):
            with self.assertRaisesRegex(OSError, 'the hard drive stopped answering'):
                self.relocate()
        target_manifest = self.target_root / HISTORY_FOLDER / COLD_MANIFEST_NAME
        target_manifest.write_bytes(target_manifest.read_bytes().replace(b'"schemaVersion": 3', b'"schemaVersion": 4'))
        with self.assertRaisesRegex(ColdArtifactsError, 'refused before any copy: .*cold-manifest.json differs from its pointer'):
            self.relocate()
        self.assertTrue((self.source_root / HISTORY_FOLDER / 'actors/first.bin').is_file())


if __name__ == '__main__':
    unittest.main()
