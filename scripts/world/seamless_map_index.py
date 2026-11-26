import math
from typing import NamedTuple

from world.minimap_radar_route_recipe import read_minimap_radar_route_recipe
from world.terrain_coordinates import f32

SEAMLESS_TABLE_SIDE = 100


class SeamlessMapIndexError(ValueError):
    pass


class SeamlessMapIndex(NamedTuple):
    x: int
    y: int

    def tile_id(self):
        return f'{self.x:02d}_{self.y:02d}'


def zone_sampler_constants():
    sampler = read_minimap_radar_route_recipe()['document']['zoneSampler']
    return sampler['worldOffsetX'], sampler['worldOffsetY'], sampler['tileSize'], sampler['tileBias']


def seamless_integer_coordinate(source_coordinate):
    return math.trunc(f32(source_coordinate))


def seamless_axis_index(source_coordinate, offset, tile_size, bias):
    index = math.trunc((seamless_integer_coordinate(source_coordinate) + offset) / tile_size + bias)
    if not 0 <= index < SEAMLESS_TABLE_SIDE:
        raise SeamlessMapIndexError(f'seamless map index {index} of source coordinate {source_coordinate} lies outside the level table')
    return index


def seamless_map_index(source_x, source_y):
    offset_x, offset_y, tile_size, bias = zone_sampler_constants()
    return SeamlessMapIndex(seamless_axis_index(source_x, offset_x, tile_size, bias), seamless_axis_index(source_y, offset_y, tile_size, bias))
