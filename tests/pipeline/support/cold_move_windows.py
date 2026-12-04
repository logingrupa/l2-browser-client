from datetime import timedelta
import errno
import os
from pathlib import Path
import shutil
from typing import NamedTuple
from unittest.mock import patch

from native_store import (cold_file_moves, cold_move_manifest, cold_move_schedule, drive_media, durable_cold_copies, grouped_name_removal,
                          linked_file_copy)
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


def cold_roots_allowed_on_the_ssd_drive_of(test_case, path):
    replacements = (patch.object(cold_file_moves, 'SSD_COLD_ROOT_DRIVES', (Path(path).absolute().drive.upper(),)),
                    patch.object(drive_media, 'drive_incurs_seek_penalty', return_value=False))
    for replacement in replacements:
        replacement.start()
        test_case.addCleanup(replacement.stop)


class ColdRootFillingAfterTheFirstCall:
    def __init__(self, test_case, cold_root, free_bytes_before, free_bytes_after, module, function_name):
        self.cold_root, self.free_bytes_before, self.free_bytes_after, self.calls_made = Path(cold_root).absolute(), free_bytes_before, free_bytes_after, []
        self.disk_usage, self.called_function = shutil.disk_usage, getattr(module, function_name)
        for replacement in (patch.object(cold_file_moves.shutil, 'disk_usage', side_effect=self.free_space_of),
                            patch.object(module, function_name, side_effect=self.call_then_count)):
            replacement.start()
            test_case.addCleanup(replacement.stop)

    def free_space_of(self, path):
        if not Path(path).absolute().is_relative_to(self.cold_root):
            return self.disk_usage(path)
        free_bytes = self.free_bytes_after if self.calls_made else self.free_bytes_before
        return DiskUsage(free_bytes * 2, free_bytes, free_bytes)

    def call_then_count(self, *arguments):
        result = self.called_function(*arguments)
        self.calls_made.append(arguments)
        return result


class DDriveFixture:
    def __init__(self, test_case, free_bytes):
        self.free_bytes, self.writes, self.accesses = free_bytes, [], []
        self.disk_usage, self.paths_are_on_one_volume = shutil.disk_usage, linked_file_copy.paths_are_on_one_volume
        self.nearest_existing_ancestor, self.stat, self.lstat = cold_file_moves.nearest_existing_ancestor, os.stat, os.lstat
        self.temporary_file = durable_cold_copies.tempfile.NamedTemporaryFile
        self.unpatched_redirection_of = drive_media.redirection_of
        replacements = (
            patch.object(cold_file_moves.shutil, 'disk_usage', side_effect=self.disk_usage_of),
            patch.object(drive_media, 'drive_incurs_seek_penalty', side_effect=self.solid_state_media_of),
            patch.object(drive_media, 'redirection_of', side_effect=self.redirection_of),
            patch.object(cold_file_moves, 'nearest_existing_ancestor', side_effect=self.nearest_existing_ancestor_of),
            patch.object(linked_file_copy, 'paths_are_on_one_volume', side_effect=self.volume_check),
            patch.object(cold_file_moves.os, 'stat', side_effect=self.stat_of),
            patch.object(cold_file_moves.os, 'lstat', side_effect=self.lstat_of),
            patch.object(cold_file_moves.os, 'replace', side_effect=self.refused_on_the_d_drive(os.replace)),
            patch.object(Path, 'mkdir', autospec=True, side_effect=self.refused_on_the_d_drive(Path.mkdir)),
            patch.object(Path, 'unlink', autospec=True, side_effect=self.refused_on_the_d_drive(Path.unlink)),
            patch.object(durable_cold_copies.tempfile, 'NamedTemporaryFile', side_effect=self.temporary_file_unless_on_the_d_drive),
        )
        for replacement in replacements:
            replacement.start()
            test_case.addCleanup(replacement.stop)

    def record_access(self, path):
        self.accesses.append((str(path), cold_move_schedule.current_time()))

    def accesses_from(self, moment):
        return [path for path, accessed_at in self.accesses if accessed_at >= moment]

    def disk_usage_of(self, path):
        if not is_on_the_d_drive(path):
            return self.disk_usage(path)
        self.record_access(path)
        return DiskUsage(self.free_bytes * 2, self.free_bytes, self.free_bytes)

    def solid_state_media_of(self, drive):
        if not is_on_the_d_drive(drive):
            raise AssertionError(f'the D: test fixture was asked for the media of {drive}')
        self.record_access(drive)
        return False

    def redirection_of(self, location):
        if not is_on_the_d_drive(location):
            return self.unpatched_redirection_of(location)
        self.record_access(location)
        return None

    def nearest_existing_ancestor_of(self, path):
        if not is_on_the_d_drive(path):
            return self.nearest_existing_ancestor(path)
        self.record_access(path)
        return Path(path)

    def volume_check(self, existing_path, destination_path):
        if not is_on_the_d_drive(destination_path):
            return self.paths_are_on_one_volume(existing_path, destination_path)
        self.record_access(destination_path)
        return False

    def stat_of(self, path, *arguments, **options):
        if isinstance(path, (str, os.PathLike)) and is_on_the_d_drive(os.fspath(path)):
            self.record_access(path)
            raise FileNotFoundError(errno.ENOENT, 'the D: test fixture has no such path', os.fspath(path))
        return self.stat(path, *arguments, **options)

    def lstat_of(self, path, *arguments, **options):
        if isinstance(path, (str, os.PathLike)) and is_on_the_d_drive(os.fspath(path)):
            self.record_access(path)
            raise FileNotFoundError(errno.ENOENT, 'the D: test fixture has no such path', os.fspath(path))
        return self.lstat(path, *arguments, **options)

    def refused_on_the_d_drive(self, original):
        def write_unless_on_the_d_drive(*arguments, **options):
            d_drive_paths = [argument for argument in arguments if isinstance(argument, (str, os.PathLike)) and is_on_the_d_drive(os.fspath(argument))]
            if d_drive_paths:
                self.writes.extend(map(str, d_drive_paths))
                raise AssertionError(f'a test wrote to the real D: drive: {d_drive_paths}')
            return original(*arguments, **options)
        return write_unless_on_the_d_drive

    def temporary_file_unless_on_the_d_drive(self, *arguments, **options):
        if is_on_the_d_drive(options.get('dir', '')):
            self.writes.append(str(options['dir']))
            raise AssertionError(f'a test opened a temporary file on the real D: drive: {options["dir"]}')
        return self.temporary_file(*arguments, **options)


def d_drive_with_free_bytes(test_case, free_bytes):
    return DDriveFixture(test_case, free_bytes)
