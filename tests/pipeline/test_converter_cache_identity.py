from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from native_assets import BOUND_TABLES_FIELD, UMODEL_SHA256, bound_tables_identity, converter_cache_key, converter_index_key, implementation_hash, sha
from native_assets_lib.gltf import json_bytes
from native_catalog.table_layouts.all_table_layouts import ALL_TABLE_LAYOUTS
from native_catalog.table_layouts.npcgrp_table_layout import NPCGRP_TABLE_LAYOUT
from native_catalog.tables import CRYPTO_SOURCE, SCHEMA_ROOT, table_layout_identity
from native_store.converter_cache_identity import (CURRENT_IDENTITY, STALE_IDENTITY, TABLE_LAYOUT_SHA256_BY_TABLE_FIELD, UNVERIFIED_IDENTITY,
                                                   content_folder_identity, current_converter_identity, folder_provenance)

CONTENT_FOLDER = 'c' * 64
NPCGRP_BINDING = {'table': 'npcgrp', 'sourceSha256': 'a' * 64, 'meshPath': ['npc', 0, 'mesh_name']}
SKILLSOUNDGRP_BINDING = {'table': 'skillsoundgrp', 'sourceSha256': 'b' * 64, 'meshPath': ['skill', 0, 'mesh_name']}
BOUND_REQUEST = {'kind': 'model', 'package': 'Fixture', 'object': 'Fixture.mesh', 'sourceBinding': NPCGRP_BINDING}
TWO_TABLE_REQUEST = {'kind': 'model', 'parts': [{'package': 'Fixture', 'object': 'Fixture.body', 'sourceBinding': NPCGRP_BINDING},
                                                {'package': 'Fixture', 'object': 'Fixture.voice', 'sourceBinding': SKILLSOUNDGRP_BINDING}]}
UNBOUND_REQUEST = {'kind': 'texture', 'package': 'Fixture', 'object': 'FixtureTex.a'}
EARLIER_DECODER_SHA256 = sha(b'an earlier table decoder')
EARLIER_CONVERTER_SHA256 = 'f' * 64
UNNAMED_INDEX_KEY = '0' * 64


def synthetic_layout_identity(pin):
    return {'schema': {'file': pin.layout_file, 'sha256': pin.layout_sha256}, 'formatDefinitionPins': {}}


def synthetic_supplied_tables():
    return {name: synthetic_layout_identity(ALL_TABLE_LAYOUTS[name]) for name in ('npcgrp', 'skillsoundgrp')}


def supplied_tables():
    return {NPCGRP_TABLE_LAYOUT.name: table_layout_identity(NPCGRP_TABLE_LAYOUT)}


def earlier_npcgrp_layout_tables():
    layout_identity = table_layout_identity(NPCGRP_TABLE_LAYOUT)
    earlier_schema = {**layout_identity['schema'], 'sha256': sha(b'an earlier npcgrp layout')}
    earlier_evidence = {**layout_identity['schema'], 'clientLayoutEvidence': {'reader': 'an earlier npcgrp reader citation'}}
    return {'an earlier layout file': {NPCGRP_TABLE_LAYOUT.name: {**layout_identity, 'schema': earlier_schema}},
            'earlier client layout evidence for the same layout file': {NPCGRP_TABLE_LAYOUT.name: {**layout_identity, 'schema': earlier_evidence}}}


def converter_written_provenance(request, bound_tables_by_name):
    provenance = {'request': request}
    bound_tables = bound_tables_identity(request, bound_tables_by_name)
    if bound_tables is not None:
        provenance[BOUND_TABLES_FIELD] = bound_tables
    return provenance


def index_record(converter_sha256=None):
    return {'directory': CONTENT_FOLDER, 'converterSha256': converter_sha256 or implementation_hash(), 'umodelSha256': UMODEL_SHA256}


class ContentFolderFixture(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix='converter-cache-identity-')
        self.addCleanup(temporary.cleanup)
        self.lane_folder = Path(temporary.name)
        (self.lane_folder / CONTENT_FOLDER).mkdir()

    def write_provenance(self, provenance):
        path = self.lane_folder / CONTENT_FOLDER / 'provenance.json'
        path.write_bytes(json_bytes(provenance))
        return path

    def identity_named_by(self, records_by_index_key, bound_table_names, current_identity=None):
        provenance = folder_provenance(self.lane_folder / CONTENT_FOLDER / 'provenance.json')
        records_by_path = {f'index/{key}.json': record for key, record in records_by_index_key.items()}
        return content_folder_identity(provenance, records_by_path, current_identity or current_converter_identity(bound_table_names))


class BoundTablesMatchRequestTests(ContentFolderFixture):
    def setUp(self):
        super().setUp()
        patcher = patch('native_store.converter_cache_identity.table_layout_identity', side_effect=synthetic_layout_identity)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_a_provenance_whose_bound_tables_match_the_tables_its_request_binds_is_current(self):
        for request in (BOUND_REQUEST, TWO_TABLE_REQUEST):
            with self.subTest(request=request.get('object', 'two-table assembly')):
                self.write_provenance(converter_written_provenance(request, synthetic_supplied_tables()))
                key = converter_cache_key(request, synthetic_supplied_tables())
                self.assertEqual(self.identity_named_by({key: index_record()}, ['npcgrp', 'skillsoundgrp']), CURRENT_IDENTITY)

    def test_a_bound_folder_written_before_bound_tables_existed_is_stale_by_its_pre_branch_index_key_and_never_current(self):
        for label, converter_sha256 in (('an earlier converter', EARLIER_CONVERTER_SHA256), ('this converter', implementation_hash())):
            with self.subTest(converter=label):
                self.write_provenance({'request': BOUND_REQUEST, 'converterSha256': converter_sha256, 'tool': {'sha256': UMODEL_SHA256}})
                pre_branch_key = converter_index_key(BOUND_REQUEST, converter_sha256, UMODEL_SHA256, None)
                pre_identity_record = {'directory': CONTENT_FOLDER}
                self.assertEqual(self.identity_named_by({pre_branch_key: pre_identity_record}, ['npcgrp']), STALE_IDENTITY)
                self.assertEqual(self.identity_named_by({UNNAMED_INDEX_KEY: pre_identity_record}, ['npcgrp']), UNVERIFIED_IDENTITY)

    def test_a_bound_request_whose_provenance_bound_tables_are_empty_or_incomplete_is_unverified(self):
        written_bound_tables = converter_written_provenance(TWO_TABLE_REQUEST, synthetic_supplied_tables())[BOUND_TABLES_FIELD]
        incomplete_layouts = {'npcgrp': written_bound_tables['layouts']['npcgrp']}
        for label, request, bound_tables in (
                ('an empty object', BOUND_REQUEST, {}),
                ('no layouts', BOUND_REQUEST, {**written_bound_tables, 'layouts': {}}),
                ('one of two layouts', TWO_TABLE_REQUEST, {**written_bound_tables, 'layouts': incomplete_layouts}),
                ('another table', BOUND_REQUEST, {**written_bound_tables, 'layouts': {'skillsoundgrp': written_bound_tables['layouts']['skillsoundgrp']}}),
                ('layouts for an unbound request', UNBOUND_REQUEST, {**written_bound_tables, 'layouts': incomplete_layouts})):
            with self.subTest(bound_tables=label):
                self.write_provenance({'request': request, BOUND_TABLES_FIELD: bound_tables})
                self.assertIsNone(folder_provenance(self.lane_folder / CONTENT_FOLDER / 'provenance.json'))
                key = converter_cache_key(request, synthetic_supplied_tables())
                self.assertEqual(self.identity_named_by({key: index_record()}, ['npcgrp', 'skillsoundgrp']), UNVERIFIED_IDENTITY)


class ConverterEditIdentityTests(ContentFolderFixture):
    def setUp(self):
        super().setUp()
        self.write_provenance(converter_written_provenance(UNBOUND_REQUEST, {}))
        self.current_key = converter_cache_key(UNBOUND_REQUEST, {})
        self.earlier_key = converter_index_key(UNBOUND_REQUEST, EARLIER_CONVERTER_SHA256, UMODEL_SHA256, None)

    def test_a_folder_an_earlier_converter_published_is_stale_until_this_converter_adds_its_own_index_record(self):
        earlier_record = index_record(EARLIER_CONVERTER_SHA256)
        self.assertEqual(self.identity_named_by({self.earlier_key: earlier_record}, []), STALE_IDENTITY)
        self.assertEqual(self.identity_named_by({self.earlier_key: earlier_record, self.current_key: index_record()}, []), CURRENT_IDENTITY)

    def test_an_index_record_whose_identity_does_not_rebuild_its_file_name_does_not_count(self):
        self.assertEqual(self.identity_named_by({self.earlier_key: index_record()}, []), UNVERIFIED_IDENTITY)
        self.assertEqual(self.identity_named_by({UNNAMED_INDEX_KEY: index_record()}, []), UNVERIFIED_IDENTITY)
        self.assertEqual(self.identity_named_by({self.current_key: {**index_record(), 'umodelSha256': None}}, []), UNVERIFIED_IDENTITY)

    def test_a_folder_whose_identity_is_in_its_provenance_is_stale_by_its_key_and_never_current(self):
        self.write_provenance({**converter_written_provenance(UNBOUND_REQUEST, {}), 'converterSha256': implementation_hash(), 'tool': {'sha256': UMODEL_SHA256}})
        self.assertEqual(self.identity_named_by({self.current_key: {'directory': CONTENT_FOLDER}}, []), STALE_IDENTITY)
        self.assertEqual(self.identity_named_by({UNNAMED_INDEX_KEY: {'directory': CONTENT_FOLDER}}, []), UNVERIFIED_IDENTITY)


class CurrentConverterIdentityTests(unittest.TestCase):
    def test_the_current_identity_computes_a_layout_identity_only_for_each_named_pinned_table(self):
        with patch('native_store.converter_cache_identity.table_layout_identity', side_effect=synthetic_layout_identity) as layout_identity:
            identity = current_converter_identity(['skillsoundgrp', 'npcgrp', 'an unpinned table'])
        self.assertEqual([call.args[0] for call in layout_identity.call_args_list], [NPCGRP_TABLE_LAYOUT, ALL_TABLE_LAYOUTS['skillsoundgrp']])
        self.assertEqual(sorted(identity[TABLE_LAYOUT_SHA256_BY_TABLE_FIELD]), ['npcgrp', 'skillsoundgrp'])

    def test_the_current_identity_of_no_bound_table_reads_no_schema_file(self):
        with patch('native_catalog.tables.checked_bytes', side_effect=AssertionError('a schema file was read')):
            identity = current_converter_identity([])
        self.assertEqual((identity['converterSha256'], identity[TABLE_LAYOUT_SHA256_BY_TABLE_FIELD]), (implementation_hash(), {}))


@unittest.skipUnless(SCHEMA_ROOT.is_dir() and CRYPTO_SOURCE.is_file(), 'Pinned table formats unavailable')
class ConverterCacheIdentityTests(ContentFolderFixture):
    def test_a_folder_is_current_only_by_the_index_key_the_converter_wrote_for_bound_and_unbound_requests(self):
        for request in (BOUND_REQUEST, UNBOUND_REQUEST):
            with self.subTest(request=request['object']):
                self.write_provenance(converter_written_provenance(request, supplied_tables()))
                key = converter_cache_key(request, supplied_tables())
                self.assertEqual(self.identity_named_by({key: index_record()}, ['npcgrp']), CURRENT_IDENTITY)
                self.assertEqual(self.identity_named_by({UNNAMED_INDEX_KEY: index_record()}, ['npcgrp']), UNVERIFIED_IDENTITY)

    def test_a_bound_folder_decoded_by_an_earlier_table_decoder_is_stale_and_one_by_this_decoder_is_current(self):
        with patch('native_assets.table_decoder_sources_sha256', return_value=EARLIER_DECODER_SHA256):
            earlier_provenance = converter_written_provenance(BOUND_REQUEST, supplied_tables())
            earlier_key = converter_cache_key(BOUND_REQUEST, supplied_tables())
        self.write_provenance(earlier_provenance)
        self.assertEqual(self.identity_named_by({earlier_key: index_record()}, ['npcgrp']), STALE_IDENTITY)
        self.assertEqual(self.identity_named_by({UNNAMED_INDEX_KEY: index_record()}, ['npcgrp']), UNVERIFIED_IDENTITY)
        self.write_provenance(converter_written_provenance(BOUND_REQUEST, supplied_tables()))
        self.assertEqual(self.identity_named_by({converter_cache_key(BOUND_REQUEST, supplied_tables()): index_record()}, ['npcgrp']), CURRENT_IDENTITY)

    def test_a_bound_folder_converted_under_an_earlier_layout_pin_of_its_table_is_stale(self):
        for change, earlier_tables in earlier_npcgrp_layout_tables().items():
            with self.subTest(change=change):
                self.write_provenance(converter_written_provenance(BOUND_REQUEST, earlier_tables))
                earlier_key = converter_cache_key(BOUND_REQUEST, earlier_tables)
                self.assertNotEqual(earlier_key, converter_cache_key(BOUND_REQUEST, supplied_tables()))
                self.assertEqual(self.identity_named_by({earlier_key: index_record()}, ['npcgrp']), STALE_IDENTITY)
                self.assertEqual(self.identity_named_by({UNNAMED_INDEX_KEY: index_record()}, ['npcgrp']), UNVERIFIED_IDENTITY)

    def test_an_unbound_folder_is_current_whatever_the_table_decoder(self):
        self.write_provenance(converter_written_provenance(UNBOUND_REQUEST, supplied_tables()))
        with patch('native_store.converter_cache_identity.table_decoder_sources_sha256', return_value=EARLIER_DECODER_SHA256):
            current_identity = current_converter_identity([])
        key = converter_cache_key(UNBOUND_REQUEST, supplied_tables())
        self.assertEqual(self.identity_named_by({key: index_record()}, [], current_identity), CURRENT_IDENTITY)

    def test_a_bound_provenance_whose_bound_tables_lack_the_decoder_or_hold_no_layout_map_is_unverified(self):
        written_bound_tables = converter_written_provenance(BOUND_REQUEST, supplied_tables())[BOUND_TABLES_FIELD]
        for label, bound_tables in (('no decoder', {'layouts': written_bound_tables['layouts']}),
                                    ('layouts as a list', {**written_bound_tables, 'layouts': list(written_bound_tables['layouts'].values())})):
            with self.subTest(bound_tables=label):
                self.write_provenance({**converter_written_provenance(BOUND_REQUEST, supplied_tables()), BOUND_TABLES_FIELD: bound_tables})
                key = converter_cache_key(BOUND_REQUEST, supplied_tables())
                self.assertEqual(self.identity_named_by({key: index_record()}, ['npcgrp']), UNVERIFIED_IDENTITY)

    def test_a_schema_root_and_crypto_source_given_as_text_yield_the_layout_identity_of_their_paths(self):
        identities_by_pin = {name: table_layout_identity(pin, str(SCHEMA_ROOT), str(CRYPTO_SOURCE)) for name, pin in ALL_TABLE_LAYOUTS.items()}
        self.assertEqual(identities_by_pin, {name: table_layout_identity(pin) for name, pin in ALL_TABLE_LAYOUTS.items()})
        self.assertTrue(any({'compoundDefinitionEvidence', 'primitiveDefinitionEvidence'} & identity['schema'].keys()
                            for identity in identities_by_pin.values()))


if __name__ == '__main__':
    unittest.main()
