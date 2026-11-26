from native_catalog.ue2 import FormatError

MAXIMUM_STREAM_ELEMENTS = 4_000_000


def counted(reader, label, maximum=MAXIMUM_STREAM_ELEMENTS):
    count = reader.compact()
    if not 0 <= count <= maximum:
        raise FormatError(f'{label} declares {count} elements')
    return count


def compact_indices(reader, count):
    return tuple(reader.compact() for _ in range(count))


def declared_array_end(reader, is_lazy):
    return reader.number('i') if is_lazy else None


def require_declared_array_end(reader, array_end, label):
    if array_end is not None and array_end != reader.position:
        raise FormatError(f'{label} end at {reader.position}, not at their declared end {array_end}')
