from __future__ import annotations

import json
import os
from pathlib import PurePosixPath

from native_assets import BOUND_TABLES_FIELD, UMODEL_SHA256, converter_index_key, implementation_hash, table_decoder_sources_sha256
from native_store.store_paths import REPARSE_POINT_ATTRIBUTE

PROVENANCE_FILE_NAME = 'provenance.json'
CURRENT_IDENTITY = 'current'
STALE_IDENTITY = 'stale'
UNVERIFIED_IDENTITY = 'unverified'
INDEX_RECORD_SUFFIX = '.json'
CONVERTER_IDENTITY_RULE = ('Converter.convert keys each index record as converter_index_key(request, implementation_hash(), UMODEL_SHA256, '
                           'boundTables), where implementation_hash() is process_converter_sources_sha256(CONVERTER_SOURCE_MODULES) over the '
                           'native_assets source closure and boundTables, present only for a request that binds a table, holds the '
                           'table_decoder_sources_sha256() of the native_catalog.tables closure and the schema and format pins of every bound '
                           'table, and writes the same request, converterSha256, tool.sha256 and boundTables into the provenance.json of the '
                           'content folder it publishes. A folder is current when its provenance converterSha256, tool.sha256 and, when it binds '
                           'a table, boundTables.decoderSha256 equal the identity this checkout computes, stale when one differs and the key '
                           'rebuilt from its provenance is the name of an index record naming that folder, and unverified otherwise.')


def current_converter_identity():
    return {'converterSha256': implementation_hash(), 'umodelSha256': UMODEL_SHA256, 'tableDecoderSha256': table_decoder_sources_sha256()}


def provenance_identity_and_key(provenance_path):
    if not provenance_path.is_file() or os.stat(provenance_path, follow_symlinks=False).st_file_attributes & REPARSE_POINT_ATTRIBUTE:
        return None
    try:
        provenance = json.loads(provenance_path.read_bytes())
        identity = {'converterSha256': provenance['converterSha256'], 'umodelSha256': provenance['tool']['sha256']}
        bound_tables = provenance.get(BOUND_TABLES_FIELD)
        if bound_tables is not None:
            identity['tableDecoderSha256'] = bound_tables['decoderSha256']
        key = converter_index_key(provenance['request'], identity['converterSha256'], identity['umodelSha256'], bound_tables)
    except (ValueError, KeyError, TypeError):
        return None
    return identity, key


def content_folder_identity(lane_folder, content_folder, index_record_paths, current_identity):
    identity_and_key = provenance_identity_and_key(lane_folder / content_folder / PROVENANCE_FILE_NAME)
    if identity_and_key is None:
        return UNVERIFIED_IDENTITY
    identity, key = identity_and_key
    if all(current_identity[field] == value for field, value in identity.items()):
        return CURRENT_IDENTITY
    index_keys = {PurePosixPath(record_path).name.casefold().removesuffix(INDEX_RECORD_SUFFIX) for record_path in index_record_paths}
    return STALE_IDENTITY if key in index_keys else UNVERIFIED_IDENTITY


def content_folder_identities(lane_folder, index_records_by_content_folder, current_identity):
    return {content_folder: content_folder_identity(lane_folder, content_folder, record_paths, current_identity)
            for content_folder, record_paths in index_records_by_content_folder.items()}
