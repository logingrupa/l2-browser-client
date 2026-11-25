import copy
import json
from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_catalog.ue2 import FormatError
from support.locked_terrain_tile import TEXTURE_CLASS_DEFAULT_PROGRAM
from world.terrain_layer_coverage import DXT1_FORMAT_ID, RGBA8_FORMAT_ID, LayerAlphaMap
from world.terrain_layer_selection_inputs import texture_program_is_transparent
from world.terrain_sector_layer_groups import (SectorQuadGate, quad_layer_bits_little_endian_bytes, sector_layer_groups,
                                               sector_unconverted_layer_reasons, tile_layer_groups, untraced_triangle_coverage)
from world.terrain_sector_layer_selection import (ALL_ZERO_OUTCOME, COVERAGE_UNTRACED_OUTCOME, COVERED_OUTCOME, RETAINED_OUTCOME,
                                                  SectorCoverageScanner, TerrainSelectionLayer, valid_layer_prefix)
from world.terrain_sector_serialization import TerrainSectorSerialization

SIDE = 256
SCAN = 0xffff
PARTIAL = 0xfffe
DXT3_FORMAT_ID = 7
ALL_VISIBLE = (0xffffffff,) * (SIDE * SIDE // 32)
NO_EDGE_TURNS = (0,) * (SIDE * SIDE // 32)


def synthetic_native():
    sectors = []
    for sector_index in range(256):
        offset = [(sector_index % 16) * 16, (sector_index // 16) * 16]
        sectors.append({'object': f'00_00.TerrainInfo0.TerrainSector{sector_index}', 'exportIndex': 100 + sector_index, 'offset': offset,
                        'quads': [16 - (1 if value == 240 else 0) for value in offset]})
    return {'object': '00_00.TerrainInfo0', 'width': SIDE, 'height': SIDE, 'sectorsX': 16, 'sectorsY': 16, 'sectors': sectors}


NATIVE = synthetic_native()


def serialization(sector, cache, masks=(0,) * 256):
    return TerrainSectorSerialization(sector['exportIndex'], sector['object'], sector['object'], (), 1, (), tuple(cache) + (SCAN,) * (32 - len(cache)),
                                      tuple(masks))


def layers(count, transparency=None):
    return [TerrainSelectionLayer(index, f'T_x.Diffuse{index}', f'T_x.Alpha{index}', (transparency or {}).get(index, False)) for index in range(count)]


def alpha_maps(**maps_by_identity):
    return lambda identity: maps_by_identity[identity.removeprefix('T_x.')]


def rgba8_map(value):
    return LayerAlphaMap('rgba8', RGBA8_FORMAT_ID, SIDE, SIDE, bytes((0, 0, 0, value)) * (SIDE * SIDE), None)


def white_dxt1_map():
    return LayerAlphaMap('white', DXT1_FORMAT_ID, SIDE, SIDE, struct.pack('<HHI', 0xffff, 0, 0) * (SIDE * SIDE // 16), None)


def dxt3_map():
    return LayerAlphaMap('dxt3', DXT3_FORMAT_ID, SIDE, SIDE, bytes(SIDE * SIDE), None)


def masks_with(words_by_quad):
    masks = [0] * 256
    for quad, word in words_by_quad.items():
        masks[quad] = word
    return masks


def groups_of(sector, cache, prefix, masks=(0,) * 256, read_alpha_map=None, visibility=ALL_VISIBLE, triangle_coverage=untraced_triangle_coverage):
    gate = SectorQuadGate(NATIVE, sector, tuple(masks), visibility, NO_EDGE_TURNS, triangle_coverage)
    return sector_layer_groups(sector, serialization(sector, cache, masks), prefix, SectorCoverageScanner(NATIVE, read_alpha_map), gate)


def summary(groups):
    return [(group.original_group_index, group.layer_index, len(group.quad_indices), len(group.unresolved_quad_indices)) for group in groups.groups]


INTERIOR = NATIVE['sectors'][17]
RIGHT_BORDER = NATIVE['sectors'][15]


class ValidPrefixTests(unittest.TestCase):
    def test_the_first_slot_without_both_texture_and_alpha_map_ends_the_prefix_and_later_slots_never_draw(self):
        def slot(index, *names):
            return {'index': index, 'properties': [{'name': name, 'arrayIndex': None, 'value': {'object': f'T_x.{name}{index}'}} for name in names]}
        serialized = [slot(0, 'Texture', 'AlphaMap'), slot(1, 'Texture'), slot(2, 'Texture', 'AlphaMap')]
        self.assertEqual(valid_layer_prefix(serialized), [(0, 'T_x.Texture0', 'T_x.AlphaMap0')])
        self.assertEqual(valid_layer_prefix([slot(1, 'Texture', 'AlphaMap')]), [])


class SectorSelectionTests(unittest.TestCase):
    def test_cache_zero_drops_a_layer_and_a_later_opaque_all_255_layer_drops_every_earlier_one(self):
        groups = groups_of(INTERIOR, [PARTIAL, 0, PARTIAL, 255], layers(4))
        self.assertEqual(groups.retained_layers, (3,))
        self.assertEqual([(decision.outcome, decision.blocking_layer_index) for decision in groups.decisions],
                         [(COVERED_OUTCOME, 3), (ALL_ZERO_OUTCOME, None), (COVERED_OUTCOME, 3), (RETAINED_OUTCOME, None)])

    def test_a_transparent_later_layer_never_drops_an_earlier_one(self):
        self.assertEqual(groups_of(INTERIOR, [PARTIAL, 255], layers(2, {1: True})).retained_layers, (0, 1))

    def test_a_scan_cache_reads_the_alpha_map_and_a_white_dxt1_map_reads_249_so_it_never_covers(self):
        prefix = layers(3)
        self.assertEqual(groups_of(INTERIOR, [PARTIAL, SCAN, SCAN], prefix,
                                   read_alpha_map=alpha_maps(Alpha1=white_dxt1_map(), Alpha2=rgba8_map(255))).retained_layers, (2,))
        self.assertEqual(groups_of(INTERIOR, [PARTIAL, SCAN], prefix[:2], read_alpha_map=alpha_maps(Alpha1=white_dxt1_map())).retained_layers, (0, 1))
        self.assertEqual(groups_of(INTERIOR, [PARTIAL, SCAN], prefix[:2], read_alpha_map=alpha_maps(Alpha1=rgba8_map(0))).retained_layers, (0,))

    def test_a_later_layer_of_unknown_transparency_never_drops_an_earlier_one_and_names_the_sector_gap_whatever_the_masks_record(self):
        prefix = layers(2, {1: None})
        cases = ((masks_with({0: 1}), [(0, 0, 256, 0)], ('terrain-layer-transparency-unresolved:1',)),
                 (masks_with({0: 3}), [(0, 0, 256, 0), (1, 1, 1, 0)], ('terrain-layer-transparency-unresolved:1',)),
                 ((), [(0, 0, 256, 0), (1, 1, 0, 256)], ('terrain-layer-transparency-unresolved:1', 'terrain-quad-triangle-coverage-untraced:1')))
        for masks, expected_summary, expected_reasons in cases:
            groups = groups_of(INTERIOR, [PARTIAL, 255], prefix, masks)
            self.assertEqual((groups.retained_layers, groups.decisions[0].outcome), ((0, 1), RETAINED_OUTCOME))
            self.assertEqual((summary(groups), groups.gap_reasons), (expected_summary, expected_reasons))

    def test_an_untraced_alpha_map_format_is_a_sector_gap_whose_layer_bits_stay_unresolved_and_the_other_layers_still_draw(self):
        groups = groups_of(INTERIOR, [PARTIAL, SCAN], layers(2), masks_with({0: 3, 1: 1}), alpha_maps(Alpha1=dxt3_map()))
        self.assertEqual(groups.retained_layers, (0,))
        self.assertEqual(groups.decisions[1].outcome, COVERAGE_UNTRACED_OUTCOME)
        self.assertEqual(groups.gap_reasons, ('terrain-alpha-map-format-unported:1:7',))
        self.assertEqual(summary(groups), [(0, 0, 256, 0), (1, 1, 0, 1)])

    def test_a_retained_layer_after_an_untraced_layer_keeps_the_bits_every_group_ordinal_agrees_on_and_leaves_the_rest_unresolved(self):
        groups = groups_of(INTERIOR, [PARTIAL, SCAN, PARTIAL], layers(3), masks_with({0: 0b010, 1: 0b100, 2: 0b110}), alpha_maps(Alpha1=dxt3_map()))
        self.assertEqual((groups.retained_layers, groups.decisions[1].outcome), ((0, 2), COVERAGE_UNTRACED_OUTCOME))
        self.assertEqual(summary(groups), [(0, 0, 256, 0), (1, 1, 0, 2), (1, 2, 1, 2)])
        self.assertEqual((groups.groups[1].unresolved_quad_indices, groups.groups[2].quad_indices, groups.groups[2].unresolved_quad_indices),
                         ((0, 2), (2,), (0, 1)))
        self.assertEqual(groups.gap_reasons, ('terrain-alpha-map-format-unported:1:7',))
        two_untraced = groups_of(INTERIOR, [SCAN, SCAN, PARTIAL], layers(3), masks_with({0: 0b111}), alpha_maps(Alpha0=dxt3_map(), Alpha1=dxt3_map()))
        self.assertEqual((two_untraced.retained_layers, two_untraced.gap_reasons),
                         ((2,), ('terrain-alpha-map-format-unported:0:7', 'terrain-alpha-map-format-unported:1:7')))
        self.assertEqual(summary(two_untraced), [(0, 0, 0, 256), (0, 1, 0, 256), (0, 2, 1, 255)])


class QuadGateTests(unittest.TestCase):
    def test_group_zero_draws_every_visible_quad_and_a_later_group_its_original_ordinal_bit_even_after_an_empty_group_is_removed(self):
        visibility, first_quad = list(ALL_VISIBLE), INTERIOR['offset'][1] * SIDE + INTERIOR['offset'][0]
        visibility[first_quad // 32] &= ~(1 << (first_quad & 31))
        groups = groups_of(INTERIOR, [PARTIAL, PARTIAL, PARTIAL], layers(3), masks_with({0: 0b100, 5: 0b100, 7: 0b110}), visibility=tuple(visibility))
        self.assertEqual(summary(groups), [(0, 0, 255, 0), (1, 1, 1, 0), (2, 2, 2, 0)])
        self.assertEqual(groups.groups[2].quad_indices, (5, 7))
        emptied = groups_of(INTERIOR, [PARTIAL, PARTIAL, PARTIAL], layers(3), masks_with({5: 0b100}))
        self.assertEqual((summary(emptied), [group.layer_index for group in emptied.empty_groups_removed]), ([(0, 0, 256, 0), (2, 2, 1, 0)], [1]))

    def test_a_border_quad_ignores_its_mask_word_and_without_triangle_coverage_fixtures_stays_unresolved(self):
        groups = groups_of(RIGHT_BORDER, [PARTIAL, PARTIAL], layers(2), [2] * 256)
        self.assertEqual(summary(groups), [(0, 0, 256, 0), (1, 1, 240, 16)])
        self.assertEqual(groups.groups[1].unresolved_quad_indices, tuple(local_y * 16 + 15 for local_y in range(16)))
        self.assertEqual(groups.gap_reasons, ('terrain-quad-triangle-coverage-untraced:1',))

    def test_a_border_quad_follows_pass_should_render_triangle_once_triangle_coverage_is_supplied(self):
        calls = []

        def triangle_coverage(layer, local_x, local_y, triangle, edge_turned, value):
            calls.append((layer.index, triangle, value))
            if layer.index == 1:
                return value == 0 and triangle == 0
            return value == 255 and local_y == 0

        groups = groups_of(RIGHT_BORDER, [PARTIAL, PARTIAL, PARTIAL], layers(3), [6] * 256, triangle_coverage=triangle_coverage)
        self.assertEqual({quad for quad in groups.groups[1].quad_indices if quad % 16 == 15}, {local_y * 16 + 15 for local_y in range(1, 16)})
        self.assertEqual(calls[:4], [(1, 0, 0), (1, 1, 0), (2, 1, 255), (1, 0, 0)])
        transparent = groups_of(RIGHT_BORDER, [PARTIAL, PARTIAL, PARTIAL], layers(3, {2: True}), [6] * 256, triangle_coverage=triangle_coverage)
        self.assertIn(15, transparent.groups[1].quad_indices)

    def test_missing_quad_pass_masks_send_every_later_group_quad_through_the_triangle_test(self):
        self.assertEqual(summary(groups_of(INTERIOR, [PARTIAL, PARTIAL], layers(2), ())), [(0, 0, 256, 0), (1, 1, 0, 256)])

    def test_a_seventeenth_group_is_refused_because_triangulate_layer_asserts_pass_below_16(self):
        with self.assertRaisesRegex(FormatError, 'needs group 16; TriangulateLayer asserts pass < 16'):
            groups_of(INTERIOR, [PARTIAL] * 17, layers(17))


class TileBitsTests(unittest.TestCase):
    def tile(self, caches_by_sector, prefix, read_alpha_map=None):
        serializations = [serialization(sector, caches_by_sector.get(index, [0] * len(prefix)), [3] * 256)
                          for index, sector in enumerate(NATIVE['sectors'])]
        return tile_layer_groups(NATIVE, serializations, prefix, read_alpha_map, ALL_VISIBLE, NO_EDGE_TURNS)

    def test_bits_hold_one_bit_per_authored_layer_on_each_drawn_quad_and_a_sector_without_a_kept_layer_counts_its_quads(self):
        groups = self.tile({17: [PARTIAL, 255], 18: [PARTIAL, 0]}, layers(2))
        bits = groups.quad_layer_bits
        self.assertEqual((bits[16 * SIDE + 16], bits[16 * SIDE + 32], bits[0]), (0b10, 0b01, 0))
        self.assertEqual((groups.drawn_layers(), groups.quads_without_layer), ((0, 1), 254 * 256))
        self.assertEqual(len(quad_layer_bits_little_endian_bytes(bits)), 131_072)
        self.assertEqual(quad_layer_bits_little_endian_bytes(bits)[2 * (16 * SIDE + 16):][:2], b'\x02\x00')

    def test_a_drawn_authored_layer_from_16_up_is_refused_by_the_uint16_bits(self):
        with self.assertRaisesRegex(FormatError, 'authored layer 16 is drawn, but the uint16 quad layer bits hold layers 0 to 15 only'):
            self.tile({17: [0] * 16 + [PARTIAL]}, layers(17))

    def test_sector_serializations_out_of_reference_order_and_unseamless_layouts_are_refused(self):
        serializations = [serialization(sector, [0]) for sector in NATIVE['sectors']]
        with self.assertRaisesRegex(FormatError, 'do not follow its sector references'):
            tile_layer_groups(NATIVE, serializations[::-1], layers(1), None, ALL_VISIBLE, NO_EDGE_TURNS)
        shrunk = copy.deepcopy(NATIVE)
        shrunk['sectors'][15]['quads'] = [16, 16]
        with self.assertRaisesRegex(FormatError, r'TerrainSector15 at \[240, 0\] holds \[16, 16\] quads, not \[15, 16\]'):
            tile_layer_groups(shrunk, serializations, layers(1), None, ALL_VISIBLE, NO_EDGE_TURNS)

    def test_an_unconverted_layer_is_named_on_exactly_the_sectors_that_draw_it(self):
        groups = self.tile({17: [PARTIAL, PARTIAL], 18: [PARTIAL, 0]}, layers(2))
        reasons = {sector.object.rsplit('Sector', 1)[1]: sector_unconverted_layer_reasons(sector, {1}) for sector in groups.sectors
                   if sector_unconverted_layer_reasons(sector, {1})}
        self.assertEqual(reasons, {'17': ('terrain-layer-unconverted:1',)})


class TextureTransparencyTests(unittest.TestCase):
    def test_a_texture_program_is_transparent_when_its_effective_bmasked_or_balphatexture_is_set(self):
        program = json.loads(TEXTURE_CLASS_DEFAULT_PROGRAM.read_text(encoding='utf-8'))
        texture = next(node for node in program['nodes'] if node['class'] == 'Engine.Texture')
        self.assertIsNone(texture_program_is_transparent(program))
        program['root'] = texture['id']
        self.assertFalse(texture_program_is_transparent(program))
        next(field for field in texture['fields'] if field['field'] == 'bAlphaTexture')['value'] = True
        self.assertTrue(texture_program_is_transparent(program))


if __name__ == '__main__':
    unittest.main()
