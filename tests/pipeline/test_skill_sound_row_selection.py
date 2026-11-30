from collections import Counter
from pathlib import Path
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
from actors.skill_sound_row_join import actor_row_table_rows
from native_assets_lib import combat_audio_bundle
from native_catalog.tables import decode_table, interlude_table_layout
from reference_client_guard import REFERENCE_CLIENT_LOCK_PATH, require_reference_client
from test_skill_sound_row_join import (CONVERSION_CLIENT_ROOT, POWER_STRIKE_SERVED_ROW_ORDINAL, SERVED_SKILLSOUNDGRP_DESCRIPTOR_SHA256,
                                       SERVED_SKILLSOUNDGRP_SOURCE_SHA256, SKILL_SOUND_TABLE, power_strike_served_row)

GET_SKILL_SOUND_DATA_REPLAY_ROWS = {(4180, 1): 905, (4180, 999): 904, (1012, 1): 1371, (1012, 999): 242}
GET_SKILL_SOUND_DATA_REPLAY_CAST_NAMES = {904: 'SkillSound4.fatal_strike_cast', 905: 'SkillSound3.battle_roar_cast'}


def get_skill_sound_data_row_ordinal(rows, skill_id, level):
    level_one_ordinal = None
    for ordinal in reversed(range(len(rows))):
        if rows[ordinal]['skill_id'] != skill_id:
            continue
        if rows[ordinal]['skill_level'] == level:
            return ordinal
        if rows[ordinal]['skill_level'] == 1:
            level_one_ordinal = ordinal
    return level_one_ordinal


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

    def test_get_skill_sound_data_walks_newest_first_and_falls_back_to_the_earliest_level_1_row(self):
        self.assertEqual({lookup: get_skill_sound_data_row_ordinal(self.rows, *lookup) for lookup in GET_SKILL_SOUND_DATA_REPLAY_ROWS},
                         GET_SKILL_SOUND_DATA_REPLAY_ROWS)
        self.assertEqual({ordinal: self.rows[ordinal]['spelleffect_sound_1'] for ordinal in GET_SKILL_SOUND_DATA_REPLAY_CAST_NAMES},
                         GET_SKILL_SOUND_DATA_REPLAY_CAST_NAMES)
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
                self.assertEqual(actor_row_table_rows(self.rows, actor_row), [self.rows[ordinal]])
                receipt = {'config': {'actorRows': [actor_row], 'routes': {SKILL_SOUND_TABLE: binding}}, 'outputs': outputs, 'gapRows': []}
                record = bundle_store_state(skill_sound_row_key(ordinal), receipt).combat_audio_record
                self.assertEqual({key: record[key] for key in ('id', 'skillId', 'level', 'stageByRole')},
                                 {'id': f'actor-sounds:skill-sound-row:{ordinal}', 'skillId': self.rows[ordinal]['skill_id'],
                                  'level': self.rows[ordinal]['skill_level'], 'stageByRole': {'cast': 1, 'shot': 2}})


if __name__ == '__main__':
    unittest.main()
