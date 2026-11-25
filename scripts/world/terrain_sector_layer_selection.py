from typing import NamedTuple

from native_catalog.ue2 import FormatError
from world.map_actor_properties import property_value
from world.terrain_layer_coverage import EMPTY_COVERAGE, FULL_COVERAGE, TRACED_COVERAGE_FORMAT_IDS, AlphaMapCoverage

MAXIMUM_LAYER_SLOTS = 32
SEAMLESS_HEIGHTMAP_SIDE = 256
SEAMLESS_SECTOR_GRID_SIDE = 16
SEAMLESS_SECTOR_QUADS = 16
SEAMLESS_BORDER_SECTOR_OFFSET = 240
CACHE_SCAN_REQUIRED = 0xffff
RETAINED_OUTCOME = 'retained'
ALL_ZERO_OUTCOME = 'sector-alpha-all-zero'
COVERED_OUTCOME = 'later-opaque-layer-covers-sector'
COVERAGE_UNTRACED_OUTCOME = 'sector-coverage-untraced'
ALPHA_MAP_FORMAT_UNPORTED_REASON_PREFIX = 'terrain-alpha-map-format-unported:'
LAYER_TRANSPARENCY_UNRESOLVED_REASON_PREFIX = 'terrain-layer-transparency-unresolved:'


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
    coverage_untraced_layers: tuple
    decisions: tuple
    gap_reasons: tuple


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
        self.alpha_maps, self.coverages = {}, {}

    def alpha_map(self, layer):
        if layer.index not in self.alpha_maps:
            self.alpha_maps[layer.index] = self.read_layer_alpha_map(layer.alpha_map)
        return self.alpha_maps[layer.index]

    def untraced_format_reason(self, layer):
        format_id = self.alpha_map(layer).format_id
        return None if format_id in TRACED_COVERAGE_FORMAT_IDS else f'{ALPHA_MAP_FORMAT_UNPORTED_REASON_PREFIX}{layer.index}:{format_id}'

    def sector_is_all(self, layer, offset, value):
        if layer.index not in self.coverages:
            self.coverages[layer.index] = AlphaMapCoverage(self.alpha_map(layer), self.native['width'], self.native['height'])
        return self.coverages[layer.index].sector_is_all(offset, seamless_scan_extent(offset), value)


class SectorChoiceWork:
    def __init__(self, scanner, layer_alpha_cache, offset):
        self.scanner, self.layer_alpha_cache, self.offset = scanner, layer_alpha_cache, offset
        self.gap_reasons = []

    def is_sector_all(self, layer, value):
        cache_word = self.layer_alpha_cache[layer.index]
        if cache_word != CACHE_SCAN_REQUIRED:
            return cache_word == value
        reason = self.scanner.untraced_format_reason(layer)
        if reason is not None:
            self.note(reason)
            return None
        return self.scanner.sector_is_all(layer, self.offset, value)

    def note(self, reason):
        if reason not in self.gap_reasons:
            self.gap_reasons.append(reason)

    def covering_later_layer(self, later_layers):
        for later in later_layers:
            if later.is_transparent is True:
                continue
            if not self.is_sector_all(later, FULL_COVERAGE):
                continue
            if later.is_transparent is None:
                self.note(f'{LAYER_TRANSPARENCY_UNRESOLVED_REASON_PREFIX}{later.index}')
                continue
            return later
        return None

    def decide(self, position, prefix):
        layer = prefix[position]
        all_zero = self.is_sector_all(layer, EMPTY_COVERAGE)
        if all_zero is None:
            return LayerDecision(layer.index, COVERAGE_UNTRACED_OUTCOME, None)
        if all_zero:
            return LayerDecision(layer.index, ALL_ZERO_OUTCOME, None)
        blocker = self.covering_later_layer(prefix[position + 1:])
        if blocker is not None:
            return LayerDecision(layer.index, COVERED_OUTCOME, blocker.index)
        return LayerDecision(layer.index, RETAINED_OUTCOME, None)


def choose_sector_layers(prefix, layer_alpha_cache, offset, scanner):
    work = SectorChoiceWork(scanner, layer_alpha_cache, offset)
    decisions = tuple(work.decide(position, prefix) for position in range(len(prefix)))
    retained = tuple(decision.layer_index for decision in decisions if decision.outcome == RETAINED_OUTCOME)
    untraced = tuple(decision.layer_index for decision in decisions if decision.outcome == COVERAGE_UNTRACED_OUTCOME)
    return SectorLayerChoice(retained, untraced, decisions, tuple(work.gap_reasons))
