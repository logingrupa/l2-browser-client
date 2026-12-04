from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from native_assets import BOUND_TABLES_FIELD, UMODEL_SHA256, bound_tables_identity, converter_cache_key, implementation_hash, sha
from native_assets_lib.gltf import json_bytes
from native_catalog.table_layouts.npcgrp_table_layout import NPCGRP_TABLE_LAYOUT
from native_store.converter_cache_identity import (CURRENT_IDENTITY, STALE_IDENTITY, UNVERIFIED_IDENTITY, content_folder_identity,
                                                   current_converter_identity, provenance_identity_and_key)

CONTENT_FOLDER = 'c' * 64
BOUND_REQUEST = {'kind': 'model', 'package': 'Fixture', 'object': 'Fixture.mesh',
                 'sourceBinding': {'table': 'npcgrp', 'sourceSha256': 'a' * 64, 'meshPath': ['npc', 0, 'mesh_name']}}
UNBOUND_REQUEST = {'kind': 'texture', 'package': 'Fixture', 'object': 'FixtureTex.a'}
SUPPLIED_TABLES = {NPCGRP_TABLE_LAYOUT.name: {'schema': {'file': NPCGRP_TABLE_LAYOUT.layout_file, 'sha256': NPCGRP_TABLE_LAYOUT.layout_sha256},
                                              'formatDefinitionPins': {NPCGRP_TABLE_LAYOUT.layout_file: NPCGRP_TABLE_LAYOUT.layout_sha256}}}
EARLIER_DECODER_SHA256 = sha(b'an earlier table decoder')


def converter_written_provenance(request):
    provenance = {'request': request, 'converterSha256': implementation_hash(), 'tool': {'sha256': UMODEL_SHA256}}
    bound_tables = bound_tables_identity(request, SUPPLIED_TABLES)
    if bound_tables is not None:
        provenance[BOUND_TABLES_FIELD] = bound_tables
    return provenance


class ConverterCacheIdentityTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix='converter-cache-identity-')
        self.addCleanup(temporary.cleanup)
        self.lane_folder = Path(temporary.name)
        (self.lane_folder / CONTENT_FOLDER).mkdir()

    def write_provenance(self, provenance):
        path = self.lane_folder / CONTENT_FOLDER / 'provenance.json'
        path.write_bytes(json_bytes(provenance))
        return path

    def identity_named_by(self, index_key):
        return content_folder_identity(self.lane_folder, CONTENT_FOLDER, [f'index/{index_key}.json'], current_converter_identity())

    def test_the_key_rebuilt_from_a_provenance_is_the_index_key_the_converter_wrote_for_bound_and_unbound_requests(self):
        for request in (BOUND_REQUEST, UNBOUND_REQUEST):
            with self.subTest(request=request['object']):
                _, rebuilt_key = provenance_identity_and_key(self.write_provenance(converter_written_provenance(request)))
                self.assertEqual(rebuilt_key, converter_cache_key(request, SUPPLIED_TABLES))

    def test_a_bound_folder_decoded_by_an_earlier_table_decoder_is_stale_and_one_by_this_decoder_is_current(self):
        with patch('native_assets.table_decoder_sources_sha256', return_value=EARLIER_DECODER_SHA256):
            earlier_provenance = converter_written_provenance(BOUND_REQUEST)
            earlier_key = converter_cache_key(BOUND_REQUEST, SUPPLIED_TABLES)
        self.write_provenance(earlier_provenance)
        self.assertEqual(self.identity_named_by(earlier_key), STALE_IDENTITY)
        self.assertEqual(self.identity_named_by('0' * 64), UNVERIFIED_IDENTITY)
        self.write_provenance(converter_written_provenance(BOUND_REQUEST))
        self.assertEqual(self.identity_named_by(converter_cache_key(BOUND_REQUEST, SUPPLIED_TABLES)), CURRENT_IDENTITY)

    def test_an_unbound_folder_is_current_whatever_the_table_decoder(self):
        self.write_provenance(converter_written_provenance(UNBOUND_REQUEST))
        with patch('native_store.converter_cache_identity.table_decoder_sources_sha256', return_value=EARLIER_DECODER_SHA256):
            current_identity = current_converter_identity()
        self.assertEqual(content_folder_identity(self.lane_folder, CONTENT_FOLDER, [], current_identity), CURRENT_IDENTITY)

    def test_a_bound_provenance_whose_bound_tables_lack_the_decoder_is_unverified(self):
        provenance = converter_written_provenance(BOUND_REQUEST)
        provenance[BOUND_TABLES_FIELD] = {'layouts': provenance[BOUND_TABLES_FIELD]['layouts']}
        self.write_provenance(provenance)
        self.assertEqual(self.identity_named_by(converter_cache_key(BOUND_REQUEST, SUPPLIED_TABLES)), UNVERIFIED_IDENTITY)


if __name__ == '__main__':
    unittest.main()
