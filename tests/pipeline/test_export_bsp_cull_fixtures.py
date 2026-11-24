import hashlib
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from world.export_day_night_fixtures import DayNightFixtureError
from world.export_bsp_cull_fixtures import (BSP_CULL_MANIFEST_SHA256, BSP_CULL_REPORT_SHA256, DB18_WALL_SHOT_STATE_SHA256, RM21_LIVE_PASSES_SHA256,
                                            SECTION_POLY_FLAGS_MASK_INSTRUCTION, WRAPPER_MATERIAL_NAME, db18_wall_shot, immediate_operand, material_rows,
                                            wrapper_live_colour)

FIXTURES_FILE = ROOT / 'tests' / 'fixtures' / 'environment' / 'bsp-cull-rm31-fixtures.json'
FIXTURES_FILE_SHA256 = '6037cfcbf4e3b3f853cd38d0a82189dec2df8132d8e87fbaa1351007a2d6fcc8'


def wrapper_draw_lines(*colours_bgra):
    return '\n'.join(wrapper_draw_line(colour_bgra) for colour_bgra in colours_bgra).encode('utf-8')


def wrapper_draw_line(colour_bgra):
    return json.dumps({'kind': 'draw', 'material': {'name': WRAPPER_MATERIAL_NAME, 'chain': [{'name': WRAPPER_MATERIAL_NAME, 'colorBGRA': colour_bgra}]}})


def instruction_report(bytes_hex, disassembly):
    return {'functions': [{'instructions': [{'va': SECTION_POLY_FLAGS_MASK_INSTRUCTION['va'], 'bytesHex': bytes_hex, 'disasm': disassembly}]}]}


class CommittedBspCullFixturesTests(unittest.TestCase):
    def test_the_committed_file_holds_the_rm31_sky_draws_masks_and_world_flag_distribution_from_the_pinned_answer(self):
        data = FIXTURES_FILE.read_bytes()
        self.assertEqual(hashlib.sha256(data).hexdigest(), FIXTURES_FILE_SHA256)
        document = json.loads(data)
        self.assertEqual((document['source']['reportSha256'], document['source']['manifestSha256']), (BSP_CULL_REPORT_SHA256, BSP_CULL_MANIFEST_SHA256))
        self.assertEqual((len(document['draws']), len(document['fixtureSets']), sum(row['count'] for row in document['worldFlagDistribution']['rows'])),
                         (679, 4, document['worldFlagDistribution']['surfaceCount']))
        self.assertEqual([document['sectionPolyFlagsMask']['va'], document['drawCullNoneFlags']['va'], document['modulate2xImageDefault']['va']],
                         ['0x105ee914', '0x1066acb6', '0x1011c578'])
        self.assertEqual((document['source']['rm21LivePassesSha256'], document['source']['db18WallShotStateSha256']),
                         (RM21_LIVE_PASSES_SHA256, DB18_WALL_SHOT_STATE_SHA256))
        self.assertEqual((document['wrapperLiveColour']['material'], len(document['wrapperLiveColour']['colourBgra'])), (WRAPPER_MATERIAL_NAME, 4))


class BspCullFixturesDocumentTests(unittest.TestCase):
    def test_a_mask_whose_bytes_and_disassembly_disagree_is_refused(self):
        self.assertEqual(immediate_operand(instruction_report('81e100014002', 'and ecx, 0x2400100'), SECTION_POLY_FLAGS_MASK_INSTRUCTION)['value'],
                         0x2400100)
        with self.assertRaisesRegex(DayNightFixtureError, 'disassembles as'):
            immediate_operand(instruction_report('81e100014002', 'and ecx, 0x2400000'), SECTION_POLY_FLAGS_MASK_INSTRUCTION)
        with self.assertRaisesRegex(DayNightFixtureError, 'is not and ecx'):
            immediate_operand(instruction_report('8b4904', 'mov ecx, dword ptr [ecx + 4]'), SECTION_POLY_FLAGS_MASK_INSTRUCTION)

    def test_the_wrapper_colour_is_one_bgra_byte_quadruple_over_every_live_wrapper_draw(self):
        lines = wrapper_draw_lines([1, 2, 3, 4], [1, 2, 3, 4]) + b'\n' + json.dumps({'kind': 'pixel'}).encode('utf-8')
        self.assertEqual(wrapper_live_colour(lines)['colourBgra'], [1, 2, 3, 4])
        with self.assertRaisesRegex(DayNightFixtureError, 'more than one colour'):
            wrapper_live_colour(wrapper_draw_lines([1, 2, 3, 4], [1, 2, 3, 5]))
        with self.assertRaisesRegex(DayNightFixtureError, 'not four BGRA bytes'):
            wrapper_live_colour(wrapper_draw_lines([1, 2, 300, 4]))
        with self.assertRaisesRegex(DayNightFixtureError, 'no Transient.ColorModifier0 draw'):
            wrapper_live_colour(json.dumps({'kind': 'pixel'}).encode('utf-8'))

    def test_a_wall_shot_state_without_a_controlled_camera_is_refused(self):
        camera = {'eye': [1.0, 2.0, 3.0], 'rotation': [0, 1, 0], 'fov': 50, 'controlled': False}
        with self.assertRaisesRegex(DayNightFixtureError, 'no controlled camera'):
            db18_wall_shot({'camera': camera, 'environment': {'hour': 1.0}, 'zoneIndex': 0})

    def test_a_material_drawn_with_two_pass_two_sided_values_is_refused(self):
        draws = [{'material': 'Sky', 'passTwoSided': 0, 'passTFactorHex': '0x0'}, {'material': 'Sky', 'passTwoSided': 1, 'passTFactorHex': '0x0'}]
        with self.assertRaisesRegex(DayNightFixtureError, 'two pass TwoSided'):
            material_rows(draws)


if __name__ == '__main__':
    unittest.main()
