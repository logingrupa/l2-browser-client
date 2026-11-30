from __future__ import annotations

from native_store.catalog_index_keys import catalog_record_unit
from native_store.catalog_writer import KNOWN_CATALOG_SLICES, validate_catalog_record
from native_store.gap_rows import read_gap_rows
from native_store.lane_catalog_error import LaneCatalogError
from native_store.pinned_store_verification import PINNED_STORE_VERIFICATION_WORKER_COUNT, verify_pinned_store_files
from native_store.retired_records import validated_retired_records
from native_store.store_paths import confined_child_path, lane_store_root, read_lane_parts_by_name, refuse_reparse_points

RETIRING_GAP_ROW_STATUS = 'gap'


def unowned_earlier_records(earlier_catalog, union_catalog):
    unowned = []
    retired_keys = {(record.slice_name, record.record_id) for record in validated_retired_records('union', union_catalog)}
    for slice_name in KNOWN_CATALOG_SLICES:
        union_record_ids = {record['id'] for record in union_catalog.get(slice_name, [])} | {
            record_id for retired_slice_name, record_id in retired_keys if retired_slice_name == slice_name}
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
