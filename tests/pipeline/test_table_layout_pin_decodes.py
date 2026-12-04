from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'scripts' / 'data'))

import convert_tables
from native_assets_lib.recipe_bound_tables import checked_recipe_requests, decode_recipe_bound_tables
from native_catalog.table_format_pins import TableLayoutPin
from native_catalog.table_layouts.npcgrp_table_layout import NPCGRP_TABLE_LAYOUT
from native_catalog.table_layouts.npcname_table_layout import NPCNAME_TABLE_LAYOUT
from native_catalog.tables import CRYPTO_SOURCE, SCHEMA_ROOT, decode_table, interlude_descriptor_links, interlude_table_layout
from native_catalog.ue2 import FormatError

UNLINKED_TABLE_LAYOUT = TableLayoutPin('npcname-unlinked', NPCNAME_TABLE_LAYOUT.layout_file, NPCNAME_TABLE_LAYOUT.layout_sha256)
DESCRIPTOR_SHA256_AT_B27DF92D = '5df8b7af1b510daa26008fa4fe91e100253f40161f1f1f9560e3569d539cdef6'
CRYPTO_SHA256_AT_B27DF92D = '600cc9d556c50fb3640075f65a4783bd66e0bd8f7a790b72391b4a2a59004c5b'
DECODE_UNIT_LAYOUT_SHA256_AT_B27DF92D = {
    'npcgrp': ('npcgrp', '44c8f82226f7b68ba4e018e450da29d58e76b75b244d7cc33e9df9596296609e'),
    'eula-e': ('eula', '2cc418aec47184d137c93a4acf8fba2c61fa6b84231462e67e07e461cfc97e22'),
    'zonename-e': ('zonename', '3f83016241ff3fdf7424e3e8f3618abe819b8dac0e60141bda94fb3a809924cd'),
}


def bound_request(table_name):
    return {'kind': 'model', 'package': 'Fixture', 'object': 'mesh',
            'sourceBinding': {'table': table_name, 'sourceSha256': 'a' * 64, 'meshPath': ['npc', 0, 'mesh_name']}}


@unittest.skipUnless(SCHEMA_ROOT.is_dir(), 'pinned dat schema unavailable in .assets/native-tools')
class TableLayoutPinDescriptorTests(unittest.TestCase):
    def test_a_pin_the_interlude_descriptor_does_not_link_is_refused_before_any_client_read(self):
        with self.assertRaisesRegex(FormatError, 'Missing unambiguous Interlude table descriptor: npcname-unlinked'):
            interlude_table_layout(UNLINKED_TABLE_LAYOUT)
        with (tempfile.TemporaryDirectory() as client_without_tables,
              self.assertRaisesRegex(FormatError, 'Missing unambiguous Interlude table descriptor: npcname-unlinked')):
            decode_table(Path(client_without_tables), UNLINKED_TABLE_LAYOUT)

    def test_a_linked_pin_returns_its_own_layout_file(self):
        link, _, layout_file = interlude_table_layout(NPCGRP_TABLE_LAYOUT)
        self.assertEqual((link.layout, layout_file), ('npcgrp', NPCGRP_TABLE_LAYOUT.layout_file))

    @unittest.skipUnless(CRYPTO_SOURCE.is_file(), 'pinned open-l2encdec source unavailable in .assets/native-tools')
    def test_the_decode_unit_configs_keep_the_pin_values_they_held_before_the_per_table_pins(self):
        links = interlude_descriptor_links()
        for table, (layout, layout_sha256) in DECODE_UNIT_LAYOUT_SHA256_AT_B27DF92D.items():
            with self.subTest(table=table), patch.object(convert_tables, 'locked_table_inputs', return_value=[]):
                self.assertEqual(convert_tables.table_unit_plan(table, links)[1],
                                 {'table': table, 'layout': layout, 'descriptorSha256': DESCRIPTOR_SHA256_AT_B27DF92D, 'layoutSha256': layout_sha256,
                                  'cryptoSha256': CRYPTO_SHA256_AT_B27DF92D})


class RecipeBoundTableTests(unittest.TestCase):
    def test_only_the_tables_a_recipe_binds_are_decoded_each_once_with_its_registered_pin(self):
        unbound = {'kind': 'texture', 'package': 'Fixture', 'object': 'FixtureTex.a'}
        assembly = {'kind': 'model', 'parts': [bound_request('npcgrp'), {'package': 'Fixture', 'object': 'part'}]}
        with patch('native_assets_lib.recipe_bound_tables.decode_table', side_effect=lambda client, pin: {'decodedWith': pin}) as decode:
            tables = decode_recipe_bound_tables(ROOT / 'client', [unbound, bound_request('npcgrp'), assembly])
        self.assertEqual(tables, {'npcgrp': {'decodedWith': NPCGRP_TABLE_LAYOUT}})
        self.assertEqual(decode.call_count, 1)

    def test_a_recipe_without_bindings_decodes_nothing(self):
        with patch('native_assets_lib.recipe_bound_tables.decode_table', side_effect=AssertionError('an unbound recipe decoded a table')):
            self.assertEqual(decode_recipe_bound_tables(ROOT / 'client', [{'kind': 'audio', 'media': 'music/a.ogg'}]), {})

    def test_a_binding_to_a_table_without_a_pinned_layout_is_refused_before_any_decode(self):
        with patch('native_assets_lib.recipe_bound_tables.decode_table', side_effect=AssertionError('an unpinned table was decoded')), \
                self.assertRaisesRegex(ValueError, 'recipe.json entry 0 field sourceBinding.table binds the hairgrp table, which has no pinned table layout'):
            decode_recipe_bound_tables(ROOT / 'client', checked_recipe_requests([bound_request('hairgrp')], 'recipe.json'))


if __name__ == '__main__':
    unittest.main()
