from typing import NamedTuple

from native_catalog.ue2 import FormatError
from world.light_actors import LIGHT_BASE_CLASS

TERRAIN_SECTOR_CLASS = 'Engine.TerrainSector'
SECTOR_HEAD_INTEGERS = 4
SECTOR_HEAD_FLOATS = 6
SECTOR_VISIBILITY_MASK_WORDS = 32
MAXIMUM_SECTOR_LIGHTS = 65_536
MAXIMUM_SECTOR_BYTES = 1 << 20
MAXIMUM_SHADOW_MAPS = 64
MAXIMUM_TEXTURE_INFO_WORDS = 65_536
INTENSITY_INACTIVE = 0
INTENSITY_ACTIVE = 1
NULL_LIGHT_REFERENCE = 0


class TerrainSectorLight(NamedTuple):
    light_reference: int
    visibility_bits: bytes


class TerrainSectorLighting(NamedTuple):
    export_index: int
    object: str
    lights: tuple
    shadow_maps: tuple


class ContributingTerrainLighting(NamedTuple):
    sectors: tuple
    skipped_not_light_entries: int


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


def read_sector_intensity_shadow_maps(reader, label):
    intensity_active = reader.number('i')
    if intensity_active == INTENSITY_INACTIVE:
        raise FormatError(f'{label} intensityActive is 0, so UpdateShadow keeps the cached TerrainInfo VertexColors, which is not ported')
    if intensity_active != INTENSITY_ACTIVE:
        raise FormatError(f'{label} intensityActive is {intensity_active}, not the int32 boolean 0 or 1')
    count = reader.number('i')
    if not 0 <= count <= MAXIMUM_SHADOW_MAPS:
        raise FormatError(f'{label} declares {count} shadow maps')
    return tuple(counted_bytes(reader, f'{label} shadow map') for _ in range(count))


def skip_sector_render_tail(reader, label):
    for _ in range(SECTOR_VISIBILITY_MASK_WORDS):
        reader.number('h')
    word_count = reader.compact()
    if not 0 <= word_count <= MAXIMUM_TEXTURE_INFO_WORDS:
        raise FormatError(f'{label} declares {word_count} texture info words')
    reader.take(2 * word_count)


def read_terrain_sector_lighting(package, sector_export_index):
    sector = package.exports[sector_export_index - 1]
    if sector['classObject'] != TERRAIN_SECTOR_CLASS:
        raise FormatError(f'export {sector_export_index} is a {sector["classObject"]}, not a terrain sector')
    label = f'terrain sector {sector["object"]}'
    _, reader = package.properties(sector)
    skip_sector_head(reader)
    lights = read_sector_lights(reader, label)
    shadow_maps = read_sector_intensity_shadow_maps(reader, label)
    skip_sector_render_tail(reader, label)
    if reader.position != reader.end:
        raise FormatError(f'{label} holds {reader.end - reader.position} bytes after its lighting')
    return TerrainSectorLighting(sector_export_index, sector['object'], lights, shadow_maps)


def read_terrain_lighting(package, terrain):
    return tuple(read_terrain_sector_lighting(package, sector['exportIndex']) for sector in terrain['sectors'])


def terrain_light_reference_may_contribute(package, class_chains, light_reference):
    if light_reference == NULL_LIGHT_REFERENCE:
        return False
    if not 1 <= light_reference <= len(package.exports):
        raise FormatError(f'terrain sector light reference {light_reference} is not a map export')
    class_object = package.exports[light_reference - 1]['classObject']
    return class_chains.chain(class_object) is None or class_chains.is_subclass(class_object, LIGHT_BASE_CLASS)


def contributing_terrain_lighting(package, class_chains, sectors):
    kept_sectors, skipped_not_light_entries = [], 0
    for sector in sectors:
        lights = tuple(light for light in sector.lights if terrain_light_reference_may_contribute(package, class_chains, light.light_reference))
        skipped_not_light_entries += len(sector.lights) - len(lights)
        kept_sectors.append(sector._replace(lights=lights))
    return ContributingTerrainLighting(tuple(kept_sectors), skipped_not_light_entries)
