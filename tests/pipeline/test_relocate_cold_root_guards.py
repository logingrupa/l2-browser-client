import json
import shutil
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from native_store import cold_file_moves, cold_move_schedule, cold_root_relocation_survey as relocation_survey, relocate_cold_root as relocation_command
from native_store.cold_file_moves import ColdArtifactsError
from native_store.cold_move_manifest import RELOCATED_FILES_LISTING_NAME, cold_folder_to_resume
from native_store.cold_move_schedule import ColdMoveStoppedForWindowError, ColdMoveWindowRefusedError
from native_store.relocate_cold_root import planned_relocation, relocate_cold_root
from native_store.unit_ledger import MACHINE_SCHEDULE_EXIT_INSIDE_WINDOW, MACHINE_SCHEDULE_EXIT_OUTSIDE_WINDOW
from support.cold_move_windows import FakeColdMoveSchedule, WindowAfterTheFirstCall
from support.cold_root_relocation_fixture import COPIED_PAYLOADS, HISTORY_FOLDER, LISTED_FOLDER, ColdRootRelocationFixture
from support.shared_lane_fixture import payload_of, write_file


def interrupted_removal_of(folder):
    remove_name_groups = relocation_command.remove_name_groups

    def stop_in_the_folder(groups, require_before_next_window):
        if any(file.path.is_relative_to(folder) for group in groups for file in group):
            raise OSError('the hard drive stopped answering')
        return remove_name_groups(groups, require_before_next_window)
    return patch.object(relocation_command, 'remove_name_groups', side_effect=stop_in_the_folder)


class RelocateColdRootGuardTests(ColdRootRelocationFixture):
    def junction(self, link, target):
        try:
            import _winapi
        except ImportError as error:
            self.skipTest(f'NTFS junctions unavailable: {error}')
        target.mkdir(parents=True, exist_ok=True)
        link.parent.mkdir(parents=True, exist_ok=True)
        _winapi.CreateJunction(str(target), str(link))
        self.addCleanup(lambda: link.rmdir() if link.exists() else None)

    def assert_refused(self, message, pointers=None):
        with self.assertRaisesRegex(ColdArtifactsError, message):
            self.relocate(pointers)
        self.assertTrue((self.source_root / LISTED_FOLDER / 'native-parity/run.log').is_file())

    def window_starting_on_the_second_drive_read_after_the_first_call(self, module, function_name):
        window = WindowAfterTheFirstCall(self, module, function_name)
        window.schedule.stop()
        requested = []

        def read_drive_schedule(drive):
            requested.append(drive)
            schedule = {'host': 'DATABASE-PC', 'drive': drive, 'rigaTime': cold_move_schedule.current_time().isoformat(timespec='seconds'),
                        'activeWindow': None, 'nextWindowStart': window.window_start.isoformat() if len(requested) == 2 else None}
            return MACHINE_SCHEDULE_EXIT_OUTSIDE_WINDOW, schedule, ''

        reader = patch.object(cold_move_schedule, 'read_drive_schedule', side_effect=read_drive_schedule)
        reader.start()
        self.addCleanup(reader.stop)
        return window

    def test_the_source_drive_night_window_stops_a_running_move_before_its_next_write(self):
        self.schedule.stop()
        window = self.window_starting_on_the_second_drive_read_after_the_first_call(relocation_command, 'cold_copies_of')
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'cold root relocation stopped before the window'):
            self.relocate()
        self.assertEqual((len(window.calls_made), self.pointer.read_bytes()), (1, self.pointer_bytes))

    def test_the_source_drive_night_window_stops_a_plan_during_its_source_walk(self):
        self.schedule.stop()
        window = self.window_starting_on_the_second_drive_read_after_the_first_call(relocation_survey, 'surveyed_source')
        window.schedule.stop()
        source_reads = []

        def read_source_schedule(drive):
            source_reads.append(drive)
            return (MACHINE_SCHEDULE_EXIT_OUTSIDE_WINDOW, {'host': 'DATABASE-PC', 'drive': drive, 'activeWindow': None,
                                                           'rigaTime': cold_move_schedule.current_time().isoformat(timespec='seconds'),
                                                           'nextWindowStart': window.window_start.isoformat()}, '')

        with patch.object(cold_move_schedule, 'read_drive_schedule', side_effect=read_source_schedule):
            with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'cold root relocation plan stopped before the window'):
                self.plan()
        self.assertEqual((len(source_reads), len(window.calls_made)), (1, 1))

    def schedule_inside_a_window_for_the_second_drive_read(self):
        self.schedule.stop()
        requested = []

        def read_drive_schedule(drive):
            requested.append(drive)
            schedule = {'host': 'DATABASE-PC', 'drive': drive, 'rigaTime': cold_move_schedule.current_time().isoformat(timespec='seconds'),
                        'activeWindow': None, 'nextWindowStart': None}
            if len(requested) == 2:
                return MACHINE_SCHEDULE_EXIT_INSIDE_WINDOW, schedule, 'inside owner night quiet hours on the hard drive window'
            return MACHINE_SCHEDULE_EXIT_OUTSIDE_WINDOW, schedule, ''

        reader = patch.object(cold_move_schedule, 'read_drive_schedule', side_effect=read_drive_schedule)
        reader.start()
        self.addCleanup(reader.stop)
        return requested

    def test_the_source_drive_night_window_refuses_the_move_after_reading_the_target_schedule_and_before_any_folder_is_read(self):
        requested = self.schedule_inside_a_window_for_the_second_drive_read()
        with patch.object(relocation_survey, 'folders_to_relocate') as folders_to_relocate:
            with self.assertRaisesRegex(ColdMoveWindowRefusedError, 'inside owner night quiet hours on the hard drive window'):
                self.relocate()
        self.assertEqual((len(requested), folders_to_relocate.called, self.target_root.exists()), (2, False, False))

    def test_the_source_drive_night_window_refuses_a_plan_before_it_reads_the_source(self):
        self.schedule.stop()
        FakeColdMoveSchedule(self, active_window={'reason': 'owner night quiet hours on the hard drive'})
        with self.assertRaises(ColdMoveWindowRefusedError):
            self.plan()

    def test_a_source_root_with_a_unc_or_long_path_prefix_a_trailing_dot_or_dot_dot_is_refused_before_any_schedule_is_read(self):
        for source_root in (Path('\\\\?\\' + str(self.source_root)), Path('\\\\localhost\\' + str(self.source_root).replace(':', '$', 1)),
                            Path(str(self.source_root) + '.'), self.root / 'x' / '..' / 'hard-drive-cold'):
            with self.subTest(source_root=source_root):
                with self.assertRaisesRegex(ColdArtifactsError, 'the source cold root .* must be an absolute folder below a drive letter root'):
                    relocate_cold_root(source_root, self.target_root, [self.pointer])
        self.assertEqual(self.schedule.requested_drives, [])

    def test_a_trailing_dot_or_a_unc_or_long_path_prefix_on_a_root_is_refused(self):
        for target_root in (Path(str(self.target_root) + '.'), Path(str(self.target_root) + ' '), Path('\\\\?\\' + str(self.target_root)),
                            Path('\\\\localhost\\' + str(self.target_root).replace(':', '$', 1))):
            with self.subTest(target_root=target_root):
                with self.assertRaisesRegex(ColdArtifactsError, 'must be an absolute folder below a drive letter root|a cold root lives only on the SSDs'):
                    relocate_cold_root(self.source_root, target_root, [self.pointer])

    def test_roots_that_are_one_folder_by_identity_are_refused_even_past_the_redirection_check(self):
        self.junction(self.root / 'target-alias', self.source_root)
        with patch.object(cold_file_moves, 'require_unredirected_location', side_effect=lambda location: location):
            with patch.object(relocation_survey, 'require_unredirected_location', side_effect=lambda location: location):
                with self.assertRaisesRegex(ColdArtifactsError, 'overlap: .* is the same folder as a part of'):
                    relocate_cold_root(self.source_root, self.root / 'target-alias', [self.pointer])
        self.assertTrue((self.source_root / HISTORY_FOLDER / 'actors/first.bin').is_file())

    def test_a_pending_removal_never_unlinks_a_source_name_that_is_the_same_file_as_its_copy(self):
        with interrupted_removal_of(self.source_root / HISTORY_FOLDER):
            with self.assertRaises(OSError):
                self.relocate()
        shutil.rmtree(self.target_root / HISTORY_FOLDER / 'actors')
        self.junction(self.target_root / HISTORY_FOLDER / 'actors', self.source_root / HISTORY_FOLDER / 'actors')
        with patch.object(relocation_survey, 'target_walk_problems', return_value=[]):
            report = self.relocate()
        self.assertIn('is the same file as its copy', report['results'][0]['sourceNamesLeft'][0])
        self.assertEqual((self.source_root / HISTORY_FOLDER / 'actors/first.bin').read_bytes(), COPIED_PAYLOADS['actors/first.bin'])

    def test_a_finished_relocation_whose_target_lost_a_copy_is_refused(self):
        self.relocate()
        (self.target_root / HISTORY_FOLDER / 'world/second.bin').unlink()
        with self.assertRaisesRegex(ColdArtifactsError, 'second.bin is missing or has another size'):
            self.relocate()

    def test_a_target_folder_that_is_a_junction_is_refused(self):
        outside = self.root / 'outside-target-folder'
        self.junction(self.target_root / HISTORY_FOLDER, outside)
        self.assert_refused('history-2026-12-01 is a junction or symbolic link, so the relocation does not write through it')
        self.assertEqual(list(outside.iterdir()), [])

    def test_a_pointer_whose_cold_folder_is_not_written_with_forward_slashes_is_refused(self):
        backslashed = self.write_pointer('backslashed.json', str(self.source_root / HISTORY_FOLDER))
        self.assert_refused('which is not a plain absolute path', [backslashed])

    def test_a_source_copy_of_another_size_than_its_manifest_row_is_refused(self):
        (self.source_root / HISTORY_FOLDER / 'world/second.bin').write_bytes(payload_of('second history file', 2999))
        self.assert_refused('second.bin holds 2999 bytes, not 3000')

    def test_a_source_name_that_appears_beside_a_committed_listing_is_refused(self):
        with interrupted_removal_of(self.source_root / LISTED_FOLDER):
            with self.assertRaises(OSError):
                self.relocate()
        write_file(self.source_root / LISTED_FOLDER / 'native-parity' / 'late.log', b'written after the commit')
        self.assert_refused('late.log is not in .*relocated-files.json')

    def test_a_window_between_two_folder_surveys_stops_before_the_second_folder_touches_the_target(self):
        target_checks = []
        target_level_problems = relocation_survey.target_level_problems
        window = WindowAfterTheFirstCall(self, relocation_survey, 'bytes_already_in_cold_folder')
        with patch.object(relocation_survey, 'target_level_problems', side_effect=lambda folder: target_checks.append(folder) or target_level_problems(folder)):
            with self.assertRaises(ColdMoveStoppedForWindowError):
                self.relocate()
        self.assertEqual((len(window.calls_made), len(target_checks)), (1, 1))

    def test_a_window_after_the_listed_copies_stops_before_the_listing_is_written(self):
        shutil.rmtree(self.source_root / HISTORY_FOLDER)
        shutil.rmtree(self.source_root / 'lane-checkout')
        WindowAfterTheFirstCall(self, relocation_command, 'cold_copies_of')
        with self.assertRaises(ColdMoveStoppedForWindowError):
            self.relocate([])
        self.assertFalse((self.target_root / LISTED_FOLDER / RELOCATED_FILES_LISTING_NAME).exists())

    def test_a_copied_source_name_that_looks_like_a_temporary_file_is_reused_on_resume_and_never_taken_for_a_leftover(self):
        shutil.rmtree(self.source_root / 'lane-checkout')
        write_file(self.source_root / LISTED_FOLDER / 'native-parity/run.log.ab12cd34.tmp', b'a real file')
        window = WindowAfterTheFirstCall(self, relocation_command, 'cold_copies_of')
        with self.assertRaises(ColdMoveStoppedForWindowError):
            self.relocate([])
        window.end()
        FakeColdMoveSchedule(self)
        report = self.relocate([])
        self.assertEqual([(result['state'], result['reusedCopies']) for result in report['results']], [('relocated', 3)])
        self.assertEqual((self.target_root / LISTED_FOLDER / 'native-parity/run.log.ab12cd34.tmp').read_bytes(), b'a real file')

    def test_temporary_files_left_by_a_hard_stop_are_removed_on_resume_and_a_planned_name_like_one_is_copied(self):
        lookalike = write_file(self.source_root / LISTED_FOLDER / 'native-parity/run.log.ab12cd34.tmp', b'a real file')
        window = WindowAfterTheFirstCall(self, relocation_command, 'cold_copies_of')
        with self.assertRaises(ColdMoveStoppedForWindowError):
            self.relocate()
        window.end()
        FakeColdMoveSchedule(self)
        leftovers = [write_file(self.target_root / HISTORY_FOLDER / 'actors/first.bin.zz98yy76.tmp', b'half'),
                     write_file(self.target_root / HISTORY_FOLDER / 'cold-manifest.json.qq11ww22.tmp', b'half')]
        self.assertEqual([result['state'] for result in self.relocate()['results']], ['relocated', 'relocated'])
        self.assertEqual([leftover.exists() for leftover in leftovers], [False, False])
        self.assertEqual((self.target_root / LISTED_FOLDER / 'native-parity/run.log.ab12cd34.tmp').read_bytes(), b'a real file')
        self.assertFalse(lookalike.exists())

    def test_the_move_tools_never_resume_a_relocated_or_relocating_folder(self):
        checkout_folder = self.root / 'cold-checkout'
        write_file(checkout_folder / 'served-2026-12-04' / RELOCATED_FILES_LISTING_NAME, b'{}')
        write_file(checkout_folder / 'served-2026-12-05' / 'relocation-in-progress.json', b'{}')
        self.assertIsNone(cold_folder_to_resume(checkout_folder, 'served-', self.root / 'pointers'))

    def test_an_earlier_listing_that_differs_tells_the_owner_what_to_do(self):
        write_file(self.source_root / LISTED_FOLDER / RELOCATED_FILES_LISTING_NAME,
                   json.dumps({'schemaVersion': 1, 'sourceFolder': 'E:/l2b-cold/x', 'files': []}).encode())
        report = self.relocate()
        self.assertIn('so the owner can compare the two listings and delete it by hand', report['results'][1]['sourceNamesLeft'][0])


if __name__ == '__main__':
    unittest.main()
