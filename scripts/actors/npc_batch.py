import json

from actors.actor_unit_inventory import NPC_PART_NAME, decoded_table_identity, model_record_capacity
from actors.npc_animation_families import class_localization_input_paths
from actors.npc_batch_planning import NPC_PROFILE_PACK_ID_PREFIX, planning_gap_row
from actors.npc_family_clip_resolution import CLIP_NAMES_FILE_NAME
from actors.npc_requests import (ACTOR_DEFAULT_UNRESOLVED_REASON_PREFIX, CONVERTER_REFUSED_REASON_PREFIX,
                                 EVERY_PROFILE_ACTOR_DEFAULT_UNRESOLVED_REASON, FAILED_STATUS, GAP_STATUS, MEMBER_MODEL_UNITS_ARE_GAPS_REASON,
                                 NPC_PROFILE_STEP, PASS_STATUS, PENDING_STATUS, TRANSIENT_FAILURES, NpcBatchError)
from actors.npc_pack_record_keeping import (pack_record_changes_within_capacity, resealed_component_record_change, resealed_npc_id_components,
                                            single_profile_record_ids, stored_pack_npc_ids)
from actors.npc_store_records import (PROFILE_MANIFEST_FILE_NAME, bundle_output_records, profile_bundle_store_files_and_record,
                                      profile_slice_with_pack_record)
from actors.sealed_unit_outputs import sealed_output_bytes
from native_store.catalog_record_replacement import catalog_with_records_replaced, catalog_without_records
from native_store.converted_model_store_files import converted_model_store_files_and_record, stored_model_record_is_current
from data.lane_unit_outcomes import replace_step_gap_rows
from actors.npc_profile_model_clip_pins import recipe_with_model_clip_names
from native_actor_profiles import MAXIMUM_NPC_PROFILE_BUNDLES, migrate_npc_profiles, npc_profile_tool_pins
from native_assets_lib.gltf import json_bytes
from native_store.catalog_writer import read_store_catalog, write_store
from native_store.unit_ledger import RECEIPT_RECORD_NAME, BatchPreflightRefusedError, UnitLedger, locked_input_records
from reference_client_guard import ReferenceClientLockError

NPC_PROFILE_PACK_STEP = 'npc-profile-pack'
NPC_PROFILE_PACK_ALGORITHM_VERSION = 2
PROFILE_BUNDLE_FOLDER = 'bundle'
PROFILE_BUNDLE_MANIFEST_OUTPUT_SUFFIX = f'/{PROFILE_BUNDLE_FOLDER}/{PROFILE_MANIFEST_FILE_NAME}'
LANE_NAME = 'actors'


def sealed_receipt(ledger, unit_key):
    return json.loads((ledger.unit_step_directory(unit_key) / RECEIPT_RECORD_NAME).read_bytes())


def current_or_rebuilt_record(catalog_record, catalog_record_is_current, files, rebuilt_files_and_record):
    if catalog_record_is_current:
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
        clip_names_files = {unit_key: sealed_output_bytes(self.run.model_ledger, sealed_receipt(self.run.model_ledger, unit_key), CLIP_NAMES_FILE_NAME)
                            for unit_key in sorted({row.unit_key for row in resolvable_rows})}
        recipe = recipe_with_model_clip_names(
            {**pack.recipe, 'profiles': [profile for profile in pack.recipe['profiles'] if profile['npcId'] in resolvable_npc_ids]}, clip_names_files)
        mesh_paths = {self.run.units_by_key[unit_key]['sourceIdentity']['path'] for unit_key in passed_unit_keys}
        class_localization_paths = class_localization_input_paths(self.run.client_access, [row.npcgrp_row['class_name'] for row in resolvable_rows])
        inputs = locked_input_records(sorted({self.run.npcgrp['source'], self.run.npcname['source'], *mesh_paths, *class_localization_paths}))
        config = {'packNpcIds': [row.npc_id for row in pack.rows], 'recipe': recipe, 'profileToolPins': self.profile_tool_pins}
        fingerprint = self.pack_ledger.unit_fingerprint([record['sha256'] for record in inputs], config)
        return resolvable_rows, recipe, clip_names_files, inputs, config, fingerprint

    def convert_pack(self, pack):
        pack_key = pack_unit_key(pack.pack_id)
        work = self.pack_work(pack)
        if work is None:
            return pack_outcome(pack_key, PENDING_STATUS, None, False)
        resolvable_rows, recipe, clip_names_files, inputs, config, fingerprint = work
        if self.pack_ledger.is_sealed(pack_key, fingerprint):
            receipt = sealed_receipt(self.pack_ledger, pack_key)
            return sealed_pack_outcome(pack_key, resolvable_rows, receipt['outputs'], receipt['gapRows'], True)
        if self.refused_by_preflight():
            return None
        step_directory = self.pack_ledger.begin(pack_key, fingerprint)
        bundle_root = step_directory / PROFILE_BUNDLE_FOLDER
        refusal_reason, gap_rows, outputs = None, [], []
        if resolvable_rows:
            try:
                migrate_npc_profiles(self.run.client_access.root, recipe, bundle_root, clip_names_files)
            except TRANSIENT_FAILURES as error:
                return pack_outcome(pack_key, FAILED_STATUS, self.run.path_free_reason(error), False)
            except ReferenceClientLockError:
                raise
            except ValueError as error:
                refusal_reason = CONVERTER_REFUSED_REASON_PREFIX + self.run.path_free_reason(error)
        if refusal_reason is not None:
            gap_rows = [self.pack_gap_row(pack.pack_id, row, refusal_reason) for row in resolvable_rows]
        elif resolvable_rows:
            manifest = json.loads((bundle_root / PROFILE_MANIFEST_FILE_NAME).read_bytes())
            rows_by_npc_id = {row.npc_id: row for row in resolvable_rows}
            gap_rows = [self.pack_gap_row(pack.pack_id, rows_by_npc_id[excluded['npcId']], ACTOR_DEFAULT_UNRESOLVED_REASON_PREFIX + excluded['field'])
                        for excluded in manifest['excludedProfiles']]
            outputs = bundle_output_records(self.pack_ledger.lane_folder, bundle_root) if manifest['profiles'] else []
        self.pack_ledger.seal(pack_key, fingerprint, {'config': config, 'inputs': inputs, 'outputs': outputs, 'gapRows': gap_rows})
        return sealed_pack_outcome(pack_key, resolvable_rows, outputs, gap_rows, False)

    def sealed_pack_receipts(self):
        receipts = []
        for pack in self.plan.packs:
            work = self.pack_work(pack)
            if work is not None and self.pack_ledger.is_sealed(pack_unit_key(pack.pack_id), work[-1]):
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
            stored_profile_record = catalog_profiles_by_id.get(pack.pack_id)
            profile_record = current_or_rebuilt_record(
                stored_profile_record, stored_profile_record is not None and stored_profile_record.get('manifestSha256') == manifest_output['sha256'],
                files, lambda: profile_bundle_store_files_and_record(self.run.client_access.root, bundle_root))
            bundle_npc_ids = self.bundle_npc_ids(pack)
            for unit_key in sorted({row.unit_key for row in pack.rows if row.npc_id in bundle_npc_ids} - set(model_records_by_unit_key)):
                model_output = sealed_receipt(self.run.model_ledger, unit_key)['outputs'][0]
                stored_model_record = catalog_models_by_id.get(unit_key)
                model_records_by_unit_key[unit_key] = current_or_rebuilt_record(
                    stored_model_record, stored_model_record_is_current(stored_model_record, model_output['sha256'], {}), files,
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


def pack_outcome(pack_key, status, reason, cache_hit):
    return {'key': pack_key, 'step': NPC_PROFILE_PACK_STEP, 'status': status, 'reason': reason, 'cacheHit': cache_hit}


def sealed_pack_gap_reason(resolvable_rows, gap_rows):
    if not resolvable_rows:
        return MEMBER_MODEL_UNITS_ARE_GAPS_REASON
    return next((row['reason'] for row in gap_rows if row['reason'].startswith(CONVERTER_REFUSED_REASON_PREFIX)),
                EVERY_PROFILE_ACTOR_DEFAULT_UNRESOLVED_REASON)


def sealed_pack_outcome(pack_key, resolvable_rows, outputs, gap_rows, cache_hit):
    if outputs:
        return pack_outcome(pack_key, PASS_STATUS, None, cache_hit)
    return pack_outcome(pack_key, GAP_STATUS, sealed_pack_gap_reason(resolvable_rows, gap_rows), cache_hit)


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
