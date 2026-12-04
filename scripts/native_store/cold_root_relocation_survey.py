from __future__ import annotations

import json
import os
from pathlib import Path, PureWindowsPath
import stat

from native_store.canonical_json import canonical_json_bytes
from native_store.cold_file_moves import (ColdArtifactsError, folder_file_paths, require_cold_root_on_an_ssd, require_ssd_cold_root_drive_letter,
                                          require_unredirected_location, surveyed_file)
from native_store.cold_move_manifest import (COLD_ARTIFACTS_MOVE_KIND, COLD_MANIFEST_NAME, LANE_HISTORY_MOVE_KIND, RESTORED_COLD_MANIFEST_NAME,
                                             SERVED_PRUNE_MOVE_KIND, bytes_already_in_cold_folder, read_cold_manifest_and_bytes)
from native_store.durable_cold_copies import sha256_of_file_from_disk
from native_store.interprocess_lock import INTERPROCESS_LOCK_FOLDER_NAME
from native_store.verified_file_writes import sha256_hex

RELOCATED_FILES_LISTING_NAME = 'relocated-files.json'
RELOCATED_FILES_LISTING_SCHEMA_VERSION = 1
RELOCATION_IN_PROGRESS_NAME = 'relocation-in-progress.json'
COLD_MOVE_KINDS = (COLD_ARTIFACTS_MOVE_KIND, LANE_HISTORY_MOVE_KIND, SERVED_PRUNE_MOVE_KIND)
SOURCE_METADATA_NAMES = (COLD_MANIFEST_NAME, RELOCATED_FILES_LISTING_NAME)
TO_COPY, REMOVAL_PENDING, RELOCATED, RESTORED_LEFT_IN_PLACE = 'to copy', 'removal pending', 'relocated', 'restored folder left in place'
RESTORED_FOLDER_ADVICE = ('its manifest was restored, so its files are back in their checkout and no pointer names it; the relocation leaves it on '
                          'the old cold root for the owner to delete by hand after a look')


class RelocatedFolder:
    def __init__(self, relative, source_folder, target_folder, pointer_path=None, manifest=None, pointer_bytes=None):
        self.relative, self.source_folder, self.target_folder = relative, source_folder, target_folder
        self.pointer_path, self.manifest, self.pointer_bytes = pointer_path, manifest, pointer_bytes
        self.state, self.problems, self.surveyed, self.source_metadata, self.bytes_on_target = TO_COPY, [], [], {}, 0
        self.source_manifest_sha256, self.cached_copy_rows = None, None

    def copy_rows(self):
        if self.cached_copy_rows is None:
            self.cached_copy_rows = {row[0]: [row[0], row[1], row[2], row[3], None] for row in self.manifest['files'] if row[4] is None}
        return self.cached_copy_rows


def normalized(path):
    return os.path.normcase(os.path.normpath(str(path)))


def relocation_roots(source_root, target_root):
    target_root, source_root = require_ssd_cold_root_drive_letter(target_root), Path(source_root).absolute()
    source_text, target_text = normalized(source_root), normalized(target_root)
    if source_text == target_text or target_text.startswith(source_text + os.sep) or source_text.startswith(target_text + os.sep):
        raise ColdArtifactsError(f'the cold roots {source_root} and {target_root} overlap')
    return source_root, target_root


def require_unredirected_roots(source_root, target_root):
    require_cold_root_on_an_ssd(target_root)
    require_unredirected_location(source_root)


def relative_folder_under(cold_folder, root):
    folder_text = normalized(cold_folder)
    root_text = normalized(root)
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
        pointed[relative] = (pointer_path, manifest, pointer_bytes, PureWindowsPath(cold_folder).parts[-2:])
    return pointed


def is_reparse_point(path):
    return bool(os.lstat(path).st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def child_paths(folder):
    children = sorted(folder.iterdir())
    reparse_points = [child for child in children if is_reparse_point(child)]
    if reparse_points:
        raise ColdArtifactsError(f'a junction or symbolic link in the cold root is refused: {reparse_points[0]}')
    return children


def folders_to_relocate(source_root, target_root, pointer_paths):
    pointed, folders = read_pointers(pointer_paths, source_root, target_root), []
    for checkout_folder in child_paths(source_root) if source_root.is_dir() else []:
        for folder in child_paths(checkout_folder) if checkout_folder.is_dir() else [checkout_folder]:
            if not folder.is_dir():
                raise ColdArtifactsError(f'{folder} is not a cold folder at <root>/<checkout>/<folder>, so the relocation leaves nothing behind unasked')
            relative = folder.relative_to(source_root).as_posix()
            pointer = pointed.pop(normalized(relative).replace(os.sep, '/'), None)
            if pointer is not None:
                folders.append(RelocatedFolder(relative, folder, target_root / relative, *pointer[:3]))
            elif (folder / COLD_MANIFEST_NAME).exists():
                raise ColdArtifactsError(f'{folder} holds a cold manifest but no --pointer names it; pass its pointer so it is rewritten too')
            else:
                folders.append(RelocatedFolder(relative, folder, target_root / relative))
                if (folder / RESTORED_COLD_MANIFEST_NAME).exists():
                    folders[-1].state = RESTORED_LEFT_IN_PLACE
    for pointer_path, manifest, pointer_bytes, relative_parts in pointed.values():
        relative = '/'.join(relative_parts)
        folders.append(RelocatedFolder(relative, source_root / relative, target_root / relative, pointer_path, manifest, pointer_bytes))
    return sorted(folders, key=lambda folder: normalized(folder.relative))


def read_relocated_files_listing(listing_path):
    listing = json.loads(listing_path.read_bytes())
    if not (isinstance(listing, dict) and listing.get('schemaVersion') == RELOCATED_FILES_LISTING_SCHEMA_VERSION
            and isinstance(listing.get('sourceFolder'), str) and isinstance(listing.get('files'), list)
            and all(isinstance(row, list) and len(row) == 4 for row in listing['files'])):
        raise ColdArtifactsError(f'{listing_path} is not a relocated files listing')
    return listing


def relocated_files_listing(folder):
    listing_path = folder.target_folder / RELOCATED_FILES_LISTING_NAME
    if not listing_path.is_file():
        return None
    listing = read_relocated_files_listing(listing_path)
    return listing if normalized(listing['sourceFolder']) == normalized(folder.source_folder) else None


def earlier_listing_matches_this_one(folder, earlier_listing_path):
    try:
        earlier_rows = {row[0]: (row[1], row[2]) for row in read_relocated_files_listing(earlier_listing_path)['files']}
    except (OSError, ValueError):
        return False
    return earlier_rows == {relative: (row[1], row[2]) for relative, row in removal_rows(folder).items()}


def removal_rows(folder):
    if folder.manifest is not None:
        return folder.copy_rows()
    return {row[0]: [*row, None] for row in relocated_files_listing(folder)['files']}


def folder_is_committed(folder):
    if folder.manifest is None:
        return relocated_files_listing(folder) is not None
    target_manifest = folder.target_folder / COLD_MANIFEST_NAME
    return (normalized(folder.manifest['coldFolder']) == normalized(folder.target_folder) and target_manifest.is_file()
            and sha256_of_file_from_disk(target_manifest) == sha256_hex(folder.pointer_bytes))


def surveyed_source(folder):
    for directory, directory_names, _ in os.walk(folder.source_folder):
        if INTERPROCESS_LOCK_FOLDER_NAME in directory_names:
            folder.problems.append(f'{Path(directory) / INTERPROCESS_LOCK_FOLDER_NAME} is an interprocess lock folder; release and remove it first')
    for path in folder_file_paths(folder.source_folder):
        relative = path.relative_to(folder.source_folder).as_posix()
        if relative in SOURCE_METADATA_NAMES and (relative == RELOCATED_FILES_LISTING_NAME or folder.manifest is not None):
            folder.source_metadata[relative] = path
        else:
            folder.surveyed.append(surveyed_file(relative, path))
    folder.problems += [f'{file.path} has {file.link_count} names; a relocation copies only files with one name' for file in folder.surveyed
                        if file.link_count > 1]
    if folder.manifest is not None and RELOCATED_FILES_LISTING_NAME in folder.source_metadata:
        folder.problems.append(f'{folder.source_metadata[RELOCATED_FILES_LISTING_NAME]} sits in a folder with a cold manifest')


def manifest_name_problems(folder):
    rows, found = folder.copy_rows(), {file.relative: file for file in folder.surveyed}
    problems = [f'{folder.source_folder / relative} is not in its manifest' for relative in sorted(set(found) - set(rows))]
    if folder.state == TO_COPY:
        problems += [f'{folder.source_folder / relative} is missing' for relative in sorted(set(rows) - set(found))]
    problems += [f'{file.path} holds {file.byte_count} bytes, not {rows[relative][1]}' for relative, file in found.items()
                 if relative in rows and file.byte_count != rows[relative][1]]
    source_manifest = folder.source_metadata.get(COLD_MANIFEST_NAME)
    if folder.state == TO_COPY and source_manifest is None:
        problems.append(f'{folder.source_folder / COLD_MANIFEST_NAME} is missing')
    elif folder.state == TO_COPY and sha256_of_file_from_disk(source_manifest) != sha256_hex(folder.pointer_bytes):
        problems.append(f'{source_manifest} differs from its pointer {folder.pointer_path}')
    return problems


def is_marker_leftover(path):
    return path.name.startswith(RELOCATION_IN_PROGRESS_NAME + '.') and path.name.endswith('.tmp')


def marker_names_this_source(folder):
    marker = folder.target_folder / RELOCATION_IN_PROGRESS_NAME
    try:
        recorded = json.loads(marker.read_bytes()) if marker.is_file() else None
    except ValueError:
        return False
    return isinstance(recorded, dict) and normalized(recorded.get('sourceFolder', '')) == normalized(folder.source_folder)


def target_level_problems(folder):
    return [f'{level} is a junction or symbolic link, so the relocation does not write through it' for level in
            (folder.target_folder.parent, folder.target_folder) if os.path.lexists(level) and is_reparse_point(level)]


def target_problems(folder):
    if not folder.target_folder.exists() or all(map(is_marker_leftover, folder.target_folder.iterdir())):
        return []
    if not marker_names_this_source(folder):
        return [f'{folder.target_folder} already exists and holds files this relocation did not write']
    try:
        list(folder_file_paths(folder.target_folder))
    except ColdArtifactsError as error:
        return [str(error)]
    return []


def missing_source_problems(folder):
    if folder.manifest is None or not folder_is_committed(folder):
        return [f'{folder.source_folder} is missing and its pointer {folder.pointer_path} does not name a finished relocation to '
                f'{folder.target_folder}']
    return [f'{folder.target_folder / relative} is missing or has another size' for relative, row in folder.copy_rows().items()
            if not ((folder.target_folder / relative).is_file() and (folder.target_folder / relative).stat().st_size == row[1])]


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
        require_before_next_window()
        folder.problems += missing_source_problems(folder)
        folder.state = RELOCATED
        return folder
    surveyed_source(folder)
    require_before_next_window()
    folder.state = REMOVAL_PENDING if folder_is_committed(folder) else TO_COPY
    if folder.manifest is not None:
        folder.source_manifest_sha256 = verified_source_manifest_sha256(folder)
        folder.problems += manifest_name_problems(folder)
    elif folder.state == REMOVAL_PENDING:
        listed = removal_rows(folder)
        folder.problems += [f'{file.path} is not in {folder.target_folder / RELOCATED_FILES_LISTING_NAME}' for file in folder.surveyed
                            if file.relative not in listed]
    if folder.state == TO_COPY:
        folder.problems += target_problems(folder)
        folder.bytes_on_target = bytes_already_in_cold_folder(folder.target_folder, folder.surveyed, require_before_next_window)
    return folder


def folder_report(folder):
    return {'folder': folder.relative, 'pointer': None if folder.pointer_path is None else folder.pointer_path.as_posix(), 'state': folder.state,
            'files': len(folder.surveyed), 'bytes': sum(file.byte_count for file in folder.surveyed), 'bytesOnTarget': folder.bytes_on_target,
            'problems': folder.problems, **({'advice': RESTORED_FOLDER_ADVICE} if folder.state == RESTORED_LEFT_IN_PLACE else {})}
