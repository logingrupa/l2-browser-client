from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from actors.weapon_effect_classes import WeaponEffectClassError, weapon_effect_classes

THROWN_ITEM_MESHES = {2507: 'LineageWeapons.lizardspear_m00_wp', 5127: 'LineageWeapons.dailaon_knife_m00_wp',
                      6917: 'LineageWeapons.poison_sting_m00_et'}


def weapon_row(item_id, effect, mesh):
    return {'object_id': item_id, 'effect': effect, 'wp_mesh': {'mesh_0_': [{'mesh0': mesh}]}, 'texture': [{'texture0': ''}]}


def weapongrp_table(rows):
    return {'source': 'system/weapongrp.dat', 'sourceSha256': 'c' * 64, 'data': {'item': rows}}


def thrown_weapon_rows():
    return [weapon_row(2507, 'LineageEffect.NSpear', THROWN_ITEM_MESHES[2507]), weapon_row(4028, 'LineageEffect.e_u034_p', ''),
            weapon_row(5127, 'LineageEffect.NSpear', THROWN_ITEM_MESHES[5127]), weapon_row(6917, 'LineageEffect.NSpear', THROWN_ITEM_MESHES[6917])]


class WeaponEffectClassListTests(unittest.TestCase):
    def test_the_four_thrown_rows_keep_only_the_class_whose_row_names_no_mesh(self):
        self.assertEqual(weapon_effect_classes(weapongrp_table(thrown_weapon_rows())), {'LineageEffect.e_u034_p': [4028]})

    def test_rows_with_an_empty_effect_cell_are_skipped(self):
        rows = [weapon_row(1, '', ''), weapon_row(2, '', 'LineageWeapons.small_sword_m00_wp'), *thrown_weapon_rows()]
        self.assertEqual(weapon_effect_classes(weapongrp_table(rows)), {'LineageEffect.e_u034_p': [4028]})

    def test_the_item_ids_of_a_class_are_sorted(self):
        rows = [weapon_row(9002, 'Fixture.MeshlessThrow', ''), weapon_row(9001, 'Fixture.MeshlessThrow', '')]
        self.assertEqual(weapon_effect_classes(weapongrp_table(rows)), {'Fixture.MeshlessThrow': [9001, 9002]})

    def test_two_spellings_of_one_class_group_into_one_class_under_the_spelling_of_its_first_row(self):
        rows = [weapon_row(9002, 'FIXTURE.MeshlessThrow', ''), weapon_row(9001, 'Fixture.MeshlessThrow', ''),
                weapon_row(9003, 'fixture.meshlessthrow', '')]
        self.assertEqual(weapon_effect_classes(weapongrp_table(rows)), {'FIXTURE.MeshlessThrow': [9001, 9002, 9003]})

    def test_an_unqualified_effect_reference_is_refused(self):
        for effect in ('e_u034_p', 'LineageEffect.', 'LineageEffect e_u034_p'):
            with self.subTest(effect=effect), self.assertRaisesRegex(WeaponEffectClassError, 'names the unqualified effect class'):
                weapon_effect_classes(weapongrp_table([weapon_row(4028, effect, '')]))

    def test_a_class_named_on_a_mesh_row_and_on_a_mesh_less_row_is_refused(self):
        rows = [weapon_row(9001, 'Fixture.MixedThrow', ''), weapon_row(9002, 'Fixture.MixedThrow', 'Fixture.mesh_m00_wp')]
        with self.assertRaisesRegex(WeaponEffectClassError, r"\['Fixture.MixedThrow'\] on rows with a mesh and on rows without one"):
            weapon_effect_classes(weapongrp_table(rows))

    def test_a_mesh_row_and_a_mesh_less_row_naming_one_class_in_two_spellings_are_refused_under_the_first_spelling(self):
        rows = [weapon_row(9001, 'Fixture.MixedThrow', ''), weapon_row(9002, 'fixture.MIXEDTHROW', 'Fixture.mesh_m00_wp')]
        with self.assertRaisesRegex(WeaponEffectClassError, r"\['Fixture.MixedThrow'\] on rows with a mesh and on rows without one"):
            weapon_effect_classes(weapongrp_table(rows))


if __name__ == '__main__':
    unittest.main()
