from __future__ import annotations

from collections import Counter
from typing import NamedTuple

from native_store.catalog_writer import KNOWN_CATALOG_SLICES
from native_store.store_paths import SHA256_PATTERN
from native_store.verified_lane_records import catalog_record_digest

RETIRED_RECORDS_FIELD = 'retiredRecords'
RETIRED_RECORD_FIELDS = frozenset({'slice', 'id', 'recordSha256'})
UNION_TARGET_LANE_NAME = 'integration'
RETIRE_SERVED_RECORDS_SCRIPT = 'scripts/native_store/retire_served_records.py'


class RetiredRecordsError(ValueError):
    pass


class RetiredRecord(NamedTuple):
    slice_name: str
    record_id: str
    record_sha256: str


def is_retired_record_entry(entry):
    return (isinstance(entry, dict) and set(entry) == RETIRED_RECORD_FIELDS and entry['slice'] in KNOWN_CATALOG_SLICES
            and isinstance(entry['id'], str) and entry['id'] != '' and isinstance(entry['recordSha256'], str)
            and SHA256_PATTERN.fullmatch(entry['recordSha256']) is not None)


def validated_retired_records(catalog_label, catalog):
    entries = catalog.get(RETIRED_RECORDS_FIELD, [])
    if not (isinstance(entries, list) and all(is_retired_record_entry(entry) for entry in entries)):
        raise RetiredRecordsError(f'{catalog_label} {RETIRED_RECORDS_FIELD} must be a list of {{slice, id, recordSha256}} entries of known '
                                  'slices; preserved')
    retired = [RetiredRecord(entry['slice'], entry['id'], entry['recordSha256']) for entry in entries]
    keys = [(record.slice_name, record.record_id) for record in retired]
    if len(set(keys)) != len(keys):
        raise RetiredRecordsError(f'{catalog_label} {RETIRED_RECORDS_FIELD} lists one record twice; preserved')
    return retired


def require_retired_records_are_not_catalog_records(catalog_label, retired, records_by_slice):
    for record in retired:
        if any(catalog_record.get('id') == record.record_id for catalog_record in records_by_slice.get(record.slice_name, [])):
            raise RetiredRecordsError(f'{catalog_label} both holds and retires {record.slice_name} record {record.record_id}; preserved')


def require_retired_records_match_the_base(lane_name, retired, base_digest_by_key):
    for record in retired:
        base_digest = base_digest_by_key.get((record.slice_name, record.record_id))
        if base_digest is not None and base_digest != record.record_sha256:
            raise RetiredRecordsError(f'lane {lane_name} retires {record.slice_name} record {record.record_id} at {record.record_sha256}, but '
                                      f'public/l2 now holds {base_digest}; withdraw it with python -B {RETIRE_SERVED_RECORDS_SCRIPT} --lane '
                                      f'{lane_name} --withdraw {record.slice_name}:{record.record_id} and retire it again if it should still go')


def dropped_retired_records(earlier_retired, carried_retired):
    carried_keys = {(record.slice_name, record.record_id) for record in carried_retired}
    return [record for record in earlier_retired if (record.slice_name, record.record_id) not in carried_keys]


def retired_record_entries(retired):
    return [{'slice': record.slice_name, 'id': record.record_id, 'recordSha256': record.record_sha256}
            for record in sorted(retired)]


def merged_union_retired_records(retired_by_union_lane_name):
    retired_by_key, owner_by_key = {}, {}
    for union_lane_name, retired in retired_by_union_lane_name.items():
        for record in retired:
            key = (record.slice_name, record.record_id)
            kept = retired_by_key.setdefault(key, record)
            owner_by_key.setdefault(key, union_lane_name)
            if kept != record:
                raise RetiredRecordsError(f'union lanes {owner_by_key[key]} and {union_lane_name} retire {record.slice_name} record '
                                          f'{record.record_id} at different digests; preserved')
    return sorted(retired_by_key.values())


def catalog_without_retired_records(catalog, retired):
    retired_counts, already_retired_counts = Counter(), Counter()
    kept = dict(catalog)
    for record in retired:
        records = kept.get(record.slice_name, [])
        matching = [catalog_record for catalog_record in records if catalog_record.get('id') == record.record_id]
        if not matching:
            already_retired_counts[record.slice_name] += 1
            continue
        for catalog_record in matching:
            held_sha256 = catalog_record_digest(catalog_record)
            if held_sha256 != record.record_sha256:
                raise RetiredRecordsError(f'target {record.slice_name} record {record.record_id} holds {held_sha256}, not the retired digest '
                                          f'{record.record_sha256}; preserved')
        kept[record.slice_name] = [catalog_record for catalog_record in records if catalog_record.get('id') != record.record_id]
        retired_counts[record.slice_name] += 1
    return kept, dict(sorted(retired_counts.items())), dict(sorted(already_retired_counts.items()))
