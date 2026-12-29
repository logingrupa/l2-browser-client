import hashlib
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from native_catalog.table_layouts.all_table_layouts import ALL_TABLE_LAYOUTS
from actors.actor_unit_inventory import conversion_unit_key
from actors.item_conversion import ItemSources, conversion_units, grouped_item_entries
from actors.item_requests import (ARMOR_COLUMN_MAP_SOURCE, ARMOR_MESH_TYPE_FIELD, TEXTURE_LIST_INDEX_SLOT_LIMITATION, ItemRequestError,
                                  armor_column_mesh_type_and_matrix,
                                  build_armor_unit_requests, build_weapon_unit_request, item_gap_rows, item_model_record_id, ungrouped_item_reason)
from actors.item_unit_inventory import armor_column_selection, weapon_selection
from native_store.converted_model_store_files import (MODEL_RECORD_FIELD_NAMES, converted_model_store_files_and_record, manifest_of_archive,
                                                      read_archive_members)
from native_assets import verify_archive
from native_assets_lib.asset_manifest import ASSET_MANIFEST_VERSION
from native_assets_lib.gltf import json_bytes

REFERENCE_CLIENT = Path('E:/Lineage2-client')
SYNTHETIC_WEAPONGRP_SHA256 = 'e' * 64
SYNTHETIC_ARMORGRP_SHA256 = 'f' * 64
EQUIPMENT_RECIPE_PATH = ROOT / 'recipes' / 'native-equipment.json'
ACTORS_LANE_STORE = ROOT / 'artifacts' / 'lane-store' / 'actors' / 'l2'
SWORD_MESH, SWORD_TEXTURE = 'LineageWeapons.small_sword_m00_wp', 'LineageWeaponsTex.small_sword_t00_wp'
ARMOR_COLUMNS = ('m_HumnFigh', 'm_HumnFigh_add', 'f_HumnFigh', 'f_HumnFigh_add', 'm_DarkElf', 'm_DarkElf_add', 'f_DarkElf', 'f_DarkElf_add',
                 'm_Dorf', 'm_Dorf_add', 'f_Dorf', 'f_Dorf_add', 'm_Elf', 'm_Elf_add', 'f_Elf', 'f_Elf_add', 'm_HumnMyst', 'm_HumnMyst_add',
                 'f_HumnMyst', 'f_HumnMyst_add', 'm_OrcFigh', 'm_OrcFigh_add', 'f_OrcFigh', 'f_OrcFigh_add', 'm_OrcMage', 'm_OrcMage_add',
                 'f_OrcMage', 'f_OrcMage_add', 'Unknown_MT', 'NPC', 'AAC')
GOLDEN_PACKAGES = ROOT / 'tests' / 'fixtures' / 'golden'
EQ2_STATIC_FIXTURE = 'rea-in/20261227-equipment-eq2/eq2-static.jsonl e22191591d2c'
TABLE_IDENTITIES = {table: {'path': f'system/{table}.dat', 'sha256': character * 64}
                    for table, character in (('weapongrp', 'e'), ('armorgrp', 'f'), ('itemname-e', 'a'), ('etcitemgrp', 'b'))}


def synthetic_weapon_row(object_id, meshes=(SWORD_MESH,), textures=(SWORD_TEXTURE,), body_part=7):
    return {'object_id': object_id, 'body_part': body_part, 'wp_mesh': {'wp_mesh': len(meshes), 'mesh_0_': [{'mesh0': mesh} for mesh in meshes]},
            'texture': [{'texture0': texture} for texture in textures]}


def synthetic_weapongrp(rows):
    return {'source': 'system/weapongrp.dat', 'sourceSha256': SYNTHETIC_WEAPONGRP_SHA256, 'data': {'item': rows}}


def armor_cell(element, primary_mesh, primary_texture, add_mesh=None, add_texture=None):
    return {'element': element, 'primaryMesh': primary_mesh, 'primaryTexture': primary_texture, 'addMesh': add_mesh, 'addTexture': add_texture}


def armor_mesh_type_of_ordinal(entries, ordinal):
    return entries[ordinal]['servedRecordFields'][ARMOR_MESH_TYPE_FIELD]


def armor_column(meshes, textures):
    return {'var_0_': {'mtx_size_1_': len(meshes), 'for_mtx_size_1_': [{'mtx_mesh_': mesh} for mesh in meshes],
                       'mtx_size_2_': len(textures), 'for_mtx_size_2_': [{'mtx_text_': texture} for texture in textures]}}


def synthetic_armor_row(object_id, columns, body_part=10):
    return {'object_id': object_id, 'body_part': body_part, **{name: armor_column(*columns.get(name, ((), ()))) for name in ARMOR_COLUMNS}}


def synthetic_armorgrp(rows):
    return {'source': 'system/armorgrp.dat', 'sourceSha256': SYNTHETIC_ARMORGRP_SHA256, 'data': {'item': rows}}


def item_sources(weapon_rows, armor_rows, itemname_ids=(), etcitem_ids=()):
    return ItemSources(synthetic_weapongrp(weapon_rows), synthetic_armorgrp(armor_rows), list(ARMOR_COLUMNS), list(itemname_ids),
                       frozenset(etcitem_ids), TABLE_IDENTITIES)


def convertible_census_units(*selections_by_kind):
    return {conversion_unit_key(kind, selection): {'key': conversion_unit_key(kind, selection), 'status': 'convertible', 'reason': None}
            for kind, selection in selections_by_kind}


class WeaponUnitRequestTracerTests(unittest.TestCase):
    def test_one_mesh_and_one_texture_give_one_request_shaped_like_the_reviewed_item_one_binding(self):
        entry = build_weapon_unit_request(synthetic_weapongrp([synthetic_weapon_row(1)]), 0)
        self.assertIsNone(entry['reason'])
        self.assertEqual(entry['recordId'], 'interlude:item:1:body-part:7:weapon')
        request = entry['request']
        self.assertEqual((request['package'], request['object']), ('LineageWeapons', 'small_sword_m00_wp'))
        self.assertEqual(request['materials'], [f'0={SWORD_TEXTURE}'])
        self.assertEqual(request['sourceBinding'], {'table': 'weapongrp', 'sourceSha256': SYNTHETIC_WEAPONGRP_SHA256,
                                                    'meshPath': ['item', 0, 'wp_mesh', 'mesh_0_', 0, 'mesh0'],
                                                    'texturePath': ['item', 0, 'texture', 0, 'texture0']})
        self.assertNotIn('animation', request)

    def test_item_model_record_ids_name_the_item_the_body_part_and_the_unit_kind(self):
        self.assertEqual(item_model_record_id(1, 7, 'weapon'), 'interlude:item:1:body-part:7:weapon')
        self.assertEqual(item_model_record_id(22, 10, 'armor', 0), 'interlude:item:22:body-part:10:armor:0')
        for arguments in ((1, 7, 'weapon', 0), (22, 10, 'armor'), (1, 7, 'shield'), (-1, 7, 'weapon'), (1, True, 'weapon'), (1, 7.0, 'weapon')):
            with self.assertRaises(ItemRequestError, msg=repr(arguments)):
                item_model_record_id(*arguments)

    def test_one_mesh_with_two_textures_binds_each_texture_list_index_to_its_material_slot(self):
        entry = build_weapon_unit_request(synthetic_weapongrp([synthetic_weapon_row(3, textures=('Tex.a', 'Tex.b'))]), 0)
        self.assertEqual(entry['request']['materials'], ['0=Tex.a', '1=Tex.b'])
        self.assertEqual(entry['request']['sourceBinding']['slotBindings'], [
            {'slot': 0, 'texturePath': ['item', 0, 'texture', 0, 'texture0']}, {'slot': 1, 'texturePath': ['item', 0, 'texture', 1, 'texture0']}])


class ArmorUnitRequestTests(unittest.TestCase):
    def test_one_unit_per_non_empty_race_column_in_source_order_and_an_empty_column_names_its_ordinal(self):
        row = synthetic_armor_row(22, {'m_HumnFigh': (('Fighter.MFighter_m001_u',), ('MFighter.MFighter_m001_t04_u',)),
                                       'm_DarkElf': (('Fighter.MDarkElf_m001_u',), ('MDarkElf.MDarkElf_m001_t01_u',))})
        entries = build_armor_unit_requests(synthetic_armorgrp([row]), 0, ARMOR_COLUMNS)
        self.assertEqual([(entry['raceColumnOrdinal'], entry['raceColumn'], entry['reason']) for entry in entries[:5:2]],
                         [(0, 'm_HumnFigh', None), (2, 'f_HumnFigh', 'no-mesh-in-row'), (4, 'm_DarkElf', None)])
        self.assertEqual(len(entries), len(ARMOR_COLUMNS))
        self.assertIsNone(entries[2]['unitKey'])
        self.assertEqual(entries[0]['recordId'], 'interlude:item:22:body-part:10:armor:0')
        self.assertEqual(entries[4]['request']['sourceBinding'], {
            'table': 'armorgrp', 'sourceSha256': SYNTHETIC_ARMORGRP_SHA256,
            'meshPath': ['item', 0, 'm_DarkElf', 'var_0_', 'for_mtx_size_1_', 0, 'mtx_mesh_'],
            'texturePath': ['item', 0, 'm_DarkElf', 'var_0_', 'for_mtx_size_2_', 0, 'mtx_text_']})
        self.assertEqual(entries[0]['unitKey'], conversion_unit_key('armor-mesh', armor_column_selection(row, 'm_HumnFigh')))

    def test_two_meshes_in_a_column_are_a_pairing_gap_instead_of_a_chosen_pairing(self):
        row = synthetic_armor_row(26, {'m_HumnFigh': (('Fighter.A_l', 'Fighter.A_g'), ('MFighter.A_t_l', 'MFighter.A_t_g'))})
        self.assertEqual(build_armor_unit_requests(synthetic_armorgrp([row]), 0, ARMOR_COLUMNS)[0]['reason'], 'mesh-texture-pairing-undecoded:2/2')

    def test_a_single_mesh_at_element_q_binds_only_the_texture_of_element_q_as_its_one_texture(self):
        row = synthetic_armor_row(6408, {'f_HumnFigh_add': (('', 'Fighter.F_l_ad00', '', ''), ('', 'F.t_l_ad00', '', '')),
                                         'f_HumnMyst': (('Fighter.M_u', ''), ('M.t_u', 'M.t_u'))}, body_part=16)
        entries = build_armor_unit_requests(synthetic_armorgrp([row]), 0, ARMOR_COLUMNS)
        add_request, primary_request = entries[3]['request'], entries[18]['request']
        self.assertEqual((add_request['object'], add_request['materials']), ('F_l_ad00', ['0=F.t_l_ad00']))
        self.assertEqual(add_request['sourceBinding'], {
            'table': 'armorgrp', 'sourceSha256': SYNTHETIC_ARMORGRP_SHA256,
            'meshPath': ['item', 0, 'f_HumnFigh_add', 'var_0_', 'for_mtx_size_1_', 1, 'mtx_mesh_'],
            'texturePath': ['item', 0, 'f_HumnFigh_add', 'var_0_', 'for_mtx_size_2_', 1, 'mtx_text_']})
        self.assertEqual(primary_request['materials'], ['0=M.t_u'])
        self.assertEqual(primary_request['sourceBinding']['texturePath'], ['item', 0, 'f_HumnMyst', 'var_0_', 'for_mtx_size_2_', 0, 'mtx_text_'])
        for request in (add_request, primary_request):
            self.assertNotIn('slotBindings', request['sourceBinding'])
            self.assertNotIn(TEXTURE_LIST_INDEX_SLOT_LIMITATION, request['limitations'])

    def test_a_single_mesh_whose_element_has_no_texture_entry_is_a_pairing_gap(self):
        row = synthetic_armor_row(61, {'m_HumnFigh': (('', 'Fighter.A_l'), ('MFighter.A_t_u',))})
        self.assertEqual(build_armor_unit_requests(synthetic_armorgrp([row]), 0, ARMOR_COLUMNS)[0]['reason'], 'mesh-texture-pairing-undecoded:1/1')


class ArmorMeshTypeColumnMapTests(unittest.TestCase):
    def test_columns_pair_as_primary_and_add_of_mesh_types_zero_to_fourteen_and_column_thirty_is_the_npc_matrix(self):
        self.assertEqual([armor_column_mesh_type_and_matrix(ordinal) for ordinal in (0, 1, 2, 3, 10, 27, 28, 29, 30)],
                         [(0, 'primary'), (0, 'add'), (1, 'primary'), (1, 'add'), (5, 'primary'), (13, 'add'), (14, 'primary'), (14, 'add'),
                          (None, 'npc')])

    def test_a_schema_without_exactly_thirty_one_mesh_and_texture_columns_is_refused(self):
        armorgrp = synthetic_armorgrp([synthetic_armor_row(22, {})])
        for columns in (ARMOR_COLUMNS[:30], ARMOR_COLUMNS + ('Extra_MT',)):
            with self.assertRaises(ItemRequestError, msg=len(columns)):
                build_armor_unit_requests(armorgrp, 0, columns)

    def test_both_records_of_a_mesh_type_carry_its_primary_and_add_cells_and_an_empty_add_cell_is_no_mesh(self):
        row = synthetic_armor_row(22, {'m_HumnFigh': (('Fighter.MFighter_m001_u',), ('MFighter.MFighter_m001_t04_u',)),
                                       'm_HumnFigh_add': (('',), ('',))})
        entries = build_armor_unit_requests(synthetic_armorgrp([row]), 0, ARMOR_COLUMNS)
        cells = [armor_cell(0, 'Fighter.MFighter_m001_u', 'MFighter.MFighter_m001_t04_u')]
        self.assertEqual(armor_mesh_type_of_ordinal(entries, 0), {'meshType': 0, 'matrix': 'primary', 'cells': cells, 'source': ARMOR_COLUMN_MAP_SOURCE})
        self.assertEqual(armor_mesh_type_of_ordinal(entries, 1), {'meshType': 0, 'matrix': 'add', 'cells': cells, 'source': ARMOR_COLUMN_MAP_SOURCE})
        self.assertIn('c9d2fdc5', ARMOR_COLUMN_MAP_SOURCE)

    def test_element_q_pairs_mesh_q_with_texture_q_and_a_missing_element_is_no_mesh(self):
        row = synthetic_armor_row(60, {'f_HumnFigh': (('Fighter.F_u', 'Fighter.F_l'), ('F.t_u', 'F.t_l')),
                                       'f_HumnFigh_add': (('', 'Fighter.F_l_ad00'), ('', 'F.t_l_ad00'))}, body_part=15)
        mesh_type = armor_mesh_type_of_ordinal(build_armor_unit_requests(synthetic_armorgrp([row]), 0, ARMOR_COLUMNS), 2)
        self.assertEqual(mesh_type['cells'], [armor_cell(0, 'Fighter.F_u', 'F.t_u'), armor_cell(1, 'Fighter.F_l', 'F.t_l', 'Fighter.F_l_ad00', 'F.t_l_ad00')])
        one_texture_more = synthetic_armor_row(55, {'m_OrcMage': (('Shaman.M_u',), ('M.t_u', 'M.t_extra'))})
        self.assertEqual(armor_mesh_type_of_ordinal(build_armor_unit_requests(synthetic_armorgrp([one_texture_more]), 0, ARMOR_COLUMNS), 24)['cells'],
                         [armor_cell(0, 'Shaman.M_u', 'M.t_u'), armor_cell(1, None, 'M.t_extra')])

    def test_an_empty_cell_stays_no_mesh_instead_of_retrying_the_female_dwarf_mesh_type(self):
        row = synthetic_armor_row(23, {'f_Dorf': (('Dwarf.FDwarf_u',), ('FDwarf.t_u',))})
        entries = build_armor_unit_requests(synthetic_armorgrp([row]), 0, ARMOR_COLUMNS)
        self.assertEqual(armor_mesh_type_of_ordinal(entries, 0)['cells'], [])
        self.assertEqual(armor_mesh_type_of_ordinal(entries, 10)['cells'], [armor_cell(0, 'Dwarf.FDwarf_u', 'FDwarf.t_u')])

    def test_the_npc_column_names_no_mesh_type_and_carries_no_mesh_type_cells(self):
        row = synthetic_armor_row(24, {'AAC': (('NpcArmor.a_u',), ('NpcArmorTex.a_t',))})
        self.assertEqual(armor_mesh_type_of_ordinal(build_armor_unit_requests(synthetic_armorgrp([row]), 0, ARMOR_COLUMNS), 30),
                         {'meshType': None, 'matrix': 'npc', 'cells': None, 'source': ARMOR_COLUMN_MAP_SOURCE})

    def test_a_weapon_entry_serves_no_extra_record_fields(self):
        self.assertEqual(build_weapon_unit_request(synthetic_weapongrp([synthetic_weapon_row(1)]), 0)['servedRecordFields'], {})


class ItemEdgeTests(unittest.TestCase):
    def test_an_item_without_a_weapon_or_armor_row_is_an_etcitem_gap_or_an_ungrouped_gap(self):
        self.assertEqual(ungrouped_item_reason(57, {57}), 'etcitem-presentation-unplanned')
        self.assertEqual(ungrouped_item_reason(58, {57}), 'item-group-row-absent')

    def test_an_empty_weapon_mesh_is_no_mesh_in_row_without_a_unit(self):
        entry = build_weapon_unit_request(synthetic_weapongrp([synthetic_weapon_row(5, meshes=('',), textures=('',))]), 0)
        self.assertEqual((entry['reason'], entry['unitKey'], entry['request']), ('no-mesh-in-row', None, None))
        rows = item_gap_rows(grouped_item_entries(item_sources([synthetic_weapon_row(5, meshes=('',), textures=('',))], [])), {}, {},
                             TABLE_IDENTITIES)
        self.assertEqual([(row['key'], row['status'], row['reason']) for row in rows], [('item:5', 'gap', 'no-mesh-in-row')])

    def test_three_items_sharing_one_mesh_and_texture_share_one_unit_and_keep_three_record_ids(self):
        sources = item_sources([synthetic_weapon_row(2), synthetic_weapon_row(3), synthetic_weapon_row(4)], [])
        census = convertible_census_units(('weapon-mesh', weapon_selection(synthetic_weapon_row(2))))
        units = conversion_units(grouped_item_entries(sources), census)
        self.assertEqual(len(units), 1)
        self.assertEqual([entry['recordId'] for entry in units[0]['entries']],
                         [f'interlude:item:{item_id}:body-part:7:weapon' for item_id in (2, 3, 4)])
        self.assertEqual(units[0]['request']['sourceBinding']['meshPath'][:2], ['item', 0])

    def test_a_bare_reference_is_an_actor_default_gap_never_a_package_fallback(self):
        bare_mesh = build_weapon_unit_request(synthetic_weapongrp([synthetic_weapon_row(6, meshes=('small_sword_m00_wp',))]), 0)
        bare_texture = build_weapon_unit_request(synthetic_weapongrp([synthetic_weapon_row(6, textures=('small_sword_t00_wp',))]), 0)
        self.assertEqual((bare_mesh['reason'], bare_texture['reason']), ('actor-default-unresolved:mesh0', 'actor-default-unresolved:texture0'))
        quoted = build_weapon_unit_request(synthetic_weapongrp([synthetic_weapon_row(241, meshes=("LineageWeapons.knife_o'_silenus_m00_wp",))]), 0)
        self.assertIsNone(quoted['reason'])

    def test_units_follow_ascending_item_ids_with_race_columns_in_source_order_and_reruns_are_byte_identical(self):
        armor = synthetic_armor_row(22, {'m_DarkElf': (('Fighter.B_u',), ('T.b',)), 'm_HumnFigh': (('Fighter.A_u',), ('T.a',))})
        weapons = [synthetic_weapon_row(1), synthetic_weapon_row(30, meshes=('LineageWeapons.long_m00_wp',), textures=('LineageWeaponsTex.long_t00_wp',))]
        sources = item_sources(weapons, [armor])
        census = convertible_census_units(*[(entry['unitKind'], selection) for entry, selection in (
            (build_weapon_unit_request(sources.weapongrp, index), weapon_selection(row)) for index, row in enumerate(weapons))],
            *[('armor-mesh', armor_column_selection(armor, column)) for column in ('m_HumnFigh', 'm_DarkElf')])
        units = conversion_units(grouped_item_entries(sources), census)
        self.assertEqual([(unit['firstItemId'], unit['entries'][0]['raceColumnOrdinal']) for unit in units], [(1, None), (22, 0), (22, 4), (30, None)])
        first = json.dumps([unit['request'] for unit in units], sort_keys=True)
        self.assertEqual(json.dumps([unit['request'] for unit in conversion_units(grouped_item_entries(sources), census)], sort_keys=True), first)

    def test_a_converted_item_row_is_the_equipment_slot_meaning_gap_until_a_decoded_meaning_exists(self):
        sources = item_sources([synthetic_weapon_row(1)], [])
        unit_key = conversion_unit_key('weapon-mesh', weapon_selection(synthetic_weapon_row(1)))
        census = convertible_census_units(('weapon-mesh', weapon_selection(synthetic_weapon_row(1))))
        pending, converted = (item_gap_rows(grouped_item_entries(sources), census, outcomes, TABLE_IDENTITIES)[0]
                              for outcomes in ({}, {unit_key: {'status': 'pass', 'reason': None}}))
        self.assertEqual((pending['status'], pending['reason']), ('pending', 'conversion-pending'))
        self.assertEqual((converted['status'], converted['reason'], converted['step']), ('gap', 'equipment-slot-meaning-undecoded:7', 'items'))

    def test_a_census_gap_unit_gives_the_item_its_census_reason_and_no_conversion_unit(self):
        sources = item_sources([synthetic_weapon_row(1)], [])
        unit_key = conversion_unit_key('weapon-mesh', weapon_selection(synthetic_weapon_row(1)))
        census = {unit_key: {'key': unit_key, 'status': 'gap', 'reason': 'skeletal-licensee-unsupported:123/31'}}
        self.assertEqual(conversion_units(grouped_item_entries(sources), census), [])
        self.assertEqual(item_gap_rows(grouped_item_entries(sources), census, {}, TABLE_IDENTITIES)[0]['reason'], 'skeletal-licensee-unsupported:123/31')


@unittest.skipUnless((REFERENCE_CLIENT / 'system' / 'armorgrp.dat').is_file(), 'E:/Lineage2-client is absent; the armor mesh type cross-checks need it')
class ReferenceClientArmorMeshTypeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from actors.item_unit_inventory import armorgrp_mtx_column_names
        from native_catalog.tables import decode_table
        cls.armorgrp = decode_table(REFERENCE_CLIENT, ALL_TABLE_LAYOUTS['armorgrp'])
        cls.columns = armorgrp_mtx_column_names(cls.armorgrp)

    def entries_of_item(self, item_id):
        rows = self.armorgrp['data']['item']
        row_index = next(index for index, row in enumerate(rows) if row['object_id'] == item_id)
        return rows[row_index]['body_part'], build_armor_unit_requests(self.armorgrp, row_index, self.columns)

    def test_the_schema_declares_the_thirty_one_columns_in_the_eq2_q6_file_order(self):
        self.assertEqual(tuple(self.columns), ARMOR_COLUMNS)

    def test_item_twenty_two_chest_matches_the_eq2_q6_male_and_female_fighter_cells_with_empty_add_cells(self):
        body_part, entries = self.entries_of_item(22)
        self.assertEqual(body_part, 10)
        self.assertEqual(armor_mesh_type_of_ordinal(entries, 0), {'meshType': 0, 'matrix': 'primary', 'source': ARMOR_COLUMN_MAP_SOURCE,
                                                                  'cells': [armor_cell(0, 'Fighter.MFighter_m001_u', 'MFighter.MFighter_m001_t04_u')]})
        self.assertEqual(armor_mesh_type_of_ordinal(entries, 2), {'meshType': 1, 'matrix': 'primary', 'source': ARMOR_COLUMN_MAP_SOURCE,
                                                                  'cells': [armor_cell(0, 'Fighter.FFighter_m001_u', 'FFighter.FFighter_m001_t04_u')]})

    def test_onepiece_item_sixty_serves_the_chest_at_element_zero_and_the_legs_at_element_one_as_the_eq2_static_fixture_reads(self):
        body_part, entries = self.entries_of_item(60)
        self.assertEqual(body_part, 15, EQ2_STATIC_FIXTURE)
        self.assertEqual(armor_mesh_type_of_ordinal(entries, 0)['cells'], [
            armor_cell(0, 'Fighter.MFighter_m003_u', 'mfighter.mfighter_m003_t61_u'), armor_cell(1, 'Fighter.MFighter_m003_l', 'MFighter.MFighter_m003_t61_l')])
        self.assertEqual(armor_mesh_type_of_ordinal(entries, 2)['cells'], [
            armor_cell(0, 'Fighter.FFighter_m008_u', 'FFighter.FFighter_m008_t61_u'), armor_cell(1, 'Fighter.FFighter_m008_l', 'FFighter.FFighter_m008_t61_l')])

    def test_alldress_item_6408_serves_chest_legs_gloves_and_boots_at_elements_zero_to_three_with_the_female_legs_add(self):
        body_part, entries = self.entries_of_item(6408)
        self.assertEqual(body_part, 16, EQ2_STATIC_FIXTURE)
        self.assertEqual(armor_mesh_type_of_ordinal(entries, 3)['cells'], [
            armor_cell(0, 'Fighter.FFighter_m013_u', 'FFighter.FFighter_m013_t2000_u'),
            armor_cell(1, 'Fighter.FFighter_m013_l', 'FFighter.FFighter_m013_t2000_l', 'Fighter.FFighter_m013_l_ad00', 'FFighter.FFighter_m013_t2000_l_ad00'),
            armor_cell(2, 'Fighter.FFighter_m013_g', 'FFighter.FFighter_m013_t2000_g'),
            armor_cell(3, 'Fighter.FFighter_m013_b', 'FFighter.FFighter_m013_t2000_b')])
        self.assertEqual([cell['addMesh'] for cell in armor_mesh_type_of_ordinal(entries, 0)['cells']], [None] * 4)

    def test_alldress_item_6408_female_fighter_add_unit_binds_its_legs_add_mesh_to_the_element_one_texture_only(self):
        _, entries = self.entries_of_item(6408)
        row_index = next(index for index, row in enumerate(self.armorgrp['data']['item']) if row['object_id'] == 6408)
        entry = entries[3]
        self.assertEqual((entry['raceColumn'], entry['reason']), ('f_HumnFigh_add', None), EQ2_STATIC_FIXTURE)
        request = entry['request']
        self.assertEqual((request['package'], request['object'], request['materials']),
                         ('Fighter', 'FFighter_m013_l_ad00', ['0=FFighter.FFighter_m013_t2000_l_ad00']))
        self.assertEqual(request['sourceBinding'], {
            'table': 'armorgrp', 'sourceSha256': self.armorgrp['sourceSha256'],
            'meshPath': ['item', row_index, 'f_HumnFigh_add', 'var_0_', 'for_mtx_size_1_', 1, 'mtx_mesh_'],
            'texturePath': ['item', row_index, 'f_HumnFigh_add', 'var_0_', 'for_mtx_size_2_', 1, 'mtx_text_']})

    def test_every_row_reads_under_the_column_map_and_the_largest_element_count_is_the_eq2_q6_four(self):
        rows = self.armorgrp['data']['item']
        cell_counts = [len(armor_mesh_type_of_ordinal(build_armor_unit_requests(self.armorgrp, index, self.columns), ordinal)['cells'])
                       for index in range(len(rows)) for ordinal in range(0, 30, 2)]
        self.assertEqual((len(rows), max(cell_counts)), (1014, 4))


@unittest.skipUnless((REFERENCE_CLIENT / 'system' / 'weapongrp.dat').is_file(), 'E:/Lineage2-client is absent; the item cross-checks need it')
class ReferenceClientItemCrossCheckTests(unittest.TestCase):
    def recipe(self, name):
        return next(entry for entry in json.loads(EQUIPMENT_RECIPE_PATH.read_text(encoding='utf-8')) if entry['name'] == name)

    def test_generated_item_one_request_equals_the_reviewed_small_sword_recipe(self):
        from native_catalog.tables import decode_table
        weapongrp = decode_table(REFERENCE_CLIENT, ALL_TABLE_LAYOUTS['weapongrp'])
        row_index = next(index for index, row in enumerate(weapongrp['data']['item']) if row['object_id'] == 1)
        request = build_weapon_unit_request(weapongrp, row_index)['request']
        recipe = self.recipe('Native-Small-Sword-ClassID1')
        for field in ('package', 'object', 'materials', 'sourceBinding'):
            self.assertEqual(request[field], recipe[field], field)

    def test_generated_item_twenty_two_male_fighter_column_equals_the_reviewed_leather_shirt_recipe(self):
        from actors.item_unit_inventory import armorgrp_mtx_column_names
        from native_catalog.tables import decode_table
        armorgrp = decode_table(REFERENCE_CLIENT, ALL_TABLE_LAYOUTS['armorgrp'])
        row_index = next(index for index, row in enumerate(armorgrp['data']['item']) if row['object_id'] == 22)
        entry = build_armor_unit_requests(armorgrp, row_index, armorgrp_mtx_column_names(armorgrp))[0]
        recipe = self.recipe('MFighter-Leather-Shirt-ClassID22')
        self.assertEqual(entry['raceColumn'], 'm_HumnFigh')
        for field in ('package', 'object', 'materials', 'sourceBinding'):
            self.assertEqual(entry['request'][field], recipe[field], field)


def asset_manifest_version_of_archive(archive_path):
    return read_archive_members(archive_path, archive_path.read_bytes(), manifest_of_archive)['schemaVersion']


def sealed_before_the_current_model_record_contract_reason(archive_path):
    sealed_version = asset_manifest_version_of_archive(archive_path)
    if sealed_version >= ASSET_MANIFEST_VERSION:
        return None
    return f'sealed before the plan 74 model record contract (asset.json schemaVersion {sealed_version}); clears with the reseal'


class ConvertedItemPackageTests(unittest.TestCase):
    store_root = ACTORS_LANE_STORE

    def test_every_converted_item_package_keeps_every_listed_file_and_its_record_adds_no_socket_or_attachment_data(self):
        catalog_path = self.store_root / 'catalog.json'
        if not catalog_path.is_file():
            self.skipTest('the actors lane store has no catalog; run convert_actors.py --item 1 first')
        models = json.loads(catalog_path.read_bytes())['models']
        item_records = [record for record in models if record['id'].startswith('interlude:item:')]
        if not item_records:
            self.skipTest('no item model record is converted in the actors lane store')
        for record in item_records:
            with self.subTest(record['id']):
                archive_path = self.store_root / record['archive'].removeprefix('/l2/')
                verify_archive(archive_path)
                sealed_before_reason = sealed_before_the_current_model_record_contract_reason(archive_path)
                if sealed_before_reason:
                    self.skipTest(sealed_before_reason)
                served_fields = {ARMOR_MESH_TYPE_FIELD} if ':armor:' in record['id'] else set()
                self.assertEqual(set(record) - served_fields, MODEL_RECORD_FIELD_NAMES)
                _, rebuilt = converted_model_store_files_and_record(record['id'], archive_path)
                self.assertEqual(rebuilt, {field: value for field, value in record.items() if field not in served_fields})


class ConvertedItemPackagePremiseTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.store_root = Path(temporary_directory.name)

    def stored_golden_archive(self, golden_package_name):
        archive_bytes = (GOLDEN_PACKAGES / golden_package_name).read_bytes()
        archive_path = self.store_root / hashlib.sha256(archive_bytes).hexdigest() / 'asset.l2asset'
        archive_path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(GOLDEN_PACKAGES / golden_package_name, archive_path)
        return archive_path

    def current_contract_record(self, record_id, golden_package_name):
        return converted_model_store_files_and_record(record_id, self.stored_golden_archive(golden_package_name))[1]

    def item_package_check_result(self, records):
        (self.store_root / 'catalog.json').write_bytes(json_bytes({'models': records}))
        check = ConvertedItemPackageTests('test_every_converted_item_package_keeps_every_listed_file_and_its_record_adds_no_socket_or_attachment_data')
        check.store_root = self.store_root
        result = unittest.TestResult()
        check.run(result)
        return result

    def test_a_current_contract_record_passes(self):
        result = self.item_package_check_result([self.current_contract_record('interlude:item:1:body-part:7:weapon', 'model-v3.l2asset')])
        self.assertEqual((result.testsRun, result.failures, result.errors, result.skipped), (1, [], [], []))

    def test_a_current_contract_record_still_carrying_model_fails(self):
        record = self.current_contract_record('interlude:item:1:body-part:7:weapon', 'model-v3.l2asset')
        result = self.item_package_check_result([{**record, 'model': '/l2/model.glb', 'modelSha256': 'a' * 64}])
        self.assertEqual(len(result.failures), 1)
        self.assertIn('interlude:item:1:body-part:7:weapon', str(result.failures[0][0]))
        self.assertEqual(result.skipped, [])

    def test_a_record_sealed_before_the_current_contract_is_skipped_by_name_while_a_resealed_record_is_still_checked(self):
        resealed = self.current_contract_record('interlude:item:1:body-part:7:weapon', 'model-v3.l2asset')
        sealed_before = self.current_contract_record('interlude:item:2:body-part:7:weapon', 'model-v1.l2asset')
        result = self.item_package_check_result([resealed, {**sealed_before, 'model': '/l2/model.glb', 'modelSha256': 'a' * 64}])
        self.assertEqual((result.failures, result.errors, len(result.skipped)), ([], [], 1))
        skipped_subtest, skip_reason = result.skipped[0]
        self.assertIn('interlude:item:2:body-part:7:weapon', str(skipped_subtest))
        self.assertEqual(skip_reason, 'sealed before the plan 74 model record contract (asset.json schemaVersion 1); clears with the reseal')


if __name__ == '__main__':
    unittest.main()
