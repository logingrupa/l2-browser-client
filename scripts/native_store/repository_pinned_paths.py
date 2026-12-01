from __future__ import annotations

import os
from pathlib import Path
import re
from typing import NamedTuple

PINNING_SOURCE_FOLDER_NAMES = ('scripts', 'recipes', 'tests')
PINNING_SOURCE_SUFFIXES = ('.py', '.mjs', '.js', '.cjs', '.ts', '.tsx', '.ps1', '.json', '.jsonl', '.yaml', '.yml', '.toml', '.txt', '.md')
SKIPPED_SOURCE_FOLDER_NAMES = frozenset({'__pycache__', 'node_modules'})
PINNED_PATH_PATTERN = re.compile(r'(?:artifacts|public/l2|(?<![A-Za-z0-9_.@-])/l2)(?:/[A-Za-z0-9_.@-]+)+')
STORE_RESOURCE_PREFIX = '/l2/'
SERVED_STORE_PREFIX = 'public/l2/'
SHA256_TOKEN_PATTERN = re.compile(r'(?<![0-9a-fA-F])[0-9a-fA-F]{64}(?![0-9a-fA-F])')
REPORTED_PINNED_PATH_COUNT = 20


class RepositoryPins(NamedTuple):
    paths: frozenset
    sha256_tokens: frozenset


def pinning_source_paths(checkout):
    for folder_name in PINNING_SOURCE_FOLDER_NAMES:
        for directory, folder_names, file_names in os.walk(Path(checkout) / folder_name):
            folder_names[:] = sorted(name for name in folder_names if name not in SKIPPED_SOURCE_FOLDER_NAMES)
            for file_name in sorted(file_names):
                if file_name.endswith(PINNING_SOURCE_SUFFIXES):
                    yield Path(directory) / file_name


def normalized_pinned_path(text):
    path = text.rstrip('/.').casefold()
    return SERVED_STORE_PREFIX + path[len(STORE_RESOURCE_PREFIX):] if path.startswith(STORE_RESOURCE_PREFIX) else path


def repository_pins(checkout):
    paths, sha256_tokens = set(), set()
    for source_path in pinning_source_paths(checkout):
        text = source_path.read_text(encoding='utf-8', errors='replace').replace('\\\\', '/').replace('\\', '/')
        paths.update(normalized_pinned_path(match.group(0)) for match in PINNED_PATH_PATTERN.finditer(text))
        sha256_tokens.update(match.group(0).casefold() for match in SHA256_TOKEN_PATTERN.finditer(text))
    return RepositoryPins(frozenset(paths), frozenset(sha256_tokens))


def pins_below(pins, roots):
    folded_roots = [root.casefold().rstrip('/') + '/' for root in roots]
    return pins._replace(paths=frozenset(path for path in pins.paths if any(path.startswith(root) for root in folded_roots)))


def is_pinned(path, pins):
    folded = path.casefold()
    if any(token.casefold() in pins.sha256_tokens for token in SHA256_TOKEN_PATTERN.findall(folded)):
        return True
    while True:
        if folded in pins.paths:
            return True
        if '/' not in folded:
            return False
        folded = folded.rpartition('/')[0]


def pinned_paths_message(paths):
    listed = sorted(paths)
    more = f' and {len(listed) - REPORTED_PINNED_PATH_COUNT} more' if len(listed) > REPORTED_PINNED_PATH_COUNT else ''
    return ', '.join(listed[:REPORTED_PINNED_PATH_COUNT]) + more
