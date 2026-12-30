from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from actors import npc_batch, npc_batch_planning
from actors.actor_unit_inventory import NPC_MODEL_UNIT_KIND, conversion_unit_key
from support.npc_batch_fixture import NpcBatchFixture, synthetic_npcgrp_row, synthetic_selection, synthetic_unit
from test_npc_profile_pack_membership import class_name_with_hash_prefix

PROFILES_PER_TEST_PACK = 2
CLASS_HASH_PREFIX_BY_PAIR = ('00', '01', '1')


class NpcBatchPackConversionOrderTests(NpcBatchFixture):
    def setUp(self):
        super().setUp()
        patcher = patch.object(npc_batch_planning, 'MAXIMUM_PROFILES_PER_BUNDLE', PROFILES_PER_TEST_PACK)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.selections = sorted((synthetic_selection(f'unit{index}') for index in range(6)),
                                 key=lambda selection: conversion_unit_key(NPC_MODEL_UNIT_KIND, selection))
        class_names = [class_name_with_hash_prefix(prefix) for prefix in CLASS_HASH_PREFIX_BY_PAIR]
        class_name_by_npc_id = {npc_id: class_names[min(npc_id, 7 - npc_id) - 1] for npc_id in range(1, 7)}
        self.npcgrp['data']['npc'] = [synthetic_npcgrp_row(npc_id, self.selections[npc_id - 1], class_name_by_npc_id[npc_id]) for npc_id in range(1, 7)]
        self.npcname['data']['npc'] = [{'id': npc_id, 'name': f'Synthetic {npc_id}'} for npc_id in range(1, 7)]
        self.census['units'] = [synthetic_unit(selection) for selection in self.selections]
        self.write_census()

    def unit_key(self, npc_id):
        return conversion_unit_key(NPC_MODEL_UNIT_KIND, self.selections[npc_id - 1])

    def test_the_plan_converts_the_units_of_each_pack_together_in_the_order_of_each_pack_first_unit(self):
        plan = self.batch_plan()
        self.assertEqual([[row.npc_id for row in pack.rows] for pack in plan.packs], [[1, 6], [2, 5], [3, 4]])
        self.assertEqual([scheduled.unit['key'] for scheduled in plan.units], [self.unit_key(npc_id) for npc_id in (1, 6, 2, 5, 3, 4)])

    def test_a_limited_slice_seals_the_first_whole_pack_while_the_later_packs_stay_pending(self):
        result = self.run_slice(limit=2)
        self.assertEqual([outcome['key'] for outcome in result['unitOutcomes']], [self.unit_key(1), self.unit_key(6)])
        outcomes_by_pack_key = {outcome['key']: outcome['status'] for outcome in result['packOutcomes']}
        self.assertEqual(outcomes_by_pack_key, {
            npc_batch.pack_unit_key(npc_batch_planning.npc_profile_pack_id([1, 6])): 'pass',
            npc_batch.pack_unit_key(npc_batch_planning.npc_profile_pack_id([2, 5])): 'pending',
            npc_batch.pack_unit_key(npc_batch_planning.npc_profile_pack_id([3, 4])): 'pending'})


if __name__ == '__main__':
    unittest.main()
