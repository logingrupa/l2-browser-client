import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from actors import item_conversion
from actors.actor_unit_inventory import ACTOR_UNIT_CENSUS_RELATIVE_PATH, conversion_unit_key
from actors.item_census import item_census, item_units, run_item_batch
from actors.item_conversion import ItemConversionRun
from actors.item_requests import ARMOR_MESH_TYPE_FIELD
from actors.item_unit_inventory import mesh_texture_compound_selection, weapon_selection
from actors.npc_requests import CONVERTER_REFUSED_REASON_PREFIX
from catalog_store_fixture import write_store_catalog
from native_store.catalog_writer import read_store_catalog
from native_store.converted_model_store_files import MODEL_RECORD_FIELD_NAMES
from native_store.store_paths import lane_store_root, lane_work_root
from native_store.unit_ledger import locked_input_records
from test_item_requests import ARMOR_COLUMNS, armor_cell, arrow_census_selections, item_sources, synthetic_armor_row, synthetic_weapon_row

FIRST_CONVERTER_SHA256 = 'c' * 64
CHANGED_CONVERTER_SHA256 = 'd' * 64
WEAPON_ROWS = (synthetic_weapon_row(1), synthetic_weapon_row(2, meshes=('LineageWeapons.long_m00_wp',)),
               synthetic_weapon_row(3, meshes=('LineageWeapons.bow_m00_wp',)), synthetic_weapon_row(4, meshes=('LineageWeapons.axe_m00_wp',)))
LEATHER_SHIRT_ROW = synthetic_armor_row(22, {'m_HumnFigh': (('Fighter.MFighter_m001_u',), ('MFighter.MFighter_m001_t04_u',)),
                                             'm_HumnFigh_add': (('',), ('',))})
LEATHER_SHIRT_PRIMARY_RECORD_ID = 'interlude:item:22:body-part:10:armor:0'
WOODEN_ARROW_RECORD_ID = 'interlude:item:17:etcitem'


def convertible_census_unit(unit_kind, selection):
    return {'key': conversion_unit_key(unit_kind, selection), 'status': 'convertible', 'reason': None, 'unitKind': unit_kind, 'selection': selection}


def write_actor_unit_census(project_root, weapon_rows, armor_rows=(), arrow_selections=()):
    census_path = Path(project_root) / ACTOR_UNIT_CENSUS_RELATIVE_PATH
    census_path.parent.mkdir(parents=True, exist_ok=True)
    armor_selections = [mesh_texture_compound_selection(row, column) for row in armor_rows for column in ARMOR_COLUMNS]
    units = ([convertible_census_unit('weapon-mesh', weapon_selection(row)) for row in weapon_rows] +
             [convertible_census_unit('armor-mesh', selection) for selection in armor_selections if any(selection['meshes'])] +
             [convertible_census_unit(unit_kind, selection) for unit_kind, selection in arrow_selections])
    census_path.write_text(json.dumps({'tables': [{'table': 'weapongrp', 'rowCount': len(weapon_rows)},
                                                  {'table': 'armorgrp', 'rowCount': len(armor_rows)}], 'units': units}))
    return census_path


class SyntheticItemRun(ItemConversionRun):
    weapon_rows = WEAPON_ROWS
    armor_rows = ()
    itemname_ids = (1, 2, 3, 4)

    def __init__(self, project_root, client_root):
        client_access = SimpleNamespace(root=Path(client_root), lock=SimpleNamespace(records_by_path={}))
        converter = SimpleNamespace(output=Path(client_root).parent / 'converter-output')
        super().__init__(project_root, client_access, converter, lane_work_root(project_root, 'actors'), lane_store_root(project_root, 'actors'),
                         item_sources(list(self.weapon_rows), list(self.armor_rows), itemname_ids=list(self.itemname_ids)))
        self.converted_unit_keys = []
        self.converted_archive = Path(client_root).parent / 'converted.l2asset'
        self.converted_archive.write_bytes(b'synthetic converted archive')

    def converted_model_reason(self, unit):
        self.converted_unit_keys.append(unit['unitKey'])
        return None, {'file': self.converted_archive}


class SyntheticArmorItemRun(SyntheticItemRun):
    weapon_rows = ()
    armor_rows = (LEATHER_SHIRT_ROW,)
    itemname_ids = (22,)


class RefusingItemRun(SyntheticItemRun):
    def converted_model_reason(self, unit):
        self.converted_unit_keys.append(unit['unitKey'])
        return CONVERTER_REFUSED_REASON_PREFIX + 'synthetic refusal', None


def synthetic_model_store_files_and_record(record_id, archive_path):
    archive_sha256 = hashlib.sha256(Path(archive_path).read_bytes()).hexdigest()
    record = {'id': record_id, 'assetId': record_id, 'source': {'object': 'LineageWeapons.small_sword_m00_wp'},
              'archive': f'/l2/{archive_sha256}/asset.l2asset', 'archiveSha256': archive_sha256, 'nativeSkinAdapter': None}
    if record.keys() != MODEL_RECORD_FIELD_NAMES:
        raise AssertionError(f'the synthetic model record holds {sorted(record)}, not the builder field names')
    return {}, record


def record_pinning_an_older_archive(record):
    return {**record, 'archiveSha256': '1' * 64}


def record_with_inline_limitations(record):
    return {**record, 'limitations': ['a limitation the archive asset.json holds']}


class ItemConversionRunTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        temporary_root = Path(temporary_directory.name).resolve()
        self.project_root, self.client_root = temporary_root / 'project', temporary_root / 'client'
        (self.project_root / 'artifacts').mkdir(parents=True)
        write_actor_unit_census(self.project_root, WEAPON_ROWS)
        for name, replacement in (('converted_model_store_files_and_record', mock.Mock(side_effect=synthetic_model_store_files_and_record)),
                                  ('implementation_hash', mock.Mock(return_value=FIRST_CONVERTER_SHA256)),
                                  ('locked_input_records', mock.Mock(wraps=locked_input_records)),
                                  ('write_store', mock.Mock(wraps=item_conversion.write_store))):
            patcher = mock.patch.object(item_conversion, name, replacement)
            setattr(self, name, patcher.start())
            self.addCleanup(patcher.stop)

    def catalog_model_ids(self):
        catalog, _ = read_store_catalog(lane_store_root(self.project_root, 'actors'))
        return [record['id'] for record in catalog['models']]

    def test_a_converted_unit_archive_is_a_second_name_of_its_converter_file_and_its_receipt_holds_its_sha256_and_size(self):
        run = SyntheticItemRun(self.project_root, self.client_root)
        outcome = run.convert(run.units[0])
        archive_copy = run.ledger.unit_step_directory(run.units[0]['unitKey']) / 'asset.l2asset'
        converted_bytes = run.converted_archive.read_bytes()
        self.assertEqual((os.stat(archive_copy).st_ino, os.stat(archive_copy).st_nlink), (os.stat(run.converted_archive).st_ino, 2))
        archive_record = {'path': archive_copy.relative_to(run.ledger.lane_folder).as_posix(),
                          'sha256': hashlib.sha256(converted_bytes).hexdigest(), 'bytes': len(converted_bytes)}
        self.assertEqual((outcome['outputs'], run.ledger.sealed_receipt(run.units[0]['unitKey'])['outputs']), ([archive_record], [archive_record]))

    def test_a_weapon_or_arrow_unit_conversion_supplies_the_item_tables_the_run_decoded(self):
        write_actor_unit_census(self.project_root, WEAPON_ROWS, arrow_selections=arrow_census_selections())
        run = SyntheticItemRun(self.project_root, self.client_root)
        converter = mock.Mock(output=run.converter.output)
        converter.package.return_value = (None, SimpleNamespace(package_name='LineageWeapons'))
        converter.convert.return_value = {'file': run.converted_archive}
        run.converter = converter
        arrow_unit, = item_units(run, 17)
        for unit in (run.units[0], arrow_unit):
            with self.subTest(unit_kind=unit['unitKind']):
                self.assertEqual(ItemConversionRun.converted_model_reason(run, unit), (None, {'file': run.converted_archive}))
                self.assertEqual(converter.convert.call_args.args[0], unit['request'])
                self.assertEqual(converter.convert.call_args.kwargs['bound_tables_by_name'],
                                 {'weapongrp': run.sources.weapongrp, 'armorgrp': run.sources.armorgrp, 'etcitemgrp': run.sources.etcitemgrp})
        self.assertEqual(arrow_unit['request']['sourceBinding']['table'], 'etcitemgrp')
        self.assertIn('system/etcitemgrp.dat', run.input_paths_by_unit_key[arrow_unit['unitKey']])

    def test_a_run_asks_for_the_converter_version_and_reads_the_client_lock_once_for_all_of_its_units(self):
        run = SyntheticItemRun(self.project_root, self.client_root)
        outcomes = [run.convert(unit) for unit in run.units]
        run.sealed_outcomes_by_unit_key()
        self.assertEqual([outcome['cacheHit'] for outcome in outcomes], [False] * 4)
        self.assertEqual((self.implementation_hash.call_count, self.locked_input_records.call_count), (1, 1))

    def test_the_batch_preflights_only_units_it_converts_and_writes_the_store_catalog_once(self):
        write_store_catalog(lane_store_root(self.project_root, 'actors'), {'schemaVersion': 1, 'models': []})
        first_run = SyntheticItemRun(self.project_root, self.client_root)
        for unit in first_run.units[:2]:
            first_run.convert(unit)
        self.write_store.reset_mock()
        run, preflights = SyntheticItemRun(self.project_root, self.client_root), []
        outcomes = run_item_batch(run, 1, lambda: preflights.append(True))
        self.assertEqual([outcome['cacheHit'] for outcome in outcomes], [True, True, False])
        catalog_replacing_calls = [call for call in self.write_store.call_args_list if call.args[3] != call.args[2]]
        self.assertEqual((len(preflights), run.converted_unit_keys, len(catalog_replacing_calls)), (1, [run.units[2]['unitKey']], 1))
        self.assertEqual(self.catalog_model_ids(), [f'interlude:item:{item_id}:body-part:7:weapon' for item_id in (1, 2, 3)])

    def test_a_batch_of_units_whose_records_are_all_in_the_catalog_writes_nothing(self):
        run_item_batch(SyntheticItemRun(self.project_root, self.client_root), 4, lambda: None)
        self.write_store.reset_mock()
        outcomes = run_item_batch(SyntheticItemRun(self.project_root, self.client_root), 4, lambda: None)
        self.assertEqual(([outcome['cacheHit'] for outcome in outcomes], self.write_store.call_count), ([True] * 4, 0))

    def test_the_census_reports_units_sealed_under_an_older_converter_as_pending(self):
        run_item_batch(SyntheticItemRun(self.project_root, self.client_root), 4, lambda: None)
        self.implementation_hash.return_value = CHANGED_CONVERTER_SHA256
        run = SyntheticItemRun(self.project_root, self.client_root)
        run_item_batch(run, 1, lambda: None)
        census = item_census(run, 1)
        self.assertEqual(census['units']['weapon'], {'convertible': 4, 'converted': 1, 'gap': 0, 'pending': 3})
        self.assertEqual([row['unitKey'] for row in census['sealedUnits']], [run.units[0]['unitKey']])
        self.assertEqual(census['items']['pending'], 3)

    def test_a_unit_that_reconverts_into_a_gap_removes_its_model_record(self):
        run_item_batch(SyntheticItemRun(self.project_root, self.client_root), 4, lambda: None)
        self.implementation_hash.return_value = CHANGED_CONVERTER_SHA256
        run = RefusingItemRun(self.project_root, self.client_root)
        outcomes = run_item_batch(run, 1, lambda: None)
        self.assertEqual([outcome['status'] for outcome in outcomes], ['gap'])
        self.assertEqual(self.catalog_model_ids(), [f'interlude:item:{item_id}:body-part:7:weapon' for item_id in (2, 3, 4)])

    def catalog_models_by_id(self):
        catalog, _ = read_store_catalog(lane_store_root(self.project_root, 'actors'))
        return {record['id']: record for record in catalog['models']}

    def replace_stored_model_records(self, replaced_record):
        store_root = lane_store_root(self.project_root, 'actors')
        catalog, _ = read_store_catalog(store_root)
        write_store_catalog(store_root, {**catalog, 'models': [replaced_record(record) for record in catalog['models']]})

    def assert_cached_units_rebuild_every_replaced_record_once(self, item_run, limit, replaced_record):
        run_item_batch(item_run(self.project_root, self.client_root), limit, lambda: None)
        current_records = self.catalog_models_by_id()
        self.replace_stored_model_records(replaced_record)
        self.converted_model_store_files_and_record.reset_mock()
        outcomes = run_item_batch(item_run(self.project_root, self.client_root), limit, lambda: None)
        self.assertEqual([outcome['cacheHit'] for outcome in outcomes], [True] * len(outcomes))
        self.assertEqual((self.converted_model_store_files_and_record.call_count, self.catalog_models_by_id()), (len(outcomes), current_records))
        self.write_store.reset_mock()
        run_item_batch(item_run(self.project_root, self.client_root), limit, lambda: None)
        self.assertEqual(self.write_store.call_count, 0)

    def test_a_cached_weapon_record_that_pins_an_older_archive_or_holds_inline_limitations_is_rebuilt_once(self):
        for replaced_record in (record_pinning_an_older_archive, record_with_inline_limitations):
            with self.subTest(replaced_record.__name__):
                self.assert_cached_units_rebuild_every_replaced_record_once(SyntheticItemRun, 4, replaced_record)

    def test_a_cached_armor_record_that_pins_an_older_archive_or_holds_inline_limitations_is_rebuilt_once(self):
        write_actor_unit_census(self.project_root, (), (LEATHER_SHIRT_ROW,))
        for replaced_record in (record_pinning_an_older_archive, record_with_inline_limitations):
            with self.subTest(replaced_record.__name__):
                self.assert_cached_units_rebuild_every_replaced_record_once(SyntheticArmorItemRun, 31, replaced_record)

    def test_a_written_item_record_holds_the_builder_field_names_plus_its_served_fields_only(self):
        write_actor_unit_census(self.project_root, (), (LEATHER_SHIRT_ROW,))
        run_item_batch(SyntheticArmorItemRun(self.project_root, self.client_root), 31, lambda: None)
        self.assertEqual(self.catalog_models_by_id()[LEATHER_SHIRT_PRIMARY_RECORD_ID].keys(), MODEL_RECORD_FIELD_NAMES | {ARMOR_MESH_TYPE_FIELD})

    def test_one_arrow_item_converts_into_its_etcitem_record_with_the_builder_field_names_only(self):
        write_actor_unit_census(self.project_root, WEAPON_ROWS, arrow_selections=arrow_census_selections())
        run = SyntheticItemRun(self.project_root, self.client_root)
        run.write_item_records([run.convert(unit) for unit in item_units(run, 17)])
        self.assertEqual(self.catalog_model_ids(), [WOODEN_ARROW_RECORD_ID])
        self.assertEqual(self.catalog_models_by_id()[WOODEN_ARROW_RECORD_ID].keys(), MODEL_RECORD_FIELD_NAMES)

    def test_an_armor_record_serves_its_mesh_type_cells_and_a_cached_record_without_them_is_rewritten_once(self):
        write_actor_unit_census(self.project_root, (), (LEATHER_SHIRT_ROW,))
        run_item_batch(SyntheticArmorItemRun(self.project_root, self.client_root), 31, lambda: None)
        served = self.catalog_models_by_id()[LEATHER_SHIRT_PRIMARY_RECORD_ID][ARMOR_MESH_TYPE_FIELD]
        self.assertEqual((served['meshType'], served['matrix'], served['cells']),
                         (0, 'primary', [armor_cell(0, 'Fighter.MFighter_m001_u', 'MFighter.MFighter_m001_t04_u')]))
        store_root = lane_store_root(self.project_root, 'actors')
        catalog, _ = read_store_catalog(store_root)
        write_store_catalog(store_root, {**catalog, 'models': [{field: value for field, value in record.items() if field != ARMOR_MESH_TYPE_FIELD}
                                                               for record in catalog['models']]})
        outcomes = run_item_batch(SyntheticArmorItemRun(self.project_root, self.client_root), 31, lambda: None)
        self.assertEqual([outcome['cacheHit'] for outcome in outcomes], [True])
        self.assertEqual(self.catalog_models_by_id()[LEATHER_SHIRT_PRIMARY_RECORD_ID][ARMOR_MESH_TYPE_FIELD], served)
        self.write_store.reset_mock()
        run_item_batch(SyntheticArmorItemRun(self.project_root, self.client_root), 31, lambda: None)
        self.assertEqual(self.write_store.call_count, 0)


if __name__ == '__main__':
    unittest.main()
