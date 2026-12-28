from pathlib import Path
import hashlib
import struct
import sys
import unittest
from unittest.mock import patch
import zlib

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from native_animation_families import section_records
from native_catalog.lineage2_ver111_text import (FOOTER_CRC_MISMATCH_REASON, FOOTER_KEPT_AS_TEXT, FOOTER_NONZERO_FIRST_OR_LAST_WORD_REASON,
                                                 FOOTER_STRIPPED_WITH_MATCHING_CRC, FOOTER_TOO_SHORT_REASON, KEPT_FOOTER_HOLDS_NUL_REFUSAL,
                                                 LINEAGE2_VER111_HEADER, LINEAGE2_VER111_XOR_TABLE, LOC2_FOOTER_RULE, decode_lineage2_ver111_text)
from native_catalog.ue2 import FormatError
from support.lineage2_ver111_text_files import encoded_lineage2_ver111_text, encrypted_lineage2_ver111_body

OBSERVED_FOOTER_MIDDLE_WORDS_BY_READ_FILE = {
    'system/lineagewarrior.int': (8, 71), 'system/LineageMonster.int': (9, 97), 'system/LineageNpc.int': (14, 90),
    'system/lineagemonster2.int': (4, 71), 'system/lineagenpc2.int': (2, 90), 'system/LineageMonster3.int': (3, 92),
    'system/ALAudio.int': (10, 90), 'system/Env.int': (7, 90), 'system/timeenv0.int': (1, 32), 'system/timeenv1.int': (1, 32),
    'system/timeenv2.int': (1, 32), 'system/timeenv3.int': (1, 71)}
LINEAGE_NPC_IMPROVED_FOOTER_WORDS = (0, 14, 90, 0x167d0ee0, 0)
LOCALIZATION_INI_FOOTER_WORDS = (0, 0, 0, 0, 0x64000000)
SECTION_TEXT = b'[fox]\r\nWaitAnimName[0]=wait\r\nRunRate=1.0\r\n'


def with_footer_words(text, footer_words):
    return encrypted_lineage2_ver111_body(text) + struct.pack('<5I', *footer_words)


class Lineage2Ver111FooterTests(unittest.TestCase):
    def test_each_observed_footer_form_of_a_read_file_is_stripped_when_its_crc_matches(self):
        for relative_path, footer_middle_words in OBSERVED_FOOTER_MIDDLE_WORDS_BY_READ_FILE.items():
            with self.subTest(file=relative_path):
                encoded = encoded_lineage2_ver111_text(SECTION_TEXT, footer_middle_words)
                text, framing = decode_lineage2_ver111_text(encoded)
                self.assertEqual(text, SECTION_TEXT)
                self.assertEqual(framing['footer'], {
                    'decision': FOOTER_STRIPPED_WITH_MATCHING_CRC, 'reason': None, 'offset': len(encoded) - 20, 'bytes': 20,
                    'hex': encoded[-20:].hex(), 'storedCrc32Hex': f'{zlib.crc32(encoded[:-20]):08x}',
                    'computedCrc32Hex': f'{zlib.crc32(encoded[:-20]):08x}', 'nativeFooterTextJoinsLastLine': False})
                self.assertEqual(struct.unpack('<5I', encoded[-20:])[1:3], footer_middle_words)

    def test_the_framing_records_the_header_the_text_span_and_cites_loc2(self):
        encoded = encoded_lineage2_ver111_text(SECTION_TEXT)
        _, framing = decode_lineage2_ver111_text(encoded)
        self.assertEqual({key: framing[key] for key in ('schemaVersion', 'wrapper', 'header', 'xorKey', 'text', 'rule')},
                         {'schemaVersion': 2, 'wrapper': 'Lineage2Ver111', 'header': {'offset': 0, 'bytes': 28, 'hex': LINEAGE2_VER111_HEADER.hex()},
                          'xorKey': '0xac', 'text': {'sourceOffset': 28, 'bytes': len(SECTION_TEXT), 'sha256': hashlib.sha256(SECTION_TEXT).hexdigest()},
                          'rule': LOC2_FOOTER_RULE})
        self.assertTrue(LOC2_FOOTER_RULE.startswith('LOC-2 (rea-deliveries/20261228-text-footer-loc2, manifest b58b2625)'))

    def test_a_bad_crc_file_loads_with_its_footer_kept_as_text_and_the_mismatch_recorded(self):
        encoded = with_footer_words(SECTION_TEXT + b'[last]\r\nA=b\r\n', LINEAGE_NPC_IMPROVED_FOOTER_WORDS)
        text, framing = decode_lineage2_ver111_text(encoded)
        self.assertEqual(text, SECTION_TEXT + b'[last]\r\nA=b\r\n' + encoded[-20:].translate(LINEAGE2_VER111_XOR_TABLE))
        self.assertEqual((framing['footer']['decision'], framing['footer']['reason'], framing['footer']['storedCrc32Hex'],
                          framing['footer']['computedCrc32Hex']),
                         (FOOTER_KEPT_AS_TEXT, FOOTER_CRC_MISMATCH_REASON, '167d0ee0', f'{zlib.crc32(encoded[:-20]):08x}'))
        self.assertEqual(section_records(text, 'fox')[0]['value'], 'wait')

    def test_a_kept_footer_line_refuses_the_last_section_where_the_client_ignores_a_line_without_an_equals_sign(self):
        text, _ = decode_lineage2_ver111_text(with_footer_words(SECTION_TEXT, LINEAGE_NPC_IMPROVED_FOOTER_WORDS))
        with self.assertRaisesRegex(FormatError, 'Non-ASCII selected animation section'):
            section_records(text, 'fox')

    def test_changed_text_under_an_old_footer_loads_the_changed_text_with_the_footer_kept(self):
        changed = bytearray(encoded_lineage2_ver111_text(SECTION_TEXT))
        changed[28 + SECTION_TEXT.index(b'wait')] ^= ord('w') ^ ord('b')
        text, framing = decode_lineage2_ver111_text(bytes(changed))
        self.assertEqual((framing['footer']['reason'], text[:len(SECTION_TEXT)]),
                         (FOOTER_CRC_MISMATCH_REASON, SECTION_TEXT.replace(b'wait', b'bait')))

    def test_a_file_without_a_footer_loads_with_its_tail_kept_as_text(self):
        for text, reason in ((SECTION_TEXT, FOOTER_NONZERO_FIRST_OR_LAST_WORD_REASON), (b'[fox]\r\nA=b\r\n', FOOTER_TOO_SHORT_REASON)):
            with self.subTest(reason=reason):
                decoded, framing = decode_lineage2_ver111_text(encrypted_lineage2_ver111_body(text))
                self.assertEqual((decoded, framing['footer']['decision'], framing['footer']['reason']), (text, FOOTER_KEPT_AS_TEXT, reason))
        self.assertEqual({key: decode_lineage2_ver111_text(encrypted_lineage2_ver111_body(b'[fox]\r\n'))[1]['footer'][key]
                          for key in ('offset', 'hex', 'storedCrc32Hex', 'computedCrc32Hex')},
                         dict.fromkeys(('offset', 'hex', 'storedCrc32Hex', 'computedCrc32Hex')))

    def test_a_nonzero_first_or_last_word_is_kept_as_text_even_with_a_matching_crc(self):
        body = encrypted_lineage2_ver111_body(SECTION_TEXT)
        for footer_words in ((1, 8, 71, zlib.crc32(body), 0), (0, 8, 71, zlib.crc32(body), 2), LOCALIZATION_INI_FOOTER_WORDS):
            with self.subTest(footer_words=footer_words):
                text, framing = decode_lineage2_ver111_text(body + struct.pack('<5I', *footer_words))
                self.assertEqual((framing['footer']['reason'], len(text)), (FOOTER_NONZERO_FIRST_OR_LAST_WORD_REASON, len(SECTION_TEXT) + 20))

    def test_a_file_without_a_final_newline_has_a_clean_last_value_after_the_strip(self):
        text, framing = decode_lineage2_ver111_text(encoded_lineage2_ver111_text(b'[barka]\r\nNpcSocialAnimName[2]=spwait01', (4, 71)))
        self.assertEqual(section_records(text, 'barka')[-1]['value'], 'spwait01')
        self.assertTrue(framing['footer']['nativeFooterTextJoinsLastLine'])

    def test_a_kept_footer_holding_a_nul_is_refused_as_the_named_unverified_native_nul_limitation(self):
        for footer_words in ((0, 0xac, 71, 0, 0), (0, 8, 71, 0xac, 0)):
            with self.subTest(footer_words=footer_words), self.assertRaisesRegex(FormatError, f'^{KEPT_FOOTER_HOLDS_NUL_REFUSAL}$'):
                decode_lineage2_ver111_text(with_footer_words(SECTION_TEXT, footer_words))
        self.assertIn('A kept footer byte 0xac decodes to a NUL and the file is refused, as LOC-2 does not trace native NUL handling.',
                      LOC2_FOOTER_RULE)

    def test_a_footer_byte_0xac_is_kept_out_of_the_text_when_its_crc_matches(self):
        body = encrypted_lineage2_ver111_body(SECTION_TEXT)
        text, framing = decode_lineage2_ver111_text(body + struct.pack('<5I', 0, 0xac, 71, zlib.crc32(body), 0))
        self.assertEqual((text, framing['footer']['decision']), (SECTION_TEXT, FOOTER_STRIPPED_WITH_MATCHING_CRC))

    def test_size_header_encoding_and_byte_order_mark_guards_still_refuse(self):
        encoded = encoded_lineage2_ver111_text(SECTION_TEXT)
        refused = ((LINEAGE2_VER111_HEADER, 'size outside bounds'), (b'', 'size outside bounds'),
                   (encoded.replace('111'.encode('utf-16le'), '121'.encode('utf-16le'), 1), 'expected Lineage2Ver111'),
                   (encoded_lineage2_ver111_text(b'[fox]\r\nA=\0\r\n'), 'NUL bytes'),
                   (encoded_lineage2_ver111_text(b'\xef\xbb\xbf' + SECTION_TEXT), 'byte order mark'),
                   (encoded_lineage2_ver111_text(b'\xff\xfe' + SECTION_TEXT), 'byte order mark'))
        for data, message in refused:
            with self.subTest(message=message, size=len(data)), self.assertRaisesRegex(FormatError, message):
                decode_lineage2_ver111_text(data)
        with patch('native_catalog.lineage2_ver111_text.MAX_LINEAGE2_VER111_TEXT_BYTES', len(encoded) - 1):
            with self.assertRaisesRegex(FormatError, 'size outside bounds'):
                decode_lineage2_ver111_text(encoded)


if __name__ == '__main__':
    unittest.main()
