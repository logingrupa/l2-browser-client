from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS_ROOT))

from native_store.canonical_json import canonical_json_bytes
from native_store.cold_file_moves import ColdArtifactsError, free_space_report, remove_emptied_folders, require_cold_free_bytes, surveyed_file
from native_store.cold_move_manifest import (COLD_MANIFEST_NAME, RELOCATED_FILES_LISTING_NAME, RELOCATION_IN_PROGRESS_NAME, REPORTED_PROBLEM_COUNT,
                                             cold_copies_of, removal_refusal_of_a_name, require_cold_free_bytes_before_writing,
                                             write_cold_manifest_and_pointer)
from native_store.cold_move_schedule import start_cold_move_window_guard
from native_store.cold_folder_walk import is_marker_leftover, remove_emptied_directories
from native_store.cold_root_relocation_survey import (RELOCATED, RELOCATED_FILES_LISTING_SCHEMA_VERSION, REMOVAL_PENDING, TO_COPY, earlier_listing_matches_this_one,
                                                      folder_levels, folder_report, folders_to_relocate, relocation_roots, removal_rows,
                                                      require_unredirected_roots, survey_relocated_folder)
from native_store.durable_cold_copies import flush_folders_of, sha256_of_file_from_disk, write_durable_bytes
from native_store.grouped_name_removal import remove_name_groups
from native_store.unit_ledger import run_at_below_normal_priority

NAMES_REMOVED_PER_BATCH = 1000
RELOCATION_DESCRIPTION = ('Move every cold folder of a cold root (<root>/<checkout>/<folder>) to a cold root on the SSD D: or E:. Each file is hashed '
                          'from disk, checked against its manifest SHA-256 where a --pointer names the folder, copied with fsync and re-read from '
                          'disk. Then the manifest and its pointer are rewritten durably with the new cold folder (a folder without a manifest, '
                          'which --folder-without-manifest must name, gets a relocated-files.json listing), and only then are the source names '
                          'removed. A re-run reuses verified copies and finishes an interrupted removal after re-hashing each source name and its '
                          'copy. --plan writes nothing.')


def surveyed_relocation(source_root, target_root, pointer_paths, folders_without_manifest, require_before_next_window):
    folders = [survey_relocated_folder(folder, require_before_next_window)
               for folder in folders_to_relocate(source_root, target_root, pointer_paths, folders_without_manifest)]
    bytes_to_copy = sum(sum(file.byte_count for file in folder.surveyed) + folder.metadata_bytes() for folder in folders if folder.state == TO_COPY)
    bytes_on_target = sum(folder.bytes_on_target for folder in folders)
    require_before_next_window()
    report = {'sourceRoot': source_root.as_posix(), 'targetRoot': target_root.as_posix(), 'bytesToCopy': bytes_to_copy,
              'folders': [{**folder_report(folder), 'problems': folder.problems[:REPORTED_PROBLEM_COUNT], 'problemCount': len(folder.problems)}
                          for folder in folders],
              'freeSpace': free_space_report(source_root, target_root, bytes_to_copy, bytes_to_copy, bytes_on_target)}
    return folders, report


def guard_of_both_drives(source_root, target_root, run_name):
    target_guard = start_cold_move_window_guard(target_root, run_name)
    source_guard = start_cold_move_window_guard(source_root, run_name)

    def require_before_next_window():
        target_guard.require_before_next_window()
        source_guard.require_before_next_window()

    require_before_next_window()
    return require_before_next_window


def planned_relocation(source_root, target_root, pointer_paths, folders_without_manifest=()):
    source_root, target_root = relocation_roots(source_root, target_root)
    require_before_next_window = guard_of_both_drives(source_root, target_root, 'cold root relocation plan')
    require_unredirected_roots(source_root, target_root)
    return surveyed_relocation(source_root, target_root, pointer_paths, folders_without_manifest, require_before_next_window)[1]


def recreated_empty_directories(folder, require_before_next_window):
    for index, relative in enumerate(folder.empty_directories):
        if index % NAMES_REMOVED_PER_BATCH == 0:
            require_before_next_window()
        (folder.target_folder / relative).mkdir(parents=True, exist_ok=True)
    flush_folders_of([folder.target_folder / level for relative in folder.empty_directories for level in folder_levels(relative)],
                     require_before_next_window)


def removed_target_leftovers(folder, require_before_next_window):
    for leftover in folder.target_leftovers:
        require_before_next_window()
        leftover.unlink(missing_ok=True)


def copied_and_committed(folder, require_before_next_window):
    removed_target_leftovers(folder, require_before_next_window)
    require_before_next_window()
    marker = folder.target_folder / RELOCATION_IN_PROGRESS_NAME
    for leftover in filter(is_marker_leftover, folder.target_folder.iterdir() if folder.target_folder.is_dir() else []):
        leftover.unlink()
    if not marker.is_file():
        marker_bytes = canonical_json_bytes({'sourceFolder': folder.source_folder.as_posix()})
        require_cold_free_bytes_before_writing(folder.target_folder, len(marker_bytes))
        write_durable_bytes(marker, marker_bytes)
    pins = {} if folder.manifest is None else {file.source_file: folder.copy_rows()[file.relative][2] for file in folder.surveyed}
    copies = cold_copies_of(folder.target_folder, folder.surveyed, pins, require_before_next_window)
    if copies.refusal_by_source_file:
        return list(copies.refusal_by_source_file.values()), copies.reused_count
    recreated_empty_directories(folder, require_before_next_window)
    if folder.manifest is None:
        listing_bytes = canonical_json_bytes({'schemaVersion': RELOCATED_FILES_LISTING_SCHEMA_VERSION, 'sourceFolder': folder.source_folder.as_posix(),
                                              'files': [[file.relative, file.byte_count, copies.sha256_by_source_file[file.source_file],
                                                         file.modification_time_ns] for file in folder.surveyed],
                                              'emptyDirectories': folder.empty_directories})
        require_before_next_window()
        require_cold_free_bytes_before_writing(folder.target_folder, len(listing_bytes))
        write_durable_bytes(folder.target_folder / RELOCATED_FILES_LISTING_NAME, listing_bytes)
    else:
        target_manifest = {**folder.manifest, 'coldFolder': folder.target_folder.as_posix()}
        write_cold_manifest_and_pointer(folder.target_folder, folder.pointer_path, canonical_json_bytes(target_manifest), require_before_next_window)
    require_before_next_window()
    marker.unlink()
    return [], copies.reused_count


def batches_safe_to_remove(folder, require_before_next_window):
    rows, cold_copy_refusals = removal_rows(folder), {}
    for start in range(0, len(folder.surveyed), NAMES_REMOVED_PER_BATCH):
        yield names_safe_to_remove(folder, folder.surveyed[start:start + NAMES_REMOVED_PER_BATCH], rows, cold_copy_refusals, require_before_next_window)


def names_safe_to_remove(folder, files, rows, cold_copy_refusals, require_before_next_window):
    removable, refusals = [], []
    for file in files:
        target = folder.target_folder / file.relative
        if target.exists() and os.path.samefile(file.path, target):
            refusals.append(f'{file.path} is the same file as its copy {target}, so it stays')
            continue
        refusal = removal_refusal_of_a_name(file, rows[file.relative], folder.target_folder, cold_copy_refusals, require_before_next_window)
        if refusal is None:
            removable.append(file)
        else:
            refusals.append(refusal)
    return removable, refusals


def removable_source_metadata(folder):
    manifest_path = folder.source_metadata.get(COLD_MANIFEST_NAME)
    if manifest_path is not None and sha256_of_file_from_disk(manifest_path) != folder.source_manifest_sha256:
        return [], [f'{manifest_path} differs from the manifest this relocation verified, so it stays']
    listing_path = folder.source_metadata.get(RELOCATED_FILES_LISTING_NAME)
    if listing_path is not None and not earlier_listing_matches_this_one(folder, listing_path):
        return [], [f'{listing_path} lists other names, sizes or hashes than {folder.target_folder / RELOCATED_FILES_LISTING_NAME}, so it stays: '
                    f'every file of the folder is verified on the target, so the owner can compare the two listings and delete it by hand']
    return [surveyed_file(path.name, path) for path in (listing_path, manifest_path) if path is not None], []


def removed_source_folder(folder, removable_batches, require_before_next_window):
    refusals = []
    for removable, batch_refusals in removable_batches:
        _, removal_refusals = remove_name_groups([[file] for file in removable], require_before_next_window)
        refusals += batch_refusals + [refusal['reason'] for refusal in removal_refusals]
    if not refusals:
        removable_metadata, refusals = removable_source_metadata(folder)
        _, metadata_refusals = remove_name_groups([[file] for file in removable_metadata], require_before_next_window)
        refusals += [refusal['reason'] for refusal in metadata_refusals]
    remove_emptied_directories(folder.source_directories, require_before_next_window)
    return refusals


def relocated_folder_result(folder, require_before_next_window):
    reused_copies = 0
    if folder.state == TO_COPY:
        copy_refusals, reused_copies = copied_and_committed(folder, require_before_next_window)
        if copy_refusals:
            return {'folder': folder.relative, 'state': 'refused', 'problems': copy_refusals[:REPORTED_PROBLEM_COUNT], 'problemCount': len(copy_refusals)}
        refusals = removed_source_folder(folder, [(folder.surveyed, [])], require_before_next_window)
    elif folder.state == REMOVAL_PENDING:
        removed_target_leftovers(folder, require_before_next_window)
        recreated_empty_directories(folder, require_before_next_window)
        require_before_next_window()
        (folder.target_folder / RELOCATION_IN_PROGRESS_NAME).unlink(missing_ok=True)
        refusals = removed_source_folder(folder, batches_safe_to_remove(folder, require_before_next_window), require_before_next_window)
    else:
        return folder_report(folder)
    return {'folder': folder.relative, 'state': RELOCATED if not folder.source_folder.exists() else 'source names left',
            'reusedCopies': reused_copies, 'sourceNamesLeft': refusals[:REPORTED_PROBLEM_COUNT], 'sourceNamesLeftCount': len(refusals)}


def relocate_cold_root(source_root, target_root, pointer_paths, folders_without_manifest=()):
    source_root, target_root = relocation_roots(source_root, target_root)
    require_before_next_window = guard_of_both_drives(source_root, target_root, 'cold root relocation')
    require_unredirected_roots(source_root, target_root)
    folders, report = surveyed_relocation(source_root, target_root, pointer_paths, folders_without_manifest, require_before_next_window)
    problems = [problem for folder in folders for problem in folder.problems]
    if problems:
        raise ColdArtifactsError(f'the relocation is refused before any copy, {len(problems)} problems: '
                                 f'{"; ".join(problems[:REPORTED_PROBLEM_COUNT])}')
    require_before_next_window()
    require_cold_free_bytes(target_root, report['bytesToCopy'] - report['freeSpace']['bytesAlreadyOnColdRoot'])
    results = [relocated_folder_result(folder, require_before_next_window) for folder in folders]
    require_before_next_window()
    if source_root.is_dir():
        remove_emptied_folders([*filter(Path.is_dir, source_root.iterdir()), source_root])
    return {**report, 'results': results}


def main(argv=None):
    parser = argparse.ArgumentParser(description=RELOCATION_DESCRIPTION)
    parser.add_argument('--from', dest='source_root', type=Path, required=True)
    parser.add_argument('--to', dest='target_root', type=Path, required=True)
    parser.add_argument('--pointer', dest='pointer_paths', type=Path, action='append', default=[])
    parser.add_argument('--folder-without-manifest', dest='folders_without_manifest', action='append', default=[], metavar='CHECKOUT/FOLDER')
    parser.add_argument('--plan', action='store_true')
    arguments = parser.parse_args(argv)
    try:
        run_at_below_normal_priority()
        relocation = planned_relocation if arguments.plan else relocate_cold_root
        report = relocation(arguments.source_root, arguments.target_root, arguments.pointer_paths, arguments.folders_without_manifest)
    except (ValueError, OSError) as error:
        print(f'Cold root relocation refused: {error}', file=sys.stderr)
        return 1
    print(json.dumps(report, indent=1, sort_keys=True))
    if arguments.plan:
        return 1 if any(folder['problemCount'] for folder in report['folders']) else 0
    return 0 if all(result['state'] == RELOCATED for result in report['results']) else 1


if __name__ == '__main__':
    sys.exit(main())
