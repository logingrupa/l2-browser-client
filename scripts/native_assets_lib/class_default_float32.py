import math
import struct

UE_ZERO_PROVENANCE = 'ue-zero'
FLOAT32_FORMAT = '<f'


class Float32ValueError(ValueError):
    pass


def float32_value(value, label):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise Float32ValueError(f'{label} is not a number: {value!r}')
    try:
        rounded = struct.unpack(FLOAT32_FORMAT, struct.pack(FLOAT32_FORMAT, value))[0]
    except OverflowError as error:
        raise Float32ValueError(f'{label} {value!r} lies outside float32') from error
    if not math.isfinite(rounded):
        raise Float32ValueError(f'{label} {value!r} is not finite')
    return rounded
