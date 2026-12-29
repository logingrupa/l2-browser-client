from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import hashlib
from pathlib import Path
import shutil
import tempfile
from typing import NamedTuple

from native_store.catalog_writer import STORE_CATALOG_NAME, require_catalog_unchanged, require_catalog_within_byte_limit, store_file_key
from native_store.file_identity import file_identity
from native_store.hard_link_name_limit import linked_unless_at_the_name_limit
from native_store.interprocess_lock import shared_store_publish_lock
from native_store.verified_file_writes import CatalogWriteError, replace_file, sha256_hex, sha256_of_file
from native_store.linked_file_copy import bytes_to_copy_beside_links, source_can_be_linked
from native_store.store_paths import confined_child_path, refuse_reparse_points
from native_store.unit_ledger import BATCH_MINIMUM_FREE_BYTES, nearest_existing_ancestor

STORE_FILE_COPY_CHUNK_BYTES = 1024 * 1024
DESTINATION_HASHING_THREAD_COUNT = 12
DEVICE_AND_FILE_NUMBER = slice(0, 2)


class StoreFileSource(NamedTuple):
    relative: str
    source_path: Path
    sha256: str


class ExistingDestination(NamedTuple):
    path: Path
    identity: tuple
    store_file_source: StoreFileSource


class CheckedDestinations(NamedTuple):
    missing_sources: list
    identity_by_key: dict


def add_store_file_source(store_file_sources, relative, source_path, verified_store_file_by_key):
    key = store_file_key(relative)
    verified_store_file = verified_store_file_by_key.get(key)
    sha256 = sha256_of_file(source_path) if verified_store_file is None else verified_store_file.sha256
    first_source = store_file_sources.setdefault(key, StoreFileSource(relative, source_path, sha256))
    if (first_source.relative, first_source.sha256) != (relative, sha256):
        raise CatalogWriteError('Conflicting store file paths: ' + relative)


def existing_destination_sha256(existing_destination):
    source_identity = file_identity(existing_destination.store_file_source.source_path)
    if source_identity is not None and source_identity[DEVICE_AND_FILE_NUMBER] == existing_destination.identity[DEVICE_AND_FILE_NUMBER]:
        return existing_destination.store_file_source.sha256
    return sha256_of_file(existing_destination.path)


def checked_store_file_destinations(target_root, store_file_sources):
    missing_sources, existing_destination_by_key = [], {}
    for key, store_file_source in store_file_sources.items():
        destination = confined_child_path(target_root, store_file_source.relative)
        identity = file_identity(destination)
        if identity is None:
            missing_sources.append(store_file_source)
        else:
            existing_destination_by_key[key] = ExistingDestination(destination, identity, store_file_source)
    with ThreadPoolExecutor(max_workers=DESTINATION_HASHING_THREAD_COUNT) as hashing_threads:
        destination_sha256s = list(hashing_threads.map(existing_destination_sha256, existing_destination_by_key.values()))
    for existing_destination, destination_sha256 in zip(existing_destination_by_key.values(), destination_sha256s):
        if destination_sha256 != existing_destination.store_file_source.sha256:
            raise CatalogWriteError('Existing immutable store file differs; preserved: ' + str(existing_destination.path))
    return CheckedDestinations(missing_sources, {key: existing_destination.identity for key, existing_destination in existing_destination_by_key.items()})


def missing_store_file_sources(target_root, store_file_sources):
    return checked_store_file_destinations(target_root, store_file_sources).missing_sources


def store_file_is_linked(target_root, store_file_source):
    return source_can_be_linked(store_file_source.source_path, target_root)


def require_free_bytes_for_missing_store_files(target_root, missing_sources, disk_usage):
    if not missing_sources:
        return
    missing_bytes = bytes_to_copy_beside_links([store_file_source.source_path for store_file_source in missing_sources], target_root)
    free_bytes = disk_usage(nearest_existing_ancestor(target_root)).free
    if missing_bytes + BATCH_MINIMUM_FREE_BYTES > free_bytes:
        raise CatalogWriteError(f'Missing store files of {missing_bytes} bytes plus the floor of {BATCH_MINIMUM_FREE_BYTES} bytes exceed the '
                                f'{free_bytes} free bytes of the volume of {target_root}; nothing was written')


def corrupt_destination_refusal(destination):
    return CatalogWriteError('Existing immutable runtime asset is corrupt; preserved: ' + str(destination))


def require_existing_destination_holds_expected_sha256(destination, sha256):
    if sha256_of_file(destination) != sha256:
        raise corrupt_destination_refusal(destination)


def require_destination_unchanged_since_its_check(target_root, store_file_source, checked_identity):
    destination = confined_child_path(target_root, store_file_source.relative)
    if file_identity(destination) != checked_identity:
        require_existing_destination_holds_expected_sha256(destination, store_file_source.sha256)


def write_hashed_source_chunks(source_path, temporary_file):
    copied_bytes_digest = hashlib.sha256()
    with open(source_path, 'rb') as source_file:
        while chunk := source_file.read(STORE_FILE_COPY_CHUNK_BYTES):
            copied_bytes_digest.update(chunk)
            temporary_file.write(chunk)
    return copied_bytes_digest.hexdigest()


def require_source_bytes_hold_expected_sha256(store_file_source, source_bytes_sha256):
    if source_bytes_sha256 != store_file_source.sha256:
        raise CatalogWriteError(f'Store file source no longer has its expected SHA-256 {store_file_source.sha256}; '
                                f'copy stopped: {store_file_source.source_path}')


def write_temporary_copy_of_expected_source(store_file_source, temporary_file):
    with temporary_file:
        copied_sha256 = write_hashed_source_chunks(store_file_source.source_path, temporary_file)
    require_source_bytes_hold_expected_sha256(store_file_source, copied_sha256)


def copy_source_to_absent_destination(store_file_source, destination):
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary_file = tempfile.NamedTemporaryFile(dir=destination.parent, prefix=destination.name + '.', suffix='.tmp', delete=False)
    temporary = Path(temporary_file.name)
    try:
        write_temporary_copy_of_expected_source(store_file_source, temporary_file)
        if destination.exists():
            require_existing_destination_holds_expected_sha256(destination, store_file_source.sha256)
            return
        temporary.rename(destination)
    finally:
        temporary.unlink(missing_ok=True)
    if sha256_of_file(destination) != store_file_source.sha256:
        raise CatalogWriteError('Runtime copy hash differs: ' + str(destination))


def link_source_to_absent_destination(store_file_source, destination):
    destination.parent.mkdir(parents=True, exist_ok=True)
    try:
        linked = linked_unless_at_the_name_limit(store_file_source.source_path, destination)
    except FileExistsError:
        require_existing_destination_holds_expected_sha256(destination, store_file_source.sha256)
        return
    if not linked:
        copy_source_to_absent_destination(store_file_source, destination)
        return
    try:
        require_source_bytes_hold_expected_sha256(store_file_source, sha256_of_file(destination))
    except CatalogWriteError:
        destination.unlink()
        raise


def copy_immutable_store_file(target_root, store_file_source):
    destination = confined_child_path(target_root, store_file_source.relative)
    if destination.exists():
        require_existing_destination_holds_expected_sha256(destination, store_file_source.sha256)
    elif store_file_is_linked(target_root, store_file_source):
        link_source_to_absent_destination(store_file_source, destination)
    else:
        copy_source_to_absent_destination(store_file_source, destination)


def copy_store_files(target_root, store_file_sources, before, after, *, disk_usage=shutil.disk_usage):
    root = refuse_reparse_points(target_root)
    with shared_store_publish_lock(root):
        return copy_checked_store_files(root, store_file_sources, before, after, disk_usage)


def copy_checked_store_files(root, store_file_sources, before, after, disk_usage):
    checked_destinations = checked_store_file_destinations(root, store_file_sources)
    require_catalog_unchanged(root, before)
    catalog_path = confined_child_path(root, STORE_CATALOG_NAME)
    require_catalog_within_byte_limit(catalog_path, after)
    require_free_bytes_for_missing_store_files(root, checked_destinations.missing_sources, disk_usage)
    for key, store_file_source in store_file_sources.items():
        if key in checked_destinations.identity_by_key:
            require_destination_unchanged_since_its_check(root, store_file_source, checked_destinations.identity_by_key[key])
        else:
            copy_immutable_store_file(root, store_file_source)
    require_catalog_unchanged(root, before)
    catalog_replaced = after != before
    if catalog_replaced:
        replace_file(catalog_path, after)
    return {'filesWritten': len(checked_destinations.missing_sources) + int(catalog_replaced), 'catalogSha256': sha256_hex(after)}
