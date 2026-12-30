from __future__ import annotations

from datetime import datetime
import json
import subprocess
import time
from typing import NamedTuple

from native_store.unit_ledger import MACHINE_SCHEDULE_EXIT_OUTSIDE_WINDOW, UnitLedgerError

SCHEDULE_REREAD_SECONDS = 10 * 60


class KeptScheduleRead(NamedTuple):
    completed: subprocess.CompletedProcess
    read_at_seconds: float
    read_at: datetime
    next_window_start: datetime | None


def next_window_start_of(completed):
    try:
        text = json.loads(completed.stdout)['nextWindowStart']
        return None if text is None else datetime.fromisoformat(text).astimezone()
    except (ValueError, KeyError, TypeError) as error:
        raise UnitLedgerError(f'machine schedule check gave no next window start: {completed.stdout!r}') from error


class KeptMachineSchedule:
    def __init__(self, drive, *, run_command=subprocess.run, local_now=lambda: datetime.now().astimezone(), elapsed_seconds=time.monotonic):
        self.drive, self.run_command, self.local_now, self.elapsed_seconds = drive, run_command, local_now, elapsed_seconds
        self.kept_read = None

    def kept_read_still_holds(self):
        kept, now = self.kept_read, self.local_now()
        return (kept is not None and self.elapsed_seconds() - kept.read_at_seconds < SCHEDULE_REREAD_SECONDS
                and now >= kept.read_at and now.utcoffset() == kept.read_at.utcoffset()
                and (kept.next_window_start is None or now < kept.next_window_start))

    def __call__(self, command, **options):
        if self.kept_read_still_holds():
            return self.kept_read.completed
        self.kept_read = None
        read_at_seconds, read_at = self.elapsed_seconds(), self.local_now()
        completed = self.run_command([*command, '--drive', self.drive], **options)
        if completed.returncode == MACHINE_SCHEDULE_EXIT_OUTSIDE_WINDOW:
            self.kept_read = KeptScheduleRead(completed, read_at_seconds, read_at, next_window_start_of(completed))
        return completed
