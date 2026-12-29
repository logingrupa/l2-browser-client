from __future__ import annotations

import json
import os
from pathlib import Path
from typing import NamedTuple

from native_store.canonical_json import canonical_json_bytes
from native_store.examined_file_record import identical_file_sharing_folder
from native_store.hard_link_name_limit import MAXIMUM_NAMES_PER_SHARED_FILE, file_id_text
from native_store.hard_link_names import hard_link_paths
from native_store.interprocess_lock import LANE_WORK_FOLDER_NAME
from native_store.lane_sharing_candidates import UNIT_FOLDER_NAME_SEPARATOR
from native_store.store_paths import confined_child_path, lane_folder
from native_store.unit_ledger import BatchPreflightRefusedError
from native_store.verified_file_writes import replace_file

NAMES_A_BATCH_ADDS_PER_BUNDLE = 2
NAMES_A_BATCH_ADDS_BESIDE_THE_BUNDLES = 2
FEWEST_NAMES_A_BATCH_CAN_TAKE_PAST_THE_LIMIT = ((MAXIMUM_NAMES_PER_SHARED_FILE - NAMES_A_BATCH_ADDS_BESIDE_THE_BUNDLES)
                                                // (1 + NAMES_A_BATCH_ADDS_PER_BUNDLE) + 1)
NAME_LIMIT_RECORD_NAME = 'files-a-batch-can-take-past-the-name-limit.json'
NAME_LIMIT_RECORD_FIELDS = frozenset({'volumeSerial', 'fileIndex', 'path'})
UNIT_STEP_FOLDER_DEPTH_BELOW_WORK = 2
NAME_LIMIT_ACTION = 'copy that file and verify its sha, then rerun'
REPORTED_FILE_COUNT = 10


class BatchNameLimitRecordError(ValueError):
    pass


class NameLimitRefusedError(BatchPreflightRefusedError):
    pass


class BatchNameProjection(NamedTuple):
    volume_serial: int
    file_index: int
    names: int
    bundles: int
    projected_names: int
    paths: list


def name_limit_record_path(lane_folder):
    return identical_file_sharing_folder(lane_folder) / NAME_LIMIT_RECORD_NAME


def unit_step_folder_holding(path):
    parts = Path(path).parts
    for position in range(len(parts) - UNIT_STEP_FOLDER_DEPTH_BELOW_WORK - 1):
        if parts[position] == LANE_WORK_FOLDER_NAME and UNIT_FOLDER_NAME_SEPARATOR in parts[position + 1]:
            return Path(*parts[:position + UNIT_STEP_FOLDER_DEPTH_BELOW_WORK + 1])
    return None


def batch_name_projection(path):
    status = os.stat(path)
    paths = hard_link_paths(path)
    bundles = {unit_step_folder_holding(name) for name in paths} - {None}
    projected_names = status.st_nlink + NAMES_A_BATCH_ADDS_PER_BUNDLE * len(bundles) + NAMES_A_BATCH_ADDS_BESIDE_THE_BUNDLES
    return BatchNameProjection(status.st_dev, status.st_ino, status.st_nlink, len(bundles), projected_names, paths)


def passes_the_name_limit(projection):
    return projection.projected_names > MAXIMUM_NAMES_PER_SHARED_FILE


def name_limit_refusal(projection):
    return (f'{file_id_text(projection.volume_serial, projection.file_index)} holds {projection.names} names in {projection.bundles} '
            f'bundles, so a batch could give it {projection.projected_names} names, past the limit of {MAXIMUM_NAMES_PER_SHARED_FILE}; '
            f'it is named {", ".join(path.as_posix() for path in projection.paths)}; {NAME_LIMIT_ACTION}')


def files_a_batch_can_take_past_the_name_limit(lane_folder, paths):
    lane_folder = Path(lane_folder)
    record_by_file = {}
    for path in sorted(paths):
        status = os.stat(path)
        if status.st_nlink < FEWEST_NAMES_A_BATCH_CAN_TAKE_PAST_THE_LIMIT or (status.st_dev, status.st_ino) in record_by_file:
            continue
        projection = batch_name_projection(path)
        if passes_the_name_limit(projection):
            record_by_file[(status.st_dev, status.st_ino)] = {'volumeSerial': projection.volume_serial, 'fileIndex': projection.file_index,
                                                             'path': Path(path).relative_to(lane_folder).as_posix()}
    return sorted(record_by_file.values(), key=lambda record: record['path'])


def write_name_limit_record(lane_folder, records):
    record_path = name_limit_record_path(lane_folder)
    payload = canonical_json_bytes(records)
    if record_path.is_file():
        if record_path.read_bytes() == payload:
            return
    elif not records:
        return
    replace_file(record_path, payload)


def read_name_limit_record(lane_folder):
    record_path = name_limit_record_path(lane_folder)
    if not record_path.is_file():
        return []
    try:
        records = json.loads(record_path.read_bytes())
    except ValueError as error:
        raise BatchNameLimitRecordError(f'name limit record is not JSON: {record_path}; delete it and share the lane files again') from error
    if not (isinstance(records, list) and all(isinstance(record, dict) and set(record) == NAME_LIMIT_RECORD_FIELDS
                                              and type(record['volumeSerial']) is int and type(record['fileIndex']) is int
                                              and isinstance(record['path'], str) for record in records)):
        raise BatchNameLimitRecordError(f'name limit record is not a list of {{{", ".join(sorted(NAME_LIMIT_RECORD_FIELDS))}}} records: '
                                        f'{record_path}; delete it and share the lane files again')
    return records


def batch_name_limit_refusals(lane_folder):
    records = read_name_limit_record(lane_folder)
    refusals = []
    for position, record in enumerate(records):
        if len(refusals) == REPORTED_FILE_COUNT:
            refusals.append(f'{len(records) - position} more files of {name_limit_record_path(lane_folder)} are not checked yet')
            break
        path = confined_child_path(Path(lane_folder), record['path'])
        try:
            status = os.stat(path)
        except FileNotFoundError:
            continue
        if (status.st_dev, status.st_ino) != (record['volumeSerial'], record['fileIndex']):
            continue
        projection = batch_name_projection(path)
        if passes_the_name_limit(projection):
            refusals.append(name_limit_refusal(projection))
    return refusals


def require_batch_name_limit_preflight(project_root, lane_name):
    refusals = batch_name_limit_refusals(lane_folder(project_root, lane_name))
    if refusals:
        raise NameLimitRefusedError(f'batch refused for lane {lane_name}: ' + '; '.join(refusals))
