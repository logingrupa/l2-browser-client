import json
import os
import shutil
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from native_store import cold_file_moves, drive_media
from native_store.cold_file_moves import D_DRIVE_COLD_ROOT_FREE_BYTES_FLOOR, ColdArtifactsError
from native_store.cold_move_manifest import COLD_MANIFEST_NAME, RESTORED_COLD_MANIFEST_NAME
from native_store.cold_move_schedule import ColdMoveWindowRefusedError
from native_store.cold_root_relocation_survey import RESTORED_FOLDER_ADVICE
from native_store.interprocess_lock import INTERPROCESS_LOCK_FOLDER_NAME
from native_store.relocate_cold_root import main, planned_relocation, relocate_cold_root
from support.cold_move_windows import d_drive_with_free_bytes, schedule_inside_the_church_relay_disk_window
from support.cold_root_relocation_fixture import HISTORY_FOLDER, LISTED_FOLDER, ColdRootRelocationFixture
from support.shared_lane_fixture import write_file

D_DRIVE_TEST_ROOT = Path('D:/l2b-cold-test-root-never-written')


class RelocateColdRootRefusalTests(ColdRootRelocationFixture):
    def media_queries(self):
        queried_drives = []
        replacement = patch.object(drive_media, 'drive_incurs_seek_penalty', side_effect=lambda drive: queried_drives.append(drive) or False)
        replacement.start()
        self.addCleanup(replacement.stop)
        return queried_drives

    def junction(self, link, target):
        try:
            import _winapi
        except ImportError as error:
            self.skipTest(f'NTFS junctions unavailable: {error}')
        target.mkdir(parents=True, exist_ok=True)
        link.parent.mkdir(parents=True, exist_ok=True)
        _winapi.CreateJunction(str(target), str(link))
        self.addCleanup(lambda: link.rmdir() if link.exists() else None)
        return link

    def assert_refused_before_any_copy(self, message, pointers=None):
        with self.assertRaisesRegex(ColdArtifactsError, message):
            self.relocate(pointers)
        self.assertEqual((self.pointer.read_bytes(), (self.source_root / HISTORY_FOLDER / 'actors/first.bin').is_file()), (self.pointer_bytes, True))

    def test_a_hard_drive_target_is_refused_before_the_schedule_or_the_media_is_read(self):
        queried_drives = self.media_queries()
        with self.assertRaisesRegex(ColdArtifactsError, 'a cold root lives only on the SSDs'):
            relocate_cold_root(self.source_root, Path('Y:/l2b-cold'), [self.pointer])
        self.assertEqual((self.schedule.requested_drives, queried_drives), ([], []))

    def test_a_window_refuses_the_relocation_before_the_media_of_its_drive_is_queried(self):
        self.schedule.stop()
        schedule_inside_the_church_relay_disk_window(self)
        queried_drives = self.media_queries()
        with self.assertRaises(ColdMoveWindowRefusedError):
            self.relocate()
        self.assertEqual(queried_drives, [])

    def test_a_manifest_folder_without_its_pointer_or_with_a_name_outside_its_manifest_is_refused(self):
        self.assert_refused_before_any_copy('holds a cold manifest but no --pointer names it', [])
        write_file(self.source_root / HISTORY_FOLDER / 'actors/stray.bin', b'stray')
        self.assert_refused_before_any_copy('refused before any copy, 1 problems: .*stray.bin is not in its manifest')
        self.assertFalse(self.target_root.exists())

    def test_a_source_manifest_that_differs_from_its_pointer_or_is_missing_is_refused(self):
        source_manifest = self.source_root / HISTORY_FOLDER / COLD_MANIFEST_NAME
        source_manifest.write_bytes(self.pointer_bytes + b' ')
        self.assert_refused_before_any_copy(f'{source_manifest.as_posix()} differs from its pointer'.replace('/', '.'))
        source_manifest.unlink()
        self.assert_refused_before_any_copy('cold-manifest.json is missing')

    def test_pointers_outside_both_roots_twice_for_one_folder_or_with_dot_dot_are_refused(self):
        outside = self.write_pointer('outside.json', (self.root / 'elsewhere' / 'lane-checkout' / 'history').as_posix())
        self.assert_refused_before_any_copy('a <checkout>/<folder> of neither', [outside])
        self.assert_refused_before_any_copy('is passed twice as --pointer', [self.pointer, self.pointer])
        twin = self.write_pointer('twin.json', (self.source_root / HISTORY_FOLDER).as_posix())
        self.assert_refused_before_any_copy('both name the cold folder', [self.pointer, twin])
        dotted = self.write_pointer('dotted.json', (self.source_root / 'lane-checkout' / '..' / HISTORY_FOLDER).as_posix())
        self.assert_refused_before_any_copy('which is not a plain absolute path', [dotted])

    def test_a_pointer_that_names_its_folder_in_another_letter_case_still_relocates_it(self):
        upper_case = self.write_pointer('upper.json', (self.source_root / HISTORY_FOLDER.upper()).as_posix())
        (self.source_root / HISTORY_FOLDER / COLD_MANIFEST_NAME).write_bytes(upper_case.read_bytes())
        report = self.relocate([upper_case])
        self.assertEqual([result['state'] for result in report['results']], ['relocated', 'relocated'])
        self.assertEqual(json.loads(upper_case.read_bytes())['coldFolder'], (self.target_root / HISTORY_FOLDER).as_posix())

    def test_overlapping_roots_and_roots_reached_through_a_junction_are_refused(self):
        with self.assertRaisesRegex(ColdArtifactsError, 'overlap'):
            relocate_cold_root(self.source_root, self.source_root / 'inside', [self.pointer])
        source_alias = self.junction(self.root / 'source-alias', self.source_root)
        with self.assertRaisesRegex(ColdArtifactsError, 'through a junction'):
            relocate_cold_root(source_alias, self.target_root, [self.pointer])
        target_alias = self.junction(self.root / 'target-alias', self.source_root)
        with self.assertRaisesRegex(ColdArtifactsError, 'through a junction'):
            relocate_cold_root(self.source_root, target_alias, [self.pointer])
        self.assertTrue((self.source_root / HISTORY_FOLDER / 'actors/first.bin').is_file())

    def test_a_junction_at_a_checkout_or_folder_level_of_either_root_is_refused(self):
        self.junction(self.source_root / 'main-checkout' / 'linked-folder', self.root / 'outside-folder')
        self.assert_refused_before_any_copy('a junction or symbolic link in the cold root is refused')
        (self.source_root / 'main-checkout' / 'linked-folder').rmdir()
        self.junction(self.source_root / 'linked-checkout', self.root / 'outside-checkout' / 'history')
        self.assert_refused_before_any_copy('a junction or symbolic link in the cold root is refused')
        (self.source_root / 'linked-checkout').rmdir()
        self.junction(self.target_root / 'main-checkout', self.root / 'outside-target-checkout')
        self.assert_refused_before_any_copy('main-checkout is a junction or symbolic link, so the relocation does not write through it')
        self.assertEqual(list((self.root / 'outside-target-checkout').iterdir()), [])

    def test_a_junction_inside_a_target_folder_being_resumed_is_refused(self):
        write_file(self.target_root / HISTORY_FOLDER / 'relocation-in-progress.json',
                   json.dumps({'sourceFolder': (self.source_root / HISTORY_FOLDER).as_posix()}).encode())
        self.junction(self.target_root / HISTORY_FOLDER / 'actors', self.root / 'outside-actors')
        self.assert_refused_before_any_copy('a junction or symlink inside a cold artifacts folder is refused')
        self.assertEqual(list((self.root / 'outside-actors').iterdir()), [])

    def test_a_relocated_files_listing_beside_a_cold_manifest_is_refused(self):
        write_file(self.source_root / HISTORY_FOLDER / 'relocated-files.json', b'{}')
        self.assert_refused_before_any_copy('relocated-files.json sits in a folder with a cold manifest')

    def test_a_source_file_with_a_second_name_is_refused(self):
        os.link(self.source_root / LISTED_FOLDER / 'native-parity/run.log', self.source_root / LISTED_FOLDER / 'native-parity/run-linked.log')
        self.assert_refused_before_any_copy('run.log has 2 names; a relocation copies only files with one name')

    def test_a_marker_that_is_not_a_json_object_is_refused_as_foreign_content(self):
        write_file(self.target_root / HISTORY_FOLDER / 'relocation-in-progress.json', b'[]')
        self.assert_refused_before_any_copy('already exists and holds files this relocation did not write')

    def test_a_missing_source_folder_whose_pointer_still_names_it_is_refused(self):
        shutil.rmtree(self.source_root / HISTORY_FOLDER)
        with self.assertRaisesRegex(ColdArtifactsError, 'is missing and its pointer .* does not name a finished relocation'):
            self.relocate()
        self.assertEqual(main(['--from', str(self.source_root), '--to', str(self.target_root), '--pointer', str(self.pointer)]), 1)

    def test_a_target_folder_holding_files_this_relocation_did_not_write_is_refused(self):
        write_file(self.target_root / HISTORY_FOLDER / RESTORED_COLD_MANIFEST_NAME, b'{}')
        target_folder = (self.target_root / HISTORY_FOLDER).as_posix().replace('/', '.')
        self.assert_refused_before_any_copy(f'{target_folder} already exists and holds files this relocation did not write')

    def test_an_interprocess_lock_folder_or_a_loose_file_in_the_source_root_is_refused(self):
        write_file(self.source_root / LISTED_FOLDER / INTERPROCESS_LOCK_FOLDER_NAME / 'held.lock', b'')
        self.assert_refused_before_any_copy('is an interprocess lock folder')
        shutil.rmtree(self.source_root / LISTED_FOLDER / INTERPROCESS_LOCK_FOLDER_NAME)
        write_file(self.source_root / 'loose.txt', b'loose')
        self.assert_refused_before_any_copy('is not a cold folder at <root>/<checkout>/<folder>')

    def test_a_restored_cold_folder_stays_in_place_with_advice_and_the_rest_relocates(self):
        write_file(self.source_root / 'restored-checkout' / 'history-2026-11-20' / RESTORED_COLD_MANIFEST_NAME, b'{}')
        report = self.relocate()
        self.assertEqual([(result['folder'], result['state']) for result in report['results']],
                         [(HISTORY_FOLDER, 'relocated'), (LISTED_FOLDER, 'relocated'), ('restored-checkout/history-2026-11-20', 'restored folder left in place')])
        self.assertEqual(report['results'][2]['advice'], RESTORED_FOLDER_ADVICE)
        self.assertTrue((self.source_root / 'restored-checkout' / 'history-2026-11-20' / RESTORED_COLD_MANIFEST_NAME).is_file())

    def test_the_d_floor_refuses_a_relocation_before_any_copy_and_the_plan_shows_it(self):
        d_drive = d_drive_with_free_bytes(self, D_DRIVE_COLD_ROOT_FREE_BYTES_FLOOR + 1000)
        with patch.object(cold_file_moves, 'SSD_COLD_ROOT_DRIVES', ('D:', 'E:')):
            plan = planned_relocation(self.source_root, D_DRIVE_TEST_ROOT, [self.pointer])
            self.assertEqual((plan['freeSpace']['coldFreeBytesFloor'], plan['freeSpace']['coldFloorRefusesTheMove']), (D_DRIVE_COLD_ROOT_FREE_BYTES_FLOOR, True))
            with self.assertRaisesRegex(ColdArtifactsError, 'exceed the .* free bytes of .*: ask the owner for room on an SSD'):
                relocate_cold_root(self.source_root, D_DRIVE_TEST_ROOT, [self.pointer])
        self.assertEqual(d_drive.writes, [])
        self.assertTrue((self.source_root / HISTORY_FOLDER / 'actors/first.bin').is_file())


if __name__ == '__main__':
    unittest.main()
