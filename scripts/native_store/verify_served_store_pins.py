from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import sys
import time

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS_ROOT))

from native_store.catalog_writer import KNOWN_CATALOG_SLICES, read_store_catalog
from native_store.pinned_store_verification import PINNED_STORE_VERIFICATION_WORKER_COUNT, verify_pinned_store_files
from native_store.unit_ledger import run_at_below_normal_priority

VERIFY_SERVED_STORE_PINS_DESCRIPTION = ('Verify every pinned file of a store catalog one slice at a time and print one JSON line per slice; '
                                        'a slice that refuses is verified again record by record, so every refused record and its reason '
                                        'is listed instead of the first missing file only.')
RECORD_VERIFICATION_THREAD_COUNT = 12


def record_refusal(store_root, slice_name, record):
    try:
        verify_pinned_store_files(store_root, {slice_name: [record]}, 1)
    except (ValueError, OSError) as refusal:
        return {'id': record.get('id'), 'refusal': str(refusal)}
    return None


def slice_outcome(store_root, slice_name, records):
    started = time.monotonic()
    try:
        verified_files = verify_pinned_store_files(store_root, {slice_name: records}, PINNED_STORE_VERIFICATION_WORKER_COUNT)
    except (ValueError, OSError):
        with ThreadPoolExecutor(max_workers=RECORD_VERIFICATION_THREAD_COUNT) as verification_threads:
            refusals = list(verification_threads.map(lambda record: record_refusal(store_root, slice_name, record), records))
        refused_records = [refusal for refusal in refusals if refusal is not None]
        return {'slice': slice_name, 'records': len(records), 'refusedRecords': refused_records,
                'seconds': round(time.monotonic() - started, 1)}
    return {'slice': slice_name, 'records': len(records), 'verifiedPinnedFiles': len(verified_files), 'refusedRecords': [],
            'seconds': round(time.monotonic() - started, 1)}


def served_store_pin_outcomes(store_root):
    catalog, catalog_bytes = read_store_catalog(store_root)
    if catalog_bytes is None:
        raise ValueError(f'store has no catalog.json: {store_root}')
    return [slice_outcome(store_root, slice_name, catalog[slice_name]) for slice_name in KNOWN_CATALOG_SLICES if catalog.get(slice_name)]


def main(argv=None):
    parser = argparse.ArgumentParser(description=VERIFY_SERVED_STORE_PINS_DESCRIPTION)
    parser.add_argument('store_root', type=Path)
    arguments = parser.parse_args(argv)
    try:
        run_at_below_normal_priority()
        outcomes = served_store_pin_outcomes(arguments.store_root)
    except (ValueError, OSError) as error:
        print(str(error), file=sys.stderr)
        return 1
    for outcome in outcomes:
        print(json.dumps(outcome, sort_keys=True), flush=True)
    return 1 if any(outcome['refusedRecords'] for outcome in outcomes) else 0


if __name__ == '__main__':
    sys.exit(main())
