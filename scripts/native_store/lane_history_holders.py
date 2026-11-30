from __future__ import annotations

from collections import defaultdict
import os
from pathlib import Path
from typing import NamedTuple

from native_store.catalog_writer import KNOWN_CATALOG_SLICES, pinned_file_references
from native_store.cold_file_moves import first_name_by_source_file
from native_store.hard_link_names import hard_link_paths
from native_store.interprocess_lock import LANE_STORE_FOLDER_NAME
from native_store.retired_records import UNION_TARGET_LANE_NAME

SERVED_STORE_STORE_NAME = 'public/l2'
SERVED_REFERENCED_HOLDER = 'public/l2 referenced'
SERVED_UNREFERENCED_HOLDER = 'public/l2 unreferenced'
UNION_REFERENCED_HOLDER = f'{UNION_TARGET_LANE_NAME} union referenced'
CONTENT_FOLDER_HOLDER = 'kept with its content folder'
OUTSIDE_HOLDER_PREFIX = 'outside the lane stores: '
OUTSIDE_HOLDER_PATH_PARTS = 5
SERVED_REFERENCED_RANK, UNION_REFERENCED_RANK, LANE_REFERENCED_RANK, LANE_KEPT_FOLDER_RANK, SERVED_UNREFERENCED_RANK, OUTSIDE_RANK = range(6)


class LinkHolder(NamedTuple):
    label: str
    rank: int
    store: str | None
    key: str | None


def casefold_relative_under(path, root):
    path_text, root_text = os.path.normcase(str(path)), os.path.normcase(str(root)).rstrip(os.sep) + os.sep
    return path_text[len(root_text):].replace(os.sep, '/').casefold() if path_text.startswith(root_text) else None


def served_holder(served, served_relative):
    if f'{LANE_STORE_FOLDER_NAME}/{served_relative}' in served.paths:
        return LinkHolder(SERVED_REFERENCED_HOLDER, SERVED_REFERENCED_RANK, SERVED_STORE_STORE_NAME, served_relative)
    return LinkHolder(SERVED_UNREFERENCED_HOLDER, SERVED_UNREFERENCED_RANK, None, None)


def lane_holder(references_by_lane, served, lane_relative_in_stores):
    lane, _, lane_relative = lane_relative_in_stores.partition('/')
    area, _, area_relative = lane_relative.partition('/')
    lane_references = references_by_lane.get(lane)
    if lane_references is not None and (lane_relative in lane_references.paths or (area == LANE_STORE_FOLDER_NAME and lane_relative in served.paths)):
        store = lane if area == LANE_STORE_FOLDER_NAME else None
        if lane == UNION_TARGET_LANE_NAME:
            return LinkHolder(UNION_REFERENCED_HOLDER, UNION_REFERENCED_RANK, store, area_relative)
        return LinkHolder(f'lane {lane} referenced', LANE_REFERENCED_RANK, store, area_relative)
    return LinkHolder(f'lane {lane} {area}', LANE_KEPT_FOLDER_RANK, None, None)


def holder_of_link(lane_stores_root, references_by_lane, served, link_path):
    served_relative = casefold_relative_under(link_path, served.root)
    if served_relative is not None:
        return served_holder(served, served_relative)
    lane_relative_in_stores = casefold_relative_under(link_path, lane_stores_root)
    if lane_relative_in_stores is not None:
        return lane_holder(references_by_lane, served, lane_relative_in_stores)
    return LinkHolder(OUTSIDE_HOLDER_PREFIX + Path(*link_path.parts[:OUTSIDE_HOLDER_PATH_PARTS]).as_posix(), OUTSIDE_RANK, None, None)


def keys_reached_by_records(graph, wanted_keys):
    records_by_key = defaultdict(set)
    for slice_name in KNOWN_CATALOG_SLICES:
        for record in graph.catalog.get(slice_name, []):
            seen = set()
            stack = [reference.relative.casefold() for reference in pinned_file_references(record, f'catalog {slice_name} record', None)]
            while stack:
                key = stack.pop()
                if key in seen:
                    continue
                seen.add(key)
                if key in wanted_keys:
                    records_by_key[key].add((slice_name, record.get('id')))
                stack.extend(graph.child_keys_by_key.get(key, ()))
    return records_by_key


def record_counts_by_slice(graph, held_keys):
    records_by_key = keys_reached_by_records(graph, held_keys)
    records = set().union(*records_by_key.values()) if records_by_key else set()
    counts = defaultdict(int)
    for slice_name, _ in records:
        counts[slice_name] += 1
    return dict(counts), sum(1 for key in held_keys if key not in records_by_key)


def kept_holder_breakdown(lane_stores_root, references_by_lane, served, kept_files):
    surveyed_names = {os.path.normcase(str(file.path)) for file in kept_files}
    first_names = first_name_by_source_file(kept_files)
    breakdown = defaultdict(lambda: {'files': 0, 'bytes': 0})
    held_keys_by_holder_and_store = defaultdict(set)
    for file in kept_files:
        if first_names[file.source_file] != file.relative:
            continue
        other_links = [link for link in hard_link_paths(file.path) if os.path.normcase(str(link)) not in surveyed_names]
        holders = [holder_of_link(lane_stores_root, references_by_lane, served, link) for link in other_links]
        holder = min(holders, key=lambda found: found.rank) if holders else LinkHolder(CONTENT_FOLDER_HOLDER, OUTSIDE_RANK, None, None)
        breakdown[holder.label]['files'] += 1
        breakdown[holder.label]['bytes'] += file.byte_count
        if holder.store is not None:
            held_keys_by_holder_and_store[(holder.label, holder.store)].add(holder.key)
    graphs = {SERVED_STORE_STORE_NAME: served.catalog_graph, **{lane: references.catalog_graph for lane, references in references_by_lane.items()}}
    for (holder, store), held_keys in held_keys_by_holder_and_store.items():
        if graphs.get(store) is None:
            continue
        records_by_slice, keys_without_record = record_counts_by_slice(graphs[store], held_keys)
        breakdown[holder].setdefault('recordsBySlice', {}).update(records_by_slice)
        breakdown[holder]['heldFilesNoRecordReaches'] = breakdown[holder].get('heldFilesNoRecordReaches', 0) + keys_without_record
    return dict(sorted(breakdown.items(), key=lambda item: -item[1]['bytes']))
