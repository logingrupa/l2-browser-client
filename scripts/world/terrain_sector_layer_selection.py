from typing import NamedTuple

from native_catalog.ue2 import FormatError
from world.map_actor_properties import property_value
from world.terrain_layer_coverage import EMPTY_COVERAGE, FULL_COVERAGE, AlphaMapCoverage, AlphaMapLayoutUnreviewed

MAXIMUM_LAYER_SLOTS = 32
SEAMLESS_HEIGHTMAP_SIDE = 256
SEAMLESS_SECTOR_GRID_SIDE = 16
SEAMLESS_SECTOR_QUADS = 16
SEAMLESS_BORDER_SECTOR_OFFSET = 240
CACHE_SCAN_REQUIRED = 0xffff
RETAINED_OUTCOME = 'retained'
ALL_ZERO_OUTCOME = 'sector-alpha-all-zero'
COVERED_OUTCOME = 'later-opaque-layer-covers-sector'
TRANSPARENCY_UNRESOLVED_COVER_OUTCOME = 'later-layer-of-unresolved-transparency-covers-sector'
ALPHA_MAP_LAYOUT_UNREVIEWED_OUTCOME = 'sector-alpha-scan-reads-an-unreviewed-texture-layout'
PASS_OUTCOMES = (RETAINED_OUTCOME, ALPHA_MAP_LAYOUT_UNREVIEWED_OUTCOME)
KEPT_OUTCOMES = (*PASS_OUTCOMES, TRANSPARENCY_UNRESOLVED_COVER_OUTCOME)


class TerrainSelectionLayer(NamedTuple):
    index: int
    texture: str
    alpha_map: str
    is_transparent: bool | None


class LayerDecision(NamedTuple):
    layer_index: int
    outcome: str
    blocking_layer_index: int | None
    unresolved_transparency_cover_index: int | None


class SectorLayerChoice(NamedTuple):
    retained_layers: tuple
    pass_ordinal_layers: tuple
    decisions: tuple
    transparency_unresolved_layers: tuple
    presence_undecided_layers: tuple


def object_reference(properties, name):
    reference = property_value(properties, name)
    return reference['object'] if isinstance(reference, dict) and reference.get('object') else None


def layer_object_names(layer):
    return tuple(object_reference(layer['properties'], name) for name in ('Texture', 'AlphaMap'))


def valid_layer_prefix(serialized_layers):
    slots = {layer['index']: layer for layer in serialized_layers}
    if len(slots) != len(serialized_layers):
        raise FormatError('terrain layers repeat a slot index')
    prefix = []
    for index in range(MAXIMUM_LAYER_SLOTS):
        layer = slots.get(index)
        texture, alpha_map = layer_object_names(layer) if layer else (None, None)
        if texture is None or alpha_map is None:
            break
        prefix.append((index, texture, alpha_map))
    return prefix


def require_seamless_sector_layout(native):
    if (native['width'], native['height'], native['sectorsX'], native['sectorsY']) != (SEAMLESS_HEIGHTMAP_SIDE, SEAMLESS_HEIGHTMAP_SIDE,
                                                                                        SEAMLESS_SECTOR_GRID_SIDE, SEAMLESS_SECTOR_GRID_SIDE):
        raise FormatError(f'terrain {native["object"]} is {native["width"]} x {native["height"]} with {native["sectorsX"]} x {native["sectorsY"]} '
                          'sectors; the seamless sector edge rule is traced for 256 x 256 heightmaps with 16 x 16 sectors only')
    for sector in native['sectors']:
        expected_quads = [SEAMLESS_SECTOR_QUADS - (1 if offset == SEAMLESS_BORDER_SECTOR_OFFSET else 0) for offset in sector['offset']]
        if any(offset % SEAMLESS_SECTOR_QUADS for offset in sector['offset']) or sector['quads'] != expected_quads:
            raise FormatError(f'terrain sector {sector["object"]} at {sector["offset"]} holds {sector["quads"]} quads, not {expected_quads}')


def seamless_scan_extent(offset):
    return tuple(SEAMLESS_SECTOR_QUADS - (1 if value >= SEAMLESS_BORDER_SECTOR_OFFSET else 0) for value in offset)


def sector_offset_of_quad(grid_x, grid_y):
    return grid_x - grid_x % SEAMLESS_SECTOR_QUADS, grid_y - grid_y % SEAMLESS_SECTOR_QUADS


class SectorCoverageScanner:
    def __init__(self, native, read_layer_alpha_map):
        self.native, self.read_layer_alpha_map = native, read_layer_alpha_map
        self.coverages = {}
        self.unreviewed_layouts_by_sector = {}

    def coverage(self, layer):
        if layer.index not in self.coverages:
            alpha_map = self.read_layer_alpha_map(layer.alpha_map)
            self.coverages[layer.index] = (alpha_map if isinstance(alpha_map, AlphaMapLayoutUnreviewed)
                                           else AlphaMapCoverage(alpha_map, self.native['width'], self.native['height']))
        return self.coverages[layer.index]

    def read_coverage(self, layer, sector_offset, read):
        coverage = self.coverage(layer)
        if isinstance(coverage, AlphaMapLayoutUnreviewed):
            self.unreviewed_layouts_by_sector.setdefault(tuple(sector_offset), {})[layer.index] = coverage.layout
            return None
        return read(coverage)

    def sector_is_all(self, layer, offset, value):
        return self.read_coverage(layer, offset, lambda coverage: coverage.sector_is_all(offset, seamless_scan_extent(offset), value))

    def triangle_is_all(self, layer, grid_x, grid_y, triangle, edge_turned, value):
        return self.read_coverage(layer, sector_offset_of_quad(grid_x, grid_y),
                                  lambda coverage: coverage.triangle_is_all(grid_x, grid_y, triangle, edge_turned, value))

    def unreviewed_alpha_map_layouts(self, offset):
        return tuple(sorted(self.unreviewed_layouts_by_sector.get(tuple(offset), {}).items()))


class LayerCover(NamedTuple):
    layer: TerrainSelectionLayer
    is_full: bool | None

    def hides(self):
        return self.layer.is_transparent is False and self.is_full is True


def possible_covers_through_the_first_hiding(later_layers, is_full):
    covers = []
    for later in later_layers:
        if later.is_transparent is True:
            continue
        full = is_full(later)
        if full is False:
            continue
        covers.append(LayerCover(later, full))
        if covers[-1].hides():
            break
    return covers


def first_cover_with_unread_alpha(covers):
    return next((cover.layer.index for cover in covers if cover.is_full is None), None)


def first_cover_of_unresolved_transparency(covers):
    return next((cover.layer.index for cover in covers if cover.layer.is_transparent is None), None)


class SectorChoiceWork:
    def __init__(self, scanner, layer_alpha_cache, offset):
        self.scanner, self.layer_alpha_cache, self.offset = scanner, layer_alpha_cache, offset

    def is_sector_all(self, layer, value):
        cache_word = self.layer_alpha_cache[layer.index]
        if cache_word != CACHE_SCAN_REQUIRED:
            return cache_word == value
        return self.scanner.sector_is_all(layer, self.offset, value)

    def decide(self, position, prefix):
        layer = prefix[position]
        empty = self.is_sector_all(layer, EMPTY_COVERAGE)
        if empty is True:
            return LayerDecision(layer.index, ALL_ZERO_OUTCOME, None, None)
        covers = possible_covers_through_the_first_hiding(prefix[position + 1:], lambda later: self.is_sector_all(later, FULL_COVERAGE))
        if covers and covers[-1].hides():
            return LayerDecision(layer.index, COVERED_OUTCOME, covers[-1].layer.index, None)
        unresolved_transparency_cover = first_cover_of_unresolved_transparency(covers)
        if empty is None or first_cover_with_unread_alpha(covers) is not None:
            return LayerDecision(layer.index, ALPHA_MAP_LAYOUT_UNREVIEWED_OUTCOME, first_cover_with_unread_alpha(covers), unresolved_transparency_cover)
        if covers:
            return LayerDecision(layer.index, TRANSPARENCY_UNRESOLVED_COVER_OUTCOME, unresolved_transparency_cover, unresolved_transparency_cover)
        return LayerDecision(layer.index, RETAINED_OUTCOME, None, None)


def choose_sector_layers(prefix, layer_alpha_cache, offset, scanner):
    work = SectorChoiceWork(scanner, layer_alpha_cache, offset)
    decisions = tuple(work.decide(position, prefix) for position in range(len(prefix)))
    unresolved_transparency_covers = (decision.unresolved_transparency_cover_index for decision in decisions)
    retained = tuple(decision.layer_index for decision in decisions if decision.outcome in KEPT_OUTCOMES)
    pass_ordinal_layers = tuple(decision.layer_index for decision in decisions if decision.outcome in PASS_OUTCOMES)
    presence_undecided_layers = tuple(decision.layer_index for decision in decisions if decision.outcome == ALPHA_MAP_LAYOUT_UNREVIEWED_OUTCOME)
    return SectorLayerChoice(retained, pass_ordinal_layers, decisions,
                             tuple(dict.fromkeys(cover for cover in unresolved_transparency_covers if cover is not None)), presence_undecided_layers)
