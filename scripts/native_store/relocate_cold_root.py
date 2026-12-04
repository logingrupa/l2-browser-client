from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import shutil
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS_ROOT))

from native_store.canonical_json import canonical_json_bytes
from native_store.cold_file_moves import (ColdArtifactsError, cold_root_free_bytes_floor, folder_file_paths, remove_emptied_folders,
                                          require_cold_free_bytes, require_cold_root_on_an_ssd)
from native_store.cold_move_manifest import (COLD_ARTIFACTS_MOVE_KIND, COLD_MANIFEST_NAME, LANE_HISTORY_MOVE_KIND, RESTORED_COLD_MANIFEST_NAME,
                                             SERVED_PRUNE_MOVE_KIND, require_cold_manifest)
from native_store.cold_move_schedule import start_cold_move_window_guard
from native_store.durable_cold_copies import (DurableCopyError, copies_that_read_back_otherwise, copy_with_expected_sha256, sha256_of_file_from_disk,
                                             write_durable_bytes)
from native_store.unit_ledger import nearest_existing_ancestor, run_at_below_normal_priority
from native_store.verified_file_writes import sha256_hex

RELOCATION_DESCRIPTION = ('Move every cold folder of a cold root (<root>/<checkout>/<folder>) to a cold root on the SSD D: or E:. A folder a --pointer '
                          'names is copied row by row and each copy must hash to its manifest SHA-256; any other folder (no manifest) is hashed '
                          'from disk before its copy and gets a relocated-files.json listing. Every copy is fsynced and re-read from disk. Then the '
                          'manifest and its pointer are rewritten durably with the new cold folder, and only then are the verified source names '
                          'removed. A re-run reuses the copies that read back right and finishes an interrupted removal. --plan writes nothing.')
RELOCATED_FILES_LISTING_NAME = 'relocated-files.json'
RELOCATED_FILES_LISTING_SCHEMA_VERSION = 1
COLD_MOVE_KINDS = (COLD_ARTIFACTS_MOVE_KIND, LANE_HISTORY_MOVE_KIND, SERVED_PRUNE_MOVE_KIND)
REPORTED_PROBLEM_COUNT = 10


class RelocatedFolder:
    def __init__(self, relative, source_folder, target_folder, pointer_path=None, manifest=None, pointer_bytes=None):
        self.relative, self.source_folder, self.target_folder = relative, source_folder, target_folder
        self.pointer_path, self.manifest, self.pointer_bytes, self.source_paths = pointer_path, manifest, pointer_bytes, []


def read_pointer(pointer_path):
    try:
        pointer_bytes = Path(pointer_path).read_bytes()
        manifest = json.loads(pointer_bytes)
    except (OSError, ValueError) as error:
        raise ColdArtifactsError(f'cold manifest pointer is unreadable: {pointer_path}: {error}') from error
    move_kind = manifest.get('moveKind') if isinstance(manifest, dict) else None
    if move_kind not in COLD_MOVE_KINDS:
        raise ColdArtifactsError(f'{pointer_path} records no known cold move kind: {move_kind!r}')
    require_cold_manifest(manifest, pointer_path, move_kind)
    if canonical_json_bytes(manifest) != pointer_bytes:
        raise ColdArtifactsError(f'{pointer_path} is not the canonical JSON of its manifest, so its rewrite could change more than its cold folder')
    return manifest, pointer_bytes


def relative_under(path, root):
    try:
        relative = Path(path).absolute().relative_to(root)
    except ValueError:
        return None
    return relative.as_posix() if len(relative.parts) == 2 else None


def require_separate_roots(source_root, target_root):
    if source_root == target_root or source_root in target_root.parents or target_root in source_root.parents:
        raise ColdArtifactsError(f'the cold roots {source_root} and {target_root} overlap')


def folders_to_relocate(source_root, target_root, pointer_paths):
    folders, pointed_relatives = {}, set()
    for pointer_path in pointer_paths:
        manifest, pointer_bytes = read_pointer(pointer_path)
        relative = relative_under(manifest['coldFolder'], source_root) or relative_under(manifest['coldFolder'], target_root)
        if relative is None:
            raise ColdArtifactsError(f'{pointer_path} names {manifest["coldFolder"]}, a folder of neither {source_root} nor {target_root}')
        pointed_relatives.add(relative)
        folders[relative] = RelocatedFolder(relative, source_root / relative, target_root / relative, Path(pointer_path).absolute(), manifest,
                                            pointer_bytes)
    for checkout_folder in sorted(source_root.iterdir()) if source_root.is_dir() else []:
        for folder in sorted(checkout_folder.iterdir()) if checkout_folder.is_dir() else [checkout_folder]:
            relative = folder.relative_to(source_root).as_posix()
            if not folder.is_dir():
                raise ColdArtifactsError(f'{folder} is not a cold folder at <root>/<checkout>/<folder>, so the relocation leaves nothing behind unasked')
            if relative in pointed_relatives:
                continue
            if (folder / COLD_MANIFEST_NAME).exists() or (folder / RESTORED_COLD_MANIFEST_NAME).exists():
                raise ColdArtifactsError(f'{folder} holds a cold manifest but no --pointer names it; pass its pointer so it is rewritten too')
            folders[relative] = RelocatedFolder(relative, folder, target_root / relative)
    return [folders[relative] for relative in sorted(folders)]


def copy_is_already_on_target(target, byte_count, sha256):
    return target.is_file() and target.stat().st_size == byte_count and sha256_of_file_from_disk(target) == sha256


def manifest_copy_rows(folder):
    return [(row[0], row[1], row[2], row[3]) for row in folder.manifest['files'] if row[4] is None]


def problems_of_manifest_folder(folder):
    expected = {relative: byte_count for relative, byte_count, _, _ in manifest_copy_rows(folder)}
    expected[COLD_MANIFEST_NAME] = None
    found = {path.relative_to(folder.source_folder).as_posix(): path for path in folder.source_paths}
    problems = [f'{folder.source_folder / relative} is not in its manifest' for relative in sorted(set(found) - set(expected))]
    problems += [f'{folder.source_folder / relative} is missing' for relative in sorted(set(expected) - set(found))]
    problems += [f'{found[relative]} holds {found[relative].stat().st_size} bytes, not {byte_count}' for relative, byte_count in expected.items()
                 if byte_count is not None and relative in found and found[relative].stat().st_size != byte_count]
    return problems


def source_manifest_problems(folder):
    source_manifest = folder.source_folder / COLD_MANIFEST_NAME
    if sha256_of_file_from_disk(source_manifest) != sha256_hex(folder.pointer_bytes):
        return [f'{source_manifest} differs from its pointer {folder.pointer_path}']
    return []


def copied_rows(folder, require_before_next_window):
    copies, reused, problems, rows = {}, 0, [], []
    planned = (manifest_copy_rows(folder) if folder.manifest is not None else
               [(path.relative_to(folder.source_folder).as_posix(), None, None, None) for path in folder.source_paths])
    for relative, byte_count, sha256, modification_time_ns in planned:
        require_before_next_window()
        source, target = folder.source_folder / relative, folder.target_folder / relative
        try:
            if sha256 is None:
                status = source.stat()
                byte_count, sha256, modification_time_ns = status.st_size, sha256_of_file_from_disk(source), status.st_mtime_ns
            rows.append([relative, byte_count, sha256, modification_time_ns])
            if copy_is_already_on_target(target, byte_count, sha256):
                reused += 1
                continue
        except OSError as error:
            problems.append(str(error))
            continue
        require_cold_free_bytes(folder.target_folder, byte_count)
        try:
            copies[target] = copy_with_expected_sha256(source, target, modification_time_ns, sha256, byte_count)
        except (DurableCopyError, OSError) as error:
            problems.append(str(error))
    problems += copies_that_read_back_otherwise(copies, require_before_next_window).values()
    return rows, reused, problems


def commit_relocated_folder(folder, rows, require_before_next_window):
    if folder.manifest is None:
        listing = canonical_json_bytes({'schemaVersion': RELOCATED_FILES_LISTING_SCHEMA_VERSION, 'sourceFolder': folder.source_folder.as_posix(),
                                        'files': rows})
        require_before_next_window()
        require_cold_free_bytes(folder.target_folder, len(listing))
        write_durable_bytes(folder.target_folder / RELOCATED_FILES_LISTING_NAME, listing)
        return
    manifest_bytes = canonical_json_bytes({**folder.manifest, 'coldFolder': folder.target_folder.as_posix()})
    require_before_next_window()
    require_cold_free_bytes(folder.target_folder, len(manifest_bytes))
    write_durable_bytes(folder.target_folder / COLD_MANIFEST_NAME, manifest_bytes)
    write_durable_bytes(folder.pointer_path, manifest_bytes)
    folder.manifest, folder.pointer_bytes = {**folder.manifest, 'coldFolder': folder.target_folder.as_posix()}, manifest_bytes


def verified_names_of_a_committed_folder(folder):
    if folder.manifest is None:
        listing = json.loads((folder.target_folder / RELOCATED_FILES_LISTING_NAME).read_bytes())
        return {row[0]: row[1] for row in listing['files']}
    return {relative: byte_count for relative, byte_count, _, _ in manifest_copy_rows(folder)}


def folder_is_committed(folder):
    if folder.manifest is None:
        return (folder.target_folder / RELOCATED_FILES_LISTING_NAME).is_file()
    if Path(folder.manifest['coldFolder']) != folder.target_folder:
        return False
    target_manifest = folder.target_folder / COLD_MANIFEST_NAME
    return target_manifest.is_file() and sha256_of_file_from_disk(target_manifest) == sha256_hex(folder.pointer_bytes)


def remove_verified_source_names(folder):
    verified_names, left = verified_names_of_a_committed_folder(folder), []
    for path in folder.source_paths:
        relative = path.relative_to(folder.source_folder).as_posix()
        if verified_names.get(relative) == path.stat().st_size or (relative == COLD_MANIFEST_NAME and folder.manifest is not None):
            path.unlink()
        else:
            left.append(path.as_posix())
    remove_emptied_folders(Path(directory) for directory, _, _ in os.walk(folder.source_folder))
    return left


def planned_relocation(source_root, target_root, pointer_paths):
    source_root, target_root = Path(source_root).absolute(), require_cold_root_on_an_ssd(target_root)
    require_separate_roots(source_root, target_root)
    folders, report, bytes_to_copy = folders_to_relocate(source_root, target_root, pointer_paths), [], 0
    for folder in folders:
        committed = folder.source_folder.is_dir() and folder_is_committed(folder)
        folder.source_paths = list(folder_file_paths(folder.source_folder)) if folder.source_folder.is_dir() else []
        problems = [] if committed or not folder.source_folder.is_dir() else (
            problems_of_manifest_folder(folder) + source_manifest_problems(folder) if folder.manifest is not None else [])
        folder_bytes = sum(path.stat().st_size for path in folder.source_paths)
        bytes_to_copy += 0 if committed else folder_bytes
        report.append({'folder': folder.relative, 'pointer': None if folder.pointer_path is None else folder.pointer_path.as_posix(),
                       'state': 'relocated' if not folder.source_folder.is_dir() else 'removal pending' if committed else 'to copy',
                       'files': len(folder.source_paths), 'bytes': folder_bytes, 'problems': problems[:REPORTED_PROBLEM_COUNT], 'problemCount': len(problems)})
    free_bytes, floor = shutil.disk_usage(nearest_existing_ancestor(target_root)).free, cold_root_free_bytes_floor(target_root)
    return folders, {'sourceRoot': source_root.as_posix(), 'targetRoot': target_root.as_posix(), 'folders': report, 'bytesToCopy': bytes_to_copy,
                     'targetFreeBytes': free_bytes, 'targetFreeBytesAfter': free_bytes - bytes_to_copy, 'targetFreeBytesFloor': floor,
                     'floorRefusesTheRelocation': free_bytes - bytes_to_copy < floor}


def relocate_cold_root(source_root, target_root, pointer_paths):
    window_guard = start_cold_move_window_guard(require_cold_root_on_an_ssd(target_root), 'cold root relocation')
    folders, plan = planned_relocation(source_root, target_root, pointer_paths)
    problems = [problem for folder in plan['folders'] for problem in folder['problems']]
    if problems:
        raise ColdArtifactsError(f'the relocation is refused before any copy: {"; ".join(problems)}')
    require_cold_free_bytes(Path(plan['targetRoot']), plan['bytesToCopy'])
    results = []
    for folder in folders:
        if not folder.source_folder.is_dir():
            results.append({'folder': folder.relative, 'state': 'relocated'})
            continue
        reused, copy_problems = 0, []
        if not folder_is_committed(folder):
            rows, reused, copy_problems = copied_rows(folder, window_guard.require_before_next_window)
            if copy_problems:
                results.append({'folder': folder.relative, 'state': 'refused', 'problems': copy_problems[:REPORTED_PROBLEM_COUNT],
                                'problemCount': len(copy_problems)})
                continue
            commit_relocated_folder(folder, rows, window_guard.require_before_next_window)
        left = remove_verified_source_names(folder)
        results.append({'folder': folder.relative, 'state': 'relocated' if not left else 'source names left', 'reusedCopies': reused,
                        'sourceNamesLeft': left[:REPORTED_PROBLEM_COUNT], 'sourceNamesLeftCount': len(left)})
    source_root = Path(plan['sourceRoot'])
    if source_root.is_dir():
        remove_emptied_folders([*filter(Path.is_dir, source_root.iterdir()), source_root])
    return {**plan, 'results': results}


def main(argv=None):
    parser = argparse.ArgumentParser(description=RELOCATION_DESCRIPTION)
    parser.add_argument('--from', dest='source_root', type=Path, required=True)
    parser.add_argument('--to', dest='target_root', type=Path, required=True)
    parser.add_argument('--pointer', dest='pointer_paths', type=Path, action='append', default=[])
    parser.add_argument('--plan', action='store_true')
    arguments = parser.parse_args(argv)
    try:
        run_at_below_normal_priority()
        if arguments.plan:
            report = planned_relocation(arguments.source_root, arguments.target_root, arguments.pointer_paths)[1]
        else:
            report = relocate_cold_root(arguments.source_root, arguments.target_root, arguments.pointer_paths)
    except (ValueError, OSError) as error:
        print(f'Cold root relocation refused: {error}', file=sys.stderr)
        return 1
    print(json.dumps(report, indent=1, sort_keys=True))
    return 1 if any(result['state'] != 'relocated' for result in report.get('results', [])) else 0


if __name__ == '__main__':
    sys.exit(main())
