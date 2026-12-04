import json
import os
from pathlib import Path
import shutil
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from native_store import (cold_file_moves, cold_move_schedule, cold_root_relocation_survey as relocation_survey,
                          relocate_cold_root as relocation_command)
from native_store.canonical_json import canonical_json_bytes
from native_store.cold_file_moves import ColdArtifactsError
from native_store.cold_move_manifest import COLD_MANIFEST_NAME, RELOCATED_FILES_LISTING_NAME, RELOCATION_IN_PROGRESS_NAME
from native_store.cold_move_schedule import ColdMoveStoppedForWindowError
from native_store.relocate_cold_root import main, planned_relocation, relocate_cold_root
from native_store.unit_ledger import BATCH_MINIMUM_FREE_BYTES
from support.cold_move_windows import ColdRootFillingAfterTheFirstCall, FakeColdMoveSchedule, WindowAfterTheFirstCall
from support.cold_root_relocation_fixture import (COPIED_PAYLOADS, COPY_MODIFICATION_TIME_NS, HISTORY_FOLDER, LISTED_FOLDER, LISTED_PAYLOADS,
                                                   ColdRootRelocationFixture, interrupted_removal_of)
from support.shared_lane_fixture import payload_of, write_file


def without_redirection_checks():
    return [patch.object(module, 'require_unredirected_location', side_effect=lambda location: location)
            for module in (cold_file_moves, relocation_survey)]


class RelocateColdRootInputTests(ColdRootRelocationFixture):
    def assert_refused(self, message, pointers=None):
        with self.assertRaisesRegex(ColdArtifactsError, message):
            self.relocate(pointers)
        self.assertTrue((self.source_root / HISTORY_FOLDER / 'actors/first.bin').is_file())

    def pointer_with_manifest(self, name, manifest, pointer_bytes=None):
        pointer_bytes = pointer_bytes or canonical_json_bytes(manifest)
        (self.source_root / HISTORY_FOLDER / COLD_MANIFEST_NAME).write_bytes(pointer_bytes)
        return write_file(self.root / 'other-checkout' / 'artifacts' / 'cold-moves' / name, pointer_bytes)

    def stop_after_the_first_copies(self):
        window = WindowAfterTheFirstCall(self, relocation_command, 'cold_copies_of')
        with self.assertRaises(ColdMoveStoppedForWindowError):
            self.relocate()
        window.end()
        FakeColdMoveSchedule(self)

    def test_a_manifest_row_whose_source_copy_is_missing_is_refused(self):
        (self.source_root / HISTORY_FOLDER / 'world/second.bin').unlink()
        self.assert_refused('second.bin is missing')

    def test_a_manifest_that_lists_a_name_twice_is_refused(self):
        twice = {**self.manifest, 'files': [*self.manifest['files'], self.manifest['files'][0]]}
        self.assert_refused('lists a name twice', [self.pointer_with_manifest('twice.json', twice)])

    def test_a_pointer_that_is_not_canonical_json_is_refused(self):
        loose = self.pointer_with_manifest('loose.json', self.manifest, json.dumps(self.manifest, indent=1).encode())
        self.assert_refused('is not the canonical JSON of its manifest', [loose])

    def test_a_relative_pointer_cold_folder_or_one_below_the_folder_level_is_refused(self):
        self.assert_refused('which is not a plain absolute path', [self.write_pointer('relative.json', HISTORY_FOLDER)])
        deeper = self.write_pointer('deeper.json', (self.source_root / HISTORY_FOLDER / 'deeper').as_posix())
        self.assert_refused('a <checkout>/<folder> of neither', [deeper])

    def test_listing_rows_without_a_sha256_text_or_with_a_negative_size_are_refused(self):
        with interrupted_removal_of(self.source_root / LISTED_FOLDER):
            with self.assertRaises(OSError):
                self.relocate()
        listing_path = self.target_root / LISTED_FOLDER / RELOCATED_FILES_LISTING_NAME
        listing = json.loads(listing_path.read_bytes())
        first = listing['files'][0]
        for broken_row in ([first[0], first[1], 'z' * 64, first[3]], [first[0], -1, first[2], first[3]]):
            with self.subTest(broken_row=broken_row):
                listing_path.write_bytes(json.dumps({**listing, 'files': [broken_row, *listing['files'][1:]]}).encode())
                with self.assertRaisesRegex(ColdArtifactsError, 'is not a relocated files listing'):
                    self.relocate()
                self.assertTrue((self.source_root / LISTED_FOLDER / 'native-parity/run.log').is_file())

    def test_a_source_manifest_that_names_another_cold_folder_stays_after_a_pending_removal(self):
        with interrupted_removal_of(self.source_root):
            with self.assertRaises(OSError):
                self.relocate()
        source_manifest = self.source_root / HISTORY_FOLDER / COLD_MANIFEST_NAME
        source_manifest.write_bytes(canonical_json_bytes({**self.manifest, 'coldFolder': (self.root / 'elsewhere' / 'a' / 'b').as_posix()}))
        report = self.relocate()
        self.assertIn('differs from the manifest this relocation verified, so it stays', report['results'][0]['sourceNamesLeft'][0])
        self.assertTrue(source_manifest.is_file())

    def test_a_plan_refuses_a_source_root_reached_through_a_junction(self):
        alias = self.junction(self.root / 'source-alias', self.source_root)
        with self.assertRaisesRegex(ColdArtifactsError, 'through a junction'):
            planned_relocation(alias, self.target_root, [self.pointer])

    def test_a_source_root_inside_the_target_root_or_a_relative_source_root_is_refused_before_any_schedule_is_read(self):
        with self.assertRaisesRegex(ColdArtifactsError, 'overlap'):
            relocate_cold_root(self.target_root / 'inside', self.target_root, [self.pointer])
        with self.assertRaisesRegex(ColdArtifactsError, 'the source cold root .* must be an absolute folder below a drive letter root'):
            relocate_cold_root(Path('hard-drive-cold'), self.target_root, [self.pointer])
        self.assertEqual(self.schedule.requested_drives, [])

    def test_a_target_root_below_an_alias_of_the_source_root_is_refused_by_identity(self):
        alias = self.junction(self.root / 'source-alias', self.source_root)
        replacements = without_redirection_checks()
        for replacement in replacements:
            replacement.start()
            self.addCleanup(replacement.stop)
        with self.assertRaisesRegex(ColdArtifactsError, 'overlap: .* is the same folder as a part of'):
            relocate_cold_root(self.source_root, alias / 'ssd', [self.pointer])
        self.assertFalse((self.source_root / 'ssd').exists())

    def test_a_same_size_target_copy_with_other_bytes_and_the_source_modification_time_is_copied_again(self):
        self.stop_after_the_first_copies()
        wrong = self.target_root / HISTORY_FOLDER / 'world/second.bin'
        wrong.write_bytes(payload_of('same size other bytes', 3000))
        os.utime(wrong, ns=(COPY_MODIFICATION_TIME_NS, COPY_MODIFICATION_TIME_NS))
        report = self.relocate()
        self.assertEqual([(result['state'], result['reusedCopies']) for result in report['results']], [('relocated', 1), ('relocated', 0)])
        self.assertEqual(wrong.read_bytes(), COPIED_PAYLOADS['world/second.bin'])

    def test_a_pending_removal_removes_temporary_files_a_hard_stop_left_in_the_target(self):
        with interrupted_removal_of(self.source_root):
            with self.assertRaises(OSError):
                self.relocate()
        leftover = write_file(self.target_root / HISTORY_FOLDER / 'actors/first.bin.zz98yy76.tmp', b'half')
        self.relocate()
        self.assertFalse(leftover.exists())

    def test_the_window_is_checked_before_each_leftover_is_removed(self):
        self.stop_after_the_first_copies()
        leftovers = [write_file(self.target_root / HISTORY_FOLDER / name, b'half') for name in ('actors/first.bin.aa.tmp', 'world/second.bin.bb.tmp')]
        self.schedule.stop()
        start_time = cold_move_schedule.current_time()
        window_start, removed = start_time.replace(year=start_time.year + 1), []
        unlink = Path.unlink

        def unlink_and_count(path, *arguments, **options):
            unlink(path, *arguments, **options)
            if path in leftovers:
                removed.append(path)

        FakeColdMoveSchedule(self, next_window_start=window_start)
        with patch.object(Path, 'unlink', autospec=True, side_effect=unlink_and_count), \
                patch.object(cold_move_schedule, 'current_time', side_effect=lambda: window_start if removed else start_time):
            with self.assertRaises(ColdMoveStoppedForWindowError):
                self.relocate()
        self.assertEqual(sum(leftover.exists() for leftover in leftovers), 1)

    def test_the_window_is_checked_before_the_marker_is_removed_after_a_commit(self):
        WindowAfterTheFirstCall(self, relocation_command, 'write_cold_manifest_and_pointer')
        with self.assertRaises(ColdMoveStoppedForWindowError):
            self.relocate()
        self.assertTrue((self.target_root / HISTORY_FOLDER / RELOCATION_IN_PROGRESS_NAME).is_file())

    def test_the_floor_is_checked_again_before_the_listing_is_written(self):
        shutil.rmtree(self.source_root / 'lane-checkout')
        ColdRootFillingAfterTheFirstCall(self, self.target_root, 10 ** 15, BATCH_MINIMUM_FREE_BYTES + 10, relocation_command, 'cold_copies_of')
        with self.assertRaisesRegex(ColdArtifactsError, 'the move stopped before writing more to the cold root'):
            self.relocate([])
        self.assertFalse((self.target_root / LISTED_FOLDER / RELOCATED_FILES_LISTING_NAME).exists())

    def test_a_plan_with_problems_exits_one(self):
        write_file(self.source_root / HISTORY_FOLDER / 'actors/stray.bin', b'stray')
        arguments = ['--from', str(self.source_root), '--to', str(self.target_root), '--pointer', str(self.pointer), '--plan']
        self.assertEqual(main(arguments), 1)

    def test_a_finished_relocation_whose_target_copy_has_another_size_is_refused(self):
        self.relocate()
        (self.target_root / HISTORY_FOLDER / 'world/second.bin').write_bytes(b'short')
        with self.assertRaisesRegex(ColdArtifactsError, 'second.bin is missing or has another size'):
            self.relocate()

    def test_empty_source_folders_are_recreated_on_the_target_and_listed_before_the_source_is_removed(self):
        for relative in ('native-parity/empty/inner', 'native-parity/research/blank'):
            (self.source_root / LISTED_FOLDER / relative).mkdir(parents=True)
        (self.source_root / HISTORY_FOLDER / 'unused').mkdir()
        self.assertEqual([result['state'] for result in self.relocate()['results']], ['relocated', 'relocated'])
        listing = json.loads((self.target_root / LISTED_FOLDER / RELOCATED_FILES_LISTING_NAME).read_bytes())
        self.assertEqual(listing['emptyDirectories'], ['native-parity/empty/inner', 'native-parity/research/blank'])
        self.assertTrue(all((self.target_root / folder).is_dir() for folder in (f'{LISTED_FOLDER}/native-parity/empty/inner',
                                                                                f'{LISTED_FOLDER}/native-parity/research/blank', f'{HISTORY_FOLDER}/unused')))
        self.assertFalse(self.source_root.exists())
        self.assertEqual(sorted(listing_row[0] for listing_row in listing['files']), sorted(LISTED_PAYLOADS))


if __name__ == '__main__':
    unittest.main()
