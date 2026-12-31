import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
import unittest.mock
from unittest.mock import patch

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPOSITORY_ROOT / 'scripts'))
sys.path.insert(0, str(REPOSITORY_ROOT / 'tests' / 'pipeline'))

from actors import convert_actors, npc_batch, npc_batch_planning, npc_conversion, npc_model_clip_names, npc_profile_manifest_measure
from actors.actor_unit_inventory import NPC_MODEL_UNIT_KIND, conversion_unit_key
from actors.npc_batch_planning import npc_profile_pack_id
from actors.npc_family_clip_resolution import clip_names_file_bytes
from actors.npc_profile_manifest_byte_test import (MANIFEST_BYTES_CONVERTER_REFUSED_STATUS, MANIFEST_BYTES_MEASURE_FAILED_STATUS,
                                                   MANIFEST_BYTES_MEASURED_STATUS, MANIFEST_BYTES_PENDING_UNSEALED_MODELS_STATUS,
                                                   NpcProfileManifestByteTest)
from actors.npc_profile_manifest_measure import NPC_PROFILE_MANIFEST_BYTES_FOLDER_NAME, NpcProfileManifestByteMeasure
from native_actor_profiles import MAXIMUM_NPC_PROFILE_MANIFEST_BYTES
from native_catalog.ue2 import FormatError
from reference_client_guard import ReferenceClientLockError
from native_store.store_paths import lane_store_root, lane_work_root
from support.npc_batch_fixture import SYNTHETIC_CLIP_NAMES, SYNTHETIC_TOOL_PINS, NpcBatchFixture

MEASURED_MANIFEST_BYTES = 4321
MEASURED_BYTE_TEST = NpcProfileManifestByteTest(MANIFEST_BYTES_MEASURED_STATUS, MEASURED_MANIFEST_BYTES)
SYNTHETIC_MANIFEST_REFUSAL = 'Synthetic manifest refusal'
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

    def path_free_reason(self, error):
        return str(error)

    def sealed_pack_profiles(self, pack_recipe, rows):
        self.sealed_pack_profile_requests.append((pack_recipe, rows))
        return self.sealed_profiles


class NpcProfileManifestByteMeasureTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.unwritten_calls, self.unwritten_failure = [], None
        patcher = patch.object(npc_profile_manifest_measure, 'unwritten_npc_profile_manifest_bytes', side_effect=self.record_unwritten_manifest)
        patcher.start()
        self.addCleanup(patcher.stop)

    def record_unwritten_manifest(self, client, recipe, pins, clip_names_files, work, decompile_cache):
        if self.unwritten_failure is not None:
            self.unwritten_calls.append({'failure': self.unwritten_failure})
            raise self.unwritten_failure
        self.unwritten_calls.append({'client': client, 'recipe': recipe, 'pins': pins, 'clipNamesFiles': clip_names_files, 'decompileCache': decompile_cache,
                                     'workIsInRecordFolder': work.parent == self.root / 'work' / NPC_PROFILE_MANIFEST_BYTES_FOLDER_NAME})
        return b'x' * MEASURED_MANIFEST_BYTES

    def run_of(self, sealed_pack_profiles=SEALED_PACK_PROFILES, tool_pins=FIRST_TOOL_PINS):
        return SyntheticSealedRun(self.root, sealed_pack_profiles, tool_pins)

    def test_a_pack_with_a_model_unit_not_yet_sealed_is_pending_and_builds_no_manifest(self):
        run = self.run_of(None)
        self.assertEqual(NpcProfileManifestByteMeasure(run).manifest_byte_test('pack recipe', ('row 11',)),
                         NpcProfileManifestByteTest(MANIFEST_BYTES_PENDING_UNSEALED_MODELS_STATUS))
        self.assertEqual((run.sealed_pack_profile_requests, self.unwritten_calls), ([('pack recipe', ('row 11',))], []))

    def test_a_pack_whose_sealed_models_are_all_gaps_measures_zero_bytes_without_building_a_manifest(self):
        self.assertEqual(NpcProfileManifestByteMeasure(self.run_of(GAP_ONLY_PACK_PROFILES)).manifest_byte_test('pack recipe', ('row 11',)),
                         NpcProfileManifestByteTest(MANIFEST_BYTES_MEASURED_STATUS, 0))
        self.assertEqual(self.unwritten_calls, [])

    def test_the_measure_builds_the_manifest_of_the_sealed_recipe_and_clip_names_the_pack_step_migrates(self):
        self.assertEqual(NpcProfileManifestByteMeasure(self.run_of()).manifest_byte_test('pack recipe', ('row 11',)), MEASURED_BYTE_TEST)
        [call] = self.unwritten_calls
        self.assertEqual((call['client'], call['recipe'], call['pins'], call['clipNamesFiles'], call['decompileCache'], call['workIsInRecordFolder']),
                         (self.root / 'client', SEALED_RECIPE, FIRST_TOOL_PINS, SEALED_CLIP_NAMES_FILES, self.root / 'converter' / 'class-decompiles', True))

    def test_a_recorded_measure_is_read_back_until_the_tool_pins_or_the_reference_client_lock_change(self):
        NpcProfileManifestByteMeasure(self.run_of()).manifest_byte_test('pack recipe', ('row 11',))
        self.assertEqual(NpcProfileManifestByteMeasure(self.run_of()).manifest_byte_test('pack recipe', ('row 11',)), MEASURED_BYTE_TEST)
        self.assertEqual(len(self.unwritten_calls), 1)
        NpcProfileManifestByteMeasure(self.run_of(tool_pins=CHANGED_TOOL_PINS)).manifest_byte_test('pack recipe', ('row 11',))
        self.assertEqual(len(self.unwritten_calls), 2)
        run = self.run_of(tool_pins=CHANGED_TOOL_PINS)
        run.client_access.lock = SimpleNamespace(document={'files': {'system/npcgrp.dat': 'b' * 64}})
        NpcProfileManifestByteMeasure(run).manifest_byte_test('pack recipe', ('row 11',))
        self.assertEqual(len(self.unwritten_calls), 3)

    def test_a_corrupt_record_is_measured_again(self):
        NpcProfileManifestByteMeasure(self.run_of()).manifest_byte_test('pack recipe', ('row 11',))
        [record_path] = (self.root / 'work' / NPC_PROFILE_MANIFEST_BYTES_FOLDER_NAME).glob('*.json')
        record_path.write_bytes(b'{"identity": ')
        self.assertEqual(NpcProfileManifestByteMeasure(self.run_of()).manifest_byte_test('pack recipe', ('row 11',)), MEASURED_BYTE_TEST)
        self.assertEqual(len(self.unwritten_calls), 2)

    def test_the_measure_writes_only_its_record_in_the_lane_work_root(self):
        NpcProfileManifestByteMeasure(self.run_of()).manifest_byte_test('pack recipe', ('row 11',))
        self.assertEqual([path.relative_to(self.root).parent.as_posix() for path in self.root.rglob('*') if path.is_file()],
                         [f'work/{NPC_PROFILE_MANIFEST_BYTES_FOLDER_NAME}'])

    def test_a_refused_build_is_a_recorded_converter_refusal_that_is_not_built_again(self):
        self.unwritten_failure = FormatError(SYNTHETIC_MANIFEST_REFUSAL)
        refused = NpcProfileManifestByteTest(MANIFEST_BYTES_CONVERTER_REFUSED_STATUS, None, 'converter-refused:' + SYNTHETIC_MANIFEST_REFUSAL)
        self.assertEqual(NpcProfileManifestByteMeasure(self.run_of()).manifest_byte_test('pack recipe', ('row 11',)), refused)
        self.unwritten_failure = None
        self.assertEqual(NpcProfileManifestByteMeasure(self.run_of()).manifest_byte_test('pack recipe', ('row 11',)), refused)
        self.assertEqual(len(self.unwritten_calls), 1)

    def test_a_transient_build_failure_is_a_failed_measure_that_records_nothing_and_is_built_again(self):
        self.unwritten_failure = OSError('disk went away')
        self.assertEqual(NpcProfileManifestByteMeasure(self.run_of()).manifest_byte_test('pack recipe', ('row 11',)),
                         NpcProfileManifestByteTest(MANIFEST_BYTES_MEASURE_FAILED_STATUS, None, 'disk went away'))
        self.assertEqual(list((self.root / 'work' / NPC_PROFILE_MANIFEST_BYTES_FOLDER_NAME).glob('*.json')), [])
        self.unwritten_failure = None
        self.assertEqual(NpcProfileManifestByteMeasure(self.run_of()).manifest_byte_test('pack recipe', ('row 11',)), MEASURED_BYTE_TEST)
        self.assertEqual(len(self.unwritten_calls), 2)

    def test_an_unreadable_record_is_a_failed_measure_and_not_a_plan_abort(self):
        NpcProfileManifestByteMeasure(self.run_of()).manifest_byte_test('pack recipe', ('row 11',))
        [record_path] = (self.root / 'work' / NPC_PROFILE_MANIFEST_BYTES_FOLDER_NAME).glob('*.json')
        original_read_bytes = Path.read_bytes

        def refusing_read_bytes(path):
            if path == record_path:
                raise PermissionError('record is held by another process')
            return original_read_bytes(path)

        with unittest.mock.patch.object(Path, 'read_bytes', refusing_read_bytes):
            self.assertEqual(NpcProfileManifestByteMeasure(self.run_of()).manifest_byte_test('pack recipe', ('row 11',)),
                             NpcProfileManifestByteTest(MANIFEST_BYTES_MEASURE_FAILED_STATUS, None, 'record is held by another process'))

    def test_a_reference_client_lock_failure_during_the_build_stops_the_measure(self):
        self.unwritten_failure = ReferenceClientLockError('the reference client lock changed')
        with self.assertRaisesRegex(ReferenceClientLockError, 'lock changed'):
            NpcProfileManifestByteMeasure(self.run_of()).manifest_byte_test('pack recipe', ('row 11',))
        self.assertEqual(list((self.root / 'work' / NPC_PROFILE_MANIFEST_BYTES_FOLDER_NAME).glob('*.json')), [])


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


def plan_pack_npc_ids(plan):
    return [[row.npc_id for row in pack.rows] for pack in plan.packs]


def pack_npc_ids_by_unit_key(plan):
    return {npc_batch.pack_unit_key(pack.pack_id): [row.npc_id for row in pack.rows] for pack in plan.packs}


class NpcBatchManifestByteSplitTests(NpcBatchFixture):
    def setUp(self):
        super().setUp()
        self.measured_npc_ids = []
        self.manifest_builder = over_cap_above_two_profiles
        patcher = patch.object(npc_profile_manifest_measure, 'unwritten_npc_profile_manifest_bytes', side_effect=self.build_manifest)
        patcher.start()
        self.addCleanup(patcher.stop)

    def build_manifest(self, client, recipe, pins, clip_names_files, work, decompile_cache):
        npc_ids = [profile['npcId'] for profile in recipe['profiles']]
        self.measured_npc_ids.append(npc_ids)
        return self.manifest_builder(npc_ids)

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
        return report, plans

    def stored_pack_ids(self):
        catalog = json.loads((lane_store_root(self.project_root, 'actors') / 'catalog.json').read_bytes())
        return sorted(record['id'] for record in catalog.get('npcProfiles', []))

    def test_a_pack_over_the_byte_cap_waits_for_its_models_then_splits_before_its_pack_step_in_the_slice_that_seals_them(self):
        report, plans = self.run_slice_with_measured_plan()
        self.assertEqual(plan_pack_npc_ids(plans[0]), [[11, 12, 20, 30]])
        self.assertEqual(len(plans), 2)
        split_npc_ids = plan_pack_npc_ids(plans[1])
        self.assertEqual(sorted(npc_id for npc_ids in split_npc_ids for npc_id in npc_ids), [11, 12, 20, 30])
        self.assertTrue(all(len(npc_ids) <= 2 for npc_ids in split_npc_ids))
        self.assertEqual(self.measured_npc_ids[0], [11, 12, 20, 30])
        self.assertEqual([outcome['status'] for outcome in report['packOutcomes']], ['pass'] * len(split_npc_ids))
        self.assertEqual(self.stored_pack_ids(), sorted(npc_profile_pack_id(npc_ids) for npc_ids in split_npc_ids))
        measured_count = len(self.measured_npc_ids)
        again, again_plans = self.run_slice_with_measured_plan()
        self.assertEqual((again['convertedUnits'], [plan_pack_npc_ids(plan) for plan in again_plans], len(self.measured_npc_ids)),
                         (0, [split_npc_ids], measured_count))
        self.assertEqual([outcome['cacheHit'] for outcome in again['packOutcomes']], [True] * len(split_npc_ids))

    def test_the_printed_plan_names_a_pack_whose_models_are_unsealed_pending_and_its_id_not_final_until_it_is_measured(self):
        _, plans = self.run_slice_with_measured_plan()
        [pending] = npc_batch_planning.printed_batch_plan(plans[0])['packs']
        self.assertEqual(pending['manifestByteTest'], {'status': MANIFEST_BYTES_PENDING_UNSEALED_MODELS_STATUS, 'manifestBytes': None, 'reason': None,
                                                       'packIdFinal': False})
        self.assertEqual([pack['manifestByteTest'] for pack in npc_batch_planning.printed_batch_plan(plans[1])['packs']],
                         [{'status': MANIFEST_BYTES_MEASURED_STATUS, 'manifestBytes': 1, 'reason': None, 'packIdFinal': True}] * len(plans[1].packs))

    def test_a_refused_byte_measure_leaves_the_pack_unsplit_and_its_pack_step_seals_the_converter_refused_gap_rows(self):
        self.manifest_builder = refuse_every_manifest
        with patch.object(npc_batch, 'migrate_npc_profiles', side_effect=FormatError(SYNTHETIC_MANIFEST_REFUSAL)):
            report, plans = self.run_slice_with_measured_plan()
        refusal_reason = 'converter-refused:' + SYNTHETIC_MANIFEST_REFUSAL
        self.assertEqual([plan_pack_npc_ids(plan) for plan in plans], [[[11, 12, 20, 30]], [[11, 12, 20, 30]]])
        self.assertEqual(plans[1].packs[0].manifest_byte_test, NpcProfileManifestByteTest(MANIFEST_BYTES_CONVERTER_REFUSED_STATUS, None, refusal_reason))
        self.assertEqual([(outcome['status'], outcome['reason']) for outcome in report['packOutcomes']], [('gap', refusal_reason)])
        self.assertEqual(report['convertedUnits'], 3)
        self.assertEqual(self.lane_gap_reasons('npc-profile'), {f'npc:{npc_id}': refusal_reason for npc_id in (11, 12, 20, 30)})
        self.assertEqual(self.stored_pack_ids(), [])

    def test_a_transient_byte_measure_failure_fails_only_its_pack_while_every_unit_and_other_pack_converts(self):
        self.manifest_builder = disk_failure_for_npc_twenty
        with patch.object(npc_batch_planning, 'MAXIMUM_PROFILES_PER_BUNDLE', 2):
            report, plans = self.run_slice_with_measured_plan()
            npc_ids_by_pack_key = pack_npc_ids_by_unit_key(plans[1])
            failed_pack_key = next(pack_key for pack_key, npc_ids in npc_ids_by_pack_key.items() if 20 in npc_ids)
            self.assertGreater(len(npc_ids_by_pack_key), 1)
            self.assertEqual(report['convertedUnits'], 3)
            self.assertEqual({outcome['key']: (outcome['status'], outcome['reason']) for outcome in report['packOutcomes']},
                             {pack_key: ('failed', 'disk went away') if pack_key == failed_pack_key else ('pass', None)
                              for pack_key in npc_ids_by_pack_key})
            self.assertEqual(self.stored_pack_ids(), sorted(npc_profile_pack_id(npc_ids) for pack_key, npc_ids in npc_ids_by_pack_key.items()
                                                            if pack_key != failed_pack_key))
            self.manifest_builder = one_byte_manifest
            again, again_plans = self.run_slice_with_measured_plan()
        self.assertEqual(pack_npc_ids_by_unit_key(again_plans[0]), npc_ids_by_pack_key)
        self.assertEqual({outcome['key']: outcome['status'] for outcome in again['packOutcomes']}, dict.fromkeys(npc_ids_by_pack_key, 'pass'))
        self.assertEqual(len(self.stored_pack_ids()), len(npc_ids_by_pack_key))

    def test_an_npc_whose_own_manifest_is_over_the_cap_is_a_planning_gap_row_with_its_bytes_and_the_rest_convert(self):
        self.manifest_builder = over_cap_with_npc_twenty
        report, plans = self.run_slice_with_measured_plan()
        self.assertNotIn(20, {npc_id for npc_ids in plan_pack_npc_ids(plans[1]) for npc_id in npc_ids})
        self.assertEqual(sorted(npc_id for npc_ids in plan_pack_npc_ids(plans[1]) for npc_id in npc_ids), [11, 12, 30])
        self.assertEqual(self.lane_gap_reasons('npc-profile'), {'npc:20': f'profile-manifest-over-byte-cap:{MAXIMUM_NPC_PROFILE_MANIFEST_BYTES + 1}'})
        self.assertEqual({outcome['status'] for outcome in report['packOutcomes']}, {'pass'})


def over_cap_above_two_profiles(npc_ids):
    return b'x' * (MAXIMUM_NPC_PROFILE_MANIFEST_BYTES + 1 if len(npc_ids) > 2 else 1)


def over_cap_with_npc_twenty(npc_ids):
    return b'x' * (MAXIMUM_NPC_PROFILE_MANIFEST_BYTES + 1 if 20 in npc_ids else 1)


def refuse_every_manifest(npc_ids):
    raise FormatError(SYNTHETIC_MANIFEST_REFUSAL)


def disk_failure_for_npc_twenty(npc_ids):
    if 20 in npc_ids:
        raise OSError('disk went away')
    return b'x'


def one_byte_manifest(npc_ids):
    return b'x'


if __name__ == '__main__':
    unittest.main()
