import math
import struct
from typing import NamedTuple

from native_catalog.ue2 import FormatError
from world.static_mesh_vertex_streams import (INDEX_FORMAT, PRIMITIVE_BOUNDS_BYTES, STATIC_MESH_BOUNDING_BOX_BYTES, STATIC_MESH_VERTEX_FORMAT, counted,
                                              declared_array_end, read_colour_stream, read_sections, read_uv_streams, require_declared_array_end,
                                              reviewed_tail_layout, skip_authored_triangles, skip_level_of_detail_fields, skip_object_references,
                                              skip_wireframe_index_buffer)

COLLISION_TRIANGLE_PLANES_FORMAT = '<16f'
COLLISION_TRIANGLE_INDEX_COUNT = 4
COLLISION_NODE_INDEX_COUNT = 4
COLLISION_NODE_BOX_FORMAT = '<6fB'
NO_COLLISION_NODE = -1
MINIMUM_COOKED_TREE_INTERNAL_VERSION = 8
MAXIMUM_STAGED_MATERIAL_INDEX = 255


class CollisionTriangle(NamedTuple):
    planes: tuple
    vertex_indices: tuple
    material_index: int


class CollisionNode(NamedTuple):
    triangle: int
    coplanar: int
    children: tuple
    box: tuple
    box_valid: int


class StaticMeshCollisionTree(NamedTuple):
    collision_model: int
    triangles: tuple
    nodes: tuple
    internal_version: int
    mesh_vertex_count: int


class StaticMeshStreamCounts(NamedTuple):
    vertex_count: int
    uv_stream_count: int


def read_compact_indices(reader, count):
    return tuple(reader.compact() for _ in range(count))


def read_collision_triangle(reader):
    planes = struct.unpack(COLLISION_TRIANGLE_PLANES_FORMAT, reader.take(struct.calcsize(COLLISION_TRIANGLE_PLANES_FORMAT)))
    *vertex_indices, material_index = read_compact_indices(reader, COLLISION_TRIANGLE_INDEX_COUNT)
    return CollisionTriangle(planes, tuple(vertex_indices), material_index)


def read_collision_node(reader):
    triangle, coplanar, *children = read_compact_indices(reader, COLLISION_NODE_INDEX_COUNT)
    *box, box_valid = struct.unpack(COLLISION_NODE_BOX_FORMAT, reader.take(struct.calcsize(COLLISION_NODE_BOX_FORMAT)))
    return CollisionNode(triangle, coplanar, tuple(children), tuple(box), box_valid)


def read_lazy_or_plain_array(reader, lazy_collision_arrays, label, read_element):
    array_end = declared_array_end(reader, lazy_collision_arrays)
    elements = tuple(read_element(reader) for _ in range(counted(reader, label)))
    require_declared_array_end(reader, array_end, label)
    return elements


def read_collision_triangles(reader, lazy_collision_arrays, label):
    return read_lazy_or_plain_array(reader, lazy_collision_arrays, f'{label} collision triangles', read_collision_triangle)


def read_collision_nodes(reader, lazy_collision_arrays, label):
    return read_lazy_or_plain_array(reader, lazy_collision_arrays, f'{label} collision nodes', read_collision_node)


def skip_static_mesh_streams(reader, label):
    reader.take(PRIMITIVE_BOUNDS_BYTES)
    read_sections(reader, label)
    reader.take(STATIC_MESH_BOUNDING_BOX_BYTES)
    vertex_count = counted(reader, f'{label} vertex stream')
    reader.take(struct.calcsize(STATIC_MESH_VERTEX_FORMAT) * vertex_count)
    reader.number('i')
    read_colour_stream(reader, vertex_count, f'{label} colour stream')
    read_colour_stream(reader, vertex_count, f'{label} alternate colour stream')
    uv_streams = read_uv_streams(reader, vertex_count, label)
    reader.take(struct.calcsize(INDEX_FORMAT) * counted(reader, f'{label} index buffer'))
    reader.number('i')
    return StaticMeshStreamCounts(vertex_count, len(uv_streams))


def read_static_mesh_collision_tree(package, export):
    label = f'static mesh {export["object"]}'
    tail_layout = reviewed_tail_layout(package)
    _, reader = package.properties(export)
    stream_counts = skip_static_mesh_streams(reader, label)
    skip_wireframe_index_buffer(reader, label)
    collision_model = reader.compact()
    triangles = read_collision_triangles(reader, tail_layout.lazy_collision_arrays, label)
    nodes = read_collision_nodes(reader, tail_layout.lazy_collision_arrays, label)
    skip_level_of_detail_fields(reader, tail_layout)
    skip_authored_triangles(reader, stream_counts.uv_stream_count, label)
    internal_version = reader.number('i')
    skip_object_references(reader, 1)
    reader.number('i')
    if reader.position != reader.end:
        raise FormatError(f'{label} leaves {reader.end - reader.position} bytes after its last field')
    return StaticMeshCollisionTree(collision_model, triangles, nodes, internal_version, stream_counts.vertex_count)


def is_node_reference(value, node_count):
    return value == NO_COLLISION_NODE or 0 <= value < node_count


def require_collision_triangle(triangle, triangle_index, vertex_count, material_count, label):
    owner = f'{label} collision triangle {triangle_index}'
    if not all(math.isfinite(value) for value in triangle.planes):
        raise FormatError(f'{owner} holds a plane word that is not finite')
    outside = [index for index in triangle.vertex_indices if not 0 <= index < vertex_count]
    if outside:
        raise FormatError(f'{owner} names vertex {outside[0]} outside the {vertex_count} vertices')
    if not 0 <= triangle.material_index < material_count:
        raise FormatError(f'{owner} names material {triangle.material_index} outside the {material_count} materials')
    if triangle.material_index > MAXIMUM_STAGED_MATERIAL_INDEX:
        raise FormatError(f'{owner} names material {triangle.material_index} above the uint8 material index')


def require_collision_node(node, node_index, triangle_count, node_count, label):
    owner = f'{label} collision node {node_index}'
    if not 0 <= node.triangle < triangle_count:
        raise FormatError(f'{owner} names triangle {node.triangle} outside the {triangle_count} triangles')
    for field, value in (('coplanar', node.coplanar), *((f'child {order}', child) for order, child in enumerate(node.children))):
        if not is_node_reference(value, node_count):
            raise FormatError(f'{owner} {field} {value} is neither {NO_COLLISION_NODE} nor one of the {node_count} nodes')
    if not all(math.isfinite(value) for value in node.box):
        raise FormatError(f'{owner} holds a box word that is not finite')


def require_collision_tree_indices(tree, material_count, label):
    for triangle_index, triangle in enumerate(tree.triangles):
        require_collision_triangle(triangle, triangle_index, tree.mesh_vertex_count, material_count, label)
    for node_index, node in enumerate(tree.nodes):
        require_collision_node(node, node_index, len(tree.triangles), len(tree.nodes), label)
