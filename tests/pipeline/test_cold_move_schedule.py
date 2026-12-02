from datetime import datetime, timedelta, timezone
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from native_store import cold_move_schedule
from native_store.cold_file_moves import surveyed_file
from native_store.cold_move_schedule import (ColdMoveStoppedForWindowError, ColdMoveWindowRefusedError, ColdMoveWindowGuard, cold_drive_of,
                                             read_drive_schedule, start_cold_move_window_guard)
from native_store.cold_move_manifest import bytes_already_in_cold_folder, cold_copies_of, move_files_to_cold_folder
from native_store import durable_cold_copies
from native_store.durable_cold_copies import copies_that_read_back_otherwise, flush_folders_of
from native_store.grouped_name_removal import remove_name_groups
from native_store.unit_ledger import MACHINE_SCHEDULE_EXIT_INSIDE_WINDOW, MACHINE_SCHEDULE_EXIT_OUTSIDE_WINDOW, read_machine_schedule

THURSDAY_EVENING_WINDOW_START = '2026-12-03T17:00:00Z'
SUNDAY_MORNING_WINDOW_START = '2026-12-06T08:30:00Z'


def schedule_command_at(instant):
    def run_command(command, **options):
        return subprocess.run([*command, '--host', 'DATABASE-PC', '--at', instant], **options)
    return run_command


def at_instant(text):
    return datetime.fromisoformat(text.replace('Z', '+00:00'))


class ColdMoveScheduleTests(unittest.TestCase):
    def test_the_schedule_script_gives_the_d_windows_and_the_next_start_to_python_and_keeps_the_machine_window_for_every_drive(self):
        exit_code, schedule, message = read_drive_schedule('D:', schedule_command_at('2026-12-03T16:59:00Z'))
        self.assertEqual((exit_code, schedule['drive'], schedule['activeWindow'], schedule['nextWindowStart']),
                         (MACHINE_SCHEDULE_EXIT_OUTSIDE_WINDOW, 'D:', None, '2026-12-03T17:00:00.000Z'))
        exit_code, schedule, message = read_drive_schedule('D:', schedule_command_at(THURSDAY_EVENING_WINDOW_START))
        self.assertEqual((exit_code, schedule['activeWindow']['reason']), (MACHINE_SCHEDULE_EXIT_INSIDE_WINDOW, 'church livestream relay VM disk'))
        self.assertIn('inside church livestream relay VM disk window Thu 19:00-21:30 Riga', message)
        self.assertEqual(read_drive_schedule('Y:', schedule_command_at(THURSDAY_EVENING_WINDOW_START))[0], MACHINE_SCHEDULE_EXIT_OUTSIDE_WINDOW)
        self.assertEqual(read_drive_schedule('Y:', schedule_command_at(SUNDAY_MORNING_WINDOW_START))[0], MACHINE_SCHEDULE_EXIT_INSIDE_WINDOW)
        exit_code, schedule, _ = read_machine_schedule(schedule_command_at(THURSDAY_EVENING_WINDOW_START))
        self.assertEqual((exit_code, sorted(schedule)), (MACHINE_SCHEDULE_EXIT_OUTSIDE_WINDOW, ['activeWindow', 'host', 'rigaTime']))

    def test_a_guard_refuses_to_start_inside_a_window_and_reads_the_schedule_of_its_drive_once(self):
        calls = []

        def schedule_inside_a_window(drive):
            calls.append(drive)
            return MACHINE_SCHEDULE_EXIT_INSIDE_WINDOW, {'host': 'DATABASE-PC', 'rigaTime': '2026-12-03T19:00:00+02:00'}, 'inside a window'

        with patch.object(cold_move_schedule, 'read_drive_schedule', side_effect=schedule_inside_a_window):
            with self.assertRaisesRegex(ColdMoveWindowRefusedError, '^the lane history move on D: is refused on DATABASE-PC: inside a window$'):
                start_cold_move_window_guard('d:/l2b-cold', 'lane history move')
        self.assertEqual(calls, ['D:'])

    def test_a_guard_stops_a_run_from_its_next_window_start_on(self):
        window_start = at_instant(THURSDAY_EVENING_WINDOW_START)
        guard = ColdMoveWindowGuard('D:', window_start, 'lane history move')
        with patch.object(cold_move_schedule, 'current_time', return_value=window_start - timedelta(seconds=1)):
            guard.require_before_next_window()
        with patch.object(cold_move_schedule, 'current_time', return_value=window_start):
            with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'stopped before the window on D: that started at 2026-12-03T17:00:00'):
                guard.require_before_next_window()
        with patch.object(cold_move_schedule, 'current_time', return_value=datetime(2027, 1, 1, tzinfo=timezone.utc)):
            ColdMoveWindowGuard('E:', None, 'cold artifacts move').require_before_next_window()

    def test_read_backs_and_removals_stop_before_their_next_file_and_group(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        folder = Path(temporary_directory.name).resolve()
        first, second = folder / 'first.bin', folder / 'second.bin'
        first.write_bytes(b'first')
        second.write_bytes(b'second')
        checks = []

        def stop_on_the_second_check():
            checks.append(len(checks))
            if len(checks) == 2:
                raise ColdMoveStoppedForWindowError('the window started')

        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'the window started'):
            remove_name_groups([[surveyed_file('first.bin', first)], [surveyed_file('second.bin', second)]], stop_on_the_second_check)
        self.assertEqual((first.exists(), second.exists()), (False, True))
        checks.clear()
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'the window started'):
            copies_that_read_back_otherwise({second: '0' * 64, folder / 'missing.bin': '0' * 64}, stop_on_the_second_check)

    def test_a_window_that_starts_after_the_last_read_back_stops_the_move_before_its_manifest_is_written(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        folder = Path(temporary_directory.name).resolve()
        source, cold_folder, pointer = folder / 'source' / 'first.bin', folder / 'cold' / 'history', folder / 'pointers' / 'history.json'
        source.parent.mkdir()
        source.write_bytes(b'first')
        sources_checked = []

        def stop_once_the_sources_were_checked():
            if sources_checked:
                raise ColdMoveStoppedForWindowError('the window started')

        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, '^the window started$'):
            move_files_to_cold_folder('lane-history', source.parent, cold_folder, pointer, [[surveyed_file('first.bin', source)]], {},
                                      lambda: sources_checked.append(True), stop_once_the_sources_were_checked, 'a re-run moves the rest')
        self.assertEqual(((cold_folder / 'first.bin').is_file(), (cold_folder / 'cold-manifest.json').exists(), pointer.exists(), source.is_file()),
                         (True, False, False, True))

    def test_copies_check_the_window_before_they_create_the_cold_folder(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        folder = Path(temporary_directory.name).resolve()
        source = folder / 'first.bin'
        source.write_bytes(b'first')

        def window_already_started():
            raise ColdMoveStoppedForWindowError('the window started')

        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'the window started'):
            cold_copies_of(folder / 'cold' / 'history', [surveyed_file('first.bin', source)], {}, window_already_started)
        self.assertFalse((folder / 'cold').exists())

    def test_flushes_check_the_window_before_each_folder(self):
        flushed, checks = [], []

        def stop_on_the_second_folder():
            checks.append(len(checks))
            if len(checks) == 2:
                raise ColdMoveStoppedForWindowError('the window started')

        with patch.object(durable_cold_copies, 'flush_directory', side_effect=flushed.append):
            with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'the window started'):
                flush_folders_of([Path('C:/cold/a/first.bin'), Path('C:/cold/b/second.bin')], stop_on_the_second_folder)
        self.assertEqual(len(flushed), 1)

    def test_the_scan_of_a_folder_to_resume_checks_the_window_before_each_cold_copy(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        folder = Path(temporary_directory.name).resolve()
        cold_folder, files = folder / 'cold', []
        for name in ('first.bin', 'second.bin', 'third.bin'):
            (folder / name).write_bytes(name.encode())
            (cold_folder / name).parent.mkdir(exist_ok=True)
            (cold_folder / name).write_bytes(name.encode())
            files.append(surveyed_file(name, folder / name))
        stat, cold_copies_read = Path.stat, []

        def record_cold_copy_reads(path, *arguments, **options):
            if path.parent == cold_folder:
                cold_copies_read.append(path.name)
            return stat(path, *arguments, **options)

        def stop_once_a_cold_copy_was_read():
            if cold_copies_read:
                raise ColdMoveStoppedForWindowError('the window started')

        with patch.object(Path, 'stat', autospec=True, side_effect=record_cold_copy_reads):
            with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'the window started'):
                bytes_already_in_cold_folder(cold_folder, files, stop_once_a_cold_copy_was_read)
        self.assertEqual(set(cold_copies_read), {'first.bin'})

    def test_the_drive_of_a_cold_location_is_its_upper_case_letter(self):
        self.assertEqual((cold_drive_of('d:/l2b-cold'), cold_drive_of(Path('Y:/l2b-cold/history'))), ('D:', 'Y:'))


if __name__ == '__main__':
    unittest.main()
