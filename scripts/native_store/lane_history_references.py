from __future__ import annotations

import json
import os
from pathlib import Path, PurePosixPath
from typing import NamedTuple

from actors.actor_sound_lane_inputs import ACTOR_SOUND_RECIPE_FILE_NAME
from native_store.build_coverage_report import COVERAGE_OUTPUT_NAME
from native_store.catalog_writer import (PINNED_MANIFEST_SUFFIX, STORE_CATALOG_NAME, decode_store_catalog, pinned_file_references,
                                         read_current_catalog_bytes, read_pinned_file)
from native_store.cold_file_moves import ColdArtifactsError
from native_store.interprocess_lock import ARTIFACTS_FOLDER_NAME, LANE_STORE_FOLDER_NAME, LANE_STORES_FOLDER_NAME, LANE_WORK_FOLDER_NAME
from native_store.lane_sharing_candidates import CONVERTER_INDEX_FOLDER_NAME, lane_converter_folders
from native_store.merge_lane_store import MAIN_CHECKOUT_STORE_PARTS, main_checkout_root
from native_store.pinned_store_verification import PINNED_STORE_VERIFICATION_WORKER_COUNT, verified_pinned_store_file_graph
from native_store.store_paths import REPARSE_POINT_ATTRIBUTE, StorePathError, confined_child_path, refuse_reparse_points
from native_store.unit_ledger import RECEIPT_RECORD_NAME, SEAL_RECORD_NAME, read_ledger_record
from native_store.verified_file_writes import sha256_hex

CONVERTER_FOLDER_NAME = 'converter'
KEPT_LANE_STORE_ROOT_FILE_NAMES = (STORE_CATALOG_NAME, COVERAGE_OUTPUT_NAME)
LANE_STORES_PATH_PREFIX = f'{ARTIFACTS_FOLDER_NAME}/{LANE_STORES_FOLDER_NAME}/'
COMBAT_AUDIO_CATALOG_SLICE = 'combatAudio'


class LaneReferenceSources(NamedTuple):
    catalog_bytes: bytes | None
    receipt_bytes_by_seal: dict
    index_record_bytes_by_path: dict

    def state(self):
        return (None if self.catalog_bytes is None else sha256_hex(self.catalog_bytes),
                {seal: sha256_hex(payload) for seal, payload in self.receipt_bytes_by_seal.items()},
                {path: sha256_hex(payload) for path, payload in self.index_record_bytes_by_path.items()})


class StorePinGraph(NamedTuple):
    catalog: dict
    child_keys_by_key: dict


class LaneReferences(NamedTuple):
    paths: frozenset
    index_records_by_content_folder: dict
    index_outputs_by_content_folder: dict
    catalog_graph: StorePinGraph | None
    named_lane_input_paths: frozenset


class ServedStoreReferences(NamedTuple):
    root: Path
    paths: frozenset
    catalog_bytes: bytes
    catalog_graph: StorePinGraph
    named_lane_input_paths: frozenset


def lane_stores_path(relative):
    return f'{LANE_STORES_PATH_PREFIX}{relative}'.casefold()


def lane_input_paths_named_by(document):
    if isinstance(document, list):
        return set().union(*(lane_input_paths_named_by(item) for item in document))
    if not isinstance(document, dict):
        return set()
    path = document.get('path')
    named = {path.casefold()} if isinstance(path, str) and path.casefold().startswith(LANE_STORES_PATH_PREFIX) else set()
    return named.union(*(lane_input_paths_named_by(value) for value in document.values()))


def combat_audio_manifest_lane_input_paths(store_root, graph):
    manifest_references = [reference for record in graph.catalog.get(COMBAT_AUDIO_CATALOG_SLICE, [])
                           for reference in pinned_file_references(record, f'catalog {COMBAT_AUDIO_CATALOG_SLICE} record {record.get("id")}', None)
                           if reference.relative.endswith(PINNED_MANIFEST_SUFFIX)]
    return frozenset().union(*(lane_input_paths_named_by(json.loads(read_pinned_file(store_root, reference))) for reference in manifest_references))


def is_reparse_entry(entry):
    return bool(entry.stat(follow_symlinks=False).st_file_attributes & REPARSE_POINT_ATTRIBUTE)


def plain_directory_entries(folder):
    entries = sorted(os.scandir(folder), key=lambda entry: entry.name)
    for entry in entries:
        if is_reparse_entry(entry):
            raise ColdArtifactsError(f'a junction or symlink inside a lane store is refused: {entry.path}')
    return entries


def require_lane_roots_without_reparse_points(lane_folder):
    plain_directory_entries(lane_folder)
    for root in (lane_folder / LANE_STORE_FOLDER_NAME, lane_folder / CONVERTER_FOLDER_NAME, lane_folder / LANE_WORK_FOLDER_NAME):
        if os.path.lexists(root):
            refuse_reparse_points(root)


def lane_converter_roots(lane_folder):
    roots = lane_converter_folders(lane_folder)
    for root in roots:
        refuse_reparse_points(root / CONVERTER_INDEX_FOLDER_NAME)
    return roots


def served_store_root_and_catalog(checkout):
    served_root = refuse_reparse_points(main_checkout_root(checkout).joinpath(*MAIN_CHECKOUT_STORE_PARTS))
    served_catalog_bytes = read_current_catalog_bytes(served_root)
    if served_catalog_bytes is None:
        raise ColdArtifactsError(f'the served store has no catalog; restore it before any history moves: {served_root / STORE_CATALOG_NAME}')
    return served_root, served_catalog_bytes


def store_pin_graph(store_root, catalog_bytes):
    catalog = decode_store_catalog(catalog_bytes)
    return StorePinGraph(catalog, verified_pinned_store_file_graph(store_root, catalog, PINNED_STORE_VERIFICATION_WORKER_COUNT)[1])


def lane_store_paths_of(graph):
    return {f'{LANE_STORE_FOLDER_NAME}/{key}' for key in graph.child_keys_by_key}


def served_store_references(checkout):
    served_root, served_catalog_bytes = served_store_root_and_catalog(checkout)
    graph = store_pin_graph(served_root, served_catalog_bytes)
    return ServedStoreReferences(served_root, frozenset(lane_store_paths_of(graph)), served_catalog_bytes, graph,
                                 combat_audio_manifest_lane_input_paths(served_root, graph))


def lane_catalog_bytes(lane_folder):
    lane_store_root = lane_folder / LANE_STORE_FOLDER_NAME
    if not lane_store_root.is_dir():
        return None
    catalog_bytes = read_current_catalog_bytes(lane_store_root)
    if catalog_bytes is None:
        raise ColdArtifactsError(f'lane {lane_folder.name} has an l2 folder without {STORE_CATALOG_NAME}: {lane_store_root}')
    return catalog_bytes


def sealed_receipt_bytes_by_seal(lane_folder):
    work_root = lane_folder / LANE_WORK_FOLDER_NAME
    receipt_bytes_by_seal = {}
    for unit_entry in plain_directory_entries(work_root) if work_root.is_dir() else []:
        for step_entry in plain_directory_entries(unit_entry.path) if unit_entry.is_dir(follow_symlinks=False) else []:
            records = {entry.name: Path(entry.path) for entry in plain_directory_entries(step_entry.path)} if step_entry.is_dir(follow_symlinks=False) else {}
            if SEAL_RECORD_NAME not in records:
                continue
            receipt_bytes = records[RECEIPT_RECORD_NAME].read_bytes() if RECEIPT_RECORD_NAME in records else b''
            if read_ledger_record(records[SEAL_RECORD_NAME]).get('receiptSha256') != sha256_hex(receipt_bytes):
                raise ColdArtifactsError(f'seal {records[SEAL_RECORD_NAME]} does not match its receipt')
            receipt_bytes_by_seal[f'{unit_entry.name}/{step_entry.name}'] = receipt_bytes
    return receipt_bytes_by_seal


def converter_index_record_bytes_by_path(lane_folder):
    return {Path(entry.path).relative_to(lane_folder).as_posix(): Path(entry.path).read_bytes()
            for root in lane_converter_roots(lane_folder) for entry in plain_directory_entries(root / CONVERTER_INDEX_FOLDER_NAME)
            if entry.is_file(follow_symlinks=False) and entry.name.endswith('.json')}


def lane_reference_sources(lane_folder):
    require_lane_roots_without_reparse_points(lane_folder)
    return LaneReferenceSources(lane_catalog_bytes(lane_folder), sealed_receipt_bytes_by_seal(lane_folder),
                                converter_index_record_bytes_by_path(lane_folder))


def receipt_paths_by_field(receipt_bytes, seal):
    receipt = json.loads(receipt_bytes)
    paths_by_field = {}
    for field in ('outputs', 'inputs'):
        records = receipt.get(field) if isinstance(receipt, dict) else None
        if not (isinstance(records, list) and all(isinstance(record, dict) and isinstance(record.get('path'), str) for record in records)):
            raise ColdArtifactsError(f'receipt {field} of {seal} must be a list of records with a path')
        paths_by_field[field] = [record['path'] for record in records]
    return paths_by_field


def recipe_lane_input_paths(lane_folder, seal, output_paths):
    named = set()
    for output_path in output_paths:
        if PurePosixPath(output_path).name != ACTOR_SOUND_RECIPE_FILE_NAME:
            continue
        try:
            recipe_path = confined_child_path(lane_folder, output_path)
        except StorePathError as error:
            raise ColdArtifactsError(f'sealed recipe {output_path} of {seal} is not a plain lane path: {error}') from error
        if not recipe_path.is_file():
            raise ColdArtifactsError(f'sealed recipe {output_path} of {seal} is missing')
        named.update(lane_input_paths_named_by(json.loads(recipe_path.read_bytes())))
    return named


def indexed_content_folder_and_outputs(record_bytes, record_path):
    record = json.loads(record_bytes)
    if not (isinstance(record, dict) and isinstance(record.get('directory'), str) and isinstance(record.get('outputs'), dict)
            and all(isinstance(name, str) and isinstance(sha256, str) for name, sha256 in record['outputs'].items())):
        raise ColdArtifactsError(f'converter index record has no directory and outputs: {record_path}')
    return (PurePosixPath(record_path).parent.parent / record['directory']).as_posix().casefold(), record['outputs']


def index_records_and_outputs_by_content_folder(index_record_bytes_by_path):
    records_by_folder, outputs_by_folder = {}, {}
    for record_path, record_bytes in sorted(index_record_bytes_by_path.items()):
        folder, outputs = indexed_content_folder_and_outputs(record_bytes, record_path)
        records_by_folder.setdefault(folder, []).append(record_path)
        folder_outputs = outputs_by_folder.setdefault(folder, {})
        for name, sha256 in outputs.items():
            if folder_outputs.setdefault(name.casefold(), sha256) != sha256:
                raise ColdArtifactsError(f'index records pin {folder}/{name} with two SHA-256 values')
    return records_by_folder, outputs_by_folder


def lane_references(lane_folder, sources):
    paths = {f'{LANE_STORE_FOLDER_NAME}/{name}'.casefold() for name in KEPT_LANE_STORE_ROOT_FILE_NAMES}
    named_lane_input_paths = set()
    graph = None if sources.catalog_bytes is None else store_pin_graph(lane_folder / LANE_STORE_FOLDER_NAME, sources.catalog_bytes)
    if graph is not None:
        paths.update(lane_store_paths_of(graph))
        named_lane_input_paths.update(combat_audio_manifest_lane_input_paths(lane_folder / LANE_STORE_FOLDER_NAME, graph))
    for seal, receipt_bytes in sources.receipt_bytes_by_seal.items():
        paths_by_field = receipt_paths_by_field(receipt_bytes, seal)
        paths.update(path.casefold() for field_paths in paths_by_field.values() for path in field_paths)
        named_lane_input_paths.update(recipe_lane_input_paths(lane_folder, seal, paths_by_field['outputs']))
    return LaneReferences(frozenset(paths), *index_records_and_outputs_by_content_folder(sources.index_record_bytes_by_path), graph,
                          frozenset(named_lane_input_paths))
