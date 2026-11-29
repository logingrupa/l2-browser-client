from __future__ import annotations

import argparse
from collections import Counter
import contextlib
import json
import os
from pathlib import Path
import sys
from typing import NamedTuple

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS_ROOT))

from native_assets_lib.gltf import json_bytes
from native_store.catalog_index_keys import catalog_record_unit, require_npc_profiles_join_models_of_their_mesh
from native_store.catalog_writer import (KNOWN_CATALOG_SLICES, decode_store_catalog, empty_store_catalog, merge_catalog_slice_records,
                                         read_store_catalog, store_file_key, validate_catalog_record, write_store)
from native_store.verified_file_writes import sha256_hex
from native_store.gap_rows import read_gap_rows
from native_store.interprocess_lock import InterprocessLockError, lane_batch_lock
from native_store.lane_coverage_refresh import refresh_lane_coverage
from native_store.merge_lane_store import main_checkout_root
from native_store.pinned_store_verification import PINNED_STORE_VERIFICATION_WORKER_COUNT, verify_pinned_store_files
from native_store.store_file_copy import add_store_file_source, copy_store_files, missing_store_file_sources
from native_store.store_paths import (REPOSITORY_ROOT, confined_child_path, lane_store_root, lane_work_root, read_lane_parts_by_name,
                                      refuse_reparse_points,
                                      require_lane_write_outside_real_lane_stores)
from native_store.tile_manifest_collision_pin import TileCollisionPinError, require_tile_manifests_pin_collision
from native_store.unit_ledger import run_at_below_normal_priority
from native_store.verified_lane_records import (RECORD_CHANGES, catalog_record_digests, read_verified_lane_records, rebase_records_to_verify,
                                                rebased_lane_records, require_lane_records_built_on_the_current_base,
                                                write_verified_lane_records)

LANE_CATALOG_DESCRIPTION = ('Pin a lane store catalog to the SHA-256 of the shared public/l2 catalog it was built on, '
                            'union other lane stores into it, or print the exact restage command with --plan.')
UNION_EXCLUDED_STORE_FILES = ('catalog.json', 'coverage.json')
MERGE_LANE_STORE_SCRIPT = Path(__file__).resolve().parent / 'merge_lane_store.py'
MAIN_CHECKOUT_STORE_TARGET = 'public/l2'
UNION_CATALOG_FIELDS = frozenset({'schemaVersion', 'sourceCatalogSha256', *KNOWN_CATALOG_SLICES})
RETIRING_GAP_ROW_STATUS = 'gap'


class LaneCatalogError(ValueError):
    pass


def shared_store_root(project_root):
    return Path(project_root) / 'public' / 'l2'


def read_base_catalog_bytes(project_root):
    base_catalog_path = shared_store_root(project_root) / 'catalog.json'
    if not base_catalog_path.is_file():
        raise LaneCatalogError(f'base catalog is missing: {base_catalog_path}')
    return base_catalog_path.read_bytes()


def records_by_slice(catalog):
    return {slice_name: len(catalog[slice_name]) for slice_name in KNOWN_CATALOG_SLICES if slice_name in catalog}


def union_lane_store_relative_paths(union_store_root):
    if not union_store_root.is_dir():
        return []
    relative_paths = (path.relative_to(union_store_root).as_posix() for path in union_store_root.rglob('*') if path.is_file())
    return sorted(relative for relative in relative_paths if relative not in UNION_EXCLUDED_STORE_FILES)


def require_known_catalog_fields(catalog_label, catalog):
    unknown_fields = sorted(set(catalog) - UNION_CATALOG_FIELDS)
    if unknown_fields:
        raise LaneCatalogError(f'{catalog_label} catalog holds unknown fields {", ".join(unknown_fields)}; preserved')
    for slice_name in KNOWN_CATALOG_SLICES:
        if not isinstance(catalog.get(slice_name, []), list):
            raise LaneCatalogError(f'{catalog_label} catalog {slice_name} is not a list; preserved')


def require_union_lanes_agree(union_lane_name, slice_name, incoming_records, owner_and_record_by_record_key):
    for record in incoming_records:
        record_id = validate_catalog_record(slice_name, record)['id']
        owner_lane_name, owned_record = owner_and_record_by_record_key.setdefault((slice_name, record_id), (union_lane_name, record))
        if owned_record != record:
            raise LaneCatalogError(f'catalog {slice_name} record {record_id} differs between union lanes {owner_lane_name} and '
                                   f'{union_lane_name}; preserved')


def require_lane_tile_manifests_pin_collision(lane_label, store_root, catalog):
    try:
        require_tile_manifests_pin_collision(store_root, catalog)
    except TileCollisionPinError as error:
        raise LaneCatalogError(f'{lane_label} {error}; preserved') from error


class UnionCheck(NamedTuple):
    target_store_root: Path
    earlier_record_by_key: dict
    full_verify: bool
    record_counts_by_change: dict
    union_lane_file_keys: set
    fully_verified_union_lanes: list


def record_change(earlier_record_by_key, slice_name, record):
    earlier_record = earlier_record_by_key.get((slice_name, record.get('id')))
    if earlier_record is None:
        return 'added'
    return 'skipped' if earlier_record == record else 'replaced'


def union_records_to_verify(union_catalog, union_check):
    records_to_verify = {}
    for slice_name in KNOWN_CATALOG_SLICES:
        for record in union_catalog.get(slice_name, []):
            change = record_change(union_check.earlier_record_by_key, slice_name, record)
            union_check.record_counts_by_change[change][slice_name] += 1
            if union_check.full_verify or change != 'skipped':
                records_to_verify.setdefault(slice_name, []).append(record)
    return records_to_verify


def union_lane_file_is_a_source(relative, verified_store_file_by_key, union_check):
    return (union_check.full_verify or store_file_key(relative) in verified_store_file_by_key
            or not os.path.lexists(union_check.target_store_root / relative))


def union_lane_holds_an_unverified_file_the_target_lacks(union_lane_relative_paths, verified_store_file_by_key, union_check):
    return not union_check.full_verify and any(store_file_key(relative) not in verified_store_file_by_key
                                               and not os.path.lexists(union_check.target_store_root / relative)
                                               for relative in union_lane_relative_paths)


def read_union_lane_catalog(project_root, union_lane_name):
    union_store_root = lane_store_root(project_root, union_lane_name)
    union_catalog, union_catalog_bytes = read_store_catalog(union_store_root)
    if union_catalog_bytes is None:
        raise LaneCatalogError(f'union lane {union_lane_name} has no catalog: {union_store_root / "catalog.json"}')
    require_known_catalog_fields(f'union lane {union_lane_name}', union_catalog)
    return union_store_root, union_catalog


def checked_union_lane_catalog(project_root, union_lane_name, base_sha256):
    union_store_root, union_catalog = read_union_lane_catalog(project_root, union_lane_name)
    union_base_sha256 = union_catalog.get('sourceCatalogSha256')
    if union_base_sha256 != base_sha256:
        raise LaneCatalogError(f'union lane {union_lane_name} was built on base catalog sha256 {union_base_sha256}; '
                               f'the current base catalog sha256 is {base_sha256}')
    return union_store_root, union_catalog


def merge_agreeing_union_records(union_lane_name, union_catalog, catalog, owner_and_record_by_record_key):
    for slice_name in KNOWN_CATALOG_SLICES:
        incoming_records = union_catalog.get(slice_name, [])
        if incoming_records:
            require_union_lanes_agree(union_lane_name, slice_name, incoming_records, owner_and_record_by_record_key)
            catalog = merge_catalog_slice_records(catalog, slice_name, incoming_records, len(catalog.get(slice_name, [])) + len(incoming_records))
    return catalog


def merge_union_lane(project_root, union_lane_name, base_sha256, catalog, store_file_sources, owner_and_record_by_record_key, union_check):
    union_store_root, union_catalog = checked_union_lane_catalog(project_root, union_lane_name, base_sha256)
    verified_store_file_by_key = verify_pinned_store_files(union_store_root, union_records_to_verify(union_catalog, union_check),
                                                           PINNED_STORE_VERIFICATION_WORKER_COUNT)
    union_lane_relative_paths = union_lane_store_relative_paths(union_store_root)
    if union_lane_holds_an_unverified_file_the_target_lacks(union_lane_relative_paths, verified_store_file_by_key, union_check):
        verified_store_file_by_key = verify_pinned_store_files(union_store_root, union_catalog, PINNED_STORE_VERIFICATION_WORKER_COUNT)
        union_check.fully_verified_union_lanes.append(union_lane_name)
    require_lane_tile_manifests_pin_collision(f'union lane {union_lane_name}', union_store_root, union_catalog)
    require_npc_profiles_join_models_of_their_mesh(union_store_root, union_catalog, shared_store_root(project_root))
    for relative in union_lane_relative_paths:
        union_check.union_lane_file_keys.add(store_file_key(relative))
        if union_lane_file_is_a_source(relative, verified_store_file_by_key, union_check):
            add_store_file_source(store_file_sources, relative, confined_child_path(union_store_root, relative), verified_store_file_by_key)
    return merge_agreeing_union_records(union_lane_name, union_catalog, catalog, owner_and_record_by_record_key)


def unowned_earlier_records(earlier_catalog, union_catalog):
    unowned = []
    for slice_name in KNOWN_CATALOG_SLICES:
        union_record_ids = {record['id'] for record in union_catalog.get(slice_name, [])}
        for earlier_record in earlier_catalog.get(slice_name, []):
            earlier_record_id = validate_catalog_record(slice_name, earlier_record)['id']
            if earlier_record_id not in union_record_ids:
                unowned.append((slice_name, earlier_record))
    return unowned


def owned_gap_rows_by_unit_key_and_step(project_root, union_lane_names):
    parts_by_lane_name = read_lane_parts_by_name()
    owned_rows_by_unit_key_and_step = {}
    for union_lane_name in union_lane_names:
        for row in read_gap_rows(project_root, union_lane_name):
            if row['part'] in parts_by_lane_name[union_lane_name]:
                owned_rows_by_unit_key_and_step.setdefault((row['key'], row['step']), []).append((union_lane_name, row))
    return owned_rows_by_unit_key_and_step


def owning_step_gap_row(lane_name, slice_name, record_id, owned_rows_by_unit_key_and_step):
    refused_record = f'lane {lane_name} catalog {slice_name} record {record_id} is owned by no union lane'
    unit = catalog_record_unit(slice_name, record_id)
    if unit is None:
        raise LaneCatalogError(f'{refused_record}, and its id maps to no unit key; preserved')
    owning_step_rows = owned_rows_by_unit_key_and_step.get((unit.key, unit.owning_step), [])
    if not owning_step_rows:
        raise LaneCatalogError(f'{refused_record}, and no union lane {unit.owning_step} row records its unit {unit.key}; preserved')
    for owning_lane_name, row in owning_step_rows:
        if row['status'] != RETIRING_GAP_ROW_STATUS:
            raise LaneCatalogError(f'{refused_record}, and union lane {owning_lane_name} records its unit {unit.key} at step '
                                   f'{unit.owning_step} as {row["status"]}; only a {RETIRING_GAP_ROW_STATUS} row of that step retires it; '
                                   'preserved')
    return unit, owning_step_rows[0]


def store_files_pinned_by_record(store_root, slice_name, record):
    return verify_pinned_store_files(store_root, {slice_name: [record]}, PINNED_STORE_VERIFICATION_WORKER_COUNT)


def retired_earlier_records(project_root, lane_name, union_lane_names, earlier_catalog, union_catalog, union_check):
    unowned = unowned_earlier_records(earlier_catalog, union_catalog)
    if not unowned:
        return []
    owned_rows_by_unit_key_and_step = owned_gap_rows_by_unit_key_and_step(project_root, union_lane_names)
    store_root = lane_store_root(project_root, lane_name)
    retired = []
    for slice_name, record in unowned:
        unit, (owning_lane_name, row) = owning_step_gap_row(lane_name, slice_name, record['id'], owned_rows_by_unit_key_and_step)
        pinned_store_file_by_key = store_files_pinned_by_record(store_root, slice_name, record)
        removed_store_files = sorted(store_file.relative for key, store_file in pinned_store_file_by_key.items()
                                     if key not in union_check.union_lane_file_keys)
        if removed_store_files and not union_check.full_verify:
            raise LaneCatalogError(f'lane {lane_name} catalog {slice_name} record {record["id"]} retires store files {", ".join(removed_store_files)}; '
                                   'a retirement that removes store files runs only under --full-verify, which proves every remaining '
                                   'record holds its pinned files; preserved')
        retired.append({'slice': slice_name, 'id': record['id'], 'unitKey': unit.key, 'lane': owning_lane_name, 'step': row['step'],
                        'status': row['status'], 'reason': row['reason'], 'removedStoreFiles': removed_store_files})
    return retired


def remove_retired_store_files(store_root, retired_records):
    root = refuse_reparse_points(store_root)
    for relative in sorted({relative for retired_record in retired_records for relative in retired_record['removedStoreFiles']}):
        store_file = confined_child_path(root, relative)
        store_file.unlink()
        folder = store_file.parent
        while folder != root and not any(folder.iterdir()):
            folder.rmdir()
            folder = folder.parent


def new_union_check(project_root, lane_name, earlier_catalog, full_verify):
    require_known_catalog_fields(f'lane {lane_name}', earlier_catalog)
    earlier_record_by_key = {(slice_name, record.get('id')): record for slice_name in KNOWN_CATALOG_SLICES
                             for record in earlier_catalog.get(slice_name, []) if isinstance(record, dict)}
    return UnionCheck(lane_store_root(project_root, lane_name), earlier_record_by_key, full_verify,
                      {change: Counter() for change in RECORD_CHANGES}, set(), [])


def union_record_counts(union_check):
    return {change + 'RecordsBySlice': dict(sorted(counts.items())) for change, counts in union_check.record_counts_by_change.items()}


def union_catalog_of_lanes(project_root, lane_name, union_lane_names, base_sha256, earlier_catalog, store_file_sources, full_verify):
    union_check = new_union_check(project_root, lane_name, earlier_catalog, full_verify)
    union_catalog = empty_store_catalog()
    owner_and_record_by_record_key = {}
    for union_lane_name in union_lane_names:
        union_catalog = merge_union_lane(project_root, union_lane_name, base_sha256, union_catalog, store_file_sources,
                                         owner_and_record_by_record_key, union_check)
    retired_records = retired_earlier_records(project_root, lane_name, union_lane_names, earlier_catalog, union_catalog, union_check)
    return union_catalog, {'retiredRecords': retired_records, 'fullVerify': full_verify,
                           'fullyVerifiedUnionLanes': union_check.fully_verified_union_lanes, **union_record_counts(union_check)}


def union_record_changes(project_root, lane_name, union_lane_names, lanes_rebased_first):
    union_lane_names = list(union_lane_names)
    require_distinct_union_lanes(lane_name, union_lane_names)
    base_sha256 = sha256_hex(read_base_catalog_bytes(project_root))
    earlier_catalog, _ = read_store_catalog(lane_store_root(project_root, lane_name))
    union_check = new_union_check(project_root, lane_name, earlier_catalog, False)
    union_catalog = empty_store_catalog()
    owner_and_record_by_record_key, lanes_the_rebase_repins = {}, []
    for union_lane_name in union_lane_names:
        if union_lane_name in lanes_rebased_first:
            _, union_lane_catalog = read_union_lane_catalog(project_root, union_lane_name)
            if union_lane_catalog.get('sourceCatalogSha256') != base_sha256:
                lanes_the_rebase_repins.append(union_lane_name)
        else:
            _, union_lane_catalog = checked_union_lane_catalog(project_root, union_lane_name, base_sha256)
        union_records_to_verify(union_lane_catalog, union_check)
        union_catalog = merge_agreeing_union_records(union_lane_name, union_lane_catalog, union_catalog, owner_and_record_by_record_key)
    return {**union_record_counts(union_check), 'unownedEarlierRecords': len(unowned_earlier_records(earlier_catalog, union_catalog)),
            'unionLanesTheRebaseRepins': lanes_the_rebase_repins}


def rebase_record_changes(project_root, lane_name, catalog, base_catalog_bytes, full_verify):
    verified_record_by_key = read_verified_lane_records(project_root, lane_name)
    require_lane_records_built_on_the_current_base(lane_name, catalog, verified_record_by_key,
                                                   catalog_record_digests(decode_store_catalog(base_catalog_bytes)),
                                                   catalog.get('sourceCatalogSha256') == sha256_hex(base_catalog_bytes))
    return rebase_records_to_verify(catalog, verified_record_by_key, full_verify)


def require_distinct_union_lanes(lane_name, union_lane_names):
    if lane_name in union_lane_names:
        raise LaneCatalogError(f'target lane {lane_name} cannot also be a union lane')
    for union_lane_name in union_lane_names:
        if union_lane_names.count(union_lane_name) > 1:
            raise LaneCatalogError(f'union lane {union_lane_name} is listed twice')


def restage_command(project_root, lane_name, base_sha256):
    main_checkout, merge_script, lane_store = (main_checkout_root(project_root).as_posix(), MERGE_LANE_STORE_SCRIPT.as_posix(),
                                               lane_store_root(project_root, lane_name).as_posix())
    if any(character.isspace() for path in (main_checkout, merge_script, lane_store) for character in path):
        raise LaneCatalogError(f'a restage command path holds whitespace and would not run unquoted: {main_checkout}, {merge_script}, {lane_store}')
    return (f'cd {main_checkout} && python -B {merge_script} --lane-store {lane_store} --target {MAIN_CHECKOUT_STORE_TARGET} '
            f'--expected-base-catalog-sha256 {base_sha256}')


def write_lane_catalog(project_root, lane_name, union_lane_names=(), plan_only=False, full_verify=False):
    union_lane_names = list(union_lane_names)
    require_distinct_union_lanes(lane_name, union_lane_names)
    with contextlib.ExitStack() as held_lane_locks:
        if union_lane_names and not plan_only:
            for locked_lane_name in (lane_name, *union_lane_names):
                held_lane_locks.enter_context(lane_batch_lock(lane_work_root(project_root, locked_lane_name)))
        return write_checked_lane_catalog(project_root, lane_name, union_lane_names, plan_only, full_verify)


def write_checked_lane_catalog(project_root, lane_name, union_lane_names, plan_only, full_verify):
    store_root = lane_store_root(project_root, lane_name)
    if not plan_only:
        require_lane_write_outside_real_lane_stores(store_root)
    base_catalog_bytes = read_base_catalog_bytes(project_root)
    base_sha256 = sha256_hex(base_catalog_bytes)
    catalog, before = read_store_catalog(store_root)
    if plan_only and before is None:
        raise LaneCatalogError(f'lane {lane_name} has no catalog: {store_root / "catalog.json"}')
    store_file_sources = {}
    base_digest_by_key = catalog_record_digests(decode_store_catalog(base_catalog_bytes))
    if union_lane_names:
        catalog, change_report = union_catalog_of_lanes(project_root, lane_name, union_lane_names, base_sha256, catalog, store_file_sources,
                                                        full_verify)
    else:
        records_to_verify, change_report = rebase_record_changes(project_root, lane_name, catalog, base_catalog_bytes, full_verify)
        verify_pinned_store_files(store_root, records_to_verify, PINNED_STORE_VERIFICATION_WORKER_COUNT)
        require_lane_tile_manifests_pin_collision(f'lane {lane_name}', store_root, catalog)
        require_npc_profiles_join_models_of_their_mesh(store_root, catalog, shared_store_root(project_root))
    catalog['sourceCatalogSha256'] = base_sha256
    after = json_bytes(catalog)
    summary = {'lane': lane_name, 'laneStoreRoot': store_root.as_posix(), 'catalogSha256': sha256_hex(after),
               'sourceCatalogSha256': base_sha256, 'recordsBySlice': records_by_slice(catalog), **change_report}
    if plan_only:
        if missing_store_file_sources(store_root, store_file_sources) or after != before:
            raise LaneCatalogError(f'lane {lane_name} is not written yet; run write_lane_catalog.py without --plan first')
        return {**summary, 'filesWritten': 0,
                'restageCommand': restage_command(project_root, lane_name, base_sha256)}
    if union_lane_names:
        files_written = copy_store_files(store_root, store_file_sources, before, after)['filesWritten']
        remove_retired_store_files(store_root, change_report['retiredRecords'])
    else:
        files_written = write_store(store_root, {}, before, after)['filesWritten']
    write_verified_lane_records(project_root, lane_name, rebased_lane_records(catalog, base_digest_by_key))
    refresh_lane_coverage(project_root, lane_name)
    return {**summary, 'filesWritten': files_written}


def main(argv=None):
    lane_names = sorted(read_lane_parts_by_name())
    parser = argparse.ArgumentParser(description=LANE_CATALOG_DESCRIPTION)
    parser.add_argument('--lane', required=True, choices=lane_names)
    parser.add_argument('--union', action='append', default=[], choices=lane_names)
    parser.add_argument('--plan', action='store_true')
    parser.add_argument('--full-verify', action='store_true')
    arguments = parser.parse_args(argv)
    try:
        run_at_below_normal_priority()
        summary = write_lane_catalog(REPOSITORY_ROOT, arguments.lane, arguments.union, plan_only=arguments.plan,
                                     full_verify=arguments.full_verify)
    except (ValueError, OSError, InterprocessLockError) as error:
        print(str(error), file=sys.stderr)
        return 1
    print(summary['restageCommand'] if arguments.plan else json.dumps(summary, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(main())
