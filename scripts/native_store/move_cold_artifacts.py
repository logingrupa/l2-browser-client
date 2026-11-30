from __future__ import annotations

import argparse
import contextlib
import json
import os
from pathlib import Path
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS_ROOT))

from native_store.cold_file_moves import (COLD_MOVES_FOLDER_NAME, ColdArtifactsError, copy_surveyed_files_to_cold_folder, distinct_bytes,
                                          first_name_by_source_file, folder_file_paths, freed_bytes, publish_cold_manifest_and_remove_sources,
                                          require_cold_free_bytes, require_cold_root, restore_cold_folder, surveyed_file)
from native_store.interprocess_lock import (ARTIFACTS_FOLDER_NAME, INTERPROCESS_LOCK_FOLDER_NAME, LANE_STORES_FOLDER_NAME,
                                            LANE_WORK_FOLDER_NAME, InterprocessLockError, lane_sharing_lock)
from native_store.merge_lane_store import read_git_checkout_paths
from native_store.script_pinned_paths import pinned_paths_message, script_pinned_artifact_paths
from native_store.store_paths import refuse_reparse_points
from native_store.unit_ledger import run_at_below_normal_priority

COLD_ARTIFACTS_DESCRIPTION = ('Move a cold artifacts folder of a lane or worktree checkout to an HDD cold root: copy every file in hashed '
                              'chunks, verify each copy, write a manifest beside the copy and a pointer in artifacts/cold-moves, then remove '
                              'the source names. --plan reports files, bytes and the bytes the source volume would free; --restore copies a '
                              'moved folder back from its manifest.')
SECRET_FOLDER_NAMES = frozenset({'private-preview'})


def require_movable_folder(folder):
    folder = refuse_reparse_points(folder)
    if folder.parent.name != ARTIFACTS_FOLDER_NAME:
        raise ColdArtifactsError(f'only a folder directly under a checkout artifacts folder moves: {folder}')
    if folder.name in SECRET_FOLDER_NAMES:
        raise ColdArtifactsError(f'{folder.name} holds secrets that never leave their checkout: {folder}')
    checkout = folder.parent.parent
    checkout_paths = read_git_checkout_paths(checkout)
    if checkout_paths.git_directory == checkout_paths.common_directory:
        raise ColdArtifactsError(f'the main checkout artifacts move only with the owner: {folder}')
    if not folder.is_dir():
        raise ColdArtifactsError(f'cold artifacts folder is missing: {folder}')
    folder_path = f'{ARTIFACTS_FOLDER_NAME}/{folder.name}'.casefold()
    pinned_paths = {path for path in script_pinned_artifact_paths(checkout) if path == folder_path or path.startswith(folder_path + '/')}
    if pinned_paths:
        raise ColdArtifactsError(f'scripts of {checkout} pin paths inside {folder}, so it stays: {pinned_paths_message(pinned_paths)}')
    return folder


def cold_folder_of(cold_root, folder):
    return cold_root / folder.parent.parent.name / folder.name


def surveyed_files(folder):
    return [surveyed_file(path.relative_to(folder).as_posix(), path) for path in folder_file_paths(folder)]


def plan_report(folder, surveyed):
    return {'folder': folder.as_posix(), 'files': len(surveyed), 'distinctFiles': len(first_name_by_source_file(surveyed)),
            'bytes': distinct_bytes(surveyed), 'bytesFreed': freed_bytes(surveyed),
            'newestModification': max((file.modification_time_ns for file in surveyed), default=None)}


def lane_locks_of(folder):
    if folder.name != LANE_STORES_FOLDER_NAME:
        return []
    return [lane_sharing_lock(Path(entry.path) / LANE_WORK_FOLDER_NAME) for entry in sorted(os.scandir(folder), key=lambda entry: entry.name)
            if entry.is_dir(follow_symlinks=False)]


def pointer_path_of(folder):
    return folder.parent / COLD_MOVES_FOLDER_NAME / (folder.name + '.json')


def remove_lock_files_and_empty_folders(folder):
    for directory, _, file_names in os.walk(folder, topdown=False):
        if Path(directory).name == INTERPROCESS_LOCK_FOLDER_NAME:
            for file_name in file_names:
                (Path(directory) / file_name).unlink()
        os.rmdir(directory)


def move_cold_folder(folder, cold_root):
    folder = require_movable_folder(folder)
    cold_root = require_cold_root(cold_root, folder)
    cold_folder = cold_folder_of(cold_root, folder)
    if cold_folder.exists():
        raise ColdArtifactsError(f'a cold copy of this folder already exists: {cold_folder}')
    with contextlib.ExitStack() as held_lane_locks:
        for lane_lock in lane_locks_of(folder):
            held_lane_locks.enter_context(lane_lock)
        surveyed = surveyed_files(folder)
        report = plan_report(folder, surveyed)
        require_cold_free_bytes(cold_root, report['bytes'])
        rows = copy_surveyed_files_to_cold_folder(cold_folder, surveyed, {})
        publish_cold_manifest_and_remove_sources(folder, cold_folder, rows, surveyed, pointer_path_of(folder))
    remove_lock_files_and_empty_folders(folder)
    return {**report, 'coldFolder': cold_folder.as_posix(), 'pointer': pointer_path_of(folder).as_posix()}


def main(argv=None):
    parser = argparse.ArgumentParser(description=COLD_ARTIFACTS_DESCRIPTION)
    parser.add_argument('folders', type=Path, nargs='*')
    parser.add_argument('--cold-root', type=Path)
    parser.add_argument('--plan', action='store_true')
    parser.add_argument('--restore', type=Path)
    arguments = parser.parse_args(argv)
    try:
        run_at_below_normal_priority()
        if arguments.restore is not None:
            reports = [restore_cold_folder(arguments.restore)]
        elif arguments.plan:
            reports = [plan_report(folder, surveyed_files(folder)) for folder in map(require_movable_folder, arguments.folders)]
        else:
            if arguments.cold_root is None:
                raise ColdArtifactsError('a move needs --cold-root')
            reports = [move_cold_folder(folder, arguments.cold_root) for folder in arguments.folders]
    except (ValueError, OSError, InterprocessLockError) as error:
        print(str(error), file=sys.stderr)
        return 1
    print(json.dumps(reports, indent=1, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(main())
