import json
import math
import re
from pathlib import Path
from typing import NamedTuple

from native_catalog.ue2 import FormatError
from native_store.canonical_json import canonical_json_bytes
from native_store.native_material_program_pins import NATIVE_MATERIAL_PROGRAM_EXTRAS_FIELD
from native_store.verified_file_writes import sha256_hex
from world.bsp_chunk_pieces import blended_vertex_values, fan_triangle_corners, newell_normal, piece_fan_indices, piece_vertex_sources
from world.gltf_builder import GltfBuilder
from world.terrain_coordinates import f32

BSP_POLY_FLAGS_PATH = Path(__file__).resolve().parents[2] / 'recipes' / 'world' / 'bsp-poly-flags.json'
BSP_POLY_FLAGS_SCHEMA_VERSION = 3
BSP_POLY_FLAG_FIELDS = frozenset({'name', 'value', 'sourcePath', 'sourceLine', 'visual', 'diagnostic'})
SHOW_FLAG_SKIP_FIELDS = frozenset({'source', 'function', 'address', 'surfaceFlag', 'surfaceFlagTestAddress', 'showFlag', 'showFlagTestAddress',
                                   'skipBranchAddress', 'normalPlayShowFlags', 'normalPlayShowFlagsStoreAddresses', 'routeExits'})
ROUTE_EXIT_FIELDS = frozenset({'surfaceFlag', 'testAddress', 'conditionAddresses'})
WATER_SNAP_FIELDS = frozenset({'sources', 'engineSha256', 'surfaceFlag', 'surfaceFlagTestAddress', 'updateWaterSectionAddress',
                               'updateWaterSectionThunkAddress', 'updateWaterSectionCallAddresses', 'sectionLatchAddresses', 'vertexLoopAddresses',
                               'vertexCompareAddresses', 'vertexWriteAddress', 'exclusiveLowerZ', 'exclusiveUpperZ', 'snappedZ'})
WATER_SNAP_ADDRESS_FIELDS = ('surfaceFlagTestAddress', 'updateWaterSectionAddress', 'updateWaterSectionThunkAddress', 'vertexWriteAddress')
WATER_SNAP_ADDRESS_LIST_FIELDS = ('updateWaterSectionCallAddresses', 'sectionLatchAddresses', 'vertexLoopAddresses', 'vertexCompareAddresses')
WATER_SNAP_LITERAL_FIELDS = frozenset({'value', 'literalAddress', 'literalType'})
WATER_SNAP_LITERAL_TYPES = {'exclusiveLowerZ': 'f64', 'exclusiveUpperZ': 'f64', 'snappedZ': 'f32'}
SOURCE_FRAME_Z_AXIS = 2
ENGINE_ADDRESS_PATTERN = re.compile(r'0x[0-9a-f]{8}')
VISUAL_SKIP = 'skip'
VISUAL_DRAW = 'draw'
UNLIT_FLAG_NAME = 'PF_UNLIT'
SOURCE_FRAME_UNITS_TO_METRES = 0.01
SOURCE_FRAME_AXIS_ORDER = (0, 2, 1)
UNSIGNED_32_BIT_MASK = 0xFFFFFFFF
NO_LIGHTMAP = -1
MINIMUM_POLYGON_VERTICES = 3
UNBOUND_MATERIAL_COLOUR = [1, 0, 1, 1]
UNLIT_MATERIAL_EXTENSION = 'KHR_materials_unlit'
CHUNK_BSP_GLTF_GENERATOR = Path(__file__).name
GLB_NODE_RANGE_FIELDS = ('node', 'primitive', 'firstIndex', 'indexCount')


class BspPolygonError(FormatError):
    pass


class ShowFlagSkip(NamedTuple):
    surface_flag: int
    route_exit_mask: int
    conditional_route_exit_flags: tuple


class WaterSectionVertexSnap(NamedTuple):
    surface_flag: int
    exclusive_lower_z: float
    exclusive_upper_z: float
    snapped_z: float


class WaterSnapPlan(NamedTuple):
    snap: WaterSectionVertexSnap
    render_sections: frozenset


class BspPolyFlags(NamedTuple):
    visual_skip_mask: int
    unlit_mask: int
    show_flag_skip: ShowFlagSkip
    water_snap: WaterSectionVertexSnap


class BspSectionKey(NamedTuple):
    material: str
    unlit: bool
    lightmap: object
    native_render_section: int
    water: bool


class BspSection(NamedTuple):
    key: BspSectionKey
    pieces: list


class BspSurfaceMaterial(NamedTuple):
    identity: str
    png: object
    mapping_size: object
    translucent: bool
    program: object


def is_flag_value(value):
    return type(value) is int and 0 < value <= UNSIGNED_32_BIT_MASK


def is_engine_address(value):
    return isinstance(value, str) and ENGINE_ADDRESS_PATTERN.fullmatch(value) is not None


def is_engine_address_list(value):
    return isinstance(value, list) and all(is_engine_address(address) for address in value)


def is_route_exit(row):
    return (isinstance(row, dict) and set(row) == ROUTE_EXIT_FIELDS and is_flag_value(row['surfaceFlag'])
            and is_engine_address(row['testAddress']) and is_engine_address_list(row['conditionAddresses']))


def normal_play_show_flag_skip(rule, path):
    if not (isinstance(rule, dict) and set(rule) == SHOW_FLAG_SKIP_FIELDS and isinstance(rule['source'], dict)
            and all(is_flag_value(rule[field]) for field in ('surfaceFlag', 'showFlag', 'normalPlayShowFlags'))
            and all(is_engine_address(rule[field]) for field in ('address', 'surfaceFlagTestAddress', 'showFlagTestAddress', 'skipBranchAddress'))
            and rule['normalPlayShowFlagsStoreAddresses'] and is_engine_address_list(rule['normalPlayShowFlagsStoreAddresses'])
            and isinstance(rule['routeExits'], list) and rule['routeExits'] and all(is_route_exit(row) for row in rule['routeExits'])
            and len({row['surfaceFlag'] for row in rule['routeExits']}) == len(rule['routeExits'])):
        raise FormatError(f'BSP poly flag recipe normalPlayShowFlagSkip is invalid: {path}')
    route_exit_mask = 0
    for row in rule['routeExits']:
        route_exit_mask |= row['surfaceFlag']
    conditional_route_exit_flags = tuple(row['surfaceFlag'] for row in rule['routeExits'] if row['conditionAddresses'])
    return ShowFlagSkip(rule['surfaceFlag'] if rule['normalPlayShowFlags'] & rule['showFlag'] else 0, route_exit_mask, conditional_route_exit_flags)


def water_snap_literal(rule, field):
    literal = rule[field]
    if not (isinstance(literal, dict) and set(literal) == WATER_SNAP_LITERAL_FIELDS and type(literal['value']) is float
            and is_engine_address(literal['literalAddress']) and literal['literalType'] == WATER_SNAP_LITERAL_TYPES[field]):
        return None
    return f32(literal['value']) if literal['literalType'] == 'f32' else literal['value']


def water_section_vertex_snap(rule, path):
    if not (isinstance(rule, dict) and set(rule) == WATER_SNAP_FIELDS and isinstance(rule['sources'], list) and rule['sources']
            and is_flag_value(rule['surfaceFlag']) and all(is_engine_address(rule[field]) for field in WATER_SNAP_ADDRESS_FIELDS)
            and all(rule[field] and is_engine_address_list(rule[field]) for field in WATER_SNAP_ADDRESS_LIST_FIELDS)):
        raise FormatError(f'BSP poly flag recipe waterSectionVertexSnap is invalid: {path}')
    lower, upper, snapped = (water_snap_literal(rule, field) for field in ('exclusiveLowerZ', 'exclusiveUpperZ', 'snappedZ'))
    if lower is None or upper is None or snapped is None or not lower < snapped < upper:
        raise FormatError(f'BSP poly flag recipe waterSectionVertexSnap literals are invalid: {path}')
    return WaterSectionVertexSnap(rule['surfaceFlag'], lower, upper, snapped)


def load_bsp_poly_flags(path=BSP_POLY_FLAGS_PATH):
    document = json.loads(Path(path).read_text(encoding='utf-8'))
    if document.get('schemaVersion') != BSP_POLY_FLAGS_SCHEMA_VERSION or not isinstance(document.get('flags'), list):
        raise FormatError(f'BSP poly flag recipe must be schemaVersion {BSP_POLY_FLAGS_SCHEMA_VERSION} with a flags list: {path}')
    show_flag_skip, skip_mask, unlit_mask, names = normal_play_show_flag_skip(document.get('normalPlayShowFlagSkip'), path), 0, 0, set()
    for row in document['flags']:
        if not (isinstance(row, dict) and set(row) == BSP_POLY_FLAG_FIELDS and is_flag_value(row['value'])
                and type(row['sourceLine']) is int and row['visual'] in (VISUAL_SKIP, VISUAL_DRAW)
                and row['diagnostic'] is True and row['name'] not in names):
            raise FormatError(f'BSP poly flag row is invalid: {row!r}')
        names.add(row['name'])
        if row['visual'] == VISUAL_SKIP:
            skip_mask |= row['value']
        if row['name'] == UNLIT_FLAG_NAME:
            unlit_mask = row['value']
    if not unlit_mask:
        raise FormatError(f'BSP poly flag recipe names no {UNLIT_FLAG_NAME}: {path}')
    return BspPolyFlags(skip_mask, unlit_mask, show_flag_skip, water_section_vertex_snap(document.get('waterSectionVertexSnap'), path))


def poly_flags_recipe_sha256():
    return sha256_hex(canonical_json_bytes(json.loads(BSP_POLY_FLAGS_PATH.read_text(encoding='utf-8'))))


def unsigned_flags(value):
    return value & UNSIGNED_32_BIT_MASK


def node_source_polygon(model, node):
    return [model.points[model.verts[node.i_vert_pool + offset][0]] for offset in range(node.num_vertices)]


def node_surface_flags(model, node):
    return unsigned_flags(model.surfs[node.i_surf].flags)


def is_show_flag_skipped(surface_flags, show_flag_skip):
    return bool(surface_flags & show_flag_skip.surface_flag) and not surface_flags & show_flag_skip.route_exit_mask


def is_drawn_polygon_node(model, node, flags):
    surface_flags = node_surface_flags(model, node)
    return (node.num_vertices >= MINIMUM_POLYGON_VERTICES and not surface_flags & flags.visual_skip_mask
            and not is_show_flag_skipped(surface_flags, flags.show_flag_skip))


def untraced_show_flag_route_exits(model, node, flags):
    surface_flags = node_surface_flags(model, node)
    if not surface_flags & flags.show_flag_skip.surface_flag:
        return []
    return [route_flag for route_flag in flags.show_flag_skip.conditional_route_exit_flags if surface_flags & route_flag]


def drawn_node_indices(model, flags, sky_zones):
    return [index for index, node in enumerate(model.nodes)
            if is_drawn_polygon_node(model, node, flags) and not any(zone in sky_zones for zone in node.i_zone)]


def is_water_surface_node(model, node, flags):
    return bool(node_surface_flags(model, node) & flags.water_snap.surface_flag)


def water_snap_plan(model, flags):
    render_sections = frozenset(node.i_section for node in model.nodes
                                if is_drawn_polygon_node(model, node, flags) and is_water_surface_node(model, node, flags))
    return WaterSnapPlan(flags.water_snap, render_sections)


def water_snapped_point(point, snap):
    if snap.exclusive_lower_z < f32(point[SOURCE_FRAME_Z_AXIS]) < snap.exclusive_upper_z:
        return (point[0], point[1], snap.snapped_z)
    return point


def node_lightmap_texture(node, lightmap_texture_of_record):
    if node.i_light_map == NO_LIGHTMAP:
        return NO_LIGHTMAP
    return lightmap_texture_of_record.get(node.i_light_map)


def node_section_key(model, node, material_of_surface, flags, lightmap_texture_of_record):
    return BspSectionKey(material_of_surface[node.i_surf], bool(node_surface_flags(model, node) & flags.unlit_mask),
                         node_lightmap_texture(node, lightmap_texture_of_record), node.i_section, is_water_surface_node(model, node, flags))


def section_order(key):
    lightmap_order = (key.lightmap is None, NO_LIGHTMAP if key.lightmap is None else key.lightmap)
    return key.material.casefold(), key.material, key.unlit, lightmap_order, key.native_render_section, key.water


def build_chunk_sections(model, pieces, material_of_surface, flags, lightmap_texture_of_record):
    pieces_by_key = {}
    for piece in sorted(pieces, key=lambda piece: piece.node):
        key = node_section_key(model, model.nodes[piece.node], material_of_surface, flags, lightmap_texture_of_record)
        pieces_by_key.setdefault(key, []).append(piece)
    return [BspSection(key, pieces_by_key[key]) for key in sorted(pieces_by_key, key=section_order)]


def dot(first, second):
    return sum(first[axis]*second[axis] for axis in range(3))


def fan_triangle_indices(points, normal, first_vertex, node_index):
    if dot(newell_normal(points), normal) <= 0:
        raise BspPolygonError(f'node {node_index} polygon winding is reversed or degenerate against its stored plane')
    return [first_vertex + corner for corners in fan_triangle_corners(len(points)) for corner in corners]


def source_point_to_scene(point):
    return [f32(point[axis] * SOURCE_FRAME_UNITS_TO_METRES) for axis in SOURCE_FRAME_AXIS_ORDER]


def texture_projection_origin_term(base, axis):
    return f32((-base[1] * axis[1] + -base[0] * axis[0]) + -base[2] * axis[2])


def texture_projection(point, axis, origin_term):
    return f32(((point[1] * axis[1] + point[0] * axis[0]) + point[2] * axis[2]) + origin_term)


def round_half_up_by_floor(value):
    return math.floor(value + 0.5)


def recentred_by_rounded_mean(coordinates):
    total = 0.0
    for coordinate in coordinates:
        total = f32(total + coordinate)
    shift = round_half_up_by_floor(f32(total / len(coordinates)))
    return [f32(coordinate - shift) for coordinate in coordinates]


def node_texture_coordinates(model, surface, points, mapping_size):
    base = model.points[surface.p_base]
    coordinates_by_axis = []
    for vector_index, divisor in ((surface.v_texture_u, mapping_size.u), (surface.v_texture_v, mapping_size.v)):
        axis = model.vectors[vector_index]
        origin_term = texture_projection_origin_term(base, axis)
        coordinates_by_axis.append(recentred_by_rounded_mean([f32(texture_projection(point, axis, origin_term) / divisor) for point in points]))
    return [list(pair) for pair in zip(*coordinates_by_axis)]


def heights_blended_from_snapped_corners(clipped_positions, snapped_points, vertex_sources):
    snapped_heights = blended_vertex_values([(point[SOURCE_FRAME_Z_AXIS],) for point in snapped_points], vertex_sources)
    return [(position[0], position[1], height) for position, (height,) in zip(clipped_positions, snapped_heights)]


def piece_geometry(model, piece, material, first_vertex, water_snap):
    node = model.nodes[piece.node]
    points = node_source_polygon(model, node)
    drawn_points = points if water_snap is None else [water_snapped_point(point, water_snap) for point in points]
    node_uvs = None if material.mapping_size is None else node_texture_coordinates(model, model.surfs[node.i_surf], points, material.mapping_size)
    if piece.triangles is None:
        return drawn_points, node_uvs, fan_triangle_indices(points, node.plane[:3], first_vertex, piece.node), None
    vertex_sources = piece_vertex_sources(piece)
    clipped_positions = [vertex.position for triangle in piece.triangles for vertex in triangle.vertices]
    vertex_positions = clipped_positions if water_snap is None else heights_blended_from_snapped_corners(clipped_positions, drawn_points, vertex_sources)
    vertex_uvs = None if node_uvs is None else blended_vertex_values(node_uvs, vertex_sources)
    return vertex_positions, vertex_uvs, piece_fan_indices(piece, first_vertex), vertex_sources


def section_geometry(model, section, material, primitive, node_ranges, water_snap):
    positions, normals, uvs, indices = [], [], [], []
    for piece in section.pieces:
        node = model.nodes[piece.node]
        first_vertex, first_index = len(positions), len(indices)
        vertex_positions, vertex_uvs, piece_indices, vertex_sources = piece_geometry(model, piece, material, first_vertex, water_snap)
        indices.extend(piece_indices)
        for position in vertex_positions:
            positions.append(source_point_to_scene(position))
            normals.append([f32(node.plane[axis]) for axis in SOURCE_FRAME_AXIS_ORDER])
        if vertex_uvs is not None:
            uvs.extend(vertex_uvs)
        node_range = {'node': piece.node, 'primitive': primitive, 'firstIndex': first_index, 'indexCount': len(indices) - first_index}
        node_ranges.append(node_range if vertex_sources is None else {**node_range, 'vertexSources': vertex_sources})
    return positions, normals, uvs, indices


def gltf_material_record(builder, material, unlit, image_of_identity):
    mapped = material.mapping_size is not None
    record = {'name': material.identity, 'pbrMetallicRoughness': {'metallicFactor': 0, 'roughnessFactor': 1},
              'extras': {'nativeSourceReference': material.identity, NATIVE_MATERIAL_PROGRAM_EXTRAS_FIELD: material.program if mapped else None,
                         'translucent': material.translucent}}
    if material.png is None or not mapped:
        record['pbrMetallicRoughness']['baseColorFactor'] = list(UNBOUND_MATERIAL_COLOUR)
        record['extras']['unboundSourceMaterial'] = material.identity
    else:
        if material.identity not in image_of_identity:
            image_of_identity[material.identity] = builder.embedded_image(material.png)
            builder.data.setdefault('textures', []).append({'source': image_of_identity[material.identity], 'sampler': 0})
        record['pbrMetallicRoughness']['baseColorTexture'] = {'index': image_of_identity[material.identity]}
    if unlit:
        record['extensions'] = {UNLIT_MATERIAL_EXTENSION: {}}
    return record


def chunk_bsp_glb(model, chunk_id, sections, materials_by_identity, snap_plan):
    builder = GltfBuilder(CHUNK_BSP_GLTF_GENERATOR)
    meshes, nodes, gltf_materials, material_index_of_key, image_of_identity = [], [], [], {}, {}
    section_records, node_ranges = [], []
    for primitive, section in enumerate(sections):
        material = materials_by_identity[section.key.material]
        material_key = (section.key.material, section.key.unlit)
        if material_key not in material_index_of_key:
            material_index_of_key[material_key] = len(gltf_materials)
            gltf_materials.append(gltf_material_record(builder, material, section.key.unlit, image_of_identity))
        section_snap = snap_plan.snap if section.key.native_render_section in snap_plan.render_sections else None
        positions, normals, uvs, indices = section_geometry(model, section, material, primitive, node_ranges, section_snap)
        attributes = {'POSITION': builder.accessor(positions, len(positions), 'VEC3'), 'NORMAL': builder.accessor(normals, len(normals), 'VEC3')}
        if material.mapping_size is not None:
            attributes['TEXCOORD_0'] = builder.accessor(uvs, len(uvs), 'VEC2')
        index_accessor = builder.accessor(indices, len(indices), 'SCALAR', 5125)
        meshes.append({'name': f'{chunk_id}.section-{primitive}', 'primitives': [{'attributes': attributes, 'indices': index_accessor,
                                                                                  'material': material_index_of_key[material_key]}]})
        nodes.append({'name': f'{chunk_id}.section-{primitive}', 'mesh': primitive})
        section_records.append({'primitive': primitive, 'material': section.key.material, 'unlit': section.key.unlit,
                                'lightmap': section.key.lightmap, 'nativeRenderSection': section.key.native_render_section,
                                'translucent': material.translucent, 'water': section.key.water})
    if image_of_identity:
        builder.data['samplers'] = [{'wrapS': 10497, 'wrapT': 10497}]
    if any(UNLIT_MATERIAL_EXTENSION in material.get('extensions', {}) for material in gltf_materials):
        builder.data['extensionsUsed'] = [UNLIT_MATERIAL_EXTENSION]
    builder.data.update(materials=gltf_materials, meshes=meshes, nodes=nodes, scenes=[{'nodes': list(range(len(nodes)))}], scene=0,
                        extras={'nativeBspChunk': chunk_id, 'nativeBspSections': section_records,
                                'nativeBspNodeRanges': [{field: node_range[field] for field in GLB_NODE_RANGE_FIELDS} for node_range in node_ranges]})
    triangle_count = sum(node_range['indexCount'] for node_range in node_ranges) // 3
    return builder.glb(), section_records, node_ranges, triangle_count


def chunk_bsp_record(chunk_id, resource, sha256, glb, node_count, section_records, node_ranges, triangle_count, gap_rows):
    return {'chunkId': chunk_id, 'resource': resource, 'sha256': sha256, 'bytes': len(glb) if glb else 0, 'nodeCount': node_count,
            'triangleCount': triangle_count, 'sections': section_records, 'nodeRanges': node_ranges, 'gapRows': gap_rows}
