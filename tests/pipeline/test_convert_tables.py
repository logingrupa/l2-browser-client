import contextlib
import io
import json
from pathlib import Path
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'scripts' / 'data'))
import convert_tables
from convert_tables import (DECODE_TABLE_ALGORITHM_VERSION, LOCAL_DESCRIPTOR_ROUTE, TABLES_CATALOG_CAPACITY, convert_table_unit,
                            write_table_to_store)
from hash_reference_client_tree import canonical_json_bytes
from lane_unit_outcomes import LaneUnitOutcomeError, replace_unit_gap_row, seal_unit_manifest
from native_catalog.tables import CRYPTO_SOURCE, NON_FINITE_FLOAT32_KEY, SAFE_PACKAGE_TRAILER, SCHEMA_ROOT, interlude_descriptor_links
from native_store.catalog_writer import TABLE_MANIFEST_PATH_PATTERN, validate_catalog_record
from native_store.verified_file_writes import CatalogWriteError
from native_store.data_ui_table_manifest import native_table_manifest
from native_store.gap_rows import read_gap_rows
from native_store.interprocess_lock import INTERPROCESS_LOCK_FOLDER_NAME
from native_store.store_paths import lane_store_root, lane_work_root
from native_store.unit_ledger import UnitLedger
from reference_client_guard import require_reference_client
from reference_client_lock_fixture import lock_client_as_checked_conversion_root
from table_name_index_sources import NAME_INDEX_SOURCES

COMMITTED_INVENTORY_PATH = ROOT / 'docs' / 'parts' / 'data' / 'dat-table-inventory.json'
NPCNAME_FILE = 'system/npcname-e.dat'
ZONENAME_FILE = 'system/zonename-e.dat'
UNPAIRED_SURROGATE_WIDE_ASCF = bytes([0x82]) + struct.pack('<2H', 0xd800, 0)


def ascf(raw_text):
    raw = raw_text + b'\0' if raw_text else b''
    return bytes([len(raw)]) + raw


def encoded_npcname_payload(identifiers_and_encoded_names):
    encoded_rows = b''.join(struct.pack('<I', identifier) + encoded_name + ascf(b'') + bytes.fromhex('9ce8a9ff')
                            for identifier, encoded_name in identifiers_and_encoded_names)
    return struct.pack('<I', len(identifiers_and_encoded_names)) + encoded_rows + SAFE_PACKAGE_TRAILER


def synthetic_npcname_payload(rows):
    return encoded_npcname_payload([(identifier, ascf(name)) for identifier, name in rows])


def synthetic_zonename_payload(top_float32_bytes):
    zone = (struct.pack('<4I', 1, 2, 3, 4) + top_float32_bytes + struct.pack('<f', -100.0) + ascf(b'Zone')
            + struct.pack('<6I', *range(6)) + struct.pack('<f', 0.5) + ascf(b'map'))
    return struct.pack('<I', 1) + zone + SAFE_PACKAGE_TRAILER


@unittest.skipUnless(SCHEMA_ROOT.is_dir() and CRYPTO_SOURCE.is_file(), 'pinned dat schema and open-l2encdec source unavailable in .assets/native-tools')
class ConvertTableUnitTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        base = Path(temporary_directory.name).resolve()
        self.project_root = base / 'project'
        (self.project_root / 'artifacts').mkdir(parents=True)
        client_root = base / 'conversion'
        (client_root / 'system').mkdir(parents=True)
        (client_root / NPCNAME_FILE).write_bytes(b'synthetic encrypted npcname table')
        (client_root / ZONENAME_FILE).write_bytes(b'synthetic encrypted zonename table')
        lock_client_as_checked_conversion_root(self, client_root, base / 'importa', [NPCNAME_FILE, ZONENAME_FILE])
        self.client_root = client_root
        self.client_access = require_reference_client(client_root)
        self.output_root = lane_store_root(self.project_root, 'data-ui')
        self.catalog_path = self.output_root / 'catalog.json'
        self.links = interlude_descriptor_links()

    def new_ledger(self):
        return UnitLedger(lane_work_root(self.project_root, 'data-ui'), 'decode', DECODE_TABLE_ALGORITHM_VERSION)

    def convert_with_payload(self, payload):
        with patch('native_catalog.tables.decode413', return_value=('fixture', payload)):
            return convert_table_unit(self.project_root, self.client_access, 'npcname-e', self.output_root, self.new_ledger(), self.links)

    def lane_file_bytes(self):
        lane_root = self.project_root / 'artifacts/lane-store/data-ui'
        return {path.relative_to(lane_root).as_posix(): path.read_bytes() for path in sorted(lane_root.rglob('*'))
                if path.is_file() and INTERPROCESS_LOCK_FOLDER_NAME not in path.relative_to(lane_root).parts}

    def run_main(self, arguments):
        error_output = io.StringIO()
        with patch.object(convert_tables, 'REPOSITORY_ROOT', self.project_root),                 patch.object(convert_tables, 'require_batch_preflight'),                 patch.object(convert_tables, 'run_at_below_normal_priority'),                 contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(error_output):
            exit_code = convert_tables.main(['--client', str(self.client_root), *arguments])
        return exit_code, error_output.getvalue()

    def tables_records(self):
        return json.loads(self.catalog_path.read_bytes())['tables']

    def test_decoded_table_is_written_cataloged_and_sealed(self):
        result = self.convert_with_payload(synthetic_npcname_payload([(17, b'Same NAME'), (99, b'Other')]))
        self.assertEqual(result['status'], 'decoded')
        [record] = self.tables_records()
        validate_catalog_record('tables', record)
        match = TABLE_MANIFEST_PATH_PATTERN.fullmatch(record['manifest'])
        self.assertIsNotNone(match)
        self.assertEqual((match['id'], match['sha256'], record['recordCount']), ('npcname-e', record['manifestSha256'], 2))
        manifest = json.loads((self.output_root / record['manifest'].removeprefix('/l2/')).read_bytes())
        self.assertEqual((manifest['kind'], manifest['schemaVersion'], manifest['route'], manifest['sourcePath']),
                         ('native-table', 1, LOCAL_DESCRIPTOR_ROUTE, NPCNAME_FILE))
        self.assertEqual([row['id'] for row in manifest['records']['npc']], [17, 99])
        self.assertEqual(manifest['sourceSha256'], record['sourceSha256'])
        seal_path = lane_work_root(self.project_root, 'data-ui') / 'table__npcname-e' / 'decode' / 'complete.json'
        self.assertTrue(seal_path.is_file())

    def test_rerun_of_a_sealed_table_skips_and_leaves_the_catalog_byte_identical(self):
        payload = synthetic_npcname_payload([(17, b'Same NAME')])
        self.convert_with_payload(payload)
        catalog_bytes = self.catalog_path.read_bytes()
        with patch.object(convert_tables, 'decode_table', side_effect=AssertionError('a sealed table must not be decoded again')):
            self.assertEqual(self.convert_with_payload(payload)['status'], 'skipped-sealed')
        self.assertEqual(self.catalog_path.read_bytes(), catalog_bytes)

    def test_a_resealed_table_whose_decode_changed_replaces_its_catalog_record_and_keeps_the_earlier_manifest(self):
        self.convert_with_payload(synthetic_npcname_payload([(17, b'Same NAME')]))
        [earlier_record] = self.tables_records()
        resealing_ledger = UnitLedger(lane_work_root(self.project_root, 'data-ui'), 'decode', DECODE_TABLE_ALGORITHM_VERSION + 1)
        with patch('native_catalog.tables.decode413', return_value=('fixture', synthetic_npcname_payload([(17, b'Same NAME'), (99, b'Other')]))):
            result = convert_table_unit(self.project_root, self.client_access, 'npcname-e', self.output_root, resealing_ledger, self.links)
        [record] = self.tables_records()
        self.assertEqual((result['status'], record['recordCount']), ('decoded', 2))
        self.assertNotEqual(record['manifestSha256'], earlier_record['manifestSha256'])
        self.assertTrue((self.output_root / earlier_record['manifest'].removeprefix('/l2/')).is_file())

    def test_an_unpaired_utf16_surrogate_becomes_a_decode_failed_gap_row_without_a_manifest(self):
        result = self.convert_with_payload(encoded_npcname_payload([(17, UNPAIRED_SURROGATE_WIDE_ASCF)]))
        self.assertEqual(result, {'unit': 'table:npcname-e', 'status': 'gap', 'reason': 'decode-failed:UnicodeDecodeError'})
        [gap_row] = read_gap_rows(self.project_root, 'data-ui')
        self.assertEqual((gap_row['key'], gap_row['part'], gap_row['step'], gap_row['status'], gap_row['reason']),
                         ('table:npcname-e', 'data', 'decode', 'gap', 'decode-failed:UnicodeDecodeError'))
        self.assertEqual(gap_row['sourceIdentity']['path'], NPCNAME_FILE)
        self.assertEqual(gap_row['evidence'], 'work/table__npcname-e/decode/receipt.json')
        self.assertFalse((self.output_root / 'tables').exists())
        self.assertFalse(self.catalog_path.exists())
        receipt = json.loads((self.project_root / 'artifacts/lane-store/data-ui' / gap_row['evidence']).read_bytes())
        self.assertEqual(receipt['gapRows'], [gap_row])
        self.assertEqual(self.convert_with_payload(b'')['status'], 'skipped-sealed')

    def test_a_non_finite_float_seals_a_decoded_unit_with_its_source_bytes_under_one_key(self):
        with patch('native_catalog.tables.decode413', return_value=('fixture', synthetic_zonename_payload(bytes.fromhex('ffffffff')))):
            result = convert_table_unit(self.project_root, self.client_access, 'zonename-e', self.output_root, self.new_ledger(), self.links)
        self.assertEqual((result['status'], result['recordCount']), ('decoded', 1))
        [record] = self.tables_records()
        [zone] = json.loads((self.output_root / record['manifest'].removeprefix('/l2/')).read_bytes())['records']['ZoneName']
        self.assertEqual((zone['Top'], zone['Bottom'], zone['unk1']), ({NON_FINITE_FLOAT32_KEY: 'FFFFFFFF'}, -100.0, 0.5))
        self.assertEqual(read_gap_rows(self.project_root, 'data-ui'), [])

    def test_format_error_becomes_a_decode_failed_gap_row(self):
        result = self.convert_with_payload(synthetic_npcname_payload([(17, b'Name')])[:-1])
        self.assertEqual(result['reason'], 'decode-failed:FormatError')

    def test_zero_record_table_keeps_record_count_zero(self):
        self.convert_with_payload(synthetic_npcname_payload([]))
        self.assertEqual([record['recordCount'] for record in self.tables_records()], [0])

    def test_table_name_without_a_descriptor_layout_exits_one_naming_it(self):
        exit_code, error_text = self.run_main(['--table', 'nosuchtable'])
        self.assertEqual(exit_code, 1)
        self.assertIn('nosuchtable.dat', error_text)
        self.assertEqual(self.lane_file_bytes(), {})

    def test_linked_table_missing_from_the_lock_exits_one_naming_it(self):
        exit_code, error_text = self.run_main(['--table', 'castlename-e'])
        self.assertEqual(exit_code, 1)
        self.assertIn('system/castlename-e.dat', error_text)
        self.assertEqual(self.lane_file_bytes(), {})

    def test_sealed_and_decode_failed_tables_both_survive_a_rerun_unchanged(self):
        payloads = {b'synthetic encrypted npcname table': synthetic_npcname_payload([(17, b'Same NAME')]),
                    b'synthetic encrypted zonename table': struct.pack('<I', 1) + SAFE_PACKAGE_TRAILER}
        with patch('native_catalog.tables.decode413', side_effect=lambda raw, *_: ('fixture', payloads[raw])):
            self.assertEqual(self.run_main(['--table', 'npcname-e', '--table', 'zonename-e'])[0], 0)
        self.assertEqual([record['id'] for record in self.tables_records()], ['npcname-e'])
        self.assertEqual([row['key'] for row in read_gap_rows(self.project_root, 'data-ui')], ['table:zonename-e'])
        lane_bytes = self.lane_file_bytes()
        with patch.object(convert_tables, 'decode_table', side_effect=AssertionError('a sealed unit must not be decoded again')):
            self.assertEqual(self.run_main(['--table', 'npcname-e', '--table', 'zonename-e'])[0], 0)
        self.assertEqual(self.lane_file_bytes(), lane_bytes)

    def test_manifest_records_are_the_decoded_data_unchanged_in_source_order(self):
        decoded_table = {'source': NPCNAME_FILE, 'sourceSha256': 'a' * 64, 'schema': {'descriptorSha256': 'b' * 64},
                         'data': {'data': 2, 'npc': [{'id': 99}, {'id': 17}]}}
        manifest = native_table_manifest('npcname-e', decoded_table, LOCAL_DESCRIPTOR_ROUTE)
        self.assertIs(manifest['records'], decoded_table['data'])
        self.assertEqual(manifest['recordCount'], 2)


class TablesCatalogCapacityTests(unittest.TestCase):
    def store_table_record(self, output_root, table):
        manifest = {'kind': 'native-table', 'table': table, 'recordCount': 0, 'sourceSha256': 'a' * 64, 'records': {}}
        return write_table_to_store(output_root, table, canonical_json_bytes(manifest), manifest)

    def test_the_capacity_is_one_record_per_inventory_table_plus_one_per_name_index(self):
        inventory_rows = json.loads(COMMITTED_INVENTORY_PATH.read_bytes())['rows']
        self.assertEqual(TABLES_CATALOG_CAPACITY, len(inventory_rows) + len(NAME_INDEX_SOURCES))

    def test_the_tables_slice_takes_every_capacity_record_and_refuses_one_more(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            project_root = Path(temporary_directory).resolve()
            (project_root / 'artifacts').mkdir()
            output_root = lane_store_root(project_root, 'data-ui')
            for index in range(TABLES_CATALOG_CAPACITY):
                self.store_table_record(output_root, f'table{index:02d}')
            self.assertEqual(len(json.loads((output_root / 'catalog.json').read_bytes())['tables']), TABLES_CATALOG_CAPACITY)
            with self.assertRaisesRegex(CatalogWriteError, f'catalog tables capacity {TABLES_CATALOG_CAPACITY} exceeded'):
                self.store_table_record(output_root, 'table99')


class ConvertTablesOutputGuardTests(unittest.TestCase):
    def test_an_output_folder_other_than_the_lane_store_is_not_accepted_before_any_other_work(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            project_root = Path(temporary_directory).resolve()
            (project_root / 'artifacts').mkdir()
            error_output = io.StringIO()
            with patch.object(convert_tables, 'REPOSITORY_ROOT', project_root),                     patch.object(convert_tables, 'require_reference_client', side_effect=AssertionError('client read before the guard')),                     contextlib.redirect_stderr(error_output), self.assertRaises(SystemExit) as raised:
                convert_tables.main(['--client', 'E:/Lineage2-client', '--output', str(project_root / 'artifacts' / 'tables-scratch'),
                                     '--table', 'npcname-e'])
            self.assertEqual(raised.exception.code, 2)
            self.assertIn('unrecognized arguments: --output', error_output.getvalue())
            self.assertEqual(sorted(path.name for path in project_root.rglob('*')), ['artifacts'])


class SealUnitManifestTests(unittest.TestCase):
    def test_a_manifest_outside_the_lane_folder_is_refused_before_the_unit_gap_row_is_removed(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            project_root = Path(temporary_directory).resolve()
            (project_root / 'artifacts').mkdir()
            ledger = UnitLedger(lane_work_root(project_root, 'data-ui'), 'decode', DECODE_TABLE_ALGORITHM_VERSION)
            gap_row = {'key': 'table:npcgrp', 'part': 'data', 'step': 'decode', 'status': 'gap', 'reason': 'decode-failed:FormatError',
                       'sourceIdentity': {'path': 'system/npcgrp.dat', 'sha256': 'a' * 64}, 'evidence': 'work/table__npcgrp/decode/receipt.json'}
            replace_unit_gap_row(project_root, ledger, 'table:npcgrp', gap_row)
            fingerprint = ledger.unit_fingerprint(['a' * 64], {'table': 'npcgrp'})
            ledger.begin('table:npcgrp', fingerprint)
            record = {'manifestSha256': 'b' * 64, 'manifestBytes': 2}
            with self.assertRaises(LaneUnitOutcomeError):
                seal_unit_manifest(project_root, ledger, 'table:npcgrp', fingerprint, [], {'table': 'npcgrp'},
                                   project_root / 'artifacts' / 'tables-scratch' / 'npcgrp.json', record)
            self.assertEqual(read_gap_rows(project_root, 'data-ui'), [gap_row])


if __name__ == '__main__':
    unittest.main()
