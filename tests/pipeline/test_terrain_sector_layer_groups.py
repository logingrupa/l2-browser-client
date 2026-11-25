import copy
import json
from pathlib import Path
import re
import struct
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_assets_lib.texture_source_reader import UnsupportedTextureSource, texture_format_unsupported_reason, texture_licensee_unsupported_reason
from native_catalog.ue2 import FormatError
from support.locked_terrain_tile import TEXTURE_CLASS_DEFAULT_PROGRAM
from support.terrain_layer_rea_fixtures import read_db23_fixture
from world import terrain_layer_selection_inputs
from world.terrain_layer_coverage import (DXT1_FORMAT_ID, FIRST_TRIANGLE, FULL_COVERAGE, P8_FORMAT_ID, RGBA8_FORMAT_ID, SECOND_TRIANGLE,
                                          AlphaMapLayoutUnreviewed, LayerAlphaMap, packed565_channel_mean)
from world.terrain_layer_selection_inputs import texture_program_is_transparent
from world.terrain_sector_layer_groups import (SectorQuadGate, pass_should_render_triangle, post_load_quad_visibility,
                                               quad_layer_bits_little_endian_bytes, sector_layer_gap_reasons, sector_layer_groups, tile_layer_groups)
from world.terrain_sector_layer_selection import (ALL_ZERO_OUTCOME, ALPHA_MAP_LAYOUT_UNREVIEWED_OUTCOME, COVERED_OUTCOME, RETAINED_OUTCOME,
                                                  TRANSPARENCY_UNRESOLVED_COVER_OUTCOME, SectorCoverageScanner, TerrainSelectionLayer, valid_layer_prefix)
from world.terrain_sector_serialization import TerrainSectorSerialization
from world.terrain_tile_layer_selection import tile_layer_selection_gap_rows

SIDE = 256
SCAN = 0xffff
PARTIAL = 0xfffe
DXT3_FORMAT_ID = 7
ALL_VISIBLE = (0xffffffff,) * (SIDE * SIDE // 32)
NO_EDGE_TURNS = (0,) * (SIDE * SIDE // 32)
ALL_EDGE_TURNS = ALL_VISIBLE
QUAD_TRIANGLES = 2
PROBE_PARTIAL_ALPHA = 0x80
TURNED_PROBE_ALPHA_SPEC = re.compile(r'(\d+)x(\d+) PF_RGBA8 nonzero \((0x[0-9a-f]+)\) only at texel \((\d+), (\d+)\)')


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


def square_rgba8_map(side, fill, texels):
    payload = bytearray(bytes((0, 0, 0, fill)) * (side * side))
    for (x, y), value in texels.items():
        payload[(y * side + x) * 4 + 3] = value
    return LayerAlphaMap('rgba8', RGBA8_FORMAT_ID, side, side, bytes(payload), None)


def rgba8_map(value):
    return square_rgba8_map(SIDE, value, {})


def rgba8_map_with_texels(texels):
    return square_rgba8_map(SIDE, 0, texels)


def white_dxt1_map():
    return LayerAlphaMap('white', DXT1_FORMAT_ID, SIDE, SIDE, struct.pack('<HHI', 0xffff, 0, 0) * (SIDE * SIDE // 16), None)


def partial_rgba8_alpha_maps(identity):
    return rgba8_map(PROBE_PARTIAL_ALPHA)


def p8_map_with_palette_alpha_shifted_from_red(shift):
    palette = b''.join(bytes((entry, entry, entry, (entry + shift) % 256)) for entry in range(256))
    return LayerAlphaMap('p8', P8_FORMAT_ID, SIDE, SIDE, bytes(SIDE * SIDE), palette)


def dxt3_map():
    return LayerAlphaMap('dxt3', DXT3_FORMAT_ID, SIDE, SIDE, bytes(SIDE * SIDE), None)


def masks_with(words_by_quad):
    masks = [0] * 256
    for quad, word in words_by_quad.items():
        masks[quad] = word
    return masks


def groups_of(sector, cache, prefix, masks=(0,) * 256, read_alpha_map=None, visibility=ALL_VISIBLE, edge_turns=NO_EDGE_TURNS):
    scanner = SectorCoverageScanner(NATIVE, read_alpha_map)
    gate = SectorQuadGate(NATIVE, sector, tuple(masks), visibility, edge_turns, scanner)
    return sector_layer_groups(sector, serialization(sector, cache, masks), prefix, scanner, gate)


def summary(groups):
    return [(group.original_group_index, group.layer_index, len(group.quad_indices), len(group.unresolved_quad_indices)) for group in groups.groups]


INTERIOR = NATIVE['sectors'][17]
RIGHT_BORDER = NATIVE['sectors'][15]
CORNER = NATIVE['sectors'][255]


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

    def test_a_first_layer_covered_by_one_of_unknown_transparency_draws_as_well_while_later_layers_read_the_mask_bit_baked_without_it(self):
        groups = groups_of(INTERIOR, [PARTIAL, 255, PARTIAL], layers(3, {1: None}), masks_with({0: 0b11, 5: 0b10, 6: 0b100}))
        self.assertEqual((groups.retained_layers, groups.decisions[0].outcome, groups.decisions[0].blocking_layer_index),
                         ((0, 1, 2), TRANSPARENCY_UNRESOLVED_COVER_OUTCOME, 1))
        self.assertEqual((summary(groups), groups.groups[2].quad_indices, groups.transparency_unresolved_layers),
                         ([(0, 0, 256, 0), (0, 1, 256, 0), (1, 2, 2, 0)], (0, 5), (1,)))

    def test_a_later_layer_kept_only_by_an_unknown_transparency_cover_is_refused_because_its_mask_bit_is_untraced(self):
        with self.assertRaisesRegex(FormatError, 'keeps layer 1 after layer 0 only because the transparency of a later layer covering the sector'):
            groups_of(INTERIOR, [PARTIAL, PARTIAL, 255], layers(3, {2: None}))

    def test_an_opaque_cover_after_one_of_unknown_transparency_decides_the_sector_and_names_nothing(self):
        groups = groups_of(INTERIOR, [PARTIAL, 255, 255], layers(3, {1: None}))
        self.assertEqual((groups.retained_layers, [(decision.outcome, decision.blocking_layer_index) for decision in groups.decisions],
                          groups.transparency_unresolved_layers),
                         ((2,), [(COVERED_OUTCOME, 2), (COVERED_OUTCOME, 2), (RETAINED_OUTCOME, None)], ()))

    def test_a_dxt3_alpha_map_on_a_scan_cache_reads_zero_without_its_payload_so_its_layer_is_dropped_and_the_others_draw(self):
        groups = groups_of(INTERIOR, [PARTIAL, SCAN], layers(2), masks_with({0: 3, 1: 1}), alpha_maps(Alpha1=dxt3_map()))
        self.assertEqual((groups.retained_layers, groups.decisions[1].outcome, groups.transparency_unresolved_layers), ((0,), ALL_ZERO_OUTCOME, ()))
        self.assertEqual(summary(groups), [(0, 0, 256, 0)])
        self.assertEqual(groups_of(INTERIOR, [PARTIAL, PARTIAL], layers(2), masks_with({0: 3}), alpha_maps(Alpha1=dxt3_map())).retained_layers, (0, 1))


class UnreviewedAlphaMapLayoutTests(unittest.TestCase):
    unreviewed_maps = staticmethod(lambda: alpha_maps(Alpha1=AlphaMapLayoutUnreviewed('T_x.Alpha1', '123/22')))

    def test_an_unread_scan_leaves_every_quad_of_a_presence_undecided_layer_unresolved_and_decides_only_the_decided_layer(self):
        groups = groups_of(INTERIOR, [PARTIAL, SCAN, PARTIAL], layers(3), masks_with({0: 0b110, 1: 0b010, 2: 0b100}), self.unreviewed_maps())
        self.assertEqual([(decision.outcome, decision.blocking_layer_index) for decision in groups.decisions],
                         [(ALPHA_MAP_LAYOUT_UNREVIEWED_OUTCOME, 1), (ALPHA_MAP_LAYOUT_UNREVIEWED_OUTCOME, None), (RETAINED_OUTCOME, None)])
        self.assertEqual((summary(groups), groups.groups[1].quad_indices, groups.groups[2].quad_indices),
                         ([(0, 0, 0, 256), (None, 1, 0, 256), (None, 2, 1, 255)], (), (0,)))

    def test_a_first_layer_an_unread_later_layer_may_cover_has_no_decided_quad(self):
        groups = groups_of(INTERIOR, [PARTIAL, SCAN], layers(2), [2] * 256, self.unreviewed_maps())
        self.assertEqual([(decision.outcome, decision.blocking_layer_index) for decision in groups.decisions],
                         [(ALPHA_MAP_LAYOUT_UNREVIEWED_OUTCOME, 1), (ALPHA_MAP_LAYOUT_UNREVIEWED_OUTCOME, None)])
        self.assertEqual((summary(groups)[0], groups.groups[0].quad_indices), ((0, 0, 0, 256), ()))
        self.assertEqual((sector_layer_gap_reasons(groups, set()), groups.transparency_unresolved_layers),
                         (('terrain-alpha-map-layout-unreviewed:1:123/22',), ()))

    def test_an_opaque_later_cover_decides_the_sector_while_the_unread_scan_it_needed_is_still_named(self):
        groups = groups_of(INTERIOR, [PARTIAL, SCAN, 255], layers(3), read_alpha_map=self.unreviewed_maps())
        self.assertEqual(([(decision.outcome, decision.blocking_layer_index) for decision in groups.decisions], summary(groups)),
                         ([(COVERED_OUTCOME, 2), (COVERED_OUTCOME, 2), (RETAINED_OUTCOME, None)], [(0, 2, 256, 0)]))
        self.assertEqual(sector_layer_gap_reasons(groups, set()), ('terrain-alpha-map-layout-unreviewed:1:123/22',))
        self.assertEqual(sector_layer_gap_reasons(groups_of(INTERIOR, [PARTIAL, PARTIAL], layers(2), [2] * 256, self.unreviewed_maps()), set()), ())

    def test_a_border_triangle_over_an_unread_alpha_map_is_unresolved_and_names_the_layout(self):
        groups = groups_of(RIGHT_BORDER, [PARTIAL, PARTIAL], layers(2), [2] * 256, self.unreviewed_maps())
        self.assertEqual((summary(groups), {quad % 16 for quad in groups.groups[1].unresolved_quad_indices}, groups.transparency_unresolved_layers),
                         ([(0, 0, 256, 0), (1, 1, 240, 16)], {15}, ()))
        self.assertEqual(sector_layer_gap_reasons(groups, set()), ('terrain-alpha-map-layout-unreviewed:1:123/22',))

    def test_the_reader_turns_only_a_texture_layout_refusal_of_build_texture_source_into_an_unreviewed_layout(self):
        def read_refused(refusal):
            with (patch.object(terrain_layer_selection_inputs, 'resolve_material_export', return_value=(None, {'classObject': 'Engine.Texture'})),
                  patch.object(terrain_layer_selection_inputs, 'build_texture_source', side_effect=refusal)):
                return terrain_layer_selection_inputs.read_layer_alpha_map(None, 'T_x.Alpha1')
        layout_refusal = UnsupportedTextureSource(texture_licensee_unsupported_reason(123, 19), 'unreviewed layout')
        self.assertEqual(read_refused(layout_refusal), AlphaMapLayoutUnreviewed('T_x.Alpha1', '123/19'))
        with self.assertRaises(UnsupportedTextureSource):
            read_refused(UnsupportedTextureSource(texture_format_unsupported_reason(9), 'unreviewed format'))

    def test_an_unread_scan_held_as_well_by_a_full_later_layer_of_unknown_transparency_names_both_layers(self):
        groups = groups_of(INTERIOR, [PARTIAL, SCAN, 255], layers(3, {2: None}), read_alpha_map=self.unreviewed_maps())
        self.assertEqual([(decision.outcome, decision.blocking_layer_index, decision.unresolved_transparency_cover_index) for decision in groups.decisions],
                         [(ALPHA_MAP_LAYOUT_UNREVIEWED_OUTCOME, 1, 2), (ALPHA_MAP_LAYOUT_UNREVIEWED_OUTCOME, None, 2), (RETAINED_OUTCOME, None, None)])
        self.assertEqual((groups.retained_layers, groups.transparency_unresolved_layers), ((0, 1, 2), (2,)))
        self.assertEqual(sector_layer_gap_reasons(groups, set()), ('terrain-layer-transparency-unresolved:2', 'terrain-alpha-map-layout-unreviewed:1:123/22'))

    def test_a_border_triangle_over_an_unread_alpha_map_under_a_full_layer_of_unknown_transparency_names_both_layers(self):
        read_alpha_map = alpha_maps(Alpha1=AlphaMapLayoutUnreviewed('T_x.Alpha1', '123/22'), Alpha2=rgba8_map(FULL_COVERAGE))
        groups = groups_of(RIGHT_BORDER, [PARTIAL, PARTIAL, PARTIAL], layers(3, {2: None}), [6] * 256, read_alpha_map)
        self.assertEqual(([decision.outcome for decision in groups.decisions], groups.transparency_unresolved_layers), ([RETAINED_OUTCOME] * 3, (2,)))
        self.assertEqual(sector_layer_gap_reasons(groups, set()), ('terrain-layer-transparency-unresolved:2', 'terrain-alpha-map-layout-unreviewed:1:123/22'))


class QuadGateTests(unittest.TestCase):
    def test_group_zero_draws_every_visible_quad_and_a_later_group_its_original_ordinal_bit_even_after_an_empty_group_is_removed(self):
        visibility, first_quad = list(ALL_VISIBLE), INTERIOR['offset'][1] * SIDE + INTERIOR['offset'][0]
        visibility[first_quad // 32] &= ~(1 << (first_quad & 31))
        groups = groups_of(INTERIOR, [PARTIAL, PARTIAL, PARTIAL], layers(3), masks_with({0: 0b100, 5: 0b100, 7: 0b110}), visibility=tuple(visibility))
        self.assertEqual(summary(groups), [(0, 0, 255, 0), (1, 1, 1, 0), (2, 2, 2, 0)])
        self.assertEqual(groups.groups[2].quad_indices, (5, 7))
        emptied = groups_of(INTERIOR, [PARTIAL, PARTIAL, PARTIAL], layers(3), masks_with({5: 0b100}))
        self.assertEqual((summary(emptied), [group.layer_index for group in emptied.empty_groups_removed]), ([(0, 0, 256, 0), (2, 2, 1, 0)], [1]))

    def test_a_border_quad_ignores_its_mask_word_and_follows_pass_should_render_triangle_on_its_alpha_map(self):
        empty = groups_of(RIGHT_BORDER, [PARTIAL, PARTIAL], layers(2), [2] * 256, alpha_maps(Alpha1=rgba8_map(0)))
        self.assertEqual((summary(empty), {quad % 16 for quad in empty.groups[1].quad_indices}), ([(0, 0, 256, 0), (1, 1, 240, 0)], set(range(15))))
        partial = groups_of(RIGHT_BORDER, [PARTIAL, PARTIAL], layers(2), [0] * 256, alpha_maps(Alpha1=rgba8_map(128)))
        self.assertEqual(summary(partial), [(0, 0, 256, 0), (1, 1, 16, 0)])

    def test_a_quad_whose_second_triangle_alone_passes_is_drawn_whole(self):
        corner_texel = {(INTERIOR['offset'][0] + 1, INTERIOR['offset'][1]): 128}
        prefix = layers(2)
        scanner = SectorCoverageScanner(NATIVE, alpha_maps(Alpha1=rgba8_map_with_texels(corner_texel)))
        decisions = [pass_should_render_triangle(1, prefix, (), *INTERIOR['offset'], triangle, False, scanner).renders
                     for triangle in (FIRST_TRIANGLE, SECOND_TRIANGLE)]
        self.assertEqual(decisions, [False, True])
        groups = groups_of(INTERIOR, [PARTIAL, PARTIAL], prefix, (), alpha_maps(Alpha1=rgba8_map_with_texels(corner_texel)))
        self.assertEqual(groups.groups[1].quad_indices, (0, 1))

    def test_a_later_opaque_layer_full_over_a_border_triangle_rejects_it_and_one_of_unknown_transparency_leaves_it_unresolved(self):
        maps = alpha_maps(Alpha1=rgba8_map(128), Alpha2=rgba8_map(255))
        covered = groups_of(RIGHT_BORDER, [PARTIAL, PARTIAL, PARTIAL], layers(3), [0] * 256, maps)
        self.assertEqual((summary(covered), [group.layer_index for group in covered.empty_groups_removed]), ([(0, 0, 256, 0), (2, 2, 16, 0)], [1]))
        transparent = groups_of(RIGHT_BORDER, [PARTIAL, PARTIAL, PARTIAL], layers(3, {2: True}), [0] * 256, maps)
        self.assertEqual(summary(transparent), [(0, 0, 256, 0), (1, 1, 16, 0), (2, 2, 16, 0)])
        unknown = groups_of(RIGHT_BORDER, [PARTIAL, PARTIAL, PARTIAL], layers(3, {2: None}), [0] * 256, maps)
        self.assertEqual((summary(unknown), unknown.transparency_unresolved_layers), ([(0, 0, 256, 0), (1, 1, 0, 16), (2, 2, 16, 0)], (2,)))
        decided = groups_of(RIGHT_BORDER, [PARTIAL] * 4, layers(4, {2: None}), [0] * 256,
                            alpha_maps(Alpha1=rgba8_map(128), Alpha2=rgba8_map(255), Alpha3=rgba8_map(255)))
        self.assertEqual((summary(decided), [group.layer_index for group in decided.empty_groups_removed], decided.transparency_unresolved_layers),
                         ([(0, 0, 256, 0), (3, 3, 16, 0)], [1, 2], ()))

    def test_missing_quad_pass_masks_send_every_later_group_quad_through_the_triangle_test(self):
        self.assertEqual(summary(groups_of(INTERIOR, [PARTIAL, PARTIAL], layers(2), (), alpha_maps(Alpha1=rgba8_map(64)))),
                         [(0, 0, 256, 0), (1, 1, 256, 0)])

    def test_post_load_makes_every_last_column_and_last_row_quad_visible_and_keeps_the_rest_authored(self):
        authored = [0] * (SIDE * SIDE // 32)
        authored[5] = 0b101
        orig = post_load_quad_visibility(tuple(authored), SIDE, SIDE)
        row_words = SIDE // 32
        self.assertEqual((orig[5], orig[7], orig[15], orig[0]), (0b101, 1 << 31, 1 << 31, 0))
        self.assertTrue(all(word == 0xffffffff for word in orig[(SIDE - 1) * row_words:]))
        self.assertEqual(sum(bin(word).count('1') for word in orig), 2 + (SIDE - 1) + SIDE)
        with self.assertRaisesRegex(FormatError, 'does not hold a 256 x 256 terrain in whole rows'):
            post_load_quad_visibility(tuple(authored[:-1]), SIDE, SIDE)

    def test_a_seventeenth_group_is_refused_because_triangulate_layer_asserts_pass_below_16(self):
        with self.assertRaisesRegex(FormatError, 'needs group 16; TriangulateLayer asserts pass < 16'):
            groups_of(INTERIOR, [PARTIAL] * 17, layers(17))


class NativeBorderProbeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.probes = read_db23_fixture('border-quads.json')['syntheticNativeProbes']

    def corner_gate(self, maps, edge_turns):
        scanner = SectorCoverageScanner(NATIVE, alpha_maps(**maps))
        return scanner, SectorQuadGate(NATIVE, CORNER, (0,) * 256, ALL_VISIBLE, edge_turns, scanner)

    def triangle_decisions(self, ordinal, prefix, grid, edge_turned, scanner):
        return {f'tri{triangle}': int(pass_should_render_triangle(ordinal, prefix, (), *grid, triangle, edge_turned, scanner).renders)
                for triangle in (FIRST_TRIANGLE, SECOND_TRIANGLE)}

    def test_the_turned_border_quad_probe_passes_triangle_0_alone_and_draws_its_quad_whole(self):
        probe = self.probes['edgeTurnOneBorderQuad']
        width, height, alpha, texel_x, texel_y = (int(value, 0) for value in TURNED_PROBE_ALPHA_SPEC.fullmatch(probe['layer1AlphaSpec']).groups())
        (local_x, local_y), grid = probe['quadLocalXY'], probe['quadGlobalXY']
        self.assertEqual((width, [CORNER['offset'][0] + local_x, CORNER['offset'][1] + local_y], probe['edgeTurnBit'], alpha),
                         (height, grid, 1, PROBE_PARTIAL_ALPHA))
        maps = {'Alpha0': square_rgba8_map(width, alpha, {}), 'Alpha1': square_rgba8_map(width, 0, {(texel_x, texel_y): alpha}),
                'Alpha2': square_rgba8_map(width, 0, {})}
        scanner, gate = self.corner_gate(maps, ALL_EDGE_TURNS)
        prefix = layers(3)
        self.assertEqual((self.triangle_decisions(1, prefix, grid, True, scanner), self.triangle_decisions(2, prefix, grid, True, scanner)),
                         (probe['passShouldRenderTriangle'], probe['layer2AllZeroPassShouldRender']))
        quads, unresolved, _ = gate.group_quads((1,), 1, prefix, (), False)
        self.assertEqual((quads, unresolved, QUAD_TRIANGLES * len(quads), probe['quadSelected']),
                         ((local_y * 16 + local_x,), (), probe['emittedTriangleCount'], True))

    def test_the_later_opaque_probe_rejects_both_earlier_passes_while_pass_0_bypasses_and_a_white_dxt1_layer_never_occludes(self):
        probe = self.probes['laterOpaqueOcclusionAndPass0Bypass']
        occlusion, white = probe['format5OpaqueAll255LaterLayer'], probe['format3Dxt1WhiteLaterLayer']
        grid, prefix = probe['quadGlobalXY'], layers(3)
        self.assertEqual([CORNER['offset'][axis] + probe['quadLocalXY'][axis] for axis in (0, 1)], grid)
        partial = rgba8_map(PROBE_PARTIAL_ALPHA)
        scanner, gate = self.corner_gate({'Alpha0': partial, 'Alpha1': partial, 'Alpha2': rgba8_map(FULL_COVERAGE)}, NO_EDGE_TURNS)
        self.assertEqual([self.triangle_decisions(ordinal, prefix, grid, False, scanner) for ordinal in range(3)],
                         [occlusion[f'pass{ordinal}PassShouldRender'] for ordinal in range(3)])
        self.assertEqual([QUAD_TRIANGLES * len(gate.group_quads((ordinal,), ordinal, prefix, (), False)[0]) for ordinal in range(3)],
                         [occlusion['pass0TotalSectorTris'], occlusion['pass1TotalSectorTris'], occlusion['pass2BorderOnlySectorTris']])
        white_block = bytes.fromhex(white['whiteBlockHex'])
        self.assertEqual(packed565_channel_mean(struct.unpack_from('<H', white_block)[0]), int(white['packed565MeanHex'], 16))
        white_map = LayerAlphaMap('white', DXT1_FORMAT_ID, SIDE, SIDE, white_block * (SIDE * SIDE // 16), None)
        scanner, _ = self.corner_gate({'Alpha0': partial, 'Alpha1': partial, 'Alpha2': white_map}, NO_EDGE_TURNS)
        self.assertEqual((int(scanner.triangle_is_all(prefix[2], *grid, FIRST_TRIANGLE, False, FULL_COVERAGE)),
                          self.triangle_decisions(1, prefix, grid, False, scanner)), (white['isTriangleAll255Result'], white['pass1PassShouldRender']))


class TileBitsTests(unittest.TestCase):
    def tile(self, caches_by_sector, prefix, read_alpha_map=partial_rgba8_alpha_maps):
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

    def test_an_unconverted_layer_is_named_once_where_it_draws_or_where_its_unknown_transparency_keeps_an_earlier_layer(self):
        groups = self.tile({17: [PARTIAL, PARTIAL], 18: [PARTIAL, 0], 19: [PARTIAL, 255]}, layers(2, {1: None}))
        named = {sector.object.rsplit('Sector', 1)[1]: sector_layer_gap_reasons(sector, {1}) for sector in groups.sectors if sector_layer_gap_reasons(sector, {1})}
        self.assertEqual(named, {'17': ('terrain-layer-unconverted:1',), '19': ('terrain-layer-unconverted:1',)})
        converted = {sector.object.rsplit('Sector', 1)[1]: sector_layer_gap_reasons(sector, set()) for sector in groups.sectors
                     if sector_layer_gap_reasons(sector, set())}
        self.assertEqual(converted, {'19': ('terrain-layer-transparency-unresolved:1',)})

    def test_a_drawn_layer_whose_alpha_map_layout_is_unreviewed_names_one_tile_row_because_its_palette_check_cannot_run(self):
        groups = self.tile({17: [PARTIAL, PARTIAL]}, layers(2), alpha_maps(Alpha0=rgba8_map(PROBE_PARTIAL_ALPHA),
                                                                           Alpha1=AlphaMapLayoutUnreviewed('T_x.Alpha1', '123/22')))
        identity = {'path': 'maps/20_21.unr', 'sha256': '0' * 64}
        rows = tile_layer_selection_gap_rows('20_21', 'terrain-material', identity, 'evidence', groups, set())
        self.assertEqual((groups.drawn_layers(), groups.palette_unchecked_alpha_map_layouts), ((0, 1), ((1, '123/22'),)))
        self.assertEqual([(row['reason'], row['sourceIdentity']) for row in rows if row['reason'].startswith('terrain-alpha-map-layout-unreviewed:')],
                         [('terrain-alpha-map-layout-unreviewed:1:123/22', identity)])

    def test_a_drawn_p8_alpha_map_whose_palette_alpha_differs_from_red_refuses_the_tile_and_an_equal_one_draws(self):
        with self.assertRaisesRegex(FormatError, 'hold an alpha other than red'):
            self.tile({17: [PARTIAL, PARTIAL]}, layers(2), alpha_maps(Alpha0=rgba8_map(PROBE_PARTIAL_ALPHA), Alpha1=p8_map_with_palette_alpha_shifted_from_red(1)))
        groups = self.tile({17: [PARTIAL, PARTIAL]}, layers(2), alpha_maps(Alpha0=rgba8_map(PROBE_PARTIAL_ALPHA), Alpha1=p8_map_with_palette_alpha_shifted_from_red(0)))
        self.assertEqual((groups.drawn_layers(), groups.palette_unchecked_alpha_map_layouts), ((0, 1), ()))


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
