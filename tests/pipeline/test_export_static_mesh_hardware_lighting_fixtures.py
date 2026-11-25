from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from types import SimpleNamespace

from world.actor_field_values import ActorField
from world.export_static_mesh_hardware_lighting_fixtures import (actor_export_index, capture_samples, dynamic_light_record, fill_fixtures, light_record,
                                                                live_receiver_flags, static_leaf_lists)
from world.static_mesh_hardware_receivers import HardwareReceiverFlags

DYNAMIC_LIGHT_BYTES = 0x48
LIGHT_ACTOR_BYTES = 0x3c0
RECEIVER_ACTOR_BYTES = 0x3c0
PROPERTY_LAYOUT = [{'name': 'bStatic', 'offset': '0x64', 'size': 4, 'boolMask': '0x10'}, {'name': 'bSpecialLit', 'offset': '0x5c', 'size': 4, 'boolMask': '0x1'},
                   {'name': 'bUseDynamicLights', 'offset': '0x5c', 'size': 4, 'boolMask': '0x10'}, {'name': 'bLightChanged', 'offset': '0x5c', 'size': 4, 'boolMask': '0x20'},
                   {'name': 'bStaticLighting', 'offset': '0x2e4', 'size': 4, 'boolMask': '0x4'}, {'name': 'bUnlitCheck', 'offset': '0x2e4', 'size': 4, 'boolMask': '0x20'},
                   {'name': 'bCulledSunlight', 'offset': '0x2e4', 'size': 4, 'boolMask': '0x40'}, {'name': 'MaxLights', 'offset': '0x2b5', 'size': 1, 'boolMask': None}]


def dynamic_light_bytes(position, direction, radius, dynamic_flag, changed_flag, score, colour):
    raw = bytearray(DYNAMIC_LIGHT_BYTES)
    struct.pack_into('<3f', raw, 0x08, *position)
    struct.pack_into('<3f', raw, 0x14, *direction)
    struct.pack_into('<f', raw, 0x20, radius)
    struct.pack_into('<3i', raw, 0x24, dynamic_flag, changed_flag, score)
    struct.pack_into('<4f', raw, 0x38, *colour)
    return raw.hex()


def light_source(effect, **fields):
    actor = bytearray(LIGHT_ACTOR_BYTES)
    actor[0x3bd] = effect
    return {'actor': {'name': '20_20.Light182'}, 'bytesHex': dynamic_light_bytes(**fields), 'actorBytesHex': actor.hex()}


class DynamicLightRecordTests(unittest.TestCase):
    def test_the_captured_dyn_bytes_decode_to_position_direction_radius_flags_score_colour_and_the_actor_effect(self):
        source = light_source(19, position=(1.0, 2.0, 3.0), direction=(0.0, 0.0, -1.0), radius=650.0, dynamic_flag=0, changed_flag=1, score=155430,
                              colour=(0.5, 0.25, 0.125, 1.0))
        self.assertEqual(dynamic_light_record(source), {'object': '20_20.Light182', 'effect': 19, 'position': [1.0, 2.0, 3.0], 'direction': [0.0, 0.0, -1.0],
                                                        'radius': 650.0, 'dynamicFlag': 0, 'changedFlag': 1, 'score': 155430, 'colour': [0.5, 0.25, 0.125, 1.0]})

    def test_only_sample_rows_of_the_capture_are_kept(self):
        capture = b'{"kind": "ready"}\n{"kind": "sample", "token": "t"}\n\n{"kind": "frame-end"}\n'
        self.assertEqual(capture_samples(capture), [{'kind': 'sample', 'token': 't'}])

    def test_a_fill_fixture_that_names_another_light_call_than_the_capture_is_refused(self):
        source = light_source(0, position=(0.0, 0.0, 0.0), direction=(0.0, 0.0, 0.0), radius=1.0, dynamic_flag=0, changed_flag=1, score=1,
                              colour=(0.0, 0.0, 0.0, 0.0))
        call = {'slot': 0, 'colorType': 1, 'stateLightingBytesHex': '00' * 12, 'receiverSphereBytesHex': '00' * 16, 'source': source}
        samples = [{'token': 'wall', 'actor': {'name': '20_20.StaticMeshActor1096'}, 'lightCalls': [call] * 28}]
        fixture = {'token': 'wall', 'actor': '20_20.StaticMeshActor1096', 'slot': 0, 'source': '20_20.Light184', 'nativeFreshBytesHex': '', 'boundD3DBytesHex': '',
                   'differingOffsets': []}
        with self.assertRaisesRegex(ValueError, 'names another light call'):
            fill_fixtures({'d3dFill': {'nativeFixtures': [fixture] * 28}}, samples)


class LightRecordTests(unittest.TestCase):
    def test_a_light_record_keeps_the_class_default_bstatic_the_render_level_seed_walk_reads_and_drops_unlisted_fields(self):
        fields = (ActorField('bStatic', False, 'class-default', 'Engine.NMovableSunLight'), ActorField('bDirectional', True, 'class-default', 'Engine.Light'))
        light = SimpleNamespace(export_index=1, object='20_20.NMovableSunLight0', actor_class='Engine.NMovableSunLight', fields=fields)
        self.assertEqual(light_record(light), {'exportIndex': 1, 'object': '20_20.NMovableSunLight0', 'actorClass': 'Engine.NMovableSunLight',
                                               'fields': [['bStatic', False, 'class-default']]})


class MapPackageRefusalTests(unittest.TestCase):
    def test_a_static_leaf_membership_of_another_map_file_is_refused_naming_the_read_package(self):
        package = SimpleNamespace(filename='21_22.unr', source_hash='a' * 64)
        membership = {'source': {'fileSha256': 'b' * 64}, 'leafCount': 0, 'leaves': []}
        with self.assertRaisesRegex(ValueError, 'decodes another 21_22.unr'):
            static_leaf_lists(membership, package)

    def test_an_actor_name_the_read_package_does_not_hold_once_is_refused_naming_the_package(self):
        package = SimpleNamespace(filename='21_22.unr', exports=[{'exportIndex': 1, 'object': 'Light1'}, {'exportIndex': 2, 'object': 'Light1'}])
        with self.assertRaisesRegex(ValueError, '21_22.unr holds 2 exports named Light1'):
            actor_export_index(package, 'Light1')
        with self.assertRaisesRegex(ValueError, '21_22.unr holds 0 exports named Light2'):
            actor_export_index(package, 'Light2')


def receiver_sample(actor, bits_at_0x5c, bits_at_0x64, bits_at_0x2e4, max_lights):
    raw = bytearray(RECEIVER_ACTOR_BYTES)
    struct.pack_into('<I', raw, 0x5c, bits_at_0x5c)
    struct.pack_into('<I', raw, 0x64, bits_at_0x64)
    struct.pack_into('<I', raw, 0x2e4, bits_at_0x2e4)
    raw[0x2b5] = max_lights
    return {'actor': {'name': actor}, 'actorBytesHex': raw.hex()}


class LiveReceiverFlagTests(unittest.TestCase):
    def test_the_receiver_flags_decode_from_the_live_actor_bytes_through_the_report_property_layout(self):
        report = {'selection': {'properties': {'fields': PROPERTY_LAYOUT}}}
        samples = [receiver_sample('wall', 0x10 | 0x20, 0x10, 0x4 | 0x20 | 0x40, 4), receiver_sample('other', 0, 0, 0, 1)]
        self.assertEqual(live_receiver_flags(report, samples, 'wall'), HardwareReceiverFlags(4, True, False, True, True, True, True, True))

    def test_samples_of_one_actor_with_different_flags_are_refused(self):
        report = {'selection': {'properties': {'fields': PROPERTY_LAYOUT}}}
        samples = [receiver_sample('wall', 0x10, 0, 0, 4), receiver_sample('wall', 0x30, 0, 0, 4)]
        with self.assertRaisesRegex(ValueError, 'wall'):
            live_receiver_flags(report, samples, 'wall')

    def test_an_actor_without_samples_is_refused(self):
        with self.assertRaisesRegex(ValueError, 'wall'):
            live_receiver_flags({'selection': {'properties': {'fields': PROPERTY_LAYOUT}}}, [], 'wall')


if __name__ == '__main__':
    unittest.main()
