from __future__ import annotations

from functools import cache
import json
import os
from pathlib import Path
import re
import stat
import sys
from types import MappingProxyType

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
LANE_OWNERSHIP_PATH = REPOSITORY_ROOT / '.planning' / 'lanes.json'
REAL_LANE_STORES_FOLDER = REPOSITORY_ROOT / 'artifacts' / 'lane-store'
PIPELINE_TEST_RUN_ENVIRONMENT_VARIABLE = 'L2_PIPELINE_TEST_RUN'
UNITTEST_RUNNER_MAIN_MODULE_NAME = 'unittest.__main__'
REPOSITORY_TESTS_FOLDER = REPOSITORY_ROOT / 'tests'
TEST_MODULE_FILE_NAME_PREFIX = 'test_'
RESERVED_DEVICE_NAME_PATTERN = re.compile(r'(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?', re.IGNORECASE)
UNSAFE_NAME_CHARACTER_PATTERN = re.compile(r'[:*?<>"|\x00-\x1f]')
STEP_NAME_PATTERN = re.compile(r'^[a-z][a-z0-9-]{0,63}$')
SHA256_PATTERN = re.compile(r'^[a-f0-9]{64}$')
REPARSE_POINT_ATTRIBUTE = 0x400
EXTENDED_LENGTH_PATH_PREFIX = '\\\\?\\'
EXTENDED_LENGTH_UNC_PATH_PREFIX = '\\\\?\\UNC\\'
UNC_PATH_PREFIX = '\\\\'


class StorePathError(ValueError):
    pass


class ConverterOutputRefusedError(StorePathError):
    pass


class RealLaneStoreWriteRefusedError(ConverterOutputRefusedError):
    pass


def is_repository_test_module_file(module_file):
    path = Path(os.path.abspath(module_file))
    return path.is_relative_to(REPOSITORY_TESTS_FOLDER) or (path.is_relative_to(REPOSITORY_ROOT) and path.name.startswith(TEST_MODULE_FILE_NAME_PREFIX))


def is_test_runner_main_module():
    main_module = sys.modules.get('__main__')
    main_specification = getattr(main_module, '__spec__', None)
    if main_specification is not None and main_specification.name == UNITTEST_RUNNER_MAIN_MODULE_NAME:
        return True
    main_file = getattr(main_module, '__file__', None)
    return isinstance(main_file, str) and is_repository_test_module_file(main_file)


def is_pipeline_test_run():
    return os.environ.get(PIPELINE_TEST_RUN_ENVIRONMENT_VARIABLE) == '1' or is_test_runner_main_module()


def require_lane_write_outside_real_lane_stores(path):
    if is_pipeline_test_run() and Path(os.path.realpath(path)).is_relative_to(Path(os.path.realpath(REAL_LANE_STORES_FOLDER))):
        raise RealLaneStoreWriteRefusedError(f'a pipeline test run may not write the real lane stores {REAL_LANE_STORES_FOLDER}; '
                                             f'use a scratch copy: {path}')
    return path


def is_portable_name_part(part):
    return (bool(part) and part not in ('.', '..') and not UNSAFE_NAME_CHARACTER_PATTERN.search(part)
            and not part.endswith(('.', ' ')) and not RESERVED_DEVICE_NAME_PATTERN.fullmatch(part))


def require_portable_relative_path(value):
    if not (isinstance(value, str) and value and '\\' not in value
            and all(is_portable_name_part(part) for part in value.split('/'))):
        raise StorePathError(f'Unsafe relative path: {value}')
    return value


def is_reparse_entry(entry):
    information = entry.lstat()
    return stat.S_ISLNK(information.st_mode) or bool(getattr(information, 'st_file_attributes', 0) & REPARSE_POINT_ATTRIBUTE)


def resolved_without_added_extended_length_prefix(path):
    resolved = str(path.resolve())
    if str(path).startswith(EXTENDED_LENGTH_PATH_PREFIX):
        return Path(resolved)
    if resolved.startswith(EXTENDED_LENGTH_UNC_PATH_PREFIX):
        return Path(UNC_PATH_PREFIX + resolved[len(EXTENDED_LENGTH_UNC_PATH_PREFIX):])
    if resolved.startswith(EXTENDED_LENGTH_PATH_PREFIX):
        return Path(resolved[len(EXTENDED_LENGTH_PATH_PREFIX):])
    return Path(resolved)


def refuse_reparse_points(path):
    path = Path(path).absolute()
    for entry in (path, *path.parents):
        if os.path.lexists(entry) and is_reparse_entry(entry):
            raise StorePathError(f'Symlink/junction/reparse boundary refused: {entry}')
    return resolved_without_added_extended_length_prefix(path)


def confined_child_path(root, relative):
    root = refuse_reparse_points(root)
    path = refuse_reparse_points(root / require_portable_relative_path(relative))
    if not (path.is_relative_to(root) and path != root):
        raise StorePathError(f'Path escapes its root: {relative}')
    return path


@cache
def read_integration_branch_prefixes():
    ownership = json.loads(LANE_OWNERSHIP_PATH.read_text(encoding='utf-8'))
    prefixes = ownership.get('rules', {}).get('integrationBranchPrefixes') if isinstance(ownership, dict) else None
    if not (isinstance(prefixes, list) and prefixes and all(isinstance(prefix, str) and prefix and '/' not in prefix for prefix in prefixes)):
        raise StorePathError(f'lane ownership rules name no integrationBranchPrefixes: {LANE_OWNERSHIP_PATH}')
    return frozenset(prefixes)


@cache
def read_lane_parts_by_name():
    ownership = json.loads(LANE_OWNERSHIP_PATH.read_text(encoding='utf-8'))
    lanes = ownership.get('lanes') if isinstance(ownership, dict) else None
    if not isinstance(lanes, dict) or not lanes:
        raise StorePathError(f'lane ownership has no lanes: {LANE_OWNERSHIP_PATH}')
    parts_by_lane_name = {}
    for lane_name, lane in lanes.items():
        parts = lane.get('parts') if isinstance(lane, dict) else None
        if not isinstance(parts, list) or not all(isinstance(part, str) and part for part in parts):
            raise StorePathError(f'lane {lane_name} has no part list in {LANE_OWNERSHIP_PATH}')
        parts_by_lane_name[lane_name] = tuple(parts)
    return MappingProxyType(parts_by_lane_name)


def require_known_lane_name(lane_name):
    lane_names = sorted(read_lane_parts_by_name())
    if lane_name not in lane_names:
        raise StorePathError(f'unknown lane {lane_name}; lanes: {", ".join(lane_names)}')
    return lane_name


def require_converter_output(project_root, output):
    if output is None or output == '':
        raise ConverterOutputRefusedError(f'converter output is empty: {output!r}')
    try:
        candidate = refuse_reparse_points(Path(output).absolute())
    except StorePathError as error:
        raise ConverterOutputRefusedError(str(error)) from error
    artifacts = refuse_reparse_points(Path(project_root) / 'artifacts')
    if not (candidate.is_relative_to(artifacts) and candidate != artifacts):
        raise ConverterOutputRefusedError(f'converter output must be a dedicated folder under {artifacts}: {candidate}')
    shared_store = Path(os.path.realpath(Path(project_root) / 'public' / 'l2'))
    if candidate.is_relative_to(shared_store):
        raise ConverterOutputRefusedError(f'converter output resolves into the shared native store {shared_store}: {candidate}')
    return candidate


def lane_folder(project_root, lane_name):
    return Path(project_root) / 'artifacts' / 'lane-store' / require_known_lane_name(lane_name)


def lane_store_root(project_root, lane_name):
    return require_converter_output(project_root, lane_folder(project_root, lane_name) / 'l2')


def lane_work_root(project_root, lane_name):
    return require_converter_output(project_root, lane_folder(project_root, lane_name) / 'work')


def lane_gap_rows_folder(project_root, lane_name):
    return require_converter_output(project_root, lane_folder(project_root, lane_name) / 'gap-rows')


def lane_gap_rows_path(project_root, lane_name, step):
    if not (isinstance(step, str) and STEP_NAME_PATTERN.fullmatch(step)):
        raise StorePathError(f'step name must match {STEP_NAME_PATTERN.pattern}: {step!r}')
    return lane_gap_rows_folder(project_root, lane_name) / f'{step}.json'


def lane_load_check_path(project_root, lane_name, catalog_sha256):
    if not (isinstance(catalog_sha256, str) and SHA256_PATTERN.fullmatch(catalog_sha256)):
        raise StorePathError(f'catalog SHA-256 must be 64 lowercase hex characters: {catalog_sha256!r}')
    return require_converter_output(project_root, lane_folder(project_root, lane_name) / 'load-checks') / f'{catalog_sha256}.json'
