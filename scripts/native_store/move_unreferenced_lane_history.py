from __future__ import annotations

import argparse
from collections import defaultdict
import contextlib
from datetime import datetime
import json
import os
from pathlib import Path
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS_ROOT))

from native_store.cold_file_moves import (COLD_MOVES_FOLDER_NAME, ColdArtifactsError, copy_surveyed_files_to_cold_folder, distinct_bytes,
                                          first_name_by_source_file, publish_cold_manifest_and_remove_sources, read_cold_manifest,
                                          require_cold_free_bytes, require_cold_root, restore_cold_folder)
from native_store.converter_cache_identity import CONVERTER_IDENTITY_RULE, current_converter_identity
from native_store.interprocess_lock import (ARTIFACTS_FOLDER_NAME, LANE_STORES_FOLDER_NAME, LANE_WORK_FOLDER_NAME, InterprocessLockError,
                                            lane_sharing_lock, shared_store_publish_lock)
from native_store.lane_history_holders import kept_holder_breakdown
from native_store.lane_history_references import lane_reference_sources, plain_directory_entries, served_store_root_and_catalog
from native_store.lane_history_survey import CONTENT_FOLDER_PATTERN, MOVED_UNIT, area_of_relative, converter_report, survey_lane_history
from native_store.merge_lane_store import MAIN_CHECKOUT_STORE_PARTS, main_checkout_root, read_git_checkout_paths
from native_store.store_paths import refuse_reparse_points
from native_store.unit_ledger import run_at_below_normal_priority
from native_store.verified_file_writes import sha256_hex

LANE_HISTORY_DESCRIPTION = ('Move the unreferenced history of every lane store of a linked worktree checkout to an HDD cold root. A file under '
                            '<lane>/l2 or a lane converter folder stays when the lane catalog pin walk, a sealed unit receipt or the served '
                            'public/l2 catalog pin walk reaches it, or when it sits in a content folder an index record of the current or an '
                            'unverified converter identity names; a stale content folder moves whole with its index records. Every other file whose '
                            'every hard link is also unreferenced is copied with verified hashes and its modification time, then removed once every '
                            'reference source reads back unchanged. --plan reports the bytes freed per lane and folder without writing; --restore '
                            'brings a moved history back from its manifest.')
CONTENT_FOLDERS_LABEL = '<content folders>'
AREA_ROOT_FILES_LABEL = '.'
HISTORY_FOLDER_PREFIX = 'history-'


def require_history_checkout(checkout):
    checkout = refuse_reparse_points(checkout)
    checkout_paths = read_git_checkout_paths(checkout)
    if checkout_paths.git_directory == checkout_paths.common_directory:
        raise ColdArtifactsError(f'the main checkout lane stores move only with the owner: {checkout}')
    if checkout_paths.top_level != checkout:
        raise ColdArtifactsError(f'name the checkout root {checkout_paths.top_level}, not {checkout}')
    lane_stores_root = refuse_reparse_points(checkout / ARTIFACTS_FOLDER_NAME / LANE_STORES_FOLDER_NAME)
    if not lane_stores_root.is_dir():
        raise ColdArtifactsError(f'the checkout has no lane stores: {lane_stores_root}')
    return checkout, lane_stores_root


def lane_names_of(lane_stores_root):
    return tuple(entry.name for entry in plain_directory_entries(lane_stores_root) if entry.is_dir(follow_symlinks=False))


def report_folder_of(areas, relative):
    area, area_relative = area_of_relative(areas, relative)
    top, separator, _ = area_relative.partition('/')
    if not separator:
        return area.lane, area.area, AREA_ROOT_FILES_LABEL
    return area.lane, area.area, CONTENT_FOLDERS_LABEL if area.is_converter and CONTENT_FOLDER_PATTERN.fullmatch(top) else top


def bytes_freed_by_lane_and_folder(areas, movable):
    first_names = first_name_by_source_file(movable)
    lanes = defaultdict(lambda: defaultdict(lambda: {'files': 0, 'bytesFreed': 0, 'byFolder': defaultdict(int)}))
    for file in movable:
        lane, area, folder = report_folder_of(areas, file.relative)
        lanes[lane][area]['files'] += 1
        if first_names[file.source_file] == file.relative:
            lanes[lane][area]['bytesFreed'] += file.byte_count
            lanes[lane][area]['byFolder'][folder] += file.byte_count
    return json.loads(json.dumps(lanes))


def history_report(lane_stores_root, survey, plan_only):
    return {'planOnly': plan_only, 'laneStores': lane_stores_root.as_posix(), 'lanesSurveyed': list(survey.lane_names),
            'servedCatalogSha256': sha256_hex(survey.served.catalog_bytes), 'filesToMove': len(survey.movable),
            'bytesFreed': distinct_bytes(survey.movable), 'lanes': bytes_freed_by_lane_and_folder(survey.areas, survey.movable),
            'contentFoldersMoved': sum(outcome == MOVED_UNIT for outcome in survey.unit_outcomes.values()),
            'contentFoldersKeptWhole': sum(outcome != MOVED_UNIT for outcome in survey.unit_outcomes.values()),
            'converters': converter_report(survey), 'converterIdentity': {**current_converter_identity(), 'rule': CONVERTER_IDENTITY_RULE},
            'unreferencedNamesKept': len(survey.kept), 'unreferencedBytesKept': distinct_bytes(survey.kept)}


def plan_lane_history(checkout):
    checkout, lane_stores_root = require_history_checkout(checkout)
    survey = survey_lane_history(checkout, lane_stores_root, lane_names_of(lane_stores_root))
    return {**history_report(lane_stores_root, survey, True),
            'unreferencedKeptByHolder': kept_holder_breakdown(lane_stores_root, survey.references_by_lane, survey.served, survey.kept)}


def require_references_unchanged(checkout, lane_stores_root, survey):
    if lane_names_of(lane_stores_root) != survey.lane_names:
        raise ColdArtifactsError(f'the lane list changed during the move ({", ".join(survey.lane_names)} were locked); nothing was removed')
    for lane_name, sources in survey.sources_by_lane.items():
        if lane_reference_sources(lane_stores_root / lane_name).state() != sources.state():
            raise ColdArtifactsError(f'the catalog, seals or converter index of lane {lane_name} changed during the move; nothing was removed')
    if served_store_root_and_catalog(checkout)[1] != survey.served.catalog_bytes:
        raise ColdArtifactsError('the served public/l2 catalog changed during the move; nothing was removed')


def emptied_folder_candidates(lane_stores_root, areas, moved):
    for file in moved:
        area, area_relative = area_of_relative(areas, file.relative)
        parts = area_relative.split('/')
        for depth in range(1, len(parts)):
            yield lane_stores_root / area.lane / area.area / '/'.join(parts[:depth])


def remove_emptied_folders(lane_stores_root, areas, moved):
    folders = set(emptied_folder_candidates(lane_stores_root, areas, moved))
    for folder in sorted(folders, key=lambda folder: len(folder.parts), reverse=True):
        with os.scandir(folder) as entries:
            is_empty = next(entries, None) is None
        if is_empty:
            os.rmdir(folder)


def unused_history_name(cold_checkout_folder, pointer_folder, date_text):
    suffix = 0
    while True:
        name = HISTORY_FOLDER_PREFIX + date_text + (f'-{suffix}' if suffix else '')
        if not (cold_checkout_folder / name).exists() and not (pointer_folder / (name + '.json')).exists():
            return name
        suffix += 1


@contextlib.contextmanager
def held_lane_and_served_store_locks(checkout, lane_stores_root):
    lane_names = lane_names_of(lane_stores_root)
    with contextlib.ExitStack() as held_locks:
        for lane_name in lane_names:
            held_locks.enter_context(lane_sharing_lock(refuse_reparse_points(lane_stores_root / lane_name) / LANE_WORK_FOLDER_NAME))
        held_locks.enter_context(shared_store_publish_lock(main_checkout_root(checkout).joinpath(*MAIN_CHECKOUT_STORE_PARTS)))
        yield lane_names


def move_lane_history(checkout, cold_root, today=None):
    checkout, lane_stores_root = require_history_checkout(checkout)
    cold_root = require_cold_root(cold_root, lane_stores_root)
    with held_lane_and_served_store_locks(checkout, lane_stores_root) as locked_lane_names:
        survey = survey_lane_history(checkout, lane_stores_root, locked_lane_names)
        report = history_report(lane_stores_root, survey, False)
        require_cold_free_bytes(cold_root, report['bytesFreed'])
        pointer_folder = checkout / ARTIFACTS_FOLDER_NAME / COLD_MOVES_FOLDER_NAME
        history_name = unused_history_name(cold_root / checkout.name, pointer_folder, (today or datetime.now().astimezone().date()).isoformat())
        cold_folder, pointer_path = cold_root / checkout.name / history_name, pointer_folder / (history_name + '.json')
        rows = copy_surveyed_files_to_cold_folder(cold_folder, survey.movable, {file.source_file: survey.pinned_sha256_by_relative[file.relative]
                                                                              for file in survey.movable
                                                                              if file.relative in survey.pinned_sha256_by_relative})
        require_references_unchanged(checkout, lane_stores_root, survey)
        publish_cold_manifest_and_remove_sources(lane_stores_root, cold_folder, rows, survey.movable, pointer_path)
        remove_emptied_folders(lane_stores_root, survey.areas, survey.movable)
    return {**report, 'coldFolder': cold_folder.as_posix(), 'pointer': pointer_path.as_posix()}


def restore_lane_history(pointer_path):
    lane_stores_root = Path(read_cold_manifest(pointer_path)['sourceFolder'])
    if not (lane_stores_root.name == LANE_STORES_FOLDER_NAME and lane_stores_root.parent.name == ARTIFACTS_FOLDER_NAME):
        raise ColdArtifactsError(f'the manifest does not name a lane stores folder: {lane_stores_root}')
    checkout, lane_stores_root = require_history_checkout(lane_stores_root.parents[1])
    with held_lane_and_served_store_locks(checkout, lane_stores_root):
        return restore_cold_folder(pointer_path)


def main(argv=None):
    parser = argparse.ArgumentParser(description=LANE_HISTORY_DESCRIPTION)
    parser.add_argument('checkout', type=Path, nargs='?')
    parser.add_argument('--cold-root', type=Path)
    parser.add_argument('--plan', action='store_true')
    parser.add_argument('--restore', type=Path)
    arguments = parser.parse_args(argv)
    try:
        run_at_below_normal_priority()
        if arguments.restore is not None:
            report = restore_lane_history(arguments.restore)
        elif arguments.checkout is None:
            raise ColdArtifactsError('name the linked worktree checkout whose lane history moves')
        elif arguments.plan:
            report = plan_lane_history(arguments.checkout)
        elif arguments.cold_root is None:
            raise ColdArtifactsError('a move needs --cold-root')
        else:
            report = move_lane_history(arguments.checkout, arguments.cold_root)
    except (ValueError, OSError, InterprocessLockError) as error:
        print(f'Lane history move refused: {error}', file=sys.stderr)
        return 1
    print(json.dumps(report, indent=1, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(main())
