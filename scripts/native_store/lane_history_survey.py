from __future__ import annotations

from collections import Counter
import re
from pathlib import Path
from typing import NamedTuple

from native_catalog.effects import CLASS_DECOMPILE_CACHE_FOLDER_NAME
from native_store.cold_file_moves import folder_file_paths, names_by_source_file, surveyed_file
from native_store.converter_cache_identity import (CURRENT_IDENTITY, STALE_IDENTITY, UNVERIFIED_IDENTITY, content_folder_identities,
                                                   current_converter_identity)
from native_store.interprocess_lock import INTERPROCESS_LOCK_FOLDER_NAME, LANE_STORE_FOLDER_NAME
from native_store.lane_history_references import (CONVERTER_INDEX_FOLDER_NAME, ServedStoreReferences, lane_converter_roots, lane_reference_sources,
                                                  lane_references, plain_directory_entries, served_store_references)
from native_store.store_paths import refuse_reparse_points
from world.material_texture_png_cache import MATERIAL_TEXTURE_PNG_CACHE_FOLDER

CONTENT_FOLDER_PATTERN = re.compile(r'[0-9a-f]{64}')
KEPT_LANE_STORE_FOLDER_NAMES = frozenset({INTERPROCESS_LOCK_FOLDER_NAME})
KEPT_CONVERTER_FOLDER_NAMES = frozenset({INTERPROCESS_LOCK_FOLDER_NAME, CONVERTER_INDEX_FOLDER_NAME, CLASS_DECOMPILE_CACHE_FOLDER_NAME,
                                         MATERIAL_TEXTURE_PNG_CACHE_FOLDER})
MOVED_UNIT = 'moved'
UNIT_KEPT_BY_RECEIPTS_OR_CATALOGS = 'keptByReceiptsOrCatalogs'
UNIT_KEPT_BY_LINKS = 'keptByLinks'


class LaneArea(NamedTuple):
    lane: str
    area: str
    is_converter: bool


class HistorySurvey(NamedTuple):
    lane_names: tuple
    sources_by_lane: dict
    references_by_lane: dict
    served: ServedStoreReferences
    areas: tuple
    identities_by_area: dict
    movable: list
    kept: list
    unit_outcomes: dict


def lane_areas(lane_folder):
    areas = [LaneArea(lane_folder.name, LANE_STORE_FOLDER_NAME, False)] if (lane_folder / LANE_STORE_FOLDER_NAME).is_dir() else []
    return areas + [LaneArea(lane_folder.name, root.relative_to(lane_folder).as_posix(), True) for root in lane_converter_roots(lane_folder)]


def area_identities(lane_folder, area, references, current_identity):
    prefix = area.area.casefold() + '/'
    records_by_folder = {folder: records for folder, records in references.index_records_by_content_folder.items() if folder.startswith(prefix)}
    return content_folder_identities(lane_folder, records_by_folder, current_identity)


def surveyed_area_paths(lane_folder, area, references, identities):
    for entry in plain_directory_entries(lane_folder / area.area):
        if not entry.is_dir(follow_symlinks=False):
            yield Path(entry.path), None
            continue
        if entry.name in (KEPT_CONVERTER_FOLDER_NAMES if area.is_converter else KEPT_LANE_STORE_FOLDER_NAMES):
            continue
        folder = f'{area.area}/{entry.name}'.casefold()
        identity = identities.get(folder)
        if identity in (CURRENT_IDENTITY, UNVERIFIED_IDENTITY):
            continue
        unit = f'{area.lane}/{folder}' if area.is_converter and CONTENT_FOLDER_PATTERN.fullmatch(entry.name) else None
        for path in folder_file_paths(entry.path):
            yield path, unit
        if identity == STALE_IDENTITY:
            for record_path in references.index_records_by_content_folder[folder]:
                yield lane_folder / record_path, unit


def surveyed_lane_files(lane_stores_root, areas, references_by_lane, identities_by_area, served_paths):
    unreferenced, unit_by_relative, blocked_units = [], {}, set()
    for area in areas:
        lane_folder = lane_stores_root / area.lane
        references = references_by_lane[area.lane]
        for path, unit in surveyed_area_paths(lane_folder, area, references, identities_by_area[area]):
            lane_relative = path.relative_to(lane_folder).as_posix().casefold()
            relative = path.relative_to(lane_stores_root).as_posix()
            if lane_relative in references.paths or lane_relative in served_paths:
                blocked_units.add(unit)
                continue
            unreferenced.append(surveyed_file(relative, path))
            if unit is not None:
                unit_by_relative[relative] = unit
    return unreferenced, unit_by_relative, blocked_units - {None}


def movable_and_kept_files(unreferenced, unit_by_relative, blocked_units):
    name_counts = names_by_source_file(unreferenced)
    units_kept_by_links = {unit_by_relative.get(file.relative) for file in unreferenced if name_counts[file.source_file] != file.link_count} - {None}
    kept_units = blocked_units | units_kept_by_links
    while True:
        kept_source_files = {file.source_file for file in unreferenced
                             if name_counts[file.source_file] != file.link_count or unit_by_relative.get(file.relative) in kept_units}
        widened_units = kept_units | ({unit_by_relative.get(file.relative) for file in unreferenced if file.source_file in kept_source_files} - {None})
        if widened_units == kept_units:
            break
        units_kept_by_links |= widened_units - kept_units
        kept_units = widened_units
    movable = [file for file in unreferenced if file.source_file not in kept_source_files]
    kept = [file for file in unreferenced if file.source_file in kept_source_files]
    unit_outcomes = {unit: MOVED_UNIT for unit in unit_by_relative.values()}
    unit_outcomes.update({unit: UNIT_KEPT_BY_LINKS for unit in units_kept_by_links - blocked_units})
    unit_outcomes.update({unit: UNIT_KEPT_BY_RECEIPTS_OR_CATALOGS for unit in blocked_units})
    return movable, kept, unit_outcomes


def survey_lane_history(checkout, lane_stores_root, lane_names):
    for lane_name in lane_names:
        refuse_reparse_points(lane_stores_root / lane_name)
    sources_by_lane = {lane_name: lane_reference_sources(lane_stores_root / lane_name) for lane_name in lane_names}
    served = served_store_references(checkout)
    references_by_lane = {lane_name: lane_references(lane_stores_root / lane_name, sources) for lane_name, sources in sources_by_lane.items()}
    areas = tuple(area for lane_name in lane_names for area in lane_areas(lane_stores_root / lane_name))
    current_identity = current_converter_identity()
    identities_by_area = {area: area_identities(lane_stores_root / area.lane, area, references_by_lane[area.lane], current_identity)
                          if area.is_converter else {} for area in areas}
    unreferenced, unit_by_relative, blocked_units = surveyed_lane_files(lane_stores_root, areas, references_by_lane, identities_by_area, served.paths)
    return HistorySurvey(lane_names, sources_by_lane, references_by_lane, served, areas, identities_by_area,
                         *movable_and_kept_files(unreferenced, unit_by_relative, blocked_units))


def area_of_relative(areas, relative):
    lane, _, lane_relative = relative.partition('/')
    folded = lane_relative.casefold()
    area = max((area for area in areas if area.lane == lane and folded.startswith(area.area.casefold() + '/')), key=lambda area: len(area.area))
    return area, lane_relative[len(area.area) + 1:]


def converter_report(survey):
    report = {}
    for area in survey.areas:
        if not area.is_converter:
            continue
        identity_counts = Counter(survey.identities_by_area[area].values())
        unit_prefix = f'{area.lane}/{area.area.casefold()}/'
        stale_units = {unit_prefix + folder.rpartition('/')[2] for folder, identity in survey.identities_by_area[area].items()
                       if identity == STALE_IDENTITY}
        outcomes = Counter(survey.unit_outcomes.get(unit, UNIT_KEPT_BY_RECEIPTS_OR_CATALOGS) for unit in stale_units)
        report[f'{area.lane}/{area.area}'] = {
            'indexRecords': sum(len(records) for folder, records in survey.references_by_lane[area.lane].index_records_by_content_folder.items()
                                if folder.startswith(area.area.casefold() + '/')),
            'currentFolders': identity_counts[CURRENT_IDENTITY], 'staleFolders': identity_counts[STALE_IDENTITY],
            'unverifiedFolders': identity_counts[UNVERIFIED_IDENTITY], 'staleFoldersMoved': outcomes[MOVED_UNIT],
            'staleFoldersKeptByReceiptsOrCatalogs': outcomes[UNIT_KEPT_BY_RECEIPTS_OR_CATALOGS], 'staleFoldersKeptByLinks': outcomes[UNIT_KEPT_BY_LINKS]}
    return report
