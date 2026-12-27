from pathlib import Path

from native_store.catalog_writer import NATIVE_RESOURCE_PREFIX
from native_store.store_paths import StorePathError, confined_child_path
from native_store.verified_file_writes import sha256_hex


def native_resource_store_path(store_root, resource):
    if not (isinstance(resource, str) and resource.startswith(NATIVE_RESOURCE_PREFIX)):
        raise StorePathError(f'store resource does not start with {NATIVE_RESOURCE_PREFIX}: {resource!r}')
    return confined_child_path(Path(store_root), resource[len(NATIVE_RESOURCE_PREFIX):])


def file_output_record(lane_folder, path):
    payload = Path(path).read_bytes()
    return {'path': Path(path).relative_to(lane_folder).as_posix(), 'sha256': sha256_hex(payload), 'bytes': len(payload)}
