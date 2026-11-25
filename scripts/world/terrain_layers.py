import math

from native_catalog.ue2 import FormatError
from native_store.tile_manifest_validation import VERIFIED_MASK_UV_RULE
from world.map_actor_properties import property_value
from world.map_sources import sha
from world.terrain_layer_tex_coords import (LAYER_ROTATION_FIELDS, LAYER_TEX_COORDS_PARAMETERS, TEX_COORDS_RECIPE, LayerTexCoordsParameters,
                                            calc_layer_tex_coords_matrix, native_terrain_coords)
from world.terrain_sector_layer_selection import valid_layer_prefix

SEAMLESS_MASK_UV_RULE_ID = 'db13-uv-alpha-seamless-mask-uv'
SEAMLESS_MASK_UV_FORMULA = '(gridXY + 0.5) / heightmapDimensions - max(gridXY - 240, 0) / 4096'
SEAMLESS_MASK_UV_SOURCE = ('REA DB-13 UV-ALPHA: UTerrainSector::GenerateTriangles 0x1072d4c8 writes the float32 mask UV at vertex +0x1c/+0x20 when '
                           'seamless and not editor; 9 grid points at control words 0x7f, 0x27f and 0x37f and 67,600 of 67,600 20_21 GLB mask UVs equal')
LAYER_MATRIX_DIFFERS_REASON_PREFIX = 'terrain-layer-matrix-differs:'


def seamless_mask_uv_rule():
    return {'id': SEAMLESS_MASK_UV_RULE_ID, 'formula': SEAMLESS_MASK_UV_FORMULA, 'status': VERIFIED_MASK_UV_RULE, 'source': SEAMLESS_MASK_UV_SOURCE}


def layer_tex_coords_parameters(layer_index, properties):
    values = {name: property_value(properties, name) for name in LAYER_TEX_COORDS_PARAMETERS}
    absent = [name for name, value in values.items() if value is None]
    if absent:
        raise FormatError(f'terrain layer {layer_index} does not serialize {", ".join(absent)}; CalcLayerTexCoords reads every one')
    rotation = values['LayerRotation']
    if not (isinstance(rotation, dict) and all(type(rotation.get(field)) is int for field in LAYER_ROTATION_FIELDS)):
        raise FormatError(f'terrain layer {layer_index} LayerRotation is not an integer Pitch, Yaw and Roll: {rotation!r}')
    if type(values['TextureMapAxis']) is not int:
        raise FormatError(f'terrain layer {layer_index} TextureMapAxis is not a byte: {values["TextureMapAxis"]!r}')
    scalars = [values[name] for name in ('UScale', 'VScale', 'UPan', 'VPan', 'TextureRotation')]
    if not all(type(value) in (int, float) and math.isfinite(value) for value in scalars):
        raise FormatError(f'terrain layer {layer_index} holds a non-finite scale, pan or rotation: {scalars}')
    return LayerTexCoordsParameters(*scalars[:4], values['TextureMapAxis'], scalars[4], tuple(rotation[field] for field in LAYER_ROTATION_FIELDS))


def serialized_matrix(properties):
    rows = property_value(properties, 'TerrainMatrix')
    if rows is None:
        return None
    if not isinstance(rows, list):
        raise FormatError(f'serialized terrain material matrix is not a struct of planes: {rows!r}')
    result = []
    for label in ('XPlane', 'YPlane', 'ZPlane', 'WPlane'):
        plane = property_value(rows, label)
        if not isinstance(plane, list):
            raise FormatError('Missing material matrix plane')
        values = [property_value(plane, axis) for axis in 'XYZW']
        if not all(type(v) in (int, float) and math.isfinite(v) for v in values):
            raise FormatError('Incomplete material matrix fields')
        result.append(values)
    return result


def texture_uv(matrix, native_point):
    homogeneous_point = [*native_point, 1]
    return [sum(homogeneous_point[row]*matrix[row][column] for row in range(4)) for column in (0, 1)]


def terrain_mask_uv(x, y, width, height, mask_uv_rule):
    if mask_uv_rule['formula'] != SEAMLESS_MASK_UV_FORMULA:
        raise FormatError(f'Unsupported terrain mask UV formula: {mask_uv_rule["formula"]!r}')
    half_texel = [(x+.5)/width, (y+.5)/height]
    return [half_texel[0] - max(x-240, 0)/4096, half_texel[1] - max(y-240, 0)/4096]


def layer_sampling_source(layer, package, terrain_export, source_path):
    names = ('Scale', 'ToWorld', 'ToMaskmap', 'bUseAlpha')
    properties = []
    start, end = terrain_export['offset'], terrain_export['offset'] + terrain_export['size']
    for serialized_property in layer['properties']:
        if serialized_property['name'] not in names:
            continue
        payload = serialized_property['payload']
        tag_start, payload_start, size = serialized_property['offset'], payload['offset'], payload['bytes']
        if (payload['path'] != 'raw/map.unwrapped.bin' or
                not all(type(value) is int for value in (tag_start, payload_start, size)) or size < 0 or
                not 0 <= start <= tag_start < payload_start <= payload_start + size <= end <= len(package.data)):
            raise FormatError('Terrain layer property exceeds its native export')
        raw_payload = package.data[payload_start:payload_start+size]
        if sha(raw_payload) != payload['sha256']:
            raise FormatError('Terrain layer property payload hash differs from native source')
        serialized = package.data[tag_start:payload_start+size]
        properties.append({'property': serialized_property, 'serializedTagAndPayload': {
            'offset': tag_start, 'bytes': len(serialized), 'payloadOffsetWithinRecord': payload_start-tag_start,
            'sha256': sha(serialized), 'hex': serialized.hex()}})
    return {'package': source_path, 'packageSha256': package.source_hash,
            'object': terrain_export['object'], 'exportIndex': terrain_export['exportIndex'],
            'layerIndex': layer['index'], 'offsetBasis': 'unwrapped native package; raw map property paths are provenance only',
            'properties': properties, 'omittedProperties': [name for name in names if not any(present['name'] == name for present in layer['properties'])],
            'interpretation': 'Original property tags, array indices and bytes; no defaults, resampling or native sampling/blend semantics inferred.'}


def layer_records(terrain, native, package, source_path):
    terrain_export = package.exports[native['exportIndex']-1]
    if terrain['id'] != 'interlude:'+terrain_export['object'] or native['object'] != terrain_export['object']:
        raise FormatError('Terrain layer source identity differs from native export')
    slots = {layer['index']: layer for layer in terrain['layers']}
    to_world, to_heightmap = native_terrain_coords(native['toWorld']), native_terrain_coords(native['toHeightmap'])
    mask_uv_rule = seamless_mask_uv_rule()
    records = []
    for index, texture, alpha_map in valid_layer_prefix(terrain['layers']):
        layer = slots[index]
        properties = layer['properties']
        matrix = calc_layer_tex_coords_matrix(to_world, to_heightmap, layer_tex_coords_parameters(index, properties))
        serialized = serialized_matrix(properties)
        records.append({'index': index, 'texture': texture, 'alphaMap': alpha_map, 'useAlpha': property_value(properties, 'bUseAlpha'),
                        'worldToTextureRowMajor': matrix, 'worldToTextureSource': TEX_COORDS_RECIPE,
                        'serializedMatrixMatches': None if serialized is None else matrix == serialized,
                        'maskUV': mask_uv_rule['formula'], 'maskUVStatus': mask_uv_rule['status'],
                        'nativeSamplingSource': layer_sampling_source(layer, package, terrain_export, source_path)})
    return records


def layer_matrix_gap_reasons(records):
    return {record['index']: f'{LAYER_MATRIX_DIFFERS_REASON_PREFIX}{record["index"]}' for record in records
            if record['serializedMatrixMatches'] is False}
