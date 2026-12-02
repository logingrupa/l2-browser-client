from datetime import timedelta
import os
from pathlib import Path
import shutil
from typing import NamedTuple
from unittest.mock import patch

from native_store import cold_file_moves, cold_move_manifest, cold_move_schedule, grouped_name_removal, linked_file_copy
from native_store.unit_ledger import MACHINE_SCHEDULE_EXIT_INSIDE_WINDOW, MACHINE_SCHEDULE_EXIT_OUTSIDE_WINDOW

CHURCH_RELAY_DISK_WINDOW = {'host': 'DATABASE-PC', 'drive': 'D:', 'days': ['Thu'], 'start': '19:00', 'end': '21:30',
                            'reason': 'church livestream relay VM disk'}
CHURCH_RELAY_DISK_MESSAGE = 'inside church livestream relay VM disk window Thu 19:00-21:30 Riga; stop and resume later'
GIBIBYTE = 1024 ** 3


class DiskUsage(NamedTuple):
    total: int
    used: int
    free: int


class FakeColdMoveSchedule:
    def __init__(self, test_case, active_window=None, next_window_start=None):
        self.active_window, self.next_window_start, self.requested_drives = active_window, next_window_start, []
        self.reader = patch.object(cold_move_schedule, 'read_drive_schedule', side_effect=self.read_drive_schedule)
        self.reader.start()
        test_case.addCleanup(self.stop)

    def stop(self):
        if self.reader is not None:
            self.reader.stop()
            self.reader = None

    def read_drive_schedule(self, drive):
        self.requested_drives.append(drive)
        schedule = {'host': 'DATABASE-PC', 'drive': drive, 'rigaTime': cold_move_schedule.current_time().isoformat(timespec='seconds'),
                    'activeWindow': self.active_window,
                    'nextWindowStart': None if self.next_window_start is None else self.next_window_start.isoformat()}
        if self.active_window is None:
            return MACHINE_SCHEDULE_EXIT_OUTSIDE_WINDOW, schedule, ''
        return MACHINE_SCHEDULE_EXIT_INSIDE_WINDOW, schedule, CHURCH_RELAY_DISK_MESSAGE


def schedule_inside_the_church_relay_disk_window(test_case):
    return FakeColdMoveSchedule(test_case, active_window=CHURCH_RELAY_DISK_WINDOW)


class WindowAfterTheFirstCall:
    def __init__(self, test_case, module, function_name):
        self.start_time = cold_move_schedule.current_time()
        self.window_start = self.start_time + timedelta(hours=1)
        self.calls_made = []
        self.called_function = getattr(module, function_name)
        self.patches = [patch.object(cold_move_schedule, 'current_time', side_effect=self.clock),
                        patch.object(module, function_name, side_effect=self.call_then_count)]
        for started in self.patches:
            started.start()
        self.schedule = FakeColdMoveSchedule(test_case, next_window_start=self.window_start)
        test_case.addCleanup(self.end)

    def clock(self):
        return self.window_start if self.calls_made else self.start_time

    def call_then_count(self, *arguments):
        result = self.called_function(*arguments)
        self.calls_made.append(arguments)
        return result

    def end(self):
        for started in self.patches:
            started.stop()
        self.patches = []
        self.schedule.stop()


def window_after_the_first_cold_copy(test_case):
    return WindowAfterTheFirstCall(test_case, cold_move_manifest, 'copy_with_verified_sha256')


def window_after_the_first_removed_group(test_case):
    return WindowAfterTheFirstCall(test_case, grouped_name_removal, 'remove_name_group')


def cold_root_with_free_bytes(test_case, cold_root, free_bytes):
    disk_usage = shutil.disk_usage

    def free_space_of(path):
        if Path(path).absolute().is_relative_to(Path(cold_root).absolute()):
            return DiskUsage(free_bytes * 2, free_bytes, free_bytes)
        return disk_usage(path)

    usage = patch.object(cold_file_moves.shutil, 'disk_usage', side_effect=free_space_of)
    usage.start()
    test_case.addCleanup(usage.stop)


def is_on_the_d_drive(path):
    return str(path).upper().startswith('D:')


class ColdRootFillingAfterTheFirstCopy:
    def __init__(self, test_case, cold_root, free_bytes_before, free_bytes_after):
        self.cold_root, self.free_bytes_before, self.free_bytes_after, self.copies_made = Path(cold_root).absolute(), free_bytes_before, free_bytes_after, []
        self.disk_usage, self.copy_with_verified_sha256 = shutil.disk_usage, cold_move_manifest.copy_with_verified_sha256
        for replacement in (patch.object(cold_file_moves.shutil, 'disk_usage', side_effect=self.free_space_of),
                            patch.object(cold_move_manifest, 'copy_with_verified_sha256', side_effect=self.copy_then_count)):
            replacement.start()
            test_case.addCleanup(replacement.stop)

    def free_space_of(self, path):
        if not Path(path).absolute().is_relative_to(self.cold_root):
            return self.disk_usage(path)
        free_bytes = self.free_bytes_after if self.copies_made else self.free_bytes_before
        return DiskUsage(free_bytes * 2, free_bytes, free_bytes)

    def copy_then_count(self, *arguments):
        copied_sha256 = self.copy_with_verified_sha256(*arguments)
        self.copies_made.append(arguments[1])
        return copied_sha256


class DDriveFixture:
    def __init__(self, free_bytes):
        self.free_bytes, self.writes = free_bytes, []

    def disk_usage(self):
        return DiskUsage(self.free_bytes * 2, self.free_bytes, self.free_bytes)


def d_drive_with_free_bytes(test_case, free_bytes):
    disk_usage, paths_are_on_one_volume, nearest_existing_ancestor = (shutil.disk_usage, linked_file_copy.paths_are_on_one_volume,
                                                                      cold_file_moves.nearest_existing_ancestor)
    d_drive = DDriveFixture(free_bytes)

    def refuse_a_write_on_the_d_drive(original):
        def write_unless_on_the_d_drive(path, *arguments, **options):
            if is_on_the_d_drive(path):
                d_drive.writes.append(str(path))
                raise AssertionError(f'a test wrote to the real D: drive: {path}')
            return original(path, *arguments, **options)
        return write_unless_on_the_d_drive

    replacements = (
        patch.object(cold_file_moves.shutil, 'disk_usage',
                     side_effect=lambda path: d_drive.disk_usage() if is_on_the_d_drive(path) else disk_usage(path)),
        patch.object(cold_file_moves, 'nearest_existing_ancestor',
                     side_effect=lambda path: Path(path) if is_on_the_d_drive(path) else nearest_existing_ancestor(path)),
        patch.object(linked_file_copy, 'paths_are_on_one_volume',
                     side_effect=lambda existing, destination: False if is_on_the_d_drive(destination) else paths_are_on_one_volume(existing, destination)),
        patch.object(Path, 'mkdir', autospec=True, side_effect=refuse_a_write_on_the_d_drive(Path.mkdir)),
        patch.object(cold_file_moves.os, 'replace', side_effect=refuse_a_write_on_the_d_drive(os.replace)),
    )
    for replacement in replacements:
        replacement.start()
        test_case.addCleanup(replacement.stop)
    return d_drive