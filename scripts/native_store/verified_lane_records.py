from __future__ import annotations

import json

from native_store.canonical_json import canonical_json_bytes
from native_store.catalog_writer import KNOWN_CATALOG_SLICES
from native_store.store_paths import SHA256_PATTERN, lane_work_root
from native_store.verified_file_writes import replace_file, sha256_hex

VERIFIED_LANE_RECORDS_FOLDER_NAME = 'lane-catalog-verification'
VERIFIED_LANE_RECORDS_NAME = 'verified-records.json'


class VerifiedLaneRecordsError(ValueError):
    pass


def verified_lane_records_path(project_root, lane_name):
    return lane_work_root(project_root, lane_name) / VERIFIED_LANE_RECORDS_FOLDER_NAME / VERIFIED_LANE_RECORDS_NAME


def catalog_record_digest(record):
    return sha256_hex(canonical_json_bytes(record))


def catalog_record_digests(catalog):
    return {(slice_name, record['id']): catalog_record_digest(record) for slice_name in KNOWN_CATALOG_SLICES
            for record in catalog.get(slice_name, [])}


def refused_verified_lane_records(record_path):
    return VerifiedLaneRecordsError(f'verified lane records are not a list of [slice, record id, SHA-256] rows: {record_path}; '
                                    'delete it and the next lane catalog write verifies every record again')


def read_verified_lane_record_digests(project_root, lane_name):
    record_path = verified_lane_records_path(project_root, lane_name)
    if not record_path.is_file():
        return {}
    try:
        rows = json.loads(record_path.read_bytes())
    except ValueError as error:
        raise refused_verified_lane_records(record_path) from error
    if not (isinstance(rows, list) and all(isinstance(row, list) and len(row) == 3 and row[0] in KNOWN_CATALOG_SLICES
                                           and isinstance(row[1], str) and isinstance(row[2], str) and SHA256_PATTERN.fullmatch(row[2])
                                           for row in rows)):
        raise refused_verified_lane_records(record_path)
    return {(slice_name, record_id): digest for slice_name, record_id, digest in rows}


def write_verified_lane_record_digests(project_root, lane_name, digest_by_record_key):
    record_path = verified_lane_records_path(project_root, lane_name)
    payload = canonical_json_bytes(sorted([slice_name, record_id, digest] for (slice_name, record_id), digest in digest_by_record_key.items()))
    if record_path.is_file() and record_path.read_bytes() == payload:
        return
    replace_file(record_path, payload)
