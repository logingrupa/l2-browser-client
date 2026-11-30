from collections import Counter
from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from actors.actor_sound_batch import skill_sound_row_no_sound_reason
from actors.actor_sound_bindings import skill_sound_row_actor_row, skill_sound_row_key
from actors.actor_sound_conversion import bundle_store_state
from actors.combat_role_routes import bind_combat_role_routes, combat_route_table_manifest
from actors.combat_sound_route_recipe import read_combat_sound_route_recipe
from native_assets_lib import combat_audio_bundle
from native_catalog.tables import decode_table, interlude_table_layout
from reference_client_guard import REFERENCE_CLIENT_LOCK_PATH, require_reference_client
from test_skill_sound_row_join import (CONVERSION_CLIENT_ROOT, POWER_STRIKE_SERVED_ROW_ORDINAL, SERVED_SKILLSOUNDGRP_DESCRIPTOR_SHA256,
                                       SERVED_SKILLSOUNDGRP_SOURCE_SHA256, SKILL_SOUND_TABLE, lock_equal_engine_reader, power_strike_served_row,
                                       relative_target)

REA_PC2_Q4_REPLAY_LOOKUP_ROWS = {(4180, 1): 905, (4180, 999): 904, (1012, 1): 1371, (1012, 999): 242}
REA_PC2_Q4_REPLAY_CAST_NAMES = {904: 'SkillSound4.fatal_strike_cast', 905: 'SkillSound3.battle_roar_cast'}
SKILL_SOUND_MAP_OFFSET = 0x6a8d4
LOADER_ROW_LOOP_VA = 0x10473484
INSERT_BODY_VA = 0x1045a500
REHASH_BODY_VA = 0x1045a3f0
LOADER_ROW_INSERT_SITE = (0x104734bb, 'e81dc1e9ff8b4d5c8b89d4a806008d55585256e86089e9ff83455401ebab')
INSERT_BUCKET_PREPEND_SITE = (0x1045a530, '8b4e108b47048b560c83e90123c18b0c82890f8b56048b4e0c83ea01891481')
INSERT_REHASH_CALL_SITE = (0x1045a54f, '8b46108d5400083b56047d0c03c08bce894610e86e81eaff')
REHASH_ASCENDING_PREPEND_SITE = (0x1045a450, '8b068b6e108b4c180403c383ed0123cd8b2c8f892889148f83c20183c30c3b56047cdd')
LOOKUP_SITE = (0x104782ba, '8b8ed4a8060033ede8f197e9ff')
MULTI_FIND_CHAIN_APPEND_SITE = (0x10458ba0, '558b6c2408578bf98b47108b4f0c83e8012345008b048183f8ff7441538b5c2414568b178d344003f603f68b4416043b4500751d'
                                            '6a046a018bcbff15b0d8d8118b0b8d048185c074088b178b4c160889088b178b041683f8ff75c75e5b5f5dc20800')
LEVEL_WALK_SITE = (0x104782e0, '8b14868b4a043bcf743683f90175028bea83c0013bc37ce8')
FALLBACK_RETURN_SITE = (0x10478309, '5f5e8bc5')
EXACT_LEVEL_RETURN_SITE = (0x10478320, '8bf2')
PINNED_WALK_SITES = (LOADER_ROW_INSERT_SITE, INSERT_BUCKET_PREPEND_SITE, INSERT_REHASH_CALL_SITE, REHASH_ASCENDING_PREPEND_SITE, LOOKUP_SITE,
                     MULTI_FIND_CHAIN_APPEND_SITE, LEVEL_WALK_SITE, FALLBACK_RETURN_SITE, EXACT_LEVEL_RETURN_SITE)
CALL_SIZE = 5
JUMP_OPCODE = 0xe9
SHORT_JUMP_SIZE = 2


def short_jump_target(engine_at_va, va):
    return va + SHORT_JUMP_SIZE + struct.unpack('<b', engine_at_va(va + 1, 1))[0]


def thunk_target(engine_at_va, va):
    if engine_at_va(va, 1)[0] != JUMP_OPCODE:
        raise AssertionError(f'{va:#x} is not a jmp thunk')
    return relative_target(engine_at_va, va, CALL_SIZE)


def call_body(engine_at_va, call_va):
    return thunk_target(engine_at_va, relative_target(engine_at_va, call_va, CALL_SIZE))


def skill_id_bucket_chain(rows, skill_id):
    chain = []
    for ordinal, row in enumerate(rows):
        if row['skill_id'] == skill_id:
            chain.insert(0, ordinal)
    return chain


def get_skill_sound_data_row_ordinal(rows, skill_id, level):
    level_one_ordinal = None
    for ordinal in skill_id_bucket_chain(rows, skill_id):
        if rows[ordinal]['skill_level'] == level:
            return ordinal
        if rows[ordinal]['skill_level'] == 1:
            level_one_ordinal = ordinal
    return level_one_ordinal


class GetSkillSoundDataWalkOrderByteProofTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine_at_va = staticmethod(lock_equal_engine_reader())

    def test_every_walk_site_holds_its_pinned_bytes_in_the_lock_equal_engine(self):
        for va, code in PINNED_WALK_SITES:
            with self.subTest(va=hex(va)):
                self.assertEqual(self.engine_at_va(va, len(code) // 2).hex(), code)

    def test_the_loader_inserts_each_serialized_row_in_file_order_at_the_head_of_its_skill_id_bucket(self):
        loader_va = LOADER_ROW_INSERT_SITE[0]
        self.assertEqual(struct.unpack('<I', self.engine_at_va(loader_va + 10, 4))[0], SKILL_SOUND_MAP_OFFSET)
        self.assertEqual(call_body(self.engine_at_va, loader_va + 19), INSERT_BODY_VA)
        self.assertEqual(short_jump_target(self.engine_at_va, loader_va + 28), LOADER_ROW_LOOP_VA)
        prepend = bytes.fromhex(INSERT_BUCKET_PREPEND_SITE[1])
        self.assertLess(prepend.index(bytes.fromhex('8b0c82890f')), prepend.index(bytes.fromhex('891481')))
        self.assertEqual(call_body(self.engine_at_va, INSERT_REHASH_CALL_SITE[0] + 19), REHASH_BODY_VA)
        rehash_va = REHASH_ASCENDING_PREPEND_SITE[0]
        self.assertEqual(short_jump_target(self.engine_at_va, rehash_va + 0x21), rehash_va)

    def test_the_lookup_walks_the_bucket_chain_and_returns_the_first_exact_level_else_the_last_level_1_row_walked(self):
        lookup_va = LOOKUP_SITE[0]
        self.assertEqual(struct.unpack('<I', self.engine_at_va(lookup_va + 2, 4))[0], SKILL_SOUND_MAP_OFFSET)
        multi_find_va = MULTI_FIND_CHAIN_APPEND_SITE[0]
        self.assertEqual(call_body(self.engine_at_va, lookup_va + 8), multi_find_va)
        self.assertEqual([short_jump_target(self.engine_at_va, multi_find_va + offset) for offset in (0x32, 0x59)],
                         [multi_find_va + 0x51, multi_find_va + 0x22])
        walk_va = LEVEL_WALK_SITE[0]
        self.assertEqual([short_jump_target(self.engine_at_va, walk_va + offset) for offset in (8, 13, 22)],
                         [EXACT_LEVEL_RETURN_SITE[0], walk_va + 17, walk_va])


@unittest.skipUnless(CONVERSION_CLIENT_ROOT.is_dir() and REFERENCE_CLIENT_LOCK_PATH.is_file(),
                     'needs the conversion client E:/Lineage2-client and the committed recipes/reference-client-tree.lock.json')
class ServedSkillSoundRowTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        require_reference_client(CONVERSION_CLIENT_ROOT).require_equal_file_with_sha256(f'system/{SKILL_SOUND_TABLE}.dat')
        cls.decoded = decode_table(CONVERSION_CLIENT_ROOT, SKILL_SOUND_TABLE)
        cls.rows = cls.decoded['data'][combat_audio_bundle.TABLES[SKILL_SOUND_TABLE]]

    def test_the_power_strike_fixture_is_the_served_row_2_of_the_served_table(self):
        self.assertEqual(self.decoded['sourceSha256'], SERVED_SKILLSOUNDGRP_SOURCE_SHA256)
        self.assertEqual({name: self.rows[POWER_STRIKE_SERVED_ROW_ORDINAL][name] for name in power_strike_served_row()}, power_strike_served_row())

    def duplicate_pair_ordinals(self):
        match_counts = Counter((row['skill_id'], row['skill_level']) for row in self.rows)
        return [ordinal for ordinal, row in enumerate(self.rows) if match_counts[(row['skill_id'], row['skill_level'])] > 1]

    def test_the_byte_proved_walk_gives_the_rea_pc2_q4_replay_rows(self):
        self.assertEqual({lookup: get_skill_sound_data_row_ordinal(self.rows, *lookup) for lookup in REA_PC2_Q4_REPLAY_LOOKUP_ROWS},
                         REA_PC2_Q4_REPLAY_LOOKUP_ROWS)
        self.assertEqual({ordinal: self.rows[ordinal]['spelleffect_sound_1'] for ordinal in REA_PC2_Q4_REPLAY_CAST_NAMES},
                         REA_PC2_Q4_REPLAY_CAST_NAMES)
        self.assertIsNone(get_skill_sound_data_row_ordinal(self.rows, max(row['skill_id'] for row in self.rows) + 1, 1))

    def test_no_row_is_refused_as_ambiguous_and_1387_rows_join(self):
        self.assertEqual(len(self.duplicate_pair_ordinals()), 22)
        reasons = Counter(skill_sound_row_no_sound_reason(row) for row in self.rows)
        self.assertEqual(reasons, {None: 1387, 'skill-sound-row-names-no-sound': 11})
        self.assertEqual([ordinal for ordinal in self.duplicate_pair_ordinals() if skill_sound_row_no_sound_reason(self.rows[ordinal])], [])

    def test_every_duplicate_pair_row_selects_only_itself_and_gets_its_catalog_record(self):
        manifest = combat_route_table_manifest(SKILL_SOUND_TABLE, SERVED_SKILLSOUNDGRP_DESCRIPTOR_SHA256, interlude_table_layout(SKILL_SOUND_TABLE)[1],
                                               self.rows, lambda reference: True)
        binding = bind_combat_role_routes(manifest, None, read_combat_sound_route_recipe(ROOT))
        outputs = [{'path': f'l2/combat-audio/{"a" * 64}/manifest.json', 'bytes': 10, 'sha256': 'a' * 64}]
        for ordinal in self.duplicate_pair_ordinals():
            with self.subTest(ordinal=ordinal):
                actor_row = skill_sound_row_actor_row(ordinal, self.rows[ordinal])
                self.assertEqual(combat_audio_bundle.selected_row_ordinal(self.rows, actor_row, SKILL_SOUND_TABLE), ordinal)
                receipt = {'config': {'actorRows': [actor_row], 'routes': {SKILL_SOUND_TABLE: binding}}, 'outputs': outputs, 'gapRows': []}
                record = bundle_store_state(skill_sound_row_key(ordinal), receipt).combat_audio_record
                self.assertEqual({key: record[key] for key in ('id', 'skillId', 'level', 'rowOrdinal', 'stageByRole')},
                                 {'id': f'actor-sounds:skill-sound-row:{ordinal}', 'skillId': self.rows[ordinal]['skill_id'],
                                  'level': self.rows[ordinal]['skill_level'], 'rowOrdinal': ordinal, 'stageByRole': {'cast': 1, 'shot': 2}})


if __name__ == '__main__':
    unittest.main()
