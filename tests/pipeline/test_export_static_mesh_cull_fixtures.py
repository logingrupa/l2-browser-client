import hashlib
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from world.export_day_night_fixtures import DayNightFixtureError
from world.export_static_mesh_cull_fixtures import (DELIVERY_COMMIT, DISTANCE_THRESHOLD_ROLE, LIVE_DELIVERY_COMMIT, LIVE_MANIFEST_SHA256, MANIFEST_SHA256,
                                                    VERIFIER_SHA256, controlled_sequences, distance_threshold, live_capture, section_material)

FIXTURES_FILE = ROOT / 'tests' / 'fixtures' / 'environment' / 'static-mesh-cull-rm37-fixtures.json'
FIXTURES_FILE_SHA256 = '9498a82dd92862bacdba4ef0e03687f195d6d592ca82ac87c68c38ccd9569944'
SHADER_NAME = 'Package.Group.Leaf'
MESH_NAME = 'Package.Group.Tree_B'


def controlled_case(draw_count):
    draw = {'flags': {'u32': 1}, 'actorBaselineD3DCull': 2, 'setActorBaseline': True, 'atComDrawIndexedPrimitive': 1}
    return {'cases': [{'sequence': 'synthetic', 'draws': [draw] * draw_count}]}


def captured_draw(draw_index, actor, target, shader_name=SHADER_NAME):
    shader = {'name': shader_name, 'class': 'Shader', 'twoSided': False, 'treatAsTwoSided': True, 'outputBlending': 0, 'opacity': shader_name}
    return {'drawIndex': draw_index, 'matchesTargetActor': target,
            'd3dGetRenderState22': {'stateId': 22, 'hresult': 0, 'value': 2},
            'material': {'name': shader_name, 'chain': [shader]},
            'actorContext': {'actorName': actor, 'localToWorldDet3x3': 1.0},
            'sectionContext': {'actorName': actor, 'renderedMeshName': MESH_NAME, 'sectionIndex': 0, 'submittedMaterialName': shader_name},
            'renderInterfaceState': {'numPasses': 1, 'savedCullModeAt194': 2, 'pass0TwoSidedAt18': 0}}


def captured_frame(draws):
    return {'status': 'captured', 'errors': [], 'targetDraws': draws,
            'attempts': [{'targetDrawsInFrame': len(draws), 'scene': {'level': 'Map.myLevel', 'determinantAt1b8': 1.0}}]}


def authored_material():
    return {'placement': {'name': 'Map.Target'}, 'lodMesh': {'name': MESH_NAME, 'sectionIndex': 0},
            'bareShader': {'name': SHADER_NAME, 'class': 'Engine.Shader', 'export': 7, 'treatAsTwoSided': True}}


class CommittedStaticMeshCullFixturesTests(unittest.TestCase):
    def test_the_committed_file_holds_the_rm37_cases_from_the_pinned_delivery(self):
        data = FIXTURES_FILE.read_bytes()
        self.assertEqual(hashlib.sha256(data).hexdigest(), FIXTURES_FILE_SHA256)
        document = json.loads(data)
        self.assertEqual((document['source']['commit'], document['source']['manifestSha256'], document['source']['verifierSha256']),
                         (DELIVERY_COMMIT, MANIFEST_SHA256, VERIFIER_SHA256))
        self.assertEqual([section['materialExport'] for section in document['actualMesh']['sections']], [161, 160, 159, 158, 157])
        self.assertEqual(sum(len(sequence['draws']) for sequence in document['controlledSequences']), 38)

    def test_the_committed_live_capture_reads_cull_mode_2_for_the_bare_tree_shader_on_every_actor(self):
        live = json.loads(FIXTURES_FILE.read_bytes())['liveCapture']
        self.assertEqual((live['source']['commit'], live['source']['manifestSha256']), (LIVE_DELIVERY_COMMIT, LIVE_MANIFEST_SHA256))
        self.assertEqual((live['material']['materialExport'], live['material']['treatAsTwoSided'], live['material']['twoSided']), (169, True, False))
        target = [draw for draw in live['draws'] if draw['target']]
        self.assertEqual([(draw['drawIndex'], draw['actor'], draw['section']) for draw in target], [(723, '20_21.StaticMeshActor2583', 0)])
        self.assertEqual(len(live['draws']), 5)
        self.assertEqual({(draw['direct3dCull'], draw['savedCull'], draw['passTwoSided']) for draw in live['draws']}, {(2, 2, 0)})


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


class LiveCaptureReaderTests(unittest.TestCase):
    def test_keeps_the_target_and_other_actor_reads_with_the_authored_shader_export(self):
        frame = captured_frame([captured_draw(1, 'Map.Other', False), captured_draw(2, 'Map.Target', True)])
        live = live_capture(frame, authored_material(), {'live-capture.json': 'sha'})
        self.assertEqual(live['material']['materialExport'], 7)
        self.assertEqual([(draw['actor'], draw['target'], draw['direct3dCull'], draw['savedCull'], draw['passTwoSided']) for draw in live['draws']],
                         [('Map.Other', False, 2, 2, 0), ('Map.Target', True, 2, 2, 0)])

    def test_refuses_a_capture_without_exactly_one_target_draw(self):
        with self.assertRaises(DayNightFixtureError):
            live_capture(captured_frame([captured_draw(1, 'Map.Target', False)]), authored_material(), {})
        with self.assertRaises(DayNightFixtureError):
            live_capture(captured_frame([captured_draw(1, 'Map.Target', True), captured_draw(2, 'Map.Target', True)]), authored_material(), {})

    def test_refuses_a_capture_whose_draws_submit_another_shader(self):
        frame = captured_frame([captured_draw(1, 'Map.Other', False, 'Package.Group.Bark'), captured_draw(2, 'Map.Target', True)])
        with self.assertRaises(DayNightFixtureError):
            live_capture(frame, authored_material(), {})


if __name__ == '__main__':
    unittest.main()
