import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from actors.actor_sound_bindings import VOICE_BANK_NATIVE_NUMERIC_FIELDS, caster_indexed_selection, skill_sound_row_actor_row
from actors.combat_role_routes import descriptor_record_field_names
from actors.combat_sound_route_recipe import COMBAT_SOUND_ROUTE_RECIPE_RELATIVE_PATH
from native_assets_lib.skill_audio_bundle import (SUB_VOICE_BANK_FIELDS, THROW_VOICE_BANK_FIELDS, VOICE_BANK_SOUND_RADIUS_FIELD,
                                                  VOICE_BANK_SOUND_VOLUME_FIELD)
from native_catalog.tables import CRYPTO_SOURCE, SCHEMA_ROOT, interlude_table_layout

VOICE_BANK_SLOT_COUNT = 15
VOICE_BANK_SLOT_BYTES = 4
SUB_VOICE_BANK_ROW_OFFSET = 0x74
THROW_VOICE_BANK_ROW_OFFSET = 0xb0
VOICE_BANK_SOUND_VOLUME_ROW_OFFSET = 0xec
VOICE_BANK_SOUND_RADIUS_ROW_OFFSET = 0xf0
SUB_VOICE_BANK_FIRST_ORDINAL = 29
THROW_VOICE_BANK_FIRST_ORDINAL = 44
VOICE_BANK_SOUND_VOLUME_ORDINAL = 59
VOICE_BANK_SOUND_RADIUS_ORDINAL = 60


def caster_indexed_route(role):
    document = json.loads((ROOT / COMBAT_SOUND_ROUTE_RECIPE_RELATIVE_PATH).read_bytes())
    return next(entry for entry in document['casterIndexedRoutes'] if (entry['table'], entry['role']) == ('skillsoundgrp', role))


class VoiceBankRowOffsetTests(unittest.TestCase):
    def test_the_pc4_row_offsets_put_the_throw_bank_after_fifteen_sub_slots_and_the_sound_volume_and_radius_after_the_throw_bank(self):
        self.assertEqual(SUB_VOICE_BANK_ROW_OFFSET + VOICE_BANK_SLOT_COUNT * VOICE_BANK_SLOT_BYTES, THROW_VOICE_BANK_ROW_OFFSET)
        self.assertEqual(THROW_VOICE_BANK_ROW_OFFSET + VOICE_BANK_SLOT_COUNT * VOICE_BANK_SLOT_BYTES, VOICE_BANK_SOUND_VOLUME_ROW_OFFSET)
        self.assertEqual(VOICE_BANK_SOUND_VOLUME_ROW_OFFSET + VOICE_BANK_SLOT_BYTES, VOICE_BANK_SOUND_RADIUS_ROW_OFFSET)
        self.assertEqual((len(SUB_VOICE_BANK_FIELDS), len(THROW_VOICE_BANK_FIELDS)), (VOICE_BANK_SLOT_COUNT, VOICE_BANK_SLOT_COUNT))

    def test_the_caster_indexed_routes_read_the_sub_bank_on_stage_1_and_the_throw_bank_on_stage_2_by_mesh_type(self):
        for role, row_offset, first_ordinal in (('cast', SUB_VOICE_BANK_ROW_OFFSET, SUB_VOICE_BANK_FIRST_ORDINAL),
                                                ('shot', THROW_VOICE_BANK_ROW_OFFSET, THROW_VOICE_BANK_FIRST_ORDINAL)):
            with self.subTest(role):
                route = caster_indexed_route(role)
                self.assertEqual(route['tableMember'], f'+0x{row_offset:x} + 4 * meshType')
                self.assertEqual([(mesh_type['meshType'], mesh_type['ordinalConstant'], mesh_type['ordinalCountTerms']) for mesh_type in route['meshTypes']],
                                 [(mesh_type, first_ordinal + mesh_type, 0) for mesh_type in range(14)])

    def test_a_caster_indexed_selection_exposes_the_row_sound_volume_and_radius_as_its_native_numeric(self):
        route_record = {'fieldName': SUB_VOICE_BANK_FIELDS[0], 'meshType': 0, 'meshClass': 'LineageWarrior.MFighter'}
        actor_row = skill_sound_row_actor_row(2, {'skill_id': 3, 'skill_level': 1})
        selection = caster_indexed_selection('skill-sound-row:2', actor_row, 'cast', route_record)
        self.assertEqual(selection['nativeNumeric'], {'soundVolume': VOICE_BANK_SOUND_VOLUME_FIELD, 'soundRadius': VOICE_BANK_SOUND_RADIUS_FIELD})
        self.assertEqual(selection['nativeNumeric'], VOICE_BANK_NATIVE_NUMERIC_FIELDS)


@unittest.skipUnless(SCHEMA_ROOT.is_dir() and CRYPTO_SOURCE.is_file(), 'pinned dat schema and open-l2encdec source unavailable in .assets/native-tools')
class VoiceBankDescriptorColumnTests(unittest.TestCase):
    def test_the_voice_bank_labels_are_the_descriptor_columns_at_the_pc4_bank_ordinals(self):
        field_names = descriptor_record_field_names(interlude_table_layout('skillsoundgrp')[1])
        self.assertEqual(len(field_names), VOICE_BANK_SOUND_RADIUS_ORDINAL + 1)
        self.assertEqual(tuple(field_names[SUB_VOICE_BANK_FIRST_ORDINAL:THROW_VOICE_BANK_FIRST_ORDINAL]), SUB_VOICE_BANK_FIELDS)
        self.assertEqual(tuple(field_names[THROW_VOICE_BANK_FIRST_ORDINAL:VOICE_BANK_SOUND_VOLUME_ORDINAL]), THROW_VOICE_BANK_FIELDS)
        self.assertEqual((field_names[VOICE_BANK_SOUND_VOLUME_ORDINAL], field_names[VOICE_BANK_SOUND_RADIUS_ORDINAL]),
                         (VOICE_BANK_SOUND_VOLUME_FIELD, VOICE_BANK_SOUND_RADIUS_FIELD))


if __name__ == '__main__':
    unittest.main()
