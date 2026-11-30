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

from actors import npc_batch, npc_conversion
from actors.npc_pack_record_keeping import resealed_npc_ids
from native_store.store_paths import lane_store_root
from test_npc_batch import NpcBatchFixture, synthetic_npcgrp_row, synthetic_selection, synthetic_unit

FIRST_PACK_NPC_IDS = [11, 12, 20, 30]
GAINED_NPC_IDS = [21622, 21623]
EARLIER_PLAN_NPC_ID = 99
RENAMED_NPC_ID = 20
RENAMED_NPC_NAME = 'Beta renamed'
OTHER_UMODEL_SHA256 = 'f' * 64


class NpcPackRecordKeepingFixture(NpcBatchFixture):
    def setUp(self):
        super().setUp()
        self.store_root = lane_store_root(self.project_root, 'actors')
        self.catalog_path = self.store_root / 'catalog.json'
        self.run_slice()
        self.first_pack_id = npc_batch.npc_profile_pack_id(FIRST_PACK_NPC_IDS)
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

    def current_pack_ids(self):
        return sorted(pack.pack_id for pack in self.batch_plan().packs)

    def write_earlier_plan_pack_record(self, npc_ids):
        manifest_bytes = json.dumps({'id': npc_batch.npc_profile_pack_id(npc_ids), 'profiles': [{'npcId': npc_id} for npc_id in npc_ids]},
                                    sort_keys=True).encode('utf-8')
        manifest_sha256 = hashlib.sha256(manifest_bytes).hexdigest()
        manifest_path = self.store_root / 'npc-profiles' / manifest_sha256 / 'manifest.json'
        manifest_path.parent.mkdir(parents=True)
        manifest_path.write_bytes(manifest_bytes)
        catalog = self.catalog()
        catalog['npcProfiles'] = sorted([*catalog['npcProfiles'], {
            'id': npc_batch.npc_profile_pack_id(npc_ids), 'manifest': f'/l2/npc-profiles/{manifest_sha256}/manifest.json',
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
        gained_pack_id = npc_batch.npc_profile_pack_id(FIRST_PACK_NPC_IDS + GAINED_NPC_IDS)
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
        patcher = patch.object(npc_batch, 'MAXIMUM_PROFILES_PER_BUNDLE', 2)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.make_every_model_unit_stale()
        split_pack_ids = self.current_pack_ids()
        self.assertEqual(len(split_pack_ids), 2)
        partial = self.run_slice(limit=2)
        self.assertEqual((partial['convertedUnits'], sorted(outcome['status'] for outcome in partial['packOutcomes'])), (2, ['pass', 'pending']))
        self.assertEqual(self.catalog_path.read_bytes(), self.first_catalog_bytes)
        self.run_slice()
        self.assertEqual(self.profile_record_ids(), split_pack_ids)

    def test_a_full_batch_ends_with_exactly_the_current_packs(self):
        self.write_earlier_plan_pack_record([EARLIER_PLAN_NPC_ID])
        self.gain_npcs_with_new_units(GAINED_NPC_IDS)
        self.run_slice()
        self.assertEqual(self.profile_record_ids(), self.current_pack_ids())
        self.assertEqual(self.profile_record_ids(), [npc_batch.npc_profile_pack_id(FIRST_PACK_NPC_IDS + GAINED_NPC_IDS)])


def synthetic_pack(pack_id, npc_ids):
    return SimpleNamespace(pack_id=pack_id, rows=[SimpleNamespace(npc_id=npc_id) for npc_id in npc_ids])


class ResealedNpcIdTests(unittest.TestCase):
    def test_a_stored_record_that_bridges_two_packs_holds_both_until_both_seal(self):
        plan_packs = [synthetic_pack('first', [1, 2]), synthetic_pack('second', [3, 4]), synthetic_pack('unrelated', [5])]
        npc_ids_by_stored_pack_id = {'earlier': frozenset([2, 3])}
        self.assertEqual(resealed_npc_ids(plan_packs, {'first', 'unrelated'}, npc_ids_by_stored_pack_id), frozenset([5]))
        self.assertEqual(resealed_npc_ids(plan_packs, {'first', 'second', 'unrelated'}, npc_ids_by_stored_pack_id), frozenset([1, 2, 3, 4, 5]))

    def test_a_stored_record_whose_npcs_left_every_pack_is_resealed(self):
        self.assertEqual(resealed_npc_ids([synthetic_pack('pending', [1])], set(), {'earlier': frozenset([9])}), frozenset([9]))


if __name__ == '__main__':
    unittest.main()
