from __future__ import annotations

from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import re
from typing import NamedTuple

from native_store.cold_file_moves import PIN_CHECK_WORKER_COUNT
from native_store.verified_file_writes import sha256_of_file

BUNDLE_FOLDER_PATTERN = re.compile(r'[0-9a-f]{64}')
HASH_NAMED_FILE_PATTERN = re.compile(r'(?:^|-)([0-9a-f]{64})\.[A-Za-z0-9]+$')
BUNDLE_FOLDER_DEPTHS = (0, 1)
BUNDLE_NAMED_FILE_NAMES = frozenset({'asset.l2asset', 'asset.json', 'manifest.json', 'terrain.glb', 'tile.json', 'tile-movers.json', 'movers.json',
                                     'font.json', 'window.json', 'vertex-streams.json', 'tile-emitters.json'})


class ContentAddressCheck(NamedTuple):
    pinned_sha256_by_relative: dict
    refused_keys: set
    mismatches: list


def bundle_folder_of(store_relative):
    parts = store_relative.split('/')
    for depth in BUNDLE_FOLDER_DEPTHS:
        if len(parts) > depth + 1 and BUNDLE_FOLDER_PATTERN.fullmatch(parts[depth]):
            return '/'.join(parts[:depth + 1])
    return None


def hash_named_sha256(store_relative):
    match = HASH_NAMED_FILE_PATTERN.search(store_relative.rpartition('/')[2])
    return match.group(1) if match else None


def content_address_check(files, store_relative_of, bundle_key_of, whole_bundle_keys, group_key_of):
    bundle_files = defaultdict(list)
    for file in files:
        if bundle_key_of(file) in whole_bundle_keys:
            bundle_files[bundle_key_of(file)].append(file)
    bundle_files = {bundle_key: members for bundle_key, members in bundle_files.items()
                    if any(store_relative_of(file).rpartition('/')[2] in BUNDLE_NAMED_FILE_NAMES for file in members)}
    checked = [file for file in files if hash_named_sha256(store_relative_of(file)) or bundle_key_of(file) in bundle_files]
    with ThreadPoolExecutor(max_workers=PIN_CHECK_WORKER_COUNT) as hashing_pool:
        sha256_by_relative = dict(zip((file.relative for file in checked), hashing_pool.map(lambda file: sha256_of_file(file.path), checked)))
    pinned, refused_keys, mismatches = {}, set(), []
    for file in checked:
        named_sha256 = hash_named_sha256(store_relative_of(file))
        if named_sha256 is None:
            continue
        if sha256_by_relative[file.relative] == named_sha256:
            pinned[file.relative] = named_sha256
        else:
            refused_keys.add(group_key_of(file))
            mismatches.append({'path': file.relative, 'pinSha256': named_sha256, 'sha256': sha256_by_relative[file.relative]})
    for bundle_key, members in bundle_files.items():
        bundle_sha256 = bundle_key.rpartition('/')[2]
        named_members = [file for file in members if sha256_by_relative[file.relative] == bundle_sha256]
        if named_members:
            pinned.update({file.relative: bundle_sha256 for file in named_members})
        else:
            refused_keys.add(group_key_of(members[0]))
            mismatches.append({'path': bundle_key, 'pinSha256': bundle_sha256, 'sha256': None})
    return ContentAddressCheck(pinned, refused_keys, mismatches)
