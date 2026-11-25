import hashlib
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from world.export_day_night_fixtures import DayNightFixtureError
from world.export_bsp_sun_pass_fixtures import (BSP_SUN_PASS_MANIFEST_SHA256, BSP_SUN_PASS_REPORT_SHA256, BSP_SUN_PASS_VERIFIER_SHA256, WRAPPER_ALPHA_INSTRUCTION,
                                                bsp_ambient_row, mixed_sections, native_run, section_nodes, wrapper_alpha)

FIXTURES_FILE = ROOT / 'tests' / 'fixtures' / 'environment' / 'bsp-sun-pass-rm33-fixtures.json'
FIXTURES_FILE_SHA256 = 'd4a0b2b0ed9970ea4040e0c12411489207e2558964c79d38de72c88e04a240b4'


def member(node, offset, vertices, sun_affect):
    return {'decodedValues': {'nodeIndex': node, 'nativeRenderSection': 34, 'sectionVertexOffset': offset, 'numVertices': vertices, 'bSunAffect': sun_affect}}


def section(members, sun_nodes, non_sun_nodes):
    return {'sectionIndex': 34, 'membersReplay': members, 'sunNodeIndices': sun_nodes, 'nonSunNodeIndices': non_sun_nodes}


def alpha_report(bytes_hex, disassembly):
    return {'functions': {'Engine.dll': {'wrapper': {'instructions': [{'va': WRAPPER_ALPHA_INSTRUCTION['va'], 'bytesHex': bytes_hex, 'disasm': disassembly}]}}}}


def run_with(draw):
    return {'scenario': 'mixed', 'hour': 6.0, 'nodeCount': 2, 'scanResult': {'seenMask': 3}, 'enteredPerNodePath': True,
            'enableLighting': {'selectedSlot': 2}, 'drawCalls': [draw]}


class CommittedBspSunPassFixturesTests(unittest.TestCase):
    def test_the_committed_file_holds_the_rm33_stages_section_34_runs_and_bsp_ambient_rows_from_the_pinned_answer(self):
        data = FIXTURES_FILE.read_bytes()
        self.assertEqual(hashlib.sha256(data).hexdigest(), FIXTURES_FILE_SHA256)
        document = json.loads(data)
        self.assertEqual((document['source']['reportSha256'], document['source']['manifestSha256'], document['source']['verifierSha256']),
                         (BSP_SUN_PASS_REPORT_SHA256, BSP_SUN_PASS_MANIFEST_SHA256, BSP_SUN_PASS_VERIFIER_SHA256))
        section34 = document['section34']
        self.assertEqual(([node['firstIndex'] for node in section34['nodes']], len(section34['nativeRuns'])),
                         ([0, 6, 12, 18, 30, 42, 60, 69, 84, 93, 102, 105], 6))
        self.assertEqual((len(document['bspAmbientRows']), len(document['clampExamples']), len(document['shaderFlagBits'])), (25, 3, 7))
        self.assertEqual((document['wrapperAlpha']['value'], document['installedSubLightCount'], document['mixedSections']), (255, 0, [2, 34, 36]))


class BspSunPassFixturesDocumentTests(unittest.TestCase):
    def test_node_first_indices_follow_the_section_vertex_offsets_as_triangle_fans(self):
        nodes = section_nodes(section([member(2, 4, 5, False), member(1, 0, 4, True)], [1], [2]))
        self.assertEqual([(node['node'], node['firstIndex'], node['triangleCount']) for node in nodes], [(1, 0, 2), (2, 6, 3)])
        with self.assertRaisesRegex(DayNightFixtureError, 'sun nodes disagree'):
            section_nodes(section([member(1, 0, 4, True)], [], [1]))

    def test_a_per_node_draw_that_disagrees_with_the_vertex_offsets_is_refused(self):
        nodes = {0: {'node': 7, 'triangleCount': 2, 'sunAffect': True}}
        draw = {'firstIndex': 0, 'numPrimitives': 2, 'boundMaterial': 'Transient.ColorModifier0', 'boundColorModifier': True, 'boundLightmapSlot': 2,
                'nodeIndex': 7, 'boundColorModifierTFactorHex': '0xff40586f'}
        self.assertEqual(native_run(run_with(draw), nodes)['draws'][0]['wrapped'], True)
        with self.assertRaisesRegex(DayNightFixtureError, 'disagrees with the section vertex offsets'):
            native_run(run_with({**draw, 'numPrimitives': 3}), nodes)
        with self.assertRaisesRegex(DayNightFixtureError, 'rebind the lightmap'):
            native_run(run_with({**draw, 'boundLightmapSlot': 4}), nodes)

    def test_a_bsp_ambient_row_whose_texture_factor_disagrees_with_its_colour_is_refused(self):
        row = {'hourInput': 6.0, 'oldEnvType': 0, 'targetEnvType': 0, 'oldEnvEndTime_0x1d0': 0.0, 'oldDelta_0x1d8': 0.0, 'targetDelta_0x1e0': 1.0,
               'R': 64, 'G': 88, 'B': 111, 'tfactorHex': '0xff40586f'}
        self.assertEqual(bsp_ambient_row(row, 'steady')['rgb'], [64, 88, 111])
        with self.assertRaisesRegex(DayNightFixtureError, 'disagrees with its colour'):
            bsp_ambient_row({**row, 'B': 110}, 'steady')

    def test_the_wrapper_alpha_byte_must_match_its_disassembly(self):
        self.assertEqual(wrapper_alpha(alpha_report('c6455fff', 'mov byte ptr [ebp + 0x5f], 0xff'))['value'], 255)
        with self.assertRaisesRegex(DayNightFixtureError, 'disassembles as'):
            wrapper_alpha(alpha_report('c6455fff', 'mov byte ptr [ebp + 0x5f], 0xfe'))

    def test_the_mixed_sections_sentence_must_appear_once(self):
        self.assertEqual(mixed_sections('- The mixed sections are 2, 34 and 36.'), [2, 34, 36])
        with self.assertRaisesRegex(DayNightFixtureError, '0 times'):
            mixed_sections('no sentence')


if __name__ == '__main__':
    unittest.main()
