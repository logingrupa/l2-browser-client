from pathlib import Path
import unittest

from material_name_load_fixture import (fixture_package, material_export, read_survey_names, survey_material_class_resolver,
                                        survey_packages_by_file)
from native_assets import exact_export_of_reference
from native_assets_lib.material_class_ancestry import UnresolvedClassError
from native_assets_lib.material_name_load import (MATERIAL_NAME_LOAD_TABLE_NAMES, MaterialNameAbsentError, client_skins_of_name_load,
                                                  material_export_of_client_name, request_overrides_compact_to_client_skins,
                                                  request_overrides_follow_client_name_load)
from native_store.dry_run_client_name_load import LockEqualClientPackages
from reference_client_guard import REFERENCE_CLIENT_LOCK_PATH, require_reference_client

CONVERSION_CLIENT_ROOT = Path('E:/Lineage2-client')
SURVEY = read_survey_names()
SURVEY_PACKAGES = survey_packages_by_file(SURVEY)
SURVEY_RESOLVER = survey_material_class_resolver(SURVEY)
EQ4_SAME_GROUP_DUPLICATE_WINNERS = {
    'MShaman.MShaman_m002_t1003_l': ('systextures/MShaman.utx', 64, 'Texture'),
    'FShaman.FShaman_m006_t1005_l': ('systextures/FShaman.utx', 478, 'Shader'),
    'LineageWeaponsTex.tallum_blade_t00_wp': ('systextures/LineageWeaponsTex.utx', 822, 'Shader'),
    'LineageWeaponsTex.dragon_flame_head_t00_wp': ('systextures/LineageWeaponsTex.utx', 71, 'Texture'),
}
EQ4_ABSENT_NAMES = ('MShaman.MShaman_m007_t83_b', 'MMagic.MMagic_m006_t1006_l', 'icon.accessary_mask_of_chaotic_i00',
                    'LineageWeaponsTex.Mon_monk_warrior_shield_t01_sh', 'icon.time_weapon_two_handed_sword_i00', 'icon.time_weapon_dual_sword_i00')
GLOW_MODIFIER_ONLY_NAME = 'LineageWeaponsTex.doom_hammer_t01_wp'
GLOW_MODIFIER_ONLY_EXPORT = ('LineageWeaponsTex.doom_hammer.doom_hammer_t01_wp', 1116, 'GlowModifier')
ICON_PACKAGE = fixture_package('Icon', [material_export('Icon.lowbody_i.armor_hard_leather_shirt_i00', 'Texture', 1081),
                                        material_export('Icon.upbody_i.armor_hard_leather_shirt_i00', 'Texture', 1352)])
EFFECTS_PACKAGE = fixture_package('LineageEffectsTextures', [material_export('LineageEffectsTextures.Etc.fx_m_t2001', 'Texture', 325),
                                                             material_export('LineageEffectsTextures.Fire.fx_m_t2001', 'Texture', 615)])
SURVEY_TEXTURE_PACKAGE_FILES = ('systextures/LineageWeaponsTex.utx', 'systextures/MShaman.utx', 'systextures/FShaman.utx')


def native_class_export(object_path, class_object, our_export_index):
    return {**material_export(object_path, class_object.rsplit('.', 1)[-1], our_export_index), 'classObject': class_object}


SAME_NAMED_NATIVE_PACKAGE = fixture_package('Fixture', [
    native_class_export('Fixture.Skin', 'Core.Package', 1), native_class_export('Fixture.Skin.Skin', 'Engine.StaticMesh', 2),
    native_class_export('Fixture.Other.Skin', 'Engine.SkeletalMesh', 3), material_export('Fixture.Skin.Skin', 'Texture', 4),
    native_class_export('Fixture.Hollow', 'Core.Package', 5), native_class_export('Fixture.Hollow.Hollow', 'Engine.StaticMesh', 6),
    native_class_export('Fixture.Brushed', 'Engine.Brush', 7)])


def name_load_of_survey(name, package_file):
    return material_export_of_client_name(SURVEY_PACKAGES[package_file], name, SURVEY_RESOLVER.is_material_class)


def survey_entries():
    return [entry for entries in SURVEY['names'].values() for entry in entries]


class MaterialNameLoadTests(unittest.TestCase):
    def test_the_four_same_group_duplicates_load_the_lowest_export_index_over_every_material_class(self):
        for name, (package_file, export_index, class_name) in EQ4_SAME_GROUP_DUPLICATE_WINNERS.items():
            with self.subTest(name=name):
                item = name_load_of_survey(name, package_file)
                self.assertEqual((item['exportIndex'], item['className']), (export_index, class_name))

    def test_the_exact_selection_refuses_the_four_same_group_duplicates(self):
        for name, (package_file, _, _) in EQ4_SAME_GROUP_DUPLICATE_WINNERS.items():
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, 'Object missing or ambiguous'):
                exact_export_of_reference(SURVEY_PACKAGES[package_file], name)

    def test_the_load_ignores_a_group_in_the_name_and_the_exact_selection_keeps_it(self):
        self.assertEqual(material_export_of_client_name(ICON_PACKAGE, 'Icon.upbody_i.armor_hard_leather_shirt_i00',
                                                        SURVEY_RESOLVER.is_material_class)['exportIndex'], 1081)
        self.assertEqual(material_export_of_client_name(EFFECTS_PACKAGE, 'LineageEffectsTextures.Fire.fx_m_t2001',
                                                        SURVEY_RESOLVER.is_material_class)['object'], 'LineageEffectsTextures.Etc.fx_m_t2001')
        self.assertEqual(exact_export_of_reference(EFFECTS_PACKAGE, 'LineageEffectsTextures.Fire.fx_m_t2001', 'Texture')['object'],
                         'LineageEffectsTextures.Fire.fx_m_t2001')

    def test_names_compare_without_case(self):
        self.assertEqual(name_load_of_survey('mshaman.MSHAMAN_M002_T1003_L', 'systextures/MShaman.utx')['exportIndex'], 64)

    def test_a_name_that_exists_only_as_a_glow_modifier_loads_that_glow_modifier(self):
        item = name_load_of_survey(GLOW_MODIFIER_ONLY_NAME, 'systextures/LineageWeaponsTex.utx')
        self.assertEqual((item['object'], item['exportIndex'], item['className']), GLOW_MODIFIER_ONLY_EXPORT)

    def test_the_six_absent_names_are_refused_as_absent(self):
        entries_by_name = {entry['spellings'][0]: entry for entry in survey_entries()}
        for name in EQ4_ABSENT_NAMES:
            with self.subTest(name=name), self.assertRaises(MaterialNameAbsentError) as raised:
                name_load_of_survey(name, entries_by_name[name]['package'])
            self.assertEqual(str(raised.exception), f'Material name absent in package: {name}')

    def test_an_export_of_exact_class_material_is_refused_before_a_lower_subclass_export(self):
        package = fixture_package('Fixture', [material_export('Fixture.Group.Skin', 'Texture', 3), material_export('Fixture.Other.Skin', 'Material', 9)])
        with self.assertRaisesRegex(ValueError, 'Material export of exact class Material is unported: Fixture.Skin'):
            material_export_of_client_name(package, 'Fixture.Skin', SURVEY_RESOLVER.is_material_class)

    def test_a_same_named_group_and_mesh_are_skipped_and_an_unreviewed_unresolvable_class_still_refuses(self):
        self.assertEqual(material_export_of_client_name(SAME_NAMED_NATIVE_PACKAGE, 'Fixture.Skin', SURVEY_RESOLVER.is_material_class)['exportIndex'], 4)
        with self.assertRaises(MaterialNameAbsentError):
            material_export_of_client_name(SAME_NAMED_NATIVE_PACKAGE, 'Fixture.Hollow', SURVEY_RESOLVER.is_material_class)
        with self.assertRaises(UnresolvedClassError):
            material_export_of_client_name(SAME_NAMED_NATIVE_PACKAGE, 'Fixture.Brushed', SURVEY_RESOLVER.is_material_class)

    def test_the_skins_compaction_skips_a_same_named_group_and_mesh_and_refuses_an_unreviewed_unresolvable_class(self):
        load = lambda name: material_export_of_client_name(SAME_NAMED_NATIVE_PACKAGE, name, SURVEY_RESOLVER.is_material_class)
        skins = client_skins_of_name_load({0: 'Fixture.Skin', 1: 'Fixture.Hollow', 2: 'Fixture.Skin'}, load)
        self.assertEqual((skins.table_indices, skins.limitations), ((0, 2), ('material-name-absent:Fixture.Hollow',)))
        with self.assertRaises(UnresolvedClassError):
            client_skins_of_name_load({0: 'Fixture.Skin', 1: 'Fixture.Brushed'}, load)

    def test_every_surveyed_name_loads_the_export_the_survey_measured(self):
        for entry in survey_entries():
            for name in entry['spellings']:
                if entry['export'] is None:
                    with self.assertRaises(MaterialNameAbsentError):
                        name_load_of_survey(name, entry['package'])
                    continue
                self.assertEqual(name_load_of_survey(name, entry['package'])['exportIndex'], entry['export']['index'] + 1, name)


class MaterialNameLoadTableGateTests(unittest.TestCase):
    def test_the_four_actor_tables_take_the_name_load_and_an_unbound_override_keeps_the_exact_selection(self):
        self.assertEqual(MATERIAL_NAME_LOAD_TABLE_NAMES, {'armorgrp', 'weapongrp', 'npcgrp', 'chargrp'})
        for table in sorted(MATERIAL_NAME_LOAD_TABLE_NAMES):
            self.assertTrue(request_overrides_follow_client_name_load({'sourceBinding': {'table': table}}), table)
        self.assertFalse(request_overrides_follow_client_name_load({'materials': ['0=MFighter.Hair.MFighter_m000_t00_m00_bh']}))
        self.assertFalse(request_overrides_follow_client_name_load({'sourceBinding': {'table': 'staticmesh'}}))

    def test_only_an_npcgrp_bound_request_compacts_its_overrides_to_client_skins(self):
        self.assertTrue(request_overrides_compact_to_client_skins({'sourceBinding': {'table': 'npcgrp'}}))
        for table in ('armorgrp', 'weapongrp', 'chargrp', 'staticmesh'):
            self.assertFalse(request_overrides_compact_to_client_skins({'sourceBinding': {'table': table}}), table)
        self.assertFalse(request_overrides_compact_to_client_skins({'materials': ['0=MFighter.Hair.MFighter_m000_t00_m00_bh']}))


@unittest.skipUnless(CONVERSION_CLIENT_ROOT.is_dir() and REFERENCE_CLIENT_LOCK_PATH.is_file(),
                     'needs the conversion client E:/Lineage2-client and the committed recipes/reference-client-tree.lock.json')
class ConversionClientMaterialNameLoadTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.packages = LockEqualClientPackages(require_reference_client(CONVERSION_CLIENT_ROOT))

    def client_name_load(self, name):
        return material_export_of_client_name(self.packages.package(name.split('.', 1)[0]), name,
                                              self.packages.material_class_resolver.is_material_class)

    def test_the_package_files_give_the_four_winners_and_the_glow_modifier(self):
        for name, (_, export_index, class_name) in EQ4_SAME_GROUP_DUPLICATE_WINNERS.items():
            with self.subTest(name=name):
                item = self.client_name_load(name)
                self.assertEqual((item['exportIndex'], item['className']), (export_index, class_name))
        item = self.client_name_load(GLOW_MODIFIER_ONLY_NAME)
        self.assertEqual((item['object'], item['exportIndex'], item['className']), GLOW_MODIFIER_ONLY_EXPORT)

    def test_the_tallum_shader_links_its_diffuse_texture_by_a_positive_export_index(self):
        package = self.packages.package('LineageWeaponsTex')
        shader = self.client_name_load('LineageWeaponsTex.tallum_blade_t00_wp')
        records, _ = package.properties(shader)
        diffuse = next(record['value'] for record in records if record['name'] == 'Diffuse')
        self.assertEqual(diffuse['index'], 52)
        linked = package.exports[diffuse['index'] - 1]
        self.assertEqual((linked['object'], linked['className']), ('LineageWeaponsTex.tallum_blade.tallum_blade_t00_sp', 'Texture'))

    def test_the_package_files_agree_with_the_survey_for_every_name_of_three_packages(self):
        for entry in survey_entries():
            if entry['package'] not in SURVEY_TEXTURE_PACKAGE_FILES:
                continue
            name = entry['spellings'][0]
            if entry['export'] is None:
                with self.assertRaises(MaterialNameAbsentError):
                    self.client_name_load(name)
                continue
            self.assertEqual(self.client_name_load(name)['exportIndex'], entry['export']['index'] + 1, name)


if __name__ == '__main__':
    unittest.main()
