from __future__ import annotations

import os

from native_store.file_identity import DEVICE_POSITION, FILE_INDEX_POSITION

MAXIMUM_NAMES_PER_SHARED_FILE = 1000
NAMES_NEAR_THE_NAME_LIMIT = 900
TOO_MANY_LINKS_WINDOWS_ERROR = 1142
AT_THE_NAME_LIMIT_RULE = 'at-the-name-limit'


def file_id_text(volume_serial, file_index):
    return f'volume serial {volume_serial:08X} file index {file_index}'


def is_too_many_links_error(error):
    return getattr(error, 'winerror', None) == TOO_MANY_LINKS_WINDOWS_ERROR


def linked_unless_at_the_name_limit(source_path, destination_path):
    if os.stat(source_path).st_nlink >= MAXIMUM_NAMES_PER_SHARED_FILE:
        return False
    try:
        os.link(source_path, destination_path)
    except OSError as error:
        if not is_too_many_links_error(error):
            raise
        return False
    return True


def name_counts_after_the_links(candidates, made_links):
    name_count_by_identity, first_name_by_identity = {}, {}
    for candidate in sorted(candidates, key=lambda candidate: candidate.relative):
        name_count_by_identity[candidate.identity] = max(name_count_by_identity.get(candidate.identity, 0), candidate.link_count)
        first_name_by_identity.setdefault(candidate.identity, candidate)
    for made_link in made_links:
        name_count_by_identity[made_link.kept.identity] += 1
        name_count_by_identity[made_link.duplicate.identity] -= 1
    return {identity: (name_count, first_name_by_identity[identity]) for identity, name_count in name_count_by_identity.items()}


def files_near_the_name_limit(name_counts_by_identity):
    return [{'fileId': file_id_text(identity[DEVICE_POSITION], identity[FILE_INDEX_POSITION]), 'names': name_count,
             'firstName': first_name.relative}
            for identity, (name_count, first_name) in sorted(name_counts_by_identity.items(), key=lambda item: item[1][1].relative)
            if name_count >= NAMES_NEAR_THE_NAME_LIMIT]
