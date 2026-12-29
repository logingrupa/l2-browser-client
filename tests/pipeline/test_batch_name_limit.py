import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from native_store import batch_name_limit, share_identical_lane_files as sharing_command
from native_store.batch_name_limit import (BatchNameLimitRecordError, NameLimitRefusedError, files_a_batch_can_take_past_the_name_limit,
                                           name_limit_record_path, read_name_limit_record, require_batch_name_limit_preflight,
                                           unit_step_folder_holding, write_name_limit_record)
from native_store.hard_link_name_limit import file_id_text
from native_store.unit_ledger import BatchPreflightRefusedError
from support.shared_lane_fixture import SharedLaneTestCase, link_count, payload_of, write_file

ARCHIVE = payload_of('archive held by two unit steps')
FIRST_UNIT_STEP_RELATIVE = 'work/tile__1_1/model/asset.l2asset'
SECOND_UNIT_STEP_RELATIVE = 'work/tile__1_2/model/asset.l2asset'
STORE_RELATIVE = 'l2/models/asset.l2asset'
PROJECTED_NAMES = 3 + 2 * 2 + 2


class BatchNameLimitPreflightTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.project = Path(temporary_directory.name).resolve() / 'project'
        self.lane_folder = self.project / 'artifacts' / 'lane-store' / 'world'
        self.archive = write_file(self.lane_folder / FIRST_UNIT_STEP_RELATIVE, ARCHIVE)
        for relative in (SECOND_UNIT_STEP_RELATIVE, STORE_RELATIVE):
            (self.lane_folder / relative).parent.mkdir(parents=True)
            os.link(self.archive, self.lane_folder / relative)
        status = os.stat(self.archive)
        self.file_id = (status.st_dev, status.st_ino)
        write_name_limit_record(self.lane_folder, [{'volumeSerial': status.st_dev, 'fileIndex': status.st_ino, 'path': FIRST_UNIT_STEP_RELATIVE}])

    def preflight(self):
        return require_batch_name_limit_preflight(self.project, 'world')

    def lane_file_bytes_and_names(self):
        return {path.relative_to(self.lane_folder).as_posix(): (path.read_bytes(), link_count(path))
                for path in sorted(self.lane_folder.rglob('*')) if path.is_file()}

    def test_a_listed_file_a_batch_could_take_past_the_limit_is_refused_with_its_id_every_path_the_count_and_the_action_without_a_write(self):
        names = ', '.join(sorted((self.lane_folder / relative).as_posix()
                                 for relative in (FIRST_UNIT_STEP_RELATIVE, SECOND_UNIT_STEP_RELATIVE, STORE_RELATIVE)))
        lane_files_before = self.lane_file_bytes_and_names()
        with patch.object(batch_name_limit, 'MAXIMUM_NAMES_PER_SHARED_FILE', PROJECTED_NAMES - 1):
            with self.assertRaises(NameLimitRefusedError) as refusal:
                self.preflight()
        self.assertIsInstance(refusal.exception, BatchPreflightRefusedError)
        self.assertEqual(self.lane_file_bytes_and_names(), lane_files_before)
        self.assertEqual(str(refusal.exception),
                         f'batch refused for lane world: {file_id_text(*self.file_id)} holds 3 names in 2 bundles, so a batch could give it '
                         f'{PROJECTED_NAMES} names, past the limit of {PROJECTED_NAMES - 1}; it is named {names}; '
                         'copy that file and verify its sha, then rerun')

    def test_a_listed_file_whose_projection_stays_within_the_limit_or_whose_path_holds_another_file_passes_without_a_write(self):
        lane_files_before = self.lane_file_bytes_and_names()
        with patch.object(batch_name_limit, 'MAXIMUM_NAMES_PER_SHARED_FILE', PROJECTED_NAMES):
            self.assertIsNone(self.preflight())
        self.assertEqual(self.lane_file_bytes_and_names(), lane_files_before)
        (self.lane_folder / FIRST_UNIT_STEP_RELATIVE).unlink()
        write_file(self.lane_folder / FIRST_UNIT_STEP_RELATIVE, ARCHIVE)
        with patch.object(batch_name_limit, 'MAXIMUM_NAMES_PER_SHARED_FILE', 1):
            self.assertIsNone(self.preflight())

    def test_files_a_batch_can_take_past_the_limit_list_each_file_once_by_its_first_path(self):
        paths = [self.lane_folder / relative for relative in (SECOND_UNIT_STEP_RELATIVE, STORE_RELATIVE, FIRST_UNIT_STEP_RELATIVE)]
        with patch.object(batch_name_limit, 'FEWEST_NAMES_A_BATCH_CAN_TAKE_PAST_THE_LIMIT', 1):
            with patch.object(batch_name_limit, 'MAXIMUM_NAMES_PER_SHARED_FILE', PROJECTED_NAMES - 1):
                listed = files_a_batch_can_take_past_the_name_limit(self.lane_folder, paths)
            within = files_a_batch_can_take_past_the_name_limit(self.lane_folder, paths)
        self.assertEqual((listed, within), ([{'volumeSerial': self.file_id[0], 'fileIndex': self.file_id[1], 'path': STORE_RELATIVE}], []))

    def test_a_record_that_is_not_a_list_of_file_records_is_refused(self):
        for payload in (b'{', b'{}', b'[{"path": "work/x"}]'):
            with self.subTest(payload=payload):
                name_limit_record_path(self.lane_folder).write_bytes(payload)
                with self.assertRaisesRegex(BatchNameLimitRecordError, 'delete it and share the lane files again$'):
                    read_name_limit_record(self.lane_folder)

    def test_a_bundle_is_the_unit_step_folder_below_work_that_holds_a_name(self):
        self.assertEqual([unit_step_folder_holding(self.lane_folder / relative)
                          for relative in (FIRST_UNIT_STEP_RELATIVE, STORE_RELATIVE, 'work/static-mesh-converter/' + 'c' * 64 + '/asset.l2asset',
                                           'work/tile__1_1/model')],
                         [self.lane_folder / 'work' / 'tile__1_1' / 'model', None, None, None])


class SharingNameLimitRecordTests(SharedLaneTestCase):
    def test_a_sharing_run_records_the_files_a_batch_could_take_past_the_limit_and_a_plan_records_nothing(self):
        paths = [self.lanes.write_store_file('actors', f'models/twin-{index}.bin', ARCHIVE) for index in range(3)]
        actors_folder = self.lanes.lane_folder('actors')
        with (patch.object(sharing_command, 'FEWEST_NAMES_A_BATCH_CAN_TAKE_PAST_THE_LIMIT', 1),
              patch.object(batch_name_limit, 'FEWEST_NAMES_A_BATCH_CAN_TAKE_PAST_THE_LIMIT', 1),
              patch.object(batch_name_limit, 'MAXIMUM_NAMES_PER_SHARED_FILE', 4)):
            self.share(plan_only=True)
            self.assertFalse(name_limit_record_path(actors_folder).exists())
            self.share()
        kept = os.stat(paths[0])
        self.assertEqual(read_name_limit_record(actors_folder),
                         [{'volumeSerial': kept.st_dev, 'fileIndex': kept.st_ino, 'path': 'l2/models/twin-0.bin'}])
        self.assertEqual([read_name_limit_record(self.lanes.lane_folder(lane_name)) for lane_name in ('data-ui', 'integration', 'world')],
                         [[], [], []])


if __name__ == '__main__':
    unittest.main()
