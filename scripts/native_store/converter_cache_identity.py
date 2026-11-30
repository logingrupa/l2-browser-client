from __future__ import annotations

import json
import os
from pathlib import PurePosixPath

from native_assets import UMODEL_SHA256, implementation_hash, sha
from native_assets_lib.gltf import json_bytes
from native_store.store_paths import REPARSE_POINT_ATTRIBUTE

PROVENANCE_FILE_NAME = 'provenance.json'
CURRENT_IDENTITY = 'current'
STALE_IDENTITY = 'stale'
UNVERIFIED_IDENTITY = 'unverified'
INDEX_RECORD_SUFFIX = '.json'
CONVERTER_IDENTITY_RULE = ('Converter.convert keys each index record as sha256(json_bytes({request, implementation: implementation_hash(), '
                           'umodel: UMODEL_SHA256})), where implementation_hash() is process_converter_sources_sha256(CONVERTER_SOURCE_MODULES) '
                           'over the native_assets source closure, and writes the same request, converterSha256 and tool.sha256 into the '
                           'provenance.json of the content folder it publishes. A folder is current when its provenance converterSha256 and '
                           'tool.sha256 equal the identity this checkout computes, stale when they differ and the key rebuilt from its provenance '
                           'is the name of an index record naming that folder, and unverified otherwise.')


def current_converter_identity():
    return {'converterSha256': implementation_hash(), 'umodelSha256': UMODEL_SHA256}


def provenance_identity_and_key(provenance_path):
    if not provenance_path.is_file() or os.stat(provenance_path, follow_symlinks=False).st_file_attributes & REPARSE_POINT_ATTRIBUTE:
        return None
    try:
        provenance = json.loads(provenance_path.read_bytes())
        identity = {'converterSha256': provenance['converterSha256'], 'umodelSha256': provenance['tool']['sha256']}
        key = sha(json_bytes({'request': provenance['request'], 'implementation': identity['converterSha256'], 'umodel': identity['umodelSha256']}))
    except (ValueError, KeyError, TypeError):
        return None
    return identity, key


def content_folder_identity(lane_folder, content_folder, index_record_paths, current_identity):
    identity_and_key = provenance_identity_and_key(lane_folder / content_folder / PROVENANCE_FILE_NAME)
    if identity_and_key is None:
        return UNVERIFIED_IDENTITY
    identity, key = identity_and_key
    if identity == current_identity:
        return CURRENT_IDENTITY
    index_keys = {PurePosixPath(record_path).name.casefold().removesuffix(INDEX_RECORD_SUFFIX) for record_path in index_record_paths}
    return STALE_IDENTITY if key in index_keys else UNVERIFIED_IDENTITY


def content_folder_identities(lane_folder, index_records_by_content_folder, current_identity):
    return {content_folder: content_folder_identity(lane_folder, content_folder, record_paths, current_identity)
            for content_folder, record_paths in index_records_by_content_folder.items()}
