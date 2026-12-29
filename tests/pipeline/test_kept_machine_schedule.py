from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from actors import convert_actors
from actors.actor_sound_batch import run_actor_sound_slice
from native_store.kept_machine_schedule import SCHEDULE_REREAD_SECONDS, KeptMachineSchedule
from native_store.unit_ledger import (BATCH_MINIMUM_FREE_BYTES, BatchPreflightRefusedError, FreeDiskFloorRefusedError, MachineWindowRefusedError,
                                      UnitLedgerError, require_batch_preflight)

RIGA_WINTER, RIGA_SUMMER = timezone(timedelta(hours=2)), timezone(timedelta(hours=3))
SUNDAY_WINDOW_START = datetime(2026, 11, 15, 10, 30, tzinfo=RIGA_WINTER)


class KeptMachineScheduleTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.project = Path(temporary_directory.name).resolve() / 'project'
        (self.project / 'artifacts').mkdir(parents=True)
        self.now, self.elapsed, self.free_bytes, self.reads = SUNDAY_WINDOW_START - timedelta(hours=2), 1000.0, BATCH_MINIMUM_FREE_BYTES * 2, []

    def advance(self, **duration):
        self.now += timedelta(**duration)
        self.elapsed += timedelta(**duration).total_seconds()

    def schedule(self, run_command):
        return KeptMachineSchedule('C:', run_command=run_command, local_now=lambda: self.now, elapsed_seconds=lambda: self.elapsed)

    def real_schedule_script(self, command, **options):
        self.reads.append(self.now)
        return subprocess.run([*command, '--host', 'DATABASE-PC', '--at', self.now.isoformat()], **options)

    def answering(self, next_window_start=None, exit_code=0, active_window=None, **changes):
        def run_command(command, **options):
            self.reads.append(self.now)
            document = {'host': 'DATABASE-PC', 'drive': 'C:', 'rigaTime': self.now.isoformat(), 'activeWindow': active_window,
                        'nextWindowStart': None if next_window_start is None else next_window_start.isoformat(), **changes}
            return subprocess.CompletedProcess(command, exit_code, json.dumps(document), 'inside a window')
        return run_command

    def preflight(self, schedule):
        return require_batch_preflight(self.project, 'actors', BATCH_MINIMUM_FREE_BYTES, run_command=schedule, local_now=lambda: self.now,
                                       disk_usage=lambda path: SimpleNamespace(free=self.free_bytes))

    def test_a_window_that_starts_in_the_middle_of_a_batch_stops_it_before_the_next_unit(self):
        self.now, converted = SUNDAY_WINDOW_START - timedelta(minutes=3), []
        schedule = self.schedule(self.real_schedule_script)

        def convert(run, bundle_key):
            converted.append((bundle_key, self.now))
            self.advance(seconds=80)
            return {'key': bundle_key}, bundle_key

        bundles = SimpleNamespace(keys=[f'npc:{index}' for index in range(1, 7)], sealed_store_state=lambda run, key: None, convert=convert,
                                  require_capacity=lambda run, planned, skipped: None, synchronize_store=mock.Mock(return_value=set()))
        with self.assertRaisesRegex(MachineWindowRefusedError, 'inside church livestream relay window Sun 10:30-14:30 Riga'):
            run_actor_sound_slice(None, bundles, 100, lambda: self.preflight(schedule))
        self.assertEqual([key for key, _ in converted], ['npc:1', 'npc:2', 'npc:3'])
        self.assertTrue(all(started < SUNDAY_WINDOW_START for _, started in converted))
        self.assertEqual(self.reads, [SUNDAY_WINDOW_START - timedelta(minutes=3), SUNDAY_WINDOW_START + timedelta(minutes=1)])
        self.assertEqual(list(bundles.synchronize_store.call_args.args[1]), ['npc:1', 'npc:2', 'npc:3'])

    def test_a_unit_that_would_start_exactly_at_the_window_start_is_refused(self):
        self.now = SUNDAY_WINDOW_START - timedelta(seconds=1)
        schedule = self.schedule(self.real_schedule_script)
        self.preflight(schedule)
        self.advance(seconds=1)
        with self.assertRaises(MachineWindowRefusedError):
            self.preflight(schedule)

    def test_the_schedule_is_read_once_for_ten_minutes_and_then_again(self):
        schedule = self.schedule(self.answering())
        for _ in range(3):
            self.preflight(schedule)
        self.advance(seconds=SCHEDULE_REREAD_SECONDS - 1)
        self.preflight(schedule)
        self.assertEqual((SCHEDULE_REREAD_SECONDS, len(self.reads)), (600, 1))
        self.advance(seconds=1)
        self.preflight(schedule)
        self.assertEqual(len(self.reads), 2)

    def test_a_window_added_to_the_schedule_file_stops_the_batch_at_the_next_read(self):
        answers = [self.answering(), self.answering(exit_code=2, active_window={'reason': 'added window'})]
        schedule = self.schedule(lambda command, **options: answers.pop(0)(command, **options))
        self.preflight(schedule)
        self.advance(seconds=SCHEDULE_REREAD_SECONDS)
        with self.assertRaises(MachineWindowRefusedError):
            self.preflight(schedule)

    def test_the_disk_floor_is_checked_before_every_unit_without_another_schedule_read(self):
        schedule = self.schedule(self.answering())
        self.preflight(schedule)
        self.free_bytes = BATCH_MINIMUM_FREE_BYTES - 1
        with self.assertRaisesRegex(FreeDiskFloorRefusedError, 'below the batch floor'):
            self.preflight(schedule)
        self.assertEqual(len(self.reads), 1)

    def test_a_clock_set_back_or_moved_to_another_offset_reads_the_schedule_again(self):
        schedule = self.schedule(self.answering())
        self.preflight(schedule)
        self.now -= timedelta(seconds=1)
        self.preflight(schedule)
        self.now = (self.now + timedelta(seconds=5)).astimezone(RIGA_SUMMER)
        self.preflight(schedule)
        self.assertEqual(len(self.reads), 3)

    def test_an_answer_inside_a_window_or_a_failed_check_is_never_kept(self):
        for run_command, refusal in ((self.answering(exit_code=2, active_window={'reason': 'window'}), BatchPreflightRefusedError),
                                     (self.answering(exit_code=1), UnitLedgerError)):
            with self.subTest(refusal=refusal.__name__):
                schedule, self.reads = self.schedule(run_command), []
                for _ in range(2):
                    with self.assertRaises(refusal):
                        self.preflight(schedule)
                self.assertEqual(len(self.reads), 2)

    def test_an_answer_without_a_readable_next_window_start_is_refused(self):
        for run_command in (self.answering(nextWindowStart='soon'), self.answering(nextWindowStart=5),
                            lambda command, **options: subprocess.CompletedProcess(command, 0, '{"host": "X"}', ''),
                            lambda command, **options: subprocess.CompletedProcess(command, 0, 'no json', '')):
            with self.assertRaisesRegex(UnitLedgerError, 'gave no next window start'):
                self.preflight(self.schedule(run_command))

    def test_the_actors_batches_keep_the_schedule_of_the_drive_of_their_store(self):
        self.assertEqual(convert_actors.MACHINE_SCHEDULE.drive, ROOT.drive)
        with mock.patch.multiple(convert_actors, require_batch_preflight=mock.DEFAULT, require_batch_name_limit_preflight=mock.DEFAULT) as preflights:
            convert_actors.lane_batch_preflight()
        self.assertIs(preflights['require_batch_preflight'].call_args.kwargs['run_command'], convert_actors.MACHINE_SCHEDULE)
        preflights['require_batch_name_limit_preflight'].assert_called_once()


if __name__ == '__main__':
    unittest.main()
