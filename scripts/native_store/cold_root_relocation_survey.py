from __future__ import annotations

import json
import os
from pathlib import Path, PureWindowsPath
import re
import shutil

from native_store.canonical_json import canonical_json_bytes
from native_store.cold_file_moves import (ColdArtifactsError, require_cold_root_on_an_ssd, require_ssd_cold_root_drive_letter,
                                          require_unredirected_location, surveyed_file)
from native_store.cold_folder_walk import is_marker_leftover, walked_folder
from native_store.cold_move_manifest import (COLD_ARTIFACTS_MOVE_KIND, COLD_MANIFEST_NAME, FINISHED_OR_FOREIGN_FOLDER_MARKER_NAMES,
                                             LANE_HISTORY_MOVE_KIND, RELOCATED_FILES_LISTING_NAME, RELOCATION_IN_PROGRESS_NAME,
                                             RESTORED_COLD_MANIFEST_NAME, SERVED_PRUNE_MOVE_KIND, TEMPORARY_FILE_SUFFIX,
                                             bytes_already_in_cold_folder, read_cold_manifest_and_bytes, reserved_name_of)
from native_store.store_paths import is_reparse_entry
from native_store.durable_cold_copies import sha256_of_file_from_disk
from native_store.unit_ledger import BATCH_MINIMUM_FREE_BYTES
from native_store.verified_file_writes import sha256_hex

RELOCATED_FILES_LISTING_SCHEMA_VERSION = 1
LISTING_BYTES_PER_NAME_BEYOND_ITS_TEXT = 200
COLD_MOVE_KINDS = (COLD_ARTIFACTS_MOVE_KIND, LANE_HISTORY_MOVE_KIND, SERVED_PRUNE_MOVE_KIND)
SHA256_TEXT = re.compile(r'[0-9a-f]{64}')
ROWS_PER_WINDOW_CHECK = 1000
TO_COPY, REMOVAL_PENDING, RELOCATED, SOURCE_MISSING = 'to copy', 'removal pending', 'relocated', 'source missing'
RESTORED_LEFT_IN_PLACE = 'restored folder left in place'
RESTORED_FOLDER_ADVICE = ('its manifest was restored, so its files are back in their checkout and no pointer names it; the relocation leaves it on '
                          'the old cold root for the owner to delete by hand after a look')


class RelocatedFolder:
    def __init__(self, relative, source_folder, target_folder, pointer_path=None, manifest=None, pointer_bytes=None):
        self.relative, self.source_folder, self.target_folder = relative, source_folder, target_folder
        self.pointer_path, self.manifest, self.pointer_bytes = pointer_path, manifest, pointer_bytes
        self.state, self.problems, self.surveyed, self.source_metadata, self.source_directories = TO_COPY, [], [], {}, []
        self.bytes_on_target, self.source_manifest_sha256, self.cached_copy_rows, self.target_leftovers = 0, None, None, []
        self.empty_directories = []

    def copy_rows(self):
        if self.cached_copy_rows is None:
            self.cached_copy_rows = {row[0]: [row[0], row[1], row[2], row[3], None] for row in self.manifest['files'] if row[4] is None}
        return self.cached_copy_rows

    def metadata_bytes(self):
        if self.manifest is not None:
            return len(self.pointer_bytes)
        listed_names = (*(file.relative for file in self.surveyed), *self.empty_directories)
        return sum(len(name.encode()) + LISTING_BYTES_PER_NAME_BEYOND_ITS_TEXT for name in listed_names)


def normalized(path):
    return os.path.normcase(os.path.normpath(str(path))).rstrip('\\/')


def require_canonical_root(root, role):
    root = Path(root)
    if (str(root).startswith(('\\\\', '//')) or not root.is_absolute() or len(root.parts) < 2
            or any(part.endswith(('.', ' ')) for part in root.parts[1:])):
        raise ColdArtifactsError(f'the {role} cold root {root} must be an absolute folder below a drive letter root, without . or .. parts, '
                                 f'a trailing dot or space, or a UNC or \\\\?\\ prefix')
    return root


def relocation_roots(source_root, target_root):
    source_root = require_canonical_root(source_root, 'source')
    target_root = require_ssd_cold_root_drive_letter(require_canonical_root(target_root, 'target'))
    source_text, target_text = normalized(source_root), normalized(target_root)
    if source_text == target_text or target_text.startswith(source_text + os.sep) or source_text.startswith(target_text + os.sep):
        raise ColdArtifactsError(f'the cold roots {source_root} and {target_root} overlap')
    return source_root, target_root


def existing_identities(path):
    return {(status.st_dev, status.st_ino) for status in (os.stat(candidate) for candidate in (path, *path.parents) if candidate.exists())}


def require_unredirected_roots(source_root, target_root):
    require_cold_root_on_an_ssd(target_root)
    require_unredirected_location(source_root)
    for inner, outer in ((source_root, target_root), (target_root, source_root)):
        if outer.exists() and (os.stat(outer).st_dev, os.stat(outer).st_ino) in existing_identities(inner):
            raise ColdArtifactsError(f'the cold roots {source_root} and {target_root} overlap: {outer} is the same folder as a part of {inner}')


def relative_folder_under(cold_folder, root):
    folder_text, root_text = normalized(cold_folder), normalized(root)
    if not folder_text.startswith(root_text + os.sep):
        return None
    parts = folder_text[len(root_text) + 1:].split(os.sep)
    return '/'.join(parts) if len(parts) == 2 else None


def read_pointers(pointer_paths, source_root, target_root):
    pointed, pointer_texts = {}, set()
    for pointer_path in map(Path, pointer_paths):
        pointer_path = pointer_path.absolute()
        if normalized(pointer_path) in pointer_texts:
            raise ColdArtifactsError(f'{pointer_path} is passed twice as --pointer')
        pointer_texts.add(normalized(pointer_path))
        manifest, pointer_bytes = read_cold_manifest_and_bytes(pointer_path, COLD_MOVE_KINDS)
        cold_folder = manifest['coldFolder']
        if canonical_json_bytes(manifest) != pointer_bytes:
            raise ColdArtifactsError(f'{pointer_path} is not the canonical JSON of its manifest, so its rewrite could change more than its cold folder')
        windows_path = PureWindowsPath(cold_folder)
        if not windows_path.is_absolute() or any(part in ('.', '..') for part in windows_path.parts) or windows_path.as_posix() != cold_folder:
            raise ColdArtifactsError(f'{pointer_path} names the cold folder {cold_folder!r}, which is not a plain absolute path')
        relative = relative_folder_under(cold_folder, source_root) or relative_folder_under(cold_folder, target_root)
        if relative is None:
            raise ColdArtifactsError(f'{pointer_path} names {cold_folder}, a <checkout>/<folder> of neither {source_root} nor {target_root}')
        if relative in pointed:
            raise ColdArtifactsError(f'{pointer_path} and {pointed[relative][0]} both name the cold folder {relative}')
        pointed[relative] = (pointer_path, manifest, pointer_bytes, windows_path.parts[-2:])
    return pointed


def children_refusing_links(folder):
    children = sorted(folder.iterdir())
    reparse_points = [child for child in children if is_reparse_entry(child)]
    if reparse_points:
        raise ColdArtifactsError(f'a junction or symbolic link in the cold root is refused: {reparse_points[0]}')
    return children


def folder_key(relative):
    return normalized(relative).replace(os.sep, '/')


def confirmed_folders_by_key(folders_without_manifest, pointed):
    confirmed = {}
    for name in folders_without_manifest:
        parts = PureWindowsPath(name).parts
        if len(parts) != 2 or PureWindowsPath(name).anchor or any(part.endswith(('.', ' ')) for part in parts):
            raise ColdArtifactsError(f'--folder-without-manifest {name} is not a <checkout>/<folder> of the old cold root')
        relative = '/'.join(parts)
        if folder_key(relative) in pointed:
            raise ColdArtifactsError(f'{relative} is named by --folder-without-manifest and by the pointer {pointed[folder_key(relative)][0]}')
        confirmed[folder_key(relative)] = relative
    return confirmed


def folders_to_relocate(source_root, target_root, pointer_paths, folders_without_manifest):
    pointed, folders = read_pointers(pointer_paths, source_root, target_root), []
    confirmed = confirmed_folders_by_key(folders_without_manifest, pointed)
    for checkout_folder in children_refusing_links(source_root) if source_root.is_dir() else []:
        for folder in children_refusing_links(checkout_folder) if checkout_folder.is_dir() else [checkout_folder]:
            if not folder.is_dir():
                raise ColdArtifactsError(f'{folder} is not a cold folder at <root>/<checkout>/<folder>, so the relocation leaves nothing behind unasked')
            relative = folder.relative_to(source_root).as_posix()
            pointer, is_confirmed = pointed.pop(folder_key(relative), None), confirmed.pop(folder_key(relative), None) is not None
            if pointer is not None:
                folders.append(RelocatedFolder(relative, folder, target_root / relative, *pointer[:3]))
            elif (folder / COLD_MANIFEST_NAME).exists():
                raise ColdArtifactsError(f'{folder} holds a cold manifest but no --pointer names it; pass its pointer so it is rewritten too')
            elif (folder / RESTORED_COLD_MANIFEST_NAME).exists():
                folders.append(RelocatedFolder(relative, folder, target_root / relative))
                folders[-1].state = RESTORED_LEFT_IN_PLACE
            elif is_confirmed or (folder / RELOCATED_FILES_LISTING_NAME).is_file():
                folders.append(RelocatedFolder(relative, folder, target_root / relative))
            else:
                raise ColdArtifactsError(f'{folder} holds no cold manifest and no relocated files listing. An unfinished cold move looks like this: finish '
                                         f'it with the move tool that started it, or delete its copies once their sources are confirmed in the checkout. '
                                         f'Pass --folder-without-manifest {relative} only when these files are the finished result of a move by hand')
    for pointer_path, manifest, pointer_bytes, relative_parts in pointed.values():
        relative = '/'.join(relative_parts)
        folders.append(RelocatedFolder(relative, source_root / relative, target_root / relative, pointer_path, manifest, pointer_bytes))
    folders += [RelocatedFolder(relative, source_root / relative, target_root / relative) for relative in confirmed.values()]
    return sorted(folders, key=lambda folder: normalized(folder.relative))


def is_listing_row(row):
    return (isinstance(row, list) and len(row) == 4 and isinstance(row[0], str) and isinstance(row[1], int) and row[1] >= 0
            and isinstance(row[2], str) and SHA256_TEXT.fullmatch(row[2]) is not None and isinstance(row[3], int))


def read_relocated_files_listing(listing_path):
    listing = json.loads(listing_path.read_bytes())
    if not (isinstance(listing, dict) and listing.get('schemaVersion') == RELOCATED_FILES_LISTING_SCHEMA_VERSION
            and isinstance(listing.get('sourceFolder'), str) and isinstance(listing.get('files'), list) and all(map(is_listing_row, listing['files']))
            and isinstance(listing.get('emptyDirectories'), list) and all(isinstance(directory, str) for directory in listing['emptyDirectories'])
            and len({row[0] for row in listing['files']}) == len(listing['files'])):
        raise ColdArtifactsError(f'{listing_path} is not a relocated files listing')
    return listing


def relocated_files_listing(folder):
    listing_path = folder.target_folder / RELOCATED_FILES_LISTING_NAME
    if not listing_path.is_file():
        return None
    listing = read_relocated_files_listing(listing_path)
    return listing if normalized(listing['sourceFolder']) == normalized(folder.source_folder) else None


def removal_rows(folder):
    if folder.manifest is not None:
        return folder.copy_rows()
    return {row[0]: [*row, None] for row in relocated_files_listing(folder)['files']}


def earlier_listing_matches_this_one(folder, earlier_listing_path):
    try:
        earlier_rows = read_relocated_files_listing(earlier_listing_path)['files']
    except (OSError, ValueError):
        return False
    return {row[0]: (row[1], row[2]) for row in earlier_rows} == {relative: (row[1], row[2]) for relative, row in removal_rows(folder).items()}


def folder_is_committed(folder):
    if folder.manifest is None:
        return relocated_files_listing(folder) is not None
    target_manifest = folder.target_folder / COLD_MANIFEST_NAME
    return (normalized(folder.manifest['coldFolder']) == normalized(folder.target_folder) and target_manifest.is_file()
            and sha256_of_file_from_disk(target_manifest) == sha256_hex(folder.pointer_bytes))


def surveyed_source(folder, require_before_next_window):
    walked = walked_folder(folder.source_folder, require_before_next_window)
    folder.source_directories = walked.directories
    holding_directories = {path.parent for path in (*walked.files, *walked.directories[1:], *walked.lock_folders)}
    folder.empty_directories = sorted(directory.relative_to(folder.source_folder).as_posix() for directory in walked.directories[1:]
                                      if directory not in holding_directories)
    folder.problems += [f'{lock_folder} is an interprocess lock folder; release and remove it first' for lock_folder in walked.lock_folders]
    folder.problems += [f'{directory} carries the name {reserved_name_of(directory.name)} that the relocation keeps for its own files'
                        for directory in walked.directories[1:] if reserved_name_of(directory.name) is not None]
    for index, path in enumerate(walked.files):
        if index % ROWS_PER_WINDOW_CHECK == 0:
            require_before_next_window()
        relative = path.relative_to(folder.source_folder).as_posix()
        reserved_name = reserved_name_of(path.name)
        if relative == RELOCATED_FILES_LISTING_NAME and folder.manifest is None or relative == COLD_MANIFEST_NAME and folder.manifest is not None:
            folder.source_metadata[relative] = path
        elif reserved_name is not None:
            folder.problems.append(f'{path} carries the name {reserved_name} that the relocation keeps for its own files')
        else:
            folder.surveyed.append(surveyed_file(relative, path))
    folder.problems += [f'{file.path} has {file.link_count} names; a relocation copies only files with one name' for file in folder.surveyed
                        if file.link_count > 1]


def manifest_problems(folder):
    rows, found = folder.copy_rows(), {file.relative: file for file in folder.surveyed}
    problems = [] if len(rows) == sum(row[4] is None for row in folder.manifest['files']) else [f'{folder.pointer_path} lists a name twice']
    problems += [f'{folder.source_folder / relative} is not in its manifest' for relative in sorted(set(found) - set(rows))]
    if folder.state == TO_COPY:
        problems += [f'{folder.source_folder / relative} is missing' for relative in sorted(set(rows) - set(found))]
    problems += [f'{file.path} holds {file.byte_count} bytes, not {rows[relative][1]}' for relative, file in found.items()
                 if relative in rows and file.byte_count != rows[relative][1]]
    source_manifest = folder.source_metadata.get(COLD_MANIFEST_NAME)
    if folder.state == TO_COPY and source_manifest is None:
        problems.append(f'{folder.source_folder / COLD_MANIFEST_NAME} is missing')
    elif folder.state == TO_COPY and sha256_of_file_from_disk(source_manifest) != sha256_hex(folder.pointer_bytes):
        problems.append(f'{source_manifest} differs from its pointer {folder.pointer_path}')
    pointer_free_bytes = shutil.disk_usage(folder.pointer_path.parent).free
    if folder.state == TO_COPY and pointer_free_bytes < len(folder.pointer_bytes) + BATCH_MINIMUM_FREE_BYTES:
        problems.append(f'{folder.pointer_path.parent} has {pointer_free_bytes} free bytes, too few to rewrite its {len(folder.pointer_bytes)} byte pointer')
    return problems


def marker_names_this_source(folder):
    marker = folder.target_folder / RELOCATION_IN_PROGRESS_NAME
    try:
        recorded = json.loads(marker.read_bytes()) if marker.is_file() else None
    except ValueError:
        return False
    return isinstance(recorded, dict) and normalized(recorded.get('sourceFolder', '')) == normalized(folder.source_folder)


def target_level_problems(folder):
    levels = (folder.target_folder.parent.parent, folder.target_folder.parent, folder.target_folder)
    problems = [f'{level} is a junction or symbolic link, so the relocation does not write through it' for level in levels[1:]
                if os.path.lexists(level) and is_reparse_entry(level)]
    return problems or [f'{level} is a file, not a folder of the cold root' for level in levels if os.path.lexists(level) and not level.is_dir()]


def planned_target_names(folder):
    if folder.state == REMOVAL_PENDING:
        return set(removal_rows(folder))
    return {file.relative for file in folder.surveyed} | (set(folder.copy_rows()) if folder.manifest is not None else set())


def interrupted_write_leftovers(folder, target_files):
    planned = planned_target_names(folder) | set(FINISHED_OR_FOREIGN_FOLDER_MARKER_NAMES)
    leftovers = []
    for path in target_files:
        relative = path.relative_to(folder.target_folder).as_posix()
        written_name = relative[:-len(TEMPORARY_FILE_SUFFIX)].rsplit('.', 1)[0] if relative.endswith(TEMPORARY_FILE_SUFFIX) else None
        if relative not in planned and written_name in planned:
            leftovers.append(path)
    return leftovers


def folder_levels(relative):
    parts = relative.split('/')
    return ['/'.join(parts[:depth]) for depth in range(1, len(parts) + 1)]


def files_in_place_of_empty_directories(folder, target_files):
    file_names = {os.path.normcase(path.relative_to(folder.target_folder)) for path in target_files}
    levels = sorted({level for relative in folder.empty_directories for level in folder_levels(relative)})
    return [f'{folder.target_folder / level} is a file where the relocation recreates an empty folder' for level in levels
            if os.path.normcase(level) in file_names]


def target_walk_problems(folder, require_before_next_window):
    try:
        walked = walked_folder(folder.target_folder, require_before_next_window)
    except ColdArtifactsError as error:
        return [str(error)]
    folder.target_leftovers = interrupted_write_leftovers(folder, walked.files)
    return files_in_place_of_empty_directories(folder, set(walked.files) - set(folder.target_leftovers))


def target_problems(folder, require_before_next_window):
    if not folder.target_folder.exists() or all(map(is_marker_leftover, folder.target_folder.iterdir())):
        return []
    if folder.state == TO_COPY and not marker_names_this_source(folder):
        return [f'{folder.target_folder} already exists and holds files this relocation did not write']
    return target_walk_problems(folder, require_before_next_window)


def missing_source_problems(folder, require_before_next_window):
    if not folder_is_committed(folder):
        record = f'its pointer {folder.pointer_path}' if folder.manifest is not None else folder.target_folder / RELOCATED_FILES_LISTING_NAME
        return [f'{folder.source_folder} is missing and {record} does not name a finished relocation to {folder.target_folder}']
    problems = []
    for index, (relative, row) in enumerate(removal_rows(folder).items()):
        if index % ROWS_PER_WINDOW_CHECK == 0:
            require_before_next_window()
        target = folder.target_folder / relative
        if not (target.is_file() and target.stat().st_size == row[1]):
            problems.append(f'{target} is missing or has another size')
    return problems


def verified_source_manifest_sha256(folder):
    source_manifest = folder.source_metadata.get(COLD_MANIFEST_NAME)
    if folder.state == TO_COPY or source_manifest is None:
        return sha256_hex(folder.pointer_bytes)
    source_bytes = source_manifest.read_bytes()
    try:
        recorded = json.loads(source_bytes)
    except ValueError:
        return None
    if (isinstance(recorded, dict) and isinstance(recorded.get('coldFolder'), str) and normalized(recorded['coldFolder']) == normalized(folder.source_folder)
            and canonical_json_bytes({**recorded, 'coldFolder': folder.manifest['coldFolder']}) == folder.pointer_bytes):
        return sha256_hex(source_bytes)
    return None


def survey_relocated_folder(folder, require_before_next_window):
    require_before_next_window()
    if folder.state == RESTORED_LEFT_IN_PLACE:
        return folder
    folder.problems += target_level_problems(folder)
    if folder.problems:
        return folder
    if not folder.source_folder.is_dir():
        folder.problems += missing_source_problems(folder, require_before_next_window)
        folder.state = SOURCE_MISSING if folder.problems else RELOCATED
        return folder
    surveyed_source(folder, require_before_next_window)
    require_before_next_window()
    folder.state = REMOVAL_PENDING if folder_is_committed(folder) else TO_COPY
    if folder.manifest is not None:
        folder.source_manifest_sha256 = verified_source_manifest_sha256(folder)
        folder.problems += manifest_problems(folder)
    elif folder.state == REMOVAL_PENDING:
        listed = removal_rows(folder)
        folder.problems += [f'{file.path} is not in {folder.target_folder / RELOCATED_FILES_LISTING_NAME}' for file in folder.surveyed
                            if file.relative not in listed]
    folder.problems += target_problems(folder, require_before_next_window)
    if folder.state == TO_COPY:
        folder.bytes_on_target = bytes_already_in_cold_folder(folder.target_folder, folder.surveyed, require_before_next_window)
    return folder


def folder_report(folder):
    return {'folder': folder.relative, 'pointer': None if folder.pointer_path is None else folder.pointer_path.as_posix(), 'state': folder.state,
            'files': len(folder.surveyed), 'bytes': sum(file.byte_count for file in folder.surveyed), 'bytesOnTarget': folder.bytes_on_target,
            'problems': folder.problems, **({'advice': RESTORED_FOLDER_ADVICE} if folder.state == RESTORED_LEFT_IN_PLACE else {})}
