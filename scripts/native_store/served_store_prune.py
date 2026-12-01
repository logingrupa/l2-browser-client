from __future__ import annotations

from collections import defaultdict
import os
import re
from pathlib import Path
from typing import NamedTuple

from native_store.catalog_writer import STORE_CATALOG_NAME, read_current_catalog_bytes
from native_store.cold_file_moves import (ColdArtifactsError, distinct_bytes, first_name_by_source_file, folder_file_paths, freed_bytes, grouped_by_key,
                                          surveyed_file)
from native_store.content_addressed_pins import bundle_folder_of, content_address_check
from native_store.interprocess_lock import LANE_STORE_FOLDER_NAME
from native_store.lane_history_references import lane_store_paths_of, store_pin_graph
from native_store.merge_lane_store import MAIN_CHECKOUT_STORE_PARTS, main_checkout_root
from native_store.repository_pinned_paths import is_pinned, pins_below
from native_store.store_paths import refuse_reparse_points
from native_store.verified_file_writes import sha256_hex

SERVED_STORE_PATH = '/'.join(MAIN_CHECKOUT_STORE_PARTS)
CONTENT_FOLDER_PATTERN = re.compile(r'[0-9a-f]{64}')
CONTENT_FOLDERS_LABEL = '<content folders>'
STORE_ROOT_FILES_LABEL = '.'
REPORTED_PIN_MISMATCH_COUNT = 50


class ServedPruneSurvey(NamedTuple):
    served_root: Path
    catalog_bytes: bytes
    groups: list
    pinned_sha256_by_relative: dict
    kept_for_repository_pins: list
    pin_mismatches: list
    files_refused_for_pin_mismatch: int

    @property
    def movable(self):
        return [file for group in self.groups for file in group]


def require_served_store_root(served_root):
    served_root = refuse_reparse_points(served_root)
    expected_root = Path(os.path.realpath(main_checkout_root(served_root).joinpath(*MAIN_CHECKOUT_STORE_PARTS)))
    if Path(os.path.realpath(served_root)) != expected_root:
        raise ColdArtifactsError(f'the served store is {SERVED_STORE_PATH} of the main checkout ({expected_root}), not {served_root}')
    return served_root


def require_expected_served_catalog(served_root, expected_catalog_sha256):
    catalog_bytes = read_current_catalog_bytes(served_root)
    if catalog_bytes is None:
        raise ColdArtifactsError(f'the served store has no catalog: {served_root / STORE_CATALOG_NAME}')
    if expected_catalog_sha256 is not None and sha256_hex(catalog_bytes) != expected_catalog_sha256:
        raise ColdArtifactsError(f'the served catalog is {sha256_hex(catalog_bytes)}, not the expected {expected_catalog_sha256}; nothing moves')
    return catalog_bytes


def served_group_key(file):
    return bundle_folder_of(file.relative) or file.relative


def unreferenced_served_files(served_root, referenced_paths, repository_pins):
    pins = pins_below(repository_pins, [SERVED_STORE_PATH])
    movable, kept_for_repository_pins, bundles_with_kept_files = [], [], set()
    for path in folder_file_paths(served_root):
        relative = path.relative_to(served_root).as_posix()
        if relative.casefold() == STORE_CATALOG_NAME:
            continue
        if f'{LANE_STORE_FOLDER_NAME}/{relative.casefold()}' in referenced_paths:
            bundles_with_kept_files.add(bundle_folder_of(relative))
            continue
        if is_pinned(f'{SERVED_STORE_PATH}/{relative}', pins):
            bundles_with_kept_files.add(bundle_folder_of(relative))
            kept_for_repository_pins.append(relative)
            continue
        movable.append(surveyed_file(relative, path))
    whole_bundle_folders = {bundle_folder_of(file.relative) for file in movable} - bundles_with_kept_files - {None}
    return movable, kept_for_repository_pins, whole_bundle_folders


def survey_served_prune(served_root, catalog_bytes, repository_pins):
    referenced_paths = lane_store_paths_of(store_pin_graph(served_root, catalog_bytes))
    movable, kept_for_repository_pins, whole_bundle_folders = unreferenced_served_files(served_root, referenced_paths, repository_pins)
    check = content_address_check(movable, lambda file: file.relative, lambda file: bundle_folder_of(file.relative), whole_bundle_folders,
                                  served_group_key)
    groups = grouped_by_key([file for file in movable if served_group_key(file) not in check.refused_keys], served_group_key)
    refused_file_count = sum(served_group_key(file) in check.refused_keys for file in movable)
    return ServedPruneSurvey(served_root, catalog_bytes, groups, check.pinned_sha256_by_relative, kept_for_repository_pins, check.mismatches,
                             refused_file_count)


def served_folder_of(relative):
    top, separator, _ = relative.partition('/')
    if not separator:
        return STORE_ROOT_FILES_LABEL
    return CONTENT_FOLDERS_LABEL if CONTENT_FOLDER_PATTERN.fullmatch(top) else top


def bytes_by_served_folder(movable):
    first_names = first_name_by_source_file(movable)
    by_folder = defaultdict(lambda: {'files': 0, 'bytesCopied': 0})
    for file in movable:
        folder = by_folder[served_folder_of(file.relative)]
        folder['files'] += 1
        if first_names[file.source_file] == file.relative:
            folder['bytesCopied'] += file.byte_count
    return dict(sorted(by_folder.items(), key=lambda item: -item[1]['bytesCopied']))


def served_prune_report(survey):
    movable = survey.movable
    return {'servedStore': survey.served_root.as_posix(), 'catalogSha256': sha256_hex(survey.catalog_bytes), 'filesToMove': len(movable),
            'bytesCopied': distinct_bytes(movable), 'bytesFreed': freed_bytes(movable), 'byFolder': bytes_by_served_folder(movable),
            'keptForRepositoryPins': len(survey.kept_for_repository_pins), 'filesRefusedForPinMismatch': survey.files_refused_for_pin_mismatch,
            'pinMismatches': survey.pin_mismatches[:REPORTED_PIN_MISMATCH_COUNT]}
