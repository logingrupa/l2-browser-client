from itertools import count
from pathlib import Path
import random
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from actors import npc_batch_planning
from actors.npc_batch_planning import NpcPackRow, NpcPlanningGap, npc_profile_packs
from actors.npc_profile_manifest_byte_test import (MANIFEST_BYTES_CONVERTER_REFUSED_STATUS, MANIFEST_BYTES_MEASURE_FAILED_STATUS,
                                                   MANIFEST_BYTES_MEASURED_STATUS, MANIFEST_BYTES_PENDING_UNSEALED_MODELS_STATUS,
                                                   NpcProfileManifestByteTest)
from actors.npc_profile_pack_membership import NPC_ID_BIT_COUNT, npc_profile_pack_class_hash, npc_profile_pack_membership
from actors.npc_requests import NpcBatchError
from native_actor_profiles import MAXIMUM_NPC_PROFILE_MANIFEST_BYTES
from native_store.canonical_json import canonical_json_bytes

MAXIMUM_PROFILES_PER_TEST_PACK = 4
MAXIMUM_TEST_CLASS_CLOSURE = 6
SHARED_CLASS_CLOSURE = ('Core.Object', 'Engine.Actor')
NAME_TABLE = 'npcname-e.dat'
CLASS_HASH_PREFIXES = {'first_half_low': '00', 'first_half_high': '01', 'third_quarter_low': '100', 'third_quarter_high': '101',
                       'last_quarter': '11', 'first_eighth': '000', 'second_eighth': '001', 'second_half': '1'}


def class_name_with_hash_prefix(prefix_bits):
    for candidate_index in count():
        class_name = f'Synthetic.prefixed_{prefix_bits}_{candidate_index}'
        if npc_profile_pack_class_hash(class_name) >> (NPC_ID_BIT_COUNT - len(prefix_bits)) == int(prefix_bits, 2):
            return class_name


CLASS_NAMES = {label: class_name_with_hash_prefix(prefix_bits) for label, prefix_bits in CLASS_HASH_PREFIXES.items()}


def pack_row(npc_id, class_name, mesh_package='LineageMonsters'):
    return NpcPackRow(npc_id, f'npc-model:{npc_id:064x}', {'npc_id': npc_id, 'class_name': class_name, 'mesh_name': f'{mesh_package}.m{npc_id}'},
                      {'id': npc_id, 'name': f'Synthetic {npc_id}'})


def closure_with_extra_classes(extra_classes_by_npc_id):
    def closure_of(row):
        return (*SHARED_CLASS_CLOSURE, row.npcgrp_row['class_name'], *extra_classes_by_npc_id.get(row.npc_id, ()))
    return closure_of


BASE_ROWS = (pack_row(1, CLASS_NAMES['first_half_low']), pack_row(2, CLASS_NAMES['first_half_low']), pack_row(3, CLASS_NAMES['first_half_high']),
             *(pack_row(npc_id, CLASS_NAMES['third_quarter_low']) for npc_id in (5, 6, 7, 8)), pack_row(9, CLASS_NAMES['third_quarter_high']))
BASE_PACK_NPC_IDS = [[1, 2, 3], [5, 6, 7, 8], [9]]
CLOSURE_CROSSING_EXTRA_CLASSES = {12: ('Synthetic.extra_first', 'Synthetic.extra_second')}
TWO_LEVEL_CLOSURE_ROWS = (pack_row(1, CLASS_NAMES['first_eighth']), pack_row(2, CLASS_NAMES['second_eighth']),
                          pack_row(3, CLASS_NAMES['first_half_high']), pack_row(4, CLASS_NAMES['second_half']))
TWO_LEVEL_CLOSURE_EXTRA_CLASSES = {4: ('Synthetic.second_half_extra',), 9: ('Synthetic.extra_first', 'Synthetic.extra_second')}


def measured(manifest_bytes):
    return NpcProfileManifestByteTest(MANIFEST_BYTES_MEASURED_STATUS, manifest_bytes)


PENDING_BYTE_TEST = NpcProfileManifestByteTest(MANIFEST_BYTES_PENDING_UNSEALED_MODELS_STATUS)
REFUSED_BYTE_TEST = NpcProfileManifestByteTest(MANIFEST_BYTES_CONVERTER_REFUSED_STATUS, None, 'converter-refused:Synthetic refusal')
FAILED_BYTE_TEST = NpcProfileManifestByteTest(MANIFEST_BYTES_MEASURE_FAILED_STATUS, None, 'disk went away')


def every_manifest_fits(rows):
    return True


def membership_npc_ids(rows, closure_of=closure_with_extra_classes({}), maximum_closure_size=MAXIMUM_TEST_CLASS_CLOSURE, manifest_fits=every_manifest_fits):
    membership = npc_profile_pack_membership(rows, closure_of, maximum_closure_size, MAXIMUM_PROFILES_PER_TEST_PACK, manifest_fits)
    return [[row.npc_id for row in pack.items] for pack in membership.packs]


def synthetic_manifest_byte_test(recipe, rows):
    return measured(1)


def recipe_bytes_by_pack_id(rows, closure_of):
    with patch.object(npc_batch_planning, 'MAX_CLASSES', MAXIMUM_TEST_CLASS_CLOSURE), \
            patch.object(npc_batch_planning, 'MAXIMUM_PROFILES_PER_BUNDLE', MAXIMUM_PROFILES_PER_TEST_PACK):
        packs, gaps = npc_profile_packs(rows, closure_of, NAME_TABLE, synthetic_manifest_byte_test)
    if gaps:
        raise AssertionError(f'synthetic rows left planning gaps: {gaps}')
    return {pack.pack_id: canonical_json_bytes(pack.recipe) for pack in packs}


class NpcProfilePackMembershipTests(unittest.TestCase):
    def test_the_synthetic_rows_cut_into_the_crafted_base_packs(self):
        self.assertEqual(membership_npc_ids(BASE_ROWS), BASE_PACK_NPC_IDS)

    def test_shuffled_rows_give_the_same_packs(self):
        shuffled_rows = list(BASE_ROWS)
        for seed in range(5):
            random.Random(seed).shuffle(shuffled_rows)
            with self.subTest(seed=seed):
                self.assertEqual(membership_npc_ids(shuffled_rows), BASE_PACK_NPC_IDS)

    def test_seeded_random_row_sets_put_every_row_in_one_pack_within_both_limits(self):
        for seed in range(20):
            generator = random.Random(seed)
            extra_classes = {npc_id: tuple(f'Synthetic.extra_{generator.randrange(12)}' for _ in range(generator.randrange(4)))
                             for npc_id in range(300)}
            rows = [pack_row(npc_id, f'Synthetic.class_{generator.randrange(25)}') for npc_id in generator.sample(range(10 ** 6), 300)]
            closure_of = closure_with_extra_classes({row.npc_id: extra_classes[index] for index, row in enumerate(rows)})
            membership = npc_profile_pack_membership(rows, closure_of, 7, MAXIMUM_PROFILES_PER_TEST_PACK, every_manifest_fits)
            with self.subTest(seed=seed):
                packed_npc_ids = [row.npc_id for pack in membership.packs for row in pack.items]
                over_limit_npc_ids = [row.npc_id for row in membership.over_limit_items]
                self.assertEqual(sorted(packed_npc_ids + over_limit_npc_ids), sorted(row.npc_id for row in rows))
                self.assertEqual(over_limit_npc_ids, sorted(over_limit_npc_ids))
                self.assertTrue(all(len(set(closure_of(row))) >= 7 for row in membership.over_limit_items))
                for pack in membership.packs:
                    self.assertLessEqual(len(pack.items), MAXIMUM_PROFILES_PER_TEST_PACK)
                    self.assertLess(len(pack.class_closure), 7)
                    self.assertEqual(pack.class_closure, tuple(sorted(set().union(*(closure_of(row) for row in pack.items)))))
                    self.assertEqual([row.npc_id for row in pack.items], sorted(row.npc_id for row in pack.items))

    def test_rows_without_a_pack_position_are_refused(self):
        refused_rows = {'npc id below zero': [pack_row(-1, 'Synthetic.a')], 'npc id of 2**32': [pack_row(2 ** 32, 'Synthetic.a')],
                        'npc id that is not an int': [pack_row(True, 'Synthetic.a')], 'empty class name': [pack_row(1, '')],
                        'class name that is not a str': [pack_row(1, None)], 'duplicate npc id': [pack_row(1, 'Synthetic.a'), pack_row(1, 'Synthetic.b')],
                        'mesh name without a package': [pack_row(1, 'Synthetic.a', '')],
                        'mesh name that is not a str': [NpcPackRow(1, 'npc-model:1', {'npc_id': 1, 'class_name': 'Synthetic.a', 'mesh_name': None}, {})]}
        for description, rows in refused_rows.items():
            with self.subTest(description), self.assertRaises(NpcBatchError):
                npc_profile_pack_membership(rows, lambda row: SHARED_CLASS_CLOSURE, MAXIMUM_TEST_CLASS_CLOSURE, MAXIMUM_PROFILES_PER_TEST_PACK,
                                            every_manifest_fits)

    def test_npcs_of_one_mesh_package_fill_their_own_packs_before_any_other_package_joins_them(self):
        rows = [pack_row(npc_id, CLASS_NAMES[label], mesh_package) for mesh_package, npc_ids in (('LineageMonsters', (1, 2, 3)), ('LineageNpcs', (4, 5, 6)))
                for npc_id, label in zip(npc_ids, ('first_half_low', 'third_quarter_low', 'last_quarter'))]
        packs = membership_npc_ids(rows, closure_with_extra_classes({}), 7)
        self.assertEqual(sorted(packs), [[1, 2, 3], [4, 5, 6]])

    def test_a_row_whose_own_closure_reaches_the_limit_is_over_limit_and_takes_no_position(self):
        closure_of = closure_with_extra_classes({npc_id: tuple(f'Synthetic.wide_{index}' for index in range(3)) for npc_id in (2 ** 32, 1)})
        membership = npc_profile_pack_membership([pack_row(2 ** 32, 'Synthetic.a'), pack_row(1, 'Synthetic.a'), pack_row(4, 'Synthetic.b')],
                                                 closure_of, MAXIMUM_TEST_CLASS_CLOSURE, MAXIMUM_PROFILES_PER_TEST_PACK, every_manifest_fits)
        self.assertEqual([row.npc_id for row in membership.over_limit_items], [1, 2 ** 32])
        self.assertEqual([[row.npc_id for row in pack.items] for pack in membership.packs], [[4]])


class NpcProfilePackStabilityTests(unittest.TestCase):
    def assert_one_change_touches_only(self, before_rows, after_rows, closure_of, gone_count, new_count):
        before, after = recipe_bytes_by_pack_id(before_rows, closure_of), recipe_bytes_by_pack_id(after_rows, closure_of)
        self.assertEqual((len(before.keys() - after.keys()), len(after.keys() - before.keys())), (gone_count, new_count))
        for kept_pack_id in before.keys() & after.keys():
            self.assertEqual(before[kept_pack_id], after[kept_pack_id])

    def assert_insert_and_mirrored_removal(self, added_row, gone_count, new_count, closure_of=closure_with_extra_classes({})):
        with self.subTest(change='insert'):
            self.assert_one_change_touches_only(BASE_ROWS, (*BASE_ROWS, added_row), closure_of, gone_count, new_count)
        with self.subTest(change='removal'):
            self.assert_one_change_touches_only((*BASE_ROWS, added_row), BASE_ROWS, closure_of, new_count, gone_count)

    def test_an_insert_into_a_fit_pack_replaces_one_pack(self):
        self.assert_insert_and_mirrored_removal(pack_row(10, CLASS_NAMES['third_quarter_high']), 1, 1)

    def test_an_insert_into_a_full_pack_splits_it_into_two(self):
        self.assert_insert_and_mirrored_removal(pack_row(11, CLASS_NAMES['third_quarter_low']), 1, 2)

    def test_an_insert_that_crosses_the_closure_limit_splits_its_pack_into_two(self):
        self.assert_insert_and_mirrored_removal(pack_row(12, CLASS_NAMES['first_half_low']), 1, 2,
                                                closure_with_extra_classes(CLOSURE_CROSSING_EXTRA_CLASSES))

    def test_an_insert_into_an_empty_cell_adds_one_pack_and_replaces_none(self):
        self.assert_insert_and_mirrored_removal(pack_row(13, CLASS_NAMES['last_quarter']), 0, 1)

    def test_an_insert_that_crosses_the_closure_limit_at_two_levels_replaces_its_pack_with_one_pack_per_level(self):
        closure_of = closure_with_extra_classes(TWO_LEVEL_CLOSURE_EXTRA_CLASSES)
        inserted_row = pack_row(9, CLASS_NAMES['first_eighth'])
        self.assertEqual(membership_npc_ids(TWO_LEVEL_CLOSURE_ROWS, closure_of), [[1, 2, 3], [4]])
        self.assertEqual(membership_npc_ids((*TWO_LEVEL_CLOSURE_ROWS, inserted_row), closure_of), [[1, 9], [2], [3], [4]])
        self.assert_one_change_touches_only(TWO_LEVEL_CLOSURE_ROWS, (*TWO_LEVEL_CLOSURE_ROWS, inserted_row), closure_of, 1, 3)
        self.assert_one_change_touches_only((*TWO_LEVEL_CLOSURE_ROWS, inserted_row), TWO_LEVEL_CLOSURE_ROWS, closure_of, 3, 1)

    def test_one_seeded_random_insert_replaces_at_most_one_pack_by_packs_holding_exactly_its_npcs_and_the_inserted_one(self):
        for seed in range(200):
            generator = random.Random(seed)
            rows = [pack_row(npc_id, f'Synthetic.class_{generator.randrange(6)}', generator.choice(('LineageMonsters', 'LineageNpcs')))
                    for npc_id in generator.sample(range(1, 10 ** 4), 24)]
            closure_of = closure_with_extra_classes({row.npc_id: tuple(f'Synthetic.extra_{generator.randrange(8)}' for _ in range(generator.randrange(3)))
                                                     for row in rows})
            inserted_row, base_rows = rows[0], rows[1:]
            before = {frozenset(npc_ids) for npc_ids in membership_npc_ids(base_rows, closure_of, 7)}
            after = {frozenset(npc_ids) for npc_ids in membership_npc_ids(rows, closure_of, 7)}
            with self.subTest(seed=seed):
                self.assertLessEqual(len(before - after), 1)
                self.assertEqual(frozenset().union(*(after - before)), frozenset().union(*(before - after)) | {inserted_row.npc_id})


class NpcProfilePackManifestByteCapTests(unittest.TestCase):
    def packs_and_gaps_under_byte_cap(self, rows, byte_test_of):
        tested_npc_ids = []

        def recording_byte_test(recipe, pack_rows):
            self.assertEqual([profile['npcId'] for profile in recipe['profiles']], [row.npc_id for row in pack_rows])
            self.assertEqual(recipe['id'], npc_batch_planning.npc_profile_pack_id([row.npc_id for row in pack_rows]))
            tested_npc_ids.append([row.npc_id for row in pack_rows])
            return byte_test_of(pack_rows)

        with patch.object(npc_batch_planning, 'MAX_CLASSES', MAXIMUM_TEST_CLASS_CLOSURE), \
                patch.object(npc_batch_planning, 'MAXIMUM_PROFILES_PER_BUNDLE', MAXIMUM_PROFILES_PER_TEST_PACK):
            packs, gaps = npc_profile_packs(rows, closure_with_extra_classes({}), NAME_TABLE, recording_byte_test)
        return packs, gaps, tested_npc_ids

    def packs_under_byte_cap(self, rows, byte_test_of):
        packs, gaps, tested_npc_ids = self.packs_and_gaps_under_byte_cap(rows, byte_test_of)
        self.assertEqual(gaps, ())
        return {pack.pack_id: [row.npc_id for row in pack.rows] for pack in packs}, tested_npc_ids

    def test_a_pack_whose_manifest_is_over_the_cap_is_bisected_and_the_packs_under_it_keep_their_ids(self):
        def over_cap_when_it_holds_npc_six_and_seven(pack_rows):
            npc_ids = {row.npc_id for row in pack_rows}
            return measured(MAXIMUM_NPC_PROFILE_MANIFEST_BYTES + 1 if {6, 7} <= npc_ids else MAXIMUM_NPC_PROFILE_MANIFEST_BYTES)

        under_cap_packs, _ = self.packs_under_byte_cap(BASE_ROWS, lambda pack_rows: measured(MAXIMUM_NPC_PROFILE_MANIFEST_BYTES))
        split_packs, tested_npc_ids = self.packs_under_byte_cap(BASE_ROWS, over_cap_when_it_holds_npc_six_and_seven)
        self.assertEqual(sorted(under_cap_packs.values()), BASE_PACK_NPC_IDS)
        over_cap_pack_id = next(pack_id for pack_id, npc_ids in under_cap_packs.items() if npc_ids == [5, 6, 7, 8])
        self.assertEqual({pack_id: npc_ids for pack_id, npc_ids in split_packs.items() if pack_id in under_cap_packs},
                         {pack_id: npc_ids for pack_id, npc_ids in under_cap_packs.items() if pack_id != over_cap_pack_id})
        split_npc_ids = sorted(npc_ids for pack_id, npc_ids in split_packs.items() if pack_id not in under_cap_packs)
        self.assertEqual(sorted(npc_id for npc_ids in split_npc_ids for npc_id in npc_ids), [5, 6, 7, 8])
        self.assertGreater(len(split_npc_ids), 1)
        self.assertFalse(any({6, 7} <= set(npc_ids) for npc_ids in split_npc_ids))
        self.assertEqual(sorted(npc_ids for npc_ids in tested_npc_ids if npc_ids in BASE_PACK_NPC_IDS), BASE_PACK_NPC_IDS)
        self.assertEqual(len(tested_npc_ids), len({tuple(npc_ids) for npc_ids in tested_npc_ids}))

    def test_a_pack_carries_the_byte_test_that_admitted_it_and_only_a_measured_or_refused_test_fixes_its_id(self):
        for byte_test, pack_id_final in ((measured(1), True), (REFUSED_BYTE_TEST, True), (PENDING_BYTE_TEST, False), (FAILED_BYTE_TEST, False)):
            packs, _, _ = self.packs_and_gaps_under_byte_cap(BASE_ROWS, lambda pack_rows: byte_test)
            with self.subTest(status=byte_test.status):
                self.assertEqual([pack.manifest_byte_test for pack in packs], [byte_test] * len(BASE_PACK_NPC_IDS))
                self.assertEqual([pack.manifest_byte_test.printed() for pack in packs],
                                 [{'status': byte_test.status, 'manifestBytes': byte_test.manifest_bytes, 'reason': byte_test.reason,
                                   'packIdFinal': pack_id_final}] * len(BASE_PACK_NPC_IDS))

    def test_an_interval_that_is_not_measured_keeps_the_packs_it_would_have_without_the_byte_test(self):
        under_cap_packs, _ = self.packs_under_byte_cap(BASE_ROWS, lambda pack_rows: measured(MAXIMUM_NPC_PROFILE_MANIFEST_BYTES))
        for byte_test in (PENDING_BYTE_TEST, REFUSED_BYTE_TEST, FAILED_BYTE_TEST):
            unmeasured_packs, tested_npc_ids = self.packs_under_byte_cap(BASE_ROWS, lambda pack_rows: byte_test)
            with self.subTest(status=byte_test.status):
                self.assertEqual(unmeasured_packs, under_cap_packs)
                self.assertEqual(sorted(tested_npc_ids), BASE_PACK_NPC_IDS)

    def test_one_profile_whose_manifest_alone_is_over_the_cap_is_a_planning_gap_with_its_measured_bytes(self):
        over_cap_bytes = MAXIMUM_NPC_PROFILE_MANIFEST_BYTES + 1
        packs, gaps, _ = self.packs_and_gaps_under_byte_cap(BASE_ROWS, lambda pack_rows: measured(
            over_cap_bytes if 9 in {row.npc_id for row in pack_rows} else MAXIMUM_NPC_PROFILE_MANIFEST_BYTES))
        self.assertEqual(gaps, (NpcPlanningGap(9, f'profile-manifest-over-byte-cap:{over_cap_bytes}', CLASS_NAMES['third_quarter_high']),))
        self.assertEqual(sorted([row.npc_id for row in pack.rows] for pack in packs), BASE_PACK_NPC_IDS[:2])


if __name__ == '__main__':
    unittest.main()
