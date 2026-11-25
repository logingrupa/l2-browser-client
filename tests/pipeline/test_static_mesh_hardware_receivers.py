import json
from pathlib import Path
import struct
import sys
from types import SimpleNamespace
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_catalog.ue2 import FormatError
from support.bsp_room_fixture import room_model
from world.actor_field_values import ActorField
from world.level_model import LevelModelRangeError, require_leaf_light_segments
from world.level_zones import zone_tags
from world.lighting_payload import static_mesh_hardware_receiver_arrays
from world.raw_map_step import read_tile_map_lock_record
from world.static_mesh_ambient_zones import StaticMeshAmbientZones, visibility_zone_leaves
from world.static_mesh_hardware_receivers import (HardwareReceiverFlags, StaticMeshHardwareReceiver, leaf_light_class_reasons, static_leaf_light_lists,
                                                  transformed_sphere)

REFERENCE_CLIENT = Path('E:/Lineage2-client')
FIXTURES = json.loads((ROOT / 'tests/fixtures/environment/static-mesh-hardware-lighting-rm28-fixtures.json').read_text(encoding='utf-8'))
ROOM_BOX_ACROSS_THE_WALL = (45.0, 5.0, 20.0, 55.0, 15.0, 30.0)
PLAIN_FLAGS = HardwareReceiverFlags(4, False, False, False, True, False, True, False)


def float32_bytes_hex(values):
    return struct.pack(f'<{len(values)}f', *values).hex()


def arrays_by_name(arrays):
    return {typed_array.name: typed_array.values for typed_array in arrays}


def leaf_model(leaves, lights):
    return SimpleNamespace(leaves=[(0, permeating, 0, 0) for permeating in leaves], lights=lights)


class TransformedSphereTests(unittest.TestCase):
    def test_the_radius_scales_by_the_square_root_of_the_largest_squared_row_and_the_centre_by_the_affine_rows(self):
        local_to_world = (2.0, 0.0, 0.0, 0.0, 0.0, 3.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 10.0, 20.0, 30.0, 1.0)
        self.assertEqual(transformed_sphere((1.0, 1.0, 1.0, 2.0), local_to_world), (12.0, 23.0, 31.0, 6.0))

    def test_the_centre_and_radius_are_float32_stores(self):
        local_to_world = (1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.1, 0.0, 0.0, 1.0)
        center_x, _, _, radius = transformed_sphere((0.0, 0.0, 0.0, 0.1), local_to_world)
        self.assertEqual(struct.unpack('<2f', struct.pack('<2f', center_x, radius)), (center_x, radius))
        self.assertNotEqual(center_x, 0.1)

    def test_the_rm38_sort_center_of_20_21_static_mesh_actor_2583_is_its_primary_mesh_sphere_through_the_saved_cache_matrix(self):
        saved_cache_matrix = ('213980bf701c54bf0000000000000000701c543f213980bf00000080000000000000000000000000'
                              '6666a63f00000000ba2173461cacc74700fa6ac50000803f')
        local_to_world = struct.unpack('<16f', bytes.fromhex(saved_cache_matrix))
        dion_swamp_tree01_sphere = struct.unpack('<4f', bytes.fromhex('50f88541500b40c1f216be432b912644'))
        world_sphere_bits = struct.unpack('<4I', struct.pack('<4f', *transformed_sphere(dion_swamp_tree01_sphere, local_to_world)))
        self.assertEqual(world_sphere_bits, (0x4672b6d8, 0x47c7ab2f, 0xc54c1646, 0x44588984))


class StaticLeafLightListTests(unittest.TestCase):
    def test_each_leaf_reads_its_null_terminated_lights_segment_and_an_empty_leaf_reads_none(self):
        model = leaf_model([0, -1, 3, 0], [7, 9, 0, 9, 0])
        self.assertEqual(static_leaf_light_lists(model), ((7, 9), (), (9,), (7, 9)))

    def test_a_listed_export_that_is_not_a_light_names_its_class(self):
        package = SimpleNamespace(exports=[{'classObject': 'Engine.Light'}, {'classObject': 'Engine.EmitterLight'}])
        self.assertEqual(leaf_light_class_reasons(package, ((1, 2), (1,)), {1}), ['static-mesh-hardware-leaf-light-not-light:Engine.EmitterLight'])

    def test_an_out_of_range_start_an_unterminated_segment_and_an_import_reference_are_range_errors(self):
        for model, field in ((leaf_model([4], [7, 0]), 'iPermeating'), (leaf_model([0], [7, 9]), 'Lights'), (leaf_model([0], [-3, 0]), 'Lights')):
            with self.subTest(field=field), self.assertRaises(LevelModelRangeError) as raised:
                require_leaf_light_segments(model)
            self.assertEqual(raised.exception.field, field)


class ForcedVisibilityZoneTagTests(unittest.TestCase):
    def test_an_unnamed_tag_keeps_every_box_leaf_and_a_named_tag_keeps_the_leaves_whose_zone_tag_matches(self):
        model = room_model()
        self.assertEqual(visibility_zone_leaves(model, ROOM_BOX_ACROSS_THE_WALL, 'None', {}), (0, 1))
        self.assertEqual(visibility_zone_leaves(model, ROOM_BOX_ACROSS_THE_WALL, 'hall', {1: 'Hall', 2: 'yard'}), (0,))

    def test_a_named_tag_over_a_zone_whose_tag_is_unresolved_is_a_format_error(self):
        with self.assertRaises(FormatError):
            visibility_zone_leaves(room_model(), ROOM_BOX_ACROSS_THE_WALL, 'hall', {1: 'Hall'})

    def test_zone_tags_list_only_the_resolved_name_tags(self):
        zones = [SimpleNamespace(zone_index=0, tag=ActorField('Tag', None, 'unresolved', None)),
                 SimpleNamespace(zone_index=1, tag=ActorField('Tag', 'Hall', 'authored', 'Engine.ZoneInfo'))]
        self.assertEqual(zone_tags(zones), {1: 'Hall'})


class HardwareReceiverArrayTests(unittest.TestCase):
    def test_each_actor_stages_its_flags_sphere_and_leaves_and_an_unresolved_actor_stages_zeros(self):
        receiver = StaticMeshHardwareReceiver(8, PLAIN_FLAGS, tuple(float(value) for value in range(16)), (1.0, 2.0, 3.0, 4.0), (26, 1))
        culled = receiver._replace(flags=PLAIN_FLAGS._replace(unlit_check=True, culled_sunlight=True))
        rows = (StaticMeshAmbientZones(5383, (2,), 0, False, None, receiver), StaticMeshAmbientZones(5384, (), 0, False, 'AmbientGlow unresolved'),
                StaticMeshAmbientZones(5385, (2,), 0, False, None, culled))
        named = arrays_by_name(static_mesh_hardware_receiver_arrays(rows, ((1,), (), (55, 84))))
        self.assertEqual(named['SMHR.leafLightStart'], (0, 1, 1, 3))
        self.assertEqual(named['SMHR.leafLight'], (1, 55, 84))
        self.assertEqual((named['SMHR.actorExportIndex'], named['SMHR.resolved'], named['SMHR.drawType'], named['SMHR.maxLights']),
                         ((5383, 5384, 5385), (1, 0, 1), (8, 0, 8), (4, 0, 4)))
        self.assertEqual(named['SMHR.flags'], (8 | 32, 0, 8 | 16 | 32 | 64))
        self.assertEqual(named['SMHR.sphere'], (1.0, 2.0, 3.0, 4.0, 0.0, 0.0, 0.0, 0.0, 1.0, 2.0, 3.0, 4.0))
        self.assertEqual(len(named['SMHR.localToWorld']), 48)
        self.assertEqual((named['SMHR.leafStart'], named['SMHR.leaf']), ((0, 2, 2, 4), (26, 1, 26, 1)))


@unittest.skipUnless(REFERENCE_CLIENT.is_dir(), 'the conversion client E:/Lineage2-client is absent')
class RealClientHardwareReceiverTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from world.level_model import read_level_model
        from world.tile_chunk_plan import read_locked_map_package
        cls.package = read_locked_map_package(REFERENCE_CLIENT, '20_20', read_tile_map_lock_record('20_20'))
        cls.model = read_level_model(cls.package).model

    def class_defaults(self, prefix):
        from native_assets_lib.class_defaults import ReferenceClientClassScripts
        from synthetic_class_scripts import scratch_work_root_with_world_class_default_cache
        from world.static_placement import ClassDefaults
        return ClassDefaults(scratch_work_root_with_world_class_default_cache(self.addCleanup, prefix), ReferenceClientClassScripts(REFERENCE_CLIENT))

    def receiver_row(self, fixture, class_defaults):
        from reference_client_guard import require_reference_client
        from world.map_actor_properties import TRANSFORMS, actor_properties, decode_property, explicit_properties
        from world.static_mesh_ambient_zones import actor_ambient_zones
        from world.static_mesh_step import StaticMeshPackages
        export = self.package.exports[fixture['actorExportIndex'] - 1]
        properties = [decode_property(self.package, tag, 'raw/map.unwrapped.bin') for tag in actor_properties(self.package, export)[0]]
        actor = {'exportIndex': export['exportIndex'], 'classObject': export['classObject'], 'staticMesh': {'object': fixture['mesh']},
                 'sourceTransform': explicit_properties(properties, TRANSFORMS)}
        requests = {fixture['mesh']: {'package': f'staticmeshes/{fixture["mesh"].split(".")[0].lower()}.usx', 'object': fixture['mesh']}}
        return actor_ambient_zones(self.package, self.model, {}, actor, class_defaults, requests, StaticMeshPackages(require_reference_client(REFERENCE_CLIENT)))

    def test_the_rm30_receivers_stage_the_native_sphere_bits_box_leaves_order_and_the_live_receiver_flags(self):
        class_defaults = self.class_defaults('hardware-receivers-')
        for fixture in FIXTURES['receivers']:
            with self.subTest(actor=fixture['actorExportIndex']):
                receiver = self.receiver_row(fixture, class_defaults).receiver
                self.assertEqual(float32_bytes_hex(receiver.sphere), fixture['receiverSphereBytesHex'])
                self.assertEqual(list(receiver.leaves), fixture['actorLeaves'])
                self.assertEqual(receiver.draw_type, 8)
                self.assertEqual(receiver.flags, HardwareReceiverFlags(**fixture['liveReceiverFlags']))
                self.assertEqual(receiver.flags.flag_bits(), fixture['stagedFlagBits'])

    def test_the_hed_arch14_local_sphere_is_the_sixteen_bytes_after_the_bounding_box(self):
        from reference_client_guard import require_reference_client
        from world.static_mesh_ambient_zones import static_mesh_local_bounds
        from world.static_mesh_step import StaticMeshPackages
        fixture = FIXTURES['receivers'][0]
        request = {'package': 'staticmeshes/oren_hed_s.usx', 'object': fixture['mesh']}
        _, sphere = static_mesh_local_bounds(StaticMeshPackages(require_reference_client(REFERENCE_CLIENT)), request)
        self.assertEqual(float32_bytes_hex(sphere), fixture['localSphereBytesHex'])

    def test_every_leaf_light_segment_equals_the_rm30_static_membership(self):
        segments = static_leaf_light_lists(self.model)
        self.assertEqual([list(segment) for segment in segments], [leaf['lights'] for leaf in FIXTURES['staticLeaves']])
        self.assertEqual([leaf[0] for leaf in self.model.leaves], [leaf['zone'] for leaf in FIXTURES['staticLeaves']])
        self.assertEqual((sum(1 for segment in segments if segment), len(segments)), (1212, 1235))
        sun_leaves = [leaf for leaf, segment in enumerate(segments) if 1 in segment]
        self.assertEqual((len(sun_leaves), {self.model.leaves[leaf][0] for leaf in sun_leaves}), (639, {1}))

    def test_every_20_20_light_is_staged_with_bLightChanged_bSpecialLit_and_bSunlightColor(self):
        from world.light_actors import read_lighting_actors, reference_client_class_chains
        actors = [{key: export[key] for key in ('exportIndex', 'object', 'classObject')} for export in self.package.exports if 'light' in export['classObject'].casefold()]
        lights = read_lighting_actors(self.package, self.model, actors, reference_client_class_chains(self.class_defaults('hardware-light-flags-'))).lights
        fields = [{field.field: field.value for field in light.fields} for light in lights]
        self.assertEqual((sum(1 for light in fields if light['bLightChanged'] is True), len(fields)), (339, 339))
        self.assertTrue(all('bSpecialLit' in light and 'bSunlightColor' in light for light in fields))
        sun = next(light for light in lights if light.export_index == 1)
        self.assertEqual((sun.actor_class, {field.field: field.value for field in sun.fields}['bSunlightColor']), ('Engine.NMovableSunLight', True))


if __name__ == '__main__':
    unittest.main()
