from __future__ import annotations

import json
import os
from pathlib import Path

from native_store.canonical_json import canonical_json_bytes
from native_store.cold_file_moves import ColdArtifactsError, first_name_by_source_file, names_by_source_file
from native_store.durable_cold_copies import copy_with_verified_sha256, flush_directory, require_copies_on_disk, write_durable_bytes
from native_store.grouped_name_removal import remove_name_groups
from native_store.hard_link_names import hard_link_paths
from native_store.verified_file_writes import sha256_of_file

COLD_MANIFEST_NAME = 'cold-manifest.json'
COLD_MANIFEST_SCHEMA_VERSION = 3
COLD_MANIFEST_ROW_FIELD_COUNT = 7
COLD_ARTIFACTS_MOVE_KIND = 'cold-artifacts'
LANE_HISTORY_MOVE_KIND = 'lane-history'
SERVED_PRUNE_MOVE_KIND = 'served-prune'
REPORTED_RESTORE_PROBLEM_COUNT = 10


def names_outside_the_move(file, moved_names):
    return [link.as_posix() for link in hard_link_paths(file.path) if os.path.normcase(str(link)) not in moved_names]


def copied_rows(cold_folder, files, pinned_sha256_by_source_file):
    if cold_folder.exists():
        raise ColdArtifactsError(f'a cold copy of this folder already exists: {cold_folder}')
    cold_folder.mkdir(parents=True)
    first_names, name_counts = first_name_by_source_file(files), names_by_source_file(files)
    moved_names = {os.path.normcase(str(file.path)) for file in files}
    rows, sha256_by_first_name = [], {}
    for file in files:
        first_name = first_names[file.source_file]
        if first_name == file.relative:
            sha256_by_first_name[file.relative] = copy_with_verified_sha256(file.path, cold_folder / file.relative, file.modification_time_ns,
                                                                            pinned_sha256_by_source_file.get(file.source_file))
        other_names = names_outside_the_move(file, moved_names) if first_name == file.relative and name_counts[file.source_file] < file.link_count else []
        rows.append([file.relative, file.byte_count, sha256_by_first_name[first_name], file.modification_time_ns,
                     None if first_name == file.relative else first_name, file.link_count, other_names])
    return rows


def move_files_to_cold_folder(move_kind, source_folder, cold_folder, pointer_path, groups, pinned_sha256_by_source_file, require_sources_unchanged):
    files = [file for group in groups for file in group]
    try:
        rows = copied_rows(cold_folder, files, pinned_sha256_by_source_file)
        require_copies_on_disk({cold_folder / row[0]: row[2] for row in rows if row[4] is None})
        require_sources_unchanged()
    except (ValueError, OSError) as error:
        raise ColdArtifactsError(f'{error}; nothing was removed, and the copies made so far stay in {cold_folder}') from error
    manifest_bytes = canonical_json_bytes({'schemaVersion': COLD_MANIFEST_SCHEMA_VERSION, 'moveKind': move_kind, 'sourceFolder': Path(source_folder).as_posix(),
                                           'coldFolder': cold_folder.as_posix(), 'files': rows})
    write_durable_bytes(cold_folder / COLD_MANIFEST_NAME, manifest_bytes)
    write_durable_bytes(pointer_path, manifest_bytes)
    return remove_name_groups(groups)


def read_cold_manifest(pointer_path, move_kind):
    try:
        manifest = json.loads(Path(pointer_path).read_bytes())
    except (OSError, ValueError) as error:
        raise ColdArtifactsError(f'cold manifest pointer is unreadable: {pointer_path}: {error}') from error
    if not (isinstance(manifest, dict) and manifest.get('schemaVersion') == COLD_MANIFEST_SCHEMA_VERSION
            and isinstance(manifest.get('files'), list) and isinstance(manifest.get('sourceFolder'), str)
            and isinstance(manifest.get('coldFolder'), str)
            and all(isinstance(row, list) and len(row) == COLD_MANIFEST_ROW_FIELD_COUNT for row in manifest['files'])):
        raise ColdArtifactsError(f'cold manifest pointer is not a schemaVersion {COLD_MANIFEST_SCHEMA_VERSION} cold manifest: {pointer_path}')
    if manifest.get('moveKind') != move_kind:
        raise ColdArtifactsError(f'{pointer_path} records a {manifest.get("moveKind")} move, not a {move_kind} move; restore it with its own tool')
    return manifest


def list_cold_restore_problems(folder, cold_folder, rows):
    problems = []
    for relative, byte_count, sha256, _, linked_to, _, _ in rows:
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


def run_cold_folder_restore(pointer_path, move_kind):
    manifest = read_cold_manifest(pointer_path, move_kind)
    folder, cold_folder, rows = Path(manifest['sourceFolder']), Path(manifest['coldFolder']), manifest['files']
    problems = list_cold_restore_problems(folder, cold_folder, rows)
    if problems:
        listed = '; '.join(problems[:REPORTED_RESTORE_PROBLEM_COUNT])
        raise ColdArtifactsError(f'{len(problems)} manifest rows cannot be restored, so nothing was restored: {listed}')
    restored, relinked_to_existing_names, linked_names, copied_sha256_by_destination = 0, 0, linked_names_by_first_name(folder, rows), {}
    for relative, byte_count, sha256, modification_time_ns, linked_to, _, other_names in sorted(rows, key=lambda row: row[4] is not None):
        destination = folder / relative
        if destination.exists():
            continue
        destination.parent.mkdir(parents=True, exist_ok=True)
        link_source = (folder / linked_to if linked_to is not None
                       else existing_link_source([*linked_names.get(relative, []), *other_names], byte_count, sha256))
        if link_source is None:
            copy_with_verified_sha256(cold_folder / relative, destination, modification_time_ns, sha256)
            copied_sha256_by_destination[destination] = sha256
        else:
            os.link(link_source, destination)
            relinked_to_existing_names += linked_to is None
        restored += 1
    for restored_folder in sorted({(folder / row[0]).parent for row in rows}, key=lambda path: len(path.parts), reverse=True):
        flush_directory(restored_folder)
    require_copies_on_disk(copied_sha256_by_destination)
    Path(pointer_path).unlink()
    return {'folder': folder.as_posix(), 'restoredNames': restored, 'relinkedToExistingNames': relinked_to_existing_names,
            'coldFolder': cold_folder.as_posix()}
