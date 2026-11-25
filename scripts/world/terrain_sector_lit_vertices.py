from typing import NamedTuple

from native_catalog.ue2 import FormatError
from world.terrain_coordinates import f32
from world.terrain_seam_strip import edge_vertex_normal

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
    serialized_colour_bgra: bytes


class TerrainSectorLitVertices(NamedTuple):
    offset: tuple
    rows: tuple


def require_seamless_sector_offsets(native):
    offsets = [tuple(sector['offset']) for sector in native['sectors']]
    if len(offsets) != SEAMLESS_SECTOR_COUNT:
        raise FormatError(f'Seamless terrain needs {SEAMLESS_SECTOR_COUNT} sectors, the TerrainInfo lists {len(offsets)}')
    for offset in offsets:
        if any(value % SEAMLESS_SECTOR_QUADS or not 0 <= value <= SEAMLESS_EDGE_SECTOR_OFFSET for value in offset):
            raise FormatError(f'Terrain sector offset {list(offset)} is not a multiple of {SEAMLESS_SECTOR_QUADS} '
                              f'in 0..{SEAMLESS_EDGE_SECTOR_OFFSET}')
    return offsets


def is_interior_sector(offset):
    return all(value < SEAMLESS_EDGE_SECTOR_OFFSET for value in offset)


def mask_bit_is_set(visibility_bits, vertex):
    byte_index = vertex // BITS_PER_MASK_BYTE
    return byte_index < len(visibility_bits) and bool(visibility_bits[byte_index] >> (vertex % BITS_PER_MASK_BYTE) & 1)


def sector_lit_vertex_indices(sector_lighting):
    return [vertex for vertex in range(SECTOR_VERTEX_COUNT)
            if any(mask_bit_is_set(light.visibility_bits, vertex) for light in sector_lighting.lights)]


def serialized_colour_bgra(native, sample_x, sample_y):
    start = (sample_y * native['width'] + sample_x) * 4
    red, green, blue, alpha = native['vertexColorsBGRA'][start:start + 4]
    return bytes((blue, green, red, alpha))


def sector_lit_vertex_row(native, points, edge_turn_words, offset, vertex):
    sample_x = offset[0] + vertex % SECTOR_VERTICES_PER_AXIS
    sample_y = offset[1] + vertex // SECTOR_VERTICES_PER_AXIS
    normal = edge_vertex_normal(points, edge_turn_words, native['width'], native['height'], sample_x, sample_y)
    return TerrainSectorLitVertex(vertex, tuple(points[sample_y * native['width'] + sample_x]), tuple(f32(component) for component in normal),
                                  serialized_colour_bgra(native, sample_x, sample_y))


def terrain_sector_lit_vertices(native, points, edge_turn_words, sectors_lighting):
    offsets = require_seamless_sector_offsets(native)
    if [sector['exportIndex'] for sector in native['sectors']] != [sector.export_index for sector in sectors_lighting]:
        raise FormatError('Terrain sector lighting rows differ from the TerrainInfo sector order')
    result = []
    for offset, sector_lighting in zip(offsets, sectors_lighting):
        vertices = sector_lit_vertex_indices(sector_lighting) if is_interior_sector(offset) else []
        result.append(TerrainSectorLitVertices(offset, tuple(sector_lit_vertex_row(native, points, edge_turn_words, offset, vertex)
                                                             for vertex in vertices)))
    return tuple(result)
