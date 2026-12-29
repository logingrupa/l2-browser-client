from __future__ import annotations

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import contextlib
import json
import os
from pathlib import Path
import sys
from typing import NamedTuple

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS_ROOT))

from native_store.examined_file_record import read_examined_file_record
from native_store.hard_link_name_limit import (AT_THE_NAME_LIMIT_RULE, MAXIMUM_NAMES_PER_SHARED_FILE, files_near_the_name_limit,
                                               name_counts_after_the_links)
from native_store.file_identity import DEVICE_POSITION, SIZE_POSITION
from native_store.identical_file_sharing import (FileHashOutcome, IdenticalFileSharingError, PlannedLink, planned_links, replace_name_by_hard_link,
                                                 sha256_of_file_with_identity)
from native_store.interprocess_lock import (LANE_STORE_FOLDER_NAME, LANE_WORK_FOLDER_NAME, InterprocessLockError, lane_sharing_lock,
                                            shared_store_publish_lock)
from native_store.merge_lane_store import require_main_checkout, require_main_checkout_store_target
from native_store.lane_sharing_candidates import CHANGED_DURING_THE_RUN_RULE, LaneSurveyor, SharingCandidate, lane_relative_file_paths
from native_store.share_identical_lane_files import (file_type_of, first_names_of_files_without_a_name_left, require_lane_stores_root,
                                                     shared_bytes_by, temporary_links_folder)
from native_store.store_paths import REPARSE_POINT_ATTRIBUTE, refuse_reparse_points
from native_store.unit_ledger import run_at_below_normal_priority

SHARED_STORE_COPY_RELINKING_DESCRIPTION = ('Replace each file of the shared store public/l2 that holds the same bytes as the lane store file at '
                                           'the same store path by a hard link of that lane file, without changing a path or a byte, under the '
                                           'lock of every lane; --plan takes no lock, hashes the same files and reports what a run would do.')
SHARED_STORE_PARTS = ('public', 'l2')
ON_ANOTHER_VOLUME_RULE = 'on-another-volume'
DIFFERS_IN_SIZE_RULE = 'differs-in-size'
DIFFERS_IN_BYTES_RULE = 'differs-in-bytes'
FILE_HASHING_THREAD_COUNT = 12


class SharedStoreCopy(NamedTuple):
    shared_name: SharingCandidate
    lane_name: SharingCandidate


class PairedCopies(NamedTuple):
    copies: list
    paired_names: int
    names_already_one_file: int
    skipped_file_count_by_rule: Counter


def require_shared_store_root(shared_store_root):
    root = Path(shared_store_root).absolute()
    if root.parts[-len(SHARED_STORE_PARTS):] != SHARED_STORE_PARTS:
        raise IdenticalFileSharingError(f'shared store root must be <project>/{"/".join(SHARED_STORE_PARTS)}: {root}')
    return refuse_reparse_points(root)


def require_no_reparse_point_below(shared_root, path, checked_folders):
    for folder in path.parents:
        if folder == shared_root:
            return
        if folder in checked_folders:
            continue
        if os.lstat(folder).st_file_attributes & REPARSE_POINT_ATTRIBUTE:
            raise IdenticalFileSharingError(f'a junction or symlink below the shared store root is refused: {folder}')
        checked_folders.add(folder)


def shared_store_name(shared_root, store_relative, checked_folders):
    path = shared_root / store_relative
    try:
        status = os.lstat(path)
    except FileNotFoundError:
        return None
    require_no_reparse_point_below(shared_root, path, checked_folders)
    if status.st_file_attributes & REPARSE_POINT_ATTRIBUTE:
        raise IdenticalFileSharingError(f'a junction or symlink below the shared store root is refused: {path}')
    return SharingCandidate(path, '/'.join((*SHARED_STORE_PARTS, store_relative)),
                            (status.st_dev, status.st_ino, status.st_size, status.st_mtime_ns), status.st_nlink)


def pairing_rule(shared_name, lane_name):
    if shared_name.identity[DEVICE_POSITION] != lane_name.identity[DEVICE_POSITION]:
        return ON_ANOTHER_VOLUME_RULE
    if shared_name.identity[SIZE_POSITION] != lane_name.identity[SIZE_POSITION]:
        return DIFFERS_IN_SIZE_RULE
    return None


def lane_store_file_names(lane_stores_root, lane_folder_name):
    surveyor = LaneSurveyor(lane_stores_root, lane_folder_name, False)
    for lane_relative_parts in lane_relative_file_paths(surveyor.lane_folder / LANE_STORE_FOLDER_NAME, (LANE_STORE_FOLDER_NAME,)):
        candidate_or_rule = surveyor.candidate_or_rule(lane_relative_parts)
        if isinstance(candidate_or_rule, SharingCandidate):
            yield candidate_or_rule


def paired_shared_store_copies(shared_root, lane_stores_root, lane_names):
    copies, names_already_one_file, skipped_file_count_by_rule = [], 0, Counter()
    paired_store_relatives, checked_folders = set(), set()
    for lane_folder_name in lane_names:
        for lane_name in lane_store_file_names(lane_stores_root, lane_folder_name):
            store_relative = lane_name.relative.split('/', 2)[2]
            if store_relative in paired_store_relatives:
                continue
            shared_name = shared_store_name(shared_root, store_relative, checked_folders)
            if shared_name is None:
                continue
            paired_store_relatives.add(store_relative)
            if shared_name.identity == lane_name.identity:
                names_already_one_file += 1
                continue
            rule = pairing_rule(shared_name, lane_name)
            if rule is None:
                copies.append(SharedStoreCopy(shared_name, lane_name))
            else:
                skipped_file_count_by_rule[rule] += 1
    return PairedCopies(copies, len(paired_store_relatives), names_already_one_file, skipped_file_count_by_rule)


def current_name_count(path):
    try:
        return os.stat(path).st_nlink
    except FileNotFoundError:
        return None


def lane_folder_of(lane_stores_root, candidate):
    return Path(lane_stores_root) / candidate.relative.split('/', 1)[0]


class CopyHasher:
    def __init__(self, lane_stores_root, lane_names, shared_store_copies):
        recorded_sha256_by_identity = {identity: sha256 for lane_folder_name in lane_names
                                       for identity, sha256 in read_examined_file_record(Path(lane_stores_root) / lane_folder_name).items()}
        unrecorded_name_by_identity = {name.identity: name for shared_store_copy in shared_store_copies for name in shared_store_copy
                                       if name.identity not in recorded_sha256_by_identity}
        with ThreadPoolExecutor(max_workers=FILE_HASHING_THREAD_COUNT) as hashing_threads:
            hashed_outcomes = list(hashing_threads.map(lambda name: sha256_of_file_with_identity(name.path, name.identity),
                                                       unrecorded_name_by_identity.values()))
        self.files_hashed = sum(1 for outcome in hashed_outcomes if outcome.skip_rule is None)
        self.outcome_by_identity = {identity: FileHashOutcome(sha256, None) for identity, sha256 in recorded_sha256_by_identity.items()}
        self.outcome_by_identity.update(zip(unrecorded_name_by_identity, hashed_outcomes))

    def identical_or_rule(self, shared_store_copy):
        lane_sha256, lane_rule = self.outcome_by_identity[shared_store_copy.lane_name.identity]
        if lane_rule is not None:
            return lane_rule
        shared_sha256, shared_rule = self.outcome_by_identity[shared_store_copy.shared_name.identity]
        if shared_rule is not None:
            return shared_rule
        return None if shared_sha256 == lane_sha256 else DIFFERS_IN_BYTES_RULE


def replace_shared_name(planned_link, temporary_links_folder_path):
    try:
        return replace_name_by_hard_link(planned_link, temporary_links_folder_path)
    except OSError as error:
        raise IdenticalFileSharingError(f'{planned_link.duplicate.path} was not replaced by a hard link of {planned_link.kept.path}; '
                                        f'every earlier name holds its own bytes or a link of identical bytes: {error}') from error


def link_shared_copies_among_themselves(copies_at_the_name_limit, hasher, lane_stores_root, plan_only, skipped_file_count_by_rule):
    sha256_by_identity, copy_by_shared_identity = {}, {}
    for shared_store_copy in copies_at_the_name_limit:
        shared_sha256, shared_rule = hasher.outcome_by_identity[shared_store_copy.shared_name.identity]
        if shared_rule is None:
            sha256_by_identity[shared_store_copy.shared_name.identity] = shared_sha256
            copy_by_shared_identity[shared_store_copy.shared_name.identity] = shared_store_copy
        else:
            skipped_file_count_by_rule[shared_rule] += 1
    made_links, names_left_apart, names_planned_by_kept_file = [], len(copy_by_shared_identity), Counter()
    for planned_link in planned_links([shared_store_copy.shared_name for shared_store_copy in copy_by_shared_identity.values()], sha256_by_identity):
        lane_name = copy_by_shared_identity[planned_link.duplicate.identity].lane_name
        names_of_kept_file = current_name_count(planned_link.kept.path)
        if names_of_kept_file is None:
            rule = CHANGED_DURING_THE_RUN_RULE
        elif names_of_kept_file + names_planned_by_kept_file[planned_link.kept.identity] >= MAXIMUM_NAMES_PER_SHARED_FILE:
            rule = AT_THE_NAME_LIMIT_RULE
        elif plan_only:
            rule = None
            names_planned_by_kept_file[planned_link.kept.identity] += 1
        else:
            rule = replace_shared_name(planned_link, temporary_links_folder(lane_folder_of(lane_stores_root, lane_name)))
        names_left_apart -= 1
        if rule is None:
            made_links.append(planned_link)
        else:
            skipped_file_count_by_rule[rule] += 1
    if names_left_apart:
        skipped_file_count_by_rule[AT_THE_NAME_LIMIT_RULE] += names_left_apart
    return made_links


def relink_shared_store_copies(shared_store_root, lane_stores_root, lane_names, plan_only):
    shared_root = require_shared_store_root(shared_store_root)
    lane_stores_root = require_lane_stores_root(lane_stores_root)
    lane_names = sorted(lane_names)
    for lane_folder_name in lane_names:
        refuse_reparse_points(lane_stores_root / lane_folder_name)
    paired = paired_shared_store_copies(shared_root, lane_stores_root, lane_names)
    skipped_file_count_by_rule = Counter(paired.skipped_file_count_by_rule)
    hasher = CopyHasher(lane_stores_root, lane_names, paired.copies)
    names_added_by_lane_identity = Counter()
    made_links, relinked_bytes_by_lane, copies_at_the_name_limit = [], Counter(), []
    for shared_store_copy in paired.copies:
        lane_name = shared_store_copy.lane_name
        names_planned_for_lane_file = names_added_by_lane_identity[lane_name.identity] if plan_only else 0
        names_of_lane_file = current_name_count(lane_name.path)
        if names_of_lane_file is None:
            skipped_file_count_by_rule[CHANGED_DURING_THE_RUN_RULE] += 1
            continue
        if names_of_lane_file + names_planned_for_lane_file >= MAXIMUM_NAMES_PER_SHARED_FILE:
            copies_at_the_name_limit.append(shared_store_copy)
            continue
        planned_link = PlannedLink(shared_store_copy.shared_name, lane_name)
        rule = hasher.identical_or_rule(shared_store_copy)
        if rule is None and not plan_only:
            rule = replace_shared_name(planned_link, temporary_links_folder(lane_folder_of(lane_stores_root, lane_name)))
        if rule is not None:
            skipped_file_count_by_rule[rule] += 1
            continue
        names_added_by_lane_identity[lane_name.identity] += 1
        made_links.append(planned_link)
        relinked_bytes_by_lane[lane_name.relative.split('/', 1)[0]] += lane_name.identity[SIZE_POSITION]
    links_within_the_shared_store = link_shared_copies_among_themselves(copies_at_the_name_limit, hasher, lane_stores_root, plan_only,
                                                                        skipped_file_count_by_rule)
    made_links.extend(links_within_the_shared_store)
    freed_file_names = first_names_of_files_without_a_name_left([made_link.duplicate for made_link in made_links])
    surveyed_names = [name for shared_store_copy in paired.copies for name in shared_store_copy]
    return {'planOnly': plan_only, 'lanes': lane_names, 'pairedNames': paired.paired_names,
            'namesAlreadyOneFile': paired.names_already_one_file, 'filesHashed': hasher.files_hashed,
            'filesSkippedByRule': dict(sorted(skipped_file_count_by_rule.items())), 'relinkedNames': len(made_links),
            'relinkedBytesByLane': dict(sorted(relinked_bytes_by_lane.items())),
            'namesLinkedWithinTheSharedStore': len(links_within_the_shared_store),
            'filesNearTheNameLimit': files_near_the_name_limit(name_counts_after_the_links(surveyed_names, made_links)),
            'freedBytes': sum(candidate.identity[SIZE_POSITION] for candidate in freed_file_names),
            'freedBytesByFileType': shared_bytes_by(file_type_of, freed_file_names)}


def main(argv=None):
    parser = argparse.ArgumentParser(description=SHARED_STORE_COPY_RELINKING_DESCRIPTION)
    parser.add_argument('shared_store_root', type=Path)
    parser.add_argument('lane_stores_root', type=Path)
    parser.add_argument('--plan', action='store_true')
    arguments = parser.parse_args(argv)
    try:
        run_at_below_normal_priority()
        if not arguments.plan:
            require_main_checkout_store_target(require_main_checkout(Path.cwd()), arguments.shared_store_root)
        lane_stores_root = require_lane_stores_root(arguments.lane_stores_root)
        lane_names = sorted(entry.name for entry in os.scandir(lane_stores_root) if entry.is_dir())
        with contextlib.ExitStack() as held_locks:
            if not arguments.plan:
                for lane_folder_name in lane_names:
                    held_locks.enter_context(lane_sharing_lock(refuse_reparse_points(lane_stores_root / lane_folder_name) / LANE_WORK_FOLDER_NAME))
                held_locks.enter_context(shared_store_publish_lock(arguments.shared_store_root))
            report = relink_shared_store_copies(arguments.shared_store_root, lane_stores_root, lane_names, arguments.plan)
    except (ValueError, OSError, InterprocessLockError) as error:
        print(str(error), file=sys.stderr)
        return 1
    print(json.dumps(report, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(main())
