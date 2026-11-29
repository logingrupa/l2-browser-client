from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS_ROOT))

from native_assets_lib.gltf import json_bytes
from native_store.catalog_writer import KNOWN_CATALOG_SLICES, decode_store_catalog, read_store_catalog, write_store
from native_store.interprocess_lock import InterprocessLockError, lane_batch_lock
from native_store.retired_records import (RETIRED_RECORDS_FIELD, RetiredRecord, RetiredRecordsError, retired_record_entries,
                                          validated_retired_records)
from native_store.store_paths import REPOSITORY_ROOT, lane_store_root, lane_work_root, read_lane_parts_by_name
from native_store.verified_lane_records import catalog_record_digest
from native_store.write_lane_catalog import read_base_catalog_bytes

RETIRE_SERVED_RECORDS_DESCRIPTION = ('Add served public/l2 records to a lane catalog retiredRecords list with the digest they hold now, '
                                     'so the next union and restage remove exactly those records from public/l2. Files stay on disk.')


def record_to_retire_argument(text):
    slice_name, separator, record_id = text.partition(':')
    if slice_name not in KNOWN_CATALOG_SLICES or not separator or not record_id:
        raise argparse.ArgumentTypeError(f'--record must be <slice>:<record id> of a known slice: {text!r}')
    return slice_name, record_id


def served_record_digest(shared_catalog, slice_name, record_id):
    matching = [record for record in shared_catalog.get(slice_name, []) if isinstance(record, dict) and record.get('id') == record_id]
    if len(matching) != 1:
        raise RetiredRecordsError(f'public/l2 {slice_name} holds {len(matching)} records of id {record_id}; only one served record retires')
    return catalog_record_digest(matching[0])


def retire_served_records(project_root, lane_name, records_to_retire):
    store_root = lane_store_root(project_root, lane_name)
    shared_catalog = decode_store_catalog(read_base_catalog_bytes(project_root))
    with lane_batch_lock(lane_work_root(project_root, lane_name)):
        catalog, before = read_store_catalog(store_root)
        if before is None:
            raise RetiredRecordsError(f'lane {lane_name} has no catalog to retire records in: {store_root / "catalog.json"}')
        retired_by_key = {(record.slice_name, record.record_id): record for record in validated_retired_records(f'lane {lane_name}', catalog)}
        added = []
        for slice_name, record_id in records_to_retire:
            if any(record.get('id') == record_id for record in catalog.get(slice_name, [])):
                raise RetiredRecordsError(f'lane {lane_name} holds {slice_name} record {record_id}; a lane retires only records it does not serve')
            retired = RetiredRecord(slice_name, record_id, served_record_digest(shared_catalog, slice_name, record_id))
            kept = retired_by_key.setdefault((slice_name, record_id), retired)
            if kept != retired:
                raise RetiredRecordsError(f'lane {lane_name} already retires {slice_name} record {record_id} at {kept.record_sha256}, but '
                                          f'public/l2 now holds {retired.record_sha256}; preserved')
            if kept is retired:
                added.append(retired)
        after = json_bytes({**catalog, RETIRED_RECORDS_FIELD: retired_record_entries(retired_by_key.values())})
        files_written = write_store(store_root, {}, before, after)['filesWritten'] if after != before else 0
    return {'lane': lane_name, 'added': retired_record_entries(added), 'retiredRecords': len(retired_by_key), 'filesWritten': files_written}


def main(argv=None):
    parser = argparse.ArgumentParser(description=RETIRE_SERVED_RECORDS_DESCRIPTION)
    parser.add_argument('--lane', required=True, choices=sorted(read_lane_parts_by_name()))
    parser.add_argument('--record', type=record_to_retire_argument, action='append', required=True)
    arguments = parser.parse_args(argv)
    try:
        report = retire_served_records(REPOSITORY_ROOT, arguments.lane, arguments.record)
    except (ValueError, OSError, InterprocessLockError) as error:
        print(str(error), file=sys.stderr)
        return 1
    print(json.dumps(report, indent=1, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(main())
