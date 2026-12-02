from __future__ import annotations

from datetime import datetime
from pathlib import Path
import subprocess

from native_store.cold_file_moves import ColdArtifactsError
from native_store.unit_ledger import MACHINE_SCHEDULE_EXIT_INSIDE_WINDOW, read_machine_schedule, require_host_clock_on_riga_time


class ColdMoveWindowRefusedError(ColdArtifactsError):
    pass


class ColdMoveStoppedForWindowError(ColdArtifactsError):
    pass


def current_time():
    return datetime.now().astimezone()


def cold_drive_of(path):
    drive = Path(path).absolute().drive
    if not drive:
        raise ColdArtifactsError(f'the cold location has no drive letter: {path}')
    return drive.upper()


class ColdMoveWindowGuard:
    def __init__(self, drive, next_window_start, run_name):
        self.drive, self.next_window_start, self.run_name = drive, next_window_start, run_name

    def require_before_next_window(self):
        if self.next_window_start is not None and current_time() >= self.next_window_start:
            raise ColdMoveStoppedForWindowError(
                f'the {self.run_name} stopped before the window on {self.drive} that started at {self.next_window_start.isoformat()}; '
                f'nothing more was copied, read back or removed, and the same command resumes it after the window')


def read_drive_schedule(drive, run_command=subprocess.run):
    def run_with_drive(command, **options):
        return run_command([*command, '--drive', drive], **options)

    exit_code, schedule, schedule_message = read_machine_schedule(run_with_drive)
    if not (schedule.get('drive') == drive and 'nextWindowStart' in schedule
            and (schedule['nextWindowStart'] is None or isinstance(schedule['nextWindowStart'], str))):
        raise ColdArtifactsError(f'the machine schedule gave no window start for drive {drive}: {schedule!r}')
    return exit_code, schedule, schedule_message


def start_cold_move_window_guard(cold_location, run_name):
    drive = cold_drive_of(cold_location)
    exit_code, schedule, schedule_message = read_drive_schedule(drive)
    if exit_code == MACHINE_SCHEDULE_EXIT_INSIDE_WINDOW:
        raise ColdMoveWindowRefusedError(f'the {run_name} on {drive} is refused on {schedule["host"]}: {schedule_message}')
    require_host_clock_on_riga_time(schedule['rigaTime'], current_time())
    next_window_start = schedule['nextWindowStart']
    return ColdMoveWindowGuard(drive, None if next_window_start is None else datetime.fromisoformat(next_window_start.replace('Z', '+00:00')),
                               run_name)
