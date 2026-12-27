import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from native_store import cold_move_schedule, relocate_cold_root as relocation_command
from native_store.canonical_json import canonical_json_bytes
from native_store.cold_move_manifest import COLD_MANIFEST_NAME, LANE_HISTORY_MOVE_KIND
from native_store.relocate_cold_root import planned_relocation, relocate_cold_root
from native_store.verified_file_writes import sha256_hex
from support.cold_move_windows import FakeColdMoveSchedule, cold_roots_allowed_on_the_ssd_drive_of
from support.shared_lane_fixture import payload_of, write_file

HISTORY_FOLDER = 'lane-checkout/history-2026-12-01'
LISTED_FOLDER = 'main-checkout/artifacts-20261130'
COPIED_PAYLOADS = {'actors/first.bin': payload_of('first history file', 5000), 'world/second.bin': payload_of('second history file', 3000)}
LINKED_NAME = 'actors/first-linked.bin'
LISTED_PAYLOADS = {'native-parity/research/proof.json': payload_of('pinned proof', 900), 'native-parity/run.log': payload_of('old log', 400)}
COPY_MODIFICATION_TIME_NS = 1_700_000_000_000_000_000


def interrupted_removal_of(folder):
    remove_name_groups = relocation_command.remove_name_groups

    def stop_in_the_folder(groups, require_before_next_window):
        if any(file.path.is_relative_to(folder) for group in groups for file in group):
            raise OSError('the hard drive stopped answering')
        return remove_name_groups(groups, require_before_next_window)
    return patch.object(relocation_command, 'remove_name_groups', side_effect=stop_in_the_folder)


class ColdRootRelocationFixture(unittest.TestCase):
    move_kind = LANE_HISTORY_MOVE_KIND

    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.root = Path(temporary_directory.name).resolve()
        self.source_root, self.target_root = self.root / 'hard-drive-cold', self.root / 'ssd-cold'
        self.restore_folder = self.root / 'lane-checkout' / 'artifacts' / 'lane-store'
        self.pointer = self.root / 'lane-checkout' / 'artifacts' / 'cold-moves' / 'history-2026-12-01.json'
        cold_roots_allowed_on_the_ssd_drive_of(self, self.target_root)
        self.schedule = FakeColdMoveSchedule(self)
        priority = patch.object(relocation_command, 'run_at_below_normal_priority')
        priority.start()
        self.addCleanup(priority.stop)
        rows = []
        for relative, payload in COPIED_PAYLOADS.items():
            os.utime(write_file(self.source_root / HISTORY_FOLDER / relative, payload), ns=(COPY_MODIFICATION_TIME_NS, COPY_MODIFICATION_TIME_NS))
            rows.append([relative, len(payload), sha256_hex(payload), COPY_MODIFICATION_TIME_NS, None, 2 if relative == 'actors/first.bin' else 1, []])
        first = COPIED_PAYLOADS['actors/first.bin']
        rows.append([LINKED_NAME, len(first), sha256_hex(first), COPY_MODIFICATION_TIME_NS, 'actors/first.bin', 2, []])
        self.manifest = {'schemaVersion': 3, 'moveKind': self.move_kind, 'sourceFolder': self.restore_folder.as_posix(),
                         'coldFolder': (self.source_root / HISTORY_FOLDER).as_posix(), 'files': rows}
        self.pointer_bytes = canonical_json_bytes(self.manifest)
        write_file(self.pointer, self.pointer_bytes)
        write_file(self.source_root / HISTORY_FOLDER / COLD_MANIFEST_NAME, self.pointer_bytes)
        for relative, payload in LISTED_PAYLOADS.items():
            write_file(self.source_root / LISTED_FOLDER / relative, payload)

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

    def drive_schedules(self, answer_of_read):
        self.schedule.stop()
        requested = []

        def read_drive_schedule(drive):
            requested.append(drive)
            exit_code, next_window_start, message = answer_of_read(len(requested))
            return exit_code, {'host': 'DATABASE-PC', 'drive': drive, 'rigaTime': cold_move_schedule.current_time().isoformat(timespec='seconds'),
                               'activeWindow': None, 'nextWindowStart': None if next_window_start is None else next_window_start.isoformat()}, message

        reader = patch.object(cold_move_schedule, 'read_drive_schedule', side_effect=read_drive_schedule)
        reader.start()
        self.addCleanup(reader.stop)
        return requested

    def relocate(self, pointers=None):
        return relocate_cold_root(self.source_root, self.target_root, [self.pointer] if pointers is None else pointers, [LISTED_FOLDER])

    def plan(self, pointers=None):
        return planned_relocation(self.source_root, self.target_root, [self.pointer] if pointers is None else pointers, [LISTED_FOLDER])

    def command_line(self, *flags):
        return ['--from', str(self.source_root), '--to', str(self.target_root), '--pointer', str(self.pointer),
                '--folder-without-manifest', LISTED_FOLDER, *flags]

    def write_pointer(self, name, cold_folder):
        pointer = self.root / 'other-checkout' / 'artifacts' / 'cold-moves' / name
        write_file(pointer, canonical_json_bytes({**self.manifest, 'coldFolder': cold_folder}))
        return pointer

    def assert_history_is_on_the_target(self):
        target_folder = self.target_root / HISTORY_FOLDER
        pointer_bytes = self.pointer.read_bytes()
        self.assertEqual((json.loads(pointer_bytes)['coldFolder'], (target_folder / COLD_MANIFEST_NAME).read_bytes()),
                         (target_folder.as_posix(), pointer_bytes))
        self.assertEqual(json.loads(pointer_bytes)['files'], self.manifest['files'])
        for relative, payload in COPIED_PAYLOADS.items():
            self.assertEqual(((target_folder / relative).read_bytes(), (target_folder / relative).stat().st_mtime_ns), (payload, COPY_MODIFICATION_TIME_NS))
        self.assertFalse((target_folder / LINKED_NAME).exists())
