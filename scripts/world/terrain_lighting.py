from typing import NamedTuple

from native_catalog.ue2 import FormatError
from world.light_actors import LIGHT_BASE_CLASS
from world.terrain_sector_serialization import INTENSITY_INACTIVE, read_terrain_sector_serialization

NULL_LIGHT_REFERENCE = 0


class TerrainSectorLighting(NamedTuple):
    export_index: int
    object: str
    lights: tuple
    shadow_maps: tuple


class ContributingTerrainLighting(NamedTuple):
    sectors: tuple
    skipped_not_light_entries: int


def read_terrain_sector_lighting(package, sector_export_index):
    sector = read_terrain_sector_serialization(package, sector_export_index)
    if sector.intensity_active == INTENSITY_INACTIVE:
        raise FormatError(f'{sector.label} intensityActive is 0, so UpdateShadow keeps the cached TerrainInfo VertexColors, which is not ported')
    return TerrainSectorLighting(sector.export_index, sector.object, sector.lights, sector.shadow_maps)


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
