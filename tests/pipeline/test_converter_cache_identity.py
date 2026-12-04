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
from native_catalog.tables import CRYPTO_SOURCE, SCHEMA_ROOT, table_layout_identity
from native_store.converter_cache_identity import (CURRENT_IDENTITY, STALE_IDENTITY, UNVERIFIED_IDENTITY, content_folder_identity,
                                                   current_converter_identity, provenance_identity_and_key)

CONTENT_FOLDER = 'c' * 64
BOUND_REQUEST = {'kind': 'model', 'package': 'Fixture', 'object': 'Fixture.mesh',
                 'sourceBinding': {'table': 'npcgrp', 'sourceSha256': 'a' * 64, 'meshPath': ['npc', 0, 'mesh_name']}}
UNBOUND_REQUEST = {'kind': 'texture', 'package': 'Fixture', 'object': 'FixtureTex.a'}
EARLIER_DECODER_SHA256 = sha(b'an earlier table decoder')


def supplied_tables():
    return {NPCGRP_TABLE_LAYOUT.name: table_layout_identity(NPCGRP_TABLE_LAYOUT)}


def earlier_npcgrp_layout_tables():
    layout_identity = table_layout_identity(NPCGRP_TABLE_LAYOUT)
    earlier_schema = {**layout_identity['schema'], 'sha256': sha(b'an earlier npcgrp layout')}
    earlier_evidence = {**layout_identity['schema'], 'clientLayoutEvidence': {'reader': 'an earlier npcgrp reader citation'}}
    return {'an earlier layout file': {NPCGRP_TABLE_LAYOUT.name: {**layout_identity, 'schema': earlier_schema}},
            'earlier client layout evidence for the same layout file': {NPCGRP_TABLE_LAYOUT.name: {**layout_identity, 'schema': earlier_evidence}}}


def converter_written_provenance(request, bound_tables_by_name):
    provenance = {'request': request, 'converterSha256': implementation_hash(), 'tool': {'sha256': UMODEL_SHA256}}
    bound_tables = bound_tables_identity(request, bound_tables_by_name)
    if bound_tables is not None:
        provenance[BOUND_TABLES_FIELD] = bound_tables
    return provenance


@unittest.skipUnless(SCHEMA_ROOT.is_dir() and CRYPTO_SOURCE.is_file(), 'Pinned table formats unavailable')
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
                _, rebuilt_key = provenance_identity_and_key(self.write_provenance(converter_written_provenance(request, supplied_tables())))
                self.assertEqual(rebuilt_key, converter_cache_key(request, supplied_tables()))

    def test_a_bound_folder_decoded_by_an_earlier_table_decoder_is_stale_and_one_by_this_decoder_is_current(self):
        with patch('native_assets.table_decoder_sources_sha256', return_value=EARLIER_DECODER_SHA256):
            earlier_provenance = converter_written_provenance(BOUND_REQUEST, supplied_tables())
            earlier_key = converter_cache_key(BOUND_REQUEST, supplied_tables())
        self.write_provenance(earlier_provenance)
        self.assertEqual(self.identity_named_by(earlier_key), STALE_IDENTITY)
        self.assertEqual(self.identity_named_by('0' * 64), UNVERIFIED_IDENTITY)
        self.write_provenance(converter_written_provenance(BOUND_REQUEST, supplied_tables()))
        self.assertEqual(self.identity_named_by(converter_cache_key(BOUND_REQUEST, supplied_tables())), CURRENT_IDENTITY)

    def test_a_bound_folder_converted_under_an_earlier_layout_pin_of_its_table_is_stale(self):
        for change, earlier_tables in earlier_npcgrp_layout_tables().items():
            with self.subTest(change=change):
                self.write_provenance(converter_written_provenance(BOUND_REQUEST, earlier_tables))
                earlier_key = converter_cache_key(BOUND_REQUEST, earlier_tables)
                self.assertNotEqual(earlier_key, converter_cache_key(BOUND_REQUEST, supplied_tables()))
                self.assertEqual(self.identity_named_by(earlier_key), STALE_IDENTITY)
                self.assertEqual(self.identity_named_by('0' * 64), UNVERIFIED_IDENTITY)

    def test_an_unbound_folder_is_current_whatever_the_table_decoder(self):
        self.write_provenance(converter_written_provenance(UNBOUND_REQUEST, supplied_tables()))
        with patch('native_store.converter_cache_identity.table_decoder_sources_sha256', return_value=EARLIER_DECODER_SHA256):
            current_identity = current_converter_identity()
        self.assertEqual(content_folder_identity(self.lane_folder, CONTENT_FOLDER, [], current_identity), CURRENT_IDENTITY)

    def test_a_bound_provenance_whose_bound_tables_lack_the_decoder_or_hold_no_layout_map_is_unverified(self):
        written_bound_tables = converter_written_provenance(BOUND_REQUEST, supplied_tables())[BOUND_TABLES_FIELD]
        for label, bound_tables in (('no decoder', {'layouts': written_bound_tables['layouts']}),
                                    ('layouts as a list', {**written_bound_tables, 'layouts': list(written_bound_tables['layouts'].values())})):
            with self.subTest(bound_tables=label):
                self.write_provenance({**converter_written_provenance(BOUND_REQUEST, supplied_tables()), BOUND_TABLES_FIELD: bound_tables})
                self.assertEqual(self.identity_named_by(converter_cache_key(BOUND_REQUEST, supplied_tables())), UNVERIFIED_IDENTITY)


if __name__ == '__main__':
    unittest.main()
