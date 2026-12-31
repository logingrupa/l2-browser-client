import xml.etree.ElementTree as ElementTree

from actors.actor_unit_inventory import (ARMOR_MESH_UNIT_KIND, NO_MESH_IN_ROW_REASON, WEAPON_MESH_UNIT_KIND, ActorUnitInventoryError, census_row,
                                         conversion_unit, conversion_unit_key, decoded_table_identity, decoded_table_rows, first_gap_reason,
                                         mesh_and_texture_gap_reason, non_empty_values)
from native_catalog.tables import SCHEMA_ROOT, checked_bytes

ITEM_PART_NAME = 'items'
MESH_TEXTURE_COMPOUND_READER = 'MTX'
ETCITEM_MESH_UNIT_KIND = 'etcitem-mesh'
ETCITEM_MESH_TEXTURE_COLUMN = 'mesh_tex_pair'
ARROW_ETCITEM_IDS = (17, 1341, 1342, 1343, 1344, 1345)
ARROW_ETCITEM_IDS_SOURCE = ('REA RW-10b q8 23af8b04 (delivery manifest 0951f831): User::GetArrowItemID 0x104818a0 starts with arrow item 17 '
                            'at 0x104818ab; for an NPC or another player it reads the bow grade from weapongrp +0x134 at 0x1048190b, keeps 17 '
                            'for a grade above 5 at 0x10481911 and jumps at 0x10481916 through the table at 0x10481960, where grade 0 keeps '
                            '17 and grades 1 to 5 load 1341 at 0x1048191d, 1342 at 0x10481924, 1343 at 0x1048192b, 1344 at 0x10481932 and '
                            '1345 at 0x10481939, then stores the arrow to pawn +0x668 at 0x10481950; so these six units serve the NPC and '
                            'other-player grade path. The own player branch at 0x104818d0 ignores the grade and takes the class id of the '
                            'UserInfo left-hand item, or 17 when that item is unknown, so the own player arrow model comes from that item\'s '
                            'own row, not from the grade choice of these six. '
                            'REA RW-10 q3 635299ae (delivery manifest 151e1fa9): SetAtkArrow 0x10629940 replaces the NArrow mesh and texture '
                            'with the mesh_tex_pair of that etcitemgrp row')


def armorgrp_mtx_column_names(armorgrp):
    schema = armorgrp['schema']
    layouts = [layout for layout in ElementTree.fromstring(checked_bytes(SCHEMA_ROOT / schema['file'], schema['sha256']))
               if layout.get('pattern') == schema['layout']]
    if len(layouts) != 1:
        raise ActorUnitInventoryError(f'armorgrp schema {schema["file"]} has no single {schema["layout"]} layout')
    columns = [node.get('name') for node in layouts[0].iter('node') if node.get('reader') == MESH_TEXTURE_COMPOUND_READER]
    if not columns:
        raise ActorUnitInventoryError(f'armorgrp layout {schema["layout"]} declares no {MESH_TEXTURE_COMPOUND_READER} column')
    return columns


def weapon_selection(weapon):
    return {'meshes': [slot['mesh0'] for slot in weapon['wp_mesh']['mesh_0_']],
            'textures': [slot['texture0'] for slot in weapon['texture']]}


def mesh_texture_compound_selection(item_row, column):
    if column not in item_row:
        raise ActorUnitInventoryError(f'item group row {item_row["object_id"]} has no decoded column {column}')
    compound = item_row[column]['var_0_']
    return {'column': column, 'meshes': [slot['mtx_mesh_'] for slot in compound['for_mtx_size_1_']],
            'textures': [slot['mtx_text_'] for slot in compound['for_mtx_size_2_']]}


def item_mesh_unit(units_by_key, unit_kind, selection, package_census, table_identity):
    unit_key = conversion_unit_key(unit_kind, selection)
    if unit_key not in units_by_key:
        first_mesh = non_empty_values(selection['meshes'])[0]
        units_by_key[unit_key] = conversion_unit(
            unit_key, ITEM_PART_NAME, unit_kind, mesh_and_texture_gap_reason(selection['meshes'], selection['textures'], package_census),
            package_census.mesh_source_identity(first_mesh) or table_identity, selection)
    return units_by_key[unit_key]


def arrow_etcitem_row_indices(etcitemgrp):
    row_indices_by_item_id = {item_id: [] for item_id in ARROW_ETCITEM_IDS}
    for row_index, row in enumerate(decoded_table_rows(etcitemgrp)):
        if row['object_id'] in row_indices_by_item_id:
            row_indices_by_item_id[row['object_id']].append(row_index)
    for item_id, row_indices in row_indices_by_item_id.items():
        if len(row_indices) != 1:
            raise ActorUnitInventoryError(f'{etcitemgrp["source"]} holds {len(row_indices)} rows of arrow item {item_id} where '
                                          f'{ARROW_ETCITEM_IDS_SOURCE} reads one')
    return {item_id: row_indices[0] for item_id, row_indices in row_indices_by_item_id.items()}


def item_row(object_id, row_units, table_identity):
    reason = first_gap_reason(unit['reason'] for unit in row_units) if row_units else NO_MESH_IN_ROW_REASON
    return census_row(f'item:{object_id}', ITEM_PART_NAME, reason, table_identity)


def add_arrow_etcitem_units(units_by_key, etcitemgrp, package_census):
    etcitem_identity, etcitem_rows = decoded_table_identity(etcitemgrp), decoded_table_rows(etcitemgrp)
    for item_id, row_index in arrow_etcitem_row_indices(etcitemgrp).items():
        selection = mesh_texture_compound_selection(etcitem_rows[row_index], ETCITEM_MESH_TEXTURE_COLUMN)
        if not non_empty_values(selection['meshes']):
            raise ActorUnitInventoryError(f'{etcitemgrp["source"]} arrow item {item_id} names no {ETCITEM_MESH_TEXTURE_COLUMN} mesh where '
                                          f'{ARROW_ETCITEM_IDS_SOURCE} reads one')
        item_mesh_unit(units_by_key, ETCITEM_MESH_UNIT_KIND, selection, package_census, etcitem_identity)


def item_units_and_rows(weapongrp, armorgrp, armor_mesh_columns, etcitemgrp, package_census):
    units_by_key, rows = {}, []
    weapon_identity = decoded_table_identity(weapongrp)
    for weapon in decoded_table_rows(weapongrp):
        selection = weapon_selection(weapon)
        row_units = ([item_mesh_unit(units_by_key, WEAPON_MESH_UNIT_KIND, selection, package_census, weapon_identity)]
                     if non_empty_values(selection['meshes']) else [])
        rows.append(item_row(weapon['object_id'], row_units, weapon_identity))
    armor_identity = decoded_table_identity(armorgrp)
    for armor in decoded_table_rows(armorgrp):
        selections = [mesh_texture_compound_selection(armor, column) for column in armor_mesh_columns]
        row_units = [item_mesh_unit(units_by_key, ARMOR_MESH_UNIT_KIND, selection, package_census, armor_identity)
                     for selection in selections if non_empty_values(selection['meshes'])]
        rows.append(item_row(armor['object_id'], row_units, armor_identity))
    add_arrow_etcitem_units(units_by_key, etcitemgrp, package_census)
    return list(units_by_key.values()), rows
