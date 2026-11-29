from __future__ import annotations

import argparse
import copy
import json
import os
from pathlib import Path
import subprocess
import sys
from typing import NamedTuple
import zipfile

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS_ROOT))

from native_assets import verify_archive
from native_assets_lib.asset_manifest import require_supported_asset_manifest
from native_assets_lib.gltf import json_bytes
from native_store.catalog_index_keys import require_npc_profiles_join_models_of_their_mesh
from native_store.catalog_writer import (KNOWN_CATALOG_SLICES, decode_store_catalog, merge_catalog_slice_records,
                                         read_current_catalog_bytes, validate_catalog_record)
from native_store.verified_file_writes import sha256_hex
from native_store.retired_records import (RETIRED_RECORDS_FIELD, RetiredRecordsError, catalog_without_retired_records,
                                          require_retired_records_are_not_catalog_records, validated_retired_records)
from native_store.pinned_store_verification import PINNED_STORE_VERIFICATION_WORKER_COUNT, verify_pinned_store_files
from native_store.store_file_copy import add_store_file_source, copy_store_files, missing_store_file_sources
from native_store.store_paths import SHA256_PATTERN, confined_child_path, read_integration_branch_prefixes, refuse_reparse_points
from native_store.tile_manifest_collision_pin import require_tile_manifests_pin_collision
from native_store.unit_ledger import run_at_below_normal_priority

LANE_STORE_MERGE_DESCRIPTION = ('Merge one verified lane store into the main checkout public/l2 store: every check runs before the first '
                                'write and catalog.json is written last. Run only by the integration thread in the main checkout.')
LANE_CATALOG_TOP_LEVEL_FIELDS = ('schemaVersion', 'sourceCatalogSha256', RETIRED_RECORDS_FIELD)
LANE_ARCHIVE_SUFFIX = '.l2asset'
LANE_ARCHIVE_SCHEMA_VERSION = 2
ASSET_MANIFEST_NAME = 'asset.json'
MAIN_CHECKOUT_STORE_PARTS = ('public', 'l2')
MAIN_CHECKOUT_ONLY_MESSAGE = 'merge_lane_store runs only in the main checkout (integration thread); this is a linked worktree'
SCRIPT_CHECKOUT_ROOT = SCRIPTS_ROOT.parent


class LaneStoreMergeRefusedError(ValueError):
    pass


class GitCheckoutPaths(NamedTuple):
    git_directory: Path
    common_directory: Path
    top_level: Path


def read_git_checkout_paths(directory):
    completed = subprocess.run(['git', 'rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir', '--show-toplevel'],
                               cwd=directory, capture_output=True, text=True, check=False)
    lines = completed.stdout.splitlines()
    if completed.returncode != 0 or len(lines) != 3:
        raise LaneStoreMergeRefusedError(f'not a git checkout: {directory}')
    return GitCheckoutPaths(*(Path(os.path.realpath(line)) for line in lines))


def main_checkout_root(directory):
    return read_git_checkout_paths(directory).common_directory.parent


def checkout_branch(checkout_root):
    completed = subprocess.run(['git', 'branch', '--show-current'], cwd=checkout_root, capture_output=True, text=True, check=False)
    if completed.returncode != 0:
        raise LaneStoreMergeRefusedError(f'not a git checkout: {checkout_root}')
    return completed.stdout.strip()


def require_integration_checkout(directory):
    checkout_paths = read_git_checkout_paths(directory)
    if checkout_paths.git_directory == checkout_paths.common_directory:
        return checkout_paths.top_level
    branch = checkout_branch(checkout_paths.top_level)
    branch_prefix, separator, _ = branch.partition('/')
    if separator and branch_prefix in read_integration_branch_prefixes():
        return checkout_paths.top_level
    allowed_prefixes = ', '.join(f'{prefix}/' for prefix in sorted(read_integration_branch_prefixes()))
    raise LaneStoreMergeRefusedError(f'only the main checkout or an integration branch ({allowed_prefixes}) writes the served public/l2; '
                                     f'{checkout_paths.top_level} is on {branch or "a detached head"}')


def require_main_checkout(current_directory):
    checkout_paths = read_git_checkout_paths(current_directory)
    if checkout_paths.git_directory != checkout_paths.common_directory:
        raise LaneStoreMergeRefusedError(MAIN_CHECKOUT_ONLY_MESSAGE)
    if checkout_paths.top_level != Path(os.path.realpath(current_directory)):
        raise LaneStoreMergeRefusedError(f'run merge_lane_store from the main checkout root {checkout_paths.top_level}, not {current_directory}')
    return checkout_paths.top_level


def require_main_checkout_store_target(main_checkout, target):
    expected_target = Path(os.path.realpath(main_checkout.joinpath(*MAIN_CHECKOUT_STORE_PARTS)))
    if Path(os.path.realpath(target)) != expected_target:
        raise LaneStoreMergeRefusedError(f'--target must be {"/".join(MAIN_CHECKOUT_STORE_PARTS)} of the main checkout '
                                         f'({expected_target}): {target}')
    return target


def require_sha256(value, label):
    if not (isinstance(value, str) and SHA256_PATTERN.fullmatch(value)):
        raise LaneStoreMergeRefusedError(f'{label} must be 64 lowercase hex characters: {value!r}')
    return value


def read_required_catalog_bytes(store_root, label):
    payload = read_current_catalog_bytes(store_root)
    if payload is None:
        raise LaneStoreMergeRefusedError(f'{label} has no catalog.json: {store_root}')
    return payload


def require_one_base_catalog(target_catalog_sha256, lane_catalog, expected_base_catalog_sha256):
    if expected_base_catalog_sha256 != target_catalog_sha256:
        raise LaneStoreMergeRefusedError(f'expected base catalog sha256 {expected_base_catalog_sha256} differs from the target catalog '
                                         f'sha256 {target_catalog_sha256}; the lane was built on another base or was already merged')
    lane_base_sha256 = lane_catalog.get('sourceCatalogSha256')
    if lane_base_sha256 != target_catalog_sha256:
        raise LaneStoreMergeRefusedError(f'lane catalog sourceCatalogSha256 {lane_base_sha256} differs from the target catalog '
                                         f'sha256 {target_catalog_sha256}')


def lane_records_by_slice(lane_catalog, lane_retires_records=False):
    unknown_fields = sorted(set(lane_catalog) - set(KNOWN_CATALOG_SLICES) - set(LANE_CATALOG_TOP_LEVEL_FIELDS))
    if unknown_fields:
        raise LaneStoreMergeRefusedError(f'lane catalog holds fields the merge does not know: {", ".join(unknown_fields)}')
    records_by_slice = {}
    for slice_name in KNOWN_CATALOG_SLICES:
        records = lane_catalog.get(slice_name, [])
        if not isinstance(records, list):
            raise LaneStoreMergeRefusedError(f'lane catalog {slice_name} is not a list')
        record_ids = [validate_catalog_record(slice_name, record)['id'] for record in records]
        if len(set(record_ids)) != len(record_ids):
            raise LaneStoreMergeRefusedError(f'lane catalog {slice_name} lists one record id twice')
        if records:
            records_by_slice[slice_name] = records
    if not records_by_slice and not lane_retires_records:
        raise LaneStoreMergeRefusedError('lane catalog has no records to merge')
    return records_by_slice


class LaneRecordMerge(NamedTuple):
    written_records_by_slice: dict
    added_record_counts: dict
    replaced_record_counts: dict
    skipped_record_counts: dict
    retired_record_counts: dict
    already_retired_record_counts: dict
    catalog_bytes: bytes


def target_catalog_with_lane_records(target_catalog, records_by_slice):
    merged = copy.deepcopy(target_catalog)
    written_records_by_slice, added_record_counts, replaced_record_counts, skipped_record_counts = {}, {}, {}, {}
    for slice_name, records in records_by_slice.items():
        target_records = merged.get(slice_name, [])
        position_by_id = {}
        for position, target_record in enumerate(target_records):
            if isinstance(target_record, dict):
                position_by_id.setdefault(target_record.get('id'), position)
        added_records, replaced_records, skipped_count = [], [], 0
        for record in records:
            position = position_by_id.get(record['id'])
            if position is None:
                added_records.append(record)
            elif target_records[position] == record:
                skipped_count += 1
            else:
                target_records[position] = copy.deepcopy(record)
                replaced_records.append(record)
        if added_records:
            merged = merge_catalog_slice_records(merged, slice_name, added_records, len(target_records) + len(added_records))
            added_record_counts[slice_name] = len(added_records)
        if replaced_records:
            replaced_record_counts[slice_name] = len(replaced_records)
        if skipped_count:
            skipped_record_counts[slice_name] = skipped_count
        if added_records or replaced_records:
            written_records_by_slice[slice_name] = [*replaced_records, *added_records]
    return merged, written_records_by_slice, added_record_counts, replaced_record_counts, skipped_record_counts


def require_version_two_lane_archives(lane_store_root, verified_store_file_by_key):
    for relative, verified_sha256 in verified_store_file_by_key.values():
        if not relative.endswith(LANE_ARCHIVE_SUFFIX):
            continue
        archive_path = confined_child_path(lane_store_root, relative)
        if verify_archive(archive_path)['sha256'] != verified_sha256:
            raise LaneStoreMergeRefusedError(f'lane archive changed while it was read: {relative}')
        with zipfile.ZipFile(archive_path) as archive:
            asset_manifest = require_supported_asset_manifest(json.loads(archive.read(ASSET_MANIFEST_NAME)))
        if asset_manifest['schemaVersion'] != LANE_ARCHIVE_SCHEMA_VERSION:
            raise LaneStoreMergeRefusedError(f'lane archive asset.json schemaVersion is {asset_manifest["schemaVersion"]}, '
                                             f'only {LANE_ARCHIVE_SCHEMA_VERSION} merges: {relative}')


def verified_lane_store_file_sources(lane_store_root, verified_store_file_by_key):
    store_file_sources = {}
    for verified_store_file in verified_store_file_by_key.values():
        add_store_file_source(store_file_sources, verified_store_file.relative,
                              confined_child_path(lane_store_root, verified_store_file.relative), verified_store_file_by_key)
    return store_file_sources


def lane_record_changes(lane_catalog_bytes, target_catalog_bytes):
    lane_catalog = decode_store_catalog(lane_catalog_bytes)
    try:
        retired = validated_retired_records('lane catalog', lane_catalog)
        records_by_slice = lane_records_by_slice(lane_catalog, bool(retired))
        require_retired_records_are_not_catalog_records('lane catalog', retired, records_by_slice)
        merged, written_records_by_slice, added_counts, replaced_counts, skipped_counts = target_catalog_with_lane_records(
            decode_store_catalog(target_catalog_bytes), records_by_slice)
        merged, retired_counts, already_retired_counts = catalog_without_retired_records(merged, retired)
    except RetiredRecordsError as error:
        raise LaneStoreMergeRefusedError(str(error)) from error
    catalog_changed = bool(written_records_by_slice or retired_counts)
    return LaneRecordMerge(written_records_by_slice, added_counts, replaced_counts, skipped_counts, retired_counts, already_retired_counts,
                           json_bytes(merged) if catalog_changed else target_catalog_bytes)


def lane_union_catalog(lane_catalog_bytes, target_catalog_bytes, expected_base_catalog_sha256):
    require_one_base_catalog(sha256_hex(target_catalog_bytes), decode_store_catalog(lane_catalog_bytes), expected_base_catalog_sha256)
    return lane_record_changes(lane_catalog_bytes, target_catalog_bytes)


def merge_verified_lane_store(lane_store_root, target_root, expected_base_catalog_sha256):
    require_sha256(expected_base_catalog_sha256, 'expected base catalog sha256')
    lane_root, target = refuse_reparse_points(lane_store_root), refuse_reparse_points(target_root)
    before = read_required_catalog_bytes(target, 'target store')
    lane_record_merge = lane_union_catalog(read_required_catalog_bytes(lane_root, 'lane store'), before, expected_base_catalog_sha256)
    records_by_slice, after = lane_record_merge.written_records_by_slice, lane_record_merge.catalog_bytes
    verified_store_file_by_key = verify_pinned_store_files(lane_root, records_by_slice, PINNED_STORE_VERIFICATION_WORKER_COUNT)
    require_tile_manifests_pin_collision(lane_root, records_by_slice)
    require_npc_profiles_join_models_of_their_mesh(lane_root, records_by_slice, target)
    require_version_two_lane_archives(lane_root, verified_store_file_by_key)
    store_file_sources = verified_lane_store_file_sources(lane_root, verified_store_file_by_key)
    copied_files = sorted(store_file_source.relative for store_file_source in missing_store_file_sources(target, store_file_sources))
    copied_relative_paths = set(copied_files)
    unchanged_files = sorted(store_file_source.relative for store_file_source in store_file_sources.values()
                             if store_file_source.relative not in copied_relative_paths)
    copy_store_files(target, store_file_sources, before, after)
    return {'beforeCatalogSha256': sha256_hex(before), 'afterCatalogSha256': sha256_hex(after), 'copiedFiles': copied_files,
            'unchangedFiles': unchanged_files, 'addedRecordsBySlice': lane_record_merge.added_record_counts,
            'replacedRecordsBySlice': lane_record_merge.replaced_record_counts, 'skippedRecordsBySlice': lane_record_merge.skipped_record_counts,
            'retiredRecordsBySlice': lane_record_merge.retired_record_counts,
            'alreadyRetiredRecordsBySlice': lane_record_merge.already_retired_record_counts}


def merge_lane_store(lane_store_root, target_root, expected_base_catalog_sha256):
    try:
        return merge_verified_lane_store(lane_store_root, target_root, expected_base_catalog_sha256)
    except LaneStoreMergeRefusedError:
        raise
    except ValueError as error:
        raise LaneStoreMergeRefusedError(str(error)) from error


def main(argv=None):
    parser = argparse.ArgumentParser(description=LANE_STORE_MERGE_DESCRIPTION)
    parser.add_argument('--lane-store', required=True)
    parser.add_argument('--target', required=True)
    parser.add_argument('--expected-base-catalog-sha256', required=True)
    arguments = parser.parse_args(argv)
    try:
        run_at_below_normal_priority()
        require_sha256(arguments.expected_base_catalog_sha256, '--expected-base-catalog-sha256')
        require_integration_checkout(SCRIPT_CHECKOUT_ROOT)
        main_checkout = require_main_checkout(Path.cwd())
        target = require_main_checkout_store_target(main_checkout, arguments.target)
        result = merge_lane_store(arguments.lane_store, target, arguments.expected_base_catalog_sha256)
    except (ValueError, OSError) as error:
        print(f'Lane store merge refused: {error}', file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2))
    return 0


if __name__ == '__main__':
    sys.exit(main())
