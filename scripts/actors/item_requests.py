import re

from actors.actor_unit_inventory import (ARMOR_MESH_UNIT_KIND, ARMORGRP_TABLE_NAME, CONVERSION_PENDING_REASON, NO_MESH_IN_ROW_REASON,
                                         WEAPON_MESH_UNIT_KIND, WEAPONGRP_TABLE_NAME, conversion_unit_key)
from actors.item_unit_inventory import (ARROW_ETCITEM_IDS_SOURCE, ETCITEM_MESH_TEXTURE_COLUMN, ETCITEM_MESH_UNIT_KIND, ITEM_PART_NAME,
                                        mesh_texture_compound_selection, weapon_selection)
from actors.npc_requests import ACTOR_DEFAULT_UNRESOLVED_REASON_PREFIX
from native_store.decoded_item_ids import ETCITEM_PRESENTATION_UNPLANNED_REASON, ETCITEM_TABLE_NAME, ITEM_GROUP_ROW_ABSENT_REASON

ITEM_ROW_COLLECTION = 'item'
ITEM_STEP = 'items'
ITEM_CENSUS_RELATIVE_PATH = 'docs/parts/items/item-census.json'
WEAPON_RECORD_KIND, ARMOR_RECORD_KIND, ETCITEM_RECORD_KIND = 'weapon', 'armor', 'etcitem'
ITEM_MODEL_RECORD_ID_PREFIX = 'interlude:item:'
WEAPON_MESH_FIELD, WEAPON_TEXTURE_FIELD = 'mesh0', 'texture0'
COMPOUND_MESH_FIELD, COMPOUND_TEXTURE_FIELD = 'mtx_mesh_', 'mtx_text_'
MESH_TEXTURE_PAIRING_UNDECODED_REASON_PREFIX = 'mesh-texture-pairing-undecoded:'
EQUIPMENT_SLOT_MEANING_UNDECODED_REASON_PREFIX = 'equipment-slot-meaning-undecoded:'
PASS_STATUS, GAP_STATUS, PENDING_STATUS = 'pass', 'gap', 'pending'
MAXIMUM_LINEAGE_IDENTIFIER = 999_999_999
PACKAGE_QUALIFIED_REFERENCE_PATTERN = re.compile(r'^[^.\s]+(?:\.[^.\s]+)+$')
ITEM_ROW_COPY_LIMITATION = ('Generated from the decoded item group row: the mesh and its textures are copied from the cited fields; no recipe '
                            'value is copied.')
EQUIPPED_ITEM_REQUEST_LIMITATIONS = (
    ITEM_ROW_COPY_LIMITATION,
    'Which character body part this item replaces or where it attaches is not decoded; presentation is unverified.',
)
ARROW_REQUEST_LIMITATIONS = (
    ITEM_ROW_COPY_LIMITATION,
    f'The bow attack shows this mesh as its arrow by {ARROW_ETCITEM_IDS_SOURCE}; the RW-10 projectile flight is not yet ported, so '
    'presentation is unverified.',
)
ARMOR_MESH_TYPE_COUNT = 15
ARMOR_NPC_COLUMN_ORDINAL = 2 * ARMOR_MESH_TYPE_COUNT
ARMOR_COLUMN_COUNT = ARMOR_NPC_COLUMN_ORDINAL + 1
PRIMARY_MATRIX, ADD_MATRIX, NPC_MATRIX = 'primary', 'add', 'npc'
ARMOR_MESH_TYPE_FIELD = 'armorMeshType'
ARMOR_COLUMN_MAP_SOURCE = ('REA EQ-2 q6 c9d2fdc5 (delivery manifest 300aa15e): armorgrp row Serialize 0x1044d1b0 reads column 2k as the '
                           'primary matrix of mesh type k (mesh +0x114, texture +0x240) and column 2k+1 as its _add (mesh +0x36c, texture '
                           '+0x498), element q at 4*(15*q+k), and column 30 as the NPC matrix (mesh +0x58c, texture +0x5a0); an empty name '
                           'is no mesh, and the mesh of element q takes the texture of element q')
TEXTURE_LIST_INDEX_SLOT_LIMITATION = ('The item group texture list index i binds material slot i by the UE2 Skins array convention, which is not '
                                      'read from the client; the binding is unverified presentation.')


class ItemRequestError(ValueError):
    pass


def require_lineage_identifier(value, label):
    if not (type(value) is int and 0 <= value <= MAXIMUM_LINEAGE_IDENTIFIER):
        raise ItemRequestError(f'{label} must be an integer from 0 to {MAXIMUM_LINEAGE_IDENTIFIER}: {value!r}')
    return value


def item_model_record_id(item_id, body_part, unit_kind, race_column_ordinal=None):
    require_lineage_identifier(item_id, 'item id')
    require_lineage_identifier(body_part, 'body_part')
    prefix = f'{ITEM_MODEL_RECORD_ID_PREFIX}{item_id}:body-part:{body_part}:'
    if unit_kind == WEAPON_RECORD_KIND and race_column_ordinal is None:
        return prefix + WEAPON_RECORD_KIND
    if unit_kind == ARMOR_RECORD_KIND and race_column_ordinal is not None:
        return f'{prefix}{ARMOR_RECORD_KIND}:{require_lineage_identifier(race_column_ordinal, "race column ordinal")}'
    raise ItemRequestError(f'item model record kind {unit_kind!r} with race column ordinal {race_column_ordinal!r} is not a weapon '
                           'without an ordinal or an armor with one')


def etcitem_model_record_id(item_id):
    return f'{ITEM_MODEL_RECORD_ID_PREFIX}{require_lineage_identifier(item_id, "item id")}:{ETCITEM_RECORD_KIND}'


def item_key(item_id):
    return f'item:{require_lineage_identifier(item_id, "item id")}'


def item_row_at(item_table, row_index):
    rows = item_table['data'][ITEM_ROW_COLLECTION]
    if not (type(row_index) is int and 0 <= row_index < len(rows)):
        raise ItemRequestError(f'{item_table["source"]} row index {row_index!r} is outside the decoded table of {len(rows)} rows')
    return rows[row_index]


def unqualified_reference_field(references_by_field):
    return next((field for field, references in references_by_field
                 for reference in references if reference and not PACKAGE_QUALIFIED_REFERENCE_PATTERN.fullmatch(reference)), None)


def first_mesh_index(selection):
    return next(index for index, mesh in enumerate(selection['meshes']) if mesh)


def texture_list_indices_by_slot(selection, mesh_index):
    return list(range(len(selection['textures'])))


def mesh_element_texture_indices(selection, mesh_index):
    return [mesh_index] if mesh_index < len(selection['textures']) else []


def selection_gap_reason(selection, mesh_field, texture_field, texture_indices_of_selection):
    meshes = [mesh for mesh in selection['meshes'] if mesh]
    if not meshes:
        return NO_MESH_IN_ROW_REASON
    field = unqualified_reference_field(((mesh_field, selection['meshes']), (texture_field, selection['textures'])))
    if field:
        return ACTOR_DEFAULT_UNRESOLVED_REASON_PREFIX + field
    if len(meshes) != 1 or not texture_indices_of_selection(selection, first_mesh_index(selection)):
        return f'{MESH_TEXTURE_PAIRING_UNDECODED_REASON_PREFIX}{len(meshes)}/{len(selection["textures"])}'
    return None


def texture_binding_and_materials(textures, texture_indices, texture_path_of_index):
    if len(texture_indices) == 1:
        texture = textures[texture_indices[0]]
        return {'texturePath': texture_path_of_index(texture_indices[0])}, [f'0={texture}'] if texture else []
    slot_bindings = [{'slot': slot, 'texturePath': texture_path_of_index(index)} for slot, index in enumerate(texture_indices)]
    return {'slotBindings': slot_bindings}, [f'{slot}={textures[index]}' for slot, index in enumerate(texture_indices) if textures[index]]


def selection_model_request(unit_key, table_name, item_table, selection, field_paths, texture_indices_of_selection, request_limitations):
    _, _, mesh_path_of_index, texture_path_of_index = field_paths
    mesh_index = first_mesh_index(selection)
    package_name, object_name = selection['meshes'][mesh_index].split('.', 1)
    texture_indices = texture_indices_of_selection(selection, mesh_index)
    binding, materials = texture_binding_and_materials(selection['textures'], texture_indices, texture_path_of_index)
    limitations = list(request_limitations) + ([TEXTURE_LIST_INDEX_SLOT_LIMITATION] if len(texture_indices) > 1 else [])
    return {'kind': 'model', 'name': unit_key.replace(':', '-'), 'package': package_name, 'object': object_name, 'materials': materials,
            'sourceBinding': {'table': table_name, 'sourceSha256': item_table['sourceSha256'], 'meshPath': mesh_path_of_index(mesh_index),
                              **binding},
            'limitations': limitations}


def item_entry_identity(item_id, body_part, race_column_ordinal, record_id):
    return {'itemId': item_id, 'bodyPart': body_part, 'raceColumnOrdinal': race_column_ordinal, 'recordId': record_id}


def selection_entry(entry_identity, unit_kind, table_name, item_table, selection, field_paths, texture_indices_of_selection, request_limitations):
    mesh_field, texture_field, _, _ = field_paths
    reason = selection_gap_reason(selection, mesh_field, texture_field, texture_indices_of_selection)
    unit_key = conversion_unit_key(unit_kind, selection) if reason != NO_MESH_IN_ROW_REASON else None
    request = (selection_model_request(unit_key, table_name, item_table, selection, field_paths, texture_indices_of_selection,
                                       request_limitations) if reason is None else None)
    return {**entry_identity, 'unitKind': unit_kind, 'unitKey': unit_key, 'reason': reason, 'request': request, 'servedRecordFields': {}}


def build_weapon_unit_request(weapongrp_table, row_index):
    row = item_row_at(weapongrp_table, row_index)
    field_paths = (WEAPON_MESH_FIELD, WEAPON_TEXTURE_FIELD,
                   lambda index: [ITEM_ROW_COLLECTION, row_index, 'wp_mesh', 'mesh_0_', index, WEAPON_MESH_FIELD],
                   lambda index: [ITEM_ROW_COLLECTION, row_index, 'texture', index, WEAPON_TEXTURE_FIELD])
    entry_identity = item_entry_identity(row['object_id'], row['body_part'], None,
                                         item_model_record_id(row['object_id'], row['body_part'], WEAPON_RECORD_KIND))
    return selection_entry(entry_identity, WEAPON_MESH_UNIT_KIND, WEAPONGRP_TABLE_NAME, weapongrp_table, weapon_selection(row), field_paths,
                           texture_list_indices_by_slot, EQUIPPED_ITEM_REQUEST_LIMITATIONS)


def mesh_texture_compound_field_paths(row_index, column):
    compound_path = [ITEM_ROW_COLLECTION, row_index, column, 'var_0_']
    return (COMPOUND_MESH_FIELD, COMPOUND_TEXTURE_FIELD,
            lambda index: compound_path + ['for_mtx_size_1_', index, COMPOUND_MESH_FIELD],
            lambda index: compound_path + ['for_mtx_size_2_', index, COMPOUND_TEXTURE_FIELD])


def build_arrow_etcitem_unit_request(etcitemgrp_table, row_index):
    row = item_row_at(etcitemgrp_table, row_index)
    entry_identity = item_entry_identity(row['object_id'], None, None, etcitem_model_record_id(row['object_id']))
    return selection_entry(entry_identity, ETCITEM_MESH_UNIT_KIND, ETCITEM_TABLE_NAME, etcitemgrp_table,
                           mesh_texture_compound_selection(row, ETCITEM_MESH_TEXTURE_COLUMN),
                           mesh_texture_compound_field_paths(row_index, ETCITEM_MESH_TEXTURE_COLUMN), mesh_element_texture_indices,
                           ARROW_REQUEST_LIMITATIONS)


def armor_column_mesh_type_and_matrix(column_ordinal):
    if column_ordinal == ARMOR_NPC_COLUMN_ORDINAL:
        return None, NPC_MATRIX
    return column_ordinal // 2, ADD_MATRIX if column_ordinal % 2 else PRIMARY_MATRIX


def require_armor_column_count(armor_columns):
    if len(armor_columns) != ARMOR_COLUMN_COUNT:
        raise ItemRequestError(f'armorgrp declares {len(armor_columns)} mesh and texture columns where the EQ-2 q6 column map reads '
                               f'{ARMOR_COLUMN_COUNT}: {list(armor_columns)!r}')


def armor_element_name(names, element):
    return (names[element] or None) if element < len(names) else None


def armor_mesh_type_cells(primary_selection, add_selection):
    element_count = max(len(names) for selection in (primary_selection, add_selection) for names in (selection['meshes'], selection['textures']))
    return [{'element': element,
             'primaryMesh': armor_element_name(primary_selection['meshes'], element),
             'primaryTexture': armor_element_name(primary_selection['textures'], element),
             'addMesh': armor_element_name(add_selection['meshes'], element),
             'addTexture': armor_element_name(add_selection['textures'], element)}
            for element in range(element_count)]


def armor_mesh_type(row, armor_columns, column_ordinal):
    mesh_type, matrix = armor_column_mesh_type_and_matrix(column_ordinal)
    cells = None if mesh_type is None else armor_mesh_type_cells(mesh_texture_compound_selection(row, armor_columns[2 * mesh_type]),
                                                                 mesh_texture_compound_selection(row, armor_columns[2 * mesh_type + 1]))
    return {'meshType': mesh_type, 'matrix': matrix, 'cells': cells, 'source': ARMOR_COLUMN_MAP_SOURCE}


def build_armor_unit_requests(armorgrp_table, row_index, armor_columns):
    require_armor_column_count(armor_columns)
    row = item_row_at(armorgrp_table, row_index)
    return [{**selection_entry(item_entry_identity(row['object_id'], row['body_part'], ordinal,
                                                   item_model_record_id(row['object_id'], row['body_part'], ARMOR_RECORD_KIND, ordinal)),
                               ARMOR_MESH_UNIT_KIND, ARMORGRP_TABLE_NAME, armorgrp_table, mesh_texture_compound_selection(row, column),
                               mesh_texture_compound_field_paths(row_index, column), mesh_element_texture_indices,
                               EQUIPPED_ITEM_REQUEST_LIMITATIONS),
             'raceColumn': column, 'servedRecordFields': {ARMOR_MESH_TYPE_FIELD: armor_mesh_type(row, armor_columns, ordinal)}}
            for ordinal, column in enumerate(armor_columns)]


def item_entry_status(entry, census_units_by_key, sealed_outcomes_by_unit_key):
    if entry['reason'] is not None:
        return GAP_STATUS, entry['reason']
    census_unit = census_units_by_key.get(entry['unitKey'])
    if census_unit is None:
        raise ItemRequestError(f'item {entry["itemId"]} names unit {entry["unitKey"]}, which the actor unit census does not hold')
    if census_unit['reason'] is not None:
        return GAP_STATUS, census_unit['reason']
    outcome = sealed_outcomes_by_unit_key.get(entry['unitKey'])
    if outcome is None:
        return PENDING_STATUS, CONVERSION_PENDING_REASON
    return outcome['status'], outcome['reason']


def grouped_item_status(entries, census_units_by_key, sealed_outcomes_by_unit_key):
    entries_with_meshes = [entry for entry in entries if entry['reason'] != NO_MESH_IN_ROW_REASON]
    statuses = [item_entry_status(entry, census_units_by_key, sealed_outcomes_by_unit_key) for entry in entries_with_meshes]
    if any(status == PASS_STATUS for status, _ in statuses):
        return PASS_STATUS, None
    if any(status == PENDING_STATUS for status, _ in statuses):
        return PENDING_STATUS, CONVERSION_PENDING_REASON
    return GAP_STATUS, statuses[0][1] if statuses else NO_MESH_IN_ROW_REASON


def item_gap_row(item_id, status, reason, source_identity):
    return {'key': item_key(item_id), 'part': ITEM_PART_NAME, 'step': ITEM_STEP, 'status': status, 'reason': reason,
            'sourceIdentity': {'path': source_identity['path'], 'sha256': source_identity['sha256']},
            'evidence': ITEM_CENSUS_RELATIVE_PATH}


def ungrouped_item_reason(item_id, etcitem_ids):
    return ETCITEM_PRESENTATION_UNPLANNED_REASON if item_id in etcitem_ids else ITEM_GROUP_ROW_ABSENT_REASON


def item_gap_rows(grouped_items, census_units_by_key, sealed_outcomes_by_unit_key, sources):
    rows = []
    for item_id, grouped in sorted(grouped_items.items()):
        status, reason = grouped_item_status(grouped['entries'], census_units_by_key, sealed_outcomes_by_unit_key)
        if status == PASS_STATUS:
            status, reason = GAP_STATUS, f'{EQUIPMENT_SLOT_MEANING_UNDECODED_REASON_PREFIX}{grouped["bodyPart"]}'
        rows.append(item_gap_row(item_id, status, reason, sources[grouped['table']]))
    return rows
