import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from native_assets_lib.gltf import json_bytes
from native_store import cold_move_manifest, durable_cold_copies
from native_store.interprocess_lock import LaneInUseError, lane_sharing_lock
from native_store.cold_file_moves import ColdArtifactsError
from native_store.durable_cold_copies import copy_with_verified_sha256
from native_store.unit_ledger import BATCH_MINIMUM_FREE_BYTES
from native_store.verified_file_writes import sha256_hex
from native_store import move_cold_artifacts as cold_artifacts_command
from native_store.cold_file_moves import D_DRIVE_COLD_ROOT_FREE_BYTES_FLOOR
from native_store.cold_move_schedule import ColdMoveStoppedForWindowError, ColdMoveWindowRefusedError
from support.cold_move_windows import WindowAfterTheFirstCall
from native_store.cold_move_manifest import run_cold_folder_restore
from native_store.move_cold_artifacts import move_cold_folder, planned_cold_folder_report, plan_report, require_movable_folder, run_cold_artifacts_restore, surveyed_files
from support.cold_move_windows import (GIBIBYTE, ColdRootFillingAfterTheFirstCall, FakeColdMoveSchedule, cold_root_with_free_bytes, d_drive_with_free_bytes,
                                       schedule_inside_the_church_relay_disk_window, window_after_the_first_cold_copy,
                                       window_after_the_first_removed_group)
from support.cold_move_windows import cold_roots_allowed_on_the_ssd_drive_of
from support.second_volume_simulation import simulate_a_second_volume
from support.shared_lane_fixture import file_number, link_count, payload_of, write_file

FIRST_PAYLOAD = payload_of('first cold file')
SECOND_PAYLOAD = payload_of('second cold file', 6000)
SHARED_PAYLOAD = payload_of('file with a name outside the folder', 5000)
PAST_MODIFICATION_TIME_NS = 1_700_000_000 * 10 ** 9


def git(*arguments):
    subprocess.run(['git', '-c', 'user.name=cold-fixture', '-c', 'user.email=cold-fixture@example.invalid', *arguments],
                   check=True, capture_output=True)


def tree_bytes_and_times(folder):
    return {path.relative_to(folder).as_posix(): (path.read_bytes(), path.stat().st_mtime_ns)
            for path in sorted(folder.rglob('*')) if path.is_file()}


class ColdArtifactsTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.temporary_root = Path(temporary_directory.name).resolve()
        self.main_checkout = self.temporary_root / 'main-checkout'
        self.lane_checkout = self.temporary_root / 'l2b-cold-fixture'
        git('init', '--quiet', str(self.main_checkout))
        git('-C', str(self.main_checkout), 'commit', '--quiet', '--allow-empty', '-m', 'fixture')
        git('-C', str(self.main_checkout), 'worktree', 'add', '--quiet', str(self.lane_checkout))
        self.addCleanup(git, '-C', str(self.main_checkout), 'worktree', 'remove', '--force', str(self.lane_checkout))
        self.cold_root = self.temporary_root / 'cold'
        FakeColdMoveSchedule(self)
        self.folder = self.lane_checkout / 'artifacts' / 'scratch-02-31'
        self.first = write_file(self.folder / 'first.bin', FIRST_PAYLOAD)
        write_file(self.folder / 'nested' / 'second.bin', SECOND_PAYLOAD)
        os.link(self.first, self.folder / 'nested' / 'first-again.bin')
        shared = write_file(self.folder / 'shared.bin', SHARED_PAYLOAD)
        os.link(shared, self.temporary_root / 'outside-name.bin')
        for path in self.folder.rglob('*'):
            if path.is_file():
                os.utime(path, ns=(PAST_MODIFICATION_TIME_NS, PAST_MODIFICATION_TIME_NS))

    def simulate_a_cold_volume(self):
        simulate_a_second_volume(self)
        cold_roots_allowed_on_the_ssd_drive_of(self, self.cold_root)

    def test_a_plan_counts_files_bytes_and_only_the_bytes_whose_every_name_is_inside_the_folder(self):
        before = tree_bytes_and_times(self.folder)
        report = plan_report(self.folder, surveyed_files(self.folder))
        self.assertEqual((report['files'], report['distinctFiles'], report['bytes'], report['bytesFreed'], report['newestModification']),
                         (4, 3, len(FIRST_PAYLOAD) + len(SECOND_PAYLOAD) + len(SHARED_PAYLOAD), len(FIRST_PAYLOAD) + len(SECOND_PAYLOAD),
                          PAST_MODIFICATION_TIME_NS))
        self.assertEqual(tree_bytes_and_times(self.folder), before)

    def test_a_move_then_a_restore_gives_byte_identical_files_with_their_modification_times_and_hard_links(self):
        self.simulate_a_cold_volume()
        before = tree_bytes_and_times(self.folder)
        moved = move_cold_folder(self.folder, self.cold_root)
        self.assertFalse(self.folder.exists())
        cold_tree = tree_bytes_and_times(Path(moved['coldFolder']))
        self.assertEqual({relative: cold_tree[relative] for relative in ('first.bin', 'nested/second.bin', 'shared.bin')},
                         {relative: before[relative] for relative in ('first.bin', 'nested/second.bin', 'shared.bin')})
        cold_files = sorted(path.relative_to(moved['coldFolder']).as_posix() for path in Path(moved['coldFolder']).rglob('*') if path.is_file())
        self.assertEqual(cold_files, ['cold-manifest.json', 'first.bin', 'nested/second.bin', 'shared.bin'])
        restored = run_cold_artifacts_restore(moved['pointer'])
        self.assertEqual(restored['restoredNames'], 4)
        self.assertEqual(tree_bytes_and_times(self.folder), before)
        self.assertEqual((file_number(self.folder / 'nested' / 'first-again.bin'), link_count(self.first)), (file_number(self.first), 2))
        self.assertFalse(Path(moved['pointer']).exists())
        self.assertTrue((Path(moved['coldFolder']) / 'first.bin').is_file())

    def test_folders_that_never_move_are_refused(self):
        self.simulate_a_cold_volume()
        private_preview = self.lane_checkout / 'artifacts' / 'private-preview'
        private_preview.mkdir(parents=True)
        main_checkout_folder = self.main_checkout / 'artifacts' / 'native-parity'
        main_checkout_folder.mkdir(parents=True)
        cases = ((private_preview, 'holds secrets that never leave their checkout'),
                 (main_checkout_folder, 'the main checkout artifacts move only with the owner'),
                 (self.folder / 'nested', 'only a folder directly under a checkout artifacts folder moves'))
        for folder, message in cases:
            with self.subTest(folder=folder.name):
                with self.assertRaisesRegex(ColdArtifactsError, message):
                    move_cold_folder(folder, self.cold_root)
        self.assertFalse(self.cold_root.exists())

    def test_a_cold_folder_that_a_cold_root_relocation_wrote_is_refused_and_left_untouched(self):
        self.simulate_a_cold_volume()
        cold_folder = self.cold_root / self.lane_checkout.name / self.folder.name
        relocated = write_file(cold_folder / 'first.bin', b'the only copy after a relocation')
        for marker_name in ('relocated-files.json', 'relocation-in-progress.json'):
            with self.subTest(marker_name=marker_name):
                marker = write_file(cold_folder / marker_name, b'{}')
                with self.assertRaisesRegex(ColdArtifactsError, f'holds {marker_name}, so it belongs to a cold root relocation'):
                    move_cold_folder(self.folder, self.cold_root)
                with self.assertRaisesRegex(ColdArtifactsError, f'holds {marker_name}, so it belongs to a cold root relocation'):
                    planned_cold_folder_report(self.folder, self.cold_root)
                marker.unlink()
        self.assertEqual((relocated.read_bytes(), self.first.read_bytes()), (b'the only copy after a relocation', FIRST_PAYLOAD))

    def test_a_name_that_cold_folders_keep_for_themselves_is_refused_at_every_depth_before_any_copy_by_the_move_and_its_plan(self):
        self.simulate_a_cold_volume()
        for relative in ('Cold-Manifest.json', 'relocated-files.json', 'relocation-in-progress.json/inner.bin', 'nested/cold-manifest.json',
                         'nested/Relocated-Files.json/deeper/inner.bin', 'cold-manifest.json.abc.tmp', 'nested/cold-manifest.restored.json.x1.TMP'):
            with self.subTest(relative=relative):
                reserved = write_file(self.folder / relative, b'the only bytes of the owner')
                with self.assertRaisesRegex(ColdArtifactsError, 'carries the name .* that cold folders keep for their own files .1 such files.'):
                    move_cold_folder(self.folder, self.cold_root)
                with self.assertRaisesRegex(ColdArtifactsError, 'carries the name .* that cold folders keep for their own files .1 such files.'):
                    planned_cold_folder_report(self.folder, None)
                self.assertEqual((reserved.read_bytes(), self.cold_root.exists()), (b'the only bytes of the owner', False))
                reserved.unlink()
        write_file(self.folder / 'nested' / 'cold-manifest.json.bak', b'a name of the owner')
        move_cold_folder(self.folder, self.cold_root)
        self.assertEqual((self.cold_root / self.lane_checkout.name / self.folder.name / 'nested' / 'cold-manifest.json.bak').read_bytes(),
                         b'a name of the owner')

    def test_a_cold_root_on_the_hot_drive_or_on_the_source_volume_is_refused(self):
        with self.assertRaisesRegex(ColdArtifactsError, 'a cold root lives only on the SSDs D:, E:, never on the hot drive C:'):
            move_cold_folder(self.folder, self.cold_root)
        cold_roots_allowed_on_the_ssd_drive_of(self, self.cold_root)
        with self.assertRaisesRegex(ColdArtifactsError, 'the cold root is on the volume of the moved folder'):
            move_cold_folder(self.folder, self.cold_root)
        self.assertTrue(self.first.is_file())

    def test_a_junction_inside_the_folder_is_refused_before_any_copy(self):
        try:
            import _winapi
        except ImportError as error:
            self.skipTest(f'NTFS junctions unavailable: {error}')
        self.simulate_a_cold_volume()
        junction_target = self.temporary_root / 'junction-target'
        junction_target.mkdir()
        _winapi.CreateJunction(str(junction_target), str(self.folder / 'junction'))
        self.addCleanup(os.rmdir, self.folder / 'junction')
        with self.assertRaisesRegex(ColdArtifactsError, 'a junction or symlink inside a cold artifacts folder is refused'):
            move_cold_folder(self.folder, self.cold_root)
        self.assertFalse(self.cold_root.exists())

    def test_a_folder_that_is_itself_a_junction_is_refused_and_its_target_stays(self):
        try:
            import _winapi
        except ImportError as error:
            self.skipTest(f'NTFS junctions unavailable: {error}')
        self.simulate_a_cold_volume()
        junction_target = self.temporary_root / 'junction-target'
        target_file = junction_target / 'kept.bin'
        junction_target.mkdir()
        target_file.write_bytes(FIRST_PAYLOAD)
        junction = self.lane_checkout / 'artifacts' / 'scratch-junction'
        _winapi.CreateJunction(str(junction_target), str(junction))
        self.addCleanup(os.rmdir, junction)
        for run in (lambda: move_cold_folder(junction, self.cold_root), lambda: require_movable_folder(junction)):
            with self.assertRaisesRegex(ValueError, '^Symlink/junction/reparse boundary refused'):
                run()
        self.assertEqual((target_file.read_bytes(), self.cold_root.exists()), (FIRST_PAYLOAD, False))

    def test_a_lane_store_folder_with_a_lane_in_use_is_refused_and_stays(self):
        self.simulate_a_cold_volume()
        lane_stores = self.lane_checkout / 'artifacts' / 'lane-store'
        write_file(lane_stores / 'world' / 'l2' / 'tile.bin', FIRST_PAYLOAD)
        with lane_sharing_lock(lane_stores / 'world' / 'work'):
            with self.assertRaisesRegex(LaneInUseError, 'lane world is in use'):
                move_cold_folder(lane_stores, self.cold_root)
        self.assertEqual((lane_stores / 'world' / 'l2' / 'tile.bin').read_bytes(), FIRST_PAYLOAD)
        moved = move_cold_folder(lane_stores, self.cold_root)
        self.assertEqual((moved['files'], lane_stores.exists()), (1, False))

    def test_a_source_changed_after_its_cold_copy_keeps_its_name_and_the_move_reports_how_to_restore(self):
        self.simulate_a_cold_volume()

        def copy_then_change_the_first_source(source_path, destination, modification_time_ns, pinned_sha256, expected_byte_count):
            copied_sha256 = copy_with_verified_sha256(source_path, destination, modification_time_ns, pinned_sha256, expected_byte_count)
            if source_path == self.first:
                self.first.write_bytes(b'bytes written after the cold copy')
            return copied_sha256

        with patch.object(cold_move_manifest, 'copy_with_verified_sha256', copy_then_change_the_first_source):
            moved = move_cold_folder(self.folder, self.cold_root)
        self.assertEqual(sorted(refusal['reason'] for refusal in moved['refusedGroups']),
                         sorted(f'{path} changed after its cold copy' for path in (self.first, self.folder / 'nested' / 'first-again.bin')))
        self.assertEqual(moved['restoreCommand'], f'python -B scripts/native_store/move_cold_artifacts.py --restore {moved["pointer"]}')
        self.assertEqual(self.first.read_bytes(), b'bytes written after the cold copy')

    def test_a_folder_holding_a_path_its_scripts_pin_is_refused_and_stays(self):
        self.simulate_a_cold_volume()
        write_file(self.lane_checkout / 'scripts' / 'combat_proof.py', b"PROOF = {'path': 'artifacts/scratch-02-31/nested/second.bin'}\n")
        before = tree_bytes_and_times(self.folder)
        for run in (lambda: move_cold_folder(self.folder, self.cold_root), lambda: require_movable_folder(self.folder)):
            with self.assertRaisesRegex(ColdArtifactsError, 'pin names inside .* so it stays: artifacts/scratch-02-31/nested/second.bin$'):
                run()
        self.assertEqual((tree_bytes_and_times(self.folder), self.cold_root.exists()), (before, False))

    def test_a_source_that_differs_from_its_pin_or_changes_while_it_is_copied_is_refused_and_leaves_no_copy(self):
        destination = self.temporary_root / 'copies' / 'first.bin'
        with self.assertRaisesRegex(ValueError, 'not its pin'):
            copy_with_verified_sha256(self.first, destination, PAST_MODIFICATION_TIME_NS, sha256_hex(b'the pinned bytes'), len(FIRST_PAYLOAD))
        write_hashed_source_chunks = durable_cold_copies.write_hashed_source_chunks

        def copy_a_flipped_bit(source_path, stream):
            write_hashed_source_chunks(source_path, stream)
            stream.seek(0)
            stream.write(b'X')
            return sha256_hex(b'X' + FIRST_PAYLOAD[1:])

        with patch.object(durable_cold_copies, 'write_hashed_source_chunks', copy_a_flipped_bit):
            with self.assertRaisesRegex(ValueError, 'changed while it was copied'):
                copy_with_verified_sha256(self.first, destination, PAST_MODIFICATION_TIME_NS, None, len(FIRST_PAYLOAD))
            with self.assertRaisesRegex(ValueError, 'not its pin'):
                copy_with_verified_sha256(self.first, destination, PAST_MODIFICATION_TIME_NS, sha256_hex(FIRST_PAYLOAD), len(FIRST_PAYLOAD))
        self.assertEqual(list((self.temporary_root / 'copies').iterdir()), [])

    def test_a_restore_onto_a_destination_with_other_bytes_is_refused_and_keeps_it(self):
        self.simulate_a_cold_volume()
        moved = move_cold_folder(self.folder, self.cold_root)
        write_file(self.first, b'bytes of another writer')
        with self.assertRaisesRegex(ColdArtifactsError, '^1 manifest rows cannot be restored, so nothing was restored'):
            run_cold_artifacts_restore(moved['pointer'])
        self.assertEqual((self.first.read_bytes(), (self.folder / 'nested' / 'second.bin').exists()), (b'bytes of another writer', False))

    def test_a_restore_of_another_tool_s_pointer_is_refused(self):
        pointer = write_file(self.lane_checkout / 'artifacts' / 'cold-moves' / 'history-2026-12-01.json', json_bytes({
            'schemaVersion': 3, 'moveKind': 'lane-history', 'sourceFolder': (self.lane_checkout / 'artifacts' / 'lane-store').as_posix(),
            'coldFolder': (self.cold_root / 'history').as_posix(), 'files': []}))
        with self.assertRaisesRegex(ColdArtifactsError, 'records a lane-history move, not a cold-artifacts move'):
            run_cold_artifacts_restore(pointer)
        self.assertTrue(pointer.is_file())

    def run_plan_command(self, cold_root):
        output = io.StringIO()
        with patch.object(cold_artifacts_command, 'run_at_below_normal_priority'), contextlib.redirect_stdout(output):
            exit_code = cold_artifacts_command.main(['--plan', '--cold-root', str(cold_root), str(self.folder)])
        return exit_code, json.loads(output.getvalue())

    def test_a_move_and_a_restore_inside_the_church_relay_disk_window_are_refused_and_a_plan_runs(self):
        self.simulate_a_cold_volume()
        schedule = schedule_inside_the_church_relay_disk_window(self)
        before = tree_bytes_and_times(self.folder)
        with self.assertRaisesRegex(ColdMoveWindowRefusedError, 'cold artifacts move on [A-Z]: is refused on DATABASE-PC: inside church livestream'):
            move_cold_folder(self.folder, self.cold_root)
        self.assertEqual((tree_bytes_and_times(self.folder), self.cold_root.exists()), (before, False))
        self.assertEqual(self.run_plan_command(self.cold_root)[0], 0)
        schedule.active_window = None
        moved = move_cold_folder(self.folder, self.cold_root)
        schedule.active_window = {'reason': 'church livestream relay VM disk'}
        with self.assertRaisesRegex(ColdMoveWindowRefusedError, 'cold artifacts restore on [A-Z]: is refused'):
            run_cold_artifacts_restore(moved['pointer'])
        self.assertEqual((self.folder.exists(), Path(moved['pointer']).is_file()), (False, True))
        self.assertEqual(schedule.requested_drives, [self.cold_root.drive.upper()] * 3)

    def test_a_move_stops_before_its_next_copy_when_a_window_starts_and_a_rerun_resumes_it(self):
        self.simulate_a_cold_volume()
        before = tree_bytes_and_times(self.folder)
        window = window_after_the_first_cold_copy(self)
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'stopped before the window on [A-Z]: that started at'):
            move_cold_folder(self.folder, self.cold_root)
        cold_folder = self.cold_root / self.lane_checkout.name / self.folder.name
        self.assertEqual((len(window.calls_made), tree_bytes_and_times(self.folder), (cold_folder / 'cold-manifest.json').exists()),
                         (1, before, False))
        window.end()
        resumed = move_cold_folder(self.folder, self.cold_root)
        self.assertEqual((resumed['reusedColdCopies'], resumed['refusedGroups'], self.folder.exists()), (1, [], False))

    def test_a_move_stopped_after_its_first_removed_name_finishes_the_removal_when_run_again(self):
        self.simulate_a_cold_volume()
        before = tree_bytes_and_times(self.folder)
        window = window_after_the_first_removed_group(self)
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'the same command removes the names still in place after the window'):
            move_cold_folder(self.folder, self.cold_root)
        cold_folder = self.cold_root / self.lane_checkout.name / self.folder.name
        self.assertEqual((len(window.calls_made), len(tree_bytes_and_times(self.folder)), (cold_folder / 'cold-manifest.json').is_file()),
                         (1, len(before) - 1, True))
        window.end()
        finished = move_cold_folder(self.folder, self.cold_root)
        self.assertEqual((finished['finishedInterruptedRemoval'], finished['removedGroups'], finished['refusedGroups'], self.folder.exists()),
                         (True, len(before) - 1, [], False))
        run_cold_artifacts_restore(finished['pointer'])
        self.assertEqual(tree_bytes_and_times(self.folder), before)

    def test_a_finished_restore_leaves_no_live_manifest_and_a_later_move_reuses_its_copies(self):
        self.simulate_a_cold_volume()
        before = tree_bytes_and_times(self.folder)
        moved = move_cold_folder(self.folder, self.cold_root)
        run_cold_artifacts_restore(moved['pointer'])
        cold_folder = Path(moved['coldFolder'])
        self.assertEqual(((cold_folder / 'cold-manifest.json').exists(), (cold_folder / 'cold-manifest.restored.json').is_file()), (False, True))
        moved_again = move_cold_folder(self.folder, self.cold_root)
        self.assertEqual((moved_again['reusedColdCopies'], moved_again['refusedGroups'], self.folder.exists()), (3, [], False))
        self.assertEqual(((cold_folder / 'cold-manifest.json').is_file(), (cold_folder / 'cold-manifest.restored.json').exists()), (True, False))
        run_cold_artifacts_restore(moved_again['pointer'])
        self.assertEqual(tree_bytes_and_times(self.folder), before)

    def test_a_restore_stopped_before_its_read_back_reads_every_copied_name_back_when_run_again(self):
        self.simulate_a_cold_volume()
        moved = move_cold_folder(self.folder, self.cold_root)
        restored_names = [self.first, self.folder / 'nested' / 'first-again.bin', self.folder / 'nested' / 'second.bin', self.folder / 'shared.bin']

        def stop_at_the_first_read_back():
            if all(path.is_file() for path in restored_names):
                raise ColdMoveStoppedForWindowError('the window started')

        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'the window started'):
            run_cold_folder_restore(moved['pointer'], 'cold-artifacts', stop_at_the_first_read_back)
        self.assertEqual((self.first.is_file(), Path(moved['pointer']).is_file()), (True, True))
        sha256_of_file_from_disk = durable_cold_copies.sha256_of_file_from_disk

        def second_reads_back_otherwise(path):
            return '0' * 64 if Path(path) == self.folder / 'nested' / 'second.bin' else sha256_of_file_from_disk(path)

        with patch.object(durable_cold_copies, 'sha256_of_file_from_disk', side_effect=second_reads_back_otherwise):
            with self.assertRaisesRegex(ValueError, 'second.bin reads back from disk as 0+'):
                run_cold_folder_restore(moved['pointer'], 'cold-artifacts', lambda: None)
        self.assertTrue(Path(moved['pointer']).is_file())

    def test_a_move_whose_cold_root_falls_under_its_floor_mid_run_stops_before_its_next_copy(self):
        self.simulate_a_cold_volume()
        self.cold_root.mkdir()
        before = tree_bytes_and_times(self.folder)
        needed_bytes = planned_cold_folder_report(self.folder, None)['bytes']
        filling = ColdRootFillingAfterTheFirstCall(self, self.cold_root, needed_bytes + BATCH_MINIMUM_FREE_BYTES, BATCH_MINIMUM_FREE_BYTES,
                                                   cold_move_manifest, 'copy_with_verified_sha256')
        with self.assertRaisesRegex(ColdArtifactsError, 'the move stopped before writing more to the cold root, nothing was removed'):
            move_cold_folder(self.folder, self.cold_root)
        cold_folder = self.cold_root / self.lane_checkout.name / self.folder.name
        self.assertEqual((len(filling.calls_made), tree_bytes_and_times(self.folder), (cold_folder / 'cold-manifest.json').exists()),
                         (1, before, False))

    def test_a_move_whose_cold_root_falls_under_its_floor_before_the_manifest_stops_before_writing_it(self):
        self.simulate_a_cold_volume()
        self.cold_root.mkdir()
        before = tree_bytes_and_times(self.folder)
        needed_bytes = planned_cold_folder_report(self.folder, None)['bytes']
        ColdRootFillingAfterTheFirstCall(self, self.cold_root, needed_bytes + BATCH_MINIMUM_FREE_BYTES, BATCH_MINIMUM_FREE_BYTES, cold_move_manifest,
                                         'cold_manifest_rows')
        with self.assertRaisesRegex(ColdArtifactsError, 'the move stopped before writing more to the cold root, nothing was removed'):
            move_cold_folder(self.folder, self.cold_root)
        cold_folder = self.cold_root / self.lane_checkout.name / self.folder.name
        self.assertEqual(((cold_folder / 'cold-manifest.json').exists(), tree_bytes_and_times(self.folder)), (False, before))

    def test_a_resumed_move_near_the_free_space_floor_counts_the_copies_already_on_the_cold_root(self):
        self.simulate_a_cold_volume()
        window = window_after_the_first_cold_copy(self)
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'cold artifacts move stopped before the window'):
            move_cold_folder(self.folder, self.cold_root)
        window.end()
        bytes_already_copied = Path(window.calls_made[0][1]).stat().st_size
        bytes_to_copy = planned_cold_folder_report(self.folder, None)['bytes']
        cold_root_with_free_bytes(self, self.cold_root, bytes_to_copy - bytes_already_copied + BATCH_MINIMUM_FREE_BYTES)
        self.assertFalse(planned_cold_folder_report(self.folder, self.cold_root)['freeSpace']['coldFloorRefusesTheMove'])
        resumed = move_cold_folder(self.folder, self.cold_root)
        self.assertEqual((resumed['reusedColdCopies'], resumed['refusedGroups'], self.folder.exists()), (1, [], False))

    def test_an_interrupted_removal_checks_the_window_before_it_reads_back_each_name(self):
        self.stop_during_removal()
        sha256_of_file_from_disk, disk_reads = cold_move_manifest.sha256_of_file_from_disk, []

        def record_disk_read(path):
            disk_reads.append(Path(path))
            return sha256_of_file_from_disk(path)

        with patch.object(cold_move_manifest, 'sha256_of_file_from_disk', side_effect=record_disk_read):
            WindowAfterTheFirstCall(self, cold_artifacts_command, 'removal_refusal_of_a_name')
            with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'cold artifacts move stopped before the window'):
                move_cold_folder(self.folder, self.cold_root)
        self.assertEqual(len(disk_reads), 2)

    def stop_during_removal(self):
        self.simulate_a_cold_volume()
        window = window_after_the_first_removed_group(self)
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'the same command removes the names still in place after the window'):
            move_cold_folder(self.folder, self.cold_root)
        window.end()
        return self.cold_root / self.lane_checkout.name / self.folder.name

    def test_an_interrupted_removal_keeps_a_name_whose_cold_copy_reads_back_otherwise(self):
        cold_folder = self.stop_during_removal()
        damaged_copy = cold_folder / 'nested' / 'second.bin'
        damaged_copy.write_bytes(b'X' + damaged_copy.read_bytes()[1:])
        finished = move_cold_folder(self.folder, self.cold_root)
        self.assertEqual(sorted(tree_bytes_and_times(self.folder)), ['nested/second.bin'])
        self.assertEqual([refusal['names'] for refusal in finished['refusedGroups']], [['nested/second.bin']])
        self.assertIn('its cold copy', finished['refusedGroups'][0]['reason'])

    def test_an_interrupted_removal_refuses_a_manifest_that_names_another_folder(self):
        cold_folder = self.stop_during_removal()
        manifest = json.loads((cold_folder / 'cold-manifest.json').read_bytes())
        manifest_bytes = json.dumps({**manifest, 'sourceFolder': (self.lane_checkout / 'artifacts' / 'other').as_posix()}).encode()
        for path in (cold_folder / 'cold-manifest.json', self.lane_checkout / 'artifacts' / 'cold-moves' / 'scratch-02-31.json'):
            path.write_bytes(manifest_bytes)
        remaining = tree_bytes_and_times(self.folder)
        with self.assertRaisesRegex(ColdArtifactsError, 'records .* not '):
            move_cold_folder(self.folder, self.cold_root)
        self.assertEqual(tree_bytes_and_times(self.folder), remaining)

    def test_an_interrupted_removal_of_the_lane_store_folder_finishes_with_its_lane_locks_released(self):
        self.simulate_a_cold_volume()
        lane_stores = self.lane_checkout / 'artifacts' / 'lane-store'
        write_file(lane_stores / 'world' / 'l2' / 'tile.bin', FIRST_PAYLOAD)
        write_file(lane_stores / 'world' / 'l2' / 'second-tile.bin', SECOND_PAYLOAD)
        window = window_after_the_first_removed_group(self)
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'removes the names still in place'):
            move_cold_folder(lane_stores, self.cold_root)
        window.end()
        finished = move_cold_folder(lane_stores, self.cold_root)
        self.assertEqual((finished['finishedInterruptedRemoval'], finished['refusedGroups'], lane_stores.exists()), (True, [], False))

    def test_a_restore_stopped_after_its_read_back_keeps_its_manifest_and_pointer_and_finishes_when_run_again(self):
        self.simulate_a_cold_volume()
        before = tree_bytes_and_times(self.folder)
        moved = move_cold_folder(self.folder, self.cold_root)
        window = WindowAfterTheFirstCall(self, cold_move_manifest, 'require_copies_on_disk')
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'cold artifacts restore stopped before the window'):
            run_cold_artifacts_restore(moved['pointer'])
        cold_folder = Path(moved['coldFolder'])
        self.assertEqual(((cold_folder / 'cold-manifest.json').is_file(), Path(moved['pointer']).is_file()), (True, True))
        window.end()
        run_cold_artifacts_restore(moved['pointer'])
        self.assertEqual((tree_bytes_and_times(self.folder), (cold_folder / 'cold-manifest.restored.json').is_file()), (before, True))

    def test_a_restore_stopped_by_a_window_through_the_command_keeps_its_pointer_and_finishes_when_run_again(self):
        self.simulate_a_cold_volume()
        before = tree_bytes_and_times(self.folder)
        moved = move_cold_folder(self.folder, self.cold_root)
        window = window_after_the_first_cold_copy(self)
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'cold artifacts restore stopped before the window'):
            run_cold_artifacts_restore(moved['pointer'])
        self.assertEqual((len(window.calls_made), Path(moved['pointer']).is_file()), (1, True))
        window.end()
        run_cold_artifacts_restore(moved['pointer'])
        self.assertEqual(tree_bytes_and_times(self.folder), before)

    def test_a_window_that_starts_while_the_manifest_rows_are_built_stops_before_the_manifest_is_written(self):
        self.simulate_a_cold_volume()
        before = tree_bytes_and_times(self.folder)
        WindowAfterTheFirstCall(self, cold_move_manifest, 'cold_manifest_rows')
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'cold artifacts move stopped before the window'):
            move_cold_folder(self.folder, self.cold_root)
        cold_folder = self.cold_root / self.lane_checkout.name / self.folder.name
        self.assertEqual(((cold_folder / 'cold-manifest.json').exists(), tree_bytes_and_times(self.folder)), (False, before))

    def test_a_window_that_starts_during_a_reuse_check_stops_before_a_replacement_copy_is_written(self):
        self.simulate_a_cold_volume()
        WindowAfterTheFirstCall(self, cold_move_manifest, 'reusable_cold_copy_sha256')
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'cold artifacts move stopped before the window'):
            move_cold_folder(self.folder, self.cold_root)
        cold_folder = self.cold_root / self.lane_checkout.name / self.folder.name
        self.assertEqual([path for path in cold_folder.rglob('*') if path.is_file()], [])

    def test_a_move_onto_d_inside_a_window_is_refused_before_it_touches_d(self):
        schedule_inside_the_church_relay_disk_window(self)
        d_drive = d_drive_with_free_bytes(self, 1000 * GIBIBYTE)
        with self.assertRaisesRegex(ColdMoveWindowRefusedError, 'cold artifacts move on D: is refused'):
            move_cold_folder(self.folder, Path('D:/l2b-cold-test-root-never-written'))
        self.assertEqual((d_drive.accesses, d_drive.writes), ([], []))

    def assert_a_window_starting_after_stops_the_move_before_it_touches_d(self, waited_function_name):
        d_drive = d_drive_with_free_bytes(self, 1000 * GIBIBYTE)
        window = WindowAfterTheFirstCall(self, cold_artifacts_command, waited_function_name)
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'cold artifacts move stopped before the window'):
            move_cold_folder(self.folder, Path('D:/l2b-cold-test-root-never-written'))
        self.assertEqual((d_drive.accesses_from(window.window_start), d_drive.writes), ([], []))

    def test_a_window_that_starts_while_the_move_waits_for_its_lane_locks_stops_before_it_touches_d(self):
        self.assert_a_window_starting_after_stops_the_move_before_it_touches_d('held_lane_locks_of')

    def test_a_window_that_starts_while_the_move_surveys_its_folder_stops_before_it_touches_d(self):
        self.assert_a_window_starting_after_stops_the_move_before_it_touches_d('plan_report')

    def test_d_is_a_cold_root_and_a_move_that_would_leave_it_under_its_free_space_floor_is_refused(self):
        d_cold_root = Path('D:/l2b-cold-test-root-never-written')
        needed_bytes = planned_cold_folder_report(self.folder, None)['bytes']
        d_drive = d_drive_with_free_bytes(self, needed_bytes + D_DRIVE_COLD_ROOT_FREE_BYTES_FLOOR - 1)
        exit_code, plan = self.run_plan_command(d_cold_root)
        self.assertEqual((exit_code, plan[0]['freeSpace']['coldFreeBytesFloor'], plan[0]['freeSpace']['coldFloorRefusesTheMove']),
                         (0, 100 * GIBIBYTE, True))
        with self.assertRaisesRegex(ColdArtifactsError, f'plus the floor of {100 * GIBIBYTE} exceed'):
            move_cold_folder(self.folder, d_cold_root)
        self.assertEqual((self.first.is_file(), d_drive.writes), (True, []))
        d_drive.free_bytes = needed_bytes + D_DRIVE_COLD_ROOT_FREE_BYTES_FLOOR
        self.assertFalse(self.run_plan_command(d_cold_root)[1][0]['freeSpace']['coldFloorRefusesTheMove'])


if __name__ == '__main__':
    unittest.main()
