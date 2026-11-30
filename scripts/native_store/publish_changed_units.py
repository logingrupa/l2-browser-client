from __future__ import annotations

import argparse
import json
from pathlib import Path
import subprocess
import sys
import time

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS_ROOT))

from native_store.changed_units_plan import ACTORS_LANE_NAME, LEDGER_STEPS_BY_ACTORS_BATCH, changed_units_plan, restage_record_changes
from native_store.interprocess_lock import InterprocessLockError
from native_store.merge_lane_store import (MAIN_CHECKOUT_STORE_PARTS, LaneStoreMergeRefusedError, main_checkout_root,
                                          require_integration_checkout)
from native_store.store_paths import REPOSITORY_ROOT, lane_store_root, read_lane_parts_by_name
from native_store.unit_ledger import run_at_below_normal_priority
from native_store.write_lane_catalog import read_base_catalog_bytes, write_lane_catalog
from reference_client_guard import require_reference_client

PUBLISH_CHANGED_UNITS_DESCRIPTION = ('Publish changed units in one run: convert the named actors batches, rebase the named lanes changed-only, '
                                     'union the union lanes into the target lane changed-only, check the restage plan, and with --restage merge '
                                     'the target lane into public/l2 of the main checkout. Each step prints its added, replaced and skipped counts '
                                     'and its seconds; the first refusal stops the run. --plan runs no step and reports which units and records '
                                     'each step would change.')
CONVERT_ACTORS_SCRIPT = SCRIPTS_ROOT / 'actors' / 'convert_actors.py'
MERGE_LANE_STORE_SCRIPT = SCRIPTS_ROOT / 'native_store' / 'merge_lane_store.py'
STEP_COUNT_KEYS = ('addedRecordsBySlice', 'replacedRecordsBySlice', 'skippedRecordsBySlice', 'filesWritten', 'catalogSha256',
                   'afterCatalogSha256', 'fullyVerifiedUnionLanes', 'batchSummary', 'copiedFileCount', 'retiredRecordsBySlice',
                   'alreadyRetiredRecordsBySlice', 'unionRetiredRecords')


class PublishStepRefusedError(RuntimeError):
    def __init__(self, step, reason):
        super().__init__(f'{step} refused: {reason}')
        self.step, self.reason = step, reason


def last_json_document(standard_output):
    try:
        return json.loads(standard_output)
    except ValueError:
        lines = [line for line in standard_output.splitlines() if line.strip()]
        return json.loads(lines[-1]) if lines else {}


def run_child_step(step, command, working_directory, run_command):
    completed = run_command(command, cwd=working_directory, capture_output=True, text=True, check=False)
    if completed.returncode != 0:
        reason = (completed.stderr.strip() or completed.stdout.strip()).splitlines()
        raise PublishStepRefusedError(step, reason[-1] if reason else f'exit {completed.returncode}')
    return last_json_document(completed.stdout)


def run_in_process_step(step, write_catalog):
    try:
        return write_catalog()
    except (ValueError, OSError, InterprocessLockError) as error:
        raise PublishStepRefusedError(step, str(error)) from error


def step_report(step, started, result):
    return {'step': step, 'seconds': round(time.monotonic() - started, 1), **{key: result[key] for key in STEP_COUNT_KEYS if key in result}}


def publish_steps(project_root, client, batch_limits, rebase_lane_names, target_lane_name, union_lane_names, restage, run_command):
    for batch_name, limit in batch_limits:
        yield f'convert {batch_name}', lambda batch_name=batch_name, limit=limit: {'batchSummary': run_child_step(
            f'convert {batch_name}', [sys.executable, '-B', str(CONVERT_ACTORS_SCRIPT), '--client', str(client), '--batch', batch_name,
                                      '--limit', str(limit)], project_root, run_command)}
    for lane_name in rebase_lane_names:
        yield f'rebase {lane_name}', lambda lane_name=lane_name: run_in_process_step(
            f'rebase {lane_name}', lambda: write_lane_catalog(project_root, lane_name))
    yield f'union {target_lane_name}', lambda: run_in_process_step(
        f'union {target_lane_name}', lambda: write_lane_catalog(project_root, target_lane_name, union_lane_names))
    restage_plan = {}

    def check_the_restage_plan():
        restage_plan.update(run_in_process_step('restage plan', lambda: write_lane_catalog(project_root, target_lane_name, plan_only=True)))
        restage_plan.update(run_in_process_step('restage plan', lambda: restage_record_changes(
            project_root, target_lane_name, read_base_catalog_bytes(project_root))))
        return restage_plan

    yield 'restage plan', check_the_restage_plan
    def restage_into_the_main_checkout():
        merge = run_child_step('restage', [sys.executable, '-B', str(MERGE_LANE_STORE_SCRIPT), '--lane-store',
                                           str(lane_store_root(project_root, target_lane_name)), '--target', '/'.join(MAIN_CHECKOUT_STORE_PARTS),
                                           '--expected-base-catalog-sha256', restage_plan['sourceCatalogSha256']],
                               main_checkout_root(project_root), run_command)
        return {**merge, 'copiedFileCount': len(merge['copiedFiles'])}

    if restage:
        yield 'restage', restage_into_the_main_checkout


def publish_changed_units(project_root, client, batch_limits, rebase_lane_names, target_lane_name, union_lane_names, restage,
                          run_command=subprocess.run, report_step=print):
    if restage:
        try:
            require_integration_checkout(project_root)
        except LaneStoreMergeRefusedError as error:
            raise PublishStepRefusedError('restage', str(error)) from error
    reports = []
    for step, run_step in publish_steps(project_root, client, batch_limits, rebase_lane_names, target_lane_name, union_lane_names, restage,
                                        run_command):
        started = time.monotonic()
        reports.append(step_report(step, started, run_step()))
        report_step(json.dumps(reports[-1], sort_keys=True), flush=True)
    return reports


def batch_limit_argument(text):
    batch_name, separator, limit = text.partition(':')
    if batch_name not in LEDGER_STEPS_BY_ACTORS_BATCH or separator != ':' or not limit.isdigit() or int(limit) < 1:
        raise argparse.ArgumentTypeError(f'--batch must be <actors batch>:<limit of at least 1>, a batch of '
                                         f'{", ".join(LEDGER_STEPS_BY_ACTORS_BATCH)}: {text!r}')
    return batch_name, int(limit)


def main(argv=None):
    lane_names = sorted(read_lane_parts_by_name())
    parser = argparse.ArgumentParser(description=PUBLISH_CHANGED_UNITS_DESCRIPTION)
    parser.add_argument('--client', type=Path)
    parser.add_argument('--batch', type=batch_limit_argument, action='append', default=[])
    parser.add_argument('--rebase', action='append', default=[], choices=lane_names)
    parser.add_argument('--lane', required=True, choices=lane_names)
    parser.add_argument('--union', action='append', default=[], choices=lane_names, required=True)
    parser.add_argument('--restage', action='store_true')
    parser.add_argument('--plan', action='store_true')
    arguments = parser.parse_args(argv)
    if arguments.batch and arguments.client is None and not arguments.plan:
        parser.error('--client is required with --batch')
    rebase_lane_names = arguments.rebase or ([ACTORS_LANE_NAME] if arguments.batch else [])
    try:
        run_at_below_normal_priority()
        if arguments.plan:
            print(json.dumps(changed_units_plan(REPOSITORY_ROOT, [batch_name for batch_name, _ in arguments.batch], rebase_lane_names,
                                                arguments.lane, arguments.union, read_base_catalog_bytes(REPOSITORY_ROOT)), indent=1, sort_keys=True))
            return 0
        client = require_reference_client(arguments.client).root if arguments.batch else arguments.client
        publish_changed_units(REPOSITORY_ROOT, client, arguments.batch, rebase_lane_names, arguments.lane, arguments.union,
                              arguments.restage)
    except PublishStepRefusedError as refusal:
        print(json.dumps({'step': refusal.step, 'refusal': refusal.reason}, sort_keys=True), file=sys.stderr)
        return 1
    except (ValueError, OSError) as error:
        print(str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
