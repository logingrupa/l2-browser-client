import hashlib
import json
from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from native_catalog.ue2 import FormatError
from world.native_terrain_sectors import quad_face_normal_pair, vertex_normal
from world.reader_licensee_layouts import REVIEWED_PACKAGE_VERSION, TERRAIN_INFO_READER, require_reviewed_reader_layout, reviewed_reader_pairs
from world.terrain_coordinates import SAFE_NORMAL_MINIMUM_SQUARE, f32, safe_normal

FIXTURE = json.loads((ROOT / 'tests/fixtures/db21/terrain-sector20-native-normals.json').read_text(encoding='utf-8'))
LIVE_TERRAIN = json.loads((ROOT / 'tests/fixtures/db22/terrain-light-state-db22.json').read_text(encoding='utf-8'))
LIVE_POSITION_HEX = slice(0, 24)
LIVE_NORMAL_HEX = slice(24, 48)
ALL_EDGES_TURNED = 0xffffffff
FLOAT_HEX_CHARACTERS = 8
SEAM_ALLOCATION_REA_COMMIT = 'f457a623e5d5127069b6a56c8b3cc191e1138b99'
SEAM_ALLOCATION_REPLAY_NOTE = Path('C:/laragon/l2b-orchestration/rea-in/20261113-roadmap-verify/verified-terrain-seam-allocation.md')
FIRST_LICENSEE_WITHOUT_SERIALIZED_FACE_NORMALS = 17
HEIGHTMAP_SIDE = 256


def float_hex(value):
    return struct.pack('<f', value).hex()


def vector_hex(vector):
    return ''.join(float_hex(component) for component in vector)


def float_of_hex(text):
    return struct.unpack('<f', bytes.fromhex(text))[0]


def fixture_points():
    width, height = FIXTURE['heightmap']['width'], FIXTURE['heightmap']['height']
    window = FIXTURE['positionWindow']
    origin_x, origin_y = window['origin']
    points = [None] * (width * height)
    for row, row_hex in enumerate(window['rowsHex']):
        components = [float_of_hex(row_hex[start:start + FLOAT_HEX_CHARACTERS]) for start in range(0, len(row_hex), FLOAT_HEX_CHARACTERS)]
        for column in range(window['side']):
            points[(origin_y + row) * width + origin_x + column] = components[column * 3:column * 3 + 3]
    return points


def fixture_edge_turn_words():
    width, height = FIXTURE['heightmap']['width'], FIXTURE['heightmap']['height']
    window = FIXTURE['edgeTurnWindow']
    origin_x, origin_y = window['origin']
    words = [0] * (width * height // 32)
    for row, bits in enumerate(window['rows']):
        for column, value in enumerate(bits):
            if value == '1':
                index = (origin_y + row) * width + origin_x + column
                words[index // 32] |= 1 << (index & 31)
    return words


def sloped_grid(side):
    return [[x * 128.0, y * 128.0, -y * 32.0] for y in range(side) for x in range(side)]


class SectorTwentyNativeNormalTests(unittest.TestCase):
    def test_every_sector_twenty_normal_equals_the_rea_db21_native_bytes(self):
        points, words = fixture_points(), fixture_edge_turn_words()
        width, height = FIXTURE['heightmap']['width'], FIXTURE['heightmap']['height']
        offset_x, offset_y = FIXTURE['sector']['offset']
        side = FIXTURE['sector']['sideVertices']
        normals = [vector_hex(vertex_normal(points, words, width, height, offset_x + local % side, offset_y + local // side))
                   for local in range(side * side)]
        self.assertEqual(normals, FIXTURE['normalsF32LE'])
        self.assertEqual(hashlib.sha256(bytes.fromhex(''.join(normals))).hexdigest(), FIXTURE['normalsSha256'])

    def test_the_fixture_names_the_pinned_rea_delivery(self):
        self.assertEqual(FIXTURE['source']['expectedNormals']['commit'], 'c32e19197be26e33736feaf40eaa6e9e8fc044d3')
        self.assertEqual(FIXTURE['source']['expectedNormals']['sha256'], '411e80e574212fedd8b6c4a3478bbb21eb0d52eb00baa3bf2e7ba2a2b02e97f1')


class LiveStreamVertexTests(unittest.TestCase):
    def test_the_six_live_20_21_sector_twenty_stream_vertices_hold_the_converter_position_and_normal(self):
        live = LIVE_TERRAIN['live20_21']
        self.assertEqual((LIVE_TERRAIN['source']['commit'], LIVE_TERRAIN['source']['files']['live-20_21.json']),
                         ('4c987759036caea658b2c476801a359e4460d412', 'efcb5b7140353289215498d5dac1f37d7c74b45ac915eebb8265f0eb751fa7f0'))
        self.assertEqual((live['sectorIndex'], live['offsetXY']), (FIXTURE['sector']['index'], FIXTURE['sector']['offset']))
        points, words = fixture_points(), fixture_edge_turn_words()
        width, height = FIXTURE['heightmap']['width'], FIXTURE['heightmap']['height']
        offset_x, offset_y = FIXTURE['sector']['offset']
        side = FIXTURE['sector']['sideVertices']
        for sample in live['samples']:
            with self.subTest(vertex=sample['localIndex']):
                x, y = offset_x + sample['localIndex'] % side, offset_y + sample['localIndex'] // side
                self.assertEqual(vector_hex(points[y * width + x]), sample['vertexBytesLE'][LIVE_POSITION_HEX])
                self.assertEqual(vector_hex(vertex_normal(points, words, width, height, x, y)), sample['vertexBytesLE'][LIVE_NORMAL_HEX])
                self.assertEqual(FIXTURE['normalsF32LE'][sample['localIndex']], sample['vertexBytesLE'][LIVE_NORMAL_HEX])


class SafeNormalTests(unittest.TestCase):
    def test_the_threshold_is_the_core_double_constant(self):
        self.assertEqual(struct.pack('<d', SAFE_NORMAL_MINIMUM_SQUARE).hex(), '3a8c30e28e79453e')

    def test_a_square_below_the_threshold_returns_the_positive_zero_vector(self):
        for vector in ([1e-5, 0.0, 0.0], [-5e-5, -5e-5, -5e-5], [0.0, 0.0, 0.0]):
            with self.subTest(vector=vector):
                self.assertEqual(vector_hex(safe_normal(vector)), '00' * 12)

    def test_a_square_above_the_threshold_is_normalised_in_single_precision(self):
        self.assertEqual(safe_normal([0.0, 0.0, -2e-4]), [0.0, 0.0, -1.0])
        self.assertEqual(safe_normal([0.0, 3.0, 4.0]), [0.0, f32(0.6), f32(0.8)])


class LastQuadRowAndColumnTests(unittest.TestCase):
    def test_a_quad_on_the_last_column_or_row_is_a_positive_zero_pair(self):
        points = sloped_grid(3)
        for x, y in ((2, 0), (2, 1), (0, 2), (1, 2), (2, 2)):
            with self.subTest(x=x, y=y):
                self.assertEqual(vector_hex(quad_face_normal_pair(points, (ALL_EDGES_TURNED,), 3, 3, x, y)), '00' * 12)

    def test_the_zero_pairs_are_added_so_a_negative_zero_sum_becomes_positive(self):
        points = sloped_grid(3)
        interior_pair = quad_face_normal_pair(points, (ALL_EDGES_TURNED,), 3, 3, 1, 1)
        self.assertEqual(float_hex(interior_pair[0]), '00000080')
        self.assertEqual(float_hex(vertex_normal(points, (ALL_EDGES_TURNED,), 3, 3, 1, 1)[0]), '00000080')
        corner_normal = vertex_normal(points, (ALL_EDGES_TURNED,), 3, 3, 2, 2)
        self.assertEqual(float_hex(corner_normal[0]), '00000000')
        self.assertEqual(corner_normal[1:], safe_normal(interior_pair)[1:])


class SeamFaceRecordAllocationTests(unittest.TestCase):
    @unittest.skipUnless(SEAM_ALLOCATION_REPLAY_NOTE.is_file(), 'the verified seam allocation replay note is not on this machine')
    def test_the_replay_note_verifies_the_rea_addendum_and_the_licensee_17_face_normal_gate(self):
        note = SEAM_ALLOCATION_REPLAY_NOTE.read_text(encoding='utf-8')
        self.assertIn(f'at commit {SEAM_ALLOCATION_REA_COMMIT[:8]}', note)
        self.assertIn('FaceNormals (+0x2120) is loaded from disk only when LicenseeVer < 17', note)
        self.assertIn('so it does read the x = 255 / y = 255 records', note)

    def test_the_x255_and_y255_face_records_are_the_zero_pair_update_vertices_leaves_in_its_fresh_os_allocation(self):
        points = sloped_grid(HEIGHTMAP_SIDE)
        seam_records = [(HEIGHTMAP_SIDE - 1, y) for y in range(HEIGHTMAP_SIDE)] + [(x, HEIGHTMAP_SIDE - 1) for x in range(HEIGHTMAP_SIDE - 1)]
        self.assertEqual(len(seam_records), 511)
        self.assertEqual({vector_hex(quad_face_normal_pair(points, (ALL_EDGES_TURNED,) * 2048, HEIGHTMAP_SIDE, HEIGHTMAP_SIDE, x, y))
                          for x, y in seam_records}, {'00' * 12})
        self.assertNotEqual(vector_hex(quad_face_normal_pair(points, (ALL_EDGES_TURNED,) * 2048, HEIGHTMAP_SIDE, HEIGHTMAP_SIDE, 254, 254)), '00' * 12)

    def test_every_admitted_terrain_info_licensee_skips_the_serialized_face_normals(self):
        licensees = [licensee for version, licensee in reviewed_reader_pairs(TERRAIN_INFO_READER) if version == REVIEWED_PACKAGE_VERSION]
        self.assertTrue(licensees)
        self.assertGreaterEqual(min(licensees), FIRST_LICENSEE_WITHOUT_SERIALIZED_FACE_NORMALS)

    def test_the_terrain_info_reader_refuses_a_licensee_that_serializes_face_normals(self):
        for licensee in (0, 16):
            with self.subTest(licensee=licensee), self.assertRaisesRegex(FormatError, f'^map-licensee-unsupported:123/{licensee}$'):
                require_reviewed_reader_layout(TERRAIN_INFO_READER, {'version': REVIEWED_PACKAGE_VERSION, 'licenseeVersion': licensee})
        with self.assertRaisesRegex(FormatError, '^map-version-unsupported:118$'):
            require_reviewed_reader_layout(TERRAIN_INFO_READER, {'version': 118, 'licenseeVersion': 0})


if __name__ == '__main__':
    unittest.main()
