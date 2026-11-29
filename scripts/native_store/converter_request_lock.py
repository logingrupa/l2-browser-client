from pathlib import Path

from native_store.canonical_json import canonical_json_bytes
from native_store.interprocess_lock import CONVERTER_LOCK_KEY_PREFIX, interprocess_lock, lane_lock_folder


def convert_under_request_lock(converter, request):
    converter_folder = Path(converter.output)
    key = '\n'.join([CONVERTER_LOCK_KEY_PREFIX + converter_folder.as_posix(), canonical_json_bytes(request).decode('ascii')])
    with interprocess_lock(lane_lock_folder(converter_folder.parent), key):
        return converter.convert(request)
