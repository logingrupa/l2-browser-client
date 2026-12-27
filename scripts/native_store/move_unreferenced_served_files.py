from __future__ import annotations

import argparse
from datetime import datetime
import json
from pathlib import Path
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS_ROOT))

from native_store.approved_move_names import require_approved_move_names, write_move_names
from native_store.catalog_writer import read_current_catalog_bytes
from native_store.cold_file_moves import (COLD_MOVES_FOLDER_NAME, ColdArtifactsError, emptied_folder_candidates, free_space_report,
                                          plan_runs_in_any_window, remove_emptied_folders, require_cold_free_bytes, require_cold_root,
                                          require_cold_root_on_an_ssd, require_ssd_cold_root_drive_letter)
from native_store.cold_move_manifest import (SERVED_PRUNE_MOVE_KIND, bytes_already_in_cold_folder, cold_folder_to_resume,
                                             cold_folder_to_resume_or_start, move_files_to_cold_folder, read_cold_manifest,
                                             require_no_reserved_names, run_cold_folder_restore)
from native_store.cold_move_schedule import start_cold_move_window_guard
from native_store.interprocess_lock import ARTIFACTS_FOLDER_NAME, InterprocessLockError, shared_store_publish_lock
from native_store.merge_lane_store import (SCRIPT_CHECKOUT_ROOT, require_integration_checkout, require_main_checkout,
                                           require_main_checkout_store_target, require_sha256)
from native_store.repository_pinned_paths import repository_pins
from native_store.served_store_prune import (require_expected_served_catalog, require_served_store_root, served_prune_report,
                                             survey_served_prune)
from native_store.unit_ledger import run_at_below_normal_priority

SERVED_PRUNE_DESCRIPTION = ('Move every file of the served public/l2 that the pin walk of its catalog does not reach, apart from catalog.json and '
                            'paths or SHA-256 names the scripts, recipes and tests pin, to a cold root on the SSD D: or E: under served-<date>. Under the shared '
                            'store publish lock it requires --expected-catalog-sha256 and the reviewed --approved-names list, re-runs the pin walk, '
                            'checks content-addressed names, copies with fsync, verifies every copy from disk, writes the manifest and pointer '
                            'durably, and removes each bundle folder all or nothing. --plan reports and writes the names list without moving; '
                            '--restore brings a prune back.')
SERVED_PRUNE_FOLDER_PREFIX = 'served-'
RESTORE_COMMAND = 'python -B scripts/native_store/move_unreferenced_served_files.py --restore {pointer}'


def plan_served_prune(served_root, expected_catalog_sha256, pinning_checkout, cold_root=None, names_out=None):
    cold_root = None if cold_root is None else require_cold_root_on_an_ssd(cold_root)
    served_root = require_served_store_root(served_root)
    catalog_bytes = require_expected_served_catalog(served_root, expected_catalog_sha256)
    survey = survey_served_prune(served_root, catalog_bytes, repository_pins(pinning_checkout))
    require_no_reserved_names(survey.movable)
    report = served_prune_report(survey)
    resume_folder = None if cold_root is None else cold_folder_to_resume(Path(cold_root) / served_root.parents[1].name, SERVED_PRUNE_FOLDER_PREFIX,
                                                                          served_root.parents[1] / ARTIFACTS_FOLDER_NAME / COLD_MOVES_FOLDER_NAME)
    report.update(planOnly=True, freeSpace=free_space_report(served_root, cold_root, report['bytesCopied'], report['bytesFreed'],
                                                             bytes_already_in_cold_folder(resume_folder, survey.movable, plan_runs_in_any_window)))
    return {**report, **write_move_names(names_out, survey.movable)} if names_out is not None else report


def move_unreferenced_served_files(served_root, expected_catalog_sha256, approved_names, approved_names_sha256, cold_root, pinning_checkout, today=None):
    require_sha256(expected_catalog_sha256, 'expected catalog sha256')
    require_sha256(approved_names_sha256, 'approved names sha256')
    served_root = require_served_store_root(served_root)
    window_guard = start_cold_move_window_guard(require_ssd_cold_root_drive_letter(cold_root), 'served store prune')
    cold_root = require_cold_root(cold_root, served_root)
    main_checkout = served_root.parents[1]
    with shared_store_publish_lock(served_root):
        catalog_bytes = require_expected_served_catalog(served_root, expected_catalog_sha256)
        survey = survey_served_prune(served_root, catalog_bytes, repository_pins(pinning_checkout))
        approved_names_not_moving = require_approved_move_names(survey.movable, approved_names, approved_names_sha256)
        report = {**served_prune_report(survey), 'planOnly': False, 'approvedNamesNotMoving': approved_names_not_moving}
        pointer_folder = main_checkout / ARTIFACTS_FOLDER_NAME / COLD_MOVES_FOLDER_NAME
        window_guard.require_before_next_window()
        cold_folder, resumed = cold_folder_to_resume_or_start(cold_root / main_checkout.name, SERVED_PRUNE_FOLDER_PREFIX, pointer_folder,
                                                              (today or datetime.now().astimezone().date()).isoformat())
        require_cold_free_bytes(cold_root, report['bytesCopied'] - bytes_already_in_cold_folder(cold_folder, survey.movable,
                                                                                                window_guard.require_before_next_window))
        pointer_path = pointer_folder / (cold_folder.name + '.json')

        def require_catalog_unchanged():
            if read_current_catalog_bytes(served_root) != catalog_bytes:
                raise ColdArtifactsError('the served catalog changed during the prune')

        pins_by_source_file = {file.source_file: survey.pinned_sha256_by_relative[file.relative] for file in survey.movable
                               if file.relative in survey.pinned_sha256_by_relative}
        removed_groups, refused_groups, reused_cold_copies = move_files_to_cold_folder(SERVED_PRUNE_MOVE_KIND, served_root, cold_folder, pointer_path, survey.groups,
                                                                   pins_by_source_file, require_catalog_unchanged,
                                                                   window_guard.require_before_next_window,
                                                                   'a re-run after the window moves the names still in place into a new cold folder')
        remove_emptied_folders(folder for group in removed_groups for file in group for folder in emptied_folder_candidates(served_root, file.relative))
    return {**report, 'coldFolder': cold_folder.as_posix(), 'pointer': pointer_path.as_posix(), 'resumedColdFolder': resumed,
            'reusedColdCopies': reused_cold_copies, 'removedGroups': len(removed_groups), 'refusedGroups': refused_groups,
            'restoreCommand': RESTORE_COMMAND.format(pointer=pointer_path.as_posix())}


def run_served_prune_restore(pointer_path):
    manifest = read_cold_manifest(pointer_path, SERVED_PRUNE_MOVE_KIND)
    served_root = require_served_store_root(Path(manifest['sourceFolder']))
    window_guard = start_cold_move_window_guard(manifest['coldFolder'], 'served store prune restore')
    with shared_store_publish_lock(served_root):
        return run_cold_folder_restore(pointer_path, SERVED_PRUNE_MOVE_KIND, window_guard.require_before_next_window)


def require_served_store_writer(target):
    require_integration_checkout(SCRIPT_CHECKOUT_ROOT)
    return require_main_checkout_store_target(require_main_checkout(Path.cwd()), target)


def main(argv=None):
    parser = argparse.ArgumentParser(description=SERVED_PRUNE_DESCRIPTION)
    parser.add_argument('--target', type=Path)
    parser.add_argument('--expected-catalog-sha256')
    parser.add_argument('--cold-root', type=Path)
    parser.add_argument('--plan', action='store_true')
    parser.add_argument('--names-out', type=Path)
    parser.add_argument('--approved-names', type=Path)
    parser.add_argument('--approved-names-sha256')
    parser.add_argument('--restore', type=Path)
    arguments = parser.parse_args(argv)
    try:
        run_at_below_normal_priority()
        if arguments.restore is not None:
            require_integration_checkout(SCRIPT_CHECKOUT_ROOT)
            require_main_checkout(Path.cwd())
            report = run_served_prune_restore(arguments.restore)
        elif arguments.target is None:
            raise ColdArtifactsError('name the served store with --target')
        elif arguments.plan:
            report = plan_served_prune(arguments.target, arguments.expected_catalog_sha256, SCRIPT_CHECKOUT_ROOT, arguments.cold_root, arguments.names_out)
        elif arguments.cold_root is None or arguments.approved_names is None:
            raise ColdArtifactsError('a prune needs --cold-root and the reviewed --approved-names with --approved-names-sha256')
        else:
            report = move_unreferenced_served_files(require_served_store_writer(arguments.target), arguments.expected_catalog_sha256,
                                                    arguments.approved_names, arguments.approved_names_sha256, arguments.cold_root, SCRIPT_CHECKOUT_ROOT)
    except (ValueError, OSError, InterprocessLockError) as error:
        print(f'Served store prune refused: {error}', file=sys.stderr)
        return 1
    print(json.dumps(report, indent=1, sort_keys=True))
    return 1 if report.get('refusedGroups') else 0


if __name__ == '__main__':
    sys.exit(main())
