import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPOSITORY_ROOT / 'scripts'))
sys.path.insert(0, str(REPOSITORY_ROOT / 'tests' / 'pipeline'))

from actors import convert_actors, npc_batch, npc_conversion, npc_model_clip_names, npc_profile_manifest_measure
from actors.actor_unit_inventory import NPC_MODEL_UNIT_KIND, conversion_unit_key
from actors.npc_batch_planning import npc_profile_pack_id
from actors.npc_family_clip_resolution import clip_names_file_bytes
from actors.npc_profile_manifest_measure import NPC_PROFILE_MANIFEST_BYTES_FOLDER_NAME, NpcProfileManifestByteMeasure
from native_actor_profiles import MAXIMUM_NPC_PROFILE_MANIFEST_BYTES
from native_store.store_paths import lane_store_root, lane_work_root
from support.npc_batch_fixture import SYNTHETIC_CLIP_NAMES, SYNTHETIC_TOOL_PINS, NpcBatchFixture

MEASURED_MANIFEST_BYTES = 4321
FIRST_TOOL_PINS = {'implementation': {'native_actor_profiles.py': 'd' * 64}}
CHANGED_TOOL_PINS = {'implementation': {'native_actor_profiles.py': 'e' * 64}}
SEALED_RECIPE = {'id': 'interlude:npc-profiles:pack-synthetic', 'profiles': [{'npcId': 11, 'modelCatalogId': 'npc-model:alpha'}],
                 'modelClipNames': {'npc-model:alpha': 'f' * 64}}
SEALED_CLIP_NAMES_FILES = {'npc-model:alpha': clip_names_file_bytes(SYNTHETIC_CLIP_NAMES)}
SEALED_PACK_PROFILES = npc_conversion.SealedPackProfiles(frozenset({'npc-model:alpha'}), ('row 11',), SEALED_RECIPE, SEALED_CLIP_NAMES_FILES)
GAP_ONLY_PACK_PROFILES = npc_conversion.SealedPackProfiles(frozenset(), (), {**SEALED_RECIPE, 'profiles': [], 'modelClipNames': {}}, {})


class SyntheticSealedRun:
    def __init__(self, root, sealed_pack_profiles, tool_pins):
        self.model_ledger = SimpleNamespace(work_root=root / 'work')
        self.converter_output = root / 'converter'
        self.client_access = SimpleNamespace(root=root / 'client', lock=SimpleNamespace(document={'files': {'system/npcgrp.dat': 'a' * 64}}))
        self.profile_tool_pins = lambda: tool_pins
        self.sealed_profiles, self.sealed_pack_profile_requests = sealed_pack_profiles, []

    def sealed_pack_profiles(self, pack_recipe, rows):
        self.sealed_pack_profile_requests.append((pack_recipe, rows))
        return self.sealed_profiles


class NpcProfileManifestByteMeasureTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.unwritten_calls = []
        patcher = patch.object(npc_profile_manifest_measure, 'unwritten_npc_profile_manifest_bytes', side_effect=self.record_unwritten_manifest)
        patcher.start()
        self.addCleanup(patcher.stop)

    def record_unwritten_manifest(self, client, recipe, pins, clip_names_files, work, decompile_cache):
        self.unwritten_calls.append({'client': client, 'recipe': recipe, 'pins': pins, 'clipNamesFiles': clip_names_files, 'decompileCache': decompile_cache,
                                     'workIsInRecordFolder': work.parent == self.root / 'work' / NPC_PROFILE_MANIFEST_BYTES_FOLDER_NAME})
        return b'x' * MEASURED_MANIFEST_BYTES

    def run_of(self, sealed_pack_profiles=SEALED_PACK_PROFILES, tool_pins=FIRST_TOOL_PINS):
        return SyntheticSealedRun(self.root, sealed_pack_profiles, tool_pins)

    def test_a_pack_with_a_model_unit_not_yet_sealed_has_no_measure_and_builds_no_manifest(self):
        run = self.run_of(None)
        self.assertIsNone(NpcProfileManifestByteMeasure(run).manifest_bytes('pack recipe', ('row 11',)))
        self.assertEqual((run.sealed_pack_profile_requests, self.unwritten_calls), ([('pack recipe', ('row 11',))], []))

    def test_a_pack_whose_sealed_models_are_all_gaps_measures_zero_bytes_without_building_a_manifest(self):
        self.assertEqual(NpcProfileManifestByteMeasure(self.run_of(GAP_ONLY_PACK_PROFILES)).manifest_bytes('pack recipe', ('row 11',)), 0)
        self.assertEqual(self.unwritten_calls, [])

    def test_the_measure_builds_the_manifest_of_the_sealed_recipe_and_clip_names_the_pack_step_migrates(self):
        self.assertEqual(NpcProfileManifestByteMeasure(self.run_of()).manifest_bytes('pack recipe', ('row 11',)), MEASURED_MANIFEST_BYTES)
        [call] = self.unwritten_calls
        self.assertEqual((call['client'], call['recipe'], call['pins'], call['clipNamesFiles'], call['decompileCache'], call['workIsInRecordFolder']),
                         (self.root / 'client', SEALED_RECIPE, FIRST_TOOL_PINS, SEALED_CLIP_NAMES_FILES, self.root / 'converter' / 'class-decompiles', True))

    def test_a_recorded_measure_is_read_back_until_the_tool_pins_or_the_reference_client_lock_change(self):
        NpcProfileManifestByteMeasure(self.run_of()).manifest_bytes('pack recipe', ('row 11',))
        self.assertEqual(NpcProfileManifestByteMeasure(self.run_of()).manifest_bytes('pack recipe', ('row 11',)), MEASURED_MANIFEST_BYTES)
        self.assertEqual(len(self.unwritten_calls), 1)
        NpcProfileManifestByteMeasure(self.run_of(tool_pins=CHANGED_TOOL_PINS)).manifest_bytes('pack recipe', ('row 11',))
        self.assertEqual(len(self.unwritten_calls), 2)
        run = self.run_of(tool_pins=CHANGED_TOOL_PINS)
        run.client_access.lock = SimpleNamespace(document={'files': {'system/npcgrp.dat': 'b' * 64}})
        NpcProfileManifestByteMeasure(run).manifest_bytes('pack recipe', ('row 11',))
        self.assertEqual(len(self.unwritten_calls), 3)

    def test_a_corrupt_record_is_measured_again(self):
        NpcProfileManifestByteMeasure(self.run_of()).manifest_bytes('pack recipe', ('row 11',))
        [record_path] = (self.root / 'work' / NPC_PROFILE_MANIFEST_BYTES_FOLDER_NAME).glob('*.json')
        record_path.write_bytes(b'{"identity": ')
        self.assertEqual(NpcProfileManifestByteMeasure(self.run_of()).manifest_bytes('pack recipe', ('row 11',)), MEASURED_MANIFEST_BYTES)
        self.assertEqual(len(self.unwritten_calls), 2)

    def test_the_measure_writes_only_its_record_in_the_lane_work_root(self):
        NpcProfileManifestByteMeasure(self.run_of()).manifest_bytes('pack recipe', ('row 11',))
        self.assertEqual([path.relative_to(self.root).parent.as_posix() for path in self.root.rglob('*') if path.is_file()],
                         [f'work/{NPC_PROFILE_MANIFEST_BYTES_FOLDER_NAME}'])


def animation_outside_the_mesh_package_for_beta(package, mesh_export):
    return 'OtherAnimations.synthetic_anim' if 'beta' in mesh_export['object'] else 'LineageMonsters.synthetic_anim'


class SealedPackProfilesTests(NpcBatchFixture):
    def test_the_sealed_pack_profiles_wait_for_every_model_unit_then_leave_out_the_rows_of_gap_units(self):
        run = self.conversion_run()
        [pack] = self.batch_plan().packs
        self.assertIsNone(run.sealed_pack_profiles(pack.recipe, pack.rows))
        with patch.object(npc_model_clip_names, 'serialized_animation_reference', side_effect=animation_outside_the_mesh_package_for_beta):
            for scheduled in self.batch_plan().units:
                run.convert_model(f'npc:{scheduled.rows[0].npc_id}', run.npcgrp['data']['npc'][scheduled.rows[0].row_index])
        alpha, beta, gamma = (conversion_unit_key(NPC_MODEL_UNIT_KIND, selection) for selection in self.selections)
        sealed = run.sealed_pack_profiles(pack.recipe, pack.rows)
        self.assertEqual(sealed.passed_unit_keys, frozenset({alpha, gamma}))
        self.assertEqual([row.npc_id for row in sealed.resolvable_rows], [11, 12, 30])
        self.assertEqual([profile['npcId'] for profile in sealed.recipe['profiles']], [11, 12, 30])
        self.assertEqual(sealed.clip_names_files, {alpha: clip_names_file_bytes(SYNTHETIC_CLIP_NAMES), gamma: clip_names_file_bytes(SYNTHETIC_CLIP_NAMES)})
        self.assertNotIn(beta, sealed.recipe['modelClipNames'])


class NpcBatchManifestByteSplitTests(NpcBatchFixture):
    def setUp(self):
        super().setUp()
        self.measured_npc_ids = []
        patcher = patch.object(npc_profile_manifest_measure, 'unwritten_npc_profile_manifest_bytes', side_effect=self.over_cap_above_two_profiles)
        patcher.start()
        self.addCleanup(patcher.stop)

    def over_cap_above_two_profiles(self, client, recipe, pins, clip_names_files, work, decompile_cache):
        self.measured_npc_ids.append([profile['npcId'] for profile in recipe['profiles']])
        return b'x' * (MAXIMUM_NPC_PROFILE_MANIFEST_BYTES + 1 if len(recipe['profiles']) > 2 else 1)

    def run_slice_with_measured_plan(self):
        run = npc_conversion.NpcConversionRun(self.project_root, self.client_access, self.converter, lane_work_root(self.project_root, 'actors'),
                                              lane_store_root(self.project_root, 'actors'), lambda: SYNTHETIC_TOOL_PINS)
        plans = []
        with patch.object(convert_actors, 'SourcePackages'), patch.object(convert_actors, 'NpcSourceIdentities', return_value=self.source_identities()):
            plan_of_sealed_models = convert_actors.npc_batch_planner(run)

            def recorded_plan():
                plans.append(plan_of_sealed_models())
                return plans[-1]

            report = npc_batch.run_npc_batch_slice(run, recorded_plan, 20, self.preflight, lambda: SYNTHETIC_TOOL_PINS)
        return report, [[[row.npc_id for row in pack.rows] for pack in plan.packs] for plan in plans]

    def test_a_pack_over_the_byte_cap_waits_for_its_models_then_splits_before_its_pack_step_in_the_slice_that_seals_them(self):
        report, plan_pack_npc_ids = self.run_slice_with_measured_plan()
        self.assertEqual(plan_pack_npc_ids[0], [[11, 12, 20, 30]])
        self.assertEqual(len(plan_pack_npc_ids), 2)
        split_npc_ids = plan_pack_npc_ids[1]
        self.assertEqual(sorted(npc_id for npc_ids in split_npc_ids for npc_id in npc_ids), [11, 12, 20, 30])
        self.assertTrue(all(len(npc_ids) <= 2 for npc_ids in split_npc_ids))
        self.assertEqual(self.measured_npc_ids[0], [11, 12, 20, 30])
        self.assertEqual([outcome['status'] for outcome in report['packOutcomes']], ['pass'] * len(split_npc_ids))
        catalog = json.loads((lane_store_root(self.project_root, 'actors') / 'catalog.json').read_bytes())
        self.assertEqual(sorted(record['id'] for record in catalog['npcProfiles']), sorted(npc_profile_pack_id(npc_ids) for npc_ids in split_npc_ids))
        measured_count = len(self.measured_npc_ids)
        again, again_plan_pack_npc_ids = self.run_slice_with_measured_plan()
        self.assertEqual((again['convertedUnits'], again_plan_pack_npc_ids, len(self.measured_npc_ids)), (0, [split_npc_ids], measured_count))
        self.assertEqual([outcome['cacheHit'] for outcome in again['packOutcomes']], [True] * len(split_npc_ids))


if __name__ == '__main__':
    unittest.main()
