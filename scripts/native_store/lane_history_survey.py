from __future__ import annotations

from collections import Counter
import re
from pathlib import Path
from typing import NamedTuple

from actors.actor_sound_lane_inputs import ACTOR_SOUND_TABLES_FOLDER
from native_catalog.unreal_class_sources import CLASS_DECOMPILE_CACHE_FOLDER_NAME
from native_store.cold_file_moves import folder_file_paths, grouped_by_key, names_by_source_file, pin_mismatches, surveyed_file
from native_store.content_addressed_pins import bundle_folder_of, content_address_check
from native_store.converter_cache_identity import (CURRENT_IDENTITY, STALE_IDENTITY, UNVERIFIED_IDENTITY, bound_table_names_of,
                                                   content_folder_identities, current_converter_identity, folder_provenances)
from native_store.interprocess_lock import INTERPROCESS_LOCK_FOLDER_NAME, LANE_STORE_FOLDER_NAME
from native_store.lane_history_references import (CONVERTER_INDEX_FOLDER_NAME, ServedStoreReferences, lane_converter_roots, lane_reference_sources,
                                                  lane_references, lane_stores_path, plain_directory_entries, served_store_references)
from native_store.repository_pinned_paths import is_pinned, pins_below, repository_pins
from native_store.store_paths import refuse_reparse_points
from world.material_texture_png_cache import MATERIAL_TEXTURE_PNG_CACHE_FOLDER

CONTENT_FOLDER_PATTERN = re.compile(r'[0-9a-f]{64}')
KEPT_LANE_STORE_FOLDER_NAMES = frozenset({INTERPROCESS_LOCK_FOLDER_NAME})
KEPT_CONVERTER_FOLDER_NAMES = frozenset({INTERPROCESS_LOCK_FOLDER_NAME, CONVERTER_INDEX_FOLDER_NAME, CLASS_DECOMPILE_CACHE_FOLDER_NAME,
                                         MATERIAL_TEXTURE_PNG_CACHE_FOLDER})
MOVED_UNIT = 'moved'
UNIT_KEPT_BY_RECEIPTS_OR_CATALOGS = 'keptByReceiptsOrCatalogs'
UNIT_KEPT_BY_LINKS = 'keptByLinks'
UNIT_KEPT_BY_PIN_MISMATCH = 'keptByPinMismatch'


class LaneArea(NamedTuple):
    lane: str
    area: str
    is_converter: bool


class SurveyedLaneFiles(NamedTuple):
    unreferenced: list
    unit_by_relative: dict
    blocked_units: set
    pinned_sha256_by_relative: dict
    kept_for_repository_pins: list
    bundles_with_kept_files: set
    stale_units: set


class HistorySurvey(NamedTuple):
    lane_names: tuple
    sources_by_lane: dict
    references_by_lane: dict
    served: ServedStoreReferences
    areas: tuple
    converter_identity: dict
    identities_by_area: dict
    movable: list
    kept: list
    unit_outcomes: dict
    pinned_sha256_by_relative: dict
    pin_mismatches: list
    kept_for_repository_pins: list
    groups: list
    files_refused_for_pin_mismatch: int


def lane_areas(lane_folder):
    areas = [LaneArea(lane_folder.name, LANE_STORE_FOLDER_NAME, False)] if (lane_folder / LANE_STORE_FOLDER_NAME).is_dir() else []
    if refuse_reparse_points(lane_folder / ACTOR_SOUND_TABLES_FOLDER).is_dir():
        areas.append(LaneArea(lane_folder.name, ACTOR_SOUND_TABLES_FOLDER, False))
    return areas + [LaneArea(lane_folder.name, root.relative_to(lane_folder).as_posix(), True) for root in lane_converter_roots(lane_folder)]


def area_index_records_by_content_folder(area, references):
    prefix = area.area.casefold() + '/'
    return {folder: records for folder, records in references.index_records_by_content_folder.items() if folder.startswith(prefix)}


def surveyed_area_paths(lane_folder, area, references, identities):
    for entry in plain_directory_entries(lane_folder / area.area):
        if not entry.is_dir(follow_symlinks=False):
            yield Path(entry.path), None, None, False
            continue
        if entry.name in (KEPT_CONVERTER_FOLDER_NAMES if area.is_converter else KEPT_LANE_STORE_FOLDER_NAMES):
            continue
        folder = f'{area.area}/{entry.name}'.casefold()
        identity = identities.get(folder)
        if identity in (CURRENT_IDENTITY, UNVERIFIED_IDENTITY):
            continue
        unit = f'{area.lane}/{folder}' if area.is_converter and CONTENT_FOLDER_PATTERN.fullmatch(entry.name) else None
        outputs = references.index_outputs_by_content_folder.get(folder, {}) if unit is not None else {}
        is_stale = unit is not None and identity == STALE_IDENTITY
        for path in folder_file_paths(entry.path):
            yield path, unit, outputs.get(path.relative_to(entry.path).as_posix().casefold()), is_stale
        if identity == STALE_IDENTITY:
            for record_path in references.index_records_by_content_folder[folder]:
                yield lane_folder / record_path, unit, None, is_stale


def lane_bundle_key(areas, relative):
    area, area_relative = area_of_relative(areas, relative)
    bundle = bundle_folder_of(area_relative) if area.area == LANE_STORE_FOLDER_NAME else None
    return None if bundle is None else f'{area.lane}/{area.area}/{bundle}'


def surveyed_lane_files(lane_stores_root, areas, references_by_lane, identities_by_area, served_paths, named_lane_input_paths, pins):
    surveyed = SurveyedLaneFiles([], {}, set(), {}, [], set(), set())
    for area in areas:
        lane_folder = lane_stores_root / area.lane
        references = references_by_lane[area.lane]
        for path, unit, pinned_sha256, is_stale in surveyed_area_paths(lane_folder, area, references, identities_by_area[area]):
            lane_relative = path.relative_to(lane_folder).as_posix().casefold()
            relative = path.relative_to(lane_stores_root).as_posix()
            if lane_relative in references.paths or lane_relative in served_paths or lane_stores_path(relative) in named_lane_input_paths:
                surveyed.blocked_units.add(unit)
                surveyed.bundles_with_kept_files.add(lane_bundle_key(areas, relative))
                continue
            if is_pinned(lane_stores_path(relative), pins):
                surveyed.blocked_units.add(unit)
                surveyed.bundles_with_kept_files.add(lane_bundle_key(areas, relative))
                surveyed.kept_for_repository_pins.append(relative)
                continue
            surveyed.unreferenced.append(surveyed_file(relative, path))
            if unit is not None:
                surveyed.unit_by_relative[relative] = unit
            if is_stale:
                surveyed.stale_units.add(unit)
            if pinned_sha256 is not None:
                surveyed.pinned_sha256_by_relative[relative] = pinned_sha256
    surveyed.blocked_units.discard(None)
    return surveyed


def units_kept_by_links_widened(unreferenced, unit_by_relative, kept_units, name_counts):
    units_kept_by_links = {unit_by_relative.get(file.relative) for file in unreferenced if name_counts[file.source_file] != file.link_count} - {None}
    kept_units = kept_units | units_kept_by_links
    while True:
        kept_source_files = {file.source_file for file in unreferenced
                             if name_counts[file.source_file] != file.link_count or unit_by_relative.get(file.relative) in kept_units}
        widened_units = kept_units | ({unit_by_relative.get(file.relative) for file in unreferenced if file.source_file in kept_source_files} - {None})
        if widened_units == kept_units:
            return units_kept_by_links, kept_units, kept_source_files
        units_kept_by_links |= widened_units - kept_units
        kept_units = widened_units


def movable_and_kept_files(surveyed, units_kept_by_pin_mismatch, move_linked_stale_folders):
    unreferenced, unit_by_relative = surveyed.unreferenced, surveyed.unit_by_relative
    name_counts = names_by_source_file(unreferenced)
    kept_units = surveyed.blocked_units | units_kept_by_pin_mismatch
    if move_linked_stale_folders:
        units_kept_by_links = units_kept_by_links_widened(unreferenced, unit_by_relative, kept_units, name_counts)[0] - surveyed.stale_units
        kept_units = kept_units | units_kept_by_links
        kept_source_files = {file.source_file for file in unreferenced
                             if name_counts[file.source_file] != file.link_count or unit_by_relative.get(file.relative) in kept_units}
        is_movable = {file.relative: (unit_by_relative[file.relative] not in kept_units if file.relative in unit_by_relative
                                      else file.source_file not in kept_source_files) for file in unreferenced}
    else:
        units_kept_by_links, kept_units, kept_source_files = units_kept_by_links_widened(unreferenced, unit_by_relative, kept_units, name_counts)
        is_movable = {file.relative: file.source_file not in kept_source_files for file in unreferenced}
    unit_outcomes = {unit: MOVED_UNIT for unit in unit_by_relative.values()}
    unit_outcomes.update({unit: UNIT_KEPT_BY_LINKS for unit in units_kept_by_links - surveyed.blocked_units - units_kept_by_pin_mismatch})
    unit_outcomes.update({unit: UNIT_KEPT_BY_PIN_MISMATCH for unit in units_kept_by_pin_mismatch})
    unit_outcomes.update({unit: UNIT_KEPT_BY_RECEIPTS_OR_CATALOGS for unit in surveyed.blocked_units})
    return ([file for file in unreferenced if is_movable[file.relative]], [file for file in unreferenced if not is_movable[file.relative]],
            unit_outcomes)


def survey_lane_history(checkout, lane_stores_root, lane_names, move_linked_stale_folders=False):
    for lane_name in lane_names:
        refuse_reparse_points(lane_stores_root / lane_name)
    sources_by_lane = {lane_name: lane_reference_sources(lane_stores_root / lane_name) for lane_name in lane_names}
    served = served_store_references(checkout)
    references_by_lane = {lane_name: lane_references(lane_stores_root / lane_name, sources) for lane_name, sources in sources_by_lane.items()}
    areas = tuple(area for lane_name in lane_names for area in lane_areas(lane_stores_root / lane_name))
    records_by_area = {area: area_index_records_by_content_folder(area, references_by_lane[area.lane]) if area.is_converter else {} for area in areas}
    provenances_by_area = {area: folder_provenances(lane_stores_root / area.lane, records) for area, records in records_by_area.items()}
    converter_identity = current_converter_identity(bound_table_names_of(provenance for provenances in provenances_by_area.values()
                                                                         for provenance in provenances.values()))
    identities_by_area = {area: content_folder_identities(provenances_by_area[area], records, sources_by_lane[area.lane].index_record_bytes_by_path,
                                                          converter_identity)
                          for area, records in records_by_area.items()}
    pins = pins_below(repository_pins(checkout), [lane_stores_path(f'{area.lane}/{area.area}') for area in areas])
    named_lane_input_paths = served.named_lane_input_paths.union(*(references.named_lane_input_paths for references in references_by_lane.values()))
    surveyed = surveyed_lane_files(lane_stores_root, areas, references_by_lane, identities_by_area, served.paths, named_lane_input_paths, pins)
    movable, _, _ = movable_and_kept_files(surveyed, set(), move_linked_stale_folders)
    mismatches = pin_mismatches(movable, surveyed.pinned_sha256_by_relative)
    units_kept_by_pin_mismatch = {surveyed.unit_by_relative[mismatch['path']] for mismatch in mismatches}
    movable, kept, unit_outcomes = movable_and_kept_files(surveyed, units_kept_by_pin_mismatch, move_linked_stale_folders)

    def group_key_of(file):
        return surveyed.unit_by_relative.get(file.relative) or lane_bundle_key(areas, file.relative) or file.relative

    def area_relative_of(file):
        return area_of_relative(areas, file.relative)[1]

    whole_bundle_keys = ({lane_bundle_key(areas, file.relative) for file in movable} - surveyed.bundles_with_kept_files
                         - {lane_bundle_key(areas, file.relative) for file in kept} - {None})
    lane_store_files = [file for file in movable if file.relative not in surveyed.unit_by_relative]
    check = content_address_check(lane_store_files, area_relative_of, lambda file: lane_bundle_key(areas, file.relative), whole_bundle_keys,
                                  group_key_of)
    refused = [file for file in movable if group_key_of(file) in check.refused_keys]
    movable = [file for file in movable if group_key_of(file) not in check.refused_keys]
    units_refused = sum(surveyed.unit_by_relative.get(file.relative) in units_kept_by_pin_mismatch for file in surveyed.unreferenced)
    return HistorySurvey(lane_names, sources_by_lane, references_by_lane, served, areas, converter_identity, identities_by_area, movable, kept + refused,
                         unit_outcomes, {**surveyed.pinned_sha256_by_relative, **check.pinned_sha256_by_relative}, mismatches + check.mismatches,
                         surveyed.kept_for_repository_pins, grouped_by_key(movable, group_key_of), units_refused + len(refused))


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
            'staleFoldersKeptByReceiptsOrCatalogs': outcomes[UNIT_KEPT_BY_RECEIPTS_OR_CATALOGS], 'staleFoldersKeptByLinks': outcomes[UNIT_KEPT_BY_LINKS],
            'staleFoldersKeptByPinMismatch': outcomes[UNIT_KEPT_BY_PIN_MISMATCH]}
    return report
