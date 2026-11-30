from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS_ROOT))

from native_assets_lib.gltf import json_bytes
from native_store.catalog_writer import (KNOWN_CATALOG_SLICES, STORE_CATALOG_NAME, decode_store_catalog, empty_store_catalog,
                                         merge_catalog_slice_records)
from native_store.catalog_index_keys import require_npc_profiles_join_models_of_their_mesh
from native_store.merge_lane_store import (SCRIPT_CHECKOUT_ROOT, lane_records_by_slice, read_required_catalog_bytes,
                                           require_integration_checkout, require_main_checkout, require_main_checkout_store_target,
                                           require_version_two_lane_archives, verified_lane_store_file_sources)
from native_store.pinned_store_verification import PINNED_STORE_VERIFICATION_WORKER_COUNT, verify_pinned_store_files
from native_store.retired_records import RetiredRecordsError, validated_retired_records
from native_store.store_file_copy import checked_store_file_destinations, copy_store_files
from native_store.store_paths import refuse_reparse_points
from native_store.tile_manifest_collision_pin import require_tile_manifests_pin_collision
from native_store.unit_ledger import run_at_below_normal_priority
from native_store.verified_file_writes import sha256_hex

RESTORE_SERVED_STORE_DESCRIPTION = ('Rebuild the served public/l2 of the main checkout from one verified lane store after its catalog was lost: '
                                    'every pin of the lane catalog is verified, each pinned file is linked or copied into public/l2, and '
                                    'catalog.json, rebuilt from the lane records, is written last. Refused while public/l2 holds a catalog. '
                                    '--plan reports without writing.')


class RestoreServedStoreRefusedError(ValueError):
    pass


def served_catalog_bytes(records_by_slice):
    catalog = empty_store_catalog()
    for slice_name in KNOWN_CATALOG_SLICES:
        records = records_by_slice.get(slice_name, [])
        if records:
            catalog = merge_catalog_slice_records(catalog, slice_name, records, len(records))
    return json_bytes(catalog)


def restore_served_store(lane_store_root, target_root, plan_only):
    lane_root, target = refuse_reparse_points(lane_store_root), refuse_reparse_points(target_root)
    if (target / STORE_CATALOG_NAME).exists():
        raise RestoreServedStoreRefusedError(f'the served store still has a catalog; restore runs only on a store that lost it: {target / STORE_CATALOG_NAME}')
    lane_catalog = decode_store_catalog(read_required_catalog_bytes(lane_root, 'lane store'))
    try:
        retired = validated_retired_records('lane catalog', lane_catalog)
    except RetiredRecordsError as error:
        raise RestoreServedStoreRefusedError(str(error)) from error
    records_by_slice = lane_records_by_slice(lane_catalog, bool(retired))
    verified_store_file_by_key = verify_pinned_store_files(lane_root, records_by_slice, PINNED_STORE_VERIFICATION_WORKER_COUNT)
    require_tile_manifests_pin_collision(lane_root, records_by_slice)
    require_npc_profiles_join_models_of_their_mesh(lane_root, records_by_slice, lane_root)
    require_version_two_lane_archives(lane_root, verified_store_file_by_key)
    store_file_sources = verified_lane_store_file_sources(lane_root, verified_store_file_by_key)
    after = served_catalog_bytes(records_by_slice)
    checked = checked_store_file_destinations(target, store_file_sources)
    report = {'planOnly': plan_only, 'laneStore': lane_root.as_posix(), 'catalogSha256': sha256_hex(after),
              'recordsBySlice': {slice_name: len(records) for slice_name, records in records_by_slice.items()},
              'pinnedFiles': len(store_file_sources), 'filesToRestore': len(checked.missing_sources),
              'filesAlreadyInPlace': len(checked.identity_by_key), 'retiredRecordsLeftOut': len(retired)}
    if not plan_only:
        report['filesWritten'] = copy_store_files(target, store_file_sources, None, after)['filesWritten']
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description=RESTORE_SERVED_STORE_DESCRIPTION)
    parser.add_argument('--lane-store', required=True)
    parser.add_argument('--target', required=True)
    parser.add_argument('--plan', action='store_true')
    arguments = parser.parse_args(argv)
    try:
        run_at_below_normal_priority()
        require_integration_checkout(SCRIPT_CHECKOUT_ROOT)
        main_checkout = require_main_checkout(Path.cwd())
        target = require_main_checkout_store_target(main_checkout, arguments.target)
        report = restore_served_store(arguments.lane_store, target, arguments.plan)
    except (ValueError, OSError) as error:
        print(f'Served store restore refused: {error}', file=sys.stderr)
        return 1
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(main())
