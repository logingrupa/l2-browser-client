import hashlib
import json
from pathlib import Path, PurePosixPath
from typing import NamedTuple

from actors.actor_unit_inventory import (ACTOR_UNIT_CENSUS_RELATIVE_PATH, CONVERTIBLE_UNIT_STATUS, NPC_MODEL_UNIT_KIND, NPC_PART_NAME,
                                         conversion_unit_key, model_record_capacity, decoded_table_identity)
from actors.effect_bundle_packing import native_class_closure, pack_items_by_class_closure
from actors.npc_requests import (ACTOR_DEFAULT_UNRESOLVED_REASON_PREFIX, CONVERTER_REFUSED_REASON_PREFIX, FAILED_STATUS, GAP_STATUS,
                                 NPC_NAME_EMPTY_REASON, NPC_NAME_ROW_MISSING_REASON, NPC_PROFILE_STEP, PASS_STATUS, TRANSIENT_FAILURES,
                                 npc_profile_selection, npc_profiles_recipe)
from actors.npc_pack_record_keeping import (pack_record_changes_within_capacity, resealed_component_record_change, resealed_npc_id_components,
                                            single_profile_record_ids, stored_pack_npc_ids)
from actors.npc_store_records import (PROFILE_MANIFEST_FILE_NAME, bundle_output_records, profile_bundle_store_files_and_record,
                                      profile_slice_with_pack_record)
from native_store.catalog_record_replacement import catalog_with_records_replaced, catalog_without_records
from native_store.converted_model_store_files import converted_model_store_files_and_record
from data.lane_unit_outcomes import replace_step_gap_rows
from native_actor_profiles import (ACTOR_CLASS_INHERITANCE_MESSAGE, MAXIMUM_NPC_PROFILE_BUNDLES, MAXIMUM_PROFILES_PER_BUNDLE,
                                   NATIVE_SKELETAL_MESH_EXPORT_KIND, UNMATCHED_ACTOR_CLASS_MESSAGE, UNMATCHED_NPC_MESH_MESSAGE,
                                   migrate_npc_profiles, npc_profile_tool_pins)
from native_assets_lib.qualified_export_names import is_actor_class_chain, package_export_objects, unique_qualified_export_match
from native_assets_lib.gltf import json_bytes
from native_assets_lib.class_default_inheritance import MAX_CLASSES
from native_store.canonical_json import canonical_json_bytes
from native_store.catalog_writer import read_store_catalog, write_store
from native_store.unit_ledger import RECEIPT_RECORD_NAME, BatchPreflightRefusedError, UnitLedger, locked_input_records
from reference_client_guard import ReferenceClientLockError

FIRST_BATCH_MESH_PACKAGE_PATH = 'animations/LineageMonsters.ukx'
NPC_PROFILE_PACK_ID_PREFIX = 'interlude:npc-profiles:pack-'
NPC_PROFILE_PACK_ID_HEX_LENGTH = 16
NPC_PROFILE_PACK_STEP = 'npc-profile-pack'
NPC_PROFILE_PACK_ALGORITHM_VERSION = 2
PROFILE_BUNDLE_FOLDER = 'bundle'
PROFILE_BUNDLE_MANIFEST_OUTPUT_SUFFIX = f'/{PROFILE_BUNDLE_FOLDER}/{PROFILE_MANIFEST_FILE_NAME}'
CLASS_CLOSURE_OVER_LIMIT_REASON_PREFIX = 'class-closure-over-limit:'
PROFILE_BUNDLE_CAPACITY_EXCEEDED_REASON = 'profile-bundle-capacity-exceeded'
LANE_NAME = 'actors'


class NpcBatchError(ValueError):
    pass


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
    npcgrp = decode_table(client_root, 'npcgrp')
    npcname = decode_table(client_root, 'npcname', source_filename=name_table)
    for name, table in (('npcgrp', npcgrp), ('npcname', npcname)):
        if table['source'] != table_paths[name] or table['sourceSha256'] != census_sha256s[name]:
            raise NpcBatchError(f'{ACTOR_UNIT_CENSUS_RELATIVE_PATH} was built from another {name}; rerun actor_census.py')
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


def npc_profile_packs(ordered_rows, closure_of, name_table):
    packing = pack_items_by_class_closure(ordered_rows, closure_of, MAX_CLASSES, MAXIMUM_PROFILES_PER_BUNDLE)
    gaps = [NpcPlanningGap(row.npc_id, f'{CLASS_CLOSURE_OVER_LIMIT_REASON_PREFIX}{len(closure_of(row))}', row.npcgrp_row['class_name'])
            for row in packing.over_limit_items]
    packs = []
    for pack_index, pack in enumerate(packing.packs):
        if pack_index >= MAXIMUM_NPC_PROFILE_BUNDLES:
            gaps += [NpcPlanningGap(row.npc_id, PROFILE_BUNDLE_CAPACITY_EXCEEDED_REASON, row.npcgrp_row['class_name']) for row in pack.items]
            continue
        pack_id = npc_profile_pack_id([row.npc_id for row in pack.items])
        selections = [npc_profile_selection(row.npc_id, row.npcname_row, row.npcgrp_row, row.unit_key) for row in pack.items]
        packs.append(NpcProfilePack(pack_id, pack.items, pack.class_closure, npc_profiles_recipe(pack_id, selections, name_table)))
    return tuple(packs), tuple(gaps)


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


def npc_batch_plan(census, npcgrp, npcname, name_table, source_identities):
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
    packs, packing_gaps = npc_profile_packs(pack_rows, lambda row: closures_by_npc_id[row.npc_id], name_table)
    return NpcBatchPlan(units, packs, tuple(planning_gaps) + packing_gaps)


def printed_batch_plan(plan):
    return {'units': [{'key': scheduled.unit['key'], 'package': scheduled.unit['sourceIdentity']['path'],
                       'npcIds': [row.npc_id for row in scheduled.rows]} for scheduled in plan.units],
            'packs': [{'id': pack.pack_id, 'npcIds': [row.npc_id for row in pack.rows], 'unitKeys': sorted({row.unit_key for row in pack.rows}),
                       'classClosureSize': len(pack.class_closure), 'classClosureLimit': MAX_CLASSES} for pack in plan.packs],
            'planningGaps': [{'key': f'npc:{gap.npc_id}', 'reason': gap.reason} for gap in plan.planning_gaps]}


def planning_gap_row(gap, npcgrp, npcname):
    identity = decoded_table_identity(npcgrp if gap.class_name else npcname)
    if gap.class_name:
        identity['object'] = gap.class_name
    return {'key': f'npc:{gap.npc_id}', 'part': NPC_PART_NAME, 'step': NPC_PROFILE_STEP, 'status': 'gap', 'reason': gap.reason,
            'sourceIdentity': identity, 'evidence': ACTOR_UNIT_CENSUS_RELATIVE_PATH}


def sealed_receipt(ledger, unit_key):
    return json.loads((ledger.unit_step_directory(unit_key) / RECEIPT_RECORD_NAME).read_bytes())


def current_or_rebuilt_record(catalog_record, pin_field, sealed_sha256, files, rebuilt_files_and_record):
    if catalog_record is not None and catalog_record.get(pin_field) == sealed_sha256:
        return catalog_record
    rebuilt_files, rebuilt_record = rebuilt_files_and_record()
    files.update(rebuilt_files)
    return rebuilt_record


class NpcBatchSlice:
    def __init__(self, run, plan, preflight, profile_tool_pins=npc_profile_tool_pins):
        self.run, self.plan, self.preflight = run, plan, preflight
        self.pack_ledger = UnitLedger(run.model_ledger.work_root, NPC_PROFILE_PACK_STEP, NPC_PROFILE_PACK_ALGORITHM_VERSION)
        self.profile_tool_pins = profile_tool_pins()
        self.stop_reason = None

    def refused_by_preflight(self):
        try:
            self.preflight()
        except BatchPreflightRefusedError as error:
            self.stop_reason = str(error)
            return True
        return False

    def model_gap_rows(self, unit_key):
        return [row for row in sealed_receipt(self.run.model_ledger, unit_key)['gapRows'] if row['step'] == self.run.model_ledger.step]

    def convert_units(self, limit):
        outcomes = []
        for scheduled in self.plan.units:
            if self.run.is_convertible_model_unit_sealed(scheduled.unit):
                continue
            if len(outcomes) >= limit or self.refused_by_preflight():
                break
            first_row = scheduled.rows[0]
            outcomes.append(self.run.convert_model(f'npc:{first_row.npc_id}', self.run.npcgrp['data']['npc'][first_row.row_index]))
        return outcomes

    def synchronize_model_gap_rows(self):
        gap_row_was_recorded = any(row is not None for row in self.run.step_gap_rows.take_recorded(self.run.model_ledger.step).values())
        replaced_keys, gap_rows = set(), []
        for scheduled in self.plan.units:
            if not self.run.is_convertible_model_unit_sealed(scheduled.unit):
                continue
            row_keys = [f'npc:{row.npc_id}' for row in scheduled.rows]
            replaced_keys.update(row_keys)
            unit_gap_rows = self.model_gap_rows(scheduled.unit['key'])
            gap_rows += [{**unit_gap_rows[0], 'key': row_key} for row_key in row_keys] if unit_gap_rows else []
        replace_step_gap_rows(self.run.project_root, LANE_NAME, self.run.model_ledger.step, replaced_keys, gap_rows, gap_row_was_recorded)

    def pack_gap_row(self, pack_id, row, reason):
        evidence = self.pack_ledger.unit_step_directory(pack_unit_key(pack_id)) / RECEIPT_RECORD_NAME
        return {'key': f'npc:{row.npc_id}', 'part': NPC_PART_NAME, 'step': NPC_PROFILE_STEP, 'status': 'gap', 'reason': reason,
                'sourceIdentity': {**decoded_table_identity(self.run.npcgrp), 'object': row.npcgrp_row['class_name']},
                'evidence': evidence.relative_to(self.pack_ledger.lane_folder).as_posix()}

    def pack_work(self, pack):
        unit_keys = sorted({row.unit_key for row in pack.rows})
        if not all(self.run.is_convertible_model_unit_sealed(self.run.units_by_key[unit_key]) for unit_key in unit_keys):
            return None
        passed_unit_keys = {unit_key for unit_key in unit_keys if not self.model_gap_rows(unit_key)}
        resolvable_rows = [row for row in pack.rows if row.unit_key in passed_unit_keys]
        resolvable_npc_ids = {row.npc_id for row in resolvable_rows}
        recipe = {**pack.recipe, 'profiles': [profile for profile in pack.recipe['profiles'] if profile['npcId'] in resolvable_npc_ids]}
        mesh_paths = {self.run.units_by_key[unit_key]['sourceIdentity']['path'] for unit_key in passed_unit_keys}
        inputs = locked_input_records(sorted({self.run.npcgrp['source'], self.run.npcname['source'], *mesh_paths}))
        config = {'packNpcIds': [row.npc_id for row in pack.rows], 'recipe': recipe, 'profileToolPins': self.profile_tool_pins}
        fingerprint = self.pack_ledger.unit_fingerprint([record['sha256'] for record in inputs], config)
        return resolvable_rows, recipe, inputs, config, fingerprint

    def convert_pack(self, pack):
        pack_key = pack_unit_key(pack.pack_id)
        work = self.pack_work(pack)
        if work is None:
            return {'key': pack_key, 'step': NPC_PROFILE_PACK_STEP, 'status': 'pending', 'reason': None, 'cacheHit': False}
        resolvable_rows, recipe, inputs, config, fingerprint = work
        if self.pack_ledger.is_sealed(pack_key, fingerprint):
            receipt = sealed_receipt(self.pack_ledger, pack_key)
            return {'key': pack_key, 'step': NPC_PROFILE_PACK_STEP, 'status': PASS_STATUS if receipt['outputs'] else GAP_STATUS,
                    'reason': None, 'cacheHit': True}
        if self.refused_by_preflight():
            return None
        step_directory = self.pack_ledger.begin(pack_key, fingerprint)
        bundle_root = step_directory / PROFILE_BUNDLE_FOLDER
        reason, gap_rows, outputs = None, [], []
        if resolvable_rows:
            try:
                migrate_npc_profiles(self.run.client_access.root, recipe, bundle_root)
            except TRANSIENT_FAILURES as error:
                return {'key': pack_key, 'step': NPC_PROFILE_PACK_STEP, 'status': FAILED_STATUS, 'reason': self.run.path_free_reason(error),
                        'cacheHit': False}
            except ReferenceClientLockError:
                raise
            except ValueError as error:
                reason = CONVERTER_REFUSED_REASON_PREFIX + self.run.path_free_reason(error)
        if reason is not None:
            gap_rows = [self.pack_gap_row(pack.pack_id, row, reason) for row in resolvable_rows]
        elif resolvable_rows:
            manifest = json.loads((bundle_root / PROFILE_MANIFEST_FILE_NAME).read_bytes())
            rows_by_npc_id = {row.npc_id: row for row in resolvable_rows}
            gap_rows = [self.pack_gap_row(pack.pack_id, rows_by_npc_id[excluded['npcId']], ACTOR_DEFAULT_UNRESOLVED_REASON_PREFIX + excluded['field'])
                        for excluded in manifest['excludedProfiles']]
            outputs = bundle_output_records(self.pack_ledger.lane_folder, bundle_root) if manifest['profiles'] else []
        self.pack_ledger.seal(pack_key, fingerprint, {'config': config, 'inputs': inputs, 'outputs': outputs, 'gapRows': gap_rows})
        status = PASS_STATUS if outputs else GAP_STATUS
        return {'key': pack_key, 'step': NPC_PROFILE_PACK_STEP, 'status': status, 'reason': reason, 'cacheHit': False}

    def sealed_pack_receipts(self):
        receipts = []
        for pack in self.plan.packs:
            work = self.pack_work(pack)
            if work is not None and self.pack_ledger.is_sealed(pack_unit_key(pack.pack_id), work[4]):
                receipts.append((pack, sealed_receipt(self.pack_ledger, pack_unit_key(pack.pack_id))))
        return receipts

    def synchronize_pack_gap_rows(self, sealed_packs):
        planning_rows = [planning_gap_row(gap, self.run.npcgrp, self.run.npcname) for gap in self.plan.planning_gaps]
        pack_rows = [row for _, receipt in sealed_packs for row in receipt['gapRows']]
        scheduled_keys = {f'npc:{row.npc_id}' for scheduled in self.plan.units for row in scheduled.rows}
        replace_step_gap_rows(self.run.project_root, LANE_NAME, NPC_PROFILE_STEP, scheduled_keys, planning_rows + pack_rows, False)

    def pack_bundle_root(self, pack):
        return self.pack_ledger.unit_step_directory(pack_unit_key(pack.pack_id)) / PROFILE_BUNDLE_FOLDER

    def bundle_npc_ids(self, pack):
        return [profile['npcId'] for profile in json.loads((self.pack_bundle_root(pack) / PROFILE_MANIFEST_FILE_NAME).read_bytes())['profiles']]

    def pack_record_changes_to_write(self, profile_records, sealed_packs):
        npc_ids_by_stored_pack_id = stored_pack_npc_ids(self.run.store_root, self.plan.packs, [
            record for record in profile_records if record['id'].startswith(NPC_PROFILE_PACK_ID_PREFIX)])
        components = resealed_npc_id_components(self.plan.packs, {pack.pack_id for pack, _ in sealed_packs}, npc_ids_by_stored_pack_id)
        changes = [resealed_component_record_change(component, sealed_packs, npc_ids_by_stored_pack_id, self.bundle_npc_ids)
                   for component in components]
        return pack_record_changes_within_capacity({record['id'] for record in profile_records}, changes, MAXIMUM_NPC_PROFILE_BUNDLES)

    def write_store_records(self, sealed_packs):
        catalog, before = read_store_catalog(self.run.store_root)
        changes = self.pack_record_changes_to_write(catalog.get('npcProfiles', []), sealed_packs)
        written_pack_ids = {pack.pack_id for change in changes for pack, _ in change.written_packs}
        catalog_models_by_id, catalog_profiles_by_id = ({record['id']: record for record in catalog.get(slice_name, [])}
                                                        for slice_name in ('models', 'npcProfiles'))
        catalog = catalog_without_records(catalog, 'npcProfiles', frozenset().union(*(change.superseded_pack_record_ids for change in changes)))
        profile_slice = {'npcProfiles': catalog['npcProfiles']} if 'npcProfiles' in catalog else {}
        files, model_records_by_unit_key = {}, {}
        for pack, receipt in [(pack, receipt) for pack, receipt in sealed_packs if pack.pack_id in written_pack_ids]:
            bundle_root = self.pack_bundle_root(pack)
            manifest_output = next(output for output in receipt['outputs'] if output['path'].endswith(PROFILE_BUNDLE_MANIFEST_OUTPUT_SUFFIX))
            profile_record = current_or_rebuilt_record(
                catalog_profiles_by_id.get(pack.pack_id), 'manifestSha256', manifest_output['sha256'], files,
                lambda: profile_bundle_store_files_and_record(self.run.client_access.root, bundle_root))
            bundle_npc_ids = self.bundle_npc_ids(pack)
            for unit_key in sorted({row.unit_key for row in pack.rows if row.npc_id in bundle_npc_ids} - set(model_records_by_unit_key)):
                model_output = sealed_receipt(self.run.model_ledger, unit_key)['outputs'][0]
                model_records_by_unit_key[unit_key] = current_or_rebuilt_record(
                    catalog_models_by_id.get(unit_key), 'archiveSha256', model_output['sha256'], files,
                    lambda: converted_model_store_files_and_record(unit_key, self.run.model_ledger.lane_output_path(model_output['path'])))
            profile_slice = profile_slice_with_pack_record(profile_slice, single_profile_record_ids(bundle_npc_ids), profile_record,
                                                           MAXIMUM_NPC_PROFILE_BUNDLES)
        if model_records_by_unit_key:
            catalog = catalog_with_records_replaced(catalog, 'models', list(model_records_by_unit_key.values()),
                                                    model_record_capacity(self.run.census))
        catalog = {**catalog, **profile_slice}
        for slice_name in ('models', 'npcProfiles'):
            if slice_name in catalog:
                catalog[slice_name] = sorted(catalog[slice_name], key=lambda record: record['id'])
        return write_store(self.run.store_root, files, before, json_bytes(catalog))


def pack_unit_key(pack_id):
    return NPC_PROFILE_PACK_STEP + ':' + pack_id[len(NPC_PROFILE_PACK_ID_PREFIX):]


def run_npc_batch_slice(run, plan, limit, preflight, profile_tool_pins=npc_profile_tool_pins):
    if type(limit) is not int or limit < 1:
        raise NpcBatchError(f'the slice limit must be an integer of at least 1: {limit!r}')
    batch_slice = NpcBatchSlice(run, plan, preflight, profile_tool_pins)
    with run.step_gap_rows.recorded_until_exit():
        unit_outcomes = batch_slice.convert_units(limit)
        pack_outcomes, store = [], None
        if batch_slice.stop_reason is None:
            batch_slice.synchronize_model_gap_rows()
            for pack in plan.packs:
                outcome = batch_slice.convert_pack(pack)
                if outcome is None:
                    break
                pack_outcomes.append(outcome)
        if batch_slice.stop_reason is None:
            sealed_packs = batch_slice.sealed_pack_receipts()
            batch_slice.synchronize_pack_gap_rows(sealed_packs)
            store = batch_slice.write_store_records(sealed_packs)
    return {'unitOutcomes': unit_outcomes, 'packOutcomes': pack_outcomes, 'convertedUnits': len(unit_outcomes),
            'stopReason': batch_slice.stop_reason, 'store': store}
