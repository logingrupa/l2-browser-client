from array import array
import itertools
import struct
from typing import NamedTuple

from native_catalog.ue2 import FormatError
from world.native_terrain_sectors import bit
from world.terrain_layer_coverage import EMPTY_COVERAGE, FULL_COVERAGE
from world.terrain_sector_layer_selection import (SEAMLESS_BORDER_SECTOR_OFFSET, SEAMLESS_SECTOR_QUADS, SectorCoverageScanner, choose_sector_layers,
                                                  require_seamless_sector_layout)

MAXIMUM_GROUP_PASSES = 16
MINIMUM_QUAD_PASS_MASK_WORDS = 256
SEAMLESS_QUAD_VISIBILITY_BITMAP = 'QuadVisibilityBitmapOrig'
SEAMLESS_EDGE_TURN_BITMAP = 'EdgeTurnBitmapOrig'
QUAD_LAYER_BIT_CAPACITY = 16
FIRST_TRIANGLE = 0
SECOND_TRIANGLE = 1
TRIANGLE_COVERAGE_UNTRACED_REASON_PREFIX = 'terrain-quad-triangle-coverage-untraced:'
LAYER_UNCONVERTED_REASON_PREFIX = 'terrain-layer-unconverted:'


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
    gap_reasons: tuple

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


def untraced_triangle_coverage(layer, local_x, local_y, triangle, edge_turned, value):
    return None


def is_seamless_border_quad(offset, local_x, local_y):
    last_local_quad = SEAMLESS_SECTOR_QUADS - 1
    return ((offset[0] == SEAMLESS_BORDER_SECTOR_OFFSET and local_x == last_local_quad)
            or (offset[1] == SEAMLESS_BORDER_SECTOR_OFFSET and local_y == last_local_quad))


def pass_should_render_triangle(ordinal, retained, local_x, local_y, triangle, edge_turned, triangle_coverage):
    all_zero = triangle_coverage(retained[ordinal], local_x, local_y, triangle, edge_turned, EMPTY_COVERAGE)
    if all_zero is None:
        return None
    if all_zero:
        return False
    for later in retained[ordinal + 1:]:
        if later.is_transparent is True:
            continue
        later_full = triangle_coverage(later, local_x, local_y, triangle, edge_turned, FULL_COVERAGE)
        if later_full is None or (later_full and later.is_transparent is None):
            return None
        if later_full:
            return False
    return True


def quad_passes_triangle_test(ordinal, retained, local_x, local_y, edge_turned, triangle_coverage):
    first = pass_should_render_triangle(ordinal, retained, local_x, local_y, FIRST_TRIANGLE, edge_turned, triangle_coverage)
    if first is True:
        return True
    second = pass_should_render_triangle(ordinal, retained, local_x, local_y, SECOND_TRIANGLE, edge_turned, triangle_coverage)
    if second is True:
        return True
    return None if first is None or second is None else False


class SectorQuadGate:
    def __init__(self, native, sector, quad_pass_masks, visibility_words, edge_turn_words, triangle_coverage):
        self.width, self.offset = native['width'], tuple(sector['offset'])
        self.quad_pass_masks, self.masks_present = quad_pass_masks, len(quad_pass_masks) >= MINIMUM_QUAD_PASS_MASK_WORDS
        self.visibility_words, self.edge_turn_words, self.triangle_coverage = visibility_words, edge_turn_words, triangle_coverage

    def visible_local_quads(self):
        for local_y in range(SEAMLESS_SECTOR_QUADS):
            for local_x in range(SEAMLESS_SECTOR_QUADS):
                if bit(self.visibility_words, self.width, self.offset[0] + local_x, self.offset[1] + local_y):
                    yield local_x, local_y

    def group_quads(self, ordinal, retained):
        if ordinal >= MAXIMUM_GROUP_PASSES:
            raise FormatError(f'sector at {list(self.offset)} needs group {ordinal}; TriangulateLayer asserts pass < 16')
        quads, unresolved = [], []
        for local_x, local_y in self.visible_local_quads():
            local_quad = local_y * SEAMLESS_SECTOR_QUADS + local_x
            if ordinal == 0:
                quads.append(local_quad)
            elif self.masks_present and not is_seamless_border_quad(self.offset, local_x, local_y):
                if self.quad_pass_masks[local_quad] & (1 << ordinal):
                    quads.append(local_quad)
            else:
                edge_turned = bit(self.edge_turn_words, self.width, self.offset[0] + local_x, self.offset[1] + local_y)
                passes = quad_passes_triangle_test(ordinal, retained, local_x, local_y, edge_turned, self.triangle_coverage)
                if passes is True:
                    quads.append(local_quad)
                elif passes is None:
                    unresolved.append(local_quad)
        return tuple(quads), tuple(unresolved)


class GroupHypothesisQuads(NamedTuple):
    original_group_index: int
    quad_indices: frozenset
    unresolved_quad_indices: frozenset


def retained_layer_hypotheses(choice):
    untraced = choice.coverage_untraced_layers
    for kept_count in range(len(untraced) + 1):
        for kept_untraced in itertools.combinations(untraced, kept_count):
            yield tuple(sorted((*choice.retained_layers, *kept_untraced)))


def hypothesis_group_quads(retained_indices, layers_by_index, gate):
    retained = [layers_by_index[index] for index in retained_indices]
    quads_by_layer = {}
    for ordinal, layer in enumerate(retained):
        quads, unresolved = gate.group_quads(ordinal, retained)
        quads_by_layer[layer.index] = GroupHypothesisQuads(ordinal, frozenset(quads), frozenset(unresolved))
    return quads_by_layer


def triangle_coverage_layers(hypotheses, untraced_layers):
    return {index for quads_by_layer in hypotheses for index, quads in quads_by_layer.items()
            if quads.original_group_index > 0 and quads.unresolved_quad_indices and index not in untraced_layers}


def merged_layer_group(layer_index, hypotheses):
    candidates = [quads_by_layer.get(layer_index) for quads_by_layer in hypotheses]
    present = [quads for quads in candidates if quads is not None]
    resolved = frozenset.intersection(*(frozenset() if quads is None else quads.quad_indices for quads in candidates))
    reachable = frozenset().union(*(quads.quad_indices | quads.unresolved_quad_indices for quads in present))
    return SectorLayerGroup(present[0].original_group_index, layer_index, tuple(sorted(resolved)), tuple(sorted(reachable - resolved)))


def sector_layer_groups(sector, serialization, prefix, scanner, gate):
    choice = choose_sector_layers(prefix, serialization.layer_alpha_cache, tuple(sector['offset']), scanner)
    layers_by_index = {layer.index: layer for layer in prefix}
    hypotheses = [hypothesis_group_quads(retained, layers_by_index, gate) for retained in retained_layer_hypotheses(choice)]
    groups, removed = [], []
    for layer_index in sorted({index for quads_by_layer in hypotheses for index in quads_by_layer}):
        group = merged_layer_group(layer_index, hypotheses)
        (groups if group.quad_indices or group.unresolved_quad_indices else removed).append(group)
    triangle_layers = sorted(triangle_coverage_layers(hypotheses, choice.coverage_untraced_layers))
    triangle_reasons = [f'{TRIANGLE_COVERAGE_UNTRACED_REASON_PREFIX}{index}' for index in triangle_layers]
    return SectorLayerGroups(sector['object'], sector['exportIndex'], tuple(sector['offset']), choice.retained_layers, choice.decisions,
                             tuple(groups), tuple(removed), (*choice.gap_reasons, *triangle_reasons))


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


def tile_layer_groups(native, sector_serializations, prefix, read_layer_alpha_map, visibility_words, edge_turn_words,
                      triangle_coverage=untraced_triangle_coverage):
    require_seamless_sector_layout(native)
    if [serialization.export_index for serialization in sector_serializations] != [sector['exportIndex'] for sector in native['sectors']]:
        raise FormatError(f'terrain {native["object"]} sector serializations do not follow its sector references')
    scanner = SectorCoverageScanner(native, read_layer_alpha_map)
    width, height = native['width'], native['height']
    quad_layer_bits, unresolved_quad_layer_bits = array('H', bytes(2 * width * height)), array('H', bytes(2 * width * height))
    sectors, visible_quads = [], 0
    for sector, serialization in zip(native['sectors'], sector_serializations):
        gate = SectorQuadGate(native, sector, serialization.quad_pass_masks, visibility_words, edge_turn_words, triangle_coverage)
        visible_quads += sum(1 for _ in gate.visible_local_quads())
        sectors.append(sector_layer_groups(sector, serialization, prefix, scanner, gate))
        write_sector_quad_bits(sectors[-1], width, quad_layer_bits, unresolved_quad_layer_bits)
    quads_with_layer = sum(1 for drawn, unresolved in zip(quad_layer_bits, unresolved_quad_layer_bits) if drawn or unresolved)
    return TileLayerGroups(width, height, tuple(sectors), quad_layer_bits, unresolved_quad_layer_bits, visible_quads - quads_with_layer)


def sector_unconverted_layer_reasons(sector, unconverted_layers):
    return tuple(f'{LAYER_UNCONVERTED_REASON_PREFIX}{layer}' for layer in sector.drawn_layers() if layer in unconverted_layers)


def quad_layer_bits_little_endian_bytes(bits):
    return struct.pack(f'<{len(bits)}H', *bits)
