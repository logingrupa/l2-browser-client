from collections import Counter
import os
from pathlib import Path
import shutil

from native_store.identical_file_sharing import MAXIMUM_NAMES_PER_SHARED_FILE
from native_store.unit_ledger import nearest_existing_ancestor


def paths_are_on_one_volume(existing_path, destination_path):
    return os.stat(existing_path).st_dev == os.stat(nearest_existing_ancestor(Path(destination_path))).st_dev


def source_can_be_linked(source_path, destination_path):
    return paths_are_on_one_volume(source_path, destination_path) and os.stat(source_path).st_nlink < MAXIMUM_NAMES_PER_SHARED_FILE


def bytes_to_copy_beside_links(source_paths, destination_root):
    names_added_by_source_file, bytes_to_copy = Counter(), 0
    for source_path in source_paths:
        status = os.stat(source_path)
        source_file = (status.st_dev, status.st_ino)
        if (paths_are_on_one_volume(source_path, destination_root)
                and status.st_nlink + names_added_by_source_file[source_file] < MAXIMUM_NAMES_PER_SHARED_FILE):
            names_added_by_source_file[source_file] += 1
        else:
            bytes_to_copy += status.st_size
    return bytes_to_copy


def link_or_copy_file(source_path, destination_path):
    if source_can_be_linked(source_path, destination_path):
        os.link(source_path, destination_path)
    else:
        shutil.copyfile(source_path, destination_path)
