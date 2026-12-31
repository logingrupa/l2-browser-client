from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))
from native_catalog.table_layouts.all_table_layouts import ALL_TABLE_LAYOUTS
from actors.actor_unit_inventory import conversion_unit_key
from actors.item_conversion import ItemConversionError, ItemSources, arrow_etcitem_entries, conversion_units, grouped_item_entries, model_item_entries
from actors.item_requests import ItemRequestError, build_arrow_etcitem_unit_request, etcitem_model_record_id, item_gap_rows
from actors.item_unit_inventory import ARROW_ETCITEM_IDS, ARROW_ETCITEM_IDS_SOURCE, mesh_texture_compound_selection, weapon_selection
from test_item_requests import (ARROW_ETCITEM_ROWS, ARROW_MESH_AND_TEXTURE_BY_ITEM_ID, REFERENCE_CLIENT, SYNTHETIC_ETCITEMGRP_SHA256, TABLE_IDENTITIES,
                                arrow_census_selections, convertible_census_units, item_sources, synthetic_etcitem_row, synthetic_etcitemgrp,
                                synthetic_weapon_row)

RW10_PROJECTILE_ITEMS_FIXTURE = 'rea-deliveries/20261231-attack-projectile-rw10/projectile-items.json 92b6e562cc14'


class ArrowEtcitemUnitRequestTests(unittest.TestCase):
    def arrow_entries_by_item_id(self, etcitem_rows=ARROW_ETCITEM_ROWS):
        return {item_id: model_item['entries'][0] for item_id, model_item in arrow_etcitem_entries(item_sources([], [], etcitem_rows=etcitem_rows)).items()}

    def test_the_wooden_arrow_row_gives_a_model_request_bound_to_its_etcitemgrp_mesh_texture_pair(self):
        entry = self.arrow_entries_by_item_id()[17]
        self.assertIsNone(entry['reason'])
        request = entry['request']
        self.assertEqual((request['package'], request['object'], request['materials']),
                         ('LineageWeapons', 'wooden_arrow_m00_et', ['0=LineageWeaponsTex.wooden_arrow_t00_et']), RW10_PROJECTILE_ITEMS_FIXTURE)
        self.assertEqual(request['sourceBinding'], {
            'table': 'etcitemgrp', 'sourceSha256': SYNTHETIC_ETCITEMGRP_SHA256,
            'meshPath': ['item', 1, 'mesh_tex_pair', 'var_0_', 'for_mtx_size_1_', 0, 'mtx_mesh_'],
            'texturePath': ['item', 1, 'mesh_tex_pair', 'var_0_', 'for_mtx_size_2_', 0, 'mtx_text_']})
        self.assertNotIn('animation', request)
        self.assertIn(ARROW_ETCITEM_IDS_SOURCE, request['limitations'][1])
        self.assertFalse(any('body part' in limitation for limitation in request['limitations']))

    def test_the_arrow_item_source_cites_rw10b_q8_for_the_grade_path_the_six_units_serve_and_the_own_player_left_hand_branch(self):
        self.assertTrue(ARROW_ETCITEM_IDS_SOURCE.startswith('REA RW-10b q8 23af8b04 (delivery manifest 0951f831): User::GetArrowItemID 0x104818a0 '))
        for cited_claim in ('arrow item 17 at 0x104818ab', 'weapongrp +0x134 at 0x1048190b', 'above 5 at 0x10481911', 'jumps at 0x10481916',
                            'table at 0x10481960', '1341 at 0x1048191d', '1342 at 0x10481924', '1343 at 0x1048192b', '1344 at 0x10481932',
                            '1345 at 0x10481939', 'pawn +0x668 at 0x10481950', 'six units serve the NPC and other-player grade path',
                            'own player branch at 0x104818d0', 'class id of the UserInfo left-hand item',
                            "own player arrow model comes from that item's own row, not from the grade choice of these six",
                            'REA RW-10 q3 635299ae (delivery manifest 151e1fa9): SetAtkArrow 0x10629940'):
            self.assertIn(cited_claim, ARROW_ETCITEM_IDS_SOURCE)
        self.assertEqual(ARROW_ETCITEM_IDS, (17, 1341, 1342, 1343, 1344, 1345))
        for stale_cite in ('925c3f07', 'RW-10 q0', 'pending', 'not yet delivered', '54e82d2d', '90d1f86d', 'RW-10b q0'):
            self.assertNotIn(stale_cite, ARROW_ETCITEM_IDS_SOURCE)

    def test_an_arrow_entry_names_its_etcitem_record_and_no_body_part_race_column_or_served_fields(self):
        entry = self.arrow_entries_by_item_id()[17]
        self.assertEqual((entry['itemId'], entry['recordId'], entry['bodyPart'], entry['raceColumnOrdinal'], entry['servedRecordFields'], entry['unitKind']),
                         (17, 'interlude:item:17:etcitem', None, None, {}, 'etcitem-mesh'))
        self.assertEqual(etcitem_model_record_id(1345), 'interlude:item:1345:etcitem')
        for item_id in (-1, True, 17.0):
            with self.assertRaises(ItemRequestError, msg=repr(item_id)):
                etcitem_model_record_id(item_id)

    def test_the_six_arrow_items_get_arrow_item_id_writes_are_six_units_split_by_texture(self):
        entries = self.arrow_entries_by_item_id()
        self.assertEqual(list(entries), [17, 1341, 1342, 1343, 1344, 1345])
        self.assertEqual({item_id: entry['unitKey'] for item_id, entry in entries.items()},
                         {row['object_id']: conversion_unit_key('etcitem-mesh', mesh_texture_compound_selection(row, 'mesh_tex_pair'))
                          for row in ARROW_ETCITEM_ROWS if row['object_id'] in ARROW_ETCITEM_IDS})
        self.assertEqual(entries[17]['request']['object'], entries[1341]['request']['object'])
        self.assertNotEqual(entries[17]['unitKey'], entries[1341]['unitKey'])
        self.assertEqual(len({entries[item_id]['unitKey'] for item_id in (1342, 1343, 1344)}), 3)
        self.assertEqual(len({entry['unitKey'] for entry in entries.values()}), 6)
        wooden_arrow = ARROW_MESH_AND_TEXTURE_BY_ITEM_ID[17]
        self.assertNotEqual(entries[17]['unitKey'], conversion_unit_key('weapon-mesh', {'meshes': [wooden_arrow[0]], 'textures': [wooden_arrow[1]]}))

    def test_two_meshes_in_an_arrow_mesh_texture_pair_are_a_pairing_gap(self):
        etcitemgrp = synthetic_etcitemgrp([synthetic_etcitem_row(17, ('LineageWeapons.a_et', 'LineageWeapons.b_et'), ('LineageWeaponsTex.a', 'LineageWeaponsTex.b'))])
        self.assertEqual(build_arrow_etcitem_unit_request(etcitemgrp, 0)['reason'], 'mesh-texture-pairing-undecoded:2/2')

    def test_an_arrow_id_missing_or_twice_in_etcitemgrp_is_refused(self):
        for etcitem_rows in (ARROW_ETCITEM_ROWS[:-1], ARROW_ETCITEM_ROWS + ARROW_ETCITEM_ROWS[-1:]):
            with self.subTest(rows=len(etcitem_rows)), self.assertRaisesRegex(ValueError, 'arrow item 1345'):
                self.arrow_entries_by_item_id(etcitem_rows)

    def test_arrow_units_convert_beside_weapon_units_yet_get_no_items_step_gap_row(self):
        sources = item_sources([synthetic_weapon_row(1)], [])
        census = convertible_census_units(('weapon-mesh', weapon_selection(synthetic_weapon_row(1))), *arrow_census_selections())
        grouped_items = grouped_item_entries(sources)
        units = conversion_units(model_item_entries(grouped_items, arrow_etcitem_entries(sources)), census)
        self.assertEqual([(unit['firstItemId'], unit['unitKind'], [entry['recordId'] for entry in unit['entries']]) for unit in units],
                         [(1, 'weapon-mesh', ['interlude:item:1:body-part:7:weapon'])] +
                         [(item_id, 'etcitem-mesh', [f'interlude:item:{item_id}:etcitem']) for item_id in ARROW_ETCITEM_IDS])
        self.assertEqual([row['key'] for row in item_gap_rows(grouped_items, census, {}, TABLE_IDENTITIES)], ['item:1'])

    def test_an_item_with_a_weapon_row_and_an_arrow_row_is_refused(self):
        sources = item_sources([synthetic_weapon_row(17)], [])
        with self.assertRaisesRegex(ItemConversionError, r'items \[17\] have both'):
            model_item_entries(grouped_item_entries(sources), arrow_etcitem_entries(sources))


@unittest.skipUnless((REFERENCE_CLIENT / 'system' / 'etcitemgrp.dat').is_file(), 'E:/Lineage2-client is absent; the arrow cross-check needs it')
class ReferenceClientArrowCrossCheckTests(unittest.TestCase):
    def test_generated_arrow_requests_bind_the_rw10_projectile_item_meshes_and_textures_of_the_decoded_etcitemgrp(self):
        from native_assets_lib.source_table_binding import verify_source_table_binding
        from native_catalog.tables import decode_table
        etcitemgrp = decode_table(REFERENCE_CLIENT, ALL_TABLE_LAYOUTS['etcitemgrp'])
        entries = arrow_etcitem_entries(ItemSources(None, None, None, etcitemgrp, None, None, None))
        for item_id, (mesh, texture) in ARROW_MESH_AND_TEXTURE_BY_ITEM_ID.items():
            request = entries[item_id]['entries'][0]['request']
            self.assertEqual((f'{request["package"]}.{request["object"]}', request['materials']), (mesh, [f'0={texture}']), RW10_PROJECTILE_ITEMS_FIXTURE)
            self.assertEqual(verify_source_table_binding(request, etcitemgrp)['meshReference'], mesh)


if __name__ == '__main__':
    unittest.main()
