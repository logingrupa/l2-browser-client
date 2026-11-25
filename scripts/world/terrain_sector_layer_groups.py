from array import array
import struct
from typing import NamedTuple

from native_catalog.ue2 import FormatError
from world.native_terrain_sectors import bit
from world.terrain_layer_coverage import (EMPTY_COVERAGE, FIRST_TRIANGLE, FULL_COVERAGE, SECOND_TRIANGLE, AlphaMapLayoutUnreviewed,
                                          require_palette_alpha_equal_to_red)
from world.terrain_sector_layer_selection import (SEAMLESS_BORDER_SECTOR_OFFSET, SEAMLESS_SECTOR_QUADS, SectorCoverageScanner, choose_sector_layers,
                                                  first_cover_of_unresolved_transparency, possible_covers_through_the_first_hiding,
                                                  require_seamless_sector_layout)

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
ALPHA_MAP_LAYOUT_UNREVIEWED_REASON_PREFIX = 'terrain-alpha-map-layout-unreviewed:'


class SectorLayerGroup(NamedTuple):
    original_group_index: int | None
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
    unreviewed_alpha_map_layouts: tuple

    def drawn_layers(self):
        return tuple(group.layer_index for group in self.groups)


class TileLayerGroups(NamedTuple):
    width: int
    height: int
    sectors: tuple
    quad_layer_bits: array
    unresolved_quad_layer_bits: array
    quads_without_layer: int
    palette_unchecked_alpha_map_layouts: tuple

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


def later_pass_covers_triangle(later, presence_undecided_layers, grid_x, grid_y, triangle, edge_turned, scanner):
    full = scanner.triangle_is_all(later, grid_x, grid_y, triangle, edge_turned, FULL_COVERAGE)
    return None if full is True and later.index in presence_undecided_layers else full


def pass_should_render_triangle(position, retained, presence_undecided_layers, grid_x, grid_y, triangle, edge_turned, scanner):
    empty = scanner.triangle_is_all(retained[position], grid_x, grid_y, triangle, edge_turned, EMPTY_COVERAGE)
    if empty is True:
        return TriangleDecision(False, None)
    covers = possible_covers_through_the_first_hiding(
        retained[position + 1:], lambda later: later_pass_covers_triangle(later, presence_undecided_layers, grid_x, grid_y, triangle, edge_turned, scanner))
    if covers and covers[-1].hides():
        return TriangleDecision(False, None)
    if empty is None or covers:
        return TriangleDecision(None, first_cover_of_unresolved_transparency(covers))
    return TriangleDecision(True, None)


def quad_passes_triangle_test(position, retained, presence_undecided_layers, grid_x, grid_y, edge_turned, scanner):
    first = pass_should_render_triangle(position, retained, presence_undecided_layers, grid_x, grid_y, FIRST_TRIANGLE, edge_turned, scanner)
    if first.renders is True:
        return first
    second = pass_should_render_triangle(position, retained, presence_undecided_layers, grid_x, grid_y, SECOND_TRIANGLE, edge_turned, scanner)
    if second.renders is True:
        return second
    return first if first.renders is None else second


class SectorQuadGate:
    def __init__(self, native, sector, quad_pass_masks, post_load_visibility_words, authored_edge_turn_words, scanner):
        self.width, self.offset = native['width'], tuple(sector['offset'])
        self.quad_pass_masks, self.masks_present = quad_pass_masks, len(quad_pass_masks) >= MINIMUM_QUAD_PASS_MASK_WORDS
        self.post_load_visibility_words, self.authored_edge_turn_words, self.scanner = post_load_visibility_words, authored_edge_turn_words, scanner

    def visible_local_quads(self):
        for local_y in range(SEAMLESS_SECTOR_QUADS):
            for local_x in range(SEAMLESS_SECTOR_QUADS):
                if bit(self.post_load_visibility_words, self.width, self.offset[0] + local_x, self.offset[1] + local_y):
                    yield local_x, local_y

    def reads_quad_pass_mask(self, local_x, local_y):
        return self.masks_present and not is_seamless_border_quad(self.offset, local_x, local_y)

    def quad_renders_at_ordinal(self, ordinal, local_quad, triangle):
        if ordinal == 0:
            return True
        if triangle is None:
            return bool(self.quad_pass_masks[local_quad] & (1 << ordinal))
        return triangle.renders

    def group_quads(self, ordinals, position, retained, presence_undecided_layers, layer_presence_undecided):
        if max(ordinals) >= MAXIMUM_GROUP_PASSES:
            raise FormatError(f'sector at {list(self.offset)} needs group {max(ordinals)}; TriangulateLayer asserts pass < 16')
        quads, unresolved, transparency_unresolved_layers = [], [], []
        for local_x, local_y in self.visible_local_quads():
            local_quad = local_y * SEAMLESS_SECTOR_QUADS + local_x
            triangle = None
            if any(ordinals) and not self.reads_quad_pass_mask(local_x, local_y):
                grid_x, grid_y = self.offset[0] + local_x, self.offset[1] + local_y
                triangle = quad_passes_triangle_test(position, retained, presence_undecided_layers, grid_x, grid_y,
                                                     bit(self.authored_edge_turn_words, self.width, grid_x, grid_y), self.scanner)
            renders = {self.quad_renders_at_ordinal(ordinal, local_quad, triangle) for ordinal in ordinals}
            if layer_presence_undecided:
                renders.add(False)
            if renders == {True}:
                quads.append(local_quad)
            elif renders != {False}:
                unresolved.append(local_quad)
            if triangle is not None and triangle.transparency_unresolved_layer is not None:
                transparency_unresolved_layers.append(triangle.transparency_unresolved_layer)
        return tuple(quads), tuple(unresolved), transparency_unresolved_layers


def candidate_pass_ordinals(choice, layer_index, offset):
    if layer_index in choice.pass_ordinal_layers:
        position = choice.pass_ordinal_layers.index(layer_index)
        undecided_before = sum(1 for index in choice.pass_ordinal_layers[:position] if index in choice.presence_undecided_layers)
        return position, tuple(range(position - undecided_before, position + 1))
    if choice.retained_layers.index(layer_index):
        raise FormatError(f'sector at {list(offset)} keeps layer {layer_index} after layer {choice.retained_layers[0]} only because the transparency of a '
                          'later layer covering the sector is unresolved; its serialized pass mask bit is untraced')
    return None, (0,)


def sector_layer_groups(sector, serialization, prefix, scanner, gate):
    choice = choose_sector_layers(prefix, serialization.layer_alpha_cache, tuple(sector['offset']), scanner)
    layers_by_index = {layer.index: layer for layer in prefix}
    pass_layers = [layers_by_index[index] for index in choice.pass_ordinal_layers]
    groups, removed, transparency_unresolved_layers = [], [], dict.fromkeys(choice.transparency_unresolved_layers)
    for layer_index in choice.retained_layers:
        position, ordinals = candidate_pass_ordinals(choice, layer_index, sector['offset'])
        quads, unresolved, quad_transparency_unresolved_layers = gate.group_quads(ordinals, position, pass_layers, choice.presence_undecided_layers,
                                                                                  layer_index in choice.presence_undecided_layers)
        original_group_index = ordinals[0] if len(ordinals) == 1 else None
        (groups if quads or unresolved else removed).append(SectorLayerGroup(original_group_index, layer_index, quads, unresolved))
        transparency_unresolved_layers.update(dict.fromkeys(quad_transparency_unresolved_layers))
    return SectorLayerGroups(sector['object'], sector['exportIndex'], tuple(sector['offset']), choice.retained_layers, choice.decisions,
                             tuple(groups), tuple(removed), tuple(transparency_unresolved_layers), scanner.unreviewed_alpha_map_layouts(sector['offset']))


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


def palette_unchecked_drawn_alpha_map_layouts(drawn_layers, prefix, read_layer_alpha_map):
    alpha_map_by_layer = {layer.index: layer.alpha_map for layer in prefix}
    unchecked = []
    for layer_index in drawn_layers:
        alpha_map = read_layer_alpha_map(alpha_map_by_layer[layer_index])
        if isinstance(alpha_map, AlphaMapLayoutUnreviewed):
            unchecked.append((layer_index, alpha_map.layout))
        else:
            require_palette_alpha_equal_to_red(alpha_map)
    return tuple(unchecked)


def tile_layer_groups(native, sector_serializations, prefix, read_layer_alpha_map, authored_visibility_words, authored_edge_turn_words):
    require_seamless_sector_layout(native)
    if [serialization.export_index for serialization in sector_serializations] != [sector['exportIndex'] for sector in native['sectors']]:
        raise FormatError(f'terrain {native["object"]} sector serializations do not follow its sector references')
    scanner = SectorCoverageScanner(native, read_layer_alpha_map)
    width, height = native['width'], native['height']
    post_load_visibility_words = post_load_quad_visibility(authored_visibility_words, width, height)
    quad_layer_bits, unresolved_quad_layer_bits = array('H', bytes(2 * width * height)), array('H', bytes(2 * width * height))
    sectors, visible_quads = [], 0
    for sector, serialization in zip(native['sectors'], sector_serializations):
        gate = SectorQuadGate(native, sector, serialization.quad_pass_masks, post_load_visibility_words, authored_edge_turn_words, scanner)
        visible_quads += sum(1 for _ in gate.visible_local_quads())
        sectors.append(sector_layer_groups(sector, serialization, prefix, scanner, gate))
        write_sector_quad_bits(sectors[-1], width, quad_layer_bits, unresolved_quad_layer_bits)
    quads_with_layer = sum(1 for drawn, unresolved in zip(quad_layer_bits, unresolved_quad_layer_bits) if drawn or unresolved)
    drawn_layers = sorted({layer for sector in sectors for layer in sector.drawn_layers()})
    return TileLayerGroups(width, height, tuple(sectors), quad_layer_bits, unresolved_quad_layer_bits, visible_quads - quads_with_layer,
                           palette_unchecked_drawn_alpha_map_layouts(drawn_layers, prefix, read_layer_alpha_map))


def alpha_map_layout_unreviewed_reason(layer_index, layout):
    return f'{ALPHA_MAP_LAYOUT_UNREVIEWED_REASON_PREFIX}{layer_index}:{layout}'


def sector_layer_gap_reasons(sector, unconverted_layers):
    unconverted = sorted({layer for layer in (*sector.drawn_layers(), *sector.transparency_unresolved_layers) if layer in unconverted_layers})
    return (*(f'{LAYER_UNCONVERTED_REASON_PREFIX}{layer}' for layer in unconverted),
            *(f'{LAYER_TRANSPARENCY_UNRESOLVED_REASON_PREFIX}{layer}' for layer in sector.transparency_unresolved_layers if layer not in unconverted_layers),
            *(alpha_map_layout_unreviewed_reason(layer, layout) for layer, layout in sector.unreviewed_alpha_map_layouts))


def quad_layer_bits_little_endian_bytes(bits):
    return struct.pack(f'<{len(bits)}H', *bits)
