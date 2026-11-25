import math
from typing import NamedTuple

from world.terrain_coordinates import f32

CORNERS_PER_TRIANGLE = 3
CORNER_WEIGHTS = ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0))
KEEP_ABOVE_BOUND = 1.0
KEEP_BELOW_BOUND = -1.0
HORIZONTAL_AXES = (0, 1)


class PieceVertex(NamedTuple):
    position: tuple
    weights: tuple


class ClippedTriangle(NamedTuple):
    corners: tuple
    vertices: tuple


class NodePiece(NamedTuple):
    node: int
    triangles: object


class GridCell(NamedTuple):
    minimum: tuple
    maximum: tuple


class ChunkGrid(NamedTuple):
    rectangles: list
    uncovered_cells: list


class NodeGridClip(NamedTuple):
    pieces: dict
    outside_grid: bool


def whole_node_piece(node):
    return NodePiece(node, None)


def newell_normal(points):
    normal = [0.0, 0.0, 0.0]
    for index, current in enumerate(points):
        following = points[(index + 1) % len(points)]
        normal[0] += (current[1] - following[1]) * (current[2] + following[2])
        normal[1] += (current[2] - following[2]) * (current[0] + following[0])
        normal[2] += (current[0] - following[0]) * (current[1] + following[1])
    return normal


def fan_triangle_corners(vertex_count):
    return [(0, corner + 1, corner) for corner in range(1, vertex_count - 1)]


def clipped_polygon_fan_corners(vertex_count):
    return [(0, corner, corner + 1) for corner in range(1, vertex_count - 1)]


def crossing_vertex(start, end, start_distance, end_distance, axis, bound):
    fraction = start_distance / (start_distance - end_distance)
    position = tuple(bound if component == axis else start.position[component] + fraction * (end.position[component] - start.position[component])
                     for component in range(3))
    weights = tuple(start_weight + fraction * (end_weight - start_weight) for start_weight, end_weight in zip(start.weights, end.weights))
    return PieceVertex(position, weights)


def clip_to_half_space(vertices, axis, bound, kept_side):
    distances = [(vertex.position[axis] - bound) * kept_side for vertex in vertices]
    kept = []
    for index, vertex in enumerate(vertices):
        following = (index + 1) % len(vertices)
        if distances[index] >= 0:
            kept.append(vertex)
        if min(distances[index], distances[following]) < 0 < max(distances[index], distances[following]):
            kept.append(crossing_vertex(vertex, vertices[following], distances[index], distances[following], axis, bound))
    return kept


def lies_on_excluded_upper_edge(vertices, maximum):
    return any(all(vertex.position[axis] == maximum[axis] for vertex in vertices) for axis in HORIZONTAL_AXES)


def clip_triangle_to_cell(points, corners, cell):
    vertices = [PieceVertex(tuple(points[corner]), weights) for corner, weights in zip(corners, CORNER_WEIGHTS)]
    for axis in HORIZONTAL_AXES:
        for bound, kept_side in ((cell.minimum[axis], KEEP_ABOVE_BOUND), (cell.maximum[axis], KEEP_BELOW_BOUND)):
            vertices = clip_to_half_space(vertices, axis, bound, kept_side)
            if len(vertices) < CORNERS_PER_TRIANGLE:
                return None
    if lies_on_excluded_upper_edge(vertices, cell.maximum) or not any(newell_normal([vertex.position for vertex in vertices])):
        return None
    return ClippedTriangle(corners, tuple(vertices))


def is_unclipped(triangle):
    return tuple(vertex.weights for vertex in triangle.vertices) == CORNER_WEIGHTS


def polygon_reaches_cell(points, cell):
    return all(min(point[axis] for point in points) <= cell.maximum[axis] and max(point[axis] for point in points) >= cell.minimum[axis]
               for axis in HORIZONTAL_AXES)


def triangles_in_cell(points, drawn_corners, cell):
    if not polygon_reaches_cell(points, cell):
        return []
    return [triangle for triangle in (clip_triangle_to_cell(points, corners, cell) for corners in drawn_corners) if triangle is not None]


def axis_cell_bounds(rectangles, axis):
    return sorted({-math.inf, math.inf, *(bound for rectangle in rectangles for bound in (rectangle.minimum[axis], rectangle.maximum[axis]))})


def cell_is_covered(rectangles, minimum, maximum):
    return any(all(rectangle.minimum[axis] <= minimum[axis] and maximum[axis] <= rectangle.maximum[axis] for axis in HORIZONTAL_AXES)
               for rectangle in rectangles)


def rectangle_owning_past_grid_edges(rectangle, grid_minimum, grid_maximum):
    minimum = tuple(-math.inf if rectangle.minimum[axis] == grid_minimum[axis] else rectangle.minimum[axis] for axis in HORIZONTAL_AXES)
    maximum = tuple(math.inf if rectangle.maximum[axis] == grid_maximum[axis] else rectangle.maximum[axis] for axis in HORIZONTAL_AXES)
    return rectangle._replace(minimum=minimum, maximum=maximum)


def chunk_grid(rectangles):
    grid_minimum = tuple(min(rectangle.minimum[axis] for rectangle in rectangles) for axis in HORIZONTAL_AXES)
    grid_maximum = tuple(max(rectangle.maximum[axis] for rectangle in rectangles) for axis in HORIZONTAL_AXES)
    owning_rectangles = [rectangle_owning_past_grid_edges(rectangle, grid_minimum, grid_maximum) for rectangle in rectangles]
    x_bounds, y_bounds = axis_cell_bounds(rectangles, 0), axis_cell_bounds(rectangles, 1)
    uncovered = [GridCell((x_low, y_low), (x_high, y_high))
                 for x_low, x_high in zip(x_bounds, x_bounds[1:]) for y_low, y_high in zip(y_bounds, y_bounds[1:])
                 if not cell_is_covered(owning_rectangles, (x_low, y_low), (x_high, y_high))]
    return ChunkGrid(owning_rectangles, uncovered)


def clip_node_to_chunk_grid(node, points, grid):
    drawn_corners = [corners for corners in fan_triangle_corners(len(points)) if any(newell_normal([points[corner] for corner in corners]))]
    pieces = {}
    for rectangle in grid.rectangles:
        triangles = triangles_in_cell(points, drawn_corners, rectangle)
        if len(triangles) == len(drawn_corners) and all(is_unclipped(triangle) for triangle in triangles):
            return NodeGridClip({rectangle.chunk_id: whole_node_piece(node)}, False)
        if triangles:
            pieces[rectangle.chunk_id] = NodePiece(node, tuple(triangles))
    return NodeGridClip(pieces, any(triangles_in_cell(points, drawn_corners, cell) for cell in grid.uncovered_cells))


def piece_vertex_sources(piece):
    return [[*triangle.corners, *vertex.weights] for triangle in piece.triangles for vertex in triangle.vertices]


def piece_fan_indices(piece, first_vertex):
    indices = []
    for triangle in piece.triangles:
        indices.extend(first_vertex + corner for corners in clipped_polygon_fan_corners(len(triangle.vertices)) for corner in corners)
        first_vertex += len(triangle.vertices)
    return indices


def blended_vertex_values(corner_values, vertex_sources):
    return [tuple(f32(sum(source[CORNERS_PER_TRIANGLE + slot] * corner_values[source[slot]][component] for slot in range(CORNERS_PER_TRIANGLE)))
                  for component in range(len(corner_values[source[0]])))
            for source in vertex_sources]
