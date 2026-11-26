import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_catalog.ue2 import FormatError
from world.light_actors import FOG_INFO_ACTOR_FIELDS, FOG_INFO_BASE_CLASS, FOG_INFO_TICK_FLAG_FIELDS, LightingActor
from world.lighting_step import (APPLIED_LIGHTING_RULES, LIGHTING_RECORDS_SCHEMA_VERSION, fog_info_records, level_actor_slots_by_export_index,
                                 load_lighting_rules)

REFERENCE_CLIENT = Path('E:/Lineage2-client')
DB25_FIXTURES_PATH = ROOT / 'tests/fixtures/environment/main-view-fog-db25-fixtures.json'
DB25_MANIFEST_SHA256 = '173203f1b0a34bfebda3ea1fa98cc2d5e19674400944492260575e5d0b042216'
DB25_FOG_MANAGER_SHA256 = 'a8268b096a6d000767b66f2f7eb860f015128f9f26c8c047896a11406c0d17c0'
DB25_FOG_INFO_COUNT_20_21 = 0x58
SLOT_RULE = 'fog-info-level-actor-slot'
DB25_FIXTURES = json.loads(DB25_FIXTURES_PATH.read_text(encoding='utf-8'))


def synthetic_level(actor_arrays):
    return SimpleNamespace(binding={'actorArrays': [{'nativeField': field, 'references': references} for field, references in actor_arrays]})


def fog_info_actor(export_index):
    return LightingActor(export_index, f'00_00.L2FogInfo{export_index}', FOG_INFO_BASE_CLASS, FOG_INFO_BASE_CLASS, None, ())


class FogInfoLevelActorSlotTests(unittest.TestCase):
    def test_the_slot_is_the_first_index_of_the_export_in_the_level_actors_array_and_skips_empty_slots(self):
        level = synthetic_level([('0x48', [9, 8]), ('0x38', [3, 0, 9, 7, 9, -2])])
        self.assertEqual(level_actor_slots_by_export_index(level), {3: 0, 9: 2, 7: 3})

    def test_a_level_without_exactly_one_actors_array_is_refused(self):
        with self.assertRaisesRegex(FormatError, 'Level names 0 Actors arrays at 0x38'):
            level_actor_slots_by_export_index(synthetic_level([('0x48', [1])]))

    def test_fog_info_actors_read_the_three_tick_flags_db25_q6_gates_on(self):
        self.assertEqual(FOG_INFO_TICK_FLAG_FIELDS, ('bStatic', 'bDeleteMe', 'L2NeedTick'))
        self.assertTrue(set(FOG_INFO_TICK_FLAG_FIELDS) <= set(FOG_INFO_ACTOR_FIELDS))

    def test_fog_info_records_keep_export_order_and_carry_the_slot_or_null_when_the_array_does_not_list_the_actor(self):
        records = fog_info_records([fog_info_actor(5), fog_info_actor(6), fog_info_actor(8)], {6: 40, 5: 41})
        self.assertEqual([(record['exportIndex'], record['levelActorSlot']) for record in records], [(5, 41), (6, 40), (8, None)])

    def test_the_db25_fixture_pins_the_delivery_manifest_and_fog_manager(self):
        self.assertEqual((DB25_FIXTURES['source']['manifestSha256'], DB25_FIXTURES['source']['files']['fog-manager.json']),
                         (DB25_MANIFEST_SHA256, DB25_FOG_MANAGER_SHA256))
        self.assertEqual(len(DB25_FIXTURES['levelActorSlots']['20_21']), DB25_FOG_INFO_COUNT_20_21)

    def test_the_records_schema_is_3_and_the_slot_rule_is_applied_from_the_recipe(self):
        self.assertEqual(LIGHTING_RECORDS_SCHEMA_VERSION, 3)
        self.assertIn(SLOT_RULE, APPLIED_LIGHTING_RULES)
        rule = next(row for row in load_lighting_rules()['rows'] if row['id'] == SLOT_RULE)
        self.assertEqual(rule['status'], 'confirmed-interlude')
        self.assertIn('fog-manager.json a8268b09 Q6', rule['provenance'])


@unittest.skipUnless(REFERENCE_CLIENT.is_dir(), 'the conversion client E:/Lineage2-client is absent')
class RealTileFogInfoLevelActorSlotTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from native_assets_lib.class_defaults import ReferenceClientClassScripts
        from native_store.unit_ledger import run_at_below_normal_priority
        from synthetic_class_scripts import scratch_work_root_with_world_class_default_cache
        from world.light_actors import lighting_actor_with_fields, reference_client_class_chains
        from world.static_placement import ClassDefaults
        from world.level_model import read_level_model
        from world.raw_map_step import read_tile_map_lock_record
        from world.tile_chunk_plan import read_locked_map_package
        run_at_below_normal_priority()
        package = read_locked_map_package(REFERENCE_CLIENT, '20_21', read_tile_map_lock_record('20_21'))
        level = read_level_model(package)
        class_defaults = ClassDefaults(scratch_work_root_with_world_class_default_cache(cls.addClassCleanup, 'fog-info-tick-flags-'),
                                       ReferenceClientClassScripts(REFERENCE_CLIENT))
        class_chains = reference_client_class_chains(class_defaults)
        fog_infos = [lighting_actor_with_fields(package, level.model, {key: export[key] for key in ('exportIndex', 'object', 'classObject')}, class_chains,
                                                FOG_INFO_BASE_CLASS, FOG_INFO_TICK_FLAG_FIELDS)
                     for export in package.exports if export['classObject'] == FOG_INFO_BASE_CLASS]
        cls.records = fog_info_records(fog_infos, level_actor_slots_by_export_index(level))

    def test_every_20_21_fog_info_has_the_db25_q6_slot_and_slot_order_is_the_native_tick_order_at_all_88_positions(self):
        by_slot = sorted(self.records, key=lambda record: record['levelActorSlot'])
        self.assertEqual(len(self.records), DB25_FOG_INFO_COUNT_20_21)
        self.assertEqual([{'actor': record['object'], 'slot': record['levelActorSlot'], 'exportIndex': record['exportIndex']} for record in by_slot],
                         DB25_FIXTURES['levelActorSlots']['20_21'])
        tick_order = next(entry['order'] for entry in DB25_FIXTURES['fogInfoOrder'] if entry['viewLevel'] == '20_21' and entry['otherLevel'] == '20_20')
        self.assertEqual([record['object'] for record in by_slot], tick_order)

    def test_every_20_21_fog_info_passes_the_root_tick_flags_as_db25_q6_ticks_all_0x58(self):
        flag_rows = {(field['field'], field['value'], field['provenance']) for record in self.records for field in record['fields']}
        self.assertEqual(flag_rows, {('bStatic', None, 'ue-zero'), ('bDeleteMe', None, 'ue-zero'), ('L2NeedTick', True, 'class-default')})

    def test_export_order_differs_from_the_tick_order_at_every_20_21_position(self):
        export_order = [record['object'] for record in self.records]
        self.assertEqual(export_order, [record['object'] for record in sorted(self.records, key=lambda record: record['exportIndex'])])
        tick_order = [record['object'] for record in sorted(self.records, key=lambda record: record['levelActorSlot'])]
        self.assertEqual(sum(first == second for first, second in zip(export_order, tick_order)), 0)
        self.assertLess(tick_order.index('20_21.L2FogInfo84'), tick_order.index('20_21.L2FogInfo85'))
        self.assertGreater(export_order.index('20_21.L2FogInfo84'), export_order.index('20_21.L2FogInfo85'))


if __name__ == '__main__':
    unittest.main()
