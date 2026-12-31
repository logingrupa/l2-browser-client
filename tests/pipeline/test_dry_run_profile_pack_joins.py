import unittest
from unittest.mock import patch

from test_dry_run_client_name_load import write_sealed_receipt
from support.npc_batch_fixture import SYNTHETIC_TOOL_PINS, NpcBatchFixture, directory_snapshot, synthetic_manifest_byte_test

from actors import convert_actors, npc_conversion, npc_profile_manifest_measure
from actors.actor_unit_inventory import NPC_MODEL_UNIT_KIND, conversion_unit_key
from actors.npc_batch import pack_unit_key
from actors.npc_profile_manifest_byte_test import MANIFEST_BYTES_MEASURED_STATUS, MANIFEST_BYTES_PENDING_UNSEALED_MODELS_STATUS
from actors.npc_requests import NPC_NAME_EMPTY_REASON
from native_store.dry_run_profile_pack_joins import (ALREADY_IN_PACK_RECIPE_CONDITION, MEMBER_MODEL_UNIT_UNSEALED_CONDITION_PREFIX,
                                                     NOT_IN_PLAN_PACK_CONDITION, NOT_SCHEDULED_IN_BATCH_PLAN_REASON,
                                                     NOT_THE_REPORTED_MODEL_UNIT_CONDITION, PROFILE_MIGRATION_CAVEAT,
                                                     REPORTED_MODEL_UNRESOLVED_CONDITION, plan_pack_of_npc, profile_pack_join_reports)
from native_store import dry_run_client_name_load
from native_store.store_paths import REPOSITORY_ROOT, lane_store_root, lane_work_root

STALE_PACK_UNIT_KEY = 'npc-profile-pack:' + '0' * 16


class DryRunProfilePackJoinTests(NpcBatchFixture):
    def setUp(self):
        super().setUp()
        self.alpha_unit_key, self.beta_unit_key, self.gamma_unit_key = (conversion_unit_key(NPC_MODEL_UNIT_KIND, selection)
                                                                         for selection in self.selections)
        self.work_root = lane_work_root(self.project_root, 'actors')

    def run_and_plan(self):
        run = self.conversion_run()
        return run, self.batch_plan()

    def seal_model_units(self, run, plan, unit_keys):
        for scheduled in plan.units:
            if scheduled.unit['key'] in unit_keys:
                first_row = scheduled.rows[0]
                run.convert_model(f'npc:{first_row.npc_id}', run.npcgrp['data']['npc'][first_row.row_index])

    def seal_plan_pack_without_beta_and_a_stale_pack_with_beta(self, plan):
        write_sealed_receipt(self.work_root, pack_unit_key(plan.packs[0].pack_id), 'npc-profile-pack',
                             {'packNpcIds': [11, 12, 20, 30], 'recipe': {'profiles': [{'npcId': 11}, {'npcId': 12}, {'npcId': 30}]}})
        write_sealed_receipt(self.work_root, STALE_PACK_UNIT_KEY, 'npc-profile-pack',
                             {'packNpcIds': [20, 40], 'recipe': {'profiles': [{'npcId': 20}, {'npcId': 40}]}})

    def model_report(self, unit_key, resolves_all_materials=True):
        return {'modelUnit': unit_key, 'resolvesAllMaterials': resolves_all_materials, 'unresolvedNames': [] if resolves_all_materials else ['x']}

    def test_the_plan_pack_wins_over_a_stale_sealed_pack_and_a_beta_profile_outside_its_recipe_would_join(self):
        run, plan = self.run_and_plan()
        self.seal_model_units(run, plan, {self.alpha_unit_key, self.beta_unit_key, self.gamma_unit_key})
        self.seal_plan_pack_without_beta_and_a_stale_pack_with_beta(plan)
        beta, alpha = profile_pack_join_reports(run, plan, [20, 11], self.model_report(self.beta_unit_key))
        plan_pack_key = pack_unit_key(plan.packs[0].pack_id)
        self.assertNotEqual(plan_pack_key, STALE_PACK_UNIT_KEY)
        self.assertEqual(beta, {'npcId': 20, 'modelUnit': self.beta_unit_key, 'pack': plan_pack_key, 'noPackReason': None,
                                'packManifestByteStatus': MANIFEST_BYTES_MEASURED_STATUS, 'packIdFinal': True, 'packSealed': True, 'inPackRecipe': False, 'joinsPackWhenModelConverts': True, 'unmetJoinConditions': [],
                                'profileMigrationCaveat': PROFILE_MIGRATION_CAVEAT})
        self.assertEqual((alpha['pack'], alpha['inPackRecipe'], alpha['joinsPackWhenModelConverts'], alpha['unmetJoinConditions']),
                         (plan_pack_key, True, False, [ALREADY_IN_PACK_RECIPE_CONDITION, NOT_THE_REPORTED_MODEL_UNIT_CONDITION]))

    def test_an_npc_outside_every_plan_pack_reports_no_pack_with_its_planning_gap_or_its_missing_schedule(self):
        self.npcname['data']['npc'][3]['name'] = ''
        run, plan = self.run_and_plan()
        self.seal_model_units(run, plan, {self.alpha_unit_key, self.beta_unit_key, self.gamma_unit_key})
        gamma, unknown = profile_pack_join_reports(run, plan, [30, 99], self.model_report(self.gamma_unit_key))
        self.assertEqual({key: gamma[key] for key in ('modelUnit', 'pack', 'noPackReason', 'packManifestByteStatus', 'packIdFinal',
                                                      'joinsPackWhenModelConverts', 'unmetJoinConditions')},
                         {'modelUnit': self.gamma_unit_key, 'pack': None, 'noPackReason': NPC_NAME_EMPTY_REASON, 'packManifestByteStatus': None,
                          'packIdFinal': False,
                          'joinsPackWhenModelConverts': False, 'unmetJoinConditions': [NOT_IN_PLAN_PACK_CONDITION]})
        self.assertEqual((unknown['modelUnit'], unknown['pack'], unknown['noPackReason'], unknown['inPackRecipe']),
                         (None, None, NOT_SCHEDULED_IN_BATCH_PLAN_REASON, False))

    def test_an_unsealed_member_model_unit_other_than_the_reported_model_is_an_unmet_join_condition(self):
        run, plan = self.run_and_plan()
        self.seal_model_units(run, plan, {self.alpha_unit_key})
        [beta] = profile_pack_join_reports(run, plan, [20], self.model_report(self.beta_unit_key))
        self.assertEqual((beta['packSealed'], beta['inPackRecipe'], beta['joinsPackWhenModelConverts'], beta['unmetJoinConditions']),
                         (False, False, False, [MEMBER_MODEL_UNIT_UNSEALED_CONDITION_PREFIX + self.gamma_unit_key]))

    def test_a_pack_whose_byte_test_waits_for_unsealed_models_reports_its_pending_status_and_a_pack_id_that_is_not_final(self):
        run = npc_conversion.NpcConversionRun(self.project_root, self.client_access, self.converter, self.work_root,
                                              lane_store_root(self.project_root, 'actors'), lambda: SYNTHETIC_TOOL_PINS)
        with patch.object(convert_actors, 'SourcePackages'), patch.object(convert_actors, 'NpcSourceIdentities', return_value=self.source_identities()), \
                patch.object(npc_profile_manifest_measure, 'unwritten_npc_profile_manifest_bytes', return_value=b'x'):
            plan_of_sealed_models = convert_actors.npc_batch_planner(run)
            pending_plan = plan_of_sealed_models()
            self.seal_model_units(run, pending_plan, {self.alpha_unit_key})
            [pending] = profile_pack_join_reports(run, plan_of_sealed_models(), [20], self.model_report(self.beta_unit_key))
            self.seal_model_units(run, pending_plan, {self.beta_unit_key, self.gamma_unit_key})
            [measured] = profile_pack_join_reports(run, plan_of_sealed_models(), [20], self.model_report(self.beta_unit_key))
        self.assertEqual((pending['packManifestByteStatus'], pending['packIdFinal']), (MANIFEST_BYTES_PENDING_UNSEALED_MODELS_STATUS, False))
        self.assertEqual((measured['packManifestByteStatus'], measured['packIdFinal']), (MANIFEST_BYTES_MEASURED_STATUS, True))

    def test_a_reported_model_with_unresolved_materials_is_an_unmet_join_condition(self):
        run, plan = self.run_and_plan()
        self.seal_model_units(run, plan, {self.alpha_unit_key, self.beta_unit_key, self.gamma_unit_key})
        [beta] = profile_pack_join_reports(run, plan, [20], self.model_report(self.beta_unit_key, False))
        self.assertEqual(beta['unmetJoinConditions'], [REPORTED_MODEL_UNRESOLVED_CONDITION])

    def test_an_npc_in_two_plan_packs_is_refused(self):
        _, plan = self.run_and_plan()
        with self.assertRaisesRegex(ValueError, 'puts npc 20 in 2 packs'):
            plan_pack_of_npc(plan._replace(packs=plan.packs * 2), 20)

    def test_the_npc_batch_run_and_plan_build_the_run_and_the_plan_the_batch_slice_converts(self):
        with patch.object(convert_actors, 'SourcePackages'), \
                patch.object(convert_actors, 'NpcSourceIdentities', return_value=self.source_identities()), \
                patch.object(convert_actors, 'NpcProfileManifestByteMeasure') as manifest_byte_measure:
            manifest_byte_measure.return_value.manifest_byte_test.side_effect = synthetic_manifest_byte_test
            run, plan_of_sealed_models = convert_actors.npc_batch_run_and_planner(self.project_root, self.client_access, self.converter,
                                                                                  lane_store_root(self.project_root, 'actors'))
            plan = plan_of_sealed_models()
        self.assertEqual(run.model_ledger.work_root, lane_work_root(self.project_root, 'actors'))
        manifest_byte_measure.assert_called_once_with(run)
        self.assertEqual(plan, self.batch_plan())

    def test_the_batch_slice_and_the_dry_run_take_their_npc_run_and_plan_from_one_function(self):
        self.assertIs(dry_run_client_name_load.npc_batch_run_and_planner, convert_actors.npc_batch_run_and_planner)
        report = {'unitOutcomes': [], 'packOutcomes': [], 'convertedUnits': 0, 'stopReason': None, 'store': None}
        output_root = lane_store_root(self.project_root, 'actors')
        with patch.object(convert_actors, 'npc_batch_run_and_planner', return_value=('run', 'planner')) as run_and_planner, \
                patch.object(convert_actors, 'run_npc_batch_slice', return_value=report) as batch_slice:
            convert_actors.run_batch_slice(self.client_access, output_root, self.converter, 1)
        run_and_planner.assert_called_once_with(REPOSITORY_ROOT, self.client_access, self.converter, output_root)
        self.assertEqual(batch_slice.call_args.args[:3], ('run', 'planner', 1))

    def test_the_join_reports_write_nothing(self):
        run, plan = self.run_and_plan()
        self.seal_model_units(run, plan, {self.alpha_unit_key, self.beta_unit_key, self.gamma_unit_key})
        self.seal_plan_pack_without_beta_and_a_stale_pack_with_beta(plan)
        before = directory_snapshot(self.project_root)
        profile_pack_join_reports(run, plan, [20, 11, 30, 99], self.model_report(self.beta_unit_key))
        self.assertEqual(directory_snapshot(self.project_root), before)


if __name__ == '__main__':
    unittest.main()
