import struct
from typing import NamedTuple

from native_catalog.ue2 import Package
from ue2_package_fixture import compact, package_bytes
from world.static_mesh_vertex_streams import REVIEWED_STATIC_MESH_TAIL_LAYOUTS

LAZY_LICENSEE = 28
SYNTHETIC_POSITIONS = ((100.0, 200.0, 300.0), (-100.0, 200.0, 300.0), (100.0, -200.0, 300.0))
SYNTHETIC_NORMALS = ((0.0, 0.0, 1.0), (0.5, -0.25, 0.75), (-1.0, 0.0, 0.0))
SYNTHETIC_UVS = ((0.0, 0.0), (1.0, 0.0), (0.0, 1.0))
PRIMARY_COLOURS = bytes((10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 128))
ALTERNATE_COLOURS = bytes((255,) * 12)
SECTIONS = ((0, 1), (3, 0), (3, 2))
INDICES = (2, 0, 2, 0, 1, 2, 1, 0, 1)
BOOL_PROPERTY_KIND = 3
ARRAY_PROPERTY_KIND = 9
BOOL_TRUE_BIT = 0x80
LICENSEE_HEADER_OFFSET = 6


class SyntheticStaticMeshSources:
    def __init__(self, package):
        self.package = package

    def get(self, relative):
        return self.package


class SyntheticCollisionTriangle(NamedTuple):
    planes: tuple = (0.0, 0.0, 1.0, 5.0, 1.0, 0.0, 0.0, 1.0, 0.0, 1.0, 0.0, 2.0, -1.0, 0.0, 0.0, 3.0)
    vertex_indices: tuple = (0, 1, 2)
    material_index: int = 0


class SyntheticCollisionNode(NamedTuple):
    triangle: int = 0
    coplanar: int = 0
    children: tuple = (-1, -1)
    box: tuple = (-1.0, -2.0, -3.0, 4.0, 5.0, 6.0)
    box_valid: int = 1


class SyntheticTail(NamedTuple):
    uv_channel_count: int = 1
    collision_triangles_end_shift: int = 0
    extra_bytes: bytes = b''
    collision_model: int = 0
    collision_triangles: tuple = (SyntheticCollisionTriangle(),)
    collision_nodes: tuple = (SyntheticCollisionNode(),)
    internal_version: int = 8


class SyntheticMeshProperties(NamedTuple):
    material_count: int | None = None
    simple_line_collision: bool | None = None


def section_bytes(first_index, triangle_count):
    return struct.pack('<IHHHHH', 0, first_index, 0, 2, triangle_count, triangle_count)


def declared_end_array(start, rows, count, end_shift=0):
    array = compact(count) + rows
    return struct.pack('<i', start + 4 + len(array) + end_shift) + array


def serialized_collision_array(start, rows, count, is_lazy, end_shift=0):
    return declared_end_array(start, rows, count, end_shift) if is_lazy else compact(count) + rows


def collision_triangle_bytes(triangle):
    return struct.pack('<16f', *triangle.planes) + b''.join(compact(index) for index in (*triangle.vertex_indices, triangle.material_index))


def collision_node_bytes(node):
    return b''.join(compact(index) for index in (node.triangle, node.coplanar, *node.children)) + struct.pack('<6fB', *node.box, node.box_valid)


def static_mesh_tail(start, tail, licensee):
    layout = REVIEWED_STATIC_MESH_TAIL_LAYOUTS[(123, licensee)]
    wireframe = compact(2) + struct.pack('<2H', 0, 1) + struct.pack('<i', 7) + compact(tail.collision_model)
    triangles = serialized_collision_array(start + len(wireframe), b''.join(map(collision_triangle_bytes, tail.collision_triangles)),
                                           len(tail.collision_triangles), layout.lazy_collision_arrays, tail.collision_triangles_end_shift)
    nodes = serialized_collision_array(start + len(wireframe) + len(triangles), b''.join(map(collision_node_bytes, tail.collision_nodes)),
                                       len(tail.collision_nodes), layout.lazy_collision_arrays)
    level_of_detail = (struct.pack('<i', 0) + compact(0) + compact(0) + struct.pack('<ffiff', 0.0, 0.0, 0, 1.0, 1.0)
                       + bytes(4 * layout.level_of_detail_trailing_integers))
    authored_triangle = (bytes(36) + struct.pack('<i', tail.uv_channel_count) + bytes(24 * tail.uv_channel_count) + struct.pack('<3i', -1, -1, -1)
                         + struct.pack('<2i', 0, 2))
    head = wireframe + triangles + nodes + level_of_detail
    authored_triangles = declared_end_array(start + len(head), authored_triangle, 1)
    return head + authored_triangles + struct.pack('<i', tail.internal_version) + compact(0) + struct.pack('<i', 0) + tail.extra_bytes


def property_tags(names, properties):
    tags = b''
    if properties.material_count is not None:
        payload = compact(properties.material_count)
        tags += compact(names['Materials']) + bytes([ARRAY_PROPERTY_KIND | (5 << 4), len(payload)]) + payload
    if properties.simple_line_collision is not None:
        tags += compact(names['UseSimpleLineCollision']) + bytes([BOOL_PROPERTY_KIND | (BOOL_TRUE_BIT if properties.simple_line_collision else 0)])
    return tags + compact(names['None'])


def static_mesh_body(positions, uvs, tail, licensee, properties):
    def body(offset, names):
        vertex_count = len(positions)
        vertices = b''.join(struct.pack('<6f', *position, *normal) for position, normal in zip(positions, SYNTHETIC_NORMALS))
        head = (property_tags(names, properties) + bytes(25 + 16) + compact(len(SECTIONS)) + b''.join(section_bytes(*section) for section in SECTIONS)
                + bytes(25) + compact(vertex_count) + vertices + struct.pack('<i', 1) + compact(vertex_count) + PRIMARY_COLOURS + struct.pack('<i', 3)
                + compact(vertex_count) + ALTERNATE_COLOURS + struct.pack('<i', 4) + compact(1) + compact(vertex_count)
                + b''.join(struct.pack('<2f', *uv) for uv in uvs) + struct.pack('<2i', 0, 5) + compact(len(INDICES))
                + struct.pack(f'<{len(INDICES)}H', *INDICES) + struct.pack('<i', 6))
        return head + static_mesh_tail(offset + len(head), tail, licensee)
    return body


def synthetic_static_mesh_package_bytes(positions=SYNTHETIC_POSITIONS, uvs=SYNTHETIC_UVS, tail=SyntheticTail(), licensee=LAZY_LICENSEE,
                                        properties=SyntheticMeshProperties()):
    exports = [{'name': 'Rock', 'class': -2, 'body': static_mesh_body(positions, uvs, tail, licensee, properties)}]
    data = bytearray(package_bytes(['Materials', 'UseSimpleLineCollision'], [('Core', 'Package', 0, 'Engine'), ('Core', 'Class', -1, 'StaticMesh')], exports))
    struct.pack_into('<H', data, LICENSEE_HEADER_OFFSET, licensee)
    return bytes(data)


def synthetic_static_mesh_package(positions=SYNTHETIC_POSITIONS, uvs=SYNTHETIC_UVS, tail=SyntheticTail(), licensee=LAZY_LICENSEE,
                                  properties=SyntheticMeshProperties()):
    return Package(synthetic_static_mesh_package_bytes(positions, uvs, tail, licensee, properties), 'Synthetic_S.usx')
