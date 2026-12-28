import math

VECTOR_AXES = ('X', 'Y', 'Z')


def is_finite_number(value):
    return type(value) in (int, float) and math.isfinite(value)


def is_finite_vector(value):
    return isinstance(value, dict) and set(value) == set(VECTOR_AXES) and all(is_finite_number(value[axis]) for axis in VECTOR_AXES)
