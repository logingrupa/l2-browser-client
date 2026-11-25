from pathlib import Path
from types import SimpleNamespace
from typing import NamedTuple

REFERENCE_CLIENT = Path('E:/Lineage2-client')


class RealClientTileBsp(NamedTuple):
    model: object
    flags: object
    sky_zones: frozenset


def read_real_client_tile_bsp(add_cleanup, tile_id):
    from test_world_lighting_real_client import reference_class_defaults
    from world.bsp_chunk_geometry import load_bsp_poly_flags
    from world.level_model import read_level_model
    from world.level_zones import read_level_zones, sky_zone_indices
    from world.light_actors import reference_client_class_chains
    from world.raw_map_step import read_tile_map_lock_record
    from world.tile_chunk_plan import read_locked_map_package
    package = read_locked_map_package(REFERENCE_CLIENT, tile_id, read_tile_map_lock_record(tile_id))
    level = read_level_model(package)
    class_defaults = reference_class_defaults(SimpleNamespace(addCleanup=add_cleanup), f'tile-bsp-{tile_id}-')
    sky_zones = sky_zone_indices(read_level_zones(package, level, class_defaults, reference_client_class_chains(class_defaults)))
    return RealClientTileBsp(level.model, load_bsp_poly_flags(), sky_zones)
