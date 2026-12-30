from __future__ import annotations

from collections import Counter
import json
from typing import NamedTuple

from native_store.canonical_json import canonical_json_bytes
from native_store.catalog_writer import KNOWN_CATALOG_SLICES
from native_store.store_paths import SHA256_PATTERN, lane_work_root
from native_store.verified_file_writes import replace_file, sha256_hex

VERIFIED_LANE_RECORDS_FOLDER_NAME = 'lane-catalog-verification'
VERIFIED_LANE_RECORDS_NAME = 'verified-records.json'
ABSENT_BASE_RECORD = 'absent'
RECORD_CHANGES = ('added', 'replaced', 'skipped')


class VerifiedLaneRecordsError(ValueError):
    pass


class VerifiedLaneRecord(NamedTuple):
    lane_record_digest: str
    base_record_digest: str


def verified_lane_records_path(project_root, lane_name):
    return lane_work_root(project_root, lane_name) / VERIFIED_LANE_RECORDS_FOLDER_NAME / VERIFIED_LANE_RECORDS_NAME


def catalog_record_digest(record):
    return sha256_hex(canonical_json_bytes(record))


def catalog_record_digests(catalog):
    return {(slice_name, record['id']): catalog_record_digest(record) for slice_name in KNOWN_CATALOG_SLICES
            for record in catalog.get(slice_name, [])}


def refused_verified_lane_records(record_path):
    return VerifiedLaneRecordsError(f'verified lane records are not a list of [slice, record id, lane record SHA-256, base record SHA-256 or '
                                    f'{ABSENT_BASE_RECORD}] rows: {record_path}; restore it from the lane\'s last catalog write, because '
                                    'without it no lane record has a known public/l2 base')


def is_verified_lane_record_row(row):
    return (isinstance(row, list) and len(row) == 4 and row[0] in KNOWN_CATALOG_SLICES and isinstance(row[1], str)
            and isinstance(row[2], str) and SHA256_PATTERN.fullmatch(row[2]) is not None
            and isinstance(row[3], str) and (row[3] == ABSENT_BASE_RECORD or SHA256_PATTERN.fullmatch(row[3]) is not None))


def read_verified_lane_records(project_root, lane_name):
    record_path = verified_lane_records_path(project_root, lane_name)
    if not record_path.is_file():
        return {}
    try:
        rows = json.loads(record_path.read_bytes())
    except ValueError as error:
        raise refused_verified_lane_records(record_path) from error
    if not (isinstance(rows, list) and all(is_verified_lane_record_row(row) for row in rows)):
        raise refused_verified_lane_records(record_path)
    return {(slice_name, record_id): VerifiedLaneRecord(lane_digest, base_digest) for slice_name, record_id, lane_digest, base_digest in rows}


def write_verified_lane_records(project_root, lane_name, verified_record_by_key):
    record_path = verified_lane_records_path(project_root, lane_name)
    payload = canonical_json_bytes(sorted([slice_name, record_id, *verified_record]
                                          for (slice_name, record_id), verified_record in verified_record_by_key.items()))
    if record_path.is_file() and record_path.read_bytes() == payload:
        return
    replace_file(record_path, payload)


def require_lane_records_built_on_the_current_base(lane_name, catalog, verified_record_by_key, base_digest_by_key, lane_is_on_the_current_base):
    for record_key, lane_digest in catalog_record_digests(catalog).items():
        base_digest = base_digest_by_key.get(record_key, ABSENT_BASE_RECORD)
        if lane_digest == base_digest:
            continue
        slice_name, record_id = record_key
        verified_record = verified_record_by_key.get(record_key)
        if verified_record is None:
            if not lane_is_on_the_current_base and base_digest != ABSENT_BASE_RECORD:
                raise VerifiedLaneRecordsError(f'lane {lane_name} catalog {slice_name} record {record_id} has no recorded public/l2 base and the '
                                               f'lane was built on an earlier public/l2 catalog, while public/l2 now holds {base_digest} for it; '
                                               'reconvert it on the current base or drop it; preserved')
        elif base_digest not in (verified_record.base_record_digest, verified_record.lane_record_digest):
            raise VerifiedLaneRecordsError(f'lane {lane_name} catalog {slice_name} record {record_id} was written on the public/l2 record '
                                           f'{verified_record.base_record_digest}, but public/l2 now holds {base_digest}; a restage would carry '
                                           'the older lane record back over it, so reconvert or drop it before the rebase; preserved')


def rebase_records_to_verify(catalog, verified_record_by_key, full_verify):
    record_counts_by_change = {change: Counter() for change in RECORD_CHANGES}
    records_to_verify = {}
    for slice_name in KNOWN_CATALOG_SLICES:
        for record in catalog.get(slice_name, []):
            verified_record = verified_record_by_key.get((slice_name, record['id']))
            if verified_record is None:
                change = 'added'
            else:
                change = 'skipped' if verified_record.lane_record_digest == catalog_record_digest(record) else 'replaced'
            record_counts_by_change[change][slice_name] += 1
            if full_verify or change != 'skipped':
                records_to_verify.setdefault(slice_name, []).append(record)
    record_counts = {change + 'RecordsBySlice': dict(sorted(counts.items())) for change, counts in record_counts_by_change.items()}
    return records_to_verify, {'fullVerify': full_verify, **record_counts}


def rebased_lane_records(catalog, base_digest_by_key):
    return {record_key: VerifiedLaneRecord(lane_digest, base_digest_by_key.get(record_key, ABSENT_BASE_RECORD))
            for record_key, lane_digest in catalog_record_digests(catalog).items()}
