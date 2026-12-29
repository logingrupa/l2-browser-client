from __future__ import annotations

import json
import os
from pathlib import Path
from typing import NamedTuple

from native_store.canonical_json import canonical_json_bytes
from native_store.cold_file_moves import (ColdArtifactsError, first_name_by_source_file, names_by_source_file, require_cold_free_bytes,
                                          unused_cold_folder_name)
from native_store.cold_move_schedule import ColdMoveStoppedForWindowError
from native_store.durable_cold_copies import (copies_that_read_back_otherwise, copy_with_verified_sha256, flush_directory, flush_folders_of,
                                             require_copies_on_disk, reusable_cold_copy_sha256, sha256_of_file_from_disk, write_durable_bytes)
from native_store.grouped_name_removal import remove_name_groups
from native_store.hard_link_name_limit import linked_unless_at_the_name_limit
from native_store.hard_link_names import hard_link_paths
from native_store.verified_file_writes import sha256_of_file

COLD_MANIFEST_NAME = 'cold-manifest.json'
RESTORED_COLD_MANIFEST_NAME = 'cold-manifest.restored.json'
RELOCATED_FILES_LISTING_NAME = 'relocated-files.json'
RELOCATION_IN_PROGRESS_NAME = 'relocation-in-progress.json'
RELOCATION_MARKER_NAMES = (RELOCATED_FILES_LISTING_NAME, RELOCATION_IN_PROGRESS_NAME)
FINISHED_OR_FOREIGN_FOLDER_MARKER_NAMES = (COLD_MANIFEST_NAME, RESTORED_COLD_MANIFEST_NAME, *RELOCATION_MARKER_NAMES)
TEMPORARY_FILE_SUFFIX = '.tmp'
COLD_MANIFEST_SCHEMA_VERSION = 3
COLD_MANIFEST_ROW_FIELD_COUNT = 7
COLD_ARTIFACTS_MOVE_KIND = 'cold-artifacts'
LANE_HISTORY_MOVE_KIND = 'lane-history'
SERVED_PRUNE_MOVE_KIND = 'served-prune'
REPORTED_PROBLEM_COUNT = 10


def names_outside_the_move(file, moved_names):
    return [link.as_posix() for link in hard_link_paths(file.path) if os.path.normcase(str(link)) not in moved_names]


class ColdCopies(NamedTuple):
    sha256_by_source_file: dict
    refusal_by_source_file: dict
    reused_count: int


def require_cold_free_bytes_before_writing(cold_folder, byte_count):
    try:
        require_cold_free_bytes(cold_folder, byte_count)
    except ColdArtifactsError as error:
        raise ColdArtifactsError(f'{error}; the move stopped before writing more to the cold root, nothing was removed, and the copies made so far '
                                 f'stay in {cold_folder}') from error


def cold_copies_of(cold_folder, files, pinned_sha256_by_source_file, require_before_next_window):
    require_before_next_window()
    cold_folder.mkdir(parents=True, exist_ok=True)
    first_names = first_name_by_source_file(files)
    sha256_by_source_file, refusal_by_source_file, copied_now, reused_copies = {}, {}, {}, []
    for file in files:
        if first_names[file.source_file] != file.relative:
            continue
        cold_copy, pinned_sha256 = cold_folder / file.relative, pinned_sha256_by_source_file.get(file.source_file)
        require_before_next_window()
        try:
            reused_sha256 = reusable_cold_copy_sha256(file.path, cold_copy, pinned_sha256, file.byte_count)
        except (ValueError, OSError) as error:
            refusal_by_source_file[file.source_file] = str(error)
            continue
        if reused_sha256 is not None:
            sha256_by_source_file[file.source_file] = reused_sha256
            reused_copies.append(cold_copy)
            continue
        require_before_next_window()
        require_cold_free_bytes_before_writing(cold_folder, file.byte_count)
        try:
            sha256_by_source_file[file.source_file] = copy_with_verified_sha256(file.path, cold_copy, file.modification_time_ns, pinned_sha256,
                                                                                file.byte_count)
            copied_now[cold_copy] = file.source_file
        except (ValueError, OSError) as error:
            refusal_by_source_file[file.source_file] = str(error)
    flush_folders_of(reused_copies, require_before_next_window)
    read_back_refusals = copies_that_read_back_otherwise({cold_copy: sha256_by_source_file[source_file] for cold_copy, source_file in copied_now.items()},
                                                         require_before_next_window)
    for cold_copy, refusal in read_back_refusals.items():
        refusal_by_source_file[copied_now[cold_copy]] = refusal
    return ColdCopies(sha256_by_source_file, refusal_by_source_file, len(reused_copies))


def groups_refused_by_copies(groups, refusal_by_source_file):
    refused_source_files, refused_indexes = dict(refusal_by_source_file), {}
    while True:
        newly_refused = {index: next(refused_source_files[file.source_file] for file in group if file.source_file in refused_source_files)
                         for index, group in enumerate(groups)
                         if index not in refused_indexes and any(file.source_file in refused_source_files for file in group)}
        if not newly_refused:
            return refused_indexes
        refused_indexes.update(newly_refused)
        for index, reason in newly_refused.items():
            for file in groups[index]:
                refused_source_files.setdefault(file.source_file, f'a name of its file sits in a refused group: {reason}')


def cold_manifest_rows(files, sha256_by_source_file):
    first_names, name_counts = first_name_by_source_file(files), names_by_source_file(files)
    moved_names = {os.path.normcase(str(file.path)) for file in files}
    rows = []
    for file in files:
        first_name = first_names[file.source_file]
        other_names = names_outside_the_move(file, moved_names) if first_name == file.relative and name_counts[file.source_file] < file.link_count else []
        rows.append([file.relative, file.byte_count, sha256_by_source_file[file.source_file], file.modification_time_ns,
                     None if first_name == file.relative else first_name, file.link_count, other_names])
    return rows


def relocation_marker_in(cold_folder):
    return next((cold_folder / name for name in RELOCATION_MARKER_NAMES if (cold_folder / name).exists()), None)


def require_cold_folder_not_relocated(cold_folder):
    marker = relocation_marker_in(cold_folder)
    if marker is not None:
        raise ColdArtifactsError(f'{cold_folder} holds {marker.name}, so it belongs to a cold root relocation and no cold move writes into it')
    return cold_folder


def reserved_name_of(name):
    lower_name = name.lower()
    return next((reserved for reserved in FINISHED_OR_FOREIGN_FOLDER_MARKER_NAMES
                 if lower_name == reserved or (lower_name.startswith(reserved + '.') and lower_name.endswith(TEMPORARY_FILE_SUFFIX))), None)


def require_no_reserved_names(files):
    reserved_parts = {part for part in {part for file in files for part in file.relative.split('/')} if reserved_name_of(part) is not None}
    if not reserved_parts:
        return
    refused = [file for file in files if not reserved_parts.isdisjoint(file.relative.split('/'))]
    reserved_name = next(reserved_name_of(part) for part in refused[0].relative.split('/') if part in reserved_parts)
    raise ColdArtifactsError(f'{refused[0].path} carries the name {reserved_name} that cold folders keep for their own files ({len(refused)} such files); '
                             f'rename it first')


def unfinished_cold_folders(cold_checkout_folder, prefix, pointer_folder):
    return sorted(folder for folder in (cold_checkout_folder.glob(prefix + '*') if cold_checkout_folder.is_dir() else [])
                  if folder.is_dir() and not any((folder / marker_name).exists() for marker_name in FINISHED_OR_FOREIGN_FOLDER_MARKER_NAMES)
                  and not (pointer_folder / (folder.name + '.json')).exists())


def cold_folder_to_resume(cold_checkout_folder, prefix, pointer_folder):
    unfinished = unfinished_cold_folders(cold_checkout_folder, prefix, pointer_folder)
    if len(unfinished) > 1:
        raise ColdArtifactsError(f'more than one unfinished cold move waits to be resumed: {", ".join(folder.as_posix() for folder in unfinished)}')
    return unfinished[0] if unfinished else None


def cold_folder_to_resume_or_start(cold_checkout_folder, prefix, pointer_folder, date_text):
    unfinished = cold_folder_to_resume(cold_checkout_folder, prefix, pointer_folder)
    if unfinished is not None:
        return unfinished, True
    return cold_checkout_folder / unused_cold_folder_name(prefix, cold_checkout_folder, pointer_folder, date_text), False


def bytes_already_in_cold_folder(cold_folder, files, require_before_next_window):
    require_before_next_window()
    if cold_folder is None or not cold_folder.is_dir():
        return 0
    first_names, bytes_already_copied = first_name_by_source_file(files), 0
    for file in files:
        if first_names[file.source_file] != file.relative:
            continue
        require_before_next_window()
        cold_copy = cold_folder / file.relative
        if cold_copy.is_file() and cold_copy.stat().st_size == file.byte_count:
            bytes_already_copied += file.byte_count
    return bytes_already_copied


def move_files_to_cold_folder(move_kind, source_folder, cold_folder, pointer_path, groups, pinned_sha256_by_source_file, require_sources_unchanged,
                              require_before_next_window, removal_stop_advice):
    files = [file for group in groups for file in group]
    require_no_reserved_names(files)
    copies = cold_copies_of(cold_folder, files, pinned_sha256_by_source_file, require_before_next_window)
    refused_indexes = groups_refused_by_copies(groups, copies.refusal_by_source_file)
    moving_groups = [group for index, group in enumerate(groups) if index not in refused_indexes]
    try:
        require_sources_unchanged()
    except (ValueError, OSError) as error:
        raise ColdArtifactsError(f'{error}; nothing was removed, and the copies made so far stay in {cold_folder}') from error
    manifest_bytes = canonical_json_bytes({'schemaVersion': COLD_MANIFEST_SCHEMA_VERSION, 'moveKind': move_kind, 'sourceFolder': Path(source_folder).as_posix(),
                                           'coldFolder': cold_folder.as_posix(),
                                           'files': cold_manifest_rows([file for group in moving_groups for file in group], copies.sha256_by_source_file)})
    write_cold_manifest_and_pointer(cold_folder, pointer_path, manifest_bytes, require_before_next_window)
    try:
        removed_groups, removal_refusals = remove_name_groups(moving_groups, require_before_next_window)
    except ColdMoveStoppedForWindowError as error:
        raise ColdMoveStoppedForWindowError(f'{error}. The manifest {pointer_path} already lists every name of this move: the names removed so far '
                                            f'restore from it, and {removal_stop_advice}') from error
    copy_refusals = [{'names': [file.relative for file in groups[index]], 'reason': reason} for index, reason in sorted(refused_indexes.items())]
    return removed_groups, copy_refusals + removal_refusals, copies.reused_count


def write_cold_manifest_and_pointer(cold_folder, pointer_path, manifest_bytes, require_before_next_window):
    require_before_next_window()
    require_cold_free_bytes_before_writing(cold_folder, len(manifest_bytes))
    (cold_folder / RESTORED_COLD_MANIFEST_NAME).unlink(missing_ok=True)
    write_durable_bytes(cold_folder / COLD_MANIFEST_NAME, manifest_bytes)
    write_durable_bytes(pointer_path, manifest_bytes)


def read_cold_manifest(pointer_path, move_kind):
    return read_cold_manifest_and_bytes(pointer_path, (move_kind,))[0]


def read_cold_manifest_and_bytes(pointer_path, move_kinds):
    try:
        manifest_bytes = Path(pointer_path).read_bytes()
        manifest = json.loads(manifest_bytes)
    except (OSError, ValueError) as error:
        raise ColdArtifactsError(f'cold manifest pointer is unreadable: {pointer_path}: {error}') from error
    if not (isinstance(manifest, dict) and manifest.get('schemaVersion') == COLD_MANIFEST_SCHEMA_VERSION
            and isinstance(manifest.get('files'), list) and isinstance(manifest.get('sourceFolder'), str)
            and isinstance(manifest.get('coldFolder'), str)
            and all(isinstance(row, list) and len(row) == COLD_MANIFEST_ROW_FIELD_COUNT for row in manifest['files'])):
        raise ColdArtifactsError(f'cold manifest pointer is not a schemaVersion {COLD_MANIFEST_SCHEMA_VERSION} cold manifest: {pointer_path}')
    if manifest.get('moveKind') not in move_kinds:
        raise ColdArtifactsError(f'{pointer_path} records a {manifest.get("moveKind")} move, not a {" or ".join(move_kinds)} move; restore it with its '
                                 f'own tool')
    return manifest, manifest_bytes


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


def list_cold_restore_problems(folder, cold_folder, rows, require_before_next_window):
    problems = []
    for relative, byte_count, sha256, _, linked_to, _, _ in rows:
        require_before_next_window()
        destination = folder / relative
        if destination.exists() and sha256_of_file(destination) != sha256:
            problems.append(f'{destination} holds other bytes')
        cold_copy = cold_folder / relative
        if linked_to is None and not destination.exists() and not (cold_copy.is_file() and cold_copy.stat().st_size == byte_count):
            problems.append(f'{cold_copy} is missing or has another size')
    return problems


def existing_link_source(candidates, byte_count, sha256):
    for candidate in map(Path, candidates):
        if candidate.is_file() and candidate.stat().st_size == byte_count and sha256_of_file(candidate) == sha256:
            return candidate
    return None


def linked_names_by_first_name(folder, rows):
    linked_names = {}
    for relative, _, _, _, linked_to, _, _ in rows:
        if linked_to is not None:
            linked_names.setdefault(linked_to, []).append(folder / relative)
    return linked_names


def run_cold_folder_restore(pointer_path, move_kind, require_before_next_window):
    manifest = read_cold_manifest(pointer_path, move_kind)
    folder, cold_folder, rows = Path(manifest['sourceFolder']), Path(manifest['coldFolder']), manifest['files']
    problems = list_cold_restore_problems(folder, cold_folder, rows, require_before_next_window)
    if problems:
        listed = '; '.join(problems[:REPORTED_PROBLEM_COUNT])
        raise ColdArtifactsError(f'{len(problems)} manifest rows cannot be restored, so nothing was restored: {listed}')
    restored, relinked_to_existing_names, linked_names = 0, 0, linked_names_by_first_name(folder, rows)
    copies_at_the_name_limit = {}
    for relative, byte_count, sha256, modification_time_ns, linked_to, _, other_names in sorted(rows, key=lambda row: row[4] is not None):
        destination = folder / relative
        if destination.exists():
            continue
        require_before_next_window()
        destination.parent.mkdir(parents=True, exist_ok=True)
        link_source = (folder / linked_to if linked_to is not None
                       else existing_link_source([*linked_names.get(relative, []), *other_names], byte_count, sha256))
        if link_source is None:
            copy_with_verified_sha256(cold_folder / relative, destination, modification_time_ns, sha256, byte_count)
        elif linked_unless_at_the_name_limit(link_source, destination):
            relinked_to_existing_names += linked_to is None
        else:
            copy_with_verified_sha256(link_source, destination, modification_time_ns, sha256, byte_count)
            copies_at_the_name_limit[destination] = sha256
        restored += 1
    for restored_folder in sorted({(folder / row[0]).parent for row in rows}, key=lambda path: len(path.parts), reverse=True):
        flush_directory(restored_folder)
    require_copies_on_disk({**{folder / row[0]: row[2] for row in rows if row[4] is None}, **copies_at_the_name_limit}, require_before_next_window)
    require_before_next_window()
    if (cold_folder / COLD_MANIFEST_NAME).is_file():
        os.replace(cold_folder / COLD_MANIFEST_NAME, cold_folder / RESTORED_COLD_MANIFEST_NAME)
        flush_directory(cold_folder)
    Path(pointer_path).unlink()
    return {'folder': folder.as_posix(), 'restoredNames': restored, 'relinkedToExistingNames': relinked_to_existing_names,
            'copiedAtTheNameLimit': len(copies_at_the_name_limit), 'coldFolder': cold_folder.as_posix()}
