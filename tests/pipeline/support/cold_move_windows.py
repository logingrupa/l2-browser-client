from datetime import timedelta
import shutil
from typing import NamedTuple
from unittest.mock import patch

from native_store import cold_file_moves, cold_move_manifest, cold_move_schedule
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
        reader = patch.object(cold_move_schedule, 'read_drive_schedule', side_effect=self.read_drive_schedule)
        reader.start()
        test_case.addCleanup(reader.stop)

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


class WindowAfterTheFirstColdCopy:
    def __init__(self, test_case):
        self.start_time = cold_move_schedule.current_time()
        self.window_start = self.start_time + timedelta(hours=1)
        self.copies_made = []
        self.copy_with_verified_sha256 = cold_move_manifest.copy_with_verified_sha256
        self.patches = [patch.object(cold_move_schedule, 'current_time', side_effect=self.clock),
                        patch.object(cold_move_manifest, 'copy_with_verified_sha256', side_effect=self.copy_then_count)]
        for started in self.patches:
            started.start()
        self.schedule = FakeColdMoveSchedule(test_case, next_window_start=self.window_start)
        test_case.addCleanup(self.end)

    def clock(self):
        return self.window_start if self.copies_made else self.start_time

    def copy_then_count(self, *arguments):
        copied_sha256 = self.copy_with_verified_sha256(*arguments)
        self.copies_made.append(arguments[1])
        return copied_sha256

    def end(self):
        for started in self.patches:
            started.stop()
        self.patches = []


def d_drive_with_free_bytes(test_case, free_bytes):
    disk_usage = shutil.disk_usage

    def free_space_of(path):
        if str(path).upper().startswith('D:'):
            return DiskUsage(free_bytes * 2, free_bytes, free_bytes)
        return disk_usage(path)

    usage = patch.object(cold_file_moves.shutil, 'disk_usage', side_effect=free_space_of)
    usage.start()
    test_case.addCleanup(usage.stop)
