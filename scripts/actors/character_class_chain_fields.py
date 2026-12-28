import math

from actors.npc_requests import ACTOR_DEFAULT_UNRESOLVED_REASON_PREFIX
from actors.pawn_pre_pivot import pre_pivot_zero_source, pre_pivot_zero_vector

COLLISION_SOURCE_FIELDS = (('collisionRadius', 'CollisionRadius'), ('collisionHeight', 'CollisionHeight'))
DRAW_SCALE_FIELD, DRAW_SCALE_3D_FIELD, PRE_PIVOT_FIELD = 'DrawScale', 'DrawScale3D', 'PrePivot'
VECTOR_AXES = ('X', 'Y', 'Z')
CHARACTER_PIVOT_UNAPPLIED_REASON = 'character-pivot-unapplied'


class CharacterClassChainError(ValueError):
    pass


def is_finite_number(value):
    return type(value) in (int, float) and math.isfinite(value)


def positive_number_value(properties, source_field):
    value = properties.get(source_field)
    return value if is_finite_number(value) and value > 0 else None


def finite_vector_value(properties, source_field):
    value = properties.get(source_field)
    return value if isinstance(value, dict) and set(value) == set(VECTOR_AXES) and all(is_finite_number(value[axis]) for axis in VECTOR_AXES) else None


def positive_vector_value(properties, source_field):
    value = finite_vector_value(properties, source_field)
    return value if value is not None and all(value[axis] > 0 for axis in VECTOR_AXES) else None


def class_supplying_field(class_reference, source_field, read_class_definition, read_value=positive_number_value):
    reference, chain = class_reference, []
    while reference:
        if reference in chain:
            raise CharacterClassChainError(f'cyclic class chain at {reference}')
        chain.append(reference)
        definition = read_class_definition(reference)
        value = read_value(definition['properties'], source_field)
        if value is not None:
            return {'value': value, 'class': reference}
        reference = definition['nativeSuperClass']
    return {'reason': ACTOR_DEFAULT_UNRESOLVED_REASON_PREFIX + source_field, 'classChain': chain}


def collision_from_class_chain(class_reference, read_class_definition):
    return {profile_field: class_supplying_field(class_reference, source_field, read_class_definition)
            for profile_field, source_field in COLLISION_SOURCE_FIELDS}


def pre_pivot_from_class_chain(class_reference, read_class_definition):
    supplied = class_supplying_field(class_reference, PRE_PIVOT_FIELD, read_class_definition, finite_vector_value)
    if 'value' in supplied:
        return supplied
    return {'value': pre_pivot_zero_vector(), 'classChain': supplied['classChain'], **pre_pivot_zero_source()}


def presentation_from_class_chain(class_reference, read_class_definition):
    return {'drawScale': class_supplying_field(class_reference, DRAW_SCALE_FIELD, read_class_definition),
            'drawScale3D': class_supplying_field(class_reference, DRAW_SCALE_3D_FIELD, read_class_definition, positive_vector_value),
            'prePivot': pre_pivot_from_class_chain(class_reference, read_class_definition)}


def presentation_reason(presentation):
    scale_reason = next((presentation[field]['reason'] for field in ('drawScale', 'drawScale3D') if 'reason' in presentation[field]), None)
    pivot = presentation['prePivot'].get('value')
    return scale_reason or (CHARACTER_PIVOT_UNAPPLIED_REASON if pivot and any(pivot[axis] != 0 for axis in VECTOR_AXES) else None)


def bone_name_value(properties, source_field):
    value = properties.get(source_field)
    return value if isinstance(value, str) and value else None


def bone_from_class_chain(class_reference, source_field, read_class_definition):
    return class_supplying_field(class_reference, source_field, read_class_definition, bone_name_value).get('value')
