import hashlib
import json
from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from world.native_terrain_sectors import quad_face_normal_pair, vertex_normal
from world.terrain_coordinates import SAFE_NORMAL_MINIMUM_SQUARE, f32, safe_normal

FIXTURE = json.loads((ROOT / 'tests/fixtures/db21/terrain-sector20-native-normals.json').read_text(encoding='utf-8'))
ALL_EDGES_TURNED = 0xffffffff
FLOAT_HEX_CHARACTERS = 8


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


if __name__ == '__main__':
    unittest.main()
