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
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from actors.skill_dispatch_class_conversion import CLASS_OUTCOME_RECORD_NAME
from actors import skill_effect_conversion, skill_unit_workers
from actors.skill_effect_conversion import ROOT_OUTCOME_RECORD_NAME, STAGED_MANIFEST_NAME, convert_skill_batch_slice
from actors.convert_actors import skill_worker_count
from actors.skill_unit_workers import SkillUnitWorkerError, converted_skill_unit_outcome, initialize_skill_unit_worker, skill_run_identity
from native_store.partial_converter_targets import PartialConverterTargetError
from native_store.step_source_modules import StepSourceModulesError
from native_store.store_paths import lane_gap_rows_path, lane_work_root
from native_store.unit_ledger import BatchPreflightRefusedError
from test_skill_effect_batch_bookkeeping import CandidateClassSkillEffectRun

WORKER_COUNT = 3
UNIT_PRODUCT_NAMES = (ROOT_OUTCOME_RECORD_NAME, CLASS_OUTCOME_RECORD_NAME, STAGED_MANIFEST_NAME)
POOLED_SKILL_SLICE_TIMEOUT_SECONDS = 180
POOLED_SKILL_SLICE_PROGRAM = '''
import json
from pathlib import Path
import sys
sys.path.insert(0, sys.argv[1])
sys.path.insert(0, sys.argv[2])
from actors.skill_unit_workers import convert_skill_batch_slice_with_workers
import test_skill_unit_workers as fixture
project_root = Path(sys.argv[3])
outcomes, summary = convert_skill_batch_slice_with_workers(fixture.candidate_class_run(project_root), 10, getattr(fixture, sys.argv[4]),
                                                           fixture.WORKER_COUNT, fixture.candidate_class_run, (project_root,))
print(json.dumps({'outcomes': outcomes, 'summary': summary}, sort_keys=True))
'''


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


def pooled_skill_slice(project_root, preflight_name):
    return subprocess.run([sys.executable, '-B', '-c', POOLED_SKILL_SLICE_PROGRAM, str(ROOT / 'scripts'), str(ROOT / 'tests' / 'pipeline'),
                           str(project_root), preflight_name], capture_output=True, text=True, check=False, timeout=POOLED_SKILL_SLICE_TIMEOUT_SECONDS)


def pooled_skill_slice_report(project_root):
    completed = pooled_skill_slice(project_root, 'preflight_that_passes')
    if completed.returncode != 0:
        raise AssertionError(completed.stderr)
    report = json.loads(completed.stdout)
    return report['outcomes'], report['summary']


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
        parallel_outcomes, parallel_summary = pooled_skill_slice_report(self.parallel_project)
        self.assertEqual([(outcome['key'], outcome['status']) for outcome in parallel_outcomes],
                         [(outcome['key'], outcome['status']) for outcome in serial_outcomes])
        self.assertEqual({key: value for key, value in parallel_summary.items() if key != 'store'},
                         {key: value for key, value in serial_summary.items() if key != 'store'})
        self.assertEqual(self.store_and_gap_row_bytes(self.parallel_project), self.store_and_gap_row_bytes(self.serial_project))
        self.assertEqual(unit_product_bytes(self.parallel_project), unit_product_bytes(self.serial_project))
        self.assertTrue(unit_product_bytes(self.parallel_project))
        repeat_outcomes, repeat_summary = pooled_skill_slice_report(self.parallel_project)
        self.assertEqual((repeat_outcomes, repeat_summary['convertedRoots'], repeat_summary['alreadySealedRoots']), ([], 0, 3))

    def test_a_skills_batch_without_workers_runs_four_and_one_worker_runs_serially(self):
        self.assertEqual((skill_worker_count(SimpleNamespace(workers=None)), skill_worker_count(SimpleNamespace(workers=1))), (4, 1))

    def test_a_worker_inside_a_machine_window_stops_the_batch_before_the_catalog_is_written(self):
        completed = pooled_skill_slice(self.parallel_project, 'preflight_inside_a_machine_window')
        self.assertNotEqual(completed.returncode, 0)
        self.assertIn('BatchPreflightRefusedError: batch refused on DATABASE-PC: inside the Sunday relay window', completed.stderr)
        self.assertFalse((self.parallel_project / 'artifacts' / 'lane-store' / 'actors' / 'l2' / 'catalog.json').exists())
        self.assertEqual(unit_product_bytes(self.parallel_project), {})

    def test_a_worker_whose_converter_sources_or_tools_differ_from_the_coordinator_refuses_every_unit(self):
        coordinator_run = candidate_class_run(self.parallel_project)
        mismatched_identity = {**skill_run_identity(coordinator_run), 'skillEffectRootSourcesSha256': '0' * 64}
        with mock.patch.object(skill_unit_workers, 'hold_lane_in_use_part_until_process_end'):
            initialize_skill_unit_worker(candidate_class_run, (self.parallel_project,), preflight_that_passes, mismatched_identity)
        self.addCleanup(setattr, skill_unit_workers, 'skill_unit_worker', None)
        with self.assertRaisesRegex(SkillUnitWorkerError, 'other converter sources or tools than the coordinator'):
            converted_skill_unit_outcome('root', 'skill.wh.1011')
        self.assertEqual(unit_product_bytes(self.parallel_project), {})

    def test_converter_sources_changed_before_the_finish_stop_the_batch_before_the_catalog_is_written(self):
        refusal = StepSourceModulesError('step skill-dispatch-class of lane actors: converter sources changed while the process ran')
        with mock.patch.object(skill_effect_conversion, 'require_step_converter_sources_unchanged', side_effect=refusal):
            with self.assertRaisesRegex(StepSourceModulesError, 'converter sources changed while the process ran'):
                convert_skill_batch_slice(candidate_class_run(self.serial_project), 10, preflight_that_passes)
        self.assertFalse((self.serial_project / 'artifacts' / 'lane-store' / 'actors' / 'l2' / 'catalog.json').exists())

    def test_a_partial_converter_target_leaves_its_unit_failed_and_unsealed(self):
        run = candidate_class_run(self.serial_project)

        def refuse_the_partial_target(recipe, closure_item, closure_of, step_directory):
            raise PartialConverterTargetError('Existing content-addressed output is corrupt: <converter>; a stopped conversion left it partial')

        run.migrated_bundle_outcome = refuse_the_partial_target
        run.client_access = SimpleNamespace(root=self.serial_project / 'client')
        outcome = skill_effect_conversion.convert_skill_unit(run, 'root', 'skill.wh.1011')
        self.assertEqual(outcome['status'], 'failed')
        self.assertFalse(run.ledger.is_sealed(*run.root_work('skill.wh.1011')[::3]))


if __name__ == '__main__':
    unittest.main()
