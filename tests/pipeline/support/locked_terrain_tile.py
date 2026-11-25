from functools import partial
import json
from pathlib import Path
from typing import NamedTuple

from world.map_actor_properties import BITMAPS, actor_properties, decode_property
from world.native_terrain_sectors import native_terrain
from world.raw_map_step import read_tile_map_lock_record
from world.terrain_layer_selection_inputs import TEXTURE_CLASS, TEXTURE_TRANSPARENCY_FIELDS, read_layer_alpha_map
from world.terrain_sector_layer_groups import AUTHORED_EDGE_TURN_BITMAP, AUTHORED_QUAD_VISIBILITY_BITMAP, tile_layer_groups
from world.terrain_sector_layer_selection import TerrainSelectionLayer, valid_layer_prefix
from world.terrain_sector_serialization import read_terrain_sector_serializations
from world.tile_chunk_plan import read_locked_map_package

CONVERSION_CLIENT_ROOT = Path('E:/Lineage2-client')
TEXTURE_CLASS_DEFAULT_PROGRAM = (Path(__file__).resolve().parents[2] / 'fixtures' / 'environment' / 'skylevel-visibility' / 'material-programs'
                                 / '22da8324961f66f6459c97c874eddcd31f69418d48fcee7fb56d3829e73b55d8.json')
AUTHORED_PROVENANCE = 'authored'
QUAD_PASS_MASK_WORDS = 256


class LockedTerrainTile(NamedTuple):
    tile_id: str
    package: object
    native: dict
    serialized_layers: list
    bitmap_words: dict


def read_locked_terrain_tile(tile_id, client_root=CONVERSION_CLIENT_ROOT):
    package = read_locked_map_package(client_root, tile_id, read_tile_map_lock_record(tile_id))
    native = native_terrain(package)
    properties, _, _, _ = actor_properties(package, package.exports[native['exportIndex'] - 1])
    decoded = [decode_property(package, prop, f'maps/{tile_id}.unr') for prop in properties]
    layers = [{'index': prop['arrayIndex'] or 0, 'properties': prop['value']} for prop in decoded if prop['name'] == 'Layers']
    bitmaps = {prop['name']: prop['value']['words'] for prop in decoded if prop['name'] in BITMAPS}
    return LockedTerrainTile(tile_id, package, native, layers, bitmaps)


def quad_pass_mask_group_count(quad_pass_masks):
    if len(quad_pass_masks) != QUAD_PASS_MASK_WORDS:
        raise AssertionError(f'a sector holds {len(quad_pass_masks)} quad pass mask words, not {QUAD_PASS_MASK_WORDS}')
    combined = 0
    for word in quad_pass_masks:
        combined |= word
    return combined.bit_length()


def texture_class_default_transparency_flags():
    program = json.loads(TEXTURE_CLASS_DEFAULT_PROGRAM.read_text(encoding='utf-8'))
    texture = next(node for node in program['nodes'] if node['class'] == TEXTURE_CLASS)
    fields = {field['field']: field for field in texture['fields'] if field['field'] in TEXTURE_TRANSPARENCY_FIELDS}
    if set(fields) != set(TEXTURE_TRANSPARENCY_FIELDS) or any(field['provenance'] == AUTHORED_PROVENANCE for field in fields.values()):
        raise AssertionError(f'{TEXTURE_CLASS_DEFAULT_PROGRAM.name} does not hold the Engine.Texture class defaults of {TEXTURE_TRANSPARENCY_FIELDS}')
    return {name: bool(field['value']) for name, field in fields.items()}


def texture_export_transparency(map_sources, identity, class_default_flags):
    candidates = map_sources.paths.get(identity.split('.')[0].casefold(), [])
    if len(candidates) != 1:
        return None
    package = map_sources.get(candidates[0])
    items = [item for item in package.exports if item['object'].casefold() == identity.casefold()]
    if len(items) != 1 or items[0]['classObject'] != TEXTURE_CLASS:
        return None
    tags, _ = package.properties(items[0])
    authored = {tag['name']: bool(tag.get('value')) for tag in tags if tag.get('name') in TEXTURE_TRANSPARENCY_FIELDS}
    return any(authored.get(name, class_default_flags[name]) for name in TEXTURE_TRANSPARENCY_FIELDS)


def locked_tile_selection_layers(tile, map_sources):
    class_default_flags = texture_class_default_transparency_flags()
    return [TerrainSelectionLayer(index, texture, alpha_map, texture_export_transparency(map_sources, texture, class_default_flags))
            for index, texture, alpha_map in valid_layer_prefix(tile.serialized_layers)]


def locked_tile_layer_groups(tile, map_sources):
    return tile_layer_groups(tile.native, read_terrain_sector_serializations(tile.package, tile.native), locked_tile_selection_layers(tile, map_sources),
                             partial(read_layer_alpha_map, map_sources), tile.bitmap_words[AUTHORED_QUAD_VISIBILITY_BITMAP],
                             tile.bitmap_words[AUTHORED_EDGE_TURN_BITMAP])
