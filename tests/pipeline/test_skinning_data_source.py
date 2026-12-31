import json
from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from actors.pinned_answer_files import pinned_bytes
from native_assets_lib.native_vertex_sources import (ARRAY_REPRESENTATION, LINEAGE_WEDGES_REPRESENTATION, SKINNING_DATA_REPRESENTATION,
                                                     SKINNING_DATA_SELECTION_POLICY, native_vertices)
from native_assets_lib.weights import EXPORTER_SOURCE_SELECTION_LIMIT, SKINNING_DATA_SOURCE_SELECTION_LIMIT, source_selection_limit_of, weight_source_selection_of
from native_catalog.skeletal import decode_skeletal_source
from native_catalog.skinning_data import WEIGHT_SCALE, packed_normal_components, skinning_data_vertices
from native_catalog.ue2 import FormatError, Package
from reference_client_guard import REFERENCE_CLIENT_LOCK_PATH, require_reference_client

FIXTURES = ROOT / 'tests/fixtures/skeletal-layout-rw17'
MANIFEST_SHA256 = '6566b809d519b844a79e7dab523a22d1cb6b1a90cda70322e4c955b247d36f48'
REAL_CLIENT_ROOT = Path(json.loads(REFERENCE_CLIENT_LOCK_PATH.read_bytes())['conversionRoot'])
END_WORD = 0xffffffff


def word_of_float(value):
    return struct.unpack('<I', struct.pack('<f', value))[0]


def packed_normal_word(x, y, z):
    return (x + 511) | ((y + 511) << 10) | ((z + 511) << 20)


def pinned_fixture(file_name):
    manifest = json.loads(pinned_bytes(FIXTURES / 'manifest.json', MANIFEST_SHA256, 'RW-17 manifest'))
    return json.loads(pinned_bytes(FIXTURES / file_name, manifest['files'][file_name], 'RW-17 fixture'))


def array_entry(values):
    return {'record': {'name': 'synthetic'}, 'values': values}


def synthetic_source(licensee, lineage_rows, skinning_words, skin_points):
    lod = {'skinningData': array_entry([(word,) for word in skinning_words]), 'skinPoints': array_entry(skin_points),
           'numSoftWedges': 1, 'lineageWedges': array_entry(lineage_rows), 'rigidVertices': array_entry([]),
           'wedges': array_entry([(0, .25, .75)]), 'points': array_entry([(1.0, 2.0, 3.0)]),
           'influences': array_entry([(1.0, 0, 1)]), 'faces': array_entry([(0, 0, 0, 0)]),
           'softSections': [{'firstFace': 0, 'numFaces': 1, 'boneMap': [1] if licensee >= 28 else None}], 'rigidSections': [],
           'softIndices': array_entry([(0,), (0,), (0,)]), 'rigidIndices': array_entry([]), 'useNewWedges': 1 if lineage_rows else 0}
    return {'packageVersion': 123, 'licenseeVersion': licensee, 'bones': [{}, {}], 'lods': [lod]}


ONE_VERTEX_WORDS = [0x80000006, word_of_float(.25), word_of_float(.75), END_WORD]
ONE_SKIN_POINT = [(1.0, 2.0, 3.0, packed_normal_word(0, 0, 511))]


class SkinningDataDecodeTests(unittest.TestCase):
    def test_the_packed_normal_is_three_10_bit_integers_minus_511(self):
        self.assertEqual(packed_normal_components(packed_normal_word(-166, -178, 450)), (-166, -178, 450))
        self.assertEqual(packed_normal_components(packed_normal_word(0, 0, 0)), (0, 0, 0))

    def test_single_influence_weighted_and_copied_vertices_decode_in_output_order(self):
        weighted_count_bits = 1 << 28
        words = ([0x80000006, word_of_float(.1), word_of_float(.2)]
                 + [weighted_count_bits | 0x6000000, 6, word_of_float(.3), word_of_float(.4)]
                 + [0xf0000000, word_of_float(.5), word_of_float(.6), END_WORD])
        points = [(1.0, 2.0, 3.0, packed_normal_word(1, 2, 3)), (4.0, 5.0, 6.0, packed_normal_word(-1, -2, -3))]
        vertices = skinning_data_vertices(words, points, 2)
        self.assertEqual([vertex['position'] for vertex in vertices], [(1.0, 2.0, 3.0), (4.0, 5.0, 6.0), (1.0, 2.0, 3.0)])
        self.assertEqual(vertices[0]['influences'], [(1, 1.0)])
        self.assertEqual(vertices[1]['influences'], [(0, 0x6000000 * WEIGHT_SCALE), (1, 6 * WEIGHT_SCALE)])
        self.assertEqual((vertices[2]['copiedFromSavedVertex'], vertices[2]['packedNormal'], vertices[2]['influences']), (0, (1, 2, 3), [(1, 1.0)]))
        self.assertEqual([vertex['uv'] for vertex in vertices], [tuple(struct.unpack('<2f', struct.pack('<2f', *uv))) for uv in ((.1, .2), (.3, .4), (.5, .6))])

    def test_malformed_skinning_data_is_refused(self):
        for words, points, message in (([0x80000006, 0, 0], ONE_SKIN_POINT, 'ends before its end word'),
                                       ([0x80000007, 0, 0, END_WORD], ONE_SKIN_POINT, 'not a multiple of 6'),
                                       ([0x8000000c, 0, 0, END_WORD], ONE_SKIN_POINT, 'exceeds the 2 mesh bones'),
                                       ([0xf0000000, 0, 0, END_WORD], ONE_SKIN_POINT, 'copies saved vertex 0 of 0'),
                                       ([END_WORD], ONE_SKIN_POINT, 'uses 0 of 1 SkinPoints'),
                                       (ONE_VERTEX_WORDS + [0], ONE_SKIN_POINT, 'words after its end word')):
            with self.subTest(message=message), self.assertRaisesRegex(FormatError, message):
                skinning_data_vertices(words, points, 2)


class VertexSourceSelectionTests(unittest.TestCase):
    def test_licensee_0_and_31_without_lineage_wedges_take_skinning_data_and_keep_the_array_path_as_comparison(self):
        for licensee in (0, 31):
            with self.subTest(licensee=licensee):
                vertices, representation, alternatives, _ = native_vertices(synthetic_source(licensee, [], ONE_VERTEX_WORDS, ONE_SKIN_POINT))
                self.assertEqual(representation, SKINNING_DATA_REPRESENTATION)
                self.assertEqual(alternatives['selectionPolicy'], SKINNING_DATA_SELECTION_POLICY)
                self.assertEqual(alternatives['otherRepresentation'], ARRAY_REPRESENTATION)
                self.assertEqual((vertices[0]['position'], vertices[0]['uv'], vertices[0]['influences']), ((1.0, 2.0, 3.0), (.25, .75), [(1, 1.0)]))

    def test_licensee_28_and_30_keep_the_array_path_even_without_lineage_wedges(self):
        for licensee in (28, 30):
            with self.subTest(licensee=licensee):
                self.assertEqual(native_vertices(synthetic_source(licensee, [], ONE_VERTEX_WORDS, ONE_SKIN_POINT))[1], ARRAY_REPRESENTATION)

    def test_licensee_31_with_lineage_wedges_keeps_the_array_path_and_compares_lineage_wedges(self):
        lineage = [(1.0, 2.0, 3.0, 0.0, 0.0, 511.0, .25, .75, 0, 255, 255, 255, 1.0, 0.0, 0.0, 0.0)]
        _, representation, alternatives, _ = native_vertices(synthetic_source(31, lineage, ONE_VERTEX_WORDS, ONE_SKIN_POINT))
        self.assertEqual((representation, alternatives['otherRepresentation']), (ARRAY_REPRESENTATION, LINEAGE_WEDGES_REPRESENTATION))


def real_client_skip_reason():
    if not REAL_CLIENT_ROOT.is_dir():
        return f'the conversion client {REAL_CLIENT_ROOT.as_posix()} is absent on this host'
    return None


@unittest.skipIf(real_client_skip_reason() is not None, real_client_skip_reason() or '')
class SkinningDataWeightReportTests(unittest.TestCase):
    def test_a_skinning_data_lod_reports_the_client_draw_source_and_other_lods_keep_the_exporter_wording(self):
        self.assertEqual(weight_source_selection_of(SKINNING_DATA_REPRESENTATION, {'differentWeightVertices': 19}), 'skinning-data-client-draw-source')
        self.assertEqual(source_selection_limit_of(SKINNING_DATA_REPRESENTATION), SKINNING_DATA_SOURCE_SELECTION_LIMIT)
        self.assertIn('RW17-2, 0x106c5070', SKINNING_DATA_SOURCE_SELECTION_LIMIT)
        self.assertEqual(weight_source_selection_of(ARRAY_REPRESENTATION, {'differentWeightVertices': 1}), 'float-source-restored-native-weight-source-selection-unverified')
        self.assertEqual(weight_source_selection_of(LINEAGE_WEDGES_REPRESENTATION, {'differentWeightVertices': 0}), 'export-source-representation-restored')
        self.assertEqual(source_selection_limit_of(ARRAY_REPRESENTATION), EXPORTER_SOURCE_SELECTION_LIMIT)
        self.assertEqual(EXPORTER_SOURCE_SELECTION_LIMIT, 'This restores the serialized source selected by the reviewed exporter. It does not establish native '
                         'runtime selection between redundant skeletal representations or visual parity.')

    def test_the_skinning_data_policy_names_the_18_lineage_wedges_weight_differences_with_their_locations(self):
        unresolved = SKINNING_DATA_SELECTION_POLICY['unresolved']
        self.assertEqual(unresolved['gap'], 'rw17-lineagewedges-weight-differences')
        self.assertIn('18 of 329,984', unresolved['detail'])
        self.assertIn('antaras_ex_a_m00 LOD3 v18 (bone 77 against 1)', unresolved['detail'])


class SkinningDataClientTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        access = require_reference_client(REAL_CLIENT_ROOT)
        cls.packages = {}
        for relative_path in ('animations/LineageMonsters3.ukx', 'animations/improved_model_npc_01.ukx'):
            path = access.require_equal_file(relative_path)
            cls.packages[relative_path] = Package(path.read_bytes(), path.name)

    def decoded_mesh(self, relative_path, name):
        package = self.packages[relative_path]
        return decode_skeletal_source(package, next(item for item in package.exports
                                                    if item['className'] == 'SkeletalMesh' and item['name'].casefold() == name.casefold()))

    def test_lod_0_of_both_fixture_meshes_equals_the_delivered_skinning_data_decode_vertex_for_vertex(self):
        for relative_path, name, fixture in (('animations/LineageMonsters3.ukx', 'Solina_brother_m00', 'vertices-solina-lod0.json'),
                                             ('animations/improved_model_npc_01.ukx', 'a_traderB_MHuman_m00', 'vertices-trader-lod0.json')):
            with self.subTest(name=name):
                source = self.decoded_mesh(relative_path, name)
                lod = source['lods'][0]
                decoded = skinning_data_vertices([row[0] for row in lod['skinningData']['values']], lod['skinPoints']['values'], len(source['bones']))
                expected = pinned_fixture(fixture)['vertices']
                self.assertEqual(len(decoded), len(expected))
                self.assertEqual([(list(vertex['position']), list(vertex['packedNormal']), list(vertex['uv']), [list(pair) for pair in vertex['influences']])
                                  for vertex in decoded],
                                 [(vertex['pos'], vertex['normal'], vertex['uv'], vertex['influences']) for vertex in expected])

    def test_licensee_0_and_lineage_monsters_3_lods_without_lineage_wedges_serve_skinning_data_with_array_positions_and_uvs(self):
        for relative_path, name in (('animations/improved_model_npc_01.ukx', 'a_traderB_MHuman_m00'),
                                    ('animations/LineageMonsters3.ukx', 'solina_father_m00')):
            with self.subTest(name=name):
                vertices, representation, alternatives, _ = native_vertices(self.decoded_mesh(relative_path, name))
                self.assertEqual((representation, alternatives['otherRepresentation']), (SKINNING_DATA_REPRESENTATION, ARRAY_REPRESENTATION))
                self.assertEqual(alternatives['comparedVertices'], len(vertices))
                self.assertLess(alternatives['maxAbsolutePerBoneWeightDifference'], 4e-5)

    def test_solina_brother_with_lineage_wedges_keeps_the_array_path(self):
        _, representation, alternatives, _ = native_vertices(self.decoded_mesh('animations/LineageMonsters3.ukx', 'Solina_brother_m00'))
        self.assertEqual((representation, alternatives['otherRepresentation']), (ARRAY_REPRESENTATION, LINEAGE_WEDGES_REPRESENTATION))


if __name__ == '__main__':
    unittest.main()
