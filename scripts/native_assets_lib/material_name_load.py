from typing import NamedTuple

from actors.actor_unit_inventory import ARMORGRP_TABLE_NAME, CHARGRP_TABLE_NAME, NPCGRP_TABLE_NAME, WEAPONGRP_TABLE_NAME
from native_assets_lib.material_class_ancestry import MATERIAL_BASE_CLASS, REVIEWED_NATIVE_NON_MATERIAL_CLASSES

MATERIAL_NAME_LOAD_TABLE_NAMES = frozenset({ARMORGRP_TABLE_NAME, WEAPONGRP_TABLE_NAME, NPCGRP_TABLE_NAME, CHARGRP_TABLE_NAME})
CLIENT_SKINS_TABLE_NAME = NPCGRP_TABLE_NAME
MATERIAL_NAME_ABSENT_LIMITATION_PREFIX = 'material-name-absent:'
SECTION_WITHOUT_SKINS_ENTRY_LIMITATION_PREFIX = 'section-without-skins-entry-draw-unchecked:'
SKINS_SLOT_FIELD = 'skinsSlot'
TABLE_INDEX_FIELD = 'tableIndex'


class MaterialNameAbsentError(ValueError):
    def __init__(self, name):
        super().__init__(f'Material name absent in package: {name}')


def client_name_package_name(name):
    return name.split('.', 1)[0]


def client_name_object_name(name):
    return name.rsplit('.', 1)[-1]


def request_bound_table_name(request):
    binding = request.get('sourceBinding')
    return None if binding is None else binding['table']


def request_overrides_follow_client_name_load(request):
    return request_bound_table_name(request) in MATERIAL_NAME_LOAD_TABLE_NAMES


def request_overrides_compact_to_client_skins(request):
    return request_bound_table_name(request) == CLIENT_SKINS_TABLE_NAME


def material_export_of_client_name(package, name, is_material_class):
    object_name = client_name_object_name(name).casefold()
    matches = [item for item in package.exports
               if item['classIndex'] != 0 and item['name'].casefold() == object_name
               and item['classObject'] not in REVIEWED_NATIVE_NON_MATERIAL_CLASSES and is_material_class(item['classObject'])]
    if not matches:
        raise MaterialNameAbsentError(name)
    if any(item['classObject'] == MATERIAL_BASE_CLASS for item in matches):
        raise ValueError(f'Material export of exact class Material is unported: {name}')
    return min(matches, key=lambda item: item['exportIndex'])


class ClientSkins(NamedTuple):
    table_indices: tuple
    limitations: tuple

    def overrides_by_skins_slot(self, overrides_by_table_index):
        return {skins_slot: overrides_by_table_index[table_index] for skins_slot, table_index in enumerate(self.table_indices)}

    def skins_slot_of_table_index(self, table_index):
        return self.table_indices.index(table_index) if table_index in self.table_indices else None

    def table_index_of_skins_slot(self, skins_slot):
        return self.table_indices[skins_slot] if skins_slot < len(self.table_indices) else None

    def slot_bindings_with_skins_slots(self, slot_bindings):
        return [{**entry, SKINS_SLOT_FIELD: self.skins_slot_of_table_index(entry['slot'])} for entry in slot_bindings]

    def material_slots_with_table_indices(self, material_slots):
        slots = [{**slot, TABLE_INDEX_FIELD: self.table_index_of_skins_slot(slot['slot'])} for slot in material_slots]
        limitations = [f'{SECTION_WITHOUT_SKINS_ENTRY_LIMITATION_PREFIX}{slot["slot"]}' for slot in slots if slot[TABLE_INDEX_FIELD] is None]
        return slots, list(self.limitations) + limitations


def client_skins_of_name_load(overrides_by_table_index, material_export_of_name):
    table_indices, limitations = [], []
    for table_index in sorted(overrides_by_table_index):
        name = overrides_by_table_index[table_index]
        try:
            material_export_of_name(name)
        except MaterialNameAbsentError:
            limitations.append(MATERIAL_NAME_ABSENT_LIMITATION_PREFIX + name)
            continue
        table_indices.append(table_index)
    return ClientSkins(tuple(table_indices), tuple(limitations))
