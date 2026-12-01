from __future__ import annotations

import argparse
from datetime import datetime
import json
from pathlib import Path
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS_ROOT))

from native_store.catalog_writer import read_current_catalog_bytes
from native_store.cold_file_moves import (COLD_MOVES_FOLDER_NAME, ColdArtifactsError, copy_surveyed_files_to_cold_folder, emptied_folder_candidates,
                                          free_space_report, publish_cold_manifest_and_remove_sources, read_cold_manifest, remove_emptied_folders,
                                          require_cold_free_bytes, require_cold_root, restore_cold_folder, unused_cold_folder_name)
from native_store.interprocess_lock import ARTIFACTS_FOLDER_NAME, InterprocessLockError, shared_store_publish_lock
from native_store.merge_lane_store import (SCRIPT_CHECKOUT_ROOT, require_integration_checkout, require_main_checkout,
                                           require_main_checkout_store_target, require_sha256)
from native_store.script_pinned_paths import script_pinned_paths
from native_store.served_store_prune import (require_expected_served_catalog, require_served_store_root, served_prune_report,
                                             survey_served_prune)
from native_store.unit_ledger import run_at_below_normal_priority

SERVED_PRUNE_DESCRIPTION = ('Move every file of the served public/l2 that the pin walk of its catalog does not reach, apart from catalog.json '
                            'and paths the scripts name, to an HDD cold root under served-<date>, with a manifest of path, size, SHA-256, '
                            'modification time and link count, and a pointer in artifacts/cold-moves of the main checkout. Under the shared '
                            'store publish lock it requires the catalog to be --expected-catalog-sha256, re-runs the pin walk, hashes every '
                            'source before its copy, reads every copy back and removes nothing when the catalog changed. --plan reports '
                            'without writing; --restore brings a prune back.')
SERVED_PRUNE_FOLDER_PREFIX = 'served-'


def plan_served_prune(served_root, expected_catalog_sha256, script_checkout, cold_root=None):
    served_root = require_served_store_root(served_root)
    catalog_bytes = require_expected_served_catalog(served_root, expected_catalog_sha256)
    report = served_prune_report(survey_served_prune(served_root, catalog_bytes, script_pinned_paths(script_checkout)))
    return {**report, 'planOnly': True, 'freeSpace': free_space_report(served_root, cold_root, report['bytesCopied'], report['bytesFreed'])}


def move_unreferenced_served_files(served_root, expected_catalog_sha256, cold_root, script_checkout, today=None):
    require_sha256(expected_catalog_sha256, 'expected catalog sha256')
    served_root = require_served_store_root(served_root)
    cold_root = require_cold_root(cold_root, served_root)
    main_checkout = served_root.parents[1]
    with shared_store_publish_lock(served_root):
        catalog_bytes = require_expected_served_catalog(served_root, expected_catalog_sha256)
        survey = survey_served_prune(served_root, catalog_bytes, script_pinned_paths(script_checkout))
        report = {**served_prune_report(survey), 'planOnly': False}
        require_cold_free_bytes(cold_root, report['bytesCopied'])
        pointer_folder = main_checkout / ARTIFACTS_FOLDER_NAME / COLD_MOVES_FOLDER_NAME
        prune_name = unused_cold_folder_name(SERVED_PRUNE_FOLDER_PREFIX, cold_root / main_checkout.name, pointer_folder,
                                             (today or datetime.now().astimezone().date()).isoformat())
        cold_folder, pointer_path = cold_root / main_checkout.name / prune_name, pointer_folder / (prune_name + '.json')
        rows = copy_surveyed_files_to_cold_folder(cold_folder, survey.movable, {})
        if read_current_catalog_bytes(served_root) != catalog_bytes:
            raise ColdArtifactsError(f'the served catalog changed during the prune; nothing was removed and the copies stay in {cold_folder}')
        publish_cold_manifest_and_remove_sources(served_root, cold_folder, rows, survey.movable, pointer_path)
        remove_emptied_folders(folder for file in survey.movable for folder in emptied_folder_candidates(served_root, file.relative))
    return {**report, 'coldFolder': cold_folder.as_posix(), 'pointer': pointer_path.as_posix()}


def restore_served_prune(pointer_path):
    served_root = require_served_store_root(Path(read_cold_manifest(pointer_path)['sourceFolder']))
    with shared_store_publish_lock(served_root):
        return restore_cold_folder(pointer_path)


def require_served_store_writer(target):
    require_integration_checkout(SCRIPT_CHECKOUT_ROOT)
    return require_main_checkout_store_target(require_main_checkout(Path.cwd()), target)


def main(argv=None):
    parser = argparse.ArgumentParser(description=SERVED_PRUNE_DESCRIPTION)
    parser.add_argument('--target', type=Path)
    parser.add_argument('--expected-catalog-sha256')
    parser.add_argument('--cold-root', type=Path)
    parser.add_argument('--plan', action='store_true')
    parser.add_argument('--restore', type=Path)
    arguments = parser.parse_args(argv)
    try:
        run_at_below_normal_priority()
        if arguments.restore is not None:
            require_integration_checkout(SCRIPT_CHECKOUT_ROOT)
            require_main_checkout(Path.cwd())
            report = restore_served_prune(arguments.restore)
        elif arguments.target is None:
            raise ColdArtifactsError('name the served store with --target')
        elif arguments.plan:
            report = plan_served_prune(arguments.target, arguments.expected_catalog_sha256, SCRIPT_CHECKOUT_ROOT, arguments.cold_root)
        elif arguments.cold_root is None:
            raise ColdArtifactsError('a prune needs --cold-root')
        else:
            report = move_unreferenced_served_files(require_served_store_writer(arguments.target), arguments.expected_catalog_sha256,
                                                    arguments.cold_root, SCRIPT_CHECKOUT_ROOT)
    except (ValueError, OSError, InterprocessLockError) as error:
        print(f'Served store prune refused: {error}', file=sys.stderr)
        return 1
    print(json.dumps(report, indent=1, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(main())
