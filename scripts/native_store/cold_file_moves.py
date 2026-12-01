from __future__ import annotations

from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import shutil
import tempfile
from typing import NamedTuple

from native_store.canonical_json import canonical_json_bytes
from native_store.file_identity import file_identity
from native_store.interprocess_lock import INTERPROCESS_LOCK_FOLDER_NAME
from native_store import linked_file_copy
from native_store.store_file_copy import write_hashed_source_chunks
from native_store.store_paths import REPARSE_POINT_ATTRIBUTE
from native_store.unit_ledger import BATCH_MINIMUM_FREE_BYTES, nearest_existing_ancestor
from native_store.verified_file_writes import sha256_of_file

HOT_DRIVES = ('C:', 'D:')
COLD_MOVES_FOLDER_NAME = 'cold-moves'
COLD_MANIFEST_NAME = 'cold-manifest.json'
COLD_MANIFEST_SCHEMA_VERSION = 2
PIN_CHECK_WORKER_COUNT = 8
DEVICE_AND_FILE_NUMBER = slice(0, 2)
IDENTITY_BYTE_COUNT = 2
IDENTITY_MODIFICATION_TIME = 3


class ColdArtifactsError(ValueError):
    pass


class SurveyedFile(NamedTuple):
    relative: str
    path: Path
    identity: tuple
    link_count: int

    @property
    def source_file(self):
        return self.identity[DEVICE_AND_FILE_NUMBER]

    @property
    def byte_count(self):
        return self.identity[IDENTITY_BYTE_COUNT]

    @property
    def modification_time_ns(self):
        return self.identity[IDENTITY_MODIFICATION_TIME]


def surveyed_file(relative, path):
    status = os.stat(path, follow_symlinks=False)
    return SurveyedFile(relative, Path(path), (status.st_dev, status.st_ino, status.st_size, status.st_mtime_ns), status.st_nlink)


def folder_file_paths(folder):
    for entry in sorted(os.scandir(folder), key=lambda entry: entry.name):
        if entry.stat(follow_symlinks=False).st_file_attributes & REPARSE_POINT_ATTRIBUTE:
            raise ColdArtifactsError(f'a junction or symlink inside a cold artifacts folder is refused: {entry.path}')
        if entry.is_dir(follow_symlinks=False) and entry.name == INTERPROCESS_LOCK_FOLDER_NAME:
            continue
        if entry.is_dir(follow_symlinks=False):
            yield from folder_file_paths(entry.path)
        else:
            yield Path(entry.path)


def require_cold_root(cold_root, folder):
    cold_root = Path(cold_root).absolute()
    if cold_root.drive.upper() in HOT_DRIVES:
        raise ColdArtifactsError(f'the cold root must be on an HDD, not on the hot drive {cold_root.drive}: {cold_root}')
    if linked_file_copy.paths_are_on_one_volume(folder, cold_root):
        raise ColdArtifactsError(f'the cold root is on the volume of the moved folder: {cold_root}')
    return cold_root


def first_name_by_source_file(surveyed):
    first_names = {}
    for file in surveyed:
        first_names.setdefault(file.source_file, file.relative)
    return first_names


def names_by_source_file(surveyed):
    return Counter(file.source_file for file in surveyed)


def distinct_bytes(surveyed):
    first_names = first_name_by_source_file(surveyed)
    return sum(file.byte_count for file in surveyed if first_names[file.source_file] == file.relative)


def freed_bytes(surveyed):
    name_counts, counted_source_files, bytes_freed = names_by_source_file(surveyed), set(), 0
    for file in surveyed:
        if file.source_file not in counted_source_files and name_counts[file.source_file] == file.link_count:
            counted_source_files.add(file.source_file)
            bytes_freed += file.byte_count
    return bytes_freed


def copy_with_verified_sha256(source_path, destination, modification_time_ns, pinned_sha256):
    source_sha256 = sha256_of_file(source_path)
    if pinned_sha256 is not None and source_sha256 != pinned_sha256:
        raise ColdArtifactsError(f'{source_path} hashes to {source_sha256}, not its pin {pinned_sha256}; nothing of it was copied')
    expected_sha256 = pinned_sha256 or source_sha256
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=destination.parent, prefix=destination.name + '.', suffix='.tmp', delete=False) as temporary_file:
        temporary = Path(temporary_file.name)
        copied_sha256 = write_hashed_source_chunks(source_path, temporary_file)
    try:
        if copied_sha256 != expected_sha256:
            raise ColdArtifactsError(f'{source_path} changed while it was copied: {copied_sha256} is not {expected_sha256}')
        if sha256_of_file(temporary) != expected_sha256:
            raise ColdArtifactsError(f'cold copy reads back with another SHA-256 than {expected_sha256}: {destination}')
        os.utime(temporary, ns=(modification_time_ns, modification_time_ns))
        temporary.rename(destination)
    finally:
        temporary.unlink(missing_ok=True)
    return expected_sha256


def pin_mismatches(files, pinned_sha256_by_relative):
    pinned_files = [file for file in files if file.relative in pinned_sha256_by_relative]
    with ThreadPoolExecutor(max_workers=PIN_CHECK_WORKER_COUNT) as hashing_pool:
        measured_sha256s = list(hashing_pool.map(lambda file: sha256_of_file(file.path), pinned_files))
    return [{'path': file.relative, 'pinSha256': pinned_sha256_by_relative[file.relative], 'sha256': measured_sha256}
            for file, measured_sha256 in zip(pinned_files, measured_sha256s) if measured_sha256 != pinned_sha256_by_relative[file.relative]]


def free_space_report(hot_path, cold_root, bytes_copied, bytes_freed):
    hot_free_bytes = shutil.disk_usage(nearest_existing_ancestor(Path(hot_path))).free
    report = {'hotFreeBytes': hot_free_bytes, 'hotFreeBytesAfter': hot_free_bytes + bytes_freed, 'freeBytesFloor': BATCH_MINIMUM_FREE_BYTES}
    if cold_root is not None:
        cold_free_bytes = shutil.disk_usage(nearest_existing_ancestor(Path(cold_root))).free
        report.update(coldFreeBytes=cold_free_bytes, coldFreeBytesAfter=cold_free_bytes - bytes_copied)
    return report


def unused_cold_folder_name(prefix, cold_checkout_folder, pointer_folder, date_text):
    suffix = 0
    while True:
        name = prefix + date_text + (f'-{suffix}' if suffix else '')
        if not (cold_checkout_folder / name).exists() and not (pointer_folder / (name + '.json')).exists():
            return name
        suffix += 1


def remove_emptied_folders(folders):
    for folder in sorted(set(folders), key=lambda folder: len(folder.parts), reverse=True):
        with os.scandir(folder) as entries:
            is_empty = next(entries, None) is None
        if is_empty:
            os.rmdir(folder)


def emptied_folder_candidates(root, relative):
    parts = relative.split('/')
    return [Path(root).joinpath(*parts[:depth]) for depth in range(1, len(parts))]


def require_cold_free_bytes(cold_root, needed_bytes):
    free_bytes = shutil.disk_usage(nearest_existing_ancestor(cold_root)).free
    if needed_bytes + BATCH_MINIMUM_FREE_BYTES > free_bytes:
        raise ColdArtifactsError(f'{needed_bytes} bytes plus the floor of {BATCH_MINIMUM_FREE_BYTES} exceed the {free_bytes} free bytes of {cold_root}')


def remove_moved_names(surveyed):
    for file in surveyed:
        if file_identity(file.path) != file.identity:
            raise ColdArtifactsError(f'{file.path} changed after its cold copy; it and every later name stay in place')
        file.path.unlink()


def copy_surveyed_files_to_cold_folder(cold_folder, surveyed, pinned_sha256_by_source_file):
    if cold_folder.exists():
        raise ColdArtifactsError(f'a cold copy of this folder already exists: {cold_folder}')
    cold_folder.mkdir(parents=True)
    first_names = first_name_by_source_file(surveyed)
    rows, sha256_by_first_name = [], {}
    for file in surveyed:
        first_name = first_names[file.source_file]
        if first_name == file.relative:
            sha256_by_first_name[file.relative] = copy_with_verified_sha256(file.path, cold_folder / file.relative, file.modification_time_ns,
                                                                            pinned_sha256_by_source_file.get(file.source_file))
            rows.append([file.relative, file.byte_count, sha256_by_first_name[file.relative], file.modification_time_ns, None, file.link_count])
        else:
            rows.append([file.relative, file.byte_count, sha256_by_first_name[first_name], file.modification_time_ns, first_name, file.link_count])
    return rows


def publish_cold_manifest_and_remove_sources(source_folder, cold_folder, rows, surveyed, pointer_path):
    manifest_bytes = canonical_json_bytes({'schemaVersion': COLD_MANIFEST_SCHEMA_VERSION, 'sourceFolder': Path(source_folder).as_posix(),
                                           'coldFolder': cold_folder.as_posix(), 'files': rows})
    (cold_folder / COLD_MANIFEST_NAME).write_bytes(manifest_bytes)
    pointer_path.parent.mkdir(parents=True, exist_ok=True)
    pointer_path.write_bytes(manifest_bytes)
    remove_moved_names(surveyed)


def read_cold_manifest(pointer_path):
    try:
        manifest = json.loads(Path(pointer_path).read_bytes())
    except (OSError, ValueError) as error:
        raise ColdArtifactsError(f'cold manifest pointer is unreadable: {pointer_path}: {error}') from error
    if not (isinstance(manifest, dict) and manifest.get('schemaVersion') == COLD_MANIFEST_SCHEMA_VERSION
            and isinstance(manifest.get('files'), list) and isinstance(manifest.get('sourceFolder'), str)
            and isinstance(manifest.get('coldFolder'), str)):
        raise ColdArtifactsError(f'cold manifest pointer is not a schemaVersion {COLD_MANIFEST_SCHEMA_VERSION} cold manifest: {pointer_path}')
    return manifest


def restore_cold_folder(pointer_path):
    manifest = read_cold_manifest(pointer_path)
    folder, cold_folder = Path(manifest['sourceFolder']), Path(manifest['coldFolder'])
    restored = 0
    for relative, _, sha256, modification_time_ns, linked_to, _ in manifest['files']:
        destination = folder / relative
        if destination.exists():
            if sha256_of_file(destination) != sha256:
                raise ColdArtifactsError(f'a restore destination holds other bytes; preserved: {destination}')
            continue
        if linked_to is None:
            copy_with_verified_sha256(cold_folder / relative, destination, modification_time_ns, sha256)
        else:
            destination.parent.mkdir(parents=True, exist_ok=True)
            os.link(folder / linked_to, destination)
        restored += 1
    Path(pointer_path).unlink()
    return {'folder': folder.as_posix(), 'restoredNames': restored, 'coldFolder': cold_folder.as_posix()}
