import hashlib
import json
from pathlib import Path, PurePosixPath
from typing import NamedTuple

from actors.actor_unit_inventory import (ACTOR_UNIT_CENSUS_RELATIVE_PATH, CONVERTIBLE_UNIT_STATUS, NPC_MODEL_UNIT_KIND, NPC_PART_NAME,
                                         conversion_unit_key, decoded_table_identity)
from actors.effect_bundle_packing import native_class_closure
from actors.npc_profile_manifest_byte_test import NpcProfileManifestByteTest
from actors.npc_profile_pack_membership import npc_profile_pack_membership
from actors.npc_requests import (CONVERTER_REFUSED_REASON_PREFIX, NPC_NAME_EMPTY_REASON, NPC_NAME_ROW_MISSING_REASON, NPC_PROFILE_STEP,
                                 NpcBatchError, npc_profile_selection, npc_profiles_recipe)
from native_actor_profiles import (ACTOR_CLASS_INHERITANCE_MESSAGE, MAXIMUM_NPC_PROFILE_BUNDLES, MAXIMUM_PROFILES_PER_BUNDLE,
                                   NATIVE_SKELETAL_MESH_EXPORT_KIND)
from native_assets_lib.qualified_export_names import (UNMATCHED_ACTOR_CLASS_MESSAGE, UNMATCHED_NPC_MESH_MESSAGE, is_actor_class_chain,
                                                      package_export_objects, unique_qualified_export_match)
from native_assets_lib.class_default_inheritance import MAX_CLASSES
from native_catalog.table_layouts.npcgrp_table_layout import NPCGRP_TABLE_LAYOUT
from native_catalog.table_layouts.npcname_table_layout import NPCNAME_TABLE_LAYOUT
from native_store.canonical_json import canonical_json_bytes
from reference_client_guard import ReferenceClientLockError

FIRST_BATCH_MESH_PACKAGE_PATH = 'animations/LineageMonsters.ukx'
NPC_PROFILE_PACK_ID_PREFIX = 'interlude:npc-profiles:pack-'
NPC_PROFILE_PACK_ID_HEX_LENGTH = 16
CLASS_CLOSURE_OVER_LIMIT_REASON_PREFIX = 'class-closure-over-limit:'
PROFILE_BUNDLE_CAPACITY_EXCEEDED_REASON = 'profile-bundle-capacity-exceeded'
PROFILE_MANIFEST_OVER_BYTE_CAP_REASON_PREFIX = 'profile-manifest-over-byte-cap:'


class ScheduledNpcRow(NamedTuple):
    npc_id: int
    row_index: int


class ScheduledNpcUnit(NamedTuple):
    unit: dict
    rows: tuple


class NpcPackRow(NamedTuple):
    npc_id: int
    unit_key: str
    npcgrp_row: dict
    npcname_row: dict


class NpcProfilePack(NamedTuple):
    pack_id: str
    rows: tuple
    class_closure: tuple
    recipe: dict
    manifest_byte_test: NpcProfileManifestByteTest


class NpcPlanningGap(NamedTuple):
    npc_id: int
    reason: str
    class_name: str | None


class NpcBatchPlan(NamedTuple):
    units: tuple
    packs: tuple
    planning_gaps: tuple


def read_census_and_npc_tables(project_root, client_root, decode_table):
    census = json.loads((Path(project_root) / ACTOR_UNIT_CENSUS_RELATIVE_PATH).read_bytes())
    table_paths = {table['table']: table['path'] for table in census['tables']}
    census_sha256s = {table['table']: table['sha256'] for table in census['tables']}
    name_table = PurePosixPath(table_paths['npcname']).name
    npcgrp = decode_table(client_root, NPCGRP_TABLE_LAYOUT)
    npcname = decode_table(client_root, NPCNAME_TABLE_LAYOUT, source_filename=name_table)
    for name, table in (('npcgrp', npcgrp), ('npcname', npcname)):
        if table['source'] != table_paths[name] or table['sourceSha256'] != census_sha256s[name]:
            raise NpcBatchError(f'{ACTOR_UNIT_CENSUS_RELATIVE_PATH} was built from another {name}; rerun the actor census')
    return census, npcgrp, npcname, name_table


def npc_row_selection(npcgrp_row):
    return {'mesh': npcgrp_row['mesh_name'], 'textures': [slot['param_texture_name'] for slot in npcgrp_row['texture_name']]}


def npc_batch_unit_order_key(unit):
    package_path = unit['sourceIdentity']['path']
    return (package_path != FIRST_BATCH_MESH_PACKAGE_PATH, package_path, unit['key'])


def npc_batch_order(census, npcgrp_rows):
    convertible_units = {unit['key']: unit for unit in census['units']
                         if unit['unitKind'] == NPC_MODEL_UNIT_KIND and unit['status'] == CONVERTIBLE_UNIT_STATUS}
    rows_by_unit_key = {}
    for row_index, npcgrp_row in enumerate(npcgrp_rows):
        if not npcgrp_row['mesh_name']:
            continue
        unit_key = conversion_unit_key(NPC_MODEL_UNIT_KIND, npc_row_selection(npcgrp_row))
        if unit_key in convertible_units:
            rows_by_unit_key.setdefault(unit_key, []).append(ScheduledNpcRow(npcgrp_row['npc_id'], row_index))
    ordered_keys = sorted(rows_by_unit_key, key=lambda unit_key: npc_batch_unit_order_key(convertible_units[unit_key]))
    return tuple(ScheduledNpcUnit(convertible_units[unit_key], tuple(sorted(rows_by_unit_key[unit_key]))) for unit_key in ordered_keys)


def npc_profile_pack_id(npc_ids):
    return NPC_PROFILE_PACK_ID_PREFIX + hashlib.sha256(canonical_json_bytes(sorted(npc_ids))).hexdigest()[:NPC_PROFILE_PACK_ID_HEX_LENGTH]


def npc_profile_pack_recipe(rows, name_table):
    selections = [npc_profile_selection(row.npc_id, row.npcname_row, row.npcgrp_row, row.unit_key) for row in rows]
    return npc_profiles_recipe(npc_profile_pack_id([row.npc_id for row in rows]), selections, name_table)


def npc_profile_packs(pack_rows, closure_of, name_table, manifest_byte_test_of):
    byte_tests_by_npc_ids = {}

    def manifest_byte_test(rows):
        npc_ids = tuple(row.npc_id for row in rows)
        if npc_ids not in byte_tests_by_npc_ids:
            byte_tests_by_npc_ids[npc_ids] = manifest_byte_test_of(npc_profile_pack_recipe(rows, name_table), rows)
        return byte_tests_by_npc_ids[npc_ids]

    membership = npc_profile_pack_membership(pack_rows, closure_of, MAX_CLASSES, MAXIMUM_PROFILES_PER_BUNDLE,
                                             lambda rows: manifest_byte_test(rows).counts_as_fitting())
    gaps = [NpcPlanningGap(row.npc_id, f'{CLASS_CLOSURE_OVER_LIMIT_REASON_PREFIX}{len(closure_of(row))}', row.npcgrp_row['class_name'])
            for row in membership.over_limit_items]
    gaps += [NpcPlanningGap(row.npc_id, f'{PROFILE_MANIFEST_OVER_BYTE_CAP_REASON_PREFIX}{manifest_byte_test((row,)).manifest_bytes}',
                            row.npcgrp_row['class_name']) for row in membership.over_manifest_byte_cap_items]
    packs = []
    for pack_index, pack in enumerate(membership.packs):
        if pack_index >= MAXIMUM_NPC_PROFILE_BUNDLES:
            gaps += [NpcPlanningGap(row.npc_id, PROFILE_BUNDLE_CAPACITY_EXCEEDED_REASON, row.npcgrp_row['class_name']) for row in pack.items]
            continue
        recipe = npc_profile_pack_recipe(pack.items, name_table)
        packs.append(NpcProfilePack(recipe['id'], pack.items, pack.class_closure, recipe, manifest_byte_test(pack.items)))
    return tuple(packs), tuple(gaps)


def units_in_pack_conversion_order(units, packs):
    unit_index_by_key = {scheduled.unit['key']: unit_index for unit_index, scheduled in enumerate(units)}
    pack_unit_indexes = [sorted({unit_index_by_key[row.unit_key] for row in pack.rows}) for pack in packs]
    ordered_unit_indexes = dict.fromkeys(unit_index for unit_indexes in sorted(pack_unit_indexes) for unit_index in unit_indexes)
    ordered_unit_indexes.update(dict.fromkeys(range(len(units))))
    return tuple(units[unit_index] for unit_index in ordered_unit_indexes)


class NpcSourceIdentities:
    def __init__(self, packages):
        self.packages, self.closures_by_reference = packages, {}

    def class_closure(self, class_reference):
        if class_reference not in self.closures_by_reference:
            self.closures_by_reference[class_reference] = native_class_closure(self.packages, class_reference)
        return self.closures_by_reference[class_reference]

    def row_identity_refusal(self, npcgrp_row):
        try:
            unique_qualified_export_match(package_export_objects(self.packages, npcgrp_row['class_name']), npcgrp_row['class_name'],
                                          UNMATCHED_ACTOR_CLASS_MESSAGE)
            closure = self.class_closure(npcgrp_row['class_name'])
            unique_qualified_export_match(package_export_objects(self.packages, npcgrp_row['mesh_name']), npcgrp_row['mesh_name'],
                                          UNMATCHED_NPC_MESH_MESSAGE)
            self.packages.resolve(npcgrp_row['mesh_name'], NATIVE_SKELETAL_MESH_EXPORT_KIND)
        except ReferenceClientLockError:
            raise
        except ValueError as error:
            return ' '.join(str(error).split())
        if not is_actor_class_chain(closure):
            return ACTOR_CLASS_INHERITANCE_MESSAGE
        return None


def npc_batch_plan(census, npcgrp, npcname, name_table, source_identities, manifest_byte_test_of):
    npcgrp_rows = npcgrp['data']['npc']
    names_by_id = {}
    for name_row in npcname['data']['npc']:
        names_by_id.setdefault(name_row['id'], []).append(name_row)
    units = npc_batch_order(census, npcgrp_rows)
    planning_gaps, pack_rows, closures_by_npc_id = [], [], {}
    for scheduled in units:
        for scheduled_row in scheduled.rows:
            npcgrp_row = npcgrp_rows[scheduled_row.row_index]
            name_rows = names_by_id.get(scheduled_row.npc_id, [])
            if len(name_rows) > 1:
                raise NpcBatchError(f'npcname holds {len(name_rows)} rows for npc {scheduled_row.npc_id}')
            if not name_rows or not name_rows[0]['name']:
                reason = NPC_NAME_EMPTY_REASON if name_rows else NPC_NAME_ROW_MISSING_REASON
                planning_gaps.append(NpcPlanningGap(scheduled_row.npc_id, reason, None))
                continue
            refusal = source_identities.row_identity_refusal(npcgrp_row)
            if refusal is not None:
                planning_gaps.append(NpcPlanningGap(scheduled_row.npc_id, CONVERTER_REFUSED_REASON_PREFIX + refusal, npcgrp_row['class_name']))
                continue
            closures_by_npc_id[scheduled_row.npc_id] = source_identities.class_closure(npcgrp_row['class_name'])
            pack_rows.append(NpcPackRow(scheduled_row.npc_id, scheduled.unit['key'], npcgrp_row, name_rows[0]))
    packs, packing_gaps = npc_profile_packs(pack_rows, lambda row: closures_by_npc_id[row.npc_id], name_table, manifest_byte_test_of)
    return NpcBatchPlan(units_in_pack_conversion_order(units, packs), packs, tuple(planning_gaps) + packing_gaps)


def printed_batch_plan(plan):
    return {'units': [{'key': scheduled.unit['key'], 'package': scheduled.unit['sourceIdentity']['path'],
                       'npcIds': [row.npc_id for row in scheduled.rows]} for scheduled in plan.units],
            'packs': [{'id': pack.pack_id, 'npcIds': [row.npc_id for row in pack.rows], 'unitKeys': sorted({row.unit_key for row in pack.rows}),
                       'classClosureSize': len(pack.class_closure), 'classClosureLimit': MAX_CLASSES,
                       'manifestByteTest': pack.manifest_byte_test.printed()} for pack in plan.packs],
            'planningGaps': [{'key': f'npc:{gap.npc_id}', 'reason': gap.reason} for gap in plan.planning_gaps]}


def planning_gap_row(gap, npcgrp, npcname):
    identity = decoded_table_identity(npcgrp if gap.class_name else npcname)
    if gap.class_name:
        identity['object'] = gap.class_name
    return {'key': f'npc:{gap.npc_id}', 'part': NPC_PART_NAME, 'step': NPC_PROFILE_STEP, 'status': 'gap', 'reason': gap.reason,
            'sourceIdentity': identity, 'evidence': ACTOR_UNIT_CENSUS_RELATIVE_PATH}
