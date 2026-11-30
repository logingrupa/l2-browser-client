from __future__ import annotations

import json
import shutil
import time
from typing import NamedTuple

from native_store.lane_sharing_candidates import CONVERTER_INDEX_FOLDER_NAME, lane_converter_folders
from native_store.store_paths import SHA256_PATTERN, require_lane_write_outside_real_lane_stores

PARTIAL_CONVERTER_TARGET_MESSAGE_PREFIX = 'Existing content-addressed output is corrupt: '
INDEX_RECORD_SUFFIX = '.json'


class PartialConverterTargetError(OSError):
    pass


def raise_when_the_converter_target_is_partial(conversion_error):
    if str(conversion_error).startswith(PARTIAL_CONVERTER_TARGET_MESSAGE_PREFIX):
        raise PartialConverterTargetError(f'{conversion_error}; a stopped conversion left it partial, so this unit stays unsealed; list and '
                                          'remove partial targets with python -B scripts/native_store/find_partial_converter_targets.py '
                                          '--lane <lane> --remove') from conversion_error


class PartialConverterTarget(NamedTuple):
    converter_folder_name: str
    content_folder_name: str
    age_seconds: int


def indexed_content_folder_names(converter_folder):
    names = set()
    for index_record_path in (converter_folder / CONVERTER_INDEX_FOLDER_NAME).glob('*' + INDEX_RECORD_SUFFIX):
        record = json.loads(index_record_path.read_bytes())
        if isinstance(record, dict) and isinstance(record.get('directory'), str):
            names.add(record['directory'])
    return names


def partial_converter_targets(lane_folder, now=None):
    now = time.time() if now is None else now
    partial = []
    for converter_folder in lane_converter_folders(lane_folder):
        indexed = indexed_content_folder_names(converter_folder)
        for content_folder in sorted(converter_folder.iterdir()):
            if content_folder.is_dir() and SHA256_PATTERN.fullmatch(content_folder.name) and content_folder.name not in indexed:
                partial.append(PartialConverterTarget(converter_folder.relative_to(lane_folder).as_posix(), content_folder.name,
                                                      int(now - content_folder.stat().st_mtime)))
    return partial


def remove_partial_converter_targets(lane_folder, partial):
    for target in partial:
        shutil.rmtree(require_lane_write_outside_real_lane_stores(lane_folder / target.converter_folder_name / target.content_folder_name))
