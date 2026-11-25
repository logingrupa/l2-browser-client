from array import array
import struct
from typing import NamedTuple

from native_catalog.ue2 import FormatError
from world.native_terrain_sectors import bit
from world.terrain_layer_coverage import EMPTY_COVERAGE, FIRST_TRIANGLE, FULL_COVERAGE, SECOND_TRIANGLE
from world.terrain_sector_layer_selection import (SEAMLESS_BORDER_SECTOR_OFFSET, SEAMLESS_SECTOR_QUADS, SectorCoverageScanner, choose_sector_layers,
                                                  covering_layers_through_the_first_opaque, require_seamless_sector_layout)

MAXIMUM_GROUP_PASSES = 16
MINIMUM_QUAD_PASS_MASK_WORDS = 256
AUTHORED_QUAD_VISIBILITY_BITMAP = 'QuadVisibilityBitmap'
AUTHORED_EDGE_TURN_BITMAP = 'EdgeTurnBitmap'
BITMAP_WORD_BITS = 32
LAST_COLUMN_BIT_OF_A_WORD = 1 << (BITMAP_WORD_BITS - 1)
EVERY_BIT_OF_A_WORD = (1 << BITMAP_WORD_BITS) - 1
QUAD_LAYER_BIT_CAPACITY = 16
LAYER_UNCONVERTED_REASON_PREFIX = 'terrain-layer-unconverted:'
LAYER_TRANSPARENCY_UNRESOLVED_REASON_PREFIX = 'terrain-layer-transparency-unresolved:'


class SectorLayerGroup(NamedTuple):
    original_group_index: int
    layer_index: int
    quad_indices: tuple
    unresolved_quad_indices: tuple


class SectorLayerGroups(NamedTuple):
    object: str
    export_index: int
    offset: tuple
    retained_layers: tuple
    decisions: tuple
    groups: tuple
    empty_groups_removed: tuple
    transparency_unresolved_layers: tuple

    def drawn_layers(self):
        return tuple(group.layer_index for group in self.groups)


class TileLayerGroups(NamedTuple):
    width: int
    height: int
    sectors: tuple
    quad_layer_bits: array
    unresolved_quad_layer_bits: array
    quads_without_layer: int

    def drawn_layers(self):
        return tuple(sorted({layer for sector in self.sectors for layer in sector.drawn_layers()}))


class TriangleDecision(NamedTuple):
    renders: bool | None
    transparency_unresolved_layer: int | None


def post_load_quad_visibility(authored_words, width, height):
    if width % BITMAP_WORD_BITS or len(authored_words) * BITMAP_WORD_BITS != width * height:
        raise FormatError(f'quad visibility of {len(authored_words)} words does not hold a {width} x {height} terrain in whole rows')
    row_words = width // BITMAP_WORD_BITS
    last_row_start = (height - 1) * row_words
    return tuple(EVERY_BIT_OF_A_WORD if index >= last_row_start else word | LAST_COLUMN_BIT_OF_A_WORD if index % row_words == row_words - 1 else word
                 for index, word in enumerate(authored_words))


def is_seamless_border_quad(offset, local_x, local_y):
    last_local_quad = SEAMLESS_SECTOR_QUADS - 1
    return ((offset[0] == SEAMLESS_BORDER_SECTOR_OFFSET and local_x == last_local_quad)
            or (offset[1] == SEAMLESS_BORDER_SECTOR_OFFSET and local_y == last_local_quad))


def pass_should_render_triangle(ordinal, retained, grid_x, grid_y, triangle, edge_turned, scanner):
    if scanner.triangle_is_all(retained[ordinal], grid_x, grid_y, triangle, edge_turned, EMPTY_COVERAGE):
        return TriangleDecision(False, None)
    covering = covering_layers_through_the_first_opaque(retained[ordinal + 1:],
                                                        lambda later: scanner.triangle_is_all(later, grid_x, grid_y, triangle, edge_turned, FULL_COVERAGE))
    if covering and covering[-1].is_transparent is False:
        return TriangleDecision(False, None)
    if covering:
        return TriangleDecision(None, covering[0].index)
    return TriangleDecision(True, None)


def quad_passes_triangle_test(ordinal, retained, grid_x, grid_y, edge_turned, scanner):
    first = pass_should_render_triangle(ordinal, retained, grid_x, grid_y, FIRST_TRIANGLE, edge_turned, scanner)
    if first.renders is True:
        return first
    second = pass_should_render_triangle(ordinal, retained, grid_x, grid_y, SECOND_TRIANGLE, edge_turned, scanner)
    if second.renders is True:
        return second
    return first if first.renders is None else second


class SectorQuadGate:
    def __init__(self, native, sector, quad_pass_masks, orig_visibility_words, orig_edge_turn_words, scanner):
        self.width, self.offset = native['width'], tuple(sector['offset'])
        self.quad_pass_masks, self.masks_present = quad_pass_masks, len(quad_pass_masks) >= MINIMUM_QUAD_PASS_MASK_WORDS
        self.orig_visibility_words, self.orig_edge_turn_words, self.scanner = orig_visibility_words, orig_edge_turn_words, scanner

    def visible_local_quads(self):
        for local_y in range(SEAMLESS_SECTOR_QUADS):
            for local_x in range(SEAMLESS_SECTOR_QUADS):
                if bit(self.orig_visibility_words, self.width, self.offset[0] + local_x, self.offset[1] + local_y):
                    yield local_x, local_y

    def group_quads(self, ordinal, retained):
        if ordinal >= MAXIMUM_GROUP_PASSES:
            raise FormatError(f'sector at {list(self.offset)} needs group {ordinal}; TriangulateLayer asserts pass < 16')
        quads, unresolved, transparency_unresolved_layers = [], [], []
        for local_x, local_y in self.visible_local_quads():
            local_quad = local_y * SEAMLESS_SECTOR_QUADS + local_x
            if ordinal == 0:
                quads.append(local_quad)
            elif self.masks_present and not is_seamless_border_quad(self.offset, local_x, local_y):
                if self.quad_pass_masks[local_quad] & (1 << ordinal):
                    quads.append(local_quad)
            else:
                grid_x, grid_y = self.offset[0] + local_x, self.offset[1] + local_y
                edge_turned = bit(self.orig_edge_turn_words, self.width, grid_x, grid_y)
                decision = quad_passes_triangle_test(ordinal, retained, grid_x, grid_y, edge_turned, self.scanner)
                if decision.renders is True:
                    quads.append(local_quad)
                elif decision.renders is None:
                    unresolved.append(local_quad)
                    transparency_unresolved_layers.append(decision.transparency_unresolved_layer)
        return tuple(quads), tuple(unresolved), transparency_unresolved_layers


def pass_ordinal_of_retained_layer(choice, layer_index, offset):
    if layer_index in choice.pass_ordinal_layers:
        return choice.pass_ordinal_layers.index(layer_index)
    if choice.retained_layers.index(layer_index):
        raise FormatError(f'sector at {list(offset)} keeps layer {layer_index} after layer {choice.retained_layers[0]} only because the transparency of a '
                          'later layer covering the sector is unresolved; its serialized pass mask bit is untraced')
    return 0


def sector_layer_groups(sector, serialization, prefix, scanner, gate):
    choice = choose_sector_layers(prefix, serialization.layer_alpha_cache, tuple(sector['offset']), scanner)
    layers_by_index = {layer.index: layer for layer in prefix}
    pass_layers = [layers_by_index[index] for index in choice.pass_ordinal_layers]
    groups, removed, transparency_unresolved_layers = [], [], dict.fromkeys(choice.transparency_unresolved_layers)
    for layer_index in choice.retained_layers:
        ordinal = pass_ordinal_of_retained_layer(choice, layer_index, sector['offset'])
        quads, unresolved, quad_transparency_unresolved_layers = gate.group_quads(ordinal, pass_layers)
        (groups if quads or unresolved else removed).append(SectorLayerGroup(ordinal, layer_index, quads, unresolved))
        transparency_unresolved_layers.update(dict.fromkeys(quad_transparency_unresolved_layers))
    return SectorLayerGroups(sector['object'], sector['exportIndex'], tuple(sector['offset']), choice.retained_layers, choice.decisions,
                             tuple(groups), tuple(removed), tuple(transparency_unresolved_layers))


def quad_layer_bit(layer_index):
    if not 0 <= layer_index < QUAD_LAYER_BIT_CAPACITY:
        raise FormatError(f'authored layer {layer_index} is drawn, but the uint16 quad layer bits hold layers 0 to 15 only')
    return 1 << layer_index


def write_sector_quad_bits(sector, width, quad_layer_bits, unresolved_quad_layer_bits):
    for group in sector.groups:
        layer_bit = quad_layer_bit(group.layer_index)
        for target, local_quads in ((quad_layer_bits, group.quad_indices), (unresolved_quad_layer_bits, group.unresolved_quad_indices)):
            for local_quad in local_quads:
                x = sector.offset[0] + local_quad % SEAMLESS_SECTOR_QUADS
                y = sector.offset[1] + local_quad // SEAMLESS_SECTOR_QUADS
                target[y * width + x] |= layer_bit


def tile_layer_groups(native, sector_serializations, prefix, read_layer_alpha_map, authored_visibility_words, authored_edge_turn_words):
    require_seamless_sector_layout(native)
    if [serialization.export_index for serialization in sector_serializations] != [sector['exportIndex'] for sector in native['sectors']]:
        raise FormatError(f'terrain {native["object"]} sector serializations do not follow its sector references')
    scanner = SectorCoverageScanner(native, read_layer_alpha_map)
    width, height = native['width'], native['height']
    orig_visibility_words = post_load_quad_visibility(authored_visibility_words, width, height)
    quad_layer_bits, unresolved_quad_layer_bits = array('H', bytes(2 * width * height)), array('H', bytes(2 * width * height))
    sectors, visible_quads = [], 0
    for sector, serialization in zip(native['sectors'], sector_serializations):
        gate = SectorQuadGate(native, sector, serialization.quad_pass_masks, orig_visibility_words, authored_edge_turn_words, scanner)
        visible_quads += sum(1 for _ in gate.visible_local_quads())
        sectors.append(sector_layer_groups(sector, serialization, prefix, scanner, gate))
        write_sector_quad_bits(sectors[-1], width, quad_layer_bits, unresolved_quad_layer_bits)
    quads_with_layer = sum(1 for drawn, unresolved in zip(quad_layer_bits, unresolved_quad_layer_bits) if drawn or unresolved)
    return TileLayerGroups(width, height, tuple(sectors), quad_layer_bits, unresolved_quad_layer_bits, visible_quads - quads_with_layer)


def sector_layer_gap_reasons(sector, unconverted_layers):
    unconverted = sorted({layer for layer in (*sector.drawn_layers(), *sector.transparency_unresolved_layers) if layer in unconverted_layers})
    return (*(f'{LAYER_UNCONVERTED_REASON_PREFIX}{layer}' for layer in unconverted),
            *(f'{LAYER_TRANSPARENCY_UNRESOLVED_REASON_PREFIX}{layer}' for layer in sector.transparency_unresolved_layers if layer not in unconverted_layers))


def quad_layer_bits_little_endian_bytes(bits):
    return struct.pack(f'<{len(bits)}H', *bits)
