from __future__ import annotations

import os
from pathlib import Path
import stat
from typing import NamedTuple

from native_store.cold_file_moves import ColdArtifactsError, remove_emptied_folders
from native_store.cold_move_manifest import FINISHED_OR_FOREIGN_FOLDER_MARKER_NAMES, RELOCATION_IN_PROGRESS_NAME
from native_store.interprocess_lock import INTERPROCESS_LOCK_FOLDER_NAME
from native_store.store_paths import is_reparse_entry

TEMPORARY_FILE_SUFFIX = '.tmp'
FOLDERS_REMOVED_PER_WINDOW_CHECK = 1000


class WalkedFolder(NamedTuple):
    files: list
    directories: list
    lock_folders: list


def walked_folder(folder, require_before_next_window):
    files, directories, lock_folders, pending = [], [], [], [Path(folder)]
    while pending:
        directory = pending.pop()
        require_before_next_window()
        directories.append(directory)
        with os.scandir(directory) as entries:
            for entry in entries:
                if entry.stat(follow_symlinks=False).st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
                    raise ColdArtifactsError(f'a junction or symbolic link inside a cold folder is refused: {entry.path}')
                if entry.is_dir(follow_symlinks=False):
                    (lock_folders if entry.name == INTERPROCESS_LOCK_FOLDER_NAME else pending).append(Path(entry.path))
                else:
                    files.append(Path(entry.path))
    return WalkedFolder(sorted(files), directories, lock_folders)


def reserved_name_of(name):
    lower_name = name.lower()
    return next((reserved for reserved in FINISHED_OR_FOREIGN_FOLDER_MARKER_NAMES
                 if lower_name == reserved or (lower_name.startswith(reserved + '.') and lower_name.endswith(TEMPORARY_FILE_SUFFIX))), None)


def is_marker_leftover(path):
    lower_name = path.name.lower()
    return (lower_name.startswith(RELOCATION_IN_PROGRESS_NAME + '.') and lower_name.endswith(TEMPORARY_FILE_SUFFIX)
            and stat.S_ISREG(os.lstat(path).st_mode) and not is_reparse_entry(path))


def remove_emptied_directories(directories, require_before_next_window):
    deepest_first = sorted(set(directories), key=lambda directory: len(directory.parts), reverse=True)
    for start in range(0, len(deepest_first), FOLDERS_REMOVED_PER_WINDOW_CHECK):
        require_before_next_window()
        remove_emptied_folders(directory for directory in deepest_first[start:start + FOLDERS_REMOVED_PER_WINDOW_CHECK] if directory.is_dir())
