from functools import lru_cache
import math
import struct
from typing import NamedTuple

from native_catalog.ue2 import FormatError

CORE_DLL_PATH = 'system/Core.dll'
CORE_DLL_SHA256 = '9462f87a5e77d21865e2e00264efd44df25feb47aa78f8a72e9cf66ce4e919bf'
SINE_TABLE_ENTRIES = 0x4000
SINE_TABLE_INDEX_SHIFT = 2
SINE_TABLE_INDEX_MASK = 0x3fff
QUARTER_TURN_ROTATOR_UNITS = 0x4000
XY_TEXTURE_MAP_AXIS = 0
XZ_TEXTURE_MAP_AXIS = 1
YZ_TEXTURE_MAP_AXIS = 2
LAYER_TEX_COORDS_PARAMETERS = ('UScale', 'VScale', 'UPan', 'VPan', 'TextureMapAxis', 'TextureRotation', 'LayerRotation')
LAYER_ROTATION_FIELDS = ('Pitch', 'Yaw', 'Roll')


class CoreConstantSource(NamedTuple):
    virtual_address: int
    struct_format: str
    little_endian_hex: str

    def value(self):
        return struct.unpack(self.struct_format, bytes.fromhex(self.little_endian_hex))[0]


INVERSE_ROTATION_NEGATIVE_ZERO_SOURCE = CoreConstantSource(0x101cdfbc, '<f', '00000080')
SINE_TABLE_PI_SOURCE = CoreConstantSource(0x101d4558, '<d', '182d4454fb210940')
SINE_TABLE_STEP_SOURCE = CoreConstantSource(0x101d5e38, '<d', '000000000000103f')
CORE_CONSTANT_SOURCES = (INVERSE_ROTATION_NEGATIVE_ZERO_SOURCE, SINE_TABLE_PI_SOURCE, SINE_TABLE_STEP_SOURCE)
TEX_COORDS_RECIPE = ('ATerrainInfo::CalcLayerTexCoords Engine.dll 0x1071c920 on the seamless load path (REA DB-23 Q1 b071c6ef: FinishLoadMap, '
                     'CheckComputeDataOnLoad 0x10594639, Update 0x10732cd4, CalcLayerTexCoords 0x10731d6f, store 0x1071cb86, draw copy 0x10738298) '
                     'with the Core.dll FCoords routines 0x1010f5b0, 0x1010f510, 0x1010fce0, 0x1010fa40, 0x1010c8d0, 0x10110240 and 0x1014df30 '
                     'and the FGlobalMath sine table 0x1014d4b4 (REA Q11 terrain-layer-mapping.json uvFormula)')


class TerrainCoords(NamedTuple):
    origin: tuple
    x_axis: tuple
    y_axis: tuple
    z_axis: tuple

    def axes(self):
        return self.x_axis, self.y_axis, self.z_axis


class LayerTexCoordsParameters(NamedTuple):
    u_scale: float
    v_scale: float
    u_pan: float
    v_pan: float
    texture_map_axis: int
    texture_rotation: float
    layer_rotation: tuple


UNIT_COORDS = TerrainCoords((0.0, 0.0, 0.0), (1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0))


def float32(value):
    return struct.unpack('<f', struct.pack('<f', value))[0]


@lru_cache(maxsize=1)
def sine_table():
    pi, step = SINE_TABLE_PI_SOURCE.value(), SINE_TABLE_STEP_SOURCE.value()
    return tuple(float32(math.sin(float(index + index) * pi * step)) for index in range(SINE_TABLE_ENTRIES))


def rotator_sine(angle):
    return sine_table()[(angle >> SINE_TABLE_INDEX_SHIFT) & SINE_TABLE_INDEX_MASK]


def rotator_cosine(angle):
    return rotator_sine(angle + QUARTER_TURN_ROTATOR_UNITS)


def transform_vector(vector, coords):
    return tuple(float32((vector[0] * axis[0] + vector[1] * axis[1]) + vector[2] * axis[2]) for axis in coords.axes())


def transform_point(point, coords):
    delta = [point[component] - coords.origin[component] for component in range(3)]
    return tuple(float32((delta[0] * axis[0] + delta[1] * axis[1]) + delta[2] * axis[2]) for axis in coords.axes())


def compose_coords(coords, by):
    return TerrainCoords(transform_point(coords.origin, by), *(transform_vector(axis, by) for axis in coords.axes()))


def transpose_coords(coords):
    x_axis, y_axis, z_axis = coords.axes()
    return TerrainCoords(tuple(-value for value in transform_vector(coords.origin, coords)), (x_axis[0], y_axis[0], z_axis[0]),
                         (x_axis[1], y_axis[1], z_axis[1]), (x_axis[2], y_axis[2], z_axis[2]))


def inverse_rotate_coords(coords, pitch, yaw, roll):
    negative_zero, origin = INVERSE_ROTATION_NEGATIVE_ZERO_SOURCE.value(), (0.0, 0.0, 0.0)
    sine, cosine = rotator_sine(roll), rotator_cosine(roll)
    coords = compose_coords(coords, TerrainCoords(origin, (1.0, negative_zero, 0.0), (negative_zero, cosine, sine), (0.0, -sine, cosine)))
    sine, cosine = rotator_sine(pitch), rotator_cosine(pitch)
    coords = compose_coords(coords, TerrainCoords(origin, (cosine, 0.0, -sine), (0.0, 1.0, negative_zero), (sine, 0.0, cosine)))
    sine, cosine = rotator_sine(yaw), rotator_cosine(yaw)
    return compose_coords(coords, TerrainCoords(origin, (cosine, -sine, negative_zero), (sine, cosine, 0.0), (negative_zero, 0.0, 1.0)))


def divide_vector(vector, divisor):
    reciprocal = float32(1.0 / divisor)
    return tuple(float32(component * reciprocal) for component in vector)


def swapped(vector, first, second):
    values = list(vector)
    values[first], values[second] = values[second], values[first]
    return tuple(values)


def map_axis_coords(coords, texture_map_axis):
    if texture_map_axis == XZ_TEXTURE_MAP_AXIS:
        return TerrainCoords(swapped(swapped(coords.origin, 1, 2), 0, 2), swapped(coords.x_axis, 0, 2), swapped(coords.y_axis, 0, 1),
                             swapped(coords.z_axis, 1, 2))
    if texture_map_axis == YZ_TEXTURE_MAP_AXIS:
        return TerrainCoords(swapped(coords.origin, 0, 2), swapped(coords.x_axis, 0, 2), coords.y_axis, swapped(coords.z_axis, 0, 2))
    return coords


def coords_row_major_matrix(coords):
    x_axis, y_axis, z_axis = coords.axes()
    negated_origin = [-value for value in coords.origin]
    translation = [float32((negated_origin[0] * axis[0] + negated_origin[1] * axis[1]) + negated_origin[2] * axis[2]) for axis in coords.axes()]
    return [[x_axis[0], y_axis[0], z_axis[0], 0.0], [x_axis[1], y_axis[1], z_axis[1], 0.0], [x_axis[2], y_axis[2], z_axis[2], 0.0],
            [*translation, 1.0]]


def calc_layer_tex_coords_matrix(to_world, to_heightmap, parameters):
    if not all(math.isfinite(scale) and scale != 0 for scale in (parameters.u_scale, parameters.v_scale)):
        raise FormatError(f'terrain layer scale {parameters.u_scale} x {parameters.v_scale} has no finite reciprocal')
    coords = compose_coords(inverse_rotate_coords(UNIT_COORDS, 0, math.trunc(parameters.texture_rotation), 0), transpose_coords(to_heightmap))
    coords = coords._replace(x_axis=divide_vector(coords.x_axis, parameters.u_scale), y_axis=divide_vector(coords.y_axis, parameters.v_scale))
    pan = transform_vector((float32(parameters.u_pan * parameters.u_scale), float32(parameters.v_pan * parameters.v_scale), 0.0), to_world)
    coords = coords._replace(origin=tuple(float32(pan[component] + coords.origin[component]) for component in range(3)))
    coords = map_axis_coords(coords, parameters.texture_map_axis)
    return coords_row_major_matrix(compose_coords(coords, inverse_rotate_coords(UNIT_COORDS, *parameters.layer_rotation)))


def native_terrain_coords(serialized_coords):
    return TerrainCoords(tuple(serialized_coords['origin']), *(tuple(axis) for axis in serialized_coords['axes']))


def row_major_matrix_float32_bytes(matrix):
    return struct.pack('<16f', *(value for row in matrix for value in row))
