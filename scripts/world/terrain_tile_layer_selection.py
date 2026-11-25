from functools import lru_cache

from world.native_terrain_sectors import native_terrain, read_terrain_bitmap_words
from world.raw_map_step import tile_step_row
from world.terrain_layer_coverage import require_palette_alpha_equal_to_red
from world.terrain_layer_selection_inputs import read_layer_alpha_map, texture_identity_is_transparent
from world.terrain_sector_layer_groups import (SEAMLESS_EDGE_TURN_BITMAP, SEAMLESS_QUAD_VISIBILITY_BITMAP, quad_layer_bit,
                                               sector_unconverted_layer_reasons, tile_layer_groups)
from world.terrain_sector_layer_selection import TerrainSelectionLayer
from world.terrain_sector_serialization import read_terrain_sector_serializations
from world.tile_census_validation import GAP_STATUS
from world.tile_chunk_plan import read_locked_map_package

QUADS_WITHOUT_LAYER_REASON_PREFIX = 'terrain-quads-without-layer:'
SEAMLESS_TRIANGULATION_BITMAPS = (SEAMLESS_QUAD_VISIBILITY_BITMAP, SEAMLESS_EDGE_TURN_BITMAP)


def terrain_selection_layers(prefix_layers, sources):
    return [TerrainSelectionLayer(layer['index'], layer['texture'], layer['alphaMap'], texture_identity_is_transparent(sources, layer['texture']))
            for layer in prefix_layers]


def select_tile_layer_groups(client_root, tile_id, lock_record, terrain_unit, prefix_layers, sources):
    package = read_locked_map_package(client_root, tile_id, lock_record)
    native = native_terrain(package)
    words = read_terrain_bitmap_words(terrain_unit.raw_products, terrain_unit.terrain, native, SEAMLESS_TRIANGULATION_BITMAPS)
    read_alpha_map = lru_cache(maxsize=None)(lambda identity: read_layer_alpha_map(sources.map_sources, identity))
    groups = tile_layer_groups(native, read_terrain_sector_serializations(package, native), terrain_selection_layers(prefix_layers, sources),
                               read_alpha_map, words[SEAMLESS_QUAD_VISIBILITY_BITMAP], words[SEAMLESS_EDGE_TURN_BITMAP])
    alpha_map_by_layer = {layer['index']: layer['alphaMap'] for layer in prefix_layers}
    for layer_index in groups.drawn_layers():
        require_palette_alpha_equal_to_red(read_alpha_map(alpha_map_by_layer[layer_index]))
    return groups


def quads_with_layer_bit(bits, layer_index):
    layer_bit = quad_layer_bit(layer_index)
    return sum(1 for value in bits if value & layer_bit)


def tile_layer_selection_gap_rows(tile_id, step_name, source_identity, evidence, groups, unconverted_layers):
    rows = []
    for sector in groups.sectors:
        reasons = [*sector.gap_reasons, *sector_unconverted_layer_reasons(sector, unconverted_layers)]
        rows.extend(tile_step_row(tile_id, step_name, GAP_STATUS, reason, {**source_identity, 'object': sector.object}, evidence) for reason in reasons)
    if groups.quads_without_layer:
        rows.append(tile_step_row(tile_id, step_name, GAP_STATUS, f'{QUADS_WITHOUT_LAYER_REASON_PREFIX}{groups.quads_without_layer}', source_identity,
                                  evidence))
    return rows
