from __future__ import annotations

import os
from pathlib import Path
import re

SCRIPTS_FOLDER_NAME = 'scripts'
SCRIPT_SOURCE_SUFFIXES = ('.py', '.mjs', '.js', '.cjs', '.ts', '.ps1', '.json')
SKIPPED_SCRIPT_FOLDER_NAMES = frozenset({'__pycache__', 'node_modules'})
ARTIFACTS_PATH_PATTERN = re.compile(r'artifacts/[A-Za-z0-9_.@-]+(?:/[A-Za-z0-9_.@-]+)*')
REPORTED_PINNED_PATH_COUNT = 20


def script_source_paths(scripts_root):
    for directory, folder_names, file_names in os.walk(scripts_root):
        folder_names[:] = sorted(name for name in folder_names if name not in SKIPPED_SCRIPT_FOLDER_NAMES)
        for file_name in sorted(file_names):
            if file_name.endswith(SCRIPT_SOURCE_SUFFIXES):
                yield Path(directory) / file_name


def script_pinned_artifact_paths(checkout):
    pinned_paths = set()
    for source_path in script_source_paths(Path(checkout) / SCRIPTS_FOLDER_NAME):
        text = source_path.read_text(encoding='utf-8', errors='replace').replace('\\\\', '/').replace('\\', '/')
        pinned_paths.update(match.group(0).rstrip('/.').casefold() for match in ARTIFACTS_PATH_PATTERN.finditer(text))
    return pinned_paths


def pinned_paths_message(pinned_paths):
    listed = sorted(pinned_paths)
    more = f' and {len(listed) - REPORTED_PINNED_PATH_COUNT} more' if len(listed) > REPORTED_PINNED_PATH_COUNT else ''
    return ', '.join(listed[:REPORTED_PINNED_PATH_COUNT]) + more
