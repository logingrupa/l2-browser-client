import hashlib
import json
from pathlib import Path
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from native_catalog.lineage2_ver111_text import (FOOTER_CRC_MISMATCH_REASON, FOOTER_KEPT_AS_TEXT, FOOTER_STRIPPED_WITH_MATCHING_CRC,
                                                 LINEAGE2_VER111_HEADER)
from native_environment import FormatError, build_products, convert, parse_records
from support.lineage2_ver111_text_files import encoded_lineage2_ver111_text

OBSERVED_ENVIRONMENT_FOOTER_MIDDLE_WORDS = {'Env.int': (7, 90), 'timeenv0.int': (1, 32), 'timeenv3.int': (1, 71)}
SAMPLE = (b'[EnvType]\r\nEnvType=0\r\n[SkyBoxColor]\r\nNUM=1\r\n'
          b'COLOR1=(T=0,R=1,G=2,B=3)\r\nCOLOR2=(T=12,R=66,G=124,B=176)\r\n')


def envelope(payload, footer_middle_words=(1, 32)):
    return encoded_lineage2_ver111_text(payload, footer_middle_words)


def environment_file_record(name, data):
    products = build_products({name: data})
    return json.loads(products['environment-records.json'])['files'][0], products


class EnvironmentEnvelopeTests(unittest.TestCase):
    def test_each_observed_environment_footer_is_stripped_and_named_in_the_file_framing(self):
        for name, footer_middle_words in OBSERVED_ENVIRONMENT_FOOTER_MIDDLE_WORDS.items():
            with self.subTest(file=name):
                raw = envelope(SAMPLE, footer_middle_words)
                record, products = environment_file_record(name, raw)
                self.assertEqual(products[f'decoded/{name}.bin'], SAMPLE)
                self.assertEqual((record['framing']['footer']['decision'], record['framing']['footer']['hex']),
                                 (FOOTER_STRIPPED_WITH_MATCHING_CRC, raw[-20:].hex()))
                self.assertEqual(record['framing']['text'], {'sourceOffset': 28, 'bytes': len(SAMPLE), 'sha256': hashlib.sha256(SAMPLE).hexdigest()})

    def test_a_bad_crc_environment_file_loads_with_its_footer_kept_as_one_unparsed_row(self):
        raw = envelope(SAMPLE)[:-20] + struct.pack('<5I', 0, 7, 90, 0x01020304, 0)
        record, products = environment_file_record('Env.int', raw)
        self.assertEqual((record['framing']['footer']['decision'], record['framing']['footer']['reason']), (FOOTER_KEPT_AS_TEXT, FOOTER_CRC_MISMATCH_REASON))
        self.assertEqual(products['decoded/Env.int.bin'][:len(SAMPLE)], SAMPLE)
        self.assertEqual((record['decodedBytes'], record['records'][-1]['kind'], record['records'][-2]['valueAscii']),
                         (len(SAMPLE) + 20, 'unparsed', '(T=12,R=66,G=124,B=176)'))

    def test_invalid_header_encoding_and_bounds_are_rejected(self):
        original = envelope(SAMPLE)
        variants = [('expected Lineage2Ver111', b'X' + original[1:]), ('bounds', LINEAGE2_VER111_HEADER),
                    ('NUL', envelope(b'[X]\r\nKey=\0\r\n')), ('byte order mark', envelope(b'\xef\xbb\xbf' + SAMPLE))]
        for message, data in variants:
            with self.subTest(message=message, size=len(data)), self.assertRaisesRegex(FormatError, message):
                build_products({'Env.int': data})
        with patch('native_catalog.lineage2_ver111_text.MAX_LINEAGE2_VER111_TEXT_BYTES', len(original) - 1):
            with self.assertRaisesRegex(FormatError, 'bounds'): build_products({'Env.int': original})

    def test_non_ascii_comments_whitespace_and_all_offsets_roundtrip(self):
        payload = b';\xb1\xe2\xba\xbb\r\n [SkyBoxColor] \r\n NUM = 1 \r\n\tCOLOR1 = (T=12,R=66,G=124,B=176)  \r\n'
        records = parse_records(payload)
        self.assertEqual(b''.join(bytes.fromhex(row['rawHex']) for row in records), payload)
        color = records[-1]
        self.assertEqual(color['valueAscii'], '(T=12,R=66,G=124,B=176)')
        value = bytes.fromhex(color['valueHex'])
        self.assertEqual(payload[color['valueDecodedOffset']:color['valueDecodedOffset'] + len(value)], value)
        self.assertEqual(color['valueSourceOffset'], color['valueDecodedOffset'] + 28)
        self.assertEqual(color['sourceOffset'], color['decodedOffset'] + 28)
        self.assertEqual(records[0]['kind'], 'comment')


class EnvironmentOutputTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.inputs = self.root / 'inputs'; self.inputs.mkdir()
        (self.inputs / 'test.int').write_bytes(envelope(SAMPLE))
        self.output = self.root / 'output'

    def snapshot(self, path):
        return {file.relative_to(path).as_posix(): (hashlib.sha256(file.read_bytes()).hexdigest(), file.stat().st_mtime_ns)
                for file in path.rglob('*') if file.is_file()}

    def test_clean_repeat_verify_only_and_source_mtime_preserved(self):
        before = self.snapshot(self.inputs)
        first = convert(self.inputs, self.output, ['test.int'])
        output_before = self.snapshot(self.output)
        again = convert(self.inputs, self.output, ['test.int'])
        verified = convert(self.inputs, self.output, ['test.int'], verify_only=True)
        self.assertEqual(first['written'], 6)
        self.assertEqual(again['written'], 0)
        self.assertEqual(again['existingVerified'], 6)
        self.assertEqual(verified['written'], 0)
        self.assertEqual(self.snapshot(self.output), output_before)
        self.assertEqual(self.snapshot(self.inputs), before)
        second = self.root / 'clean'
        convert(self.inputs, second, ['test.int'])
        self.assertEqual({k: v[0] for k, v in self.snapshot(second).items()}, {k: v[0] for k, v in output_before.items()})

    def test_differing_or_unowned_output_refused_without_partial_mutation(self):
        convert(self.inputs, self.output, ['test.int'])
        (self.output / 'time-tables.json').write_bytes(b'authored unrelated bytes')
        before = self.snapshot(self.output)
        with self.assertRaisesRegex(FormatError, 'differs'): convert(self.inputs, self.output, ['test.int'])
        self.assertEqual(self.snapshot(self.output), before)

    def test_overlap_traversal_duplicate_missing_and_verify_only_guards(self):
        for output in (self.inputs, self.inputs / 'nested', self.root):
            with self.subTest(output=output):
                with self.assertRaisesRegex(FormatError, 'overlaps'): convert(self.inputs, output, ['test.int'])
        for names in (['../test.int'], ['test.int', 'TEST.INT'], ['missing.int']):
            with self.subTest(names=names):
                with self.assertRaises(FormatError): convert(self.inputs, self.output, names)
        with self.assertRaisesRegex(FormatError, 'incomplete'):
            convert(self.inputs, self.output, ['test.int'], verify_only=True)
        self.assertFalse(self.output.exists())

    def test_corrupt_later_input_causes_no_output(self):
        (self.inputs / 'broken.int').write_bytes(b'not an environment')
        with self.assertRaises(FormatError): convert(self.inputs, self.output, ['test.int', 'broken.int'])
        self.assertFalse(self.output.exists())


if __name__ == '__main__':
    unittest.main()
