from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from world.export_static_mesh_hardware_lighting_fixtures import capture_samples, dynamic_light_record, fill_fixtures

DYNAMIC_LIGHT_BYTES = 0x48
LIGHT_ACTOR_BYTES = 0x3c0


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


if __name__ == '__main__':
    unittest.main()
