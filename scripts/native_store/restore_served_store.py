from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS_ROOT))

from native_assets_lib.gltf import json_bytes
from native_store.catalog_index_keys import require_npc_profiles_join_models_of_their_mesh
from native_store.catalog_writer import STORE_CATALOG_NAME, empty_store_catalog
from native_store.interprocess_lock import is_lane_store_root
from native_store.merge_lane_store import (SCRIPT_CHECKOUT_ROOT, LaneStoreMergeRefusedError, lane_record_changes, read_required_catalog_bytes,
                                           require_integration_checkout, require_main_checkout, require_main_checkout_store_target,
                                           require_current_version_lane_archives, verified_lane_store_file_sources)
from native_store.pinned_store_verification import PINNED_STORE_VERIFICATION_WORKER_COUNT, verify_pinned_store_files
from native_store.retired_records import UNION_TARGET_LANE_NAME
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


def require_integration_lane_store(lane_root):
    if not (is_lane_store_root(lane_root) and lane_root.parent.name == UNION_TARGET_LANE_NAME):
        raise RestoreServedStoreRefusedError(f'the served store restores only from the {UNION_TARGET_LANE_NAME} lane store '
                                             f'<project>/artifacts/lane-store/{UNION_TARGET_LANE_NAME}/l2: {lane_root}')


def restored_records_and_catalog(lane_root):
    lane_catalog_bytes = read_required_catalog_bytes(lane_root, 'integration lane store')
    try:
        restored = lane_record_changes(lane_catalog_bytes, json_bytes(empty_store_catalog()))
    except LaneStoreMergeRefusedError as error:
        raise RestoreServedStoreRefusedError(f'the integration lane catalog cannot be restored: {error}') from error
    return restored.written_records_by_slice, restored.catalog_bytes, sum(restored.already_retired_record_counts.values())


def rebuild_served_store_from_lane(lane_store_root, target_root, plan_only):
    lane_root, target = refuse_reparse_points(lane_store_root), refuse_reparse_points(target_root)
    require_integration_lane_store(lane_root)
    if (target / STORE_CATALOG_NAME).exists():
        raise RestoreServedStoreRefusedError(f'the served store still has a catalog; restore runs only on a store that lost it: {target / STORE_CATALOG_NAME}')
    records_by_slice, after, retired_record_count = restored_records_and_catalog(lane_root)
    verified_store_file_by_key = verify_pinned_store_files(lane_root, records_by_slice, PINNED_STORE_VERIFICATION_WORKER_COUNT)
    require_tile_manifests_pin_collision(lane_root, records_by_slice)
    require_npc_profiles_join_models_of_their_mesh(lane_root, records_by_slice, lane_root)
    require_current_version_lane_archives(lane_root, verified_store_file_by_key)
    store_file_sources = verified_lane_store_file_sources(lane_root, verified_store_file_by_key)
    checked = checked_store_file_destinations(target, store_file_sources)
    report = {'planOnly': plan_only, 'laneStore': lane_root.as_posix(), 'catalogSha256': sha256_hex(after),
              'recordsBySlice': {slice_name: len(records) for slice_name, records in records_by_slice.items()},
              'pinnedFiles': len(store_file_sources), 'filesToRestore': len(checked.missing_sources),
              'filesAlreadyInPlace': len(checked.identity_by_key), 'retiredRecordsLeftOut': retired_record_count}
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
        report = rebuild_served_store_from_lane(arguments.lane_store, target, arguments.plan)
    except (ValueError, OSError) as error:
        print(f'Served store restore refused: {error}', file=sys.stderr)
        return 1
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(main())
