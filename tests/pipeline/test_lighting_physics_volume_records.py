from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from support.level_model_fixture import build_synthetic_level_model, square_points, synthetic_polygon
from support.lighting_actor_fixture import (AUTHORED_WATER_FOG_START, LIGHTING_CLASS_DEFAULTS, read_synthetic_chain, synthetic_actor_rows,
                                            synthetic_lighting_package)
from support.water_volume_fixture import (PHYSICS_VOLUME_CLASS, SYNTHETIC_CHUNK_ID, WATER_VOLUME_CLASS, synthetic_volume_actor, synthetic_volume_context,
                                          synthetic_volume_map)
from native_catalog.ue2 import FormatError
from world.actor_field_values import ActorField
from world.collision_step import volume_records
from world.light_actors import (PHYSICS_VOLUME_ACTOR_FIELDS, PHYSICS_VOLUME_FOG_ROUTE_FIELDS, ClassChains, LightingActor, read_lighting_actors,
                                spawned_default_physics_volume_fields)
from world.lighting_step import (SPAWNED_DEFAULT_PHYSICS_VOLUME_PRIORITY_RULE, level_physics_volume_reasons, load_lighting_rules, physics_volume_records,
                                 spawned_default_physics_volume_record)

REFERENCE_CLIENT = Path('E:/Lineage2-client')
WATER_VOLUME_CLASS_DEFAULT_FOG = {'bDistanceFog': (True, 'class-default'), 'DistanceFogColor': ({'B': 128, 'G': 64, 'R': 32, 'A': 64}, 'class-default'),
                                  'DistanceFogStart': (8.0, 'class-default'), 'DistanceFogEnd': (2000.0, 'class-default'),
                                  'bUseDistanceFogColor': (None, 'ue-zero'), 'bL2WaterVolume': (True, 'class-default')}
LEVEL_PHYSICS_VOLUME_GAP = ['lighting-level-physics-volume-unresolved:00_00.LevelInfo0']
SPAWNED_DEFAULT_PHYSICS_VOLUME_PRIORITY = {'value': -1000000, 'rule': 'spawned-default-physics-volume-priority'}
DB25_OUTSIDE_CHUNK_GRID_REASONS = ['lighting-physics-volume-outside-chunk-grid:20_20.WaterVolume14', 'lighting-physics-volume-outside-chunk-grid:20_20.WaterVolume5']


def field_values(actor, names):
    fields = {field.field: (field.value, field.provenance) for field in actor.fields}
    return {name: fields[name] for name in names}


def physics_volume_actors(export_indices):
    return [LightingActor(index, f'00_00.WaterVolume{index}', 'GamePlay.WaterVolume', 'Engine.PhysicsVolume', 1, ()) for index in export_indices]


def collision_volumes_of(actors):
    package, level, rectangles = synthetic_volume_map()
    _, records = volume_records(synthetic_volume_context(), package, level, actors, rectangles)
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

    def test_a_physics_volume_the_collision_step_admits_joins_its_vols_entry_by_export_index_and_names_its_level_actor_membership(self):
        collision = collision_volumes_of([synthetic_volume_actor(WATER_VOLUME_CLASS, 7), synthetic_volume_actor(PHYSICS_VOLUME_CLASS, 9)])
        records, reasons = physics_volume_records(physics_volume_actors([7, 9]), {9}, collision)
        vols = {'chunkId': SYNTHETIC_CHUNK_ID, 'decision': 'declared-none'}
        self.assertEqual([(record['exportIndex'], record['zone'], record['levelActor'], record['vols']) for record in records],
                         [(7, 1, False, vols), (9, 1, True, vols)])
        self.assertEqual(reasons, [])

    def test_a_physics_volume_missing_from_the_collision_volumes_is_a_named_gap(self):
        records, reasons = physics_volume_records(physics_volume_actors([7, 8]), set(), collision_volumes_of([synthetic_volume_actor(WATER_VOLUME_CLASS, 7)]))
        self.assertEqual([(record['exportIndex'], record['vols']) for record in records],
                         [(7, {'chunkId': SYNTHETIC_CHUNK_ID, 'decision': 'declared-none'}), (8, None)])
        self.assertEqual(reasons, ['lighting-physics-volume-unlinked:GamePlay.WaterVolume'])

    def test_a_physics_volume_whose_vols_brush_sits_in_no_chunk_is_a_named_gap_with_its_object(self):
        package, level, _ = synthetic_volume_map()
        _, volumes = volume_records(synthetic_volume_context(), package, level, [synthetic_volume_actor(WATER_VOLUME_CLASS, 7)], [])
        records, reasons = physics_volume_records(physics_volume_actors([7]), set(), {'volumes': volumes})
        self.assertEqual((records[0]['vols'], reasons), ({'chunkId': None, 'decision': 'declared-none'},
                                                          ['lighting-physics-volume-outside-chunk-grid:00_00.WaterVolume7']))

    def test_a_brushless_physics_volume_has_no_vols_chunk_by_design_and_is_no_gap(self):
        brushless = {**synthetic_volume_actor(PHYSICS_VOLUME_CLASS, 9), 'properties': []}
        records, reasons = physics_volume_records(physics_volume_actors([9]), {9}, collision_volumes_of([brushless]))
        self.assertEqual((records[0]['vols'], reasons), ({'chunkId': None, 'decision': 'declared-none'}, []))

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
    from world.level_actors import level_actor_references
    from world.level_model import read_level_model
    from world.native_terrain_sectors import native_terrain
    from world.raw_map_extraction import build_map
    from world.raw_map_step import raw_map_recipe, read_tile_map_lock_record
    from world.static_collision_sources import load_collision_rules
    from world.static_placement_plan import chunk_rectangles
    from world.tile_chunk_plan import native_sector_axes, read_locked_map_package, tile_chunk_records
    lock_record = read_tile_map_lock_record(tile_id)
    products = {}
    manifest, _ = build_map(REFERENCE_CLIENT.resolve(), raw_map_recipe(tile_id, lock_record), products.__setitem__)
    actors = json.loads(products[manifest['files']['actors']])
    package = read_locked_map_package(REFERENCE_CLIENT, tile_id, lock_record)
    level = read_level_model(package)
    native = native_terrain(package)
    rectangles = chunk_rectangles({'chunks': tile_chunk_records(native, *native_sector_axes(native))}, native)
    _, volumes = volume_records({'rules': load_collision_rules(), 'classChains': chains, 'classEvidence': class_defaults}, package, level, actors, rectangles)
    volume_and_level_info_actors = [actor for actor in actors if actor['classObject'] == 'Engine.LevelInfo' or (
        chains.chain(actor['classObject']) is not None and chains.is_subclass(actor['classObject'], 'Engine.PhysicsVolume'))]
    lighting_actors = read_lighting_actors(package, level.model, volume_and_level_info_actors, chains)
    level_actor_export_indices = set(level_actor_references(level))
    records, reasons = physics_volume_records(lighting_actors.physics_volumes, level_actor_export_indices, {'volumes': volumes})
    return lighting_actors, level_actor_export_indices, {record['object']: record for record in records}, reasons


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
        cls.lighting_actors, cls.level_actor_export_indices, cls.records, cls.reasons = real_tile_physics_volumes('20_20', cls.class_defaults, chains)
        cls.lighting_actors_20_21, _, cls.records_20_21, cls.reasons_20_21 = real_tile_physics_volumes('20_21', cls.class_defaults, chains)

    def volume(self, object_name):
        return next(volume for volume in self.lighting_actors.physics_volumes if volume.object == object_name)

    def test_the_db25_overlap_water_volumes_5_and_14_stage_the_water_volume_class_fog_tuple_and_priority_zero(self):
        for object_name, export_index in (('20_20.WaterVolume5', 0x187), ('20_20.WaterVolume14', 0x177)):
            with self.subTest(object_name):
                volume = self.volume(object_name)
                self.assertEqual((volume.export_index, volume.actor_class), (export_index, 'Gameplay.WaterVolume'))
                self.assertEqual(field_values(volume, PHYSICS_VOLUME_FOG_ROUTE_FIELDS), WATER_VOLUME_CLASS_DEFAULT_FOG)
                self.assertEqual(field_values(volume, ('Priority',)), {'Priority': (None, 'ue-zero')})
                self.assertEqual((self.records[object_name]['levelActor'], self.records[object_name]['vols']), (True, {'chunkId': None, 'decision': 'declared-none'}))

    def test_on_20_20_only_the_db25_pair_whose_vols_brushes_sit_outside_the_chunk_grid_are_gaps_and_brushless_volumes_are_not(self):
        self.assertEqual(self.reasons, DB25_OUTSIDE_CHUNK_GRID_REASONS)
        self.assertEqual(self.records['20_20.WaterVolume2']['vols'], {'chunkId': 'chunk-0-2', 'decision': 'declared-none'})
        self.assertEqual((self.records['20_20.PhysicsVolume0']['vols'], self.records['20_20.DefaultPhysicsVolume2']['vols']),
                         ({'chunkId': None, 'decision': 'declared-none'}, {'chunkId': None, 'decision': 'declared-none'}))

    def test_on_20_21_every_physics_volume_joins_vols_without_a_gap_and_the_level_info_names_the_brushless_physics_volume_4(self):
        self.assertEqual(self.reasons_20_21, [])
        self.assertEqual((len(self.records_20_21), self.records_20_21['20_21.PhysicsVolume4']['levelActor']), (9, True))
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
