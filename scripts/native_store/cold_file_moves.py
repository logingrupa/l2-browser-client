from __future__ import annotations

from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import shutil
from typing import NamedTuple

from native_store import drive_media
from native_store.interprocess_lock import INTERPROCESS_LOCK_FOLDER_NAME
from native_store import linked_file_copy
from native_store.store_paths import REPARSE_POINT_ATTRIBUTE
from native_store.unit_ledger import BATCH_MINIMUM_FREE_BYTES, nearest_existing_ancestor
from native_store.verified_file_writes import sha256_of_file

SSD_COLD_ROOT_DRIVES = ('D:', 'E:')
D_DRIVE_COLD_ROOT_FREE_BYTES_FLOOR = 100 * 1024 ** 3
COLD_ROOT_FREE_BYTES_FLOOR_BY_DRIVE = {'D:': D_DRIVE_COLD_ROOT_FREE_BYTES_FLOOR}
COLD_MOVES_FOLDER_NAME = 'cold-moves'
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


def require_ssd_cold_root_drive_letter(cold_root):
    cold_root = Path(cold_root).absolute()
    if cold_root.drive.upper() not in SSD_COLD_ROOT_DRIVES:
        raise ColdArtifactsError(f'a cold root lives only on the SSDs {", ".join(SSD_COLD_ROOT_DRIVES)}, never on the hot drive C: or a hard drive: '
                                 f'{cold_root}')
    return cold_root


def require_unredirected_location(location):
    try:
        redirection = drive_media.redirection_of(location)
    except OSError as error:
        raise ColdArtifactsError(f'{location} cannot be resolved, so it is refused: {error}') from error
    if redirection is not None:
        raise ColdArtifactsError(f'{location} reaches {redirection} through a junction, symbolic link, short name, mounted volume or substituted '
                                 f'drive, so it is refused')
    return location


def require_cold_root_on_an_ssd(cold_root):
    cold_root = require_unredirected_location(require_ssd_cold_root_drive_letter(cold_root))
    drive = cold_root.drive.upper()
    try:
        incurs_seek_penalty = drive_media.drive_incurs_seek_penalty(drive)
    except OSError as error:
        raise ColdArtifactsError(f'the media type of {drive} cannot be read, so {cold_root} is refused as a cold root: {error}') from error
    if incurs_seek_penalty:
        raise ColdArtifactsError(f'{drive} reports a seek penalty, so it is a hard drive and {cold_root} is refused as a cold root')
    return cold_root


def plan_runs_in_any_window():
    return None


def require_cold_root(cold_root, folder):
    cold_root = require_cold_root_on_an_ssd(cold_root)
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


def pin_mismatches(files, pinned_sha256_by_relative):
    pinned_files = [file for file in files if file.relative in pinned_sha256_by_relative]
    with ThreadPoolExecutor(max_workers=PIN_CHECK_WORKER_COUNT) as hashing_pool:
        measured_sha256s = list(hashing_pool.map(lambda file: sha256_of_file(file.path), pinned_files))
    return [{'path': file.relative, 'pinSha256': pinned_sha256_by_relative[file.relative], 'sha256': measured_sha256}
            for file, measured_sha256 in zip(pinned_files, measured_sha256s) if measured_sha256 != pinned_sha256_by_relative[file.relative]]


def cold_root_free_bytes_floor(cold_root):
    return COLD_ROOT_FREE_BYTES_FLOOR_BY_DRIVE.get(Path(cold_root).absolute().drive.upper(), BATCH_MINIMUM_FREE_BYTES)


def free_space_report(hot_path, cold_root, bytes_copied, bytes_freed, bytes_already_on_cold_root):
    hot_free_bytes = shutil.disk_usage(nearest_existing_ancestor(Path(hot_path))).free
    report = {'hotFreeBytes': hot_free_bytes, 'hotFreeBytesAfter': hot_free_bytes + bytes_freed, 'freeBytesFloor': BATCH_MINIMUM_FREE_BYTES}
    if cold_root is not None:
        cold_free_bytes = shutil.disk_usage(nearest_existing_ancestor(Path(cold_root))).free
        cold_floor, cold_free_bytes_after = cold_root_free_bytes_floor(cold_root), cold_free_bytes - (bytes_copied - bytes_already_on_cold_root)
        report.update(coldFreeBytes=cold_free_bytes, bytesAlreadyOnColdRoot=bytes_already_on_cold_root, coldFreeBytesAfter=cold_free_bytes_after,
                      coldFreeBytesFloor=cold_floor, coldFloorRefusesTheMove=cold_free_bytes_after < cold_floor)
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


def grouped_by_key(files, group_key_of):
    groups = {}
    for file in files:
        groups.setdefault(group_key_of(file), []).append(file)
    return list(groups.values())


def require_cold_free_bytes(cold_root, needed_bytes):
    free_bytes, cold_floor = shutil.disk_usage(nearest_existing_ancestor(Path(cold_root))).free, cold_root_free_bytes_floor(cold_root)
    if needed_bytes + cold_floor > free_bytes:
        raise ColdArtifactsError(f'{needed_bytes} bytes plus the floor of {cold_floor} exceed the {free_bytes} free bytes of {cold_root}: '
                                 f'ask the owner for room on an SSD, since a hard drive is never a cold root')
