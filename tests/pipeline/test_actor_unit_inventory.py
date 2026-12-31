from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from native_catalog.table_layouts.all_table_layouts import ALL_TABLE_LAYOUTS
from actors.actor_unit_inventory import character_units_and_rows, conversion_unit_key, model_record_capacity
from actors.item_unit_inventory import armorgrp_mtx_column_names, item_units_and_rows
from actors.skill_unit_inventory import skill_units_and_rows
from actor_census_fixture import (NO_DISPATCH_CANDIDATES, SYNTHETIC_ARMOR_COLUMNS, SYNTHETIC_ARROW_MESH_AND_TEXTURE_BY_ITEM_ID, SYNTHETIC_FIRST_TEXTURE,
                                  SYNTHETIC_MESH, SYNTHETIC_SECOND_TEXTURE, SyntheticActorClient, synthetic_armorgrp, synthetic_arrow_etcitemgrp,
                                  synthetic_character, synthetic_chargrp, synthetic_dispatch_candidates, synthetic_etcitemgrp, synthetic_skillgrp,
                                  synthetic_skillsoundgrp, synthetic_weapongrp)
from native_catalog.tables import CRYPTO_SOURCE, SCHEMA_ROOT, decode_table
from native_store.gap_rows import validate_gap_row
from reference_client_guard import REFERENCE_CLIENT_LOCK_PATH

CONVERSION_CLIENT_ROOT = Path('E:/Lineage2-client')
SYNTHETIC_SKILL_ROOT = 'SyntheticSkill.synthetic_root'
SYNTHETIC_SOUND = 'SyntheticSound.cast_1'
SYNTHETIC_CLASS = 'SyntheticSkill.class_b'


def units_by_key(units):
    return {unit['key']: unit for unit in units}


def reasons_by_key(rows):
    return {row['key']: row['reason'] for row in rows}


class InventoryTestCase(unittest.TestCase):
    def setUp(self):
        self.package_census = SyntheticActorClient(self).package_census()

    def assert_valid_gap_rows(self, rows):
        for row in rows:
            with self.subTest(key=row['key']):
                validate_gap_row(row)


class CharacterUnitInventoryTests(InventoryTestCase):
    def test_every_chargrp_row_is_one_census_row_and_one_unit_without_hair_or_helmet_units(self):
        chargrp = synthetic_chargrp([
            synthetic_character([SYNTHETIC_MESH, ''], [SYNTHETIC_FIRST_TEXTURE, '']),
            synthetic_character([SYNTHETIC_MESH, ''], [SYNTHETIC_SECOND_TEXTURE, '']),
            synthetic_character(['', ''], ['', '']),
        ])
        units, rows = character_units_and_rows(chargrp, self.package_census)
        self.assertEqual(reasons_by_key(rows), {'character:0': 'conversion-pending', 'character:1': 'conversion-pending',
                                                'character:2': 'no-mesh-in-row'})
        units = units_by_key(units)
        self.assertEqual(sorted(units), ['character:0', 'character:1', 'character:2'])
        self.assertEqual({unit['unitKind'] for unit in units.values()}, {'chargrp-row'})
        self.assertEqual(model_record_capacity({'units': list(units.values())}), 2)
        self.assertEqual(units['character:0']['selection'], {
            'meshGroups': {'body_mesh': [SYNTHETIC_MESH, '']}, 'textureGroups': {'body_texture': [SYNTHETIC_FIRST_TEXTURE, '']}})
        self.assertEqual((units['character:2']['status'], units['character:2']['reason']), ('gap', 'no-mesh-in-row'))
        self.assert_valid_gap_rows(rows)

    def test_hair_groups_never_gate_the_body(self):
        chargrp = synthetic_chargrp([synthetic_character([SYNTHETIC_MESH], [SYNTHETIC_FIRST_TEXTURE], hair_mesh='SyntheticElders.hair_m00',
                                                         hair_texture='SyntheticEldersTex.hair_t00')])
        units, rows = character_units_and_rows(chargrp, self.package_census)
        self.assertEqual(reasons_by_key(rows), {'character:0': 'conversion-pending'})
        self.assertNotIn('hair_mesh', units_by_key(units)['character:0']['selection']['meshGroups'])

    def test_unreviewed_body_texture_package_is_the_row_gap(self):
        chargrp = synthetic_chargrp([synthetic_character([SYNTHETIC_MESH], ['SyntheticEldersTex.body_t00'])])
        _, rows = character_units_and_rows(chargrp, self.package_census)
        self.assertEqual(reasons_by_key(rows), {'character:0': 'texture-licensee-unsupported:123/31'})


class ItemUnitInventoryTests(InventoryTestCase):
    def item_units_and_rows_of(self, weapongrp, armorgrp, armor_columns=SYNTHETIC_ARMOR_COLUMNS, etcitemgrp=None):
        units, rows = item_units_and_rows(weapongrp, armorgrp, armor_columns, etcitemgrp or synthetic_arrow_etcitemgrp(), self.package_census)
        return [unit for unit in units if unit['unitKind'] != 'etcitem-mesh'], rows, [unit for unit in units if unit['unitKind'] == 'etcitem-mesh']

    def test_weapon_rows_sharing_a_mesh_selection_share_one_unit(self):
        weapongrp = synthetic_weapongrp({
            1: ([SYNTHETIC_MESH], [SYNTHETIC_FIRST_TEXTURE]),
            2: ([SYNTHETIC_MESH], [SYNTHETIC_FIRST_TEXTURE]),
            3: ([''], ['']),
            4: (['SyntheticElders.blade_m00'], [SYNTHETIC_FIRST_TEXTURE]),
        })
        units, rows, _ = self.item_units_and_rows_of(weapongrp, synthetic_armorgrp({}))
        self.assertEqual(reasons_by_key(rows), {'item:1': 'conversion-pending', 'item:2': 'conversion-pending', 'item:3': 'no-mesh-in-row',
                                                'item:4': 'skeletal-licensee-unsupported:123/23'})
        self.assertEqual(len(units), 2)
        self.assertEqual(units[0]['key'], conversion_unit_key('weapon-mesh', {'meshes': [SYNTHETIC_MESH], 'textures': [SYNTHETIC_FIRST_TEXTURE]}))
        self.assertEqual(units[0]['sourceIdentity']['path'], 'animations/SyntheticMonsters.ukx')
        self.assert_valid_gap_rows(rows)

    def test_armor_units_are_one_per_column_with_a_mesh(self):
        armorgrp = synthetic_armorgrp({
            21: {'f_SyntheticRace': ([SYNTHETIC_MESH], [SYNTHETIC_FIRST_TEXTURE])},
            22: {},
            23: {'m_SyntheticRace': ([SYNTHETIC_MESH], [SYNTHETIC_FIRST_TEXTURE]),
                 'Synthetic_NPC': (['SyntheticTwin.armor_m00'], [''])},
        })
        units, rows, _ = self.item_units_and_rows_of(synthetic_weapongrp({}), armorgrp)
        self.assertEqual(reasons_by_key(rows), {'item:21': 'conversion-pending', 'item:22': 'no-mesh-in-row',
                                                'item:23': 'package-name-ambiguous:SyntheticTwin'})
        self.assertEqual(sorted(unit['selection']['column'] for unit in units), ['Synthetic_NPC', 'f_SyntheticRace', 'm_SyntheticRace'])
        self.assertEqual({unit['unitKind'] for unit in units}, {'armor-mesh'})
        self.assert_valid_gap_rows(rows)

    def test_a_mesh_texture_compound_column_missing_from_a_decoded_row_is_refused(self):
        with self.assertRaisesRegex(ValueError, 'item group row 21 has no decoded column Absent_Column'):
            self.item_units_and_rows_of(synthetic_weapongrp({}), synthetic_armorgrp({21: {}}), ['Absent_Column'])

    def test_the_pinned_arrow_rows_are_six_etcitem_mesh_units_split_by_texture_with_no_census_row(self):
        unpinned_mesh_rows = {2508: ([SYNTHETIC_MESH], [SYNTHETIC_FIRST_TEXTURE]), 4001: (['Fighter.MFighter_m000_u'], [SYNTHETIC_SECOND_TEXTURE])}
        _, rows, arrow_units = self.item_units_and_rows_of(synthetic_weapongrp({}), synthetic_armorgrp({}),
                                                           etcitemgrp=synthetic_arrow_etcitemgrp(unpinned_mesh_rows))
        self.assertEqual(rows, [])
        self.assertEqual([unit['selection'] for unit in arrow_units],
                         [{'column': 'mesh_tex_pair', 'meshes': [mesh], 'textures': [texture]}
                          for mesh, texture in SYNTHETIC_ARROW_MESH_AND_TEXTURE_BY_ITEM_ID.values()])
        self.assertEqual(arrow_units[0]['selection']['meshes'], arrow_units[1]['selection']['meshes'])
        self.assertEqual(len({unit['key'] for unit in arrow_units}), 6)
        self.assertEqual({(unit['part'], unit['status'], unit['sourceIdentity']['path']) for unit in arrow_units},
                         {('items', 'convertible', 'animations/SyntheticMonsters.ukx')})

    def test_a_pinned_arrow_id_missing_from_etcitemgrp_or_without_a_mesh_is_refused(self):
        arrow_rows_without_1345 = {item_id: ([mesh], [texture]) for item_id, (mesh, texture) in SYNTHETIC_ARROW_MESH_AND_TEXTURE_BY_ITEM_ID.items()
                                   if item_id != 1345}
        for etcitemgrp, message in ((synthetic_etcitemgrp(arrow_rows_without_1345), 'holds 0 rows of arrow item 1345'),
                                    (synthetic_arrow_etcitemgrp({1345: ([''], [''])}), 'arrow item 1345 names no mesh_tex_pair mesh')):
            with self.subTest(message=message), self.assertRaisesRegex(ValueError, message):
                self.item_units_and_rows_of(synthetic_weapongrp({}), synthetic_armorgrp({}), etcitemgrp=etcitemgrp)


class SkillUnitInventoryTests(InventoryTestCase):
    def test_duplicate_pairs_stay_ambiguous_and_levels_stay_decoded(self):
        skillgrp = synthetic_skillgrp([(3, 1, SYNTHETIC_SKILL_ROOT), (3, 1, SYNTHETIC_SKILL_ROOT), (3, 2, ''), (5, 101, SYNTHETIC_SKILL_ROOT),
                                       (6, 1, 'AbsentEffects.root')])
        units, rows = skill_units_and_rows(skillgrp, synthetic_skillsoundgrp([]), self.package_census, NO_DISPATCH_CANDIDATES)
        self.assertEqual(reasons_by_key(rows), {'skill:3:1': 'skill-row-ambiguous:2', 'skill:3:2': 'native-skill-dispatch-required',
                                                'skill:5:101': 'conversion-pending', 'skill:6:1': 'mesh-package-not-in-client:AbsentEffects'})
        units = units_by_key(units)
        self.assertEqual(sorted(units), ['skill-root:AbsentEffects.root', 'skill-root:' + SYNTHETIC_SKILL_ROOT])
        self.assertEqual(units['skill-root:' + SYNTHETIC_SKILL_ROOT]['sourceIdentity']['path'], 'animations/SyntheticSkill.usk')
        self.assert_valid_gap_rows(rows)

    def test_rows_the_recipe_names_read_the_candidate_reason_and_every_recipe_class_is_one_unit(self):
        skillgrp = synthetic_skillgrp([(3, 1, ''), (3, 2, ''), (4, 1, ''), (4681, 1, ''), (5, 101, SYNTHETIC_SKILL_ROOT)])
        candidates = synthetic_dispatch_candidates([(3, 1, SYNTHETIC_CLASS), (3, 2, SYNTHETIC_CLASS), (3, 2, 'AbsentEffects.class_a')],
                                                   [SYNTHETIC_CLASS, 'AbsentEffects.class_a'], [(4681, 1, 'SyntheticSkill.notify_class')],
                                                   ['SyntheticSkill.notify_class'])
        units, rows = skill_units_and_rows(skillgrp, synthetic_skillsoundgrp([]), self.package_census, candidates)
        self.assertEqual(reasons_by_key(rows), {'skill:3:1': 'skill-dispatch-candidate-runtime-unresolved',
                                                'skill:3:2': 'skill-dispatch-candidate-runtime-unresolved',
                                                'skill:4:1': 'native-skill-dispatch-required',
                                                'skill:4681:1': 'skill-dispatch-candidate-runtime-unresolved', 'skill:5:101': 'conversion-pending'})
        class_units = {key: unit for key, unit in units_by_key(units).items() if key.startswith('skill-dispatch-class:')}
        self.assertEqual({key: (unit['part'], unit['unitKind'], unit['status'], unit['reason']) for key, unit in class_units.items()}, {
            'skill-dispatch-class:AbsentEffects.class_a': ('skills-effects', 'skill-dispatch-class', 'gap', 'mesh-package-not-in-client:AbsentEffects'),
            'skill-dispatch-class:' + SYNTHETIC_CLASS: ('skills-effects', 'skill-dispatch-class', 'convertible', None),
            'skill-dispatch-class:SyntheticSkill.notify_class': ('skills-effects', 'skill-dispatch-class', 'convertible', None)})
        self.assertEqual(class_units['skill-dispatch-class:' + SYNTHETIC_CLASS]['selection'], {'effectObject': SYNTHETIC_CLASS, 'packageSha256': 'e' * 64})
        self.assert_valid_gap_rows(rows)

    def test_every_sound_row_is_its_own_unit_without_fallback(self):
        skillsoundgrp = synthetic_skillsoundgrp([
            (4, 1, {'spelleffect_sound_1': SYNTHETIC_SOUND}),
            (4, 1, {'spelleffect_sound_1': SYNTHETIC_SOUND, 'mfighter_cast': 'AbsentSounds.cast'}),
            (4, 2, {'shoteffect_sound_2': 'unqualified_sound'}),
        ])
        units, rows = skill_units_and_rows(synthetic_skillgrp([]), skillsoundgrp, self.package_census, NO_DISPATCH_CANDIDATES)
        self.assertEqual(rows, [])
        self.assertEqual({unit['key']: (unit['status'], unit['reason']) for unit in units}, {
            'skill-sound-row:0': ('convertible', None),
            'skill-sound-row:1': ('gap', 'sound-identity-unresolved'),
            'skill-sound-row:2': ('gap', 'sound-identity-unresolved'),
        })
        self.assertEqual(units_by_key(units)['skill-sound-row:1']['selection'], {
            'skillId': 4, 'level': 1, 'references': [SYNTHETIC_SOUND, 'AbsentSounds.cast']})


@unittest.skipUnless(CONVERSION_CLIENT_ROOT.is_dir() and REFERENCE_CLIENT_LOCK_PATH.is_file() and SCHEMA_ROOT.is_dir() and CRYPTO_SOURCE.is_file(),
                     'needs the conversion client E:/Lineage2-client, the reference client lock and the native table tools')
class DecodedArmorColumnTests(unittest.TestCase):
    def test_schema_mesh_columns_are_the_decoded_mesh_texture_compounds(self):
        armorgrp = decode_table(CONVERSION_CLIENT_ROOT, ALL_TABLE_LAYOUTS['armorgrp'])
        first_armor = armorgrp['data']['item'][0]
        compound_columns = [name for name, value in first_armor.items() if isinstance(value, dict) and 'for_mtx_size_1_' in value.get('var_0_', {})]
        self.assertEqual(armorgrp_mtx_column_names(armorgrp), compound_columns)


if __name__ == '__main__':
    unittest.main()
