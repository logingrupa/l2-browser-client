import collections
from functools import partial
from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_catalog.ue2 import FormatError
from support.locked_terrain_tile import CONVERSION_CLIENT_ROOT, read_locked_terrain_tile
from support.terrain_layer_rea_fixtures import layer_alpha_at_heightmap_vertex, read_db13_fixture, read_db24_fixture, serialized_palette_of_memory_palette
from world.terrain_layer_coverage import (DXT1_FORMAT_ID, EMPTY_COVERAGE, FIRST_TRIANGLE, FULL_COVERAGE, MIXED_EMPTY_AND_FULL_COVERAGE, P8_FORMAT_ID,
                                          PAYLOAD_READ_FORMAT_IDS, RGBA8_FORMAT_ID, SECOND_TRIANGLE, AlphaMapCoverage, LayerAlphaMap,
                                          dxt1_block_coverage_table, packed565_channel_mean, sector_scan_bounds)

FORMAT_BYTE_VALUES = 256
ALL_ALPHA_DXT3_BLOCK = bytes.fromhex('ffffffffffffffff0000ffff55555555')
WHITE_565 = 0xffff
ALL_FIRST_ENDPOINT_SELECTORS = 0
P8_TILE = '23_24'
P8_LAYER = 6
P8_ALPHA_MAP = 'T_23_24.Height.23_24_S2'


def dxt1_map(width, height, block):
    return LayerAlphaMap('synthetic.dxt1', DXT1_FORMAT_ID, width, height, block * ((width // 4) * (height // 4)), None)


def full_dxt1_coverage_plane(alpha_map):
    plane = bytearray(alpha_map.width * alpha_map.height)
    blocks_across = alpha_map.width // 4
    for block_index, (first_endpoint, second_endpoint, selectors) in enumerate(struct.iter_unpack('<HHI', alpha_map.mip0)):
        table = dxt1_block_coverage_table(first_endpoint, second_endpoint)
        block_x, block_y = (block_index % blocks_across) * 4, (block_index // blocks_across) * 4
        for texel in range(16):
            plane[(block_y + (texel >> 2)) * alpha_map.width + block_x + (texel & 3)] = table[(selectors >> (2 * texel)) & 3]
    return bytes(plane)


def assert_lazy_dxt1_texels_equal_the_full_decode(test, alpha_map):
    coverage, plane = AlphaMapCoverage(alpha_map, alpha_map.width, alpha_map.height), full_dxt1_coverage_plane(alpha_map)
    lazy = bytes(coverage.texel(x, y) for y in range(alpha_map.height) for x in range(alpha_map.width))
    test.assertEqual(lazy, plane, alpha_map.identity)


def rgba8_map(width, height, alphas):
    return LayerAlphaMap('synthetic.rgba8', RGBA8_FORMAT_ID, width, height, b''.join(bytes((9, 8, 7, alpha)) for alpha in alphas), None)


class NativeAlphaFixtureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fixtures = read_db13_fixture('native-alpha-fixtures.json')['fixtures']

    def test_the_delivery_holds_96_dxt1_helper_cases_and_6_get_layer_alpha_cases_all_executed_on_engine_bytes(self):
        functions = [fixture['function'] for fixture in self.fixtures]
        self.assertEqual((functions.count('0x1071a2c0'), functions.count('0x1071b6d0')), (96, 6))
        self.assertTrue(all(fixture['passed'] and fixture['expected'] == fixture['nativeResult'] for fixture in self.fixtures))

    def test_every_dxt1_texel_coverage_equals_the_executed_0x1071a2c0_result(self):
        for fixture in (fixture for fixture in self.fixtures if fixture['function'] == '0x1071a2c0'):
            case = fixture['input']
            coverage = AlphaMapCoverage(LayerAlphaMap('fixture', DXT1_FORMAT_ID, 4, 4, bytes.fromhex(case['payloadHex']), None), 4, 4)
            self.assertEqual(coverage.texel(case['x'], case['y']), fixture['nativeResult'], case)

    def test_the_block_by_block_dxt1_decode_equals_a_full_decode_of_a_map_tiled_from_every_helper_payload(self):
        payloads = [bytes.fromhex(fixture['input']['payloadHex']) for fixture in self.fixtures if fixture['function'] == '0x1071a2c0']
        assert_lazy_dxt1_texels_equal_the_full_decode(self, LayerAlphaMap('fixture.tiled', DXT1_FORMAT_ID, 32, 4 * len(payloads) // 8, b''.join(payloads), None))

    def test_every_get_layer_alpha_case_equals_the_executed_0x1071b6d0_result(self):
        for fixture in (fixture for fixture in self.fixtures if fixture['function'] == '0x1071b6d0'):
            case = fixture['input']
            palette = serialized_palette_of_memory_palette(bytes.fromhex(case['paletteHex'])) if case['paletteHex'] else None
            alpha_map = LayerAlphaMap(fixture['case'], case['format'], case['width'], case['height'], bytes.fromhex(case['payloadHex']), palette)
            coverage = AlphaMapCoverage(alpha_map, case['terrainWidth'], case['terrainHeight'])
            self.assertEqual(coverage.layer_alpha_at_alpha_map_texel(case['x'], case['y']), fixture['nativeResult'], fixture['case'])


class LayerAlphaRuleTests(unittest.TestCase):
    def test_white_565_reads_249_so_a_white_dxt1_sector_is_never_all_255(self):
        self.assertEqual(packed565_channel_mean(WHITE_565), 249)
        white = AlphaMapCoverage(dxt1_map(64, 64, struct.pack('<HHI', WHITE_565, 0, ALL_FIRST_ENDPOINT_SELECTORS)), 16, 16)
        self.assertEqual(white.layer_alpha_at_alpha_map_texel(5, 5), 249)
        self.assertFalse(white.sector_is_all((0, 0), (16, 16), FULL_COVERAGE))

    def test_a_p8_texel_reads_the_red_byte_of_its_serialized_palette_entry(self):
        palette = bytearray(1024)
        palette[4:8] = bytes((91, 22, 11, 255))
        alpha_map = LayerAlphaMap('synthetic.p8', P8_FORMAT_ID, 4, 4, bytes([1]) * 16, bytes(palette))
        self.assertEqual(AlphaMapCoverage(alpha_map, 4, 4).texel(2, 3), 91)

    def test_an_rgba8_texel_reads_its_fourth_byte(self):
        self.assertEqual(AlphaMapCoverage(rgba8_map(4, 4, range(16)), 4, 4).texel(1, 2), 9)

    def test_a_heightmap_vertex_reads_a_footprint_of_trunc_scale_plus_half_texels_from_trunc_vertex_times_scale(self):
        alphas = [255 if (x, y) in {(2, 2), (3, 2), (2, 3), (3, 3)} else 0 for y in range(8) for x in range(8)]
        coverage = AlphaMapCoverage(rgba8_map(8, 8, alphas), 4, 4)
        self.assertEqual((coverage.footprint_x, coverage.footprint_y), (2, 2))
        self.assertEqual(layer_alpha_at_heightmap_vertex(coverage, 1, 1), FULL_COVERAGE)
        self.assertEqual(coverage.layer_alpha_at_alpha_map_texel(1, 1), 100)

    def test_a_footprint_past_the_last_texel_clamps_to_it(self):
        coverage = AlphaMapCoverage(rgba8_map(4, 4, [0] * 15 + [255]), 2, 2)
        self.assertEqual(coverage.layer_alpha_at_alpha_map_texel(3, 3), FULL_COVERAGE)
        self.assertEqual(layer_alpha_at_heightmap_vertex(coverage, 2, 2), FULL_COVERAGE)

    def test_a_map_below_half_the_heightmap_size_has_an_empty_footprint_and_reads_zero(self):
        coverage = AlphaMapCoverage(rgba8_map(4, 4, [255] * 16), 16, 16)
        self.assertEqual((coverage.footprint_x, coverage.layer_alpha_at_alpha_map_texel(0, 0)), (0, 0))

    def test_the_first_intermediate_texel_is_returned_before_later_texels_are_read(self):
        coverage = AlphaMapCoverage(rgba8_map(4, 4, [255, 77, 0, 0, 0, 13] + [0] * 10), 2, 2)
        self.assertEqual(coverage.layer_alpha_at_alpha_map_texel(0, 0), 77)

    def test_scan_bounds_are_the_inclusive_floor_and_ceil_of_float32_offset_products(self):
        self.assertEqual(sector_scan_bounds(128, 16, 1.0), (128, 144))
        self.assertEqual(sector_scan_bounds(240, 15, 4.0), (960, 1020))
        self.assertEqual(sector_scan_bounds(16, 16, 0.5), (8, 16))

    def test_a_sector_is_all_only_when_every_scanned_sample_equals_the_value(self):
        alphas = [255] * 64
        coverage = AlphaMapCoverage(rgba8_map(8, 8, alphas), 8, 8)
        self.assertTrue(coverage.sector_is_all((0, 0), (7, 7), FULL_COVERAGE))
        alphas[63] = 0
        coverage = AlphaMapCoverage(rgba8_map(8, 8, alphas), 8, 8)
        self.assertTrue(coverage.sector_is_all((0, 0), (6, 6), FULL_COVERAGE))
        self.assertFalse(coverage.sector_is_all((0, 0), (7, 7), FULL_COVERAGE))

    def test_a_footprint_scan_follows_0x1071b6d0_rows_then_columns_and_stops_at_the_first_mixed_or_at_both_0_and_255(self):
        def footprint_value(texels):
            alphas = [0] * 16
            for (x, y), alpha in texels.items():
                alphas[y * 4 + x] = alpha
            return AlphaMapCoverage(rgba8_map(4, 4, alphas), 2, 2).layer_alpha_at_alpha_map_texel(0, 0)
        self.assertEqual(footprint_value({(1, 0): 0x10, (0, 1): 0x20}), 0x10)
        self.assertEqual(footprint_value({(1, 0): FULL_COVERAGE, (0, 1): 0x20}), MIXED_EMPTY_AND_FULL_COVERAGE)
        self.assertEqual(footprint_value({(0, 0): FULL_COVERAGE, (1, 0): 0x30}), 0x30)
        self.assertEqual(footprint_value({}), EMPTY_COVERAGE)
        self.assertEqual(footprint_value({(0, 0): FULL_COVERAGE, (1, 0): FULL_COVERAGE, (0, 1): FULL_COVERAGE, (1, 1): FULL_COVERAGE}), FULL_COVERAGE)
        self.assertEqual(MIXED_EMPTY_AND_FULL_COVERAGE, 0x64)

    def test_the_footprint_is_scaled_by_usize_over_heightmap_x_and_vsize_over_heightmap_y_and_the_texel_coordinates_are_not(self):
        coverage = AlphaMapCoverage(rgba8_map(16, 8, [0] * 128), 4, 4)
        self.assertEqual((coverage.footprint_x, coverage.footprint_y), (4, 2))
        alphas = [0] * 128
        alphas[1 * 16 + 7] = 0x41
        coverage = AlphaMapCoverage(rgba8_map(16, 8, alphas), 4, 4)
        self.assertEqual((coverage.layer_alpha_at_alpha_map_texel(4, 0), coverage.layer_alpha_at_alpha_map_texel(8, 0),
                          coverage.layer_alpha_at_alpha_map_texel(4, 2)), (0x41, EMPTY_COVERAGE, EMPTY_COVERAGE))

    def test_every_format_other_than_p8_dxt1_and_rgba8_reads_zero_without_its_payload_as_the_db24_matrix_executed(self):
        matrix = read_db24_fixture('alpha-formats.json')['formatMatrix']
        self.assertEqual((matrix['handledFormats'], matrix['unhandledFormatCount'], matrix['allUnhandledReturn0x00WithZeroPayloadReads']),
                         (list(PAYLOAD_READ_FORMAT_IDS), FORMAT_BYTE_VALUES - len(PAYLOAD_READ_FORMAT_IDS), True))
        self.assertTrue(all(row['nativeReturnHex'] == '0x00' for row in matrix['namedFormats'] if not row['handledByGetLayerAlpha']))
        for format_id in sorted(set(range(FORMAT_BYTE_VALUES)) - set(PAYLOAD_READ_FORMAT_IDS)):
            for payload in (ALL_ALPHA_DXT3_BLOCK * 4, bytes((FULL_COVERAGE,))):
                coverage = AlphaMapCoverage(LayerAlphaMap('synthetic.other', format_id, 8, 8, payload, None), 4, 4)
                self.assertEqual((coverage.layer_alpha_at_alpha_map_texel(3, 5), coverage.sector_is_all((0, 0), (4, 4), EMPTY_COVERAGE),
                                  coverage.sector_is_all((0, 0), (4, 4), FULL_COVERAGE)), (EMPTY_COVERAGE, True, False), format_id)

    def test_payloads_that_disagree_with_their_format_and_size_are_refused(self):
        with self.assertRaisesRegex(FormatError, 'not whole 4 x 4 blocks'):
            AlphaMapCoverage(LayerAlphaMap('synthetic.dxt1', DXT1_FORMAT_ID, 6, 4, bytes(16), None), 4, 4)
        with self.assertRaisesRegex(FormatError, 'mip 0 holds 15 bytes, its format and size need 16'):
            AlphaMapCoverage(LayerAlphaMap('synthetic.p8', P8_FORMAT_ID, 4, 4, bytes(15), bytes(1024)), 4, 4)
        with self.assertRaisesRegex(FormatError, 'has no 256-entry palette'):
            AlphaMapCoverage(LayerAlphaMap('synthetic.p8', P8_FORMAT_ID, 4, 4, bytes(16), None), 4, 4)


def single_texel_rgba8_coverage(width, height, texel, heightmap_side):
    alphas = [0] * (width * height)
    alphas[texel[1] * width + texel[0]] = 0x80
    return AlphaMapCoverage(rgba8_map(width, height, alphas), heightmap_side, heightmap_side)


class TriangleIsAllTests(unittest.TestCase):
    def test_an_alpha_map_as_wide_as_the_heightmap_reads_the_three_corners_of_each_quad_triangle(self):
        triangle_corners = {(False, FIRST_TRIANGLE): {(0, 0), (0, 1), (1, 1)}, (False, SECOND_TRIANGLE): {(0, 0), (1, 1), (1, 0)},
                            (True, FIRST_TRIANGLE): {(0, 0), (0, 1), (1, 0)}, (True, SECOND_TRIANGLE): {(0, 1), (1, 1), (1, 0)}}
        for (edge_turned, triangle), corners in triangle_corners.items():
            for corner in ((0, 0), (1, 0), (0, 1), (1, 1)):
                coverage = single_texel_rgba8_coverage(8, 8, (2 + corner[0], 5 + corner[1]), 8)
                self.assertEqual(coverage.triangle_is_all(2, 5, triangle, edge_turned, EMPTY_COVERAGE), corner not in corners, (edge_turned, triangle, corner))

    def test_a_last_column_quad_reads_its_corner_at_x_256_as_texel_255(self):
        coverage = single_texel_rgba8_coverage(256, 256, (255, 101), 256)
        self.assertFalse(coverage.triangle_is_all(255, 100, SECOND_TRIANGLE, False, EMPTY_COVERAGE))
        self.assertTrue(coverage.triangle_is_all(254, 100, FIRST_TRIANGLE, True, EMPTY_COVERAGE))

    def test_a_scaled_alpha_map_scans_the_triangle_lattice_from_floor_and_ceil_of_the_scaled_quad_with_its_footprint(self):
        upper_right = single_texel_rgba8_coverage(64, 64, (12, 8), 16)
        self.assertEqual((upper_right.footprint_x, upper_right.triangle_lattice_origin_and_span(2, 2)), (4, (8, 8, 4)))
        self.assertTrue(upper_right.triangle_is_all(2, 2, FIRST_TRIANGLE, False, EMPTY_COVERAGE))
        self.assertFalse(upper_right.triangle_is_all(2, 2, SECOND_TRIANGLE, False, EMPTY_COVERAGE))
        self.assertFalse(upper_right.triangle_is_all(2, 2, FIRST_TRIANGLE, True, EMPTY_COVERAGE))
        lower_right = single_texel_rgba8_coverage(64, 64, (15, 15), 16)
        self.assertTrue(lower_right.triangle_is_all(2, 2, FIRST_TRIANGLE, True, EMPTY_COVERAGE))
        self.assertFalse(lower_right.triangle_is_all(2, 2, SECOND_TRIANGLE, True, EMPTY_COVERAGE))


@unittest.skipUnless(CONVERSION_CLIENT_ROOT.is_dir(), 'the conversion client E:/Lineage2-client is absent')
class RealAlphaMapCoverageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from world.map_sources import MapSources
        from world.terrain_layer_selection_inputs import read_layer_alpha_map
        cls.read_layer_alpha_map = staticmethod(partial(read_layer_alpha_map, MapSources(CONVERSION_CLIENT_ROOT.resolve())))

    def test_the_cpu_coverage_byte_of_all_27_real_samples_equals_the_rea_fixture(self):
        fixtures = read_db13_fixture('alpha-fixtures.json')['fixtures']
        self.assertEqual(len(fixtures), 27)
        for fixture in fixtures:
            coverage = AlphaMapCoverage(self.read_layer_alpha_map(fixture['alphaMap']), 256, 256)
            self.assertEqual(layer_alpha_at_heightmap_vertex(coverage, *fixture['vertex']['grid']), fixture['alphaWeight']['cpuCoverageByte'],
                             (fixture['sector'], fixture['layer'], fixture['vertex']['grid']))

    def test_the_block_by_block_dxt1_decode_of_every_real_dxt1_fixture_alpha_map_equals_its_full_decode(self):
        alpha_maps = [self.read_layer_alpha_map(name) for name in sorted({fixture['alphaMap'] for fixture in read_db13_fixture('alpha-fixtures.json')['fixtures']})]
        dxt1_maps = [alpha_map for alpha_map in alpha_maps if alpha_map.format_id == DXT1_FORMAT_ID]
        self.assertTrue(dxt1_maps)
        for alpha_map in dxt1_maps:
            assert_lazy_dxt1_texels_equal_the_full_decode(self, alpha_map)

    def test_a_real_p8_alpha_map_scanned_by_palette_red_agrees_with_every_cached_all_zero_and_all_255_sector_summary(self):
        from world.terrain_sector_layer_selection import seamless_scan_extent, valid_layer_prefix
        from world.terrain_sector_serialization import read_terrain_sector_serializations
        tile = read_locked_terrain_tile(P8_TILE)
        index, _, identity = valid_layer_prefix(tile.serialized_layers)[P8_LAYER]
        alpha_map = self.read_layer_alpha_map(identity)
        self.assertEqual((index, identity, alpha_map.format_id), (P8_LAYER, P8_ALPHA_MAP, P8_FORMAT_ID))
        coverage = AlphaMapCoverage(alpha_map, 256, 256)
        cached = [(sector['offset'], item.layer_alpha_cache[P8_LAYER]) for sector, item in
                  zip(tile.native['sectors'], read_terrain_sector_serializations(tile.package, tile.native)) if item.layer_alpha_cache[P8_LAYER] in (0, 255)]
        self.assertEqual(sorted(collections.Counter(value for _, value in cached).items()), [(0, 177), (255, 3)])
        self.assertTrue(all(coverage.sector_is_all(tuple(offset), seamless_scan_extent(offset), value) for offset, value in cached))


if __name__ == '__main__':
    unittest.main()
