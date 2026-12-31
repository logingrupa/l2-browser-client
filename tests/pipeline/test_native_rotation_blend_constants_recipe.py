import json
import shutil
import struct
import sys
import tempfile
import unittest
from pathlib import Path

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPOSITORY_ROOT / 'scripts'))

from actors.native_rotation_blend_constants_recipe import (BLEND_CONSTANTS, ENGINE_LIBRARY_SHA256, NATIVE_ROTATION_BLEND_CONSTANTS_RECIPE_PATH,
                                                           RW17_ADDENDUM_FIXTURE_FOLDER, native_rotation_blend_constants_document,
                                                           require_pinned_rw17_q4, write_native_rotation_blend_constants)
from actors.pinned_answer_files import PinnedAnswerFileError
from reference_client_guard import require_reference_client

REFERENCE_CLIENT = Path('E:/Lineage2-client')
SYNTHETIC_IMAGE_BASE = 0x10300000
SYNTHETIC_SECTION_RELATIVE_ADDRESS = 0x1000
SYNTHETIC_SECTION_RAW_OFFSET = 0x400
SYNTHETIC_OPTIONAL_HEADER_BYTES = 224
SYNTHETIC_SIGNATURE_OFFSET = 0x40


def synthetic_engine_image(values_by_virtual_address):
    last_relative_address = max(virtual_address - SYNTHETIC_IMAGE_BASE + len(payload) for virtual_address, payload in values_by_virtual_address.items())
    section_bytes = last_relative_address - SYNTHETIC_SECTION_RELATIVE_ADDRESS
    image = bytearray(SYNTHETIC_SECTION_RAW_OFFSET + section_bytes)
    image[:2] = b'MZ'
    struct.pack_into('<I', image, 0x3C, SYNTHETIC_SIGNATURE_OFFSET)
    image[SYNTHETIC_SIGNATURE_OFFSET:SYNTHETIC_SIGNATURE_OFFSET + 4] = b'PE\0\0'
    struct.pack_into('<H', image, SYNTHETIC_SIGNATURE_OFFSET + 6, 1)
    struct.pack_into('<H', image, SYNTHETIC_SIGNATURE_OFFSET + 20, SYNTHETIC_OPTIONAL_HEADER_BYTES)
    optional_header = SYNTHETIC_SIGNATURE_OFFSET + 24
    struct.pack_into('<H', image, optional_header, 0x10B)
    struct.pack_into('<I', image, optional_header + 28, SYNTHETIC_IMAGE_BASE)
    section_header = optional_header + SYNTHETIC_OPTIONAL_HEADER_BYTES
    image[section_header:section_header + 8] = b'.code\0\0\0'
    struct.pack_into('<IIII', image, section_header + 8, section_bytes, SYNTHETIC_SECTION_RELATIVE_ADDRESS, section_bytes, SYNTHETIC_SECTION_RAW_OFFSET)
    for virtual_address, payload in values_by_virtual_address.items():
        offset = SYNTHETIC_SECTION_RAW_OFFSET + virtual_address - SYNTHETIC_IMAGE_BASE - SYNTHETIC_SECTION_RELATIVE_ADDRESS
        image[offset:offset + len(payload)] = payload
    return bytes(image)


def q4_decoded_constants():
    q4 = require_pinned_rw17_q4(REPOSITORY_ROOT / RW17_ADDENDUM_FIXTURE_FOLDER)
    return {int(row['decodedValues']['va'], 16): row['decodedValues'] for row in q4['claims'][0]['replay']
            if 'decodedValues' in row and 'va' in row['decodedValues']}


class NativeRotationBlendConstantsRecipeTests(unittest.TestCase):
    def test_reads_each_constant_at_its_virtual_address_with_its_width(self):
        payloads = {0x108e2140: struct.pack('<d', 0.75), 0x108e213c: struct.pack('<f', 0.5), 0x108a7494: struct.pack('<f', 0.25),
                    0x1089df54: struct.pack('<f', 0.125)}
        document = native_rotation_blend_constants_document(synthetic_engine_image(payloads), ENGINE_LIBRARY_SHA256)
        self.assertEqual([(row['name'], row['virtualAddress'], row['type'], row['value'], row['section']) for row in document['constants']],
                         [('heldDotThreshold', '0x108e2140', 'float64', 0.75, '.code'), ('linearDotThreshold', '0x108e213c', 'float32', 0.5, '.code'),
                          ('normalizeLengthSquaredMinimum', '0x108a7494', 'float32', 0.25, '.code'),
                          ('degenerateResultNativeZ', '0x1089df54', 'float32', 0.125, '.code')])
        self.assertEqual(document['source']['engine']['imageBase'], '0x10300000')

    def test_refuses_an_engine_library_other_than_the_rw17_q4_input(self):
        with self.assertRaisesRegex(PinnedAnswerFileError, 'not the RW-17 q4 input'):
            native_rotation_blend_constants_document(synthetic_engine_image({0x108e2140: bytes(8)}), '0' * 64)

    def test_refuses_a_changed_q4_answer(self):
        with tempfile.TemporaryDirectory() as folder:
            copy = Path(folder) / 'fixture'
            shutil.copytree(REPOSITORY_ROOT / RW17_ADDENDUM_FIXTURE_FOLDER, copy)
            (copy / 'q4.json').write_bytes((copy / 'q4.json').read_bytes() + b' ')
            with self.assertRaisesRegex(PinnedAnswerFileError, 'not the pinned'):
                require_pinned_rw17_q4(copy)

    def test_committed_recipe_holds_the_bytes_rw17_q4_decoded_at_each_address(self):
        recipe = json.loads((REPOSITORY_ROOT / NATIVE_ROTATION_BLEND_CONSTANTS_RECIPE_PATH).read_bytes())
        decoded = q4_decoded_constants()
        self.assertEqual([row['name'] for row in recipe['constants']], [constant['name'] for constant in BLEND_CONSTANTS])
        decoded_rows = [row for row in recipe['constants'] if int(row['virtualAddress'], 16) in decoded]
        self.assertEqual([row['name'] for row in decoded_rows], ['heldDotThreshold', 'linearDotThreshold', 'normalizeLengthSquaredMinimum'])
        for row in decoded_rows:
            answer = decoded[int(row['virtualAddress'], 16)]
            self.assertEqual((row['bytesHex'], row['value']), (answer['bytesHex'], answer[row['type']]))

    def test_the_degenerate_result_constant_is_the_one_the_q4_replay_loads_at_0x106ae245(self):
        q4 = require_pinned_rw17_q4(REPOSITORY_ROOT / RW17_ADDENDUM_FIXTURE_FOLDER)
        replay = next(row for row in q4['claims'][0]['replay'] if row.get('va') == '0x106ae236')
        self.assertIn('fld dword ptr [0x1089df54]; fstp dword ptr [esi + 8]', replay['disasm'])
        self.assertIn('fldz ; fst dword ptr [esi]; fst dword ptr [esi + 4]', replay['disasm'])

    @unittest.skipUnless(REFERENCE_CLIENT.is_dir(), 'needs the reference client on E:')
    def test_committed_recipe_equals_the_constants_read_from_the_reference_client(self):
        write_native_rotation_blend_constants(REPOSITORY_ROOT, require_reference_client(REFERENCE_CLIENT), check=True)


if __name__ == '__main__':
    unittest.main()
