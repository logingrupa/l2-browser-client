from __future__ import annotations

import json
import os
from pathlib import PurePosixPath
from typing import NamedTuple

from native_assets import (BOUND_TABLES_FIELD, UMODEL_SHA256, converter_index_key, implementation_hash, request_bound_table_names, sha,
                           table_decoder_sources_sha256)
from native_assets_lib.gltf import json_bytes
from native_catalog.table_layouts.all_table_layouts import ALL_TABLE_LAYOUTS
from native_catalog.tables import table_layout_identity
from native_store.store_paths import REPARSE_POINT_ATTRIBUTE

PROVENANCE_FILE_NAME = 'provenance.json'
CURRENT_IDENTITY = 'current'
STALE_IDENTITY = 'stale'
UNVERIFIED_IDENTITY = 'unverified'
INDEX_RECORD_SUFFIX = '.json'
TABLE_LAYOUT_SHA256_BY_TABLE_FIELD = 'tableLayoutSha256ByTable'
UNRECORDED_TABLE_DECODER_SHA256 = 'unrecorded-by-a-converter-that-predates-bound-tables'
CONVERTER_IDENTITY_FIELDS = ('converterSha256', 'umodelSha256')
CONVERTER_IDENTITY_RULE = ('Converter.convert keys each index record as converter_index_key(request, implementation_hash(), UMODEL_SHA256, '
                           'boundTables), where implementation_hash() is process_converter_sources_sha256(CONVERTER_SOURCE_MODULES) over the '
                           'native_assets source closure and boundTables, present only for a request that binds a table, holds the '
                           'table_decoder_sources_sha256() of the native_catalog.tables closure and the schema and format pins of every bound '
                           'table. It writes the request and boundTables into the provenance.json of the content folder it publishes and '
                           'converterSha256 and umodelSha256 into the index record, so a converter edit adds an index record and leaves the '
                           'folder unchanged. A provenance whose boundTables is empty or names other tables than its request binds is '
                           'unverified. A bound request whose provenance has no boundTables was written by a converter that predates them, and '
                           'its key rebuilt without boundTables is the key that converter wrote. An index record without converterSha256 was '
                           'written by a converter that kept converterSha256 and tool.sha256 in provenance.json, and its identity is read from '
                           'there. For each index record that names a folder, the key is rebuilt from the provenance request and boundTables and '
                           'the identity of that record. A folder is current when an index record that holds its own identity has the rebuilt '
                           'key as its file name and that converterSha256, umodelSha256 and, when it binds a table, boundTables.decoderSha256 '
                           'and the sha256 of each boundTables.layouts entry equal the identity this checkout computes, where a table layout '
                           'identity is table_layout_identity() of the pin of that table in ALL_TABLE_LAYOUTS, computed once per survey and only '
                           'for the tables a surveyed folder binds. A folder written before boundTables, or whose identity is in its '
                           'provenance.json, is never current. A folder that is not current is stale when an index record naming it has the '
                           'rebuilt key as its file name, and unverified otherwise.')


class FolderProvenance(NamedTuple):
    request: dict
    bound_tables: dict | None
    table_identity: dict
    converter_identity_in_provenance: dict | None


def table_layout_sha256(layout_identity):
    return sha(json_bytes(layout_identity))


def current_converter_identity(bound_table_names):
    return {'converterSha256': implementation_hash(), 'umodelSha256': UMODEL_SHA256, 'tableDecoderSha256': table_decoder_sources_sha256(),
            TABLE_LAYOUT_SHA256_BY_TABLE_FIELD: {name: table_layout_sha256(table_layout_identity(ALL_TABLE_LAYOUTS[name]))
                                                 for name in sorted(bound_table_names) if name in ALL_TABLE_LAYOUTS}}


def holds_this_checkout_converter_identity(converter_identity):
    return isinstance(converter_identity, dict) and all(
        converter_identity.get(field) == value for field, value in zip(CONVERTER_IDENTITY_FIELDS, (implementation_hash(), UMODEL_SHA256)))


def bound_table_identity_fields(bound_tables, request):
    request_table_names = request_bound_table_names(request)
    if bound_tables is None:
        return {'tableDecoderSha256': UNRECORDED_TABLE_DECODER_SHA256} if request_table_names else {}
    if not request_table_names or sorted(bound_tables['layouts']) != request_table_names:
        return None
    return {'tableDecoderSha256': bound_tables['decoderSha256'],
            TABLE_LAYOUT_SHA256_BY_TABLE_FIELD: {name: table_layout_sha256(layout) for name, layout in bound_tables['layouts'].items()}}


def folder_provenance(provenance_path):
    if not provenance_path.is_file() or os.stat(provenance_path, follow_symlinks=False).st_file_attributes & REPARSE_POINT_ATTRIBUTE:
        return None
    try:
        provenance = json.loads(provenance_path.read_bytes())
        bound_tables = provenance.get(BOUND_TABLES_FIELD)
        table_identity = bound_table_identity_fields(bound_tables, provenance['request'])
        if table_identity is None:
            return None
        converter_identity_in_provenance = ({'converterSha256': provenance['converterSha256'], 'umodelSha256': provenance['tool']['sha256']}
                                            if 'converterSha256' in provenance else None)
    except (ValueError, KeyError, TypeError, AttributeError):
        return None
    return FolderProvenance(provenance['request'], bound_tables, table_identity, converter_identity_in_provenance)


def folder_provenances(lane_folder, content_folders):
    return {content_folder: folder_provenance(lane_folder / content_folder / PROVENANCE_FILE_NAME) for content_folder in content_folders}


def bound_table_names_of(provenances):
    return sorted({name for provenance in provenances if provenance is not None
                   for name in provenance.table_identity.get(TABLE_LAYOUT_SHA256_BY_TABLE_FIELD, {})})


def index_record_converter_identity(index_record, provenance):
    if 'converterSha256' not in index_record:
        return provenance.converter_identity_in_provenance, False
    identity = {field: index_record.get(field) for field in CONVERTER_IDENTITY_FIELDS}
    return (identity, True) if all(isinstance(value, str) for value in identity.values()) else (None, False)


def index_record_key(record_path):
    return PurePosixPath(record_path).name.casefold().removesuffix(INDEX_RECORD_SUFFIX)


def identities_of_records_named_by_their_key(provenance, index_records_by_path):
    identities = []
    for record_path, index_record in index_records_by_path.items():
        converter_identity, held_by_the_index_record = index_record_converter_identity(index_record, provenance)
        if converter_identity is None:
            continue
        try:
            key = converter_index_key(provenance.request, converter_identity['converterSha256'], converter_identity['umodelSha256'],
                                      provenance.bound_tables)
        except (ValueError, TypeError):
            continue
        if key == index_record_key(record_path):
            identities.append(({**converter_identity, **provenance.table_identity}, held_by_the_index_record))
    return identities


def identity_field_is_current(field, value, current_identity):
    if field == TABLE_LAYOUT_SHA256_BY_TABLE_FIELD:
        return all(current_identity[field].get(name) == layout_sha256 for name, layout_sha256 in value.items())
    return current_identity[field] == value


def content_folder_identity(provenance, index_records_by_path, current_identity):
    if provenance is None:
        return UNVERIFIED_IDENTITY
    identities = identities_of_records_named_by_their_key(provenance, index_records_by_path)
    if any(held_by_the_index_record and all(identity_field_is_current(field, value, current_identity) for field, value in identity.items())
           for identity, held_by_the_index_record in identities):
        return CURRENT_IDENTITY
    return STALE_IDENTITY if identities else UNVERIFIED_IDENTITY


def content_folder_identities(provenances, index_records_by_content_folder, index_record_bytes_by_path, current_identity):
    return {content_folder: content_folder_identity(provenances[content_folder],
                                                    {record_path: json.loads(index_record_bytes_by_path[record_path]) for record_path in record_paths},
                                                    current_identity)
            for content_folder, record_paths in index_records_by_content_folder.items()}
