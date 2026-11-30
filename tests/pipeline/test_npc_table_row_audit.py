from pathlib import Path
import hashlib
import struct
import sys
import unittest
from unittest.mock import patch
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from native_assets_lib import npc_table_row_audit
from native_assets_lib.npc_table_row_audit import audited_npc_table_row, npc_table_row_layout, npc_table_row_spans
from native_catalog.table_layout_pins import CLIENT_DERIVED_LAYOUTS
from native_catalog.ue2 import FormatError

SYNTHETIC_ROW_LAYOUT = ET.fromstring('<for name="npc" size="#data"><node name="id" reader="UINT"/><node name="flag" reader="UCHAR"/></for>')
SYNTHETIC_ROWS = [{'id': 7, 'flag': 1}, {'id': 9, 'flag': 2}, {'id': 11, 'flag': 3}]


def synthetic_decoded_table(rows):
    return struct.pack('<I', len(rows)) + b''.join(struct.pack('<IB', row['id'], row['flag']) for row in rows)


class NpcTableRowAuditTests(unittest.TestCase):
    def setUp(self):
        patcher = patch.object(npc_table_row_audit, 'npc_table_row_layout', return_value=SYNTHETIC_ROW_LAYOUT)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.table = {'data': {'npc': [dict(row) for row in SYNTHETIC_ROWS]}}

    def test_one_pass_over_the_decoded_table_gives_every_row_span_and_any_row_audits_from_its_span(self):
        decoded = synthetic_decoded_table(SYNTHETIC_ROWS)
        row_spans = npc_table_row_spans(self.table, decoded)
        self.assertEqual(row_spans.spans, ((4, 9), (9, 14), (14, 19)))
        audited = audited_npc_table_row(row_spans, 1)
        self.assertEqual((audited['rowIndex'], audited['offset'], audited['bytes'], audited['row']), (1, 9, 5, SYNTHETIC_ROWS[1]))
        self.assertEqual(audited['sha256'], hashlib.sha256(decoded[9:14]).hexdigest())
        self.assertEqual([(field['field'], field['offset'], field['bytes'], field['value']) for field in audited['fields']],
                         [('id', 9, 4, 9), ('flag', 13, 1, 2)])

    def test_a_decoded_row_that_differs_from_the_decoded_table_is_a_format_refusal(self):
        differing_rows = [SYNTHETIC_ROWS[0], {'id': 9, 'flag': 5}, SYNTHETIC_ROWS[2]]
        with self.assertRaisesRegex(FormatError, 'differs from the decoded table'):
            npc_table_row_spans(self.table, synthetic_decoded_table(differing_rows))

    def test_a_row_count_or_index_outside_the_table_is_a_format_refusal(self):
        with self.assertRaisesRegex(FormatError, 'count/index mismatch'):
            npc_table_row_spans(self.table, synthetic_decoded_table(SYNTHETIC_ROWS[:2]))
        row_spans = npc_table_row_spans(self.table, synthetic_decoded_table(SYNTHETIC_ROWS))
        for index in (-1, 3):
            with self.subTest(index=index), self.assertRaisesRegex(FormatError, 'count/index mismatch'):
                audited_npc_table_row(row_spans, index)


class NpcTableRowLayoutTests(unittest.TestCase):
    def decoded_npcgrp_schema(self, file, sha256):
        return {'schema': {'file': file, 'sha256': sha256, 'layout': 'Interlude'}}

    def test_the_row_layout_is_the_pinned_npcgrp_layout_with_radius_then_volume_then_random(self):
        npcgrp_layout = CLIENT_DERIVED_LAYOUTS['npcgrp']
        row_layout = npc_table_row_layout(self.decoded_npcgrp_schema(npcgrp_layout['file'], npcgrp_layout['sha256']))
        float_names = [node.get('name') for node in row_layout if node.get('reader') == 'FLOAT']
        self.assertEqual(float_names, ['npc_speed', 'sound_radius', 'sound_vol', 'sound_random'])

    def test_a_table_decoded_with_the_third_party_npcgrp_layout_is_refused(self):
        derived_from = CLIENT_DERIVED_LAYOUTS['npcgrp']['evidence']['derivedFrom']
        with self.assertRaisesRegex(FormatError, 'not the pinned layout recipes/data/table-layouts/npcgrp.xml'):
            npc_table_row_layout(self.decoded_npcgrp_schema(derived_from['file'], derived_from['sha256']))


if __name__ == '__main__':
    unittest.main()
