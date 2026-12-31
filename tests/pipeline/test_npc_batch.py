import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPOSITORY_ROOT / 'scripts'))
sys.path.insert(0, str(REPOSITORY_ROOT / 'tests' / 'pipeline'))

from actors import convert_actors, npc_batch, npc_batch_planning
from actors.actor_unit_inventory import NPC_MODEL_UNIT_KIND, conversion_unit_key
from native_store.gap_rows import read_gap_rows
from native_store.store_paths import lane_store_root, lane_work_root
from support.npc_batch_fixture import (OTHER_MESH_PACKAGE_PATH, NpcBatchFixture, directory_snapshot, migrate_excluding, synthetic_closure,
                                       synthetic_manifest_byte_test, synthetic_npcgrp_row, synthetic_selection, synthetic_unit)


class NpcBatchResumeTests(NpcBatchFixture):
    def test_a_second_slice_converts_nothing_and_leaves_the_lane_store_bytes_and_times_unchanged(self):
        first = self.run_slice()
        self.assertEqual(first['convertedUnits'], 3)
        self.assertEqual([outcome['status'] for outcome in first['packOutcomes']], ['pass'])
        store_root = lane_store_root(self.project_root, 'actors')
        catalog = json.loads((store_root / 'catalog.json').read_bytes())
        self.assertEqual(len(catalog['models']), 3)
        self.assertEqual([record['id'] for record in catalog['npcProfiles']], [npc_batch_planning.npc_profile_pack_id([11, 12, 20, 30])])
        before = directory_snapshot(store_root)
        second = self.run_slice()
        self.assertEqual((second['convertedUnits'], second['unitOutcomes'], second['stopReason']), (0, [], None))
        self.assertEqual([outcome['cacheHit'] for outcome in second['packOutcomes']], [True])
        self.assertEqual(directory_snapshot(store_root), before)
        self.assertEqual(len(self.converter.converted_requests), 3)

    def test_a_unit_left_running_without_a_seal_is_converted_again(self):
        self.run_slice()
        step_directory = self.model_step_directory(self.selections[1])
        (step_directory / 'complete.json').unlink()
        (step_directory / '.running.json').write_text('{}', encoding='utf-8')
        again = self.run_slice()
        self.assertEqual([outcome['key'] for outcome in again['unitOutcomes']], [conversion_unit_key(NPC_MODEL_UNIT_KIND, self.selections[1])])
        self.assertTrue((step_directory / 'complete.json').is_file())
        self.assertFalse((step_directory / '.running.json').exists())

    def test_units_convert_in_batch_order_with_the_rows_of_each_unit_in_npc_id_order(self):
        self.census['units'][2] = synthetic_unit(self.selections[2], OTHER_MESH_PACKAGE_PATH)
        self.write_census()
        run = self.conversion_run()
        units = npc_batch_planning.npc_batch_order(run.census, run.npcgrp['data']['npc'])
        expected_first_package_keys = sorted(conversion_unit_key(NPC_MODEL_UNIT_KIND, selection) for selection in self.selections[:2])
        self.assertEqual([scheduled.unit['key'] for scheduled in units],
                         expected_first_package_keys + [conversion_unit_key(NPC_MODEL_UNIT_KIND, self.selections[2])])
        alpha = next(scheduled for scheduled in units if scheduled.unit['selection'] == self.selections[0])
        self.assertEqual([(row.npc_id, row.row_index) for row in alpha.rows], [(11, 1), (12, 3)])

    def test_an_exhausted_batch_converts_zero_units_and_reports_no_failure(self):
        self.run_slice()
        exhausted = self.run_slice(limit=1)
        self.assertEqual(exhausted['convertedUnits'], 0)
        self.assertFalse(any(outcome['status'] == 'failed' for outcome in exhausted['unitOutcomes'] + exhausted['packOutcomes']))

    def test_a_limit_below_one_is_refused_by_the_slice_and_by_the_command_line(self):
        with self.assertRaisesRegex(ValueError, 'at least 1'):
            npc_batch.run_npc_batch_slice(self.conversion_run(), None, 0, self.preflight)
        with self.assertRaises(SystemExit) as raised, patch('sys.stderr'):
            convert_actors.main(['--client', str(self.project_root), '--batch', 'npcs', '--limit', '0'])
        self.assertEqual(raised.exception.code, 2)

    def test_the_printed_batch_plan_measures_its_manifest_bytes_only_after_the_batch_preflight_at_below_normal_priority(self):
        events = []
        with patch.multiple(convert_actors, require_actors_lane_store_output=lambda project_root, output: 'lane store',
                            require_reference_client=lambda client: 'client access',
                            lane_batch_preflight=lambda: events.append('preflight'),
                            run_at_below_normal_priority=lambda: events.append('below normal'),
                            print_batch_plan=lambda client_access, output_root, umodel: events.append((client_access, output_root, umodel))):
            exit_code = convert_actors.main(['--client', str(self.project_root), '--print-batch-plan', '--umodel', 'umodel.exe'])
        self.assertEqual((exit_code, events), (0, ['preflight', 'below normal', ('client access', 'lane store', Path('umodel.exe'))]))


class NpcBatchRefusalTests(NpcBatchFixture):
    def test_a_preflight_refusal_before_the_third_unit_keeps_two_sealed_units_and_writes_no_row_for_the_third(self):
        self.refuse_on_preflight_call = 3
        result = self.run_slice()
        self.assertIn('below the batch floor', result['stopReason'])
        self.assertEqual(result['convertedUnits'], 2)
        self.assertEqual(result['packOutcomes'], [])
        run = self.conversion_run()
        units = npc_batch_planning.npc_batch_order(run.census, run.npcgrp['data']['npc'])
        self.assertEqual([run.is_convertible_model_unit_sealed(scheduled.unit) for scheduled in units], [True, True, False])
        third_row_keys = {f'npc:{row.npc_id}' for row in units[2].rows}
        self.assertFalse(third_row_keys & set(self.lane_gap_reasons('npc-model')))

    def test_a_value_error_is_a_sealed_path_free_converter_refusal_and_an_os_error_is_failed_and_unsealed(self):
        self.converter.failure = ValueError(f'Package table adapter refused {self.converter.output}\\.work\\x.log')
        refused = self.run_slice(limit=1)['unitOutcomes'][0]
        self.assertTrue(refused['reason'].startswith('converter-refused:Package table adapter refused <output>'), refused['reason'])
        self.assertNotIn(str(self.project_root), refused['reason'])
        self.assertNotIn(self.project_root.as_posix(), refused['reason'])
        self.converter.failure = OSError('disk went away')
        failed = self.run_slice(limit=1)['unitOutcomes'][0]
        self.assertEqual((failed['status'], failed['reason']), ('failed', 'disk went away'))
        run = self.conversion_run()
        units = npc_batch_planning.npc_batch_order(run.census, run.npcgrp['data']['npc'])
        self.assertFalse((self.model_step_directory(units[1].unit['selection']) / 'complete.json').exists())

    def test_rows_of_a_gap_unit_each_keep_one_model_gap_row_and_are_left_out_of_the_bundle(self):
        self.converter.failure = ValueError('Synthetic refusal')
        self.run_slice(limit=1)
        self.converter.failure = None
        result = self.run_slice()
        self.assertEqual([outcome['status'] for outcome in result['packOutcomes']], ['pass'])
        model_gaps = self.lane_gap_reasons('npc-model')
        run = self.conversion_run()
        first_unit = npc_batch_planning.npc_batch_order(run.census, run.npcgrp['data']['npc'])[0]
        self.assertEqual({key: reason for key, reason in model_gaps.items()},
                         {f'npc:{row.npc_id}': 'converter-refused:Synthetic refusal' for row in first_unit.rows})
        catalog = json.loads((lane_store_root(self.project_root, 'actors') / 'catalog.json').read_bytes())
        manifest = json.loads((lane_store_root(self.project_root, 'actors') / catalog['npcProfiles'][0]['manifest'][len('/l2/'):]).read_bytes())
        self.assertFalse({row.npc_id for row in first_unit.rows} & {profile['npcId'] for profile in manifest['profiles']})


class NpcBatchExcludedProfileTests(NpcBatchFixture):
    def test_each_excluded_profile_is_an_actor_default_gap_row_and_the_rest_of_the_pack_is_written(self):
        with patch.object(npc_batch, 'migrate_npc_profiles', side_effect=migrate_excluding({12})):
            result = self.run_slice()
        self.assertEqual([outcome['status'] for outcome in result['packOutcomes']], ['pass'])
        self.assertEqual(self.lane_gap_reasons('npc-profile'), {'npc:12': 'actor-default-unresolved:CollisionHeight'})
        catalog = json.loads((lane_store_root(self.project_root, 'actors') / 'catalog.json').read_bytes())
        self.assertEqual(len(catalog['npcProfiles']), 1)

    def test_a_pack_whose_every_profile_is_excluded_writes_no_bundle(self):
        with patch.object(npc_batch, 'migrate_npc_profiles', side_effect=migrate_excluding({11, 12, 20, 30})):
            result = self.run_slice()
            rerun = self.run_slice()
        self.assertEqual([outcome['status'] for outcome in result['packOutcomes']], ['gap'])
        self.assertEqual([(outcome['status'], outcome['cacheHit']) for outcome in rerun['packOutcomes']], [('gap', True)])
        self.assertEqual(set(self.lane_gap_reasons('npc-profile')), {'npc:11', 'npc:12', 'npc:20', 'npc:30'})
        catalog = json.loads((lane_store_root(self.project_root, 'actors') / 'catalog.json').read_bytes())
        self.assertNotIn('npcProfiles', catalog)


class NpcBatchGapCensusStepTests(NpcBatchFixture):
    def test_every_gap_row_the_batch_writes_names_a_step_of_the_gap_census_order(self):
        from native_store.gap_census import GAP_CENSUS_STEP_ORDER
        self.npcname['data']['npc'] = [row for row in self.npcname['data']['npc'] if row['id'] != 12]
        self.converter.failure = ValueError('Synthetic refusal')
        self.run_slice(limit=1)
        self.converter.failure = None
        with patch.object(npc_batch, 'migrate_npc_profiles', side_effect=migrate_excluding({20})):
            self.run_slice()
        steps = {row['step'] for row in read_gap_rows(self.project_root, 'actors')}
        self.assertEqual(steps, {'npc-model', 'npc-profile'})
        self.assertLessEqual(steps, set(GAP_CENSUS_STEP_ORDER))


class NpcBatchFormerSharedStoreRowTests(NpcBatchFixture):
    def test_the_command_line_batch_plan_schedules_greater_musveren_in_its_unit_and_packs_it_with_a_model_catalog_id_like_every_other_row(self):
        first, second = synthetic_selection('delta'), synthetic_selection('epsilon')
        self.npcgrp['data']['npc'] = [synthetic_npcgrp_row(21622, first), synthetic_npcgrp_row(21623, first), synthetic_npcgrp_row(21624, second)]
        self.npcname['data']['npc'] = [{'id': 21622, 'name': 'Greater Musveren'}, {'id': 21623, 'name': 'Lane'}, {'id': 21624, 'name': 'Other'}]
        self.census['units'] = [synthetic_unit(first), synthetic_unit(second)]
        self.write_census()
        run = self.conversion_run()
        with patch.object(convert_actors, 'SourcePackages') as source_packages, \
                patch.object(convert_actors, 'NpcSourceIdentities', return_value=self.source_identities()) as source_identities, \
                patch.object(convert_actors, 'NpcProfileManifestByteMeasure') as manifest_byte_measure:
            manifest_byte_measure.return_value.manifest_byte_test.side_effect = synthetic_manifest_byte_test
            plan_of_sealed_models = convert_actors.npc_batch_planner(run)
            plan = plan_of_sealed_models()
            self.assertEqual(plan_of_sealed_models(), plan)
        source_packages.assert_called_once_with(self.client_access.root)
        source_identities.assert_called_once_with(source_packages.return_value)
        manifest_byte_measure.assert_called_once_with(run)
        self.assertEqual(manifest_byte_measure.return_value.manifest_byte_test.call_count, 2 * len(plan.packs))
        self.assertEqual(sorted((scheduled.unit['key'], [row.npc_id for row in scheduled.rows]) for scheduled in plan.units),
                         sorted([(conversion_unit_key(NPC_MODEL_UNIT_KIND, first), [21622, 21623]),
                                 (conversion_unit_key(NPC_MODEL_UNIT_KIND, second), [21624])]))
        profiles = {profile['npcId']: profile for pack in plan.packs for profile in pack.recipe['profiles']}
        self.assertEqual(sorted(profiles), [21622, 21623, 21624])
        self.assertEqual(profiles[21622]['modelCatalogId'], conversion_unit_key(NPC_MODEL_UNIT_KIND, first))


class NpcProfilePackClassLocalizationInputTests(NpcBatchFixture):
    def sealed_pack_input_paths(self):
        receipts = list(lane_work_root(self.project_root, 'actors').glob('*/npc-profile-pack/receipt.json'))
        self.assertEqual(len(receipts), 1)
        return [record['path'] for record in json.loads(receipts[0].read_bytes())['inputs']]

    def test_a_pack_seals_its_lock_present_class_localization_and_reruns_when_that_file_changes(self):
        self.run_slice()
        self.assertIn('system/LineageMonster.int', self.sealed_pack_input_paths())
        self.assertEqual([outcome['cacheHit'] for outcome in self.run_slice()['packOutcomes']], [True])
        locked = npc_batch.locked_input_records
        def locked_with_changed_class_localization(relative_paths):
            return [{**record, 'sha256': 'f' * 64} if record['path'] == 'system/LineageMonster.int' else record for record in locked(relative_paths)]
        with patch.object(npc_batch, 'locked_input_records', side_effect=locked_with_changed_class_localization):
            self.assertEqual([outcome['cacheHit'] for outcome in self.run_slice()['packOutcomes']], [False])

    def test_a_pack_of_classes_without_a_lock_present_localization_seals_no_localization_input(self):
        for row in self.npcgrp['data']['npc']:
            row['class_name'] = f'LineageDeco.class_{row["npc_id"]}'
        self.run_slice()
        self.assertFalse(any(path.endswith('.int') for path in self.sealed_pack_input_paths()))


class NpcProfilePackRecipeTests(NpcBatchFixture):
    def test_pack_recipes_take_name_mesh_and_class_from_the_decoded_rows_and_the_name_table_from_the_census_path(self):
        self.census['tables'][1]['path'] = 'system/npcname-e.dat'
        plan = self.batch_plan()
        self.assertEqual(len(plan.packs), 1)
        recipe = plan.packs[0].recipe
        self.assertEqual(recipe['nameTable'], 'npcname-e.dat')
        self.assertEqual(recipe['id'], npc_batch_planning.npc_profile_pack_id([11, 12, 20, 30]))
        names = {row['id']: row['name'] for row in self.npcname['data']['npc']}
        rows = {row['npc_id']: row for row in self.npcgrp['data']['npc']}
        for profile in recipe['profiles']:
            with self.subTest(npc_id=profile['npcId']):
                row = rows[profile['npcId']]
                self.assertEqual((profile['expectedName'], profile['expectedMesh'], profile['expectedActorClass']),
                                 (names[profile['npcId']], row['mesh_name'], row['class_name']))
                self.assertEqual(profile['modelCatalogId'], conversion_unit_key(NPC_MODEL_UNIT_KIND, npc_batch_planning.npc_row_selection(row)))

    def test_a_pack_record_of_an_earlier_plan_leaves_the_lane_catalog_when_the_packs_are_cut_again(self):
        self.run_slice()
        first_pack_id = npc_batch_planning.npc_profile_pack_id([11, 12, 20, 30])
        self.npcname['data']['npc'] = [row for row in self.npcname['data']['npc'] if row['id'] != 12]
        self.run_slice()
        catalog = json.loads((lane_store_root(self.project_root, 'actors') / 'catalog.json').read_bytes())
        self.assertEqual([record['id'] for record in catalog['npcProfiles']], [npc_batch_planning.npc_profile_pack_id([11, 20, 30])])
        self.assertNotEqual(first_pack_id, catalog['npcProfiles'][0]['id'])
        self.assertEqual(self.lane_gap_reasons('npc-profile'), {'npc:12': 'npc-name-row-missing'})

    def test_a_row_without_a_name_is_a_planning_gap_and_a_closure_at_the_class_limit_is_over_limit(self):
        self.npcname['data']['npc'] = [row for row in self.npcname['data']['npc'] if row['id'] != 12]
        wide_class = self.npcgrp['data']['npc'][0]['class_name']
        wide_closure = (*synthetic_closure(wide_class), *(f'Synthetic.class_{index:03d}' for index in range(npc_batch_planning.MAX_CLASSES - 3)))
        plan = self.batch_plan(self.source_identities(
            closure_of=lambda class_name: wide_closure if class_name == wide_class else synthetic_closure(class_name)))
        self.assertEqual({(gap.npc_id, gap.reason) for gap in plan.planning_gaps},
                         {(12, 'npc-name-row-missing'), (30, f'class-closure-over-limit:{npc_batch_planning.MAX_CLASSES}')})
        self.assertTrue(all(len(pack.class_closure) < npc_batch_planning.MAX_CLASSES for pack in plan.packs))


if __name__ == '__main__':
    unittest.main()
