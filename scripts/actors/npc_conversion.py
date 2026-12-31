import json
from pathlib import Path
from typing import NamedTuple

from actors.actor_package_census import SOUND_PACKAGE_SUFFIXES, TEXTURE_PACKAGE_SUFFIXES, ActorPackageCensus
from actors.actor_unit_inventory import (ACTOR_UNIT_CENSUS_RELATIVE_PATH, CONVERTIBLE_UNIT_STATUS, NO_MESH_IN_ROW_REASON, NPC_MODEL_UNIT_KIND,
                                         NPC_PART_NAME, conversion_unit_key, model_record_capacity, decoded_table_identity)
from actors.npc_batch_planning import read_census_and_npc_tables
from actors.npc_requests import (ACTOR_DEFAULT_UNRESOLVED_REASON_PREFIX, CONVERTER_REFUSED_REASON_PREFIX, FAILED_STATUS, GAP_STATUS,
                                 NPC_NAME_EMPTY_REASON, NPC_NAME_ROW_MISSING_REASON, NPC_PROFILE_STEP, PASS_STATUS, TRANSIENT_FAILURES,
                                 SOUND_PACKAGE_NOT_IN_CLIENT_STATUS, SOUND_PACKAGE_REFUSED_STATUS, label_npc_sound_identities,
                                 npc_effect_binding_record, npc_model_request, npc_profile_recipe, npc_sound_references, package_stem)
from actors.actor_store_files import file_output_record
from actors.npc_family_clip_resolution import CLIP_NAMES_FILE_NAME, clip_names_file_bytes
from actors.npc_model_clip_names import npc_model_animation, require_converted_model_clip_names
from actors.npc_animation_families import class_localization_input_paths
from actors.npc_store_records import (PROFILE_MANIFEST_FILE_NAME, bundle_output_records, profile_bundle_store_files_and_record,
                                      profile_record_npc_ids)
from actors.path_free_messages import path_free_reason
from actors.sealed_unit_outputs import sealed_output_bytes
from data.lane_unit_outcomes import StepGapRowReplacements
from actors.npc_profile_model_clip_pins import recipe_of_resolvable_profiles, recipe_with_model_clip_names
from native_actor_profiles import MAXIMUM_NPC_PROFILE_BUNDLES, migrate_npc_profiles, npc_profile_tool_pins
from native_assets import UMODEL_SHA256, implementation_hash
from native_assets_lib.gltf import json_bytes
from native_assets_lib.sha256_identity import sha256_hex_digest
from native_catalog.table_layouts.npcgrp_table_layout import NPCGRP_TABLE_LAYOUT
from native_catalog.tables import decode_table
from native_store.canonical_json import canonical_json_bytes
from native_store.catalog_record_replacement import catalog_with_records_replaced
from native_store.catalog_writer import read_store_catalog, write_store
from native_store.converted_model_store_files import MODEL_ARCHIVE_FILE_NAME, converted_model_store_files_and_record
from native_store.gap_rows import QUALIFIED_OBJECT_NAME_PATTERN
from native_store.linked_file_copy import link_or_copy_file
from native_store.store_paths import lane_store_root
from native_store.unit_ledger import RECEIPT_RECORD_NAME, UnitLedger, locked_input_records
from reference_client_guard import ReferenceClientLockError

LANE_NAME = 'actors'
NPC_MODEL_STEP = 'npc-model'
NPC_SOUND_IDENTITY_STEP = 'npc-sound-identities'
NPC_MODEL_ALGORITHM_VERSION = 1
NPC_PROFILE_ALGORITHM_VERSION = 1
PROFILE_BUNDLE_FOLDER = 'bundle'
IDENTITY_RECORD_NAME = 'sound-and-effect-identities.json'


class ConvertActorsError(ValueError):
    pass


class SealedPackProfiles(NamedTuple):
    passed_unit_keys: frozenset
    resolvable_rows: tuple
    recipe: dict
    clip_names_files: dict


class NpcConversionRun:
    def __init__(self, project_root, client_access, converter, ledger_root, store_root, profile_tool_pins=npc_profile_tool_pins):
        self.project_root, self.client_access, self.converter, self.store_root = Path(project_root), client_access, converter, store_root
        self.profile_tool_pins = profile_tool_pins
        self.census, self.npcgrp, self.npcname, self.name_table = read_census_and_npc_tables(self.project_root, client_access.root, decode_table)
        self.units_by_key = {unit['key']: unit for unit in self.census['units']}
        self.model_ledger = UnitLedger(ledger_root, NPC_MODEL_STEP, NPC_MODEL_ALGORITHM_VERSION)
        self.profile_ledger = UnitLedger(ledger_root, NPC_PROFILE_STEP, NPC_PROFILE_ALGORITHM_VERSION)
        self.package_census = ActorPackageCensus(client_access, [])
        self.converter_output = converter.output
        self.converter_implementation_sha256 = implementation_hash()
        self.model_unit_work_by_key = {}
        self.step_gap_rows = StepGapRowReplacements(self.project_root, LANE_NAME)

    def path_free_reason(self, error):
        return path_free_reason(str(error), self.client_access.root, self.converter_output)

    def gap_row(self, npc_key, ledger, unit_key, reason, source_identity):
        evidence = ledger.unit_step_directory(unit_key) / RECEIPT_RECORD_NAME
        return {'key': npc_key, 'part': NPC_PART_NAME, 'step': ledger.step, 'status': GAP_STATUS, 'reason': reason,
                'sourceIdentity': source_identity, 'evidence': evidence.relative_to(ledger.lane_folder).as_posix()}

    def seal(self, npc_key, ledger, unit_key, fingerprint, inputs, config, outputs, gap_row, step_gap_rows=()):
        self.step_gap_rows.replace(ledger.step, npc_key, gap_row)
        ledger.seal(unit_key, fingerprint, {'config': config, 'inputs': inputs, 'outputs': outputs,
                                            'gapRows': ([gap_row] if gap_row else []) + list(step_gap_rows)})

    def sealed_outcome(self, npc_key, ledger, unit_key):
        receipt = json.loads((ledger.unit_step_directory(unit_key) / RECEIPT_RECORD_NAME).read_bytes())
        step_gap_rows = [row for row in receipt['gapRows'] if row['step'] == ledger.step]
        if step_gap_rows:
            self.step_gap_rows.replace(ledger.step, npc_key, {**step_gap_rows[0], 'key': npc_key})
            return {'key': unit_key, 'step': ledger.step, 'status': GAP_STATUS, 'reason': step_gap_rows[0]['reason'], 'cacheHit': True}
        return {'key': unit_key, 'step': ledger.step, 'status': PASS_STATUS, 'reason': None, 'cacheHit': True, 'outputs': receipt['outputs']}

    def unit_outcome(self, ledger, unit_key, status, reason, cache_hit, outputs=()):
        return {'key': unit_key, 'step': ledger.step, 'status': status, 'reason': reason, 'cacheHit': cache_hit, 'outputs': list(outputs)}

    def first_row_index_of_selection(self, selection):
        return next(index for index, row in enumerate(self.npcgrp['data']['npc'])
                    if row['mesh_name'] == selection['mesh'] and [slot['param_texture_name'] for slot in row['texture_name']] == selection['textures'])

    def census_gap_model_outcome(self, npc_key, unit_key, selection, reason, source_identity):
        inputs = locked_input_records([self.npcgrp['source']])
        config = {'selection': selection, 'censusReason': reason}
        fingerprint = self.model_ledger.unit_fingerprint([record['sha256'] for record in inputs], config)
        if self.model_ledger.is_sealed(unit_key, fingerprint):
            return self.sealed_outcome(npc_key, self.model_ledger, unit_key)
        self.model_ledger.begin(unit_key, fingerprint)
        self.seal(npc_key, self.model_ledger, unit_key, fingerprint, inputs, config, [],
                  self.gap_row(npc_key, self.model_ledger, unit_key, reason, source_identity))
        return self.unit_outcome(self.model_ledger, unit_key, GAP_STATUS, reason, False)

    def convertible_model_unit_work(self, unit):
        if unit['key'] not in self.model_unit_work_by_key:
            selection = unit['selection']
            texture_paths = [path for texture in selection['textures'] if texture
                             for path in self.package_census.resolve_package_paths(texture, TEXTURE_PACKAGE_SUFFIXES)]
            inputs = locked_input_records(sorted({self.npcgrp['source'], unit['sourceIdentity']['path'], *texture_paths}))
            request = npc_model_request(unit, self.npcgrp, self.first_row_index_of_selection(selection), None)
            config = {'request': request, 'converterSha256': self.converter_implementation_sha256, 'umodelSha256': UMODEL_SHA256}
            self.model_unit_work_by_key[unit['key']] = (inputs, request, config,
                                                        self.model_ledger.unit_fingerprint([record['sha256'] for record in inputs], config))
        return self.model_unit_work_by_key[unit['key']]

    def is_convertible_model_unit_sealed(self, unit):
        return self.model_ledger.is_sealed(unit['key'], self.convertible_model_unit_work(unit)[3])

    def convert_model(self, npc_key, row):
        selection = {'mesh': row['mesh_name'], 'textures': [slot['param_texture_name'] for slot in row['texture_name']]}
        if not selection['mesh']:
            return self.census_gap_model_outcome(npc_key, npc_key, selection, NO_MESH_IN_ROW_REASON, decoded_table_identity(self.npcgrp))
        unit_key = conversion_unit_key(NPC_MODEL_UNIT_KIND, selection)
        unit = self.units_by_key.get(unit_key)
        if unit is None:
            raise ConvertActorsError(f'{npc_key} names unit {unit_key}, which {ACTOR_UNIT_CENSUS_RELATIVE_PATH} does not hold; rerun the actor census')
        if unit['status'] != CONVERTIBLE_UNIT_STATUS:
            return self.census_gap_model_outcome(npc_key, unit_key, selection, unit['reason'], unit['sourceIdentity'])
        inputs, request, config, fingerprint = self.convertible_model_unit_work(unit)
        if self.model_ledger.is_sealed(unit_key, fingerprint):
            return self.sealed_outcome(npc_key, self.model_ledger, unit_key)
        step_directory = self.model_ledger.begin(unit_key, fingerprint)
        try:
            animation = npc_model_animation(self.converter, selection['mesh'])
            reason = animation.gap_reason
            if reason is None:
                result = self.converter.convert({**request, 'animation': animation.reference},
                                                 bound_tables_by_name={NPCGRP_TABLE_LAYOUT.name: self.npcgrp})
                require_converted_model_clip_names(result['file'], animation.clip_names)
        except TRANSIENT_FAILURES as error:
            return self.unit_outcome(self.model_ledger, unit_key, FAILED_STATUS, self.path_free_reason(error), False)
        except ReferenceClientLockError:
            raise
        except ValueError as error:
            reason = CONVERTER_REFUSED_REASON_PREFIX + self.path_free_reason(error)
        if reason is not None:
            self.seal(npc_key, self.model_ledger, unit_key, fingerprint, inputs, config, [],
                      self.gap_row(npc_key, self.model_ledger, unit_key, reason, unit['sourceIdentity']))
            return self.unit_outcome(self.model_ledger, unit_key, GAP_STATUS, reason, False)
        archive_copy = step_directory / MODEL_ARCHIVE_FILE_NAME
        link_or_copy_file(result['file'], archive_copy)
        clip_names_path = step_directory / CLIP_NAMES_FILE_NAME
        clip_names_path.write_bytes(clip_names_file_bytes(animation.clip_names))
        outputs = [file_output_record(self.model_ledger.lane_folder, path) for path in (archive_copy, clip_names_path)]
        self.seal(npc_key, self.model_ledger, unit_key, fingerprint, inputs, config, outputs, None)
        return self.unit_outcome(self.model_ledger, unit_key, PASS_STATUS, None, result['cacheHit'], outputs)

    def sound_package_exports(self, npcgrp_row_value):
        exports_by_stem = {}
        for _, _, reference in npc_sound_references(npcgrp_row_value):
            if reference == '' or package_stem(reference) in exports_by_stem:
                continue
            exports_by_stem[package_stem(reference)] = self.sound_exports_of_package(reference)
        return exports_by_stem

    def sound_exports_of_package(self, reference):
        paths = self.package_census.resolve_package_paths(reference, SOUND_PACKAGE_SUFFIXES)
        if len(paths) != 1:
            return SOUND_PACKAGE_NOT_IN_CLIENT_STATUS
        try:
            _, package = self.converter.package(paths[0])
        except ReferenceClientLockError:
            raise
        except ValueError:
            return SOUND_PACKAGE_REFUSED_STATUS
        return [export['object'] for export in package.exports if export['className'] == 'Sound']

    def sound_identity_gap_row(self, npc_key, unit_key, sound_identities):
        unresolved = [label for label in sound_identities['labels'] if label['gapReason']]
        if not unresolved:
            return None
        identity = decoded_table_identity(self.npcgrp)
        if QUALIFIED_OBJECT_NAME_PATTERN.fullmatch(unresolved[0]['reference']):
            identity['object'] = unresolved[0]['reference']
        evidence = self.profile_ledger.unit_step_directory(unit_key) / IDENTITY_RECORD_NAME
        return {'key': npc_key, 'part': NPC_PART_NAME, 'step': NPC_SOUND_IDENTITY_STEP, 'status': GAP_STATUS,
                'reason': unresolved[0]['gapReason'], 'sourceIdentity': identity,
                'evidence': evidence.relative_to(self.profile_ledger.lane_folder).as_posix()}

    def sealed_model_clip_names_file(self, model_unit_key):
        return sealed_output_bytes(self.model_ledger, self.model_ledger.sealed_receipt(model_unit_key), CLIP_NAMES_FILE_NAME)

    def model_unit_gap_rows(self, unit_key):
        return [row for row in self.model_ledger.sealed_receipt(unit_key)['gapRows'] if row['step'] == self.model_ledger.step]

    def sealed_pack_profiles(self, pack_recipe, rows):
        unit_keys = sorted({row.unit_key for row in rows})
        if not all(self.is_convertible_model_unit_sealed(self.units_by_key[unit_key]) for unit_key in unit_keys):
            return None
        passed_unit_keys = frozenset(unit_key for unit_key in unit_keys if not self.model_unit_gap_rows(unit_key))
        resolvable_rows = tuple(row for row in rows if row.unit_key in passed_unit_keys)
        clip_names_files = {unit_key: self.sealed_model_clip_names_file(unit_key) for unit_key in sorted(passed_unit_keys)}
        recipe = recipe_of_resolvable_profiles(pack_recipe, {row.npc_id for row in resolvable_rows}, clip_names_files)
        return SealedPackProfiles(passed_unit_keys, resolvable_rows, recipe, clip_names_files)

    def profile_gap_reason_and_identity(self, npc_id, row, model_unit_key, bundle_root, clip_names_file):
        name_rows = [name_row for name_row in self.npcname['data']['npc'] if name_row['id'] == npc_id]
        if len(name_rows) > 1:
            raise ConvertActorsError(f'npcname holds {len(name_rows)} rows for npc {npc_id}')
        if not name_rows:
            return NPC_NAME_ROW_MISSING_REASON, decoded_table_identity(self.npcname)
        if not name_rows[0]['name']:
            return NPC_NAME_EMPTY_REASON, decoded_table_identity(self.npcname)
        clip_names_files = {model_unit_key: clip_names_file}
        recipe = recipe_with_model_clip_names(npc_profile_recipe(npc_id, name_rows[0], row, model_unit_key, self.name_table), clip_names_files)
        class_identity = {**decoded_table_identity(self.npcgrp), 'object': row['class_name']}
        try:
            migrate_npc_profiles(self.client_access.root, recipe, bundle_root, clip_names_files)
        except ReferenceClientLockError:
            raise
        except ValueError as error:
            return CONVERTER_REFUSED_REASON_PREFIX + self.path_free_reason(error), class_identity
        excluded_profiles = json.loads((bundle_root / PROFILE_MANIFEST_FILE_NAME).read_bytes())['excludedProfiles']
        if excluded_profiles:
            return ACTOR_DEFAULT_UNRESOLVED_REASON_PREFIX + excluded_profiles[0]['field'], class_identity
        return None, None

    def convert_profile(self, npc_id, npc_key, row, model_unit_key, mesh_package_path):
        inputs = locked_input_records(sorted({self.npcgrp['source'], self.npcname['source'], mesh_package_path,
                                              *class_localization_input_paths(self.client_access, [row['class_name']])}))
        clip_names_file = self.sealed_model_clip_names_file(model_unit_key)
        config = {'npcId': npc_id, 'modelCatalogId': model_unit_key, 'modelClipNamesSha256': sha256_hex_digest(clip_names_file), 'nameTable': self.name_table,
                  'profileToolPins': self.profile_tool_pins()}
        fingerprint = self.profile_ledger.unit_fingerprint([record['sha256'] for record in inputs], config)
        if self.profile_ledger.is_sealed(npc_key, fingerprint):
            return self.sealed_outcome(npc_key, self.profile_ledger, npc_key)
        step_directory = self.profile_ledger.begin(npc_key, fingerprint)
        bundle_root = step_directory / PROFILE_BUNDLE_FOLDER
        try:
            sound_identities = label_npc_sound_identities(row, self.sound_package_exports(row))
            reason, source_identity = self.profile_gap_reason_and_identity(npc_id, row, model_unit_key, bundle_root, clip_names_file)
        except TRANSIENT_FAILURES as error:
            return self.unit_outcome(self.profile_ledger, npc_key, FAILED_STATUS, self.path_free_reason(error), False)
        identity_path = step_directory / IDENTITY_RECORD_NAME
        identity_path.write_bytes(canonical_json_bytes({'soundIdentities': sound_identities, 'effectBindings': npc_effect_binding_record(row)}))
        outputs = [file_output_record(self.profile_ledger.lane_folder, identity_path)]
        sound_gap_row = self.sound_identity_gap_row(npc_key, npc_key, sound_identities)
        self.step_gap_rows.replace(NPC_SOUND_IDENTITY_STEP, npc_key, sound_gap_row)
        step_gap_rows = [sound_gap_row] if sound_gap_row else []
        if reason is not None:
            self.seal(npc_key, self.profile_ledger, npc_key, fingerprint, inputs, config, outputs,
                      self.gap_row(npc_key, self.profile_ledger, npc_key, reason, source_identity), step_gap_rows)
            return self.unit_outcome(self.profile_ledger, npc_key, GAP_STATUS, reason, False)
        outputs += bundle_output_records(self.profile_ledger.lane_folder, bundle_root)
        self.seal(npc_key, self.profile_ledger, npc_key, fingerprint, inputs, config, outputs, None, step_gap_rows)
        return self.unit_outcome(self.profile_ledger, npc_key, PASS_STATUS, None, False, outputs)

    def write_store_records(self, model_unit_key, npc_key):
        model_receipt_outputs = self.sealed_outcome(npc_key, self.model_ledger, model_unit_key)['outputs']
        model_files, model_record = converted_model_store_files_and_record(
            model_unit_key, self.model_ledger.lane_output_path(model_receipt_outputs[0]['path']))
        profile_files, profile_record = profile_bundle_store_files_and_record(
            self.client_access.root, self.profile_ledger.unit_step_directory(npc_key) / PROFILE_BUNDLE_FOLDER)
        catalog, before = read_store_catalog(self.store_root)
        npc_id = int(npc_key.split(':', 1)[1])
        for record in catalog.get('npcProfiles', []):
            if record['id'] != profile_record['id'] and npc_id in profile_record_npc_ids(self.store_root, record):
                raise ConvertActorsError(f'{npc_key} already has a profile in lane record {record["id"]}; the NPC batch owns it')
        catalog = catalog_with_records_replaced(catalog, 'models', [model_record], model_record_capacity(self.census))
        catalog = catalog_with_records_replaced(catalog, 'npcProfiles', [profile_record], MAXIMUM_NPC_PROFILE_BUNDLES)
        for slice_name in ('models', 'npcProfiles'):
            catalog[slice_name] = sorted(catalog[slice_name], key=lambda record: record['id'])
        write_store(self.store_root, {**model_files, **profile_files}, before, json_bytes(catalog))


def npcgrp_row_for(npcgrp, npc_id):
    rows = [row for row in npcgrp['data']['npc'] if row['npc_id'] == npc_id]
    if len(rows) != 1:
        raise ConvertActorsError(f'npcgrp holds {len(rows)} rows for npc {npc_id}; the census covers npcgrp rows only')
    return rows[0]


def convert_npc(project_root, client_access, converter, npc_id, ledger_root, store_root=None):
    run = NpcConversionRun(project_root, client_access, converter, ledger_root, store_root or lane_store_root(project_root, LANE_NAME))
    npc_key = f'npc:{npc_id}'
    row = npcgrp_row_for(run.npcgrp, npc_id)
    model_outcome = run.convert_model(npc_key, row)
    if model_outcome['status'] != PASS_STATUS:
        return [model_outcome]
    mesh_package_path = run.units_by_key[model_outcome['key']]['sourceIdentity']['path']
    profile_outcome = run.convert_profile(npc_id, npc_key, row, model_outcome['key'], mesh_package_path)
    if profile_outcome['status'] == PASS_STATUS:
        run.write_store_records(model_outcome['key'], npc_key)
    return [model_outcome, profile_outcome]
