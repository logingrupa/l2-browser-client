from __future__ import annotations

from collections import defaultdict
import os
import re
from pathlib import Path
from typing import NamedTuple

from native_store.catalog_writer import STORE_CATALOG_NAME, read_current_catalog_bytes
from native_store.cold_file_moves import ColdArtifactsError, distinct_bytes, first_name_by_source_file, folder_file_paths, freed_bytes, surveyed_file
from native_store.interprocess_lock import LANE_STORE_FOLDER_NAME
from native_store.lane_history_references import lane_store_paths_of, store_pin_graph
from native_store.merge_lane_store import MAIN_CHECKOUT_STORE_PARTS, main_checkout_root
from native_store.script_pinned_paths import is_at_or_under_pinned_path, pinned_paths_below
from native_store.store_paths import refuse_reparse_points
from native_store.verified_file_writes import sha256_hex

SERVED_STORE_PATH = '/'.join(MAIN_CHECKOUT_STORE_PARTS)
CONTENT_FOLDER_PATTERN = re.compile(r'[0-9a-f]{64}')
CONTENT_FOLDERS_LABEL = '<content folders>'
STORE_ROOT_FILES_LABEL = '.'


class ServedPruneSurvey(NamedTuple):
    served_root: Path
    catalog_bytes: bytes
    movable: list
    kept_for_script_pins: list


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


def unreferenced_served_files(served_root, referenced_paths, script_pinned_paths):
    pinned_paths = pinned_paths_below(script_pinned_paths, [SERVED_STORE_PATH]) - {f'{SERVED_STORE_PATH}/{STORE_CATALOG_NAME}'.casefold()}
    movable, kept_for_script_pins = [], []
    for path in folder_file_paths(served_root):
        relative = path.relative_to(served_root).as_posix()
        if relative.casefold() == STORE_CATALOG_NAME or f'{LANE_STORE_FOLDER_NAME}/{relative.casefold()}' in referenced_paths:
            continue
        if is_at_or_under_pinned_path(f'{SERVED_STORE_PATH}/{relative}', pinned_paths):
            kept_for_script_pins.append(relative)
            continue
        movable.append(surveyed_file(relative, path))
    return movable, kept_for_script_pins


def survey_served_prune(served_root, catalog_bytes, script_pinned_paths):
    referenced_paths = lane_store_paths_of(store_pin_graph(served_root, catalog_bytes))
    return ServedPruneSurvey(served_root, catalog_bytes, *unreferenced_served_files(served_root, referenced_paths, script_pinned_paths))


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
    return {'servedStore': survey.served_root.as_posix(), 'catalogSha256': sha256_hex(survey.catalog_bytes), 'filesToMove': len(survey.movable),
            'bytesCopied': distinct_bytes(survey.movable), 'bytesFreed': freed_bytes(survey.movable), 'byFolder': bytes_by_served_folder(survey.movable),
            'keptForScriptPins': len(survey.kept_for_script_pins)}
