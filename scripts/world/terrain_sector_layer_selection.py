from typing import NamedTuple

from native_catalog.ue2 import FormatError
from world.map_actor_properties import property_value
from world.terrain_layer_coverage import EMPTY_COVERAGE, FULL_COVERAGE, AlphaMapCoverage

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


class TerrainSelectionLayer(NamedTuple):
    index: int
    texture: str
    alpha_map: str
    is_transparent: bool | None


class LayerDecision(NamedTuple):
    layer_index: int
    outcome: str
    blocking_layer_index: int | None


class SectorLayerChoice(NamedTuple):
    retained_layers: tuple
    pass_ordinal_layers: tuple
    decisions: tuple
    transparency_unresolved_layers: tuple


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


class SectorCoverageScanner:
    def __init__(self, native, read_layer_alpha_map):
        self.native, self.read_layer_alpha_map = native, read_layer_alpha_map
        self.coverages = {}

    def coverage(self, layer):
        if layer.index not in self.coverages:
            self.coverages[layer.index] = AlphaMapCoverage(self.read_layer_alpha_map(layer.alpha_map), self.native['width'], self.native['height'])
        return self.coverages[layer.index]

    def sector_is_all(self, layer, offset, value):
        return self.coverage(layer).sector_is_all(offset, seamless_scan_extent(offset), value)

    def triangle_is_all(self, layer, grid_x, grid_y, triangle, edge_turned, value):
        return self.coverage(layer).triangle_is_all(grid_x, grid_y, triangle, edge_turned, value)


def covering_layers_through_the_first_opaque(later_layers, is_full):
    covering = []
    for later in later_layers:
        if later.is_transparent is not True and is_full(later):
            covering.append(later)
            if later.is_transparent is False:
                break
    return covering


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
        if self.is_sector_all(layer, EMPTY_COVERAGE):
            return LayerDecision(layer.index, ALL_ZERO_OUTCOME, None)
        covering = covering_layers_through_the_first_opaque(prefix[position + 1:], lambda later: self.is_sector_all(later, FULL_COVERAGE))
        if covering and covering[-1].is_transparent is False:
            return LayerDecision(layer.index, COVERED_OUTCOME, covering[-1].index)
        if covering:
            return LayerDecision(layer.index, TRANSPARENCY_UNRESOLVED_COVER_OUTCOME, covering[0].index)
        return LayerDecision(layer.index, RETAINED_OUTCOME, None)


def choose_sector_layers(prefix, layer_alpha_cache, offset, scanner):
    work = SectorChoiceWork(scanner, layer_alpha_cache, offset)
    decisions = tuple(work.decide(position, prefix) for position in range(len(prefix)))
    unresolved_covers = [decision for decision in decisions if decision.outcome == TRANSPARENCY_UNRESOLVED_COVER_OUTCOME]
    retained = tuple(decision.layer_index for decision in decisions if decision.outcome in (RETAINED_OUTCOME, TRANSPARENCY_UNRESOLVED_COVER_OUTCOME))
    pass_ordinal_layers = tuple(decision.layer_index for decision in decisions if decision.outcome == RETAINED_OUTCOME)
    return SectorLayerChoice(retained, pass_ordinal_layers, decisions, tuple(dict.fromkeys(decision.blocking_layer_index for decision in unresolved_covers)))
