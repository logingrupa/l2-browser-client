import hashlib
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from world.export_day_night_fixtures import DayNightFixtureError
from world.export_bsp_cull_fixtures import (BSP_CULL_MANIFEST_SHA256, BSP_CULL_REPORT_SHA256, SECTION_POLY_FLAGS_MASK_INSTRUCTION, immediate_operand,
                                            material_rows)

FIXTURES_FILE = ROOT / 'tests' / 'fixtures' / 'environment' / 'bsp-cull-rm31-fixtures.json'
FIXTURES_FILE_SHA256 = '86e531188554d9be4097d26829056a2986a0bfa8f42e42190e6aba81f9c3a8a0'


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


class BspCullFixturesDocumentTests(unittest.TestCase):
    def test_a_mask_whose_bytes_and_disassembly_disagree_is_refused(self):
        self.assertEqual(immediate_operand(instruction_report('81e100014002', 'and ecx, 0x2400100'), SECTION_POLY_FLAGS_MASK_INSTRUCTION)['value'],
                         0x2400100)
        with self.assertRaisesRegex(DayNightFixtureError, 'disassembles as'):
            immediate_operand(instruction_report('81e100014002', 'and ecx, 0x2400000'), SECTION_POLY_FLAGS_MASK_INSTRUCTION)
        with self.assertRaisesRegex(DayNightFixtureError, 'is not and ecx'):
            immediate_operand(instruction_report('8b4904', 'mov ecx, dword ptr [ecx + 4]'), SECTION_POLY_FLAGS_MASK_INSTRUCTION)

    def test_a_material_drawn_with_two_pass_two_sided_values_is_refused(self):
        draws = [{'material': 'Sky', 'passTwoSided': 0, 'passTFactorHex': '0x0'}, {'material': 'Sky', 'passTwoSided': 1, 'passTFactorHex': '0x0'}]
        with self.assertRaisesRegex(DayNightFixtureError, 'two pass TwoSided'):
            material_rows(draws)


if __name__ == '__main__':
    unittest.main()
