import contextlib
import io
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from actors import convert_actors
from native_store import hard_link_name_limit
from native_store.batch_name_limit import NameLimitRefusedError
from native_store.converter_source_closure import FINGERPRINT_BOUNDARY_SOURCE_ROLES, process_scripts_source_index
from native_store.extended_length_paths import EXTENDED_LENGTH_PATH_PREFIX, extended_length_path
from native_store.hard_link_name_limit import linked_unless_at_the_name_limit
from native_store.linked_file_copy import link_or_copy_file
from native_store.step_source_modules import STEP_SOURCE_MODULES_BY_LANE
from support.shared_lane_fixture import link_count, payload_of, write_file
from world import convert_tile, convert_tile_batch

LINK_CAP_MODULES = ('native_store/batch_name_limit.py', 'native_store/hard_link_name_limit.py', 'native_store/extended_length_paths.py')
NAME_LIMIT_PREFLIGHT_BATCH_ENTRY_POINTS = ('actors/convert_actors.py', 'world/convert_tile.py', 'world/convert_tile_batch.py')
ARCHIVE = payload_of('archive linked or copied at the name limit')
NAME_LIMIT_REFUSAL_TEXT = 'batch refused for lane by the name limit of the test'


def every_step_closure():
    index = process_scripts_source_index()
    return {f'{lane_name}/{step}': index.closure_relative_paths(modules)
            for lane_name, steps in STEP_SOURCE_MODULES_BY_LANE.items() for step, modules in steps.items()}


def steps_whose_closure_holds(relative_path):
    return [step for step, closure in every_step_closure().items() if relative_path in closure]


def folder_bytes_and_names(folder):
    return {path.relative_to(folder).as_posix(): (path.read_bytes(), link_count(path)) for path in sorted(folder.rglob('*')) if path.is_file()}


class LinkCapFingerprintBoundaryTests(unittest.TestCase):
    def test_each_link_cap_module_is_a_fingerprint_boundary_with_a_role_and_in_no_step_closure(self):
        for relative_path in LINK_CAP_MODULES:
            with self.subTest(relative_path=relative_path):
                self.assertTrue(FINGERPRINT_BOUNDARY_SOURCE_ROLES.get(relative_path))
                self.assertEqual(steps_whose_closure_holds(relative_path), [])

    def test_each_batch_entry_point_that_runs_the_name_limit_preflight_is_in_no_step_closure(self):
        for relative_path in NAME_LIMIT_PREFLIGHT_BATCH_ENTRY_POINTS:
            with self.subTest(relative_path=relative_path):
                self.assertEqual(steps_whose_closure_holds(relative_path), [])


class LinkCapOutputBytesTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.root = Path(temporary_directory.name).resolve()
        self.source = write_file(self.root / 'source' / 'asset.l2asset', ARCHIVE)

    def destination(self, folder_name):
        folder = self.root / folder_name
        folder.mkdir()
        return folder / 'asset.l2asset'

    def test_a_file_at_the_name_limit_gets_a_copy_holding_the_bytes_a_link_gives_and_the_source_keeps_its_bytes(self):
        linked = self.destination('linked')
        link_or_copy_file(self.source, linked)
        copied = self.destination('copied')
        with mock.patch.object(hard_link_name_limit, 'MAXIMUM_NAMES_PER_SHARED_FILE', link_count(self.source)):
            link_or_copy_file(self.source, copied)
        self.assertEqual((linked.read_bytes(), copied.read_bytes(), self.source.read_bytes()), (ARCHIVE, ARCHIVE, ARCHIVE))
        self.assertEqual((link_count(self.source), link_count(copied)), (2, 1))

    def test_a_file_at_the_name_limit_is_neither_linked_nor_written_by_the_link_attempt(self):
        destination = self.destination('refused')
        with mock.patch.object(hard_link_name_limit, 'MAXIMUM_NAMES_PER_SHARED_FILE', link_count(self.source)):
            self.assertFalse(linked_unless_at_the_name_limit(self.source, destination))
        self.assertEqual((destination.exists(), link_count(self.source), self.source.read_bytes()), (False, 1, ARCHIVE))

    def test_an_extended_length_path_names_the_same_file_and_writes_nothing(self):
        files_before = folder_bytes_and_names(self.root)
        spelled_path = extended_length_path(self.source)
        status, spelled_status = os.stat(self.source), os.stat(spelled_path)
        self.assertTrue(spelled_path.startswith(EXTENDED_LENGTH_PATH_PREFIX))
        self.assertEqual((spelled_status.st_dev, spelled_status.st_ino), (status.st_dev, status.st_ino))
        self.assertEqual(Path(spelled_path).read_bytes(), ARCHIVE)
        self.assertEqual(folder_bytes_and_names(self.root), files_before)


class BatchEntryNameLimitPreflightTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.project_root = Path(temporary_directory.name).resolve()
        self.no_work = mock.Mock(side_effect=AssertionError('work was done after a name limit refusal'))
        self.name_limit_preflight = mock.Mock(side_effect=NameLimitRefusedError(NAME_LIMIT_REFUSAL_TEXT))

    def run_main(self, main, arguments):
        standard_output, standard_error = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(standard_output), contextlib.redirect_stderr(standard_error):
            exit_code = main(arguments)
        return exit_code, standard_output.getvalue(), standard_error.getvalue()

    def test_convert_actors_runs_the_name_limit_preflight_after_the_batch_preflight_and_does_no_work_when_refused(self):
        preflight_calls = mock.Mock()
        preflight_calls.attach_mock(mock.Mock(), 'require_batch_preflight')
        preflight_calls.attach_mock(self.name_limit_preflight, 'require_batch_name_limit_preflight')
        with mock.patch.multiple(convert_actors, REPOSITORY_ROOT=self.project_root, require_actors_lane_store_output=mock.DEFAULT,
                                 require_reference_client=mock.DEFAULT, require_batch_preflight=preflight_calls.require_batch_preflight,
                                 require_batch_name_limit_preflight=self.name_limit_preflight, run_at_below_normal_priority=self.no_work,
                                 lane_batch_lock=self.no_work):
            outcome = self.run_main(convert_actors.main, ['--client', 'client', '--npc', '1'])
        self.assertEqual(outcome, (1, '', f'Actor conversion failed: {NAME_LIMIT_REFUSAL_TEXT}\n'))
        self.assertEqual(preflight_calls.mock_calls,
                         [mock.call.require_batch_preflight(self.project_root, 'actors', convert_actors.BATCH_MINIMUM_FREE_BYTES,
                                                            run_command=convert_actors.MACHINE_SCHEDULE),
                          mock.call.require_batch_name_limit_preflight(self.project_root, 'actors')])

    def test_the_actors_slice_preflight_runs_the_name_limit_preflight(self):
        with mock.patch.multiple(convert_actors, REPOSITORY_ROOT=self.project_root, require_batch_preflight=mock.DEFAULT,
                                 require_batch_name_limit_preflight=self.name_limit_preflight):
            with self.assertRaisesRegex(NameLimitRefusedError, NAME_LIMIT_REFUSAL_TEXT):
                convert_actors.lane_batch_preflight()
        self.name_limit_preflight.assert_called_once_with(self.project_root, 'actors')

    def test_convert_tile_runs_the_name_limit_preflight_and_does_no_work_when_refused(self):
        with mock.patch.multiple(convert_tile, REPOSITORY_ROOT=self.project_root, require_reference_client=mock.DEFAULT,
                                 require_batch_preflight=mock.DEFAULT, require_batch_name_limit_preflight=self.name_limit_preflight,
                                 run_at_below_normal_priority=self.no_work, lane_batch_lock=self.no_work):
            outcome = self.run_main(convert_tile.main, ['--client', 'client', '--map', '20_21', '--step', 'raw'])
        self.assertEqual(outcome, (1, '', f'Tile conversion failed: {NAME_LIMIT_REFUSAL_TEXT}\n'))
        self.name_limit_preflight.assert_called_once_with(self.project_root, 'world')

    def test_the_tile_batch_preflight_runs_the_name_limit_preflight_before_it_lowers_the_priority(self):
        batch_preflight_result = {'rigaTime': '2026-11-10T12:00:00+02:00', 'freeBytes': 1}
        with mock.patch.multiple(convert_tile_batch, require_batch_preflight=mock.Mock(return_value=batch_preflight_result),
                                 require_batch_name_limit_preflight=self.name_limit_preflight, run_at_below_normal_priority=self.no_work):
            with self.assertRaisesRegex(NameLimitRefusedError, NAME_LIMIT_REFUSAL_TEXT):
                convert_tile_batch.world_batch_preflight(self.project_root, 1)()
        self.name_limit_preflight.assert_called_once_with(self.project_root, 'world')


if __name__ == '__main__':
    unittest.main()
