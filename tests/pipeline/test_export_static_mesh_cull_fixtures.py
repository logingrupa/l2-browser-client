import hashlib
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from world.export_day_night_fixtures import DayNightFixtureError
from world.export_static_mesh_cull_fixtures import (DELIVERY_COMMIT, DISTANCE_THRESHOLD_ROLE, MANIFEST_SHA256, VERIFIER_SHA256, controlled_sequences,
                                                    distance_threshold, section_material)

FIXTURES_FILE = ROOT / 'tests' / 'fixtures' / 'environment' / 'static-mesh-cull-rm37-fixtures.json'
FIXTURES_FILE_SHA256 = '573696448920d06a22a7739dc2ced62604599726b7c765c3eb18df49954eb6f5'


def controlled_case(draw_count):
    draw = {'flags': {'u32': 1}, 'actorBaselineD3DCull': 2, 'setActorBaseline': True, 'atComDrawIndexedPrimitive': 1}
    return {'cases': [{'sequence': 'synthetic', 'draws': [draw] * draw_count}]}


class CommittedStaticMeshCullFixturesTests(unittest.TestCase):
    def test_the_committed_file_holds_the_rm37_cases_from_the_pinned_delivery(self):
        data = FIXTURES_FILE.read_bytes()
        self.assertEqual(hashlib.sha256(data).hexdigest(), FIXTURES_FILE_SHA256)
        document = json.loads(data)
        self.assertEqual((document['source']['commit'], document['source']['manifestSha256'], document['source']['verifierSha256']),
                         (DELIVERY_COMMIT, MANIFEST_SHA256, VERIFIER_SHA256))
        self.assertEqual([section['materialExport'] for section in document['actualMesh']['sections']], [161, 160, 159, 158, 157])
        self.assertEqual(sum(len(sequence['draws']) for sequence in document['controlledSequences']), 38)


class StaticMeshCullFixtureReaderTests(unittest.TestCase):
    def test_decodes_the_little_endian_float_threshold_of_its_engine_range(self):
        base_cull = {'nativeRanges': [{'role': DISTANCE_THRESHOLD_ROLE, 'va': '0x108de3ac', 'hex': '0000804c'}]}
        self.assertEqual(distance_threshold(base_cull), {'va': '0x108de3ac', 'bytesHex': '0000804c', 'value': 67108864.0})
        with self.assertRaises(DayNightFixtureError):
            distance_threshold({'nativeRanges': []})

    def test_refuses_a_controlled_replay_without_the_38_draws(self):
        self.assertEqual(len(controlled_sequences(controlled_case(38))[0]['draws']), 38)
        with self.assertRaises(DayNightFixtureError):
            controlled_sequences(controlled_case(37))

    def test_keeps_the_texture_sort_flag_and_the_shader_sort_inputs_apart(self):
        texture = {'index': 0, 'nativeRow': {'triangleCount': 4}, 'material': {'export': 1, 'name': 'T.Bark', 'class': 'Engine.Texture',
                   'effective': {'requiresSorting': False, 'bTwoSided': {'value': False}, 'bAlphaTexture': {'value': False}}}}
        self.assertEqual(section_material(texture), {'slot': 0, 'materialExport': 1, 'material': 'T.Bark', 'class': 'Engine.Texture', 'triangleCount': 4,
                                                     'requiresSorting': False, 'twoSided': False, 'alphaTexture': False})


if __name__ == '__main__':
    unittest.main()
