import contextlib
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from native_assets import CONVERTER_SOURCE_MODULES
from native_store import drop_converter_cache_entry as drop_module
from native_store import store_paths
from native_store.converter_source_closure import process_scripts_source_index
from native_store.drop_converter_cache_entry import ConverterCacheEntryDropError, drop_converter_cache_entry
from native_store.step_source_modules import STEP_SOURCE_MODULES_BY_LANE
from native_store.store_paths import PIPELINE_TEST_RUN_ENVIRONMENT_VARIABLE, RealLaneStoreWriteRefusedError, StorePathError

LANE_NAME = 'world'
CONVERTER_FOLDER_NAME = 'static-mesh-converter'
DROPPED_INDEX_KEY = 'd' * 64
SAME_FOLDER_INDEX_KEY = 'e' * 64
OTHER_FOLDER_INDEX_KEY = 'f' * 64
CONTENT_FOLDER_NAME = '7' * 64
OTHER_CONTENT_FOLDER_NAME = '8' * 64
DROP_MODULE_RELATIVE_PATH = 'native_store/drop_converter_cache_entry.py'


def snapshot_tree(root):
    return {path.relative_to(root).as_posix(): path.read_bytes() for path in root.rglob('*') if path.is_file()}


class DropConverterCacheEntryTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.project = Path(temporary_directory.name).resolve() / 'project'
        self.lane_folder = self.project / 'artifacts' / 'lane-store' / LANE_NAME
        self.converter_folder = self.lane_folder / 'work' / CONVERTER_FOLDER_NAME
        for index_key, content_folder_name in ((DROPPED_INDEX_KEY, CONTENT_FOLDER_NAME), (SAME_FOLDER_INDEX_KEY, CONTENT_FOLDER_NAME),
                                               (OTHER_FOLDER_INDEX_KEY, OTHER_CONTENT_FOLDER_NAME)):
            self.write_index_record(index_key, {'directory': content_folder_name, 'dependencies': {}, 'outputs': {}})
        for content_folder_name in (CONTENT_FOLDER_NAME, OTHER_CONTENT_FOLDER_NAME):
            (self.converter_folder / content_folder_name).mkdir(parents=True)
            (self.converter_folder / content_folder_name / 'asset.l2asset').write_bytes(content_folder_name.encode('ascii'))

    def write_index_record(self, index_key, record):
        index_record_path = self.converter_folder / 'index' / f'{index_key}.json'
        index_record_path.parent.mkdir(parents=True, exist_ok=True)
        index_record_path.write_text(json.dumps(record), encoding='utf-8')
        return index_record_path

    def drop(self, index_key, converter_folder_name=CONVERTER_FOLDER_NAME, lane_name=LANE_NAME):
        return drop_converter_cache_entry(self.project, lane_name, converter_folder_name, index_key)

    def test_dropping_an_entry_removes_only_its_index_record_and_names_the_index_keys_still_naming_its_content_folder(self):
        before = snapshot_tree(self.lane_folder)
        dropped = self.drop(DROPPED_INDEX_KEY)
        self.assertEqual(dropped.index_record_path, self.converter_folder / 'index' / f'{DROPPED_INDEX_KEY}.json')
        self.assertEqual(dropped.content_folder, self.converter_folder / CONTENT_FOLDER_NAME)
        self.assertEqual(dropped.index_keys_still_naming_content_folder, [SAME_FOLDER_INDEX_KEY])
        expected = {path: payload for path, payload in before.items() if path != f'work/{CONVERTER_FOLDER_NAME}/index/{DROPPED_INDEX_KEY}.json'}
        self.assertEqual(snapshot_tree(self.lane_folder), expected)
        self.assertEqual(self.drop(SAME_FOLDER_INDEX_KEY).index_keys_still_naming_content_folder, [])
        self.assertTrue((self.converter_folder / CONTENT_FOLDER_NAME / 'asset.l2asset').is_file())

    def test_a_missing_or_malformed_key_and_a_record_naming_no_content_folder_are_refused_without_a_write(self):
        self.write_index_record('a' * 64, {'directory': '../l2'})
        before = snapshot_tree(self.lane_folder)
        with self.assertRaisesRegex(ConverterCacheEntryDropError, 'has no index entry'):
            self.drop('c' * 64)
        for index_key in ('D' * 64, 'd' * 63, '../' + 'd' * 61, 'd' * 64 + '.json', ''):
            with self.subTest(index_key=index_key), self.assertRaisesRegex(ConverterCacheEntryDropError, '64 lowercase hex'):
                self.drop(index_key)
        with self.assertRaisesRegex(ConverterCacheEntryDropError, 'names no content folder'):
            self.drop('a' * 64)
        self.assertEqual(snapshot_tree(self.lane_folder), before)

    def test_a_converter_folder_outside_the_lane_work_folder_or_an_unknown_lane_is_refused_without_a_write(self):
        outside_index_record = self.lane_folder / 'l2' / 'index' / f'{DROPPED_INDEX_KEY}.json'
        outside_index_record.parent.mkdir(parents=True)
        outside_index_record.write_text(json.dumps({'directory': CONTENT_FOLDER_NAME}), encoding='utf-8')
        before = snapshot_tree(self.lane_folder)
        for converter_folder_name in ('..', '../l2', '.', '', 'C:/x', '/x', 'static-mesh-converter\\..', f'{CONVERTER_FOLDER_NAME}/../../l2'):
            with self.subTest(converter_folder_name=converter_folder_name), self.assertRaises(StorePathError):
                self.drop(DROPPED_INDEX_KEY, converter_folder_name)
        with self.assertRaisesRegex(StorePathError, 'unknown lane'):
            self.drop(DROPPED_INDEX_KEY, lane_name='nowhere')
        self.assertEqual(snapshot_tree(self.lane_folder), before)

    def test_a_pipeline_test_run_refuses_to_drop_an_entry_in_the_real_lane_stores(self):
        with patch.dict(os.environ, {PIPELINE_TEST_RUN_ENVIRONMENT_VARIABLE: '1'}), \
                patch.object(store_paths, 'REAL_LANE_STORES_FOLDER', self.project / 'artifacts' / 'lane-store'), \
                self.assertRaisesRegex(RealLaneStoreWriteRefusedError, 'may not write the real lane stores'):
            self.drop(DROPPED_INDEX_KEY)
        self.assertTrue((self.converter_folder / 'index' / f'{DROPPED_INDEX_KEY}.json').is_file())

    def run_main(self, index_key):
        standard_output, standard_error = io.StringIO(), io.StringIO()
        with patch.object(drop_module, 'REPOSITORY_ROOT', self.project), contextlib.redirect_stdout(standard_output), \
                contextlib.redirect_stderr(standard_error):
            exit_code = drop_module.main(['--lane', LANE_NAME, '--converter-folder', CONVERTER_FOLDER_NAME, '--index-key', index_key])
        return exit_code, standard_output.getvalue(), standard_error.getvalue()

    def test_the_command_drops_the_entry_under_the_lane_lock_and_reports_its_content_folder(self):
        exit_code, standard_output, standard_error = self.run_main(OTHER_FOLDER_INDEX_KEY)
        self.assertEqual((exit_code, standard_error), (0, ''))
        self.assertEqual(json.loads(standard_output), {
            'droppedIndexRecord': (self.converter_folder / 'index' / f'{OTHER_FOLDER_INDEX_KEY}.json').as_posix(),
            'contentFolder': (self.converter_folder / OTHER_CONTENT_FOLDER_NAME).as_posix(), 'contentFolderExists': True,
            'indexKeysStillNamingContentFolder': []})
        self.assertFalse((self.converter_folder / 'index' / f'{OTHER_FOLDER_INDEX_KEY}.json').exists())

    def test_the_command_exits_one_with_the_reason_for_a_missing_key(self):
        exit_code, standard_output, standard_error = self.run_main('c' * 64)
        self.assertEqual((exit_code, standard_output), (1, ''))
        self.assertIn('has no index entry', standard_error)


class DropConverterCacheEntryClosureTests(unittest.TestCase):
    def test_no_step_closure_and_not_the_converter_implementation_closure_holds_the_drop_module(self):
        index = process_scripts_source_index()
        self.assertNotIn(DROP_MODULE_RELATIVE_PATH, index.closure_relative_paths(CONVERTER_SOURCE_MODULES))
        for lane_name, steps in STEP_SOURCE_MODULES_BY_LANE.items():
            for step, modules in steps.items():
                with self.subTest(lane=lane_name, step=step):
                    self.assertNotIn(DROP_MODULE_RELATIVE_PATH, index.closure_relative_paths(modules))


if __name__ == '__main__':
    unittest.main()
