from __future__ import annotations

import json
import os
from pathlib import PurePosixPath

from native_assets import BOUND_TABLES_FIELD, UMODEL_SHA256, converter_index_key, implementation_hash, sha, table_decoder_sources_sha256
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
CONVERTER_IDENTITY_RULE = ('Converter.convert keys each index record as converter_index_key(request, implementation_hash(), UMODEL_SHA256, '
                           'boundTables), where implementation_hash() is process_converter_sources_sha256(CONVERTER_SOURCE_MODULES) over the '
                           'native_assets source closure and boundTables, present only for a request that binds a table, holds the '
                           'table_decoder_sources_sha256() of the native_catalog.tables closure and the schema and format pins of every bound '
                           'table, and writes the same request, converterSha256, tool.sha256 and boundTables into the provenance.json of the '
                           'content folder it publishes. A folder is current when its provenance converterSha256, tool.sha256 and, when it binds '
                           'a table, boundTables.decoderSha256 and the sha256 of each boundTables.layouts entry equal the identity this checkout '
                           'computes, where a table layout identity is table_layout_identity() of the pin of that table in ALL_TABLE_LAYOUTS, stale '
                           'when one differs and the key rebuilt from its provenance is the name of an index record naming that folder, and '
                           'unverified otherwise.')


def table_layout_sha256(layout_identity):
    return sha(json_bytes(layout_identity))


def current_converter_identity():
    return {'converterSha256': implementation_hash(), 'umodelSha256': UMODEL_SHA256, 'tableDecoderSha256': table_decoder_sources_sha256(),
            TABLE_LAYOUT_SHA256_BY_TABLE_FIELD: {name: table_layout_sha256(table_layout_identity(pin)) for name, pin in ALL_TABLE_LAYOUTS.items()}}


def provenance_identity_and_key(provenance_path):
    if not provenance_path.is_file() or os.stat(provenance_path, follow_symlinks=False).st_file_attributes & REPARSE_POINT_ATTRIBUTE:
        return None
    try:
        provenance = json.loads(provenance_path.read_bytes())
        identity = {'converterSha256': provenance['converterSha256'], 'umodelSha256': provenance['tool']['sha256']}
        bound_tables = provenance.get(BOUND_TABLES_FIELD)
        if bound_tables is not None:
            identity['tableDecoderSha256'] = bound_tables['decoderSha256']
            identity[TABLE_LAYOUT_SHA256_BY_TABLE_FIELD] = {name: table_layout_sha256(layout) for name, layout in bound_tables['layouts'].items()}
        key = converter_index_key(provenance['request'], identity['converterSha256'], identity['umodelSha256'], bound_tables)
    except (ValueError, KeyError, TypeError, AttributeError):
        return None
    return identity, key


def identity_field_is_current(field, value, current_identity):
    if field == TABLE_LAYOUT_SHA256_BY_TABLE_FIELD:
        return all(current_identity[field].get(name) == layout_sha256 for name, layout_sha256 in value.items())
    return current_identity[field] == value


def content_folder_identity(lane_folder, content_folder, index_record_paths, current_identity):
    identity_and_key = provenance_identity_and_key(lane_folder / content_folder / PROVENANCE_FILE_NAME)
    if identity_and_key is None:
        return UNVERIFIED_IDENTITY
    identity, key = identity_and_key
    if all(identity_field_is_current(field, value, current_identity) for field, value in identity.items()):
        return CURRENT_IDENTITY
    index_keys = {PurePosixPath(record_path).name.casefold().removesuffix(INDEX_RECORD_SUFFIX) for record_path in index_record_paths}
    return STALE_IDENTITY if key in index_keys else UNVERIFIED_IDENTITY


def content_folder_identities(lane_folder, index_records_by_content_folder, current_identity):
    return {content_folder: content_folder_identity(lane_folder, content_folder, record_paths, current_identity)
            for content_folder, record_paths in index_records_by_content_folder.items()}
