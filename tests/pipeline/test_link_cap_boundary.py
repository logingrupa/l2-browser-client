import ast
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from native_store import hard_link_name_limit
from native_store.converter_source_closure import FINGERPRINT_BOUNDARY_SOURCE_ROLES, process_scripts_source_index
from native_store.extended_length_paths import EXTENDED_LENGTH_PATH_PREFIX, extended_length_path
from native_store.hard_link_name_limit import linked_unless_at_the_name_limit
from native_store.linked_file_copy import link_or_copy_file
from native_store.step_source_modules import STEP_SOURCE_MODULES_BY_LANE
from support.shared_lane_fixture import link_count, payload_of, write_file

LINK_CAP_MODULES = ('native_store/hard_link_name_limit.py', 'native_store/extended_length_paths.py')
LINKING_BATCH_ENTRY_POINTS = ('actors/convert_actors.py', 'world/convert_tile.py', 'world/convert_tile_batch.py')
BATCH_PREFLIGHT_MODULE = 'native_store.unit_ledger'
ARCHIVE = payload_of('archive linked or copied at the name limit')


def every_step_closure():
    index = process_scripts_source_index()
    return {f'{lane_name}/{step}': index.closure_relative_paths(modules)
            for lane_name, steps in STEP_SOURCE_MODULES_BY_LANE.items() for step, modules in steps.items()}


def steps_whose_closure_holds(relative_path):
    return [step for step, closure in every_step_closure().items() if relative_path in closure]


def preflights_imported_by(relative_path):
    tree = ast.parse((ROOT / 'scripts' / relative_path).read_text(encoding='utf-8'))
    return sorted((node.module, alias.name) for node in ast.walk(tree) if isinstance(node, ast.ImportFrom)
                  for alias in node.names if 'preflight' in alias.name)


def folder_bytes_and_names(folder):
    return {path.relative_to(folder).as_posix(): (path.read_bytes(), link_count(path)) for path in sorted(folder.rglob('*')) if path.is_file()}


class LinkCapFingerprintBoundaryTests(unittest.TestCase):
    def test_each_link_cap_module_is_a_fingerprint_boundary_with_a_role_and_in_no_step_closure(self):
        for relative_path in LINK_CAP_MODULES:
            with self.subTest(relative_path=relative_path):
                self.assertTrue(FINGERPRINT_BOUNDARY_SOURCE_ROLES.get(relative_path))
                self.assertEqual(steps_whose_closure_holds(relative_path), [])

    def test_each_linking_batch_entry_point_is_in_no_step_closure(self):
        for relative_path in LINKING_BATCH_ENTRY_POINTS:
            with self.subTest(relative_path=relative_path):
                self.assertEqual(steps_whose_closure_holds(relative_path), [])

    def test_no_linking_batch_entry_point_imports_a_name_limit_preflight_beside_the_unit_ledger_preflight(self):
        for relative_path in LINKING_BATCH_ENTRY_POINTS:
            with self.subTest(relative_path=relative_path):
                self.assertEqual(preflights_imported_by(relative_path), [(BATCH_PREFLIGHT_MODULE, 'require_batch_preflight')])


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


if __name__ == '__main__':
    unittest.main()
