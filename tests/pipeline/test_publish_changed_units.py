import contextlib
import io
import json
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
from native_store.catalog_writer import add_store_file, merge_catalog_slice, read_store_catalog, write_store
from native_store.changed_units_plan import changed_units_plan
from native_store import publish_changed_units as publish_command
from native_store.publish_changed_units import CONVERT_ACTORS_SCRIPT, PublishStepRefusedError, publish_changed_units
from native_store.step_source_modules import step_converter_sources_sha256
from native_store.store_paths import lane_store_root, lane_work_root
from native_store.unit_ledger import RECEIPT_RECORD_NAME, SEAL_RECORD_NAME
from native_store.write_lane_catalog import write_lane_catalog
from test_lane_catalog_writer import (GOLDEN_CATALOG_BYTES, MODEL_VERSION_ONE_ARCHIVE, MODEL_VERSION_ONE_BYTES, MODEL_VERSION_ONE_RECORD,
                                      MODEL_VERSION_TWO_ARCHIVE, MODEL_VERSION_TWO_BYTES, MODEL_VERSION_TWO_RECORD, snapshot_tree)

RESEALED_MODEL_VERSION_TWO_RECORD = dict(MODEL_VERSION_TWO_RECORD, source={'object': 'SyntheticFixture.ResealedVersionTwo'})
UNION_LANE_NAMES = ('world', 'actors')
SKILLS_BATCH_SUMMARY = {'convertedRoots': 3, 'alreadySealedRoots': 478}


def stage_model(store_root, record, relative, payload):
    catalog, before = read_store_catalog(store_root)
    files = {}
    add_store_file(files, relative, payload)
    write_store(store_root, files, before, json_bytes(merge_catalog_slice(catalog, 'models', record, 4)))


def replace_lane_models(store_root, models):
    catalog, before = read_store_catalog(store_root)
    write_store(store_root, {}, before, json_bytes(dict(catalog, models=models)))


class RecordingConverter:
    def __init__(self, exit_code=0, stderr=''):
        self.commands, self.exit_code, self.stderr = [], exit_code, stderr

    def __call__(self, command, cwd, capture_output, text, check):
        if Path(command[2]) != CONVERT_ACTORS_SCRIPT:
            return subprocess.run(command, cwd=cwd, capture_output=capture_output, text=text, check=check)
        self.commands.append((command[3:], Path(cwd)))
        standard_output = json.dumps({'key': 'skill:1:1', 'status': 'pass'}) + '\n' + json.dumps(SKILLS_BATCH_SUMMARY) + '\n'
        return subprocess.CompletedProcess(command, self.exit_code, standard_output, self.stderr)


class PublishChangedUnitsTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.project = Path(temporary_directory.name).resolve() / 'project'
        (self.project / 'artifacts').mkdir(parents=True)
        (self.project / 'public' / 'l2').mkdir(parents=True)
        (self.project / 'public' / 'l2' / 'catalog.json').write_bytes(GOLDEN_CATALOG_BYTES)
        subprocess.run(['git', 'init', '--quiet', str(self.project)], check=True, capture_output=True)
        self.world_store = lane_store_root(self.project, 'world')
        stage_model(self.world_store, MODEL_VERSION_TWO_RECORD, MODEL_VERSION_TWO_ARCHIVE, MODEL_VERSION_TWO_BYTES)
        stage_model(lane_store_root(self.project, 'actors'), MODEL_VERSION_ONE_RECORD, MODEL_VERSION_ONE_ARCHIVE, MODEL_VERSION_ONE_BYTES)
        for lane_name in UNION_LANE_NAMES:
            write_lane_catalog(self.project, lane_name)
        write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)
        self.printed = []

    def publish(self, batch_limits=(), rebase_lane_names=('world',), restage=True, run_command=None):
        return publish_changed_units(self.project, Path('C:/reference-client'), list(batch_limits), list(rebase_lane_names), 'integration',
                                     list(UNION_LANE_NAMES), restage, run_command=run_command or RecordingConverter(),
                                     report_step=lambda line, flush: self.printed.append(json.loads(line)))

    def shared_models(self):
        return json.loads((self.project / 'public' / 'l2' / 'catalog.json').read_bytes())['models']

    def test_one_changed_world_record_reaches_public_l2_as_the_only_replaced_record_of_every_step(self):
        replace_lane_models(self.world_store, [RESEALED_MODEL_VERSION_TWO_RECORD])
        reports = self.publish()
        self.assertEqual([report['step'] for report in reports], ['rebase world', 'union integration', 'restage plan', 'restage'])
        self.assertEqual(self.printed, reports)
        rebase, union, _, restage = reports
        self.assertEqual((rebase['replacedRecordsBySlice'], union['replacedRecordsBySlice'], union['skippedRecordsBySlice']),
                         ({'models': 1}, {'models': 1}, {'models': 1}))
        self.assertEqual((restage['replacedRecordsBySlice'], restage['skippedRecordsBySlice'], restage['addedRecordsBySlice']),
                         ({'models': 1}, {'models': 1}, {}))
        self.assertIn(RESEALED_MODEL_VERSION_TWO_RECORD, self.shared_models())
        self.assertTrue(all(isinstance(report['seconds'], float) for report in reports))

    def test_without_restage_the_run_stops_at_the_restage_plan_and_public_l2_is_unchanged(self):
        replace_lane_models(self.world_store, [RESEALED_MODEL_VERSION_TWO_RECORD])
        shared_snapshot = snapshot_tree(self.project / 'public' / 'l2')
        reports = self.publish(restage=False)
        self.assertEqual([report['step'] for report in reports], ['rebase world', 'union integration', 'restage plan'])
        self.assertEqual(snapshot_tree(self.project / 'public' / 'l2'), shared_snapshot)

    def test_a_batch_runs_the_actors_converter_of_this_checkout_and_reports_its_summary_before_the_actors_rebase(self):
        converter = RecordingConverter()
        reports = self.publish(batch_limits=[('skills', 481)], rebase_lane_names=['actors'], restage=False, run_command=converter)
        self.assertEqual(converter.commands, [(['--client', str(Path('C:/reference-client')), '--batch', 'skills', '--limit', '481'], self.project)])
        self.assertEqual([report['step'] for report in reports], ['convert skills', 'rebase actors', 'union integration', 'restage plan'])
        self.assertEqual(reports[0]['batchSummary'], SKILLS_BATCH_SUMMARY)

    def test_a_refused_batch_stops_the_run_before_any_catalog_is_written(self):
        snapshot = snapshot_tree(self.project)
        with self.assertRaises(PublishStepRefusedError) as refusal:
            self.publish(batch_limits=[('skills', 481)], rebase_lane_names=['actors'],
                         run_command=RecordingConverter(1, 'Actor conversion failed: lane actors is in use by another batch'))
        self.assertEqual((refusal.exception.step, refusal.exception.reason),
                         ('convert skills', 'Actor conversion failed: lane actors is in use by another batch'))
        self.assertEqual((self.printed, snapshot_tree(self.project)), ([], snapshot))

    def test_a_refused_rebase_stops_the_run_before_the_union(self):
        replace_lane_models(self.world_store, [RESEALED_MODEL_VERSION_TWO_RECORD])
        catalog_path = self.project / 'public' / 'l2' / 'catalog.json'
        catalog_path.write_bytes(json_bytes(dict(json.loads(catalog_path.read_bytes()),
                                                 models=[MODEL_VERSION_ONE_RECORD, dict(MODEL_VERSION_TWO_RECORD, limitations=['moved on'])])))
        integration_catalog = (lane_store_root(self.project, 'integration') / 'catalog.json').read_bytes()
        with self.assertRaisesRegex(PublishStepRefusedError, '^rebase world refused: lane world catalog models record '):
            self.publish()
        self.assertEqual(((lane_store_root(self.project, 'integration') / 'catalog.json').read_bytes(), self.printed),
                         (integration_catalog, []))

    def write_receipt(self, unit_folder_name, step, converter_sources_sha256):
        step_folder = lane_work_root(self.project, 'actors') / unit_folder_name / step
        step_folder.mkdir(parents=True)
        (step_folder / RECEIPT_RECORD_NAME).write_text(json.dumps({'converterSourcesSha256': converter_sources_sha256}))
        (step_folder / SEAL_RECORD_NAME).write_text('{}')

    def test_a_plan_counts_stale_units_and_the_records_each_step_would_change_without_writing(self):
        current = step_converter_sources_sha256('actors', 'skill-effect-root')
        self.write_receipt('skill__1', 'skill-effect-root', current)
        self.write_receipt('skill__2', 'skill-effect-root', 'b' * 64)
        (lane_work_root(self.project, 'actors') / 'skill__3' / 'skill-effect-root').mkdir(parents=True)
        replace_lane_models(self.world_store, [RESEALED_MODEL_VERSION_TWO_RECORD])
        snapshot = snapshot_tree(self.project)
        plan = changed_units_plan(self.project, ['skills'], ['world'], 'integration', list(UNION_LANE_NAMES),
                                  (self.project / 'public' / 'l2' / 'catalog.json').read_bytes())
        self.assertEqual(plan['batches'][0]['steps'][0], {'step': 'skill-effect-root', 'current': 1, 'staleConverterSources': 1, 'unsealed': 1})
        self.assertEqual(plan['rebases'], [{'lane': 'world', 'replacedRecordsBySlice': {'models': 1}}])
        self.assertEqual((plan['union']['replacedRecordsBySlice'], plan['union']['skippedRecordsBySlice'], plan['union']['unionLanesOnAnotherBase']),
                         ({'models': 1}, {'models': 1}, []))
        self.assertEqual(plan['restage']['skippedRecordsBySlice'], {'models': 2})
        self.assertEqual(snapshot_tree(self.project), snapshot)

    def run_main(self, arguments):
        output, errors = io.StringIO(), io.StringIO()
        with (patch.object(publish_command, 'REPOSITORY_ROOT', self.project), patch.object(publish_command, 'run_at_below_normal_priority'),
              contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors)):
            try:
                exit_code = publish_command.main(arguments)
            except SystemExit as exit_request:
                exit_code = exit_request.code
        return exit_code, output.getvalue(), errors.getvalue()

    def test_the_command_line_refuses_a_malformed_batch_or_a_batch_without_a_client_and_plans_without_writing(self):
        lanes = ['--lane', 'integration', '--union', 'world', '--union', 'actors']
        self.assertEqual(self.run_main(['--batch', 'skills', *lanes])[0], 2)
        self.assertEqual(self.run_main(['--batch', 'skills:481', *lanes])[0], 2)
        snapshot = snapshot_tree(self.project)
        exit_code, output, errors = self.run_main(['--batch', 'skills:481', '--plan', *lanes])
        self.assertEqual((exit_code, errors, json.loads(output)['rebases'][0]['lane']), (0, '', 'actors'))
        self.assertEqual(snapshot_tree(self.project), snapshot)
        replace_lane_models(self.world_store, [RESEALED_MODEL_VERSION_TWO_RECORD])
        catalog_path = self.project / 'public' / 'l2' / 'catalog.json'
        catalog_path.write_bytes(json_bytes(dict(json.loads(catalog_path.read_bytes()),
                                                 models=[MODEL_VERSION_ONE_RECORD, dict(MODEL_VERSION_TWO_RECORD, limitations=['moved on'])])))
        exit_code, output, errors = self.run_main(['--rebase', 'world', *lanes])
        self.assertEqual((exit_code, output, json.loads(errors)['step']), (1, '', 'rebase world'))


if __name__ == '__main__':
    unittest.main()
