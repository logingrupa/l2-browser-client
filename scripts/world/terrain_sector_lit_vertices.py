from typing import NamedTuple

from native_catalog.ue2 import FormatError
from world.terrain_coordinates import f32
from world.terrain_seam_strip import COLUMN_NEIGHBOUR_ROLE, ROW_NEIGHBOUR_ROLE, edge_vertex_normal, far_vertex_point

SEAMLESS_SECTOR_QUADS = 16
SEAMLESS_SECTORS_PER_AXIS = 16
SEAMLESS_EDGE_SECTOR_OFFSET = (SEAMLESS_SECTORS_PER_AXIS - 1) * SEAMLESS_SECTOR_QUADS
SECTOR_VERTICES_PER_AXIS = SEAMLESS_SECTOR_QUADS + 1
SECTOR_VERTEX_COUNT = SECTOR_VERTICES_PER_AXIS * SECTOR_VERTICES_PER_AXIS
SEAMLESS_SECTOR_COUNT = SEAMLESS_SECTORS_PER_AXIS * SEAMLESS_SECTORS_PER_AXIS
BITS_PER_MASK_BYTE = 8


class TerrainSectorLitVertex(NamedTuple):
    vertex: int
    position: tuple
    normal: tuple


class TerrainSectorLitVertices(NamedTuple):
    offset: tuple
    rows: tuple
    world_box: tuple


def require_seamless_sector_offsets(native):
    offsets = [tuple(sector['offset']) for sector in native['sectors']]
    if len(offsets) != SEAMLESS_SECTOR_COUNT:
        raise FormatError(f'Seamless terrain needs {SEAMLESS_SECTOR_COUNT} sectors, the TerrainInfo lists {len(offsets)}')
    for offset in offsets:
        if any(value % SEAMLESS_SECTOR_QUADS or not 0 <= value <= SEAMLESS_EDGE_SECTOR_OFFSET for value in offset):
            raise FormatError(f'Terrain sector offset {list(offset)} is not a multiple of {SEAMLESS_SECTOR_QUADS} '
                              f'in 0..{SEAMLESS_EDGE_SECTOR_OFFSET}')
    return offsets


def mask_bit_is_set_or_past_serialized_mask(visibility_bits, vertex):
    byte_index = vertex // BITS_PER_MASK_BYTE
    return byte_index >= len(visibility_bits) or bool(visibility_bits[byte_index] >> (vertex % BITS_PER_MASK_BYTE) & 1)


def sector_lit_vertex_indices(sector_lighting):
    return [vertex for vertex in range(SECTOR_VERTEX_COUNT)
            if any(mask_bit_is_set_or_past_serialized_mask(light.visibility_bits, vertex) for light in sector_lighting.lights)]


def sector_vertex_position(native, points, sample_x, sample_y):
    width, height = native['width'], native['height']
    clamped_point = points[min(sample_y, height - 1) * width + min(sample_x, width - 1)]
    if sample_x < width and sample_y < height:
        return tuple(clamped_point)
    return tuple(far_vertex_point(native, sample_x, sample_y, clamped_point[2]))


def stitched_sector_vertex_position(native, points, rim_heights, sample_x, sample_y):
    width, height = native['width'], native['height']
    if sample_y == height and sample_x < width and rim_heights[ROW_NEIGHBOUR_ROLE] is not None:
        return tuple(far_vertex_point(native, sample_x, sample_y, rim_heights[ROW_NEIGHBOUR_ROLE][sample_x]))
    if sample_x == width and sample_y < height and rim_heights[COLUMN_NEIGHBOUR_ROLE] is not None:
        return tuple(far_vertex_point(native, sample_x, sample_y, rim_heights[COLUMN_NEIGHBOUR_ROLE][sample_y]))
    return sector_vertex_position(native, points, sample_x, sample_y)


def sector_lit_vertex_row(native, points, edge_turn_words, rim_heights, offset, vertex):
    sample_x = offset[0] + vertex % SECTOR_VERTICES_PER_AXIS
    sample_y = offset[1] + vertex // SECTOR_VERTICES_PER_AXIS
    normal = edge_vertex_normal(points, edge_turn_words, native['width'], native['height'], sample_x, sample_y)
    return TerrainSectorLitVertex(vertex, stitched_sector_vertex_position(native, points, rim_heights, sample_x, sample_y),
                                  tuple(f32(component) for component in normal))


def sector_world_box(native, points, offset):
    corners = [sector_vertex_position(native, points, offset[0] + quad_x, offset[1] + quad_y)
               for quad_x, quad_y in ((0, 0), (0, SEAMLESS_SECTOR_QUADS), (SEAMLESS_SECTOR_QUADS, SEAMLESS_SECTOR_QUADS), (SEAMLESS_SECTOR_QUADS, 0))]
    return (*(min(corner[axis] for corner in corners) for axis in range(3)), *(max(corner[axis] for corner in corners) for axis in range(3)))


def terrain_sector_lit_vertices(native, points, edge_turn_words, sectors_lighting, rim_heights):
    offsets = require_seamless_sector_offsets(native)
    if [sector['exportIndex'] for sector in native['sectors']] != [sector.export_index for sector in sectors_lighting]:
        raise FormatError('Terrain sector lighting rows differ from the TerrainInfo sector order')
    result = []
    for offset, sector_lighting in zip(offsets, sectors_lighting):
        result.append(TerrainSectorLitVertices(offset, tuple(sector_lit_vertex_row(native, points, edge_turn_words, rim_heights, offset, vertex)
                                                             for vertex in sector_lit_vertex_indices(sector_lighting)),
                                               sector_world_box(native, points, offset)))
    return tuple(result)
