from __future__ import annotations

import argparse
from collections import defaultdict
import contextlib
from datetime import datetime
import json
from pathlib import Path
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS_ROOT))

from native_assets import implementation_hash
from native_store.approved_move_names import require_approved_move_names, write_move_names
from native_store.cold_file_moves import (COLD_MOVES_FOLDER_NAME, ColdArtifactsError, distinct_bytes, emptied_folder_candidates,
                                          first_name_by_source_file, free_space_report, freed_bytes, names_by_source_file, remove_emptied_folders,
                                          plan_runs_in_any_window, require_cold_free_bytes, require_cold_root, require_cold_root_on_an_ssd,
                                          require_ssd_cold_root_drive_letter)
from native_store.cold_move_manifest import (LANE_HISTORY_MOVE_KIND, bytes_already_in_cold_folder, cold_folder_to_resume,
                                             cold_folder_to_resume_or_start, move_files_to_cold_folder, read_cold_manifest,
                                             require_no_reserved_names, run_cold_folder_restore)
from native_store.cold_move_schedule import start_cold_move_window_guard
from native_store.converter_cache_identity import CONVERTER_IDENTITY_RULE
from native_store.interprocess_lock import (ARTIFACTS_FOLDER_NAME, LANE_STORES_FOLDER_NAME, LANE_WORK_FOLDER_NAME, InterprocessLockError,
                                            lane_sharing_lock, shared_store_publish_lock)
from native_store.lane_history_holders import kept_holder_breakdown
from native_store.lane_history_references import lane_reference_sources, plain_directory_entries, served_store_root_and_catalog
from native_store.lane_history_survey import CONTENT_FOLDER_PATTERN, MOVED_UNIT, area_of_relative, converter_report, survey_lane_history
from native_store.merge_lane_store import MAIN_CHECKOUT_STORE_PARTS, main_checkout_root, read_git_checkout_paths, require_sha256
from native_store.repository_pinned_paths import repository_pins
from native_store.served_store_prune import SERVED_STORE_PATH, unreferenced_served_files
from native_store.store_paths import refuse_reparse_points
from native_store.unit_ledger import run_at_below_normal_priority
from native_store.verified_file_writes import sha256_hex

LANE_HISTORY_DESCRIPTION = ('Move the unreferenced history of every lane store of a linked worktree checkout to a cold root on the SSD D: or E:. A file under '
                            '<lane>/l2, a lane converter folder or the actor sound table inputs stays when the lane catalog pin walk, a sealed unit '
                            'receipt, a sealed recipe, a lane or served combat-audio manifest, the served public/l2 catalog pin walk, or a path or '
                            'SHA-256 name the scripts, recipes and tests pin reaches it, or when it sits in a '
                            'content folder an index record of the current or an unverified converter identity names; a stale content folder moves '
                            'whole with its index records, and stays whole when a file of it differs from its pin. With --move-linked-stale-folders '
                            'a stale folder moves even when some of its files have names elsewhere. A move needs the reviewed plan: the expected '
                            'served and lane catalogs, the converter identity and the approved names list. It copies with fsync, verifies every copy '
                            'from disk, writes the manifest and pointer durably and removes each content folder or bundle all or nothing.')
CONTENT_FOLDERS_LABEL = '<content folders>'
AREA_ROOT_FILES_LABEL = '.'
HISTORY_FOLDER_PREFIX = 'history-'
REPORTED_PIN_MISMATCH_COUNT = 50
RESTORE_COMMAND = 'python -B scripts/native_store/move_unreferenced_lane_history.py --restore {pointer}'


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
    first_names, name_counts = first_name_by_source_file(movable), names_by_source_file(movable)
    lanes = defaultdict(lambda: defaultdict(lambda: {'files': 0, 'bytesFreed': 0, 'byFolder': defaultdict(int)}))
    for file in movable:
        lane, area, folder = report_folder_of(areas, file.relative)
        lanes[lane][area]['files'] += 1
        if first_names[file.source_file] == file.relative and name_counts[file.source_file] == file.link_count:
            lanes[lane][area]['bytesFreed'] += file.byte_count
            lanes[lane][area]['byFolder'][folder] += file.byte_count
    return json.loads(json.dumps(lanes))


def lane_catalog_sha256s(survey):
    return {lane: sha256_hex(sources.catalog_bytes) for lane, sources in survey.sources_by_lane.items() if sources.catalog_bytes is not None}


def history_report(lane_stores_root, survey, plan_only, cold_root, require_before_next_window):
    bytes_copied, bytes_freed = distinct_bytes(survey.movable), freed_bytes(survey.movable)
    return {'planOnly': plan_only, 'laneStores': lane_stores_root.as_posix(), 'lanesSurveyed': list(survey.lane_names),
            'servedCatalogSha256': sha256_hex(survey.served.catalog_bytes), 'laneCatalogSha256s': lane_catalog_sha256s(survey),
            'filesToMove': len(survey.movable), 'bytesCopied': bytes_copied, 'bytesFreed': bytes_freed,
            'lanes': bytes_freed_by_lane_and_folder(survey.areas, survey.movable),
            'contentFoldersMoved': sum(outcome == MOVED_UNIT for outcome in survey.unit_outcomes.values()),
            'contentFoldersKeptWhole': sum(outcome != MOVED_UNIT for outcome in survey.unit_outcomes.values()),
            'converters': converter_report(survey), 'converterIdentity': {**survey.converter_identity, 'rule': CONVERTER_IDENTITY_RULE},
            'filesRefusedForPinMismatch': survey.files_refused_for_pin_mismatch, 'pinMismatches': survey.pin_mismatches[:REPORTED_PIN_MISMATCH_COUNT],
            'keptForRepositoryPins': len(survey.kept_for_repository_pins),
            'unreferencedNamesKept': len(survey.kept), 'unreferencedBytesKept': distinct_bytes(survey.kept),
            'freeSpace': free_space_report(lane_stores_root, cold_root, bytes_copied, bytes_freed,
                                           bytes_already_in_the_history_folder_to_resume(lane_stores_root, cold_root, survey.movable,
                                                                                         require_before_next_window))}


def bytes_already_in_the_history_folder_to_resume(lane_stores_root, cold_root, files, require_before_next_window):
    if cold_root is None:
        return 0
    require_before_next_window()
    checkout = lane_stores_root.parents[1]
    resume_folder = cold_folder_to_resume(Path(cold_root) / checkout.name, HISTORY_FOLDER_PREFIX, checkout / ARTIFACTS_FOLDER_NAME / COLD_MOVES_FOLDER_NAME)
    return bytes_already_in_cold_folder(resume_folder, files, require_before_next_window)


def then_served_prune_report(checkout, lane_stores_root, survey, cold_root):
    served_files, _, _ = unreferenced_served_files(survey.served.root, survey.served.paths, repository_pins(checkout))
    combined = survey.movable + [file._replace(relative=f'{SERVED_STORE_PATH}/{file.relative}') for file in served_files]
    bytes_copied, bytes_freed = distinct_bytes(combined), freed_bytes(combined)
    return {'thenServedPrune': {'servedFilesBeforeContentAddressChecks': len(served_files), 'filesToMove': len(combined),
                                'bytesCopied': bytes_copied, 'bytesFreed': bytes_freed,
                                'freeSpace': free_space_report(lane_stores_root, cold_root, bytes_copied, bytes_freed,
                                                               bytes_already_in_the_history_folder_to_resume(lane_stores_root, cold_root,
                                                                                                             survey.movable, plan_runs_in_any_window))}}


def plan_lane_history(checkout, move_linked_stale_folders=False, with_served_prune=False, cold_root=None, names_out=None):
    cold_root = None if cold_root is None else require_cold_root_on_an_ssd(cold_root)
    checkout, lane_stores_root = require_history_checkout(checkout)
    survey = survey_lane_history(checkout, lane_stores_root, lane_names_of(lane_stores_root), move_linked_stale_folders)
    require_no_reserved_names(survey.movable)
    report = {**history_report(lane_stores_root, survey, True, cold_root, plan_runs_in_any_window), 'moveLinkedStaleFolders': move_linked_stale_folders,
              'unreferencedKeptByHolder': kept_holder_breakdown(lane_stores_root, survey.references_by_lane, survey.served, survey.kept)}
    if names_out is not None:
        report.update(write_move_names(names_out, survey.movable))
    return {**report, **then_served_prune_report(checkout, lane_stores_root, survey, cold_root)} if with_served_prune else report


def require_reviewed_plan(survey, reviewed_plan):
    served_sha256 = sha256_hex(survey.served.catalog_bytes)
    if served_sha256 != reviewed_plan['servedCatalogSha256']:
        raise ColdArtifactsError(f'the served catalog is {served_sha256}, not the reviewed {reviewed_plan["servedCatalogSha256"]}; nothing moves')
    if lane_catalog_sha256s(survey) != reviewed_plan['laneCatalogSha256s']:
        raise ColdArtifactsError(f'the lane catalogs are {lane_catalog_sha256s(survey)}, not the reviewed {reviewed_plan["laneCatalogSha256s"]}; nothing moves')
    converter_sha256 = implementation_hash()
    if converter_sha256 != reviewed_plan['converterSha256']:
        raise ColdArtifactsError(f'the converter identity is {converter_sha256}, not the reviewed {reviewed_plan["converterSha256"]}; nothing moves')
    return require_approved_move_names(survey.movable, reviewed_plan['approvedNames'], reviewed_plan['approvedNamesSha256'])


def require_references_unchanged(checkout, lane_stores_root, survey):
    if lane_names_of(lane_stores_root) != survey.lane_names:
        raise ColdArtifactsError(f'the lane list changed during the move ({", ".join(survey.lane_names)} were locked)')
    for lane_name, sources in survey.sources_by_lane.items():
        if lane_reference_sources(lane_stores_root / lane_name).state() != sources.state():
            raise ColdArtifactsError(f'the catalog, seals or converter index of lane {lane_name} changed during the move')
    if served_store_root_and_catalog(checkout)[1] != survey.served.catalog_bytes:
        raise ColdArtifactsError('the served public/l2 catalog changed during the move')


def emptied_lane_folders(lane_stores_root, areas, groups):
    for group in groups:
        for file in group:
            area, area_relative = area_of_relative(areas, file.relative)
            yield from emptied_folder_candidates(lane_stores_root / area.lane / area.area, area_relative)


@contextlib.contextmanager
def held_lane_and_served_store_locks(checkout, lane_stores_root):
    lane_names = lane_names_of(lane_stores_root)
    with contextlib.ExitStack() as held_locks:
        for lane_name in lane_names:
            held_locks.enter_context(lane_sharing_lock(refuse_reparse_points(lane_stores_root / lane_name) / LANE_WORK_FOLDER_NAME))
        held_locks.enter_context(shared_store_publish_lock(main_checkout_root(checkout).joinpath(*MAIN_CHECKOUT_STORE_PARTS)))
        yield lane_names


def move_lane_history(checkout, cold_root, reviewed_plan, today=None, move_linked_stale_folders=False):
    for field in ('servedCatalogSha256', 'converterSha256', 'approvedNamesSha256'):
        require_sha256(reviewed_plan[field], field)
    checkout, lane_stores_root = require_history_checkout(checkout)
    window_guard = start_cold_move_window_guard(require_ssd_cold_root_drive_letter(cold_root), 'lane history move')
    cold_root = require_cold_root(cold_root, lane_stores_root)
    with held_lane_and_served_store_locks(checkout, lane_stores_root) as locked_lane_names:
        survey = survey_lane_history(checkout, lane_stores_root, locked_lane_names, move_linked_stale_folders)
        approved_names_not_moving = require_reviewed_plan(survey, reviewed_plan)
        report = {**history_report(lane_stores_root, survey, False, cold_root, window_guard.require_before_next_window),
                  'approvedNamesNotMoving': approved_names_not_moving}
        pointer_folder = checkout / ARTIFACTS_FOLDER_NAME / COLD_MOVES_FOLDER_NAME
        window_guard.require_before_next_window()
        cold_folder, resumed = cold_folder_to_resume_or_start(cold_root / checkout.name, HISTORY_FOLDER_PREFIX, pointer_folder,
                                                              (today or datetime.now().astimezone().date()).isoformat())
        require_cold_free_bytes(cold_root, report['bytesCopied'] - bytes_already_in_cold_folder(cold_folder, survey.movable,
                                                                                                window_guard.require_before_next_window))
        pointer_path = pointer_folder / (cold_folder.name + '.json')
        pins_by_source_file = {file.source_file: survey.pinned_sha256_by_relative[file.relative] for file in survey.movable
                               if file.relative in survey.pinned_sha256_by_relative}
        removed_groups, refused_groups, reused_cold_copies = move_files_to_cold_folder(
            LANE_HISTORY_MOVE_KIND, lane_stores_root, cold_folder, pointer_path, survey.groups, pins_by_source_file,
            lambda: require_references_unchanged(checkout, lane_stores_root, survey), window_guard.require_before_next_window,
            'a re-run after the window moves the names still in place into a new cold folder')
        remove_emptied_folders(emptied_lane_folders(lane_stores_root, survey.areas, removed_groups))
    return {**report, 'coldFolder': cold_folder.as_posix(), 'pointer': pointer_path.as_posix(), 'resumedColdFolder': resumed,
            'reusedColdCopies': reused_cold_copies, 'removedGroups': len(removed_groups), 'refusedGroups': refused_groups,
            'restoreCommand': RESTORE_COMMAND.format(pointer=pointer_path.as_posix())}


def run_lane_history_restore(pointer_path):
    manifest = read_cold_manifest(pointer_path, LANE_HISTORY_MOVE_KIND)
    lane_stores_root = Path(manifest['sourceFolder'])
    if not (lane_stores_root.name == LANE_STORES_FOLDER_NAME and lane_stores_root.parent.name == ARTIFACTS_FOLDER_NAME):
        raise ColdArtifactsError(f'the manifest does not name a lane stores folder: {lane_stores_root}')
    checkout, lane_stores_root = require_history_checkout(lane_stores_root.parents[1])
    window_guard = start_cold_move_window_guard(manifest['coldFolder'], 'lane history restore')
    with held_lane_and_served_store_locks(checkout, lane_stores_root):
        return run_cold_folder_restore(pointer_path, LANE_HISTORY_MOVE_KIND, window_guard.require_before_next_window)


def reviewed_plan_of(arguments):
    lane_catalog_sha256s = dict(pair.split('=', 1) for pair in arguments.expected_lane_catalog_sha256)
    for lane, sha256 in lane_catalog_sha256s.items():
        require_sha256(sha256, f'expected lane catalog sha256 of {lane}')
    return {'servedCatalogSha256': arguments.expected_served_catalog_sha256, 'laneCatalogSha256s': lane_catalog_sha256s,
            'converterSha256': arguments.expected_converter_sha256, 'approvedNames': arguments.approved_names,
            'approvedNamesSha256': arguments.approved_names_sha256}


def main(argv=None):
    parser = argparse.ArgumentParser(description=LANE_HISTORY_DESCRIPTION)
    parser.add_argument('checkout', type=Path, nargs='?')
    parser.add_argument('--cold-root', type=Path)
    parser.add_argument('--plan', action='store_true')
    parser.add_argument('--names-out', type=Path)
    parser.add_argument('--move-linked-stale-folders', action='store_true')
    parser.add_argument('--with-served-prune', action='store_true')
    parser.add_argument('--expected-served-catalog-sha256')
    parser.add_argument('--expected-lane-catalog-sha256', action='append', default=[], metavar='LANE=SHA256')
    parser.add_argument('--expected-converter-sha256')
    parser.add_argument('--approved-names', type=Path)
    parser.add_argument('--approved-names-sha256')
    parser.add_argument('--restore', type=Path)
    arguments = parser.parse_args(argv)
    try:
        run_at_below_normal_priority()
        if arguments.restore is not None:
            report = run_lane_history_restore(arguments.restore)
        elif arguments.checkout is None:
            raise ColdArtifactsError('name the linked worktree checkout whose lane history moves')
        elif arguments.plan:
            report = plan_lane_history(arguments.checkout, arguments.move_linked_stale_folders, arguments.with_served_prune, arguments.cold_root,
                                       arguments.names_out)
        elif arguments.with_served_prune:
            raise ColdArtifactsError('--with-served-prune is plan-only; the served prune moves through move_unreferenced_served_files.py')
        elif arguments.cold_root is None or arguments.approved_names is None:
            raise ColdArtifactsError('a move needs --cold-root and the reviewed plan: --expected-served-catalog-sha256, '
                                     '--expected-lane-catalog-sha256 per lane, --expected-converter-sha256, --approved-names and --approved-names-sha256')
        else:
            report = move_lane_history(arguments.checkout, arguments.cold_root, reviewed_plan_of(arguments),
                                       move_linked_stale_folders=arguments.move_linked_stale_folders)
    except (ValueError, OSError, InterprocessLockError) as error:
        print(f'Lane history move refused: {error}', file=sys.stderr)
        return 1
    print(json.dumps(report, indent=1, sort_keys=True))
    return 1 if report.get('refusedGroups') else 0


if __name__ == '__main__':
    sys.exit(main())
