from typing import NamedTuple

from native_catalog.ue2 import FormatError

TERRAIN_SECTOR_CLASS = 'Engine.TerrainSector'
SECTOR_HEAD_INTEGERS = 4
SECTOR_HEAD_FLOATS = 6
LAYER_ALPHA_CACHE_WORDS = 32
MAXIMUM_SECTOR_LIGHTS = 65_536
MAXIMUM_SECTOR_BYTES = 1 << 20
MAXIMUM_SHADOW_MAPS = 64
MAXIMUM_QUAD_PASS_MASK_WORDS = 65_536
INTENSITY_INACTIVE = 0
INTENSITY_ACTIVE = 1


class TerrainSectorLight(NamedTuple):
    light_reference: int
    visibility_bits: bytes


class TerrainSectorSerialization(NamedTuple):
    export_index: int
    object: str
    label: str
    lights: tuple
    intensity_active: int
    shadow_maps: tuple
    layer_alpha_cache: tuple
    quad_pass_masks: tuple


def counted_bytes(reader, label):
    byte_count = reader.compact()
    if not 0 <= byte_count <= MAXIMUM_SECTOR_BYTES:
        raise FormatError(f'{label} declares {byte_count} bytes')
    return bytes(reader.take(byte_count))


def skip_sector_head(reader):
    reader.compact()
    for _ in range(SECTOR_HEAD_INTEGERS):
        reader.number('i')
    for _ in range(SECTOR_HEAD_FLOATS):
        reader.number('f')
    reader.number('B')


def read_sector_lights(reader, label):
    count = reader.compact()
    if not 0 <= count <= MAXIMUM_SECTOR_LIGHTS:
        raise FormatError(f'{label} declares {count} lights')
    return tuple(TerrainSectorLight(reader.compact(), counted_bytes(reader, f'{label} light visibility')) for _ in range(count))


def read_sector_intensity_active(reader, label):
    intensity_active = reader.number('i')
    if intensity_active not in (INTENSITY_INACTIVE, INTENSITY_ACTIVE):
        raise FormatError(f'{label} intensityActive is {intensity_active}, not the int32 boolean 0 or 1')
    return intensity_active


def read_sector_shadow_maps(reader, label):
    count = reader.number('i')
    if not 0 <= count <= MAXIMUM_SHADOW_MAPS:
        raise FormatError(f'{label} declares {count} shadow maps')
    return tuple(counted_bytes(reader, f'{label} shadow map') for _ in range(count))


def read_sector_layer_alpha_cache(reader):
    return tuple(reader.number('H') for _ in range(LAYER_ALPHA_CACHE_WORDS))


def read_sector_quad_pass_masks(reader, label):
    word_count = reader.compact()
    if not 0 <= word_count <= MAXIMUM_QUAD_PASS_MASK_WORDS:
        raise FormatError(f'{label} declares {word_count} quad pass mask words')
    return tuple(reader.number('H') for _ in range(word_count))


def read_terrain_sector_serialization(package, sector_export_index):
    sector = package.exports[sector_export_index - 1]
    if sector['classObject'] != TERRAIN_SECTOR_CLASS:
        raise FormatError(f'export {sector_export_index} is a {sector["classObject"]}, not a terrain sector')
    label = f'terrain sector {sector["object"]}'
    _, reader = package.properties(sector)
    skip_sector_head(reader)
    lights = read_sector_lights(reader, label)
    intensity_active = read_sector_intensity_active(reader, label)
    shadow_maps = read_sector_shadow_maps(reader, label)
    layer_alpha_cache = read_sector_layer_alpha_cache(reader)
    quad_pass_masks = read_sector_quad_pass_masks(reader, label)
    if reader.position != reader.end:
        raise FormatError(f'{label} holds {reader.end - reader.position} bytes after its quad pass masks')
    return TerrainSectorSerialization(sector_export_index, sector['object'], label, lights, intensity_active, shadow_maps,
                                      layer_alpha_cache, quad_pass_masks)


def read_terrain_sector_serializations(package, native):
    return tuple(read_terrain_sector_serialization(package, sector['exportIndex']) for sector in native['sectors'])
