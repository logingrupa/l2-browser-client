import json
from pathlib import Path
import struct
import sys
from types import SimpleNamespace
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from support.level_model_fixture import build_synthetic_level_model, square_points, synthetic_polygon
from support.lighting_actor_fixture import (AUTHORED_WATER_FOG_START, LIGHTING_CLASS_DEFAULTS, read_synthetic_chain, synthetic_actor_rows,
                                            synthetic_lighting_package)
from support.water_volume_fixture import (PHYSICS_VOLUME_CLASS, SYNTHETIC_BRUSH_NODE_COUNT, WATER_VOLUME_CLASS, synthetic_volume_actor, synthetic_volume_context,
                                          synthetic_volume_map)
from native_catalog.ue2 import FormatError
from world.actor_field_values import ActorField
from world.collision_step import volume_records
from world.light_actors import (PHYSICS_VOLUME_ACTOR_FIELDS, PHYSICS_VOLUME_FOG_ROUTE_FIELDS, ClassChains, LightingActor, read_lighting_actors,
                                spawned_default_physics_volume_fields)
from world.lighting_step import (SPAWNED_DEFAULT_PHYSICS_VOLUME_PRIORITY_RULE, level_physics_volume_reasons, load_lighting_rules, octree_box_padding,
                                 padded_octree_box, physics_volume_records, spawned_default_physics_volume_record)

REFERENCE_CLIENT = Path('E:/Lineage2-client')
WATER_VOLUME_CLASS_DEFAULT_FOG = {'bDistanceFog': (True, 'class-default'), 'DistanceFogColor': ({'B': 128, 'G': 64, 'R': 32, 'A': 64}, 'class-default'),
                                  'DistanceFogStart': (8.0, 'class-default'), 'DistanceFogEnd': (2000.0, 'class-default'),
                                  'bUseDistanceFogColor': (None, 'ue-zero'), 'bL2WaterVolume': (True, 'class-default')}
LEVEL_PHYSICS_VOLUME_GAP = ['lighting-level-physics-volume-unresolved:00_00.LevelInfo0']
SPAWNED_DEFAULT_PHYSICS_VOLUME_PRIORITY = {'value': -1000000, 'rule': 'spawned-default-physics-volume-priority'}
BRUSH_VOLS_JOIN = {'decision': 'declared-none', 'nodeCount': SYNTHETIC_BRUSH_NODE_COUNT, 'octreeBox': None}
BRUSHLESS_VOLS_JOIN = {'decision': 'declared-none', 'nodeCount': 0, 'octreeBox': None}
RM52_FIXTURES = json.loads((ROOT / 'tests/fixtures/environment/volume-order-rm52-fixtures.json').read_text(encoding='utf-8'))
RM52_MANIFEST_SHA256 = 'ba4e7f2afa5f3ff47f30489a683ca0dfda4c6924250e517b9a8af9e78f1aa05f'
RM52_LOAD_SHA256 = '0a4825d7f89acb6221a5daac0fe7dc0a545fa6c9e67bdf00ac3245bc82d5dda2'
RM52_FRAME_5_SHA256 = '9b0858a84ee2e9bdb8781966dc8ac2cb1876a784e77a6f4bc2a0c1d03c5d6261'
RM52_VOLUMES = {volume['actor']: volume for volume in RM52_FIXTURES['volumes']}


def field_values(actor, names):
    fields = {field.field: (field.value, field.provenance) for field in actor.fields}
    return {name: fields[name] for name in names}


def float_of_word(word):
    return struct.unpack('<f', int(word, 16).to_bytes(4, 'little'))[0]


def word_of_float(value):
    return '0x' + struct.pack('<f', value)[::-1].hex()


def vector_of_words(words):
    return dict(zip('XYZ', (float_of_word(word) for word in words)))


def rm52_model_level(model_bounds_words):
    bounds = [float_of_word(word) for word in model_bounds_words]
    model = SimpleNamespace(bounds=(tuple(bounds[:3]), tuple(bounds[3:]), 1))
    return SimpleNamespace(adapter=SimpleNamespace(exports=[object()], licensee_version=28), reader=SimpleNamespace(_read_model=lambda adapter, export, layout: model))


def rm52_unrotated_unit_scale_volume(rm52_volume):
    transform = {'Location': vector_of_words(rm52_volume['locationF32']), 'PrePivot': vector_of_words(rm52_volume['prePivotF32']),
                 'Rotation': {'Pitch': 0, 'Yaw': 0, 'Roll': 0}, 'DrawScale': 1.0, 'DrawScale3D': {'X': 1.0, 'Y': 1.0, 'Z': 1.0}}
    return {'brush': {'object': rm52_volume['actor'], 'exportIndex': 1}, 'transform': {name: {'value': value} for name, value in transform.items()}}


def synthetic_octree_box(volume):
    _, level = synthetic_volume_map()
    return padded_octree_box(level, volume, octree_box_padding(load_lighting_rules()))


def physics_volume_actors(export_indices):
    return [LightingActor(index, f'00_00.WaterVolume{index}', 'GamePlay.WaterVolume', 'Engine.PhysicsVolume', 1, ()) for index in export_indices]


def collision_volumes_of(actors):
    package, level = synthetic_volume_map()
    _, records = volume_records(synthetic_volume_context(), package, level, actors)
    return {'volumes': records}


def level_info_naming(value, provenance):
    return LightingActor(3, '00_00.LevelInfo0', 'Engine.LevelInfo', 'Engine.LevelInfo', None,
                         (ActorField('Brightness', 1.0, 'class-default', 'Engine.LevelInfo'), ActorField('PhysicsVolume', value, provenance, 'Engine.LevelInfo')))


class PhysicsVolumeRecordTests(unittest.TestCase):
    def test_a_water_volume_keeps_every_fog_route_and_volume_query_field_with_its_provenance(self):
        model = build_synthetic_level_model([synthetic_polygon(square_points(-64, -64, 128))])
        lighting_actors = read_lighting_actors(synthetic_lighting_package(), model, synthetic_actor_rows(), ClassChains(LIGHTING_CLASS_DEFAULTS, read_synthetic_chain))
        volume = lighting_actors.physics_volumes[0]
        self.assertEqual(([actor.export_index for actor in lighting_actors.physics_volumes], volume.base_class), ([6], 'Engine.PhysicsVolume'))
        self.assertEqual([field.field for field in volume.fields], list(PHYSICS_VOLUME_ACTOR_FIELDS))
        self.assertEqual(field_values(volume, PHYSICS_VOLUME_FOG_ROUTE_FIELDS),
                         {**WATER_VOLUME_CLASS_DEFAULT_FOG, 'DistanceFogStart': (AUTHORED_WATER_FOG_START, 'authored')})
        self.assertEqual(field_values(volume, ('Priority', 'CollisionRadius')), {'Priority': (None, 'ue-zero'), 'CollisionRadius': (22.0, 'class-default')})

    def test_a_physics_volume_the_collision_step_admits_joins_its_vols_entry_by_export_index_and_carries_its_level_actor_slot_or_null(self):
        collision = collision_volumes_of([synthetic_volume_actor(WATER_VOLUME_CLASS, 7), synthetic_volume_actor(PHYSICS_VOLUME_CLASS, 9)])
        records, reasons = physics_volume_records(physics_volume_actors([7, 9]), {9: 40, 3: 41}, collision, synthetic_octree_box)
        self.assertEqual([(record['exportIndex'], record['zone'], record['levelActorSlot'], record['vols']) for record in records],
                         [(7, 1, None, BRUSH_VOLS_JOIN), (9, 1, 40, BRUSH_VOLS_JOIN)])
        self.assertEqual(reasons, [])

    def test_the_octree_box_is_the_model_box_through_local_to_world_expanded_by_the_recipe_padding_as_rm52_replays_both_20_20_waters(self):
        self.assertEqual((RM52_FIXTURES['source']['manifestSha256'], RM52_FIXTURES['source']['files']['load.json'],
                          RM52_FIXTURES['source']['files']['frame-5.json']), (RM52_MANIFEST_SHA256, RM52_LOAD_SHA256, RM52_FRAME_5_SHA256))
        self.assertEqual(word_of_float(octree_box_padding(load_lighting_rules())), '0x40866666')
        for actor, rm52_volume in RM52_VOLUMES.items():
            with self.subTest(actor):
                box = padded_octree_box(rm52_model_level(rm52_volume['modelBoundsF32']), rm52_unrotated_unit_scale_volume(rm52_volume),
                                        octree_box_padding(load_lighting_rules()))
                self.assertEqual([word_of_float(value) for value in box], rm52_volume['octreeBoundsF32'])

    def test_a_volume_without_a_brush_or_with_an_invalid_model_box_has_no_octree_box(self):
        self.assertIsNone(synthetic_octree_box({'brush': None, 'transform': None}))
        self.assertIsNone(synthetic_octree_box({'brush': {'object': 'Fixture.Model1', 'exportIndex': 1}, 'transform': None}))

    def test_a_physics_volume_missing_from_the_collision_volumes_is_a_named_gap(self):
        records, reasons = physics_volume_records(physics_volume_actors([7, 8]), {}, collision_volumes_of([synthetic_volume_actor(WATER_VOLUME_CLASS, 7)]),
                                                  synthetic_octree_box)
        self.assertEqual([(record['exportIndex'], record['vols']) for record in records],
                         [(7, BRUSH_VOLS_JOIN), (8, None)])
        self.assertEqual(reasons, ['lighting-physics-volume-unlinked:GamePlay.WaterVolume'])

    def test_a_brushless_physics_volume_joins_vols_with_no_brush_nodes_and_is_no_gap(self):
        brushless = {**synthetic_volume_actor(PHYSICS_VOLUME_CLASS, 9), 'properties': []}
        records, reasons = physics_volume_records(physics_volume_actors([9]), {9: 0}, collision_volumes_of([brushless]), synthetic_octree_box)
        self.assertEqual((records[0]['vols'], reasons), (BRUSHLESS_VOLS_JOIN, []))

    def test_the_spawned_default_physics_volume_takes_the_default_physics_volume_class_defaults_of_the_fog_route_fields(self):
        fields = spawned_default_physics_volume_fields(LIGHTING_CLASS_DEFAULTS)
        self.assertEqual([(field.field, field.value, field.provenance) for field in fields], [(name, None, 'ue-zero') for name in PHYSICS_VOLUME_FOG_ROUTE_FIELDS])

    def test_the_spawned_default_physics_volume_stages_the_recipe_priority_the_engine_stores_after_the_spawn(self):
        record = spawned_default_physics_volume_record(LIGHTING_CLASS_DEFAULTS, load_lighting_rules())
        self.assertEqual(record['priority'], SPAWNED_DEFAULT_PHYSICS_VOLUME_PRIORITY)
        self.assertEqual([field['field'] for field in record['fields']], list(PHYSICS_VOLUME_FOG_ROUTE_FIELDS))

    def test_a_spawned_default_priority_rule_that_is_not_an_integer_is_refused(self):
        rules = {'rows': [{'id': SPAWNED_DEFAULT_PHYSICS_VOLUME_PRIORITY_RULE, 'value': '-1000000'}]}
        with self.assertRaisesRegex(FormatError, 'spawned-default-physics-volume-priority value must be an int32'):
            spawned_default_physics_volume_record(LIGHTING_CLASS_DEFAULTS, rules)

    def test_a_level_info_physics_volume_that_is_unresolved_or_names_no_staged_volume_is_a_named_gap(self):
        volumes = physics_volume_actors([7])
        staged = level_info_naming({'class': 'Object', 'object': '00_00.WaterVolume7'}, 'authored')
        self.assertEqual(level_physics_volume_reasons([staged, level_info_naming(None, 'ue-zero')], volumes), [])
        unstaged = level_info_naming({'class': 'Object', 'object': '00_00.PhysicsVolume0'}, 'authored')
        self.assertEqual(level_physics_volume_reasons([unstaged], volumes), LEVEL_PHYSICS_VOLUME_GAP)
        self.assertEqual(level_physics_volume_reasons([level_info_naming(None, 'unresolved')], volumes), LEVEL_PHYSICS_VOLUME_GAP)


def real_tile_physics_volumes(tile_id, class_defaults, chains):
    import json
    from world.level_model import read_level_model
    from world.raw_map_extraction import build_map
    from world.raw_map_step import raw_map_recipe, read_tile_map_lock_record
    from world.lighting_step import level_actor_slots_by_export_index
    from world.collision_trace_sources import load_collision_trace_rules
    from world.static_collision_sources import load_collision_rules
    from world.tile_chunk_plan import read_locked_map_package
    lock_record = read_tile_map_lock_record(tile_id)
    products = {}
    manifest, _ = build_map(REFERENCE_CLIENT.resolve(), raw_map_recipe(tile_id, lock_record), products.__setitem__)
    actors = json.loads(products[manifest['files']['actors']])
    package = read_locked_map_package(REFERENCE_CLIENT, tile_id, lock_record)
    level = read_level_model(package)
    tile_volumes, volumes = volume_records({'rules': load_collision_rules(), 'traceRules': load_collision_trace_rules(), 'classChains': chains, 'classEvidence': class_defaults}, package, level, actors)
    volume_and_level_info_actors = [actor for actor in actors if actor['classObject'] == 'Engine.LevelInfo' or (
        chains.chain(actor['classObject']) is not None and chains.is_subclass(actor['classObject'], 'Engine.PhysicsVolume'))]
    lighting_actors = read_lighting_actors(package, level.model, volume_and_level_info_actors, chains)
    level_actor_slots = level_actor_slots_by_export_index(level)
    padding = octree_box_padding(load_lighting_rules())
    records, reasons = physics_volume_records(lighting_actors.physics_volumes, level_actor_slots, {'volumes': volumes},
                                              lambda volume: padded_octree_box(level, volume, padding))
    return lighting_actors, set(level_actor_slots), {record['object']: record for record in records}, reasons, tile_volumes


@unittest.skipUnless(REFERENCE_CLIENT.is_dir(), 'the conversion client E:/Lineage2-client is absent')
class RealTilePhysicsVolumeRecordTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from native_assets_lib.class_defaults import ReferenceClientClassScripts
        from native_store.unit_ledger import run_at_below_normal_priority
        from synthetic_class_scripts import scratch_folder, link_world_class_default_cache
        from world.light_actors import reference_client_class_chains
        from world.static_placement import ClassDefaults
        run_at_below_normal_priority()
        cls.class_defaults = ClassDefaults(link_world_class_default_cache(scratch_folder(cls.addClassCleanup, 'physics-volume-records-')),
                                           ReferenceClientClassScripts(REFERENCE_CLIENT))
        chains = reference_client_class_chains(cls.class_defaults)
        cls.lighting_actors, cls.level_actor_export_indices, cls.records, cls.reasons, cls.tile_volumes = real_tile_physics_volumes('20_20', cls.class_defaults, chains)
        cls.lighting_actors_20_21, _, cls.records_20_21, cls.reasons_20_21, _ = real_tile_physics_volumes('20_21', cls.class_defaults, chains)

    def volume(self, object_name):
        return next(volume for volume in self.lighting_actors.physics_volumes if volume.object == object_name)

    def test_the_db25_overlap_water_volumes_5_and_14_stage_the_water_volume_class_fog_tuple_and_priority_zero(self):
        for object_name, export_index in (('20_20.WaterVolume5', 0x187), ('20_20.WaterVolume14', 0x177)):
            with self.subTest(object_name):
                volume = self.volume(object_name)
                self.assertEqual((volume.export_index, volume.actor_class), (export_index, 'Gameplay.WaterVolume'))
                self.assertEqual(field_values(volume, PHYSICS_VOLUME_FOG_ROUTE_FIELDS), WATER_VOLUME_CLASS_DEFAULT_FOG)
                self.assertEqual(field_values(volume, ('Priority',)), {'Priority': (None, 'ue-zero')})
                self.assertIsNotNone(self.records[object_name]['levelActorSlot'])
                self.assertEqual(self.records[object_name]['vols']['decision'], 'declared-none')
                self.assertGreater(self.records[object_name]['vols']['nodeCount'], 0)

    def test_the_rm52_waters_stage_the_load_json_level_actor_slot_and_octree_box_so_water_volume_5_is_the_later_registration(self):
        for actor, rm52_volume in RM52_VOLUMES.items():
            with self.subTest(actor):
                record = self.records[actor]
                self.assertEqual((record['exportIndex'], record['levelActorSlot'], hex(record['levelActorSlot'])),
                                 (rm52_volume['exportIndex'], rm52_volume['slot'], rm52_volume['slotHex']))
                self.assertEqual([word_of_float(value) for value in record['vols']['octreeBox']], rm52_volume['octreeBoundsF32'])
        self.assertLess(self.records['20_20.WaterVolume14']['levelActorSlot'], self.records['20_20.WaterVolume5']['levelActorSlot'])

    def test_the_db25_pair_whose_brush_centres_sit_outside_every_chunk_rectangle_join_the_tile_vols_list_with_their_brush_nodes(self):
        tile_volumes_by_export = {volume['exportIndex']: volume for volume in self.tile_volumes}
        for object_name, export_index in (('20_20.WaterVolume5', 0x187), ('20_20.WaterVolume14', 0x177)):
            with self.subTest(object_name):
                self.assertEqual(len(tile_volumes_by_export[export_index]['nodes']), self.records[object_name]['vols']['nodeCount'])
        self.assertEqual([volume['exportIndex'] for volume in self.tile_volumes], sorted(volume['exportIndex'] for volume in self.tile_volumes))

    def test_on_20_20_no_physics_volume_is_a_gap_and_brushless_volumes_join_with_no_nodes_and_no_octree_box(self):
        self.assertEqual(self.reasons, [])
        self.assertEqual((self.records['20_20.PhysicsVolume0']['vols'], self.records['20_20.DefaultPhysicsVolume2']['vols']),
                         (BRUSHLESS_VOLS_JOIN, BRUSHLESS_VOLS_JOIN))

    def test_on_20_21_every_physics_volume_joins_vols_without_a_gap_and_the_level_info_names_the_brushless_physics_volume_4(self):
        self.assertEqual(self.reasons_20_21, [])
        self.assertEqual((len(self.records_20_21), self.records_20_21['20_21.PhysicsVolume4']['levelActorSlot'] is not None), (9, True))
        self.assertEqual(level_physics_volume_reasons(self.lighting_actors_20_21.level_infos, self.lighting_actors_20_21.physics_volumes), [])

    def test_the_level_info_names_the_deleted_brushless_physics_volume_0_outside_the_level_actors_as_db25_reads(self):
        level_info = self.lighting_actors.level_infos[0]
        reference = next(field for field in level_info.fields if field.field == 'PhysicsVolume')
        self.assertEqual((reference.value['object'], reference.provenance), ('20_20.PhysicsVolume0', 'authored'))
        volume = self.volume('20_20.PhysicsVolume0')
        self.assertEqual((volume.export_index, volume.export_index in self.level_actor_export_indices), (0x33bf, False))
        self.assertEqual(field_values(volume, ('Priority', 'bDeleteMe', 'Brush', 'bDistanceFog')),
                         {'Priority': (-1000000, 'authored'), 'bDeleteMe': (True, 'authored'), 'Brush': (None, 'ue-zero'), 'bDistanceFog': (None, 'ue-zero')})
        self.assertEqual(level_physics_volume_reasons(self.lighting_actors.level_infos, self.lighting_actors.physics_volumes), [])

    def test_the_spawned_default_physics_volume_has_no_distance_fog(self):
        fields = {field.field: (field.value, field.provenance) for field in spawned_default_physics_volume_fields(self.class_defaults)}
        self.assertEqual(fields['bDistanceFog'], (None, 'ue-zero'))


if __name__ == '__main__':
    unittest.main()
