from native_catalog.ue2 import FormatError
from world.native_terrain_sectors import bit
from world.terrain_coordinates import xyz
from world.typed_payload import TypedPayloadArray

QUAD_VISIBILITY_BITMAP = 'QuadVisibilityBitmap'
EDGE_TURN_BITMAP = 'EdgeTurnBitmap'
LAST_COLUMN_EDGE_TURN_FIELD = 'lastColumnEdgeTurn'
LAST_ROW_EDGE_TURN_FIELD = 'lastRowEdgeTurn'


def chunk_vertex_rectangle(native, chunk):
    sectors_by_offset = {tuple(sector['offset']): sector for sector in native['sectors']}
    first_column, first_row = chunk['sectorRectangle']['minOffset']
    last_sector = sectors_by_offset.get(tuple(chunk['sectorRectangle']['maxOffset']))
    if last_sector is None or (first_column, first_row) not in sectors_by_offset:
        raise FormatError(f'Chunk {chunk["chunkId"]} sector rectangle names no native sector origin')
    last_column = last_sector['offset'][0] + last_sector['quads'][0]
    last_row = last_sector['offset'][1] + last_sector['quads'][1]
    return first_column, first_row, last_column - first_column + 1, last_row - first_row + 1


def quad_origins_through_heightmap_edge(first_vertex, vertex_count, heightmap_size):
    last_vertex = first_vertex + vertex_count - 1
    return range(first_vertex, last_vertex + 1 if last_vertex == heightmap_size - 1 else last_vertex)


def last_column_and_row_edge_turn(edge_turn_words, width, height, vertex_rectangle):
    first_column, first_row, columns, rows = vertex_rectangle
    last_column, last_row = width - 1, height - 1
    last_column_bits = ([bit(edge_turn_words, width, last_column, row) for row in range(first_row, first_row + rows - 1)]
                        if first_column + columns - 1 == last_column else [])
    last_row_bits = ([bit(edge_turn_words, width, column, last_row) for column in quad_origins_through_heightmap_edge(first_column, columns, width)]
                     if first_row + rows - 1 == last_row else [])
    return {LAST_COLUMN_EDGE_TURN_FIELD: last_column_bits, LAST_ROW_EDGE_TURN_FIELD: last_row_bits}


def last_column_and_row_edge_turn_arrays(terrain):
    return [TypedPayloadArray(f'TERR.{field}', 'uint8', tuple(int(edge_turn) for edge_turn in (terrain[field] if terrain else [])))
            for field in (LAST_COLUMN_EDGE_TURN_FIELD, LAST_ROW_EDGE_TURN_FIELD)]


def read_terrain_collision(native, samples, words, terrain_record, terrain_actor, chunk):
    width, height = native['width'], native['height']
    first_column, first_row, columns, rows = chunk_vertex_rectangle(native, chunk)
    heights = [samples[row * width + column] for row in range(first_row, first_row + rows) for column in range(first_column, first_column + columns)]
    quads = [(column, row) for row in range(first_row, first_row + rows - 1) for column in range(first_column, first_column + columns - 1)]
    return {'location': xyz(terrain_actor['sourceTransform']['Location']['value']), 'terrainScale': xyz(terrain_record['terrainScale']),
            'heightmapSize': [width, height], 'vertexRectangle': [first_column, first_row, columns, rows], 'heights': heights,
            'quadVisibility': [bit(words[QUAD_VISIBILITY_BITMAP], width, column, row) for column, row in quads],
            'edgeTurn': [bit(words[EDGE_TURN_BITMAP], width, column, row) for column, row in quads],
            **last_column_and_row_edge_turn(words[EDGE_TURN_BITMAP], width, height, (first_column, first_row, columns, rows))}
