from __future__ import annotations

import argparse
import contextlib
import json
import os
from pathlib import Path
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS_ROOT))

from native_store.cold_file_moves import (COLD_MOVES_FOLDER_NAME, ColdArtifactsError, distinct_bytes, emptied_folder_candidates,
                                          first_name_by_source_file, folder_file_paths, free_space_report, freed_bytes, remove_emptied_folders,
                                          plan_runs_in_any_window, require_cold_free_bytes, require_cold_root, require_cold_root_off_the_hot_drive,
                                          surveyed_file)
from native_store.cold_move_manifest import (COLD_ARTIFACTS_MOVE_KIND, COLD_MANIFEST_NAME, bytes_already_in_cold_folder, move_files_to_cold_folder,
                                             read_cold_manifest, run_cold_folder_restore)
from native_store.durable_cold_copies import sha256_of_file_from_disk
from native_store.grouped_name_removal import remove_name_groups
from native_store.interprocess_lock import (ARTIFACTS_FOLDER_NAME, INTERPROCESS_LOCK_FOLDER_NAME, LANE_STORES_FOLDER_NAME,
                                            LANE_WORK_FOLDER_NAME, InterprocessLockError, lane_sharing_lock)
from native_store.cold_move_schedule import start_cold_move_window_guard
from native_store.merge_lane_store import read_git_checkout_paths
from native_store.repository_pinned_paths import is_pinned, pinned_paths_message, repository_pins
from native_store.store_paths import refuse_reparse_points
from native_store.unit_ledger import run_at_below_normal_priority

COLD_ARTIFACTS_DESCRIPTION = ('Move a cold artifacts folder of a lane or worktree checkout to a cold root off C:: copy every file with fsync, '
                              'verify each copy from disk, write a manifest beside the copies and a pointer in artifacts/cold-moves durably, then '
                              'remove the source names. A folder holding a path or SHA-256 name the scripts, recipes or tests pin stays. --plan '
                              'reports files, bytes and the bytes the source volume would free; --restore brings a moved folder back.')
SECRET_FOLDER_NAMES = frozenset({'private-preview'})
RESTORE_COMMAND = 'python -B scripts/native_store/move_cold_artifacts.py --restore {pointer}'


def require_artifacts_folder_of_a_linked_worktree(folder):
    folder = refuse_reparse_points(folder)
    if folder.parent.name != ARTIFACTS_FOLDER_NAME:
        raise ColdArtifactsError(f'only a folder directly under a checkout artifacts folder moves: {folder}')
    if folder.name in SECRET_FOLDER_NAMES:
        raise ColdArtifactsError(f'{folder.name} holds secrets that never leave their checkout: {folder}')
    checkout_paths = read_git_checkout_paths(folder.parent.parent)
    if checkout_paths.git_directory == checkout_paths.common_directory:
        raise ColdArtifactsError(f'the main checkout artifacts move only with the owner: {folder}')
    return folder


def pinned_names_of(folder, surveyed):
    pins = repository_pins(folder.parent.parent)
    folder_path = f'{ARTIFACTS_FOLDER_NAME}/{folder.name}'
    return [f'{folder_path}/{file.relative}' for file in surveyed if is_pinned(f'{folder_path}/{file.relative}', pins)]


def require_movable_folder(folder):
    folder = require_artifacts_folder_of_a_linked_worktree(folder)
    if not folder.is_dir():
        raise ColdArtifactsError(f'cold artifacts folder is missing: {folder}')
    pinned_names = pinned_names_of(folder, surveyed_files(folder))
    if pinned_names:
        raise ColdArtifactsError(f'the scripts, recipes or tests of {folder.parent.parent} pin names inside {folder}, so it stays: '
                                 f'{pinned_paths_message(pinned_names)}')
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
    if folder.name != LANE_STORES_FOLDER_NAME or not folder.is_dir():
        return []
    return [lane_sharing_lock(Path(entry.path) / LANE_WORK_FOLDER_NAME) for entry in sorted(os.scandir(folder), key=lambda entry: entry.name)
            if entry.is_dir(follow_symlinks=False)]


@contextlib.contextmanager
def held_lane_locks_of(folder):
    with contextlib.ExitStack() as held_locks:
        for lane_lock in lane_locks_of(folder):
            held_locks.enter_context(lane_lock)
        yield


def pointer_path_of(folder):
    return folder.parent / COLD_MOVES_FOLDER_NAME / (folder.name + '.json')


def remove_lock_files_and_empty_folders(folder):
    for directory, _, file_names in os.walk(folder, topdown=False):
        if Path(directory).name == INTERPROCESS_LOCK_FOLDER_NAME:
            for file_name in file_names:
                (Path(directory) / file_name).unlink()
        os.rmdir(directory)


def remove_moved_folder_leftovers(folder, surveyed, refused_groups):
    if refused_groups or any(path.is_file() for path in folder_file_paths(folder)):
        remove_emptied_folders(candidate for file in surveyed for candidate in emptied_folder_candidates(folder, file.relative) if candidate.is_dir())
    else:
        remove_lock_files_and_empty_folders(folder)


def require_pointer_of_the_finished_copy(folder, cold_folder):
    pointer_path, cold_manifest_path = pointer_path_of(folder), cold_folder / COLD_MANIFEST_NAME
    if not (pointer_path.is_file() and cold_manifest_path.is_file() and pointer_path.read_bytes() == cold_manifest_path.read_bytes()):
        raise ColdArtifactsError(f'a finished cold copy of this folder exists at {cold_folder} without its pointer {pointer_path}; '
                                 f'restore or inspect it before moving the folder again')
    manifest = read_cold_manifest(pointer_path, COLD_ARTIFACTS_MOVE_KIND)
    if Path(manifest['sourceFolder']) != folder or Path(manifest['coldFolder']) != cold_folder:
        raise ColdArtifactsError(f'the manifest {pointer_path} records {manifest["sourceFolder"]} and {manifest["coldFolder"]}, not {folder} and '
                                 f'{cold_folder}; restore or inspect it before moving the folder again')
    return manifest


def removal_refusal_of_a_name(file, row, cold_folder, cold_copy_refusals, require_before_next_window):
    require_before_next_window()
    cold_copy = cold_folder / (row[4] or row[0])
    if cold_copy not in cold_copy_refusals:
        try:
            cold_copy_refusals[cold_copy] = (None if cold_copy.is_file() and cold_copy.stat().st_size == row[1]
                                             and sha256_of_file_from_disk(cold_copy) == row[2]
                                             else f'its cold copy {cold_copy} is missing or reads back otherwise than {row[2]}')
        except OSError as error:
            cold_copy_refusals[cold_copy] = f'its cold copy {cold_copy} cannot be read back: {error}'
    if cold_copy_refusals[cold_copy] is not None:
        return f'{file.path} stays because {cold_copy_refusals[cold_copy]}'
    try:
        if file.byte_count != row[1] or sha256_of_file_from_disk(file.path) != row[2]:
            return f'{file.path} differs from its cold copy'
    except OSError as error:
        return f'{file.path} cannot be read: {error}'
    return None


def finish_an_interrupted_removal(folder, cold_folder, window_guard):
    rows_by_relative = {row[0]: row for row in require_pointer_of_the_finished_copy(folder, cold_folder)['files']}
    surveyed, cold_copy_refusals, unchanged, refused_groups = surveyed_files(folder), {}, [], []
    for file in surveyed:
        if file.relative not in rows_by_relative:
            refused_groups.append({'names': [file.relative], 'reason': f'{file.path} was not part of the move'})
            continue
        refusal = removal_refusal_of_a_name(file, rows_by_relative[file.relative], cold_folder, cold_copy_refusals,
                                            window_guard.require_before_next_window)
        if refusal is None:
            unchanged.append(file)
        else:
            refused_groups.append({'names': [file.relative], 'reason': refusal})
    removed_groups, removal_refusals = remove_name_groups([[file] for file in unchanged], window_guard.require_before_next_window)
    return surveyed, {'folder': folder.as_posix(), 'coldFolder': cold_folder.as_posix(), 'pointer': pointer_path_of(folder).as_posix(),
                      'finishedInterruptedRemoval': True, 'removedGroups': len(removed_groups), 'refusedGroups': refused_groups + removal_refusals,
                      'restoreCommand': RESTORE_COMMAND.format(pointer=pointer_path_of(folder).as_posix())}


def move_cold_folder(folder, cold_root):
    folder = require_movable_folder(folder)
    window_guard = start_cold_move_window_guard(require_cold_root_off_the_hot_drive(cold_root), 'cold artifacts move')
    cold_root = require_cold_root(cold_root, folder)
    cold_folder = cold_folder_of(cold_root, folder)
    with held_lane_locks_of(folder):
        window_guard.require_before_next_window()
        if (cold_folder / COLD_MANIFEST_NAME).exists():
            surveyed, report = finish_an_interrupted_removal(folder, cold_folder, window_guard)
        else:
            surveyed = surveyed_files(folder)
            report = plan_report(folder, surveyed)
            require_cold_free_bytes(cold_root, report['bytes'] - bytes_already_in_cold_folder(cold_folder, surveyed, window_guard.require_before_next_window))
            _, refused_groups, reused_cold_copies = move_files_to_cold_folder(
                COLD_ARTIFACTS_MOVE_KIND, folder, cold_folder, pointer_path_of(folder), [[file] for file in surveyed], {}, lambda: None,
                window_guard.require_before_next_window, 'the same command removes the names still in place after the window')
            report = {**report, 'coldFolder': cold_folder.as_posix(), 'pointer': pointer_path_of(folder).as_posix(),
                      'reusedColdCopies': reused_cold_copies, 'refusedGroups': refused_groups,
                      'restoreCommand': RESTORE_COMMAND.format(pointer=pointer_path_of(folder).as_posix())}
    remove_moved_folder_leftovers(folder, surveyed, report['refusedGroups'])
    return report


def run_cold_artifacts_restore(pointer_path):
    manifest = read_cold_manifest(pointer_path, COLD_ARTIFACTS_MOVE_KIND)
    folder = require_artifacts_folder_of_a_linked_worktree(Path(manifest['sourceFolder']))
    window_guard = start_cold_move_window_guard(manifest['coldFolder'], 'cold artifacts restore')
    with held_lane_locks_of(folder):
        return run_cold_folder_restore(pointer_path, COLD_ARTIFACTS_MOVE_KIND, window_guard.require_before_next_window)


def planned_cold_folder_report(folder, cold_root):
    surveyed = surveyed_files(folder)
    report = plan_report(folder, surveyed)
    if cold_root is None:
        return report
    cold_root = require_cold_root(cold_root, folder)
    bytes_already_copied = bytes_already_in_cold_folder(cold_folder_of(cold_root, folder), surveyed, plan_runs_in_any_window)
    return {**report, 'freeSpace': free_space_report(folder, cold_root, report['bytes'], report['bytesFreed'], bytes_already_copied)}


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
            reports = [run_cold_artifacts_restore(arguments.restore)]
        elif arguments.plan:
            reports = [planned_cold_folder_report(folder, arguments.cold_root) for folder in map(require_movable_folder, arguments.folders)]
        else:
            if arguments.cold_root is None:
                raise ColdArtifactsError('a move needs --cold-root')
            reports = [move_cold_folder(folder, arguments.cold_root) for folder in arguments.folders]
    except (ValueError, OSError, InterprocessLockError) as error:
        print(str(error), file=sys.stderr)
        return 1
    print(json.dumps(reports, indent=1, sort_keys=True))
    return 1 if any(report.get('refusedGroups') for report in reports) else 0


if __name__ == '__main__':
    sys.exit(main())
