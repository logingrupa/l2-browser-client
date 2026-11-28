from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys
from typing import NamedTuple

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS_ROOT))

from native_store.converter_scratch_removal import content_folder_named_by_index_record
from native_store.interprocess_lock import LaneInUseError, lane_batch_lock
from native_store.lane_sharing_candidates import CONVERTER_INDEX_FOLDER_NAME
from native_store.store_paths import (REPOSITORY_ROOT, SHA256_PATTERN, confined_child_path, lane_work_root,
                                      require_lane_write_outside_real_lane_stores)

DROP_CONVERTER_CACHE_ENTRY_DESCRIPTION = ('Drop one converter cache index entry of a lane work folder by its index key, so the next '
                                          'conversion of that request converts again. The content folder it named is left in place.')
INDEX_RECORD_SUFFIX = '.json'


class ConverterCacheEntryDropError(ValueError):
    pass


class DroppedConverterCacheEntry(NamedTuple):
    index_record_path: Path
    content_folder: Path
    index_keys_still_naming_content_folder: list


def converter_cache_index_record_path(converter_folder, index_key):
    if not (isinstance(index_key, str) and SHA256_PATTERN.fullmatch(index_key)):
        raise ConverterCacheEntryDropError(f'converter cache index key must be 64 lowercase hex characters: {index_key!r}')
    return confined_child_path(converter_folder, f'{CONVERTER_INDEX_FOLDER_NAME}/{index_key}{INDEX_RECORD_SUFFIX}')


def index_keys_naming_content_folder(converter_folder, content_folder_name):
    index_folder = converter_folder / CONVERTER_INDEX_FOLDER_NAME
    return sorted(index_record_path.name.removesuffix(INDEX_RECORD_SUFFIX) for index_record_path in index_folder.iterdir()
                  if content_folder_named_by_index_record(index_record_path) == content_folder_name)


def drop_converter_cache_entry(project_root, lane_name, converter_folder_name, index_key):
    converter_folder = confined_child_path(lane_work_root(project_root, lane_name), converter_folder_name)
    index_record_path = require_lane_write_outside_real_lane_stores(converter_cache_index_record_path(converter_folder, index_key))
    if not index_record_path.is_file():
        raise ConverterCacheEntryDropError(f'converter cache has no index entry {index_key}: {index_record_path}')
    content_folder_name = content_folder_named_by_index_record(index_record_path)
    if content_folder_name is None:
        raise ConverterCacheEntryDropError(f'converter cache index entry names no content folder: {index_record_path}')
    index_record_path.unlink()
    return DroppedConverterCacheEntry(index_record_path, converter_folder / content_folder_name,
                                      index_keys_naming_content_folder(converter_folder, content_folder_name))


def dropped_entry_report(dropped):
    return {'droppedIndexRecord': dropped.index_record_path.as_posix(), 'contentFolder': dropped.content_folder.as_posix(),
            'contentFolderExists': dropped.content_folder.is_dir(),
            'indexKeysStillNamingContentFolder': dropped.index_keys_still_naming_content_folder}


def main(argv=None):
    parser = argparse.ArgumentParser(description=DROP_CONVERTER_CACHE_ENTRY_DESCRIPTION)
    parser.add_argument('--lane', required=True)
    parser.add_argument('--converter-folder', required=True, help='converter folder relative to the lane work folder, for example static-mesh-converter')
    parser.add_argument('--index-key', required=True, help='the 64-character index key, the index record file name without .json')
    arguments = parser.parse_args(argv)
    try:
        with lane_batch_lock(lane_work_root(REPOSITORY_ROOT, arguments.lane)):
            dropped = drop_converter_cache_entry(REPOSITORY_ROOT, arguments.lane, arguments.converter_folder, arguments.index_key)
    except (OSError, ValueError, LaneInUseError) as error:
        print(f'Converter cache entry drop failed: {error}', file=sys.stderr)
        return 1
    print(json.dumps(dropped_entry_report(dropped), indent=1))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
