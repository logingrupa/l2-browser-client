import json
from pathlib import Path
import struct
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from material_name_load_fixture import class_chain_script_packages, fixture_package, material_export, read_survey_names
from native_assets import Converter, sha
from native_assets_lib.gltf import Document
from native_assets_lib.material_class_ancestry import MaterialClassResolver
from native_assets_lib.material_loader import MaterialLoader
from native_assets_lib.material_name_load import (NULL_MATERIAL_FALLBACK_BINDING, NULL_MATERIAL_FALLBACK_SOURCE, NULL_MATERIAL_FALLBACK_TEXTURE,
                                                  MaterialNameAbsentError, client_skins_of_name_load, material_export_of_client_name)
from native_catalog.table_layouts.chargrp_table_layout import CHARGRP_TABLE_LAYOUT
from native_catalog.table_layouts.npcgrp_table_layout import NPCGRP_TABLE_LAYOUT
from native_catalog.table_layouts.weapongrp_table_layout import WEAPONGRP_TABLE_LAYOUT
from reference_client_lock_fixture import lock_client_as_reference_root

ONE_PIXEL_PNG = b'\x89PNG\r\n\x1a\n' + b'fixture one-pixel payload'
BOUND_TABLE_SOURCE_BYTES = b'arbitrary bound table bytes'
SCRIPT_PACKAGES = class_chain_script_packages(read_survey_names()['classes']['material'])
MAGEGUILD_GROUP = 'improved_model_npc_01.a_mageguild_master_MHuman_re'
MAGEGUILD_PACKAGE = fixture_package('improved_model_npc_01', [
    material_export(f'{MAGEGUILD_GROUP}.a_mageguild_master_MHuman_re_m00_t00_h', 'FinalBlend', 225),
    material_export(f'{MAGEGUILD_GROUP}.a_mageguild_master_MHuman_re_m00_t00_b01', 'FinalBlend', 226),
    material_export(f'{MAGEGUILD_GROUP}.a_mageguild_master_MHuman_re_m00_t00_b00', 'FinalBlend', 227),
    material_export(f'{MAGEGUILD_GROUP}.a_mageguild_master_MHuman_re_m00_t00_f', 'Texture', 229)])
NPC_30017_TEXTURES = ('improved_model_npc_01.a_sanctuary_master_MHuman_rea_mageguild_master_MHuman_re.a_mageguild_master_MHuman_re_m00_t00_b01',
                      f'{MAGEGUILD_GROUP}.a_mageguild_master_MHuman_re_m00_t00_b00', f'{MAGEGUILD_GROUP}.a_mageguild_master_MHuman_re_m00_t00_f',
                      'improved_model_npc_01.a_mageguild_master_MHuman_re_m00_t00_h')
FARHITE_PACKAGE = fixture_package('LineageMonstersTex3', [
    material_export('LineageMonstersTex3.ancien_farhite.ancien_farhite_t00', 'FinalBlend', 487),
    material_export('LineageMonstersTex3.ancien_farhite.ancien_farhite_t02_wp', 'Texture', 491)])
NPC_25527_TEXTURES = ('LineageMonstersTex3..ancien_farhite_t00', 'LineageMonstersTex3..ancien_farhite_t02', 'LineageMonstersTex3..ancien_farhite_t02_wp')
ICE_SCULPTURE_PACKAGE = fixture_package('LineageNpcsTexEV', [
    material_export('LineageNpcsTexEV.ice_sculpture.ice_sculpture_c_t00', 'Texture', 76),
    material_export('LineageNpcsTexEV.ice_sculpture.ice_sculpture_b_t00', 'Texture', 78),
    material_export('LineageNpcsTexEV.ice_sculpture.ice_sculpture_b_t01', 'Texture', 79)])
ICE_SCULPTURE_C_TEXTURES = ('LineageNpcsTexEV.ice_sculpture_c_t00', 'LineageNpcsTexEV.ice_sculpture_c_t01', 'LineageNpcsTexEV.ice_sculpture_c_t04')
ICE_SCULPTURE_B_TEXTURES = ('LineageNpcsTexEV.ice_sculpture_b_t00', 'LineageNpcsTexEV.ice_sculpture_b_t01', 'LineageNpcsTexEV.ice_sculpture_b_t03')
MFIGHTER_PACKAGE = fixture_package('MFighter', [
    material_export('MFighter.Hair.MFighter_m000_t00_m00_bh', 'Texture', 309), material_export('MFighter.Hair.MFighter_m000_t00_m00_ah', 'FinalBlend', 310),
    material_export('MFighter.Face.MFighter_m000_t00_f', 'Texture', 331), material_export('MFighter.Glove.MFighter_m001_t02_g', 'Texture', 332),
    material_export('MFighter.Boots.MFighter_m001_t02_b', 'Texture', 577), material_export('MFighter.LowBody.MFighter_m001_t02_l', 'Shader', 604),
    material_export('MFighter.UpBody.MFighter_m001_t02_u', 'Texture', 625)])
MFIGHTER_CHARGRP_EXPORT_INDICES = {'MFighter.MFighter_m000_t00_f': 331, 'MFighter.MFighter_m001_t02_b': 577, 'MFighter.MFighter_m001_t02_l': 604,
                                   'MFighter.MFighter_m001_t02_u': 625, 'MFighter.MFighter_m001_t02_g': 332,
                                   'MFighter.MFighter_m000_t00_m00_bh': 309, 'MFighter.MFighter_m000_t00_m00_ah': 310}
HAIR_EXACT_PATH = 'MFighter.Hair.MFighter_m000_t00_m00_bh'
GLOW_MODIFIER_PACKAGE = fixture_package('LineageWeaponsTex', [
    material_export('LineageWeaponsTex.doom_hammer.doom_hammer_t01_wp', 'GlowModifier', 1116)])
FILLER_EXPORTS = [material_export(f'LinkTex.filler.filler_{index}', 'Texture', index) for index in range(1, 52)]
TALLUM_SHADER = material_export('LinkTex.tallum_blade.tallum_blade_t00_wp', 'Shader', 822)
TALLUM_DIFFUSE = material_export('LinkTex.tallum_blade.tallum_blade_t00_sp', 'Texture', 52)
SAME_PATH_TEXTURE = material_export('ShaderPkg.LowBody.Skin_l', 'Texture', 3)
SAME_PATH_FINAL_BLEND = material_export('ShaderPkg.LowBody.Skin_l', 'FinalBlend', 4)
SELF_LINKED_SHADER = material_export('ShaderPkg.Group.Loop', 'Shader', 5)
IMPORTED_DIFFUSE_PATH = 'OtherTex.Group.Diffuse'
IMPORTING_SHADER = material_export('ShaderPkg.Group.Skin', 'Shader', 1)
NO_LINK_SHADER = material_export('ShaderPkg.Group.Bare', 'Shader', 2)
TALLUM_CLIENT_NAME = 'LinkTex.tallum_blade_t00_wp'
ABSENT_LINK_CLIENT_NAME = 'LinkTex.tallum_blade_t09_wp'
EXACT_MATERIAL_CLIENT_NAME = 'ExactMaterialTex.Skin'
EXACT_MATERIAL_PACKAGE = fixture_package('ExactMaterialTex', [material_export('ExactMaterialTex.Group.Skin', 'Texture', 3),
                                                              material_export('ExactMaterialTex.Other.Skin', 'Material', 9)])


class PropertyReaderAtEnd:
    end = position = 0

    def take(self, size):
        return b''


def diffuse_record(index, object_path):
    return {'name': 'Diffuse', 'value': {'index': index, 'object': object_path}, 'payloadHex': ''}


def package_with_properties(package, records_by_object):
    package.properties = lambda item: (records_by_object.get(item['object'], []), PropertyReaderAtEnd())
    return package


LINK_PACKAGE = package_with_properties(fixture_package('LinkTex', [*FILLER_EXPORTS, TALLUM_DIFFUSE, TALLUM_SHADER]),
                                       {TALLUM_SHADER['object']: [diffuse_record(52, TALLUM_DIFFUSE['object'])]})
SHADER_PACKAGE = package_with_properties(
    fixture_package('ShaderPkg', [IMPORTING_SHADER, NO_LINK_SHADER, SAME_PATH_TEXTURE, SAME_PATH_FINAL_BLEND, SELF_LINKED_SHADER],
                    [{'object': 'OtherTex', 'className': 'Package'}, {'object': IMPORTED_DIFFUSE_PATH, 'className': 'Texture'}]),
    {IMPORTING_SHADER['object']: [diffuse_record(-2, IMPORTED_DIFFUSE_PATH)], NO_LINK_SHADER['object']: [diffuse_record(0, None)],
     SAME_PATH_FINAL_BLEND['object']: [{**diffuse_record(3, SAME_PATH_TEXTURE['object']), 'name': 'Material'}],
     SELF_LINKED_SHADER['object']: [diffuse_record(5, SELF_LINKED_SHADER['object'])]})
OTHER_TEXTURE_PACKAGE = fixture_package('OtherTex', [material_export(IMPORTED_DIFFUSE_PATH, 'Shader', 1), material_export(IMPORTED_DIFFUSE_PATH, 'Texture', 2)])
ENGINE_DEFAULT_TEXTURE_EXPORT_INDEX = 2756
ENGINE_PACKAGE = SimpleNamespace(
    package_name='Engine', imports=[], object_name=SCRIPT_PACKAGES['Engine'].object_name,
    exports=[*({**record, 'object': f'Engine.{record["name"]}', 'className': 'Class', 'exportIndex': index + 1}
               for index, record in enumerate(SCRIPT_PACKAGES['Engine'].exports)),
             material_export(NULL_MATERIAL_FALLBACK_TEXTURE, 'Texture', ENGINE_DEFAULT_TEXTURE_EXPORT_INDEX)])
FIXTURE_PACKAGES = {'improved_model_npc_01': MAGEGUILD_PACKAGE, 'LineageMonstersTex3': FARHITE_PACKAGE, 'LineageNpcsTexEV': ICE_SCULPTURE_PACKAGE,
                    'MFighter': MFIGHTER_PACKAGE, 'LineageWeaponsTex': GLOW_MODIFIER_PACKAGE, 'LinkTex': LINK_PACKAGE, 'ShaderPkg': SHADER_PACKAGE,
                    'OtherTex': OTHER_TEXTURE_PACKAGE, 'ExactMaterialTex': EXACT_MATERIAL_PACKAGE, **SCRIPT_PACKAGES, 'Engine': ENGINE_PACKAGE}
FIXTURE_RESOLVER = MaterialClassResolver(lambda class_object, package_name: SCRIPT_PACKAGES[package_name])


def fixture_package_of_name(name):
    return Path(f'{name}.fixture'), FIXTURE_PACKAGES[name]


def fixture_name_load(name):
    return material_export_of_client_name(FIXTURE_PACKAGES[name.split('.', 1)[0]], name, FIXTURE_RESOLVER.is_material_class)


def section_document(root, count):
    payload = struct.pack('<6f', 0, 0, 0, 1, 1, 1)
    (root / 'mesh.bin').write_bytes(payload)
    (root / 'mesh.gltf').write_text(json.dumps({'asset': {'version': '2.0'}, 'buffers': [{'uri': 'mesh.bin', 'byteLength': len(payload)}],
        'bufferViews': [{'buffer': 0, 'byteLength': len(payload)}],
        'accessors': [{'bufferView': 0, 'componentType': 5126, 'count': 2, 'type': 'VEC3', 'min': [0, 0, 0], 'max': [1, 1, 1]}],
        'materials': [{} for _ in range(count)], 'nodes': [{'name': 'mesh'}], 'scenes': [{'nodes': [0]}]}))
    return root / 'mesh.gltf'


def section_dump(count):
    return ''.join(f'Sections[{index}] = {{ Material = None }}\n' for index in range(count))


def synthetic_bound_table(layout, textures):
    schema = {'file': layout.layout_file, 'sha256': layout.layout_sha256}
    if layout.client_layout_evidence is not None:
        schema['clientLayoutEvidence'] = dict(layout.client_layout_evidence)
    return {'schema': schema,
            'formatDefinitionPins': {layout.layout_file: layout.layout_sha256},
            'sourceSha256': sha(BOUND_TABLE_SOURCE_BYTES), 'decodedSha256': sha(b'synthetic decoded ' + layout.name.encode()),
            'data': {layout.name: [{'mesh_name': 'Fixture.mesh', 'texture_name': [{'param_texture_name': texture} for texture in textures]}]}}


def bound_table_request(layout, textures):
    return {'package': 'Fixture', 'object': 'mesh', 'materials': [f'{slot}={texture}' for slot, texture in enumerate(textures) if texture],
            'sourceBinding': {'table': layout.name, 'sourceSha256': sha(BOUND_TABLE_SOURCE_BYTES), 'meshPath': [layout.name, 0, 'mesh_name'],
                              'slotBindings': [{'slot': slot, 'texturePath': [layout.name, 0, 'texture_name', slot, 'param_texture_name']}
                                               for slot in range(len(textures))]}}


class ConverterFixtureTestCase(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        client = self.root / 'source'
        (client / 'system').mkdir(parents=True)
        for layout in (NPCGRP_TABLE_LAYOUT, WEAPONGRP_TABLE_LAYOUT, CHARGRP_TABLE_LAYOUT):
            (client / 'system' / f'{layout.name}.dat').write_bytes(BOUND_TABLE_SOURCE_BYTES)
        lock_client_as_reference_root(self, client)
        tool = self.root / 'tool.exe'
        tool.write_bytes(b'not executed by the material binding tests')
        self.start_patch(patch('native_assets.UMODEL_SHA256', sha(tool.read_bytes())))
        self.converter = Converter(client, self.root / 'artifacts' / 'output', tool, project_root=self.root)
        self.work = self.root / 'work'
        self.work.mkdir()
        self.start_patch(patch.object(Converter, 'package', side_effect=fixture_package_of_name))
        self.chosen_exports = []
        self.start_patch(patch.object(Converter, 'texture_of_export', side_effect=self.recorded_texture_of_export))

    def start_patch(self, patcher):
        patcher.start()
        self.addCleanup(patcher.stop)

    def recorded_texture_of_export(self, work, path, package, item):
        self.chosen_exports.append(item)
        return ONE_PIXEL_PNG, {}, item['object']

    def materials_of_overrides(self, overrides, follow_client_name_load, section_count=1):
        document = Document(section_document(self.work, section_count))
        return self.converter.materials(self.work, fixture_package('Fixture', []), document, section_dump(section_count), overrides,
                                        'native-table-selection', overrides_follow_client_name_load=follow_client_name_load)


class MaterialOverrideGateTests(ConverterFixtureTestCase):
    def chosen_export_index(self, name, follow_client_name_load):
        with patch.object(MaterialLoader, 'material_texture_of_export',
                          side_effect=lambda work, path, package, item: self.recorded_texture_of_export(work, path, package, item) + (item['exportIndex'], [])):
            self.materials_of_overrides({0: name}, follow_client_name_load)
        return self.chosen_exports[-1]['exportIndex']

    def test_chargrp_body_face_and_hair_names_load_the_mfighter_exports_the_client_bound(self):
        for name, export_index in MFIGHTER_CHARGRP_EXPORT_INDICES.items():
            with self.subTest(name=name):
                self.assertEqual(self.chosen_export_index(name, True), export_index)

    def test_the_unbound_hair_override_keeps_its_exact_hair_group_path(self):
        self.assertEqual(self.chosen_export_index(HAIR_EXACT_PATH, False), 309)

    def test_the_npcgrp_name_with_an_absent_group_loads_by_name_and_the_exact_selection_refuses_it(self):
        self.assertEqual(self.chosen_export_index(NPC_30017_TEXTURES[0], True), 226)
        with self.assertRaisesRegex(ValueError, 'Object missing or ambiguous'):
            self.chosen_export_index(NPC_30017_TEXTURES[0], False)

    def test_a_glow_modifier_winner_stays_the_unsupported_adapter_magenta_slot(self):
        slots, limitations = self.materials_of_overrides({0: 'LineageWeaponsTex.doom_hammer_t01_wp'}, True)
        adapter = {'class': 'GlowModifier', 'object': 'LineageWeaponsTex.doom_hammer.doom_hammer_t01_wp', 'exportIndex': 1116}
        self.assertEqual(slots[0]['unsupportedMaterialAdapter'], adapter)
        self.assertIn('material-adapter-unsupported:GlowModifier:LineageWeaponsTex.doom_hammer.doom_hammer_t01_wp', limitations)


class MaterialLinkTests(ConverterFixtureTestCase):
    def test_a_positive_diffuse_index_links_that_export_of_the_same_package(self):
        _, _, qualified, texture_export_index, graph = self.converter.material_loader.material_texture_of_export(
            self.work, Path('LinkTex.fixture'), LINK_PACKAGE, TALLUM_SHADER)
        self.assertEqual((qualified, texture_export_index, self.chosen_exports[-1]['exportIndex']), (TALLUM_DIFFUSE['object'], 52, 52))
        self.assertEqual([(node['object'], node['exportIndex'], node['class']) for node in graph], [(TALLUM_SHADER['object'], 822, 'Shader')])

    def test_a_negative_diffuse_index_links_the_import_by_its_full_path_and_class(self):
        _, _, qualified, _, _ = self.converter.material_loader.material_texture_of_export(self.work, Path('ShaderPkg.fixture'), SHADER_PACKAGE, IMPORTING_SHADER)
        self.assertEqual((qualified, self.chosen_exports[-1]['exportIndex'], self.chosen_exports[-1]['className']),
                         (IMPORTED_DIFFUSE_PATH, 2, 'Texture'))

    def test_a_final_blend_links_the_texture_that_shares_its_full_path_and_a_self_link_stays_a_cycle(self):
        _, _, qualified, _, graph = self.converter.material_loader.material_texture_of_export(self.work, Path('ShaderPkg.fixture'), SHADER_PACKAGE, SAME_PATH_FINAL_BLEND)
        self.assertEqual((qualified, self.chosen_exports[-1]['exportIndex'], [node['class'] for node in graph]),
                         (SAME_PATH_TEXTURE['object'], 3, ['FinalBlend']))
        with self.assertRaisesRegex(ValueError, 'Cyclic or excessive native material graph'):
            self.converter.material_loader.material_texture_of_export(self.work, Path('ShaderPkg.fixture'), SHADER_PACKAGE, SELF_LINKED_SHADER)

    def test_a_zero_diffuse_index_is_refused_as_no_reference(self):
        with self.assertRaisesRegex(ValueError, 'no explicit diffuse/material reference: ShaderPkg.Group.Bare'):
            self.converter.material_loader.material_texture_of_export(self.work, Path('ShaderPkg.fixture'), SHADER_PACKAGE, NO_LINK_SHADER)


class ClientSkinsTests(unittest.TestCase):
    def test_npc_30017_loads_its_four_textures_in_table_order(self):
        self.assertEqual([fixture_name_load(name)['exportIndex'] for name in NPC_30017_TEXTURES], [226, 227, 229, 225])
        skins = client_skins_of_name_load(dict(enumerate(NPC_30017_TEXTURES)), fixture_name_load)
        self.assertEqual((skins.table_indices, skins.limitations), ((0, 1, 2, 3), ()))

    def test_npc_25527_compacts_past_its_absent_texture(self):
        overrides = dict(enumerate(NPC_25527_TEXTURES))
        skins = client_skins_of_name_load(overrides, fixture_name_load)
        self.assertEqual(skins.table_indices, (0, 2))
        self.assertEqual(skins.limitations, ('material-name-absent:LineageMonstersTex3..ancien_farhite_t02',))
        self.assertEqual(skins.overrides_by_skins_slot(overrides), {0: NPC_25527_TEXTURES[0], 1: NPC_25527_TEXTURES[2]})
        self.assertEqual([fixture_name_load(name)['exportIndex'] for name in skins.overrides_by_skins_slot(overrides).values()], [487, 491])
        self.assertEqual([entry['skinsSlot'] for entry in skins.slot_bindings_with_skins_slots([{'slot': slot} for slot in range(3)])],
                         [0, None, 1])
        slots, limitations = skins.material_slots_with_table_indices([{'slot': slot} for slot in range(3)])
        self.assertEqual([slot['tableIndex'] for slot in slots], [0, 2, None])
        self.assertEqual(limitations, ['material-name-absent:LineageMonstersTex3..ancien_farhite_t02'])

    def test_the_ice_sculptures_keep_only_the_textures_that_exist(self):
        sculpture_c = client_skins_of_name_load(dict(enumerate(ICE_SCULPTURE_C_TEXTURES)), fixture_name_load)
        self.assertEqual(sculpture_c, ((0,), ('material-name-absent:LineageNpcsTexEV.ice_sculpture_c_t01',
                                              'material-name-absent:LineageNpcsTexEV.ice_sculpture_c_t04')))
        sculpture_b = client_skins_of_name_load(dict(enumerate(ICE_SCULPTURE_B_TEXTURES)), fixture_name_load)
        self.assertEqual(sculpture_b, ((0, 1), ('material-name-absent:LineageNpcsTexEV.ice_sculpture_b_t03',)))
        self.assertEqual([fixture_name_load(ICE_SCULPTURE_B_TEXTURES[index])['exportIndex'] for index in sculpture_b.table_indices], [78, 79])


class ModelPartClientSkinsTests(ConverterFixtureTestCase):
    def model_part_of_bound_textures(self, layout, textures):
        self.converter.bound_tables_by_name = {layout.name: synthetic_bound_table(layout, textures)}
        gltf = section_document(self.work, len(textures))
        mesh_package = fixture_package('Fixture', [])
        mesh_package.source_hash = sha(b'fixture mesh package')
        run = lambda work, path, item, operation='export': section_dump(len(textures)) if operation == 'dump' else ''
        with patch.object(Converter, 'run', side_effect=run), patch.object(Converter, 'exported', return_value=gltf):
            _, metadata, limitations, _, _, _ = self.converter.model_part(
                self.work, bound_table_request(layout, textures), mesh_package,
                {'object': 'Fixture.mesh', 'name': 'mesh', 'className': 'Mesh'}, Path('Fixture.fixture'))
        return metadata, limitations

    def test_an_npcgrp_part_records_its_skins_slots_table_indices_and_skins_limitations(self):
        with patch.object(MaterialLoader, 'material_texture_of_export',
                          side_effect=lambda work, path, package, item: self.recorded_texture_of_export(work, path, package, item) + (item['exportIndex'], [])):
            metadata, limitations = self.model_part_of_bound_textures(NPCGRP_TABLE_LAYOUT, NPC_25527_TEXTURES)
        self.assertEqual([slot['tableIndex'] for slot in metadata['materialSlots']], [0, 2, None])
        self.assertEqual([slot.get('texture') for slot in metadata['materialSlots']],
                         ['LineageMonstersTex3.ancien_farhite.ancien_farhite_t00', 'LineageMonstersTex3.ancien_farhite.ancien_farhite_t02_wp',
                          NULL_MATERIAL_FALLBACK_TEXTURE])
        self.assertEqual([entry['skinsSlot'] for entry in metadata['sourceBinding']['slotBindings']], [0, None, 1])
        self.assertIn('material-name-absent:LineageMonstersTex3..ancien_farhite_t02', limitations)

    def test_an_npcgrp_section_without_a_skins_entry_and_with_a_none_mesh_material_draws_engine_default_texture(self):
        with patch.object(MaterialLoader, 'material_texture_of_export',
                          side_effect=lambda work, path, package, item: self.recorded_texture_of_export(work, path, package, item) + (item['exportIndex'], [])):
            metadata, limitations = self.model_part_of_bound_textures(NPCGRP_TABLE_LAYOUT, ('',))
        [slot] = metadata['materialSlots']
        self.assertEqual((slot['binding'], slot['texture'], slot['textureExportIndex'], slot['tableIndex'], slot['nullMaterialSource']),
                         (NULL_MATERIAL_FALLBACK_BINDING, NULL_MATERIAL_FALLBACK_TEXTURE, ENGINE_DEFAULT_TEXTURE_EXPORT_INDEX, None, NULL_MATERIAL_FALLBACK_SOURCE))
        self.assertFalse(any('Magenta' in limitation for limitation in limitations))

    def test_only_a_section_whose_dumped_mesh_material_is_none_takes_the_null_material_fallback(self):
        document = Document(section_document(self.work, 2))
        with patch.object(MaterialLoader, 'material_texture_of_export',
                          side_effect=lambda work, path, package, item: self.recorded_texture_of_export(work, path, package, item) + (item['exportIndex'], [])):
            slots, limitations = self.converter.materials(self.work, fixture_package('Fixture', []), document, section_dump(1), {}, 'native-table-selection',
                                                          null_material_fallback_texture=NULL_MATERIAL_FALLBACK_TEXTURE)
        self.assertEqual([(slot['sourceMaterial'], slot['binding'], slot.get('texture')) for slot in slots],
                         [('None', NULL_MATERIAL_FALLBACK_BINDING, NULL_MATERIAL_FALLBACK_TEXTURE), ('unavailable', 'unbound-source-slot', None)])
        self.assertEqual([limitation for limitation in limitations if 'Magenta diagnostic preview' in limitation],
                         ['Material slot 1: unavailable. Magenta diagnostic preview; native skin assignment has not been resolved.'])

    def test_a_none_section_of_a_request_without_client_skins_stays_the_magenta_unbound_slot(self):
        [slot], limitations = self.materials_of_overrides({}, False)
        self.assertEqual((slot['binding'], slot.get('texture')), ('unbound-source-slot', None))
        self.assertTrue(any('Magenta diagnostic preview' in limitation for limitation in limitations))

    def test_weapongrp_and_chargrp_parts_load_a_present_name_by_the_client_name_load_without_skins_compaction(self):
        for layout in (WEAPONGRP_TABLE_LAYOUT, CHARGRP_TABLE_LAYOUT):
            with self.subTest(table=layout.name):
                metadata, limitations = self.model_part_of_bound_textures(layout, (TALLUM_CLIENT_NAME,))
                slot = metadata['materialSlots'][0]
                self.assertEqual((slot['texture'], slot['textureExportIndex'], [(node['object'], node['exportIndex'], node['class'])
                                                                                for node in slot['nativeMaterialGraph']]),
                                 (TALLUM_DIFFUSE['object'], 52, [(TALLUM_SHADER['object'], 822, 'Shader')]))
                self.assertNotIn('tableIndex', slot)
                self.assertNotIn('skinsSlot', metadata['sourceBinding']['slotBindings'][0])
                self.assertFalse([limitation for limitation in limitations if limitation.startswith('material-name-absent:')])

    def test_weapongrp_and_chargrp_parts_refuse_an_absent_name_instead_of_compacting_past_it(self):
        for layout in (WEAPONGRP_TABLE_LAYOUT, CHARGRP_TABLE_LAYOUT):
            with self.subTest(table=layout.name):
                with self.assertRaises(MaterialNameAbsentError) as raised:
                    self.model_part_of_bound_textures(layout, (TALLUM_CLIENT_NAME, ABSENT_LINK_CLIENT_NAME))
                self.assertEqual(str(raised.exception), f'Material name absent in package: {ABSENT_LINK_CLIENT_NAME}')

    def test_weapongrp_and_chargrp_parts_refuse_a_name_that_loads_an_export_of_exact_class_material(self):
        for layout in (WEAPONGRP_TABLE_LAYOUT, CHARGRP_TABLE_LAYOUT):
            with self.subTest(table=layout.name), self.assertRaisesRegex(
                    ValueError, f'Material export of exact class Material is unported: {EXACT_MATERIAL_CLIENT_NAME}'):
                self.model_part_of_bound_textures(layout, (EXACT_MATERIAL_CLIENT_NAME,))


class UmodelClassArgumentTests(unittest.TestCase):
    def test_run_passes_the_chosen_export_class_to_umodel(self):
        converter = Converter.__new__(Converter)
        converter.umodel, converter.client, converter.logs = Path('umodel.exe'), Path('client'), []
        with tempfile.TemporaryDirectory() as directory, \
                patch.object(Converter, 'require_lock_equal_umodel_reads'), \
                patch('native_assets.subprocess.run', return_value=SimpleNamespace(returncode=0, stdout=b'')) as umodel:
            converter.run(Path(directory), Path('MShaman.utx'), {'name': 'MShaman_m002_t1003_l', 'className': 'Texture'})
        self.assertEqual(umodel.call_args.args[0][-3:], ['MShaman.utx', 'MShaman_m002_t1003_l', 'Texture'])


if __name__ == '__main__':
    unittest.main()
