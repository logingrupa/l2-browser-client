from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from actors.skill_dispatch_class_conversion import CLASS_OUTCOME_RECORD_NAME
from actors.skill_effect_conversion import ROOT_OUTCOME_RECORD_NAME, STAGED_MANIFEST_NAME, convert_skill_batch_slice
from actors.convert_actors import skill_worker_count
from actors.skill_unit_workers import convert_skill_batch_slice_with_workers
from native_store.store_paths import lane_gap_rows_path, lane_work_root
from native_store.unit_ledger import BatchPreflightRefusedError
from test_skill_effect_batch_bookkeeping import CandidateClassSkillEffectRun

WORKER_COUNT = 3
UNIT_PRODUCT_NAMES = (ROOT_OUTCOME_RECORD_NAME, CLASS_OUTCOME_RECORD_NAME, STAGED_MANIFEST_NAME)


def candidate_class_run(project_root):
    return CandidateClassSkillEffectRun(project_root)


def preflight_that_passes():
    return None


def preflight_inside_a_machine_window():
    raise BatchPreflightRefusedError('batch refused on DATABASE-PC: inside the Sunday relay window')


def unit_product_bytes(project_root):
    work_root = lane_work_root(project_root, 'actors')
    return {path.relative_to(work_root).as_posix(): path.read_bytes() for path in sorted(work_root.rglob('*'))
            if path.is_file() and path.name in UNIT_PRODUCT_NAMES}


class SkillUnitWorkerTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.serial_project, self.parallel_project = (Path(temporary_directory.name).resolve() / name / 'project' for name in ('serial', 'parallel'))
        for project in (self.serial_project, self.parallel_project):
            (project / 'artifacts').mkdir(parents=True)

    def store_and_gap_row_bytes(self, project):
        return ((project / 'artifacts' / 'lane-store' / 'actors' / 'l2' / 'catalog.json').read_bytes(),
                lane_gap_rows_path(project, 'actors', 'skills').read_bytes())

    def test_workers_seal_the_units_the_serial_slice_seals_with_identical_products_catalog_and_gap_rows(self):
        serial_outcomes, serial_summary = convert_skill_batch_slice(candidate_class_run(self.serial_project), 10, preflight_that_passes)
        parallel_outcomes, parallel_summary = convert_skill_batch_slice_with_workers(
            candidate_class_run(self.parallel_project), 10, preflight_that_passes, WORKER_COUNT, candidate_class_run, (self.parallel_project,))
        self.assertEqual([(outcome['key'], outcome['status']) for outcome in parallel_outcomes],
                         [(outcome['key'], outcome['status']) for outcome in serial_outcomes])
        self.assertEqual({key: value for key, value in parallel_summary.items() if key != 'store'},
                         {key: value for key, value in serial_summary.items() if key != 'store'})
        self.assertEqual(self.store_and_gap_row_bytes(self.parallel_project), self.store_and_gap_row_bytes(self.serial_project))
        self.assertEqual(unit_product_bytes(self.parallel_project), unit_product_bytes(self.serial_project))
        self.assertTrue(unit_product_bytes(self.parallel_project))
        repeat_outcomes, repeat_summary = convert_skill_batch_slice_with_workers(
            candidate_class_run(self.parallel_project), 10, preflight_that_passes, WORKER_COUNT, candidate_class_run, (self.parallel_project,))
        self.assertEqual((repeat_outcomes, repeat_summary['convertedRoots'], repeat_summary['alreadySealedRoots']), ([], 0, 3))

    def test_a_skills_batch_without_workers_runs_six_and_one_worker_runs_serially(self):
        self.assertEqual((skill_worker_count(SimpleNamespace(workers=None)), skill_worker_count(SimpleNamespace(workers=1))), (6, 1))

    def test_a_worker_inside_a_machine_window_stops_the_batch_before_the_catalog_is_written(self):
        with self.assertRaisesRegex(BatchPreflightRefusedError, 'inside the Sunday relay window'):
            convert_skill_batch_slice_with_workers(candidate_class_run(self.parallel_project), 10, preflight_inside_a_machine_window, WORKER_COUNT,
                                                   candidate_class_run, (self.parallel_project,))
        self.assertFalse((self.parallel_project / 'artifacts' / 'lane-store' / 'actors' / 'l2' / 'catalog.json').exists())
        self.assertEqual(unit_product_bytes(self.parallel_project), {})


if __name__ == '__main__':
    unittest.main()
