import math
from typing import NamedTuple

from world.level_model import INDEX_NONE, NULL_LIGHT_REFERENCE
from world.terrain_coordinates import f32

LEAF_LIGHT_NOT_LIGHT_REASON_PREFIX = 'static-mesh-hardware-leaf-light-not-light:'
SPHERE_COMPONENTS = 4
SPHERE_AXES = 3
LOCAL_TO_WORLD_ROW_STRIDE = 4
TRANSLATION_ROW_OFFSET = 12
RECEIVER_FLAG_BITS = (('static', 1), ('special_lit', 2), ('static_lighting', 4), ('use_dynamic_lights', 8), ('unlit_check', 16), ('light_changed', 32),
                      ('culled_sunlight', 64))
UNRESOLVED_SPHERE = (0.0,) * SPHERE_COMPONENTS


class HardwareReceiverFlags(NamedTuple):
    max_lights: int
    static: bool
    special_lit: bool
    static_lighting: bool
    use_dynamic_lights: bool
    unlit_check: bool
    light_changed: bool
    culled_sunlight: bool

    def flag_bits(self):
        return sum(bit for field, bit in RECEIVER_FLAG_BITS if getattr(self, field))


class StaticMeshHardwareReceiver(NamedTuple):
    draw_type: int
    flags: HardwareReceiverFlags
    local_to_world: tuple
    sphere: tuple
    leaves: tuple


def transformed_sphere(local_sphere, local_to_world):
    x, y, z, radius = local_sphere
    center = tuple(f32(x * local_to_world[axis] + y * local_to_world[LOCAL_TO_WORLD_ROW_STRIDE + axis] + z * local_to_world[2 * LOCAL_TO_WORLD_ROW_STRIDE + axis]
                       + local_to_world[TRANSLATION_ROW_OFFSET + axis]) for axis in range(SPHERE_AXES))
    row_squares = [f32(sum(local_to_world[row * LOCAL_TO_WORLD_ROW_STRIDE + axis] * local_to_world[row * LOCAL_TO_WORLD_ROW_STRIDE + axis]
                           for axis in range(SPHERE_AXES))) for row in range(SPHERE_AXES)]
    largest = row_squares[1] if row_squares[1] >= row_squares[2] else row_squares[2]
    largest = row_squares[0] if row_squares[0] >= largest else largest
    return center + (f32(math.sqrt(largest) * radius),)


def permeating_light_segment(model, leaf_index):
    permeating = model.leaves[leaf_index][1]
    if permeating == INDEX_NONE:
        return ()
    return tuple(model.lights[permeating:model.lights.index(NULL_LIGHT_REFERENCE, permeating)])


def static_leaf_light_lists(model):
    return tuple(permeating_light_segment(model, leaf_index) for leaf_index in range(len(model.leaves)))


def leaf_light_class_reasons(package, leaf_light_lists, light_exports):
    return sorted({f'{LEAF_LIGHT_NOT_LIGHT_REASON_PREFIX}{package.exports[reference - 1]["classObject"]}'
                   for segment in leaf_light_lists for reference in segment if reference not in light_exports})
