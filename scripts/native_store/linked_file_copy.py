from collections import Counter
import os
from pathlib import Path

from native_store.hard_link_name_limit import MAXIMUM_NAMES_PER_SHARED_FILE, linked_unless_at_the_name_limit
from native_store.unit_ledger import nearest_existing_ancestor
from native_store.verified_file_writes import replace_file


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
    if paths_are_on_one_volume(source_path, destination_path) and linked_unless_at_the_name_limit(source_path, destination_path):
        return
    replace_file(Path(destination_path), Path(source_path).read_bytes())
