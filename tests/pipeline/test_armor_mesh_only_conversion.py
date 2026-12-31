import hashlib
import json
from pathlib import Path
import struct
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest import mock
import zipfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from actors import item_conversion
from actors.armor_mesh_only_conversion import (ARMOR_MESH_ONLY_SOURCE, ARMOR_RAW_BONE_INDEX_SOURCE, NATIVE_WEIGHT_SOURCE_FILE_NAME,
                                               ArmorMeshOnlyConversionError, armor_unit_matrix,
                                               require_armor_skin_palette_in_native_bone_order)
from actors.item_conversion import ITEM_ALGORITHM_VERSION, ItemConversionRun, conversion_units, grouped_item_entries
from actors.item_unit_inventory import mesh_texture_compound_selection, weapon_selection
from actors.npc_requests import serialized_animation_reference
from native_assets_lib.native_vertex_sources import float32, native_vertices
from native_assets_lib.weights import _bone_mapping
from native_catalog.skeletal import decode_skeletal_source
from native_catalog.ue2 import Package
from test_item_requests import convertible_census_units, item_sources, synthetic_armor_row, synthetic_weapon_row

REFERENCE_CLIENT = Path('E:/Lineage2-client')
FIGHTER_PACKAGE_PATH = REFERENCE_CLIENT / 'animations' / 'Fighter.ukx'
FIGHTER_PACKAGE_SHA256 = '8a22d41ceaa78d52a10b856b923462eb8eb08d61b203d0d7904e464857ae988c'
EQ3_DELIVERY = Path('C:/laragon/l2b-orchestration/rea-in/20261228-armor-eq3')
EQ3_Q1_SHA256 = '894886cce1f48a8ffa1fdfb3fd8b08f82b2043370d802b9fcb2b3c37d9049817'
EQ3_LIVE_CAPTURE_SHA256 = '86dce59ea6fbaa985940587167b1516e25a6b160a4452c7d464f42d5efce5d15'
Q1_MAXIMUM_ERROR_BY_INDEX = 0.000005
Q1_STREAM_WEIGHT_SCALE = 3.725347e-9
Q1_STREAM_END_WORD = 0xFFFFFFFF
Q1_STREAM_REUSE_TAG = 0xF
Q1_STREAM_STORE_BIT = 0x80000000
FCOORDS_FLOAT_COUNT = 12
Q1_RAW_INDEX_ITEMS = ('34', '351', '2446')
FEMALE_FIGHTER_CHEST_OF_ITEM_22 = ('Fighter.FFighter_m001_u', 'FFighter.FFighter_m001_t04_u')
FEMALE_FIGHTER_PRIMARY_ORDINAL = 2
SERVED_ARMOR_FIXTURE_PATH = ROOT / 'tests' / 'fixtures' / 'armor-raw-bone-index-mfighter.json'
SERVED_ARMOR_FIXTURE_SHA256 = '3107d4e6f0692b58ec3304475b9e9ff03b491ef0b70f11b5ce62f1a3bd81e1c3'
SERVED_RAW_INDEX_ITEMS = ('34', '351', '2446', '1124')


def float_of_word(word):
    return struct.unpack('<f', struct.pack('<I', word))[0]


def file_sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def decode_q1_skin_stream(stream, points):
    point_positions = [tuple(float_of_word(word) for word in points[index * 4:index * 4 + 3]) for index in range(len(points) // 4)]
    vertices, cursor, next_point, stored_vertices = [], 0, 0, []
    while stream[cursor] != Q1_STREAM_END_WORD:
        word = stream[cursor]
        if word >> 28 == Q1_STREAM_REUSE_TAG:
            influences, point_index = stored_vertices[(word & 0x0FFFFFFF) // 6]
            cursor += 1
        else:
            influence_count = ((word >> 28) & 7) + 1
            influence_words = stream[cursor:cursor + influence_count]
            cursor += influence_count
            influences = [((influence & 0xFFF) // 6, 1.0 if influence_count == 1 else (influence & 0x0FFFFFFF) * Q1_STREAM_WEIGHT_SCALE)
                          for influence in influence_words]
            point_index, next_point = next_point, next_point + 1
            if word & Q1_STREAM_STORE_BIT:
                stored_vertices.append((influences, point_index))
        vertices.append({'influences': influences, 'position': point_positions[point_index],
                         'uv': (float_of_word(stream[cursor]), float_of_word(stream[cursor + 1]))})
        cursor += 2
    return vertices


def skin_point_by_raw_bone_index(skinning_matrices, influences, point):
    skinned = [0.0, 0.0, 0.0]
    for bone, weight in influences:
        coords = skinning_matrices[bone * FCOORDS_FLOAT_COUNT:(bone + 1) * FCOORDS_FLOAT_COUNT]
        for axis in range(3):
            skinned[axis] += weight * (coords[axis] + sum(point[component] * coords[3 + axis * 3 + component] for component in range(3)))
    return skinned


def positive_bones(influences):
    return {bone for bone, weight in influences if weight > 0}


def exported_skin_in_bone_order(bones, palette_order):
    node_of_bone = {bone: node for node, bone in enumerate(palette_order)}
    nodes = [{'name': bones[bone]['name'], 'children': [node_of_bone[child] for child in range(1, len(bones)) if bones[child]['parent'] == bone]}
             for bone in palette_order]
    return {'nodes': nodes, 'skins': [{'joints': list(range(len(palette_order)))}]}


def write_weight_source_archive(archive_path, source_object, bones, exported_skin):
    palette, _, bone_mapping = _bone_mapping(exported_skin, {'bones': bones})
    with zipfile.ZipFile(archive_path, 'w') as archive:
        archive.writestr(NATIVE_WEIGHT_SOURCE_FILE_NAME, json.dumps({'parts': [
            {'sourceObject': source_object, 'bones': bones, 'exportedJointPalette': palette, 'boneMapping': bone_mapping}]}))
    return archive_path


def synthetic_bones(count):
    return [{'name': f'Bone{index}', 'parent': 0} for index in range(count)]


def armor_unit_of(row, column):
    sources = item_sources([], [row], itemname_ids=[row['object_id']])
    census = convertible_census_units(('armor-mesh', mesh_texture_compound_selection(row, column)))
    units = conversion_units(grouped_item_entries(sources), census)
    return sources, next(unit for unit in units if unit['entries'][0]['raceColumn'] == column)


def conversion_reason_of(sources, unit, converter):
    run = SimpleNamespace(converter=converter, sources=sources, client_access=SimpleNamespace(root=Path('client')))
    return ItemConversionRun.converted_model_reason(run, unit)


class ArmorMeshOnlyConversionTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.root = Path(temporary_directory.name)

    def converter_returning(self, archive_path):
        converter = mock.Mock(output=self.root / 'converter-output')
        converter.convert.return_value = {'file': str(archive_path)}
        return converter

    def native_order_archive(self, bone_count=3):
        bones = synthetic_bones(bone_count)
        return write_weight_source_archive(self.root / 'native-order.l2asset', 'Fighter.Synthetic_u', bones,
                                           exported_skin_in_bone_order(bones, list(range(bone_count))))

    def test_the_item_algorithm_version_moves_because_armor_archives_lose_their_clips(self):
        self.assertEqual(ITEM_ALGORITHM_VERSION, 2)

    def test_a_primary_armor_unit_converts_mesh_only_without_reading_its_animation_and_cites_q5_and_q1(self):
        row = synthetic_armor_row(22, {'f_HumnFigh': ((FEMALE_FIGHTER_CHEST_OF_ITEM_22[0],), (FEMALE_FIGHTER_CHEST_OF_ITEM_22[1],))})
        sources, unit = armor_unit_of(row, 'f_HumnFigh')
        converter = self.converter_returning(self.native_order_archive())
        self.assertEqual(conversion_reason_of(sources, unit, converter), (None, converter.convert.return_value))
        converter.package.assert_not_called()
        converter.select.assert_not_called()
        request = converter.convert.call_args.args[0]
        self.assertNotIn('animation', request)
        self.assertEqual(request, {**unit['request'], 'limitations': [*unit['request']['limitations'], ARMOR_MESH_ONLY_SOURCE,
                                                                       ARMOR_RAW_BONE_INDEX_SOURCE]})

    def test_an_npc_matrix_armor_unit_in_column_30_converts_mesh_only(self):
        row = synthetic_armor_row(23, {'AAC': (('Fighter.MFighter_m001_u',), ('MFighter.MFighter_m001_t04_u',))})
        sources, unit = armor_unit_of(row, 'AAC')
        self.assertEqual(unit['entries'][0]['raceColumnOrdinal'], 30)
        converter = self.converter_returning(self.native_order_archive())
        self.assertEqual(conversion_reason_of(sources, unit, converter)[0], None)
        self.assertNotIn('animation', converter.convert.call_args.args[0])

    def test_an_add_armor_unit_with_a_null_animation_keeps_the_animation_reference_missing_gap(self):
        row = synthetic_armor_row(6408, {'f_HumnFigh_add': (('', 'Fighter.FFighter_m013_l_ad00'), ('', 'FFighter.FFighter_m013_t2000_l_ad00'))}, 16)
        sources, unit = armor_unit_of(row, 'f_HumnFigh_add')
        converter = self.converter_returning(self.native_order_archive())
        converter.package.return_value = (None, SimpleNamespace(package_name='Fighter'))
        with mock.patch.object(item_conversion, 'serialized_animation_reference', return_value=None):
            self.assertEqual(conversion_reason_of(sources, unit, converter), ('animation-reference-missing', None))
        converter.convert.assert_not_called()

    def test_an_add_armor_unit_with_its_own_animation_converts_with_that_animation(self):
        row = synthetic_armor_row(6408, {'f_HumnFigh_add': (('', 'Fighter.FFighter_m013_l_ad00'), ('', 'FFighter.FFighter_m013_t2000_l_ad00'))}, 16)
        sources, unit = armor_unit_of(row, 'f_HumnFigh_add')
        converter = self.converter_returning(self.root / 'not-an-archive.l2asset')
        converter.package.return_value = (None, SimpleNamespace(package_name='Fighter'))
        with mock.patch.object(item_conversion, 'serialized_animation_reference', return_value='Fighter.Skirt_FFighter'):
            self.assertEqual(conversion_reason_of(sources, unit, converter), (None, converter.convert.return_value))
        self.assertEqual(converter.convert.call_args.args[0], {**unit['request'], 'animation': 'Fighter.Skirt_FFighter'})

    def test_a_mesh_only_armor_archive_whose_skin_palette_is_out_of_native_order_is_refused(self):
        bones = synthetic_bones(3)
        archive = write_weight_source_archive(self.root / 'reordered.l2asset', 'Fighter.Synthetic_u', bones,
                                              exported_skin_in_bone_order(bones, [0, 2, 1]))
        row = synthetic_armor_row(22, {'m_HumnFigh': (('Fighter.Synthetic_u',), ('MFighter.Synthetic_t_u',))})
        sources, unit = armor_unit_of(row, 'm_HumnFigh')
        reason, result = conversion_reason_of(sources, unit, self.converter_returning(archive))
        self.assertIsNone(result)
        self.assertRegex(reason, r'^converter-refused:Fighter\.Synthetic_u exports its skin joints out of native bone order')

    def test_a_mesh_only_armor_archive_without_a_native_weight_source_is_refused(self):
        archive = self.root / 'static.l2asset'
        with zipfile.ZipFile(archive, 'w') as writer:
            writer.writestr('asset.json', '{}')
        with self.assertRaisesRegex(ArmorMeshOnlyConversionError, 'worn armor binds as a skinned mesh'):
            require_armor_skin_palette_in_native_bone_order(archive)

    def test_a_weapon_unit_request_reaches_the_converter_unchanged_and_without_an_archive_check(self):
        row = synthetic_weapon_row(1)
        sources = item_sources([row], [], itemname_ids=[1])
        unit = conversion_units(grouped_item_entries(sources), convertible_census_units(('weapon-mesh', weapon_selection(row))))[0]
        not_an_archive = self.root / 'weapon.l2asset'
        not_an_archive.write_bytes(b'synthetic weapon archive')
        converter = self.converter_returning(not_an_archive)
        self.assertEqual(conversion_reason_of(sources, unit, converter), (None, converter.convert.return_value))
        self.assertEqual(converter.convert.call_args.args[0], unit['request'])

    def test_an_armor_unit_spanning_two_matrices_is_refused(self):
        unit = {'unitKey': 'armor-mesh:synthetic', 'entries': [{'raceColumnOrdinal': 0}, {'raceColumnOrdinal': 1}]}
        with self.assertRaisesRegex(ArmorMeshOnlyConversionError, 'spans the'):
            armor_unit_matrix(unit)


def eq3_delivery_is_pinned():
    return all((EQ3_DELIVERY / name).is_file() and file_sha256(EQ3_DELIVERY / name) == sha256
               for name, sha256 in (('q1.json', EQ3_Q1_SHA256), ('eq3-live.jsonl', EQ3_LIVE_CAPTURE_SHA256)))


def fighter_package_is_pinned():
    return FIGHTER_PACKAGE_PATH.is_file() and file_sha256(FIGHTER_PACKAGE_PATH) == FIGHTER_PACKAGE_SHA256


@unittest.skipUnless(fighter_package_is_pinned(), 'E:/Lineage2-client/animations/Fighter.ukx is absent or differs from the EQ-3 q1 input')
class ReferenceClientArmorMeshOnlyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.package = Package(FIGHTER_PACKAGE_PATH.read_bytes(), FIGHTER_PACKAGE_PATH.name)

    def mesh_export(self, qualified_mesh):
        name = qualified_mesh.split('.', 1)[1]
        return next(item for item in self.package.exports if item['name'] == name and item['className'] == 'SkeletalMesh')

    def test_item_22_female_fighter_chest_has_a_null_animation_and_converts_mesh_only_in_native_bone_order(self):
        mesh, texture = FEMALE_FIGHTER_CHEST_OF_ITEM_22
        export = self.mesh_export(mesh)
        self.assertIsNone(serialized_animation_reference(self.package, export))
        bones = decode_skeletal_source(self.package, export)['bones']
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        archive = write_weight_source_archive(Path(temporary_directory.name) / 'item-22.l2asset', export['object'], bones,
                                              exported_skin_in_bone_order(bones, list(range(len(bones)))))
        sources, unit = armor_unit_of(synthetic_armor_row(22, {'f_HumnFigh': ((mesh,), (texture,))}), 'f_HumnFigh')
        self.assertEqual(unit['entries'][0]['recordId'], f'interlude:item:22:body-part:10:armor:{FEMALE_FIGHTER_PRIMARY_ORDINAL}')
        converter = mock.Mock(output=Path(temporary_directory.name))
        converter.convert.return_value = {'file': str(archive)}
        self.assertEqual(conversion_reason_of(sources, unit, converter), (None, converter.convert.return_value))
        self.assertNotIn('animation', converter.convert.call_args.args[0])


@unittest.skipUnless(fighter_package_is_pinned() and eq3_delivery_is_pinned(),
                     'the pinned Fighter.ukx or the EQ-3 delivery (q1 894886cc, eq3-live 86dce59e) is not on this machine')
class Eq3RawBoneIndexReplayTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.package = Package(FIGHTER_PACKAGE_PATH.read_bytes(), FIGHTER_PACKAGE_PATH.name)
        q1_outputs = json.loads((EQ3_DELIVERY / 'q1.json').read_text(encoding='utf-8'))['claims'][0]['fixture']['outputs']
        cls.q1_parts, cls.q1_fixtures = q1_outputs['allParts'], q1_outputs['fixtures']
        capture_rows = [json.loads(line) for line in (EQ3_DELIVERY / 'eq3-live.jsonl').read_text(encoding='utf-8').splitlines()]
        cls.captured_skins = [row for row in capture_rows if row['kind'] == 'skin']
        cls.converter_vertices_by_mesh = {}

    def mesh_export(self, qualified_mesh):
        name = qualified_mesh.split('.', 1)[1]
        return next(item for item in self.package.exports if item['name'] == name and item['className'] == 'SkeletalMesh')

    def converter_vertices(self, qualified_mesh):
        if qualified_mesh not in self.converter_vertices_by_mesh:
            vertices, representation, _, _ = native_vertices(decode_skeletal_source(self.package, self.mesh_export(qualified_mesh)))
            self.assertEqual(representation, 'LineageWedges-with-SoftSections-bone-map')
            self.converter_vertices_by_mesh[qualified_mesh] = vertices
        return self.converter_vertices_by_mesh[qualified_mesh]

    def captured_skin_of(self, label, slot):
        matches = [row for row in self.captured_skins if row['label'] == label and row['slot'] == slot]
        self.assertEqual(len(matches), 1, (label, slot))
        return matches[0]

    def test_the_converter_vertices_follow_the_native_skin_stream_order_with_its_raw_bone_indices_for_items_34_351_and_2446(self):
        for item_id in Q1_RAW_INDEX_ITEMS:
            fixture = self.q1_fixtures[item_id]
            with self.subTest(item=item_id, mesh=fixture['mesh']):
                captured = self.captured_skin_of(fixture['label'], fixture['slot'])
                native = decode_q1_skin_stream(captured['stream'], captured['points'])
                converted = self.converter_vertices(fixture['mesh'])
                self.assertEqual((len(native), len(converted)), (fixture['vertices'], fixture['vertices']))
                for native_vertex, converted_vertex in zip(native, converted):
                    self.assertEqual((tuple(converted_vertex['position']), tuple(converted_vertex['uv'])), (native_vertex['position'], native_vertex['uv']))
                    self.assertEqual(positive_bones(converted_vertex['influences']), positive_bones(native_vertex['influences']))
                used = sorted({bone for vertex in converted for bone in positive_bones(vertex['influences'])})
                self.assertEqual(used, fixture['usedBoneIndices'])

    def test_q1_fifteen_worn_parts_replay_by_raw_bone_index_with_the_exact_native_weights_within_the_q1_bound(self):
        self.assertEqual(len(self.q1_parts), 15)
        largest_error = 0.0
        for part in self.q1_parts:
            with self.subTest(label=part['label'], slot=part['slot'], mesh=part['mesh']):
                captured = self.captured_skin_of(part['label'], part['slot'])
                self.assertEqual(captured['mesh'], part['mesh'])
                converted = self.converter_vertices(part['mesh'])
                self.assertEqual(len(converted), part['vertices'])
                stride = len(captured['out']) // len(converted)
                for index, vertex in enumerate(converted):
                    skinned = skin_point_by_raw_bone_index(captured['matrices'], vertex['influences'], vertex['position'])
                    native = captured['out'][index * stride:index * stride + 3]
                    largest_error = max(largest_error, sum((skinned[axis] - native[axis]) ** 2 for axis in range(3)) ** .5)
        self.assertLessEqual(largest_error, Q1_MAXIMUM_ERROR_BY_INDEX)

    def test_the_converter_bone_mapping_of_items_34_351_and_2446_in_native_order_is_admitted_and_a_reordered_one_is_refused(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        for item_id in Q1_RAW_INDEX_ITEMS:
            mesh = self.q1_fixtures[item_id]['mesh']
            with self.subTest(item=item_id, mesh=mesh):
                bones = decode_skeletal_source(self.package, self.mesh_export(mesh))['bones']
                native_order = list(range(len(bones)))
                require_armor_skin_palette_in_native_bone_order(write_weight_source_archive(
                    Path(temporary_directory.name) / f'{item_id}-native.l2asset', mesh, bones, exported_skin_in_bone_order(bones, native_order)))
                reordered = native_order[:1] + native_order[:0:-1]
                with self.assertRaisesRegex(ArmorMeshOnlyConversionError, 'out of native bone order'):
                    require_armor_skin_palette_in_native_bone_order(write_weight_source_archive(
                        Path(temporary_directory.name) / f'{item_id}-reordered.l2asset', mesh, bones, exported_skin_in_bone_order(bones, reordered)))


def served_armor_fixture_is_pinned():
    return SERVED_ARMOR_FIXTURE_PATH.is_file() and file_sha256(SERVED_ARMOR_FIXTURE_PATH) == SERVED_ARMOR_FIXTURE_SHA256


def rows_of_four(values):
    return [tuple(values[index:index + 4]) for index in range(0, len(values), 4)]


def padded_influence_rows(vertices):
    joints = [tuple([bone for bone, _ in vertex['influences']] + [0] * (4 - len(vertex['influences']))) for vertex in vertices]
    weights = [tuple([float32(weight) for _, weight in vertex['influences']] + [0.0] * (4 - len(vertex['influences']))) for vertex in vertices]
    return joints, weights


@unittest.skipUnless(fighter_package_is_pinned() and served_armor_fixture_is_pinned(),
                     'the pinned Fighter.ukx or tests/fixtures/armor-raw-bone-index-mfighter.json (3107d4e6) is not as pinned')
class ServedArmorArchiveRawBoneIndexTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.package = Package(FIGHTER_PACKAGE_PATH.read_bytes(), FIGHTER_PACKAGE_PATH.name)
        cls.served_items = json.loads(SERVED_ARMOR_FIXTURE_PATH.read_text(encoding='utf-8'))['items']

    def mesh_export(self, qualified_mesh):
        name = qualified_mesh.split('.', 1)[1]
        return next(item for item in self.package.exports if item['name'] == name and item['className'] == 'SkeletalMesh')

    def test_the_served_armor_glbs_hold_the_raw_bone_index_and_exact_native_weights_of_the_converter_decode(self):
        self.assertEqual([item['itemId'] for item in self.served_items], [int(item_id) for item_id in SERVED_RAW_INDEX_ITEMS])
        for served in self.served_items:
            with self.subTest(item=served['itemId'], mesh=served['sourceObject']):
                source = decode_skeletal_source(self.package, self.mesh_export(served['sourceObject']))
                self.assertEqual(served['jointNames'], [bone['name'] for bone in source['bones']])
                vertices, representation, _, _ = native_vertices(source)
                self.assertEqual(representation, 'LineageWedges-with-SoftSections-bone-map')
                native_joints, native_weights = padded_influence_rows(vertices)
                self.assertEqual(rows_of_four(served['nativeJoints']), native_joints)
                self.assertEqual(rows_of_four([float32(weight) for weight in served['nativeWeights']]), native_weights)


if __name__ == '__main__':
    unittest.main()
