import hashlib
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from actors import npc_batch, npc_batch_planning, npc_conversion
from actors.actor_unit_inventory import CONVERTIBLE_UNIT_STATUS, GAP_UNIT_STATUS
from actors.npc_pack_record_keeping import PackRecordChange, pack_record_changes_within_capacity, resealed_npc_id_components
from actors.npc_store_records import profile_record_npc_ids
from native_catalog.unreal_class_sources import DecodedSourceHashMismatchError
from native_store.store_paths import lane_store_root, lane_work_root
from native_store.unit_ledger import SEAL_RECORD_NAME
from support.npc_batch_fixture import NpcBatchFixture, fake_migrate_npc_profiles, synthetic_npcgrp_row, synthetic_selection, synthetic_unit
from test_npc_profile_pack_membership import class_name_with_hash_prefix

FIRST_PACK_NPC_IDS = [11, 12, 20, 30]
GAINED_NPC_IDS = [21622, 21623]
EARLIER_PLAN_NPC_ID = 99
FIRST_SPLIT_PACK_NPC_IDS = [11, 12]
SECOND_SPLIT_PACK_NPC_IDS = [20, 30]
SPLIT_PACK_CLASS_NAMES = {npc_id: class_name for npc_ids, class_name in ((FIRST_SPLIT_PACK_NPC_IDS, 'LineageMonster.split_first'),
                                                                        (SECOND_SPLIT_PACK_NPC_IDS, 'LineageMonster.split_second'))
                          for npc_id in npc_ids}
EARLIER_PLAN_SPLIT_RECORD_NPC_IDS = [[11, 911], [12, 912]]
RENAMED_NPC_ID = 20
RENAMED_NPC_NAME = 'Beta renamed'
SERVED_EARLIER_PLAN_RECORD_NPC_IDS = [[11, 12], [20, 30]]
MISMATCHED_SOURCE_PATH = 'animations/LineageMonsters.ukx'
OTHER_UMODEL_SHA256 = 'f' * 64


class NpcPackRecordKeepingFixture(NpcBatchFixture):
    def setUp(self):
        super().setUp()
        self.store_root = lane_store_root(self.project_root, 'actors')
        self.catalog_path = self.store_root / 'catalog.json'
        self.run_slice()
        self.first_pack_id = npc_batch_planning.npc_profile_pack_id(FIRST_PACK_NPC_IDS)
        self.first_catalog_bytes = self.catalog_path.read_bytes()

    def catalog(self):
        return json.loads(self.catalog_path.read_bytes())

    def profile_record_ids(self):
        return [record['id'] for record in self.catalog()['npcProfiles']]

    def profile_record(self, record_id):
        return next(record for record in self.catalog()['npcProfiles'] if record['id'] == record_id)

    def profile_manifest(self, record_id):
        return json.loads((self.store_root / self.profile_record(record_id)['manifest'][len('/l2/'):]).read_bytes())

    def make_every_model_unit_stale(self):
        patcher = patch.object(npc_conversion, 'UMODEL_SHA256', OTHER_UMODEL_SHA256)
        patcher.start()
        self.addCleanup(patcher.stop)

    def rename_npc(self, npc_id, name):
        next(row for row in self.npcname['data']['npc'] if row['id'] == npc_id)['name'] = name

    def gain_npcs_with_new_units(self, npc_ids):
        for npc_id in npc_ids:
            selection = synthetic_selection(f'gained_{npc_id}')
            self.census['units'].append(synthetic_unit(selection))
            self.npcgrp['data']['npc'].append(synthetic_npcgrp_row(npc_id, selection))
            self.npcname['data']['npc'].append({'id': npc_id, 'name': f'Gained {npc_id}'})
        self.write_census()

    def share_one_class_within_each_split_pack(self):
        for row in self.npcgrp['data']['npc']:
            row['class_name'] = SPLIT_PACK_CLASS_NAMES[row['npc_id']]

    def patch_module_value(self, module, name, value):
        patcher = patch.object(module, name, value)
        patcher.start()
        self.addCleanup(patcher.stop)

    def fail_pack_conversion_transiently_for(self, npc_id):
        def migrate_or_fail(client_root, recipe, bundle_root, clip_names_files_by_model_catalog_id):
            if any(profile['npcId'] == npc_id for profile in recipe['profiles']):
                raise OSError('disk went away')
            return fake_migrate_npc_profiles(client_root, recipe, bundle_root, clip_names_files_by_model_catalog_id)
        self.patch_module_value(npc_batch, 'migrate_npc_profiles', migrate_or_fail)

    def remove_every_profile_record(self):
        self.catalog_path.write_bytes(npc_batch.json_bytes({**self.catalog(), 'npcProfiles': []}))

    def served_npc_ids(self):
        return frozenset(npc_id for record in self.catalog().get('npcProfiles', []) for npc_id in profile_record_npc_ids(self.store_root, record))

    def pack_seal_path(self, pack_id):
        pack_directory = npc_batch.pack_unit_key(pack_id).replace(':', '__')
        return lane_work_root(self.project_root, 'actors') / pack_directory / npc_batch.NPC_PROFILE_PACK_STEP / SEAL_RECORD_NAME

    def current_pack_ids(self):
        return sorted(pack.pack_id for pack in self.batch_plan().packs)

    def write_earlier_plan_pack_record(self, npc_ids):
        manifest_bytes = json.dumps({'id': npc_batch_planning.npc_profile_pack_id(npc_ids), 'profiles': [{'npcId': npc_id} for npc_id in npc_ids]},
                                    sort_keys=True).encode('utf-8')
        manifest_sha256 = hashlib.sha256(manifest_bytes).hexdigest()
        manifest_path = self.store_root / 'npc-profiles' / manifest_sha256 / 'manifest.json'
        manifest_path.parent.mkdir(parents=True)
        manifest_path.write_bytes(manifest_bytes)
        catalog = self.catalog()
        catalog['npcProfiles'] = sorted([*catalog['npcProfiles'], {
            'id': npc_batch_planning.npc_profile_pack_id(npc_ids), 'manifest': f'/l2/npc-profiles/{manifest_sha256}/manifest.json',
            'manifestSha256': manifest_sha256, 'manifestBytes': len(manifest_bytes)}], key=lambda record: record['id'])
        self.catalog_path.write_bytes(npc_batch.json_bytes(catalog))


class NpcPackRecordKeepingTests(NpcPackRecordKeepingFixture):
    def test_a_limited_slice_that_reseals_part_of_a_pack_keeps_its_stored_record(self):
        self.make_every_model_unit_stale()
        self.rename_npc(RENAMED_NPC_ID, RENAMED_NPC_NAME)
        partial = self.run_slice(limit=1)
        self.assertEqual((partial['convertedUnits'], [outcome['status'] for outcome in partial['packOutcomes']], partial['stopReason']),
                         (1, ['pending'], None))
        self.assertEqual(self.catalog_path.read_bytes(), self.first_catalog_bytes)

    def test_a_slice_that_reseals_the_whole_pack_replaces_its_stored_record(self):
        first_manifest_sha256 = self.profile_record(self.first_pack_id)['manifestSha256']
        self.make_every_model_unit_stale()
        self.rename_npc(RENAMED_NPC_ID, RENAMED_NPC_NAME)
        self.run_slice(limit=1)
        whole = self.run_slice(limit=2)
        self.assertEqual((whole['convertedUnits'], [outcome['status'] for outcome in whole['packOutcomes']]), (2, ['pass']))
        self.assertEqual(self.profile_record_ids(), [self.first_pack_id])
        self.assertNotEqual(self.profile_record(self.first_pack_id)['manifestSha256'], first_manifest_sha256)
        renamed = next(profile for profile in self.profile_manifest(self.first_pack_id)['recipe']['profiles'] if profile['npcId'] == RENAMED_NPC_ID)
        self.assertEqual(renamed['expectedName'], RENAMED_NPC_NAME)

    def test_a_pack_that_gains_npcs_keeps_the_old_record_until_the_new_pack_seals(self):
        self.gain_npcs_with_new_units(GAINED_NPC_IDS)
        gained_pack_id = npc_batch_planning.npc_profile_pack_id(FIRST_PACK_NPC_IDS + GAINED_NPC_IDS)
        self.assertEqual(self.current_pack_ids(), [gained_pack_id])
        partial = self.run_slice(limit=1)
        self.assertEqual((partial['convertedUnits'], [outcome['status'] for outcome in partial['packOutcomes']]), (1, ['pending']))
        self.assertEqual(self.catalog_path.read_bytes(), self.first_catalog_bytes)
        whole = self.run_slice(limit=1)
        self.assertEqual((whole['convertedUnits'], [outcome['status'] for outcome in whole['packOutcomes']]), (1, ['pass']))
        self.assertEqual(self.profile_record_ids(), [gained_pack_id])
        self.assertEqual(sorted(profile['npcId'] for profile in self.profile_manifest(gained_pack_id)['profiles']),
                         sorted(FIRST_PACK_NPC_IDS + GAINED_NPC_IDS))
        self.assertEqual(len(self.catalog()['models']), 5)

    def test_a_split_pack_keeps_the_old_record_and_writes_no_part_until_every_part_seals(self):
        self.patch_module_value(npc_batch_planning, 'MAXIMUM_PROFILES_PER_BUNDLE', 2)
        self.share_one_class_within_each_split_pack()
        self.make_every_model_unit_stale()
        split_pack_ids = self.current_pack_ids()
        self.assertEqual(len(split_pack_ids), 2)
        partial = self.run_slice(limit=2)
        self.assertEqual((partial['convertedUnits'], sorted(outcome['status'] for outcome in partial['packOutcomes'])), (2, ['pass', 'pending']))
        self.assertEqual(self.catalog_path.read_bytes(), self.first_catalog_bytes)
        self.run_slice()
        self.assertEqual(self.profile_record_ids(), split_pack_ids)

    def test_a_transiently_failed_pack_keeps_its_stored_record(self):
        self.rename_npc(RENAMED_NPC_ID, RENAMED_NPC_NAME)
        self.fail_pack_conversion_transiently_for(RENAMED_NPC_ID)
        failed = self.run_slice()
        self.assertEqual([outcome['status'] for outcome in failed['packOutcomes']], ['failed'])
        self.assertEqual(self.catalog_path.read_bytes(), self.first_catalog_bytes)

    def test_a_full_batch_whose_regrouped_pack_decodes_a_mismatched_source_keeps_every_served_npc_until_a_clean_rerun(self):
        self.remove_every_profile_record()
        for npc_ids in SERVED_EARLIER_PLAN_RECORD_NPC_IDS:
            self.write_earlier_plan_pack_record(npc_ids)
        served_catalog_bytes, served_npc_ids = self.catalog_path.read_bytes(), self.served_npc_ids()
        self.rename_npc(RENAMED_NPC_ID, RENAMED_NPC_NAME)

        def migrate_decoding_a_mismatched_source(client_root, recipe, bundle_root, clip_names_files_by_model_catalog_id):
            raise DecodedSourceHashMismatchError(MISMATCHED_SOURCE_PATH, '1' * 64, '2' * 64)

        self.patch_module_value(npc_batch, 'migrate_npc_profiles', migrate_decoding_a_mismatched_source)
        failed = self.run_slice()
        self.assertEqual([(outcome['status'], outcome['cacheHit']) for outcome in failed['packOutcomes']], [('failed', False)])
        self.assertIn(MISMATCHED_SOURCE_PATH, failed['packOutcomes'][0]['reason'])
        self.assertFalse(self.pack_seal_path(self.first_pack_id).exists())
        self.assertEqual(self.catalog_path.read_bytes(), served_catalog_bytes)
        self.assertEqual(self.served_npc_ids(), served_npc_ids)
        self.patch_module_value(npc_batch, 'migrate_npc_profiles', fake_migrate_npc_profiles)
        clean = self.run_slice()
        self.assertEqual([(outcome['status'], outcome['cacheHit']) for outcome in clean['packOutcomes']], [('pass', False)])
        self.assertEqual(self.profile_record_ids(), self.current_pack_ids())
        self.assertLessEqual(served_npc_ids, self.served_npc_ids())

    def test_a_sealed_pack_that_would_exceed_the_profile_capacity_waits_while_kept_records_hold_it(self):
        self.patch_module_value(npc_batch_planning, 'MAXIMUM_PROFILES_PER_BUNDLE', 2)
        self.patch_module_value(npc_batch_planning, 'MAXIMUM_NPC_PROFILE_BUNDLES', 2)
        self.patch_module_value(npc_batch, 'MAXIMUM_NPC_PROFILE_BUNDLES', 2)
        self.share_one_class_within_each_split_pack()
        self.assertEqual(self.current_pack_ids(), sorted(npc_batch_planning.npc_profile_pack_id(npc_ids)
                                                         for npc_ids in (FIRST_SPLIT_PACK_NPC_IDS, SECOND_SPLIT_PACK_NPC_IDS)))
        self.remove_every_profile_record()
        for npc_ids in EARLIER_PLAN_SPLIT_RECORD_NPC_IDS:
            self.write_earlier_plan_pack_record(npc_ids)
        earlier_catalog_bytes = self.catalog_path.read_bytes()
        self.fail_pack_conversion_transiently_for(FIRST_SPLIT_PACK_NPC_IDS[0])
        waiting = self.run_slice()
        self.assertEqual(sorted(outcome['status'] for outcome in waiting['packOutcomes']), ['failed', 'pass'])
        self.assertEqual(self.catalog_path.read_bytes(), earlier_catalog_bytes)
        self.patch_module_value(npc_batch, 'migrate_npc_profiles', fake_migrate_npc_profiles)
        self.run_slice()
        self.assertEqual(self.profile_record_ids(), self.current_pack_ids())

    def test_a_full_batch_ends_with_exactly_the_current_packs(self):
        self.write_earlier_plan_pack_record([EARLIER_PLAN_NPC_ID])
        self.gain_npcs_with_new_units(GAINED_NPC_IDS)
        self.run_slice()
        self.assertEqual(self.profile_record_ids(), self.current_pack_ids())
        self.assertEqual(self.profile_record_ids(), [npc_batch_planning.npc_profile_pack_id(FIRST_PACK_NPC_IDS + GAINED_NPC_IDS)])


STABLE_PACK_CLASS_NAMES = {11: class_name_with_hash_prefix('00'), 12: class_name_with_hash_prefix('00'), 20: class_name_with_hash_prefix('01'),
                           30: class_name_with_hash_prefix('1')}
UNPLANNED_NPC_CLASS_NAMES = {40: STABLE_PACK_CLASS_NAMES[20], 13: STABLE_PACK_CLASS_NAMES[11]}
STABLE_PACK_NPC_IDS = [[11, 12], [20], [30]]


class NpcPackMembershipStabilityTests(NpcBatchFixture):
    def setUp(self):
        super().setUp()
        patcher = patch.object(npc_batch_planning, 'MAXIMUM_PROFILES_PER_BUNDLE', 2)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.store_root = lane_store_root(self.project_root, 'actors')
        for row in self.npcgrp['data']['npc']:
            row['class_name'] = STABLE_PACK_CLASS_NAMES[row['npc_id']]
        for npc_id, class_name in UNPLANNED_NPC_CLASS_NAMES.items():
            selection = synthetic_selection(f'unplanned_{npc_id}')
            self.census['units'].append({**synthetic_unit(selection), 'status': GAP_UNIT_STATUS, 'reason': 'synthetic-unplanned-unit'})
            self.npcgrp['data']['npc'].append(synthetic_npcgrp_row(npc_id, selection, class_name))
            self.npcname['data']['npc'].append({'id': npc_id, 'name': f'Unplanned {npc_id}'})
        self.write_census()
        self.assertEqual([[row.npc_id for row in pack.rows] for pack in self.batch_plan().packs], STABLE_PACK_NPC_IDS)
        self.run_slice()

    def profile_records_by_id(self):
        return {record['id']: record for record in json.loads((self.store_root / 'catalog.json').read_bytes())['npcProfiles']}

    def served_npc_ids(self):
        return frozenset(npc_id for record in self.profile_records_by_id().values() for npc_id in profile_record_npc_ids(self.store_root, record))

    def plan_one_more_npc(self, npc_id):
        unit = next(unit for unit in self.census['units'] if unit['selection']['mesh'] == f'LineageMonsters.unplanned_{npc_id}_m00')
        unit['status'], unit['reason'] = CONVERTIBLE_UNIT_STATUS, None
        self.write_census()

    def assert_one_more_npc_reconverts_only(self, npc_id, reconverted_pack_count):
        records_before, served_before = self.profile_records_by_id(), self.served_npc_ids()
        self.plan_one_more_npc(npc_id)
        rerun = self.run_slice()
        self.assertEqual(rerun['convertedUnits'], 1)
        self.assertEqual(sorted(outcome['cacheHit'] for outcome in rerun['packOutcomes']),
                         [False] * reconverted_pack_count + [True] * (len(rerun['packOutcomes']) - reconverted_pack_count))
        self.assertTrue(all(outcome['status'] == 'pass' for outcome in rerun['packOutcomes']))
        records_after = self.profile_records_by_id()
        self.assertEqual(len(records_after.keys() - records_before.keys()), reconverted_pack_count)
        for kept_record_id in records_before.keys() & records_after.keys():
            self.assertEqual(records_after[kept_record_id]['manifestSha256'], records_before[kept_record_id]['manifestSha256'])
        self.assertEqual(self.served_npc_ids(), served_before | {npc_id})

    def test_one_more_npc_in_a_fit_pack_reconverts_only_that_pack(self):
        self.assert_one_more_npc_reconverts_only(40, 1)

    def test_one_more_npc_that_splits_a_full_pack_reconverts_only_its_two_parts(self):
        self.assert_one_more_npc_reconverts_only(13, 2)


def synthetic_pack(pack_id, npc_ids):
    return SimpleNamespace(pack_id=pack_id, rows=[SimpleNamespace(npc_id=npc_id) for npc_id in npc_ids])


def synthetic_change(written_pack_ids, superseded_pack_record_ids):
    return PackRecordChange(tuple((synthetic_pack(pack_id, []), {}) for pack_id in written_pack_ids), frozenset(superseded_pack_record_ids),
                            frozenset())


class ResealedNpcIdComponentTests(unittest.TestCase):
    def test_a_stored_record_that_bridges_two_packs_holds_both_until_both_seal(self):
        plan_packs = [synthetic_pack('first', [1, 2]), synthetic_pack('second', [3, 4]), synthetic_pack('unrelated', [5])]
        npc_ids_by_stored_pack_id = {'earlier': frozenset([2, 3])}
        self.assertEqual(resealed_npc_id_components(plan_packs, {'first', 'unrelated'}, npc_ids_by_stored_pack_id), [frozenset([5])])
        self.assertCountEqual(resealed_npc_id_components(plan_packs, {'first', 'second', 'unrelated'}, npc_ids_by_stored_pack_id),
                              [frozenset([1, 2, 3, 4]), frozenset([5])])

    def test_a_stored_record_whose_npcs_left_every_pack_is_resealed(self):
        self.assertEqual(resealed_npc_id_components([synthetic_pack('pending', [1])], set(), {'earlier': frozenset([9])}), [frozenset([9])])


class PackRecordCapacityTests(unittest.TestCase):
    def test_a_change_that_frees_records_lets_a_growing_change_listed_before_it_fit(self):
        growing, shrinking = synthetic_change(['grown', 'added'], ['old']), synthetic_change(['merged'], ['left', 'right'])
        accepted = pack_record_changes_within_capacity({'old', 'left', 'right', 'kept'}, [growing, shrinking], 4)
        self.assertEqual(accepted, [shrinking, growing])

    def test_a_growing_change_that_would_exceed_the_capacity_waits(self):
        growing, shrinking = synthetic_change(['grown', 'added'], ['old']), synthetic_change(['merged'], ['left'])
        self.assertEqual(pack_record_changes_within_capacity({'old', 'left', 'kept'}, [growing, shrinking], 3), [shrinking])

    def test_a_change_that_adds_no_record_is_kept_over_a_profile_slice_already_past_capacity(self):
        rewritten = synthetic_change(['same'], [])
        self.assertEqual(pack_record_changes_within_capacity({'same', 'extra'}, [rewritten], 1), [rewritten])


if __name__ == '__main__':
    unittest.main()
