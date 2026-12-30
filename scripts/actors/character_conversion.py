import json
from collections import namedtuple
from pathlib import Path

from actors.actor_package_census import MESH_PACKAGE_SUFFIXES, TEXTURE_PACKAGE_SUFFIXES, ActorPackageCensus
from actors.actor_unit_inventory import ACTOR_UNIT_CENSUS_RELATIVE_PATH, model_record_capacity, decoded_table_identity
from actors.character_class_sources import read_character_class_sources
from actors.character_head_part_routes import decoded_skeleton_summary, generated_with_head_part_routes
from actors.animation_clip_name_matching import archive_animation_clip_names
from actors.character_player_profiles import CLIP_BINDING_FILE_NAME, clip_binding_reason, family_clip_binding
from actors.character_animation_family_recipe import read_character_animation_families
from actors.character_hair_recipe import read_character_hair_parts
from actors.character_localization_sections import LocalizationSectionRefusals
from actors.character_requests import (CHARACTER_STEP, CLASSINFO_TABLE_NAME, CLASS_SOURCES_ROUTE, GAP_STATUS, CharacterRequestError,
                                       build_character_request, character_gap_rows, character_key, chargrp_row_at, is_padding_row,
                                       resolve_character_actor_class)
from actors.npc_requests import (CONVERTER_REFUSED_REASON_PREFIX, FAILED_STATUS, PASS_STATUS, TRANSIENT_FAILURES,
                                 animation_reference_gap_reason, serialized_animation_reference)
from actors.path_free_messages import path_free_reason
from actors.actor_store_files import file_output_record
from native_store.catalog_record_replacement import catalog_with_records_replaced, write_catalog_without_record
from native_store.converted_model_store_files import MODEL_ARCHIVE_FILE_NAME, converted_model_store_files_and_record
from data.lane_unit_outcomes import replace_step_gap_row
from native_assets import UMODEL_SHA256, implementation_hash
from native_assets_lib.gltf import json_bytes
from native_catalog.table_layouts.chargrp_table_layout import CHARGRP_TABLE_LAYOUT
from native_store.catalog_index_keys import character_model_record_id
from native_store.canonical_json import canonical_json_bytes
from native_store.catalog_writer import read_store_catalog, write_store
from native_store.data_ui_table_manifest import data_ui_table_manifest
from native_store.linked_file_copy import link_or_copy_file
from native_store.unit_ledger import RECEIPT_RECORD_NAME, UnitLedger, locked_input_records
from reference_client_guard import ReferenceClientLockError

CHARACTER_ALGORITHM_VERSION = 1
CHARACTER_LANE_NAME = 'actors'
PADDING_STATUS = 'padding'
CharacterSources = namedtuple('CharacterSources', 'chargrp classinfo hair_parts read_class_definition class_sources animation_families '
                                                   'reference_client_origin localization_section_refusal')


class LazyClassDefinitionReader:
    def __init__(self, client_root, work_root):
        self.client_root, self.work_root, self.reader = Path(client_root), Path(work_root), None

    def save(self, relative_path, payload):
        path = self.work_root / 'saved' / relative_path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(payload)
        return relative_path

    def __call__(self, reference):
        if self.reader is None:
            from native_catalog.unreal_class_sources import SourcePackages
            from native_assets_lib.class_default_inheritance import DefaultReader
            self.reader = DefaultReader(self.client_root, SourcePackages(self.client_root), self.work_root, self.save, None)
        return self.reader.get(reference)


def reference_client_origin(client_access):
    return {'host': client_access.lock.document['referenceHost'], 'root': client_access.lock.document['referenceRoot']}


def read_character_sources(project_root, client_access, decode_table, class_work_root):
    animation_families = read_character_animation_families(project_root)
    return CharacterSources(decode_table(client_access.root, CHARGRP_TABLE_LAYOUT), data_ui_table_manifest(project_root, CLASSINFO_TABLE_NAME),
                            read_character_hair_parts(project_root), LazyClassDefinitionReader(client_access.root, class_work_root),
                            read_character_class_sources(project_root), animation_families, reference_client_origin(client_access),
                            LocalizationSectionRefusals(client_access, animation_families['source']))


def model_gap_reason(census_reason, generated):
    if census_reason:
        return census_reason
    return None if generated['request'] else generated['gaps'][0]['reason']


def manifest_source_sha256(manifest):
    return manifest['sourceSha256'] if manifest else None


class CharacterConversionRun:
    def __init__(self, project_root, client_access, converter, ledger_root, store_root, sources):
        self.project_root, self.client_access, self.converter = Path(project_root), client_access, converter
        self.store_root, self.sources = store_root, sources
        self.census = json.loads((self.project_root / ACTOR_UNIT_CENSUS_RELATIVE_PATH).read_bytes())
        self.units_by_key = {unit['key']: unit for unit in self.census['units']}
        self.ledger = UnitLedger(ledger_root, CHARACTER_STEP, CHARACTER_ALGORITHM_VERSION)
        self.package_census = ActorPackageCensus(client_access, [])
        self.table_identity = decoded_table_identity(sources.chargrp)

    def actor_class(self, class_resolution):
        class_reference = class_resolution['class']
        if class_reference is None:
            return None
        definition = self.sources.read_class_definition(class_reference)
        package_sha256 = definition['source']['packageSha256']
        if class_resolution['route'] == CLASS_SOURCES_ROUTE:
            sourced = class_resolution['evidence']['classSources']
            if sourced['classPackageSha256'] != package_sha256:
                raise CharacterRequestError(f'{class_reference} package differs from the one {sourced["path"]} was searched in; '
                                            'rerun the class source search')
            join_source = {'source': sourced['path'], 'sha256': sourced['resultSha256']}
        else:
            classinfo = class_resolution['evidence']['classinfo']
            join_source = {'source': classinfo['table'], 'sha256': classinfo['sourceSha256']}
        return {'class': class_reference, 'packageSha256': package_sha256, 'properties': definition['properties'], 'joinSource': join_source}

    def unit_inputs(self, request):
        paths = {self.sources.chargrp['source']}
        for part in (request or {}).get('parts', []):
            paths.update(self.package_census.resolve_package_paths(part['package'] + '.' + part['object'], MESH_PACKAGE_SUFFIXES))
            paths.update(path for material in part['materials']
                         for path in self.package_census.resolve_package_paths(material.split('=', 1)[1], TEXTURE_PACKAGE_SUFFIXES))
        return locked_input_records(sorted(paths))

    def routed_head_parts(self, generated):
        try:
            return generated_with_head_part_routes(generated, lambda part: decoded_skeleton_summary(self.converter, part))
        except ReferenceClientLockError:
            raise
        except ValueError as error:
            reason = CONVERTER_REFUSED_REASON_PREFIX + path_free_reason(str(error), self.client_access.root, self.converter.output)
            return {**generated, 'request': None, 'headParts': [], 'gaps': [{'field': 'parts', 'reason': reason}] + generated['gaps']}

    def unit_work(self, row_index):
        row = chargrp_row_at(self.sources.chargrp, row_index)
        class_resolution = resolve_character_actor_class(self.sources.classinfo, self.sources.class_sources, row_index)
        generated = self.routed_head_parts(build_character_request(row, row_index, self.actor_class(class_resolution), self.sources))
        config = {'censusReason': self.units_by_key[character_key(row_index)]['reason'], 'classResolution': class_resolution,
                  'generated': generated, 'converterSha256': implementation_hash(), 'umodelSha256': UMODEL_SHA256,
                  'tableSources': {CLASSINFO_TABLE_NAME: manifest_source_sha256(self.sources.classinfo)},
                  'hairParts': {'path': self.sources.hair_parts['path'], 'sha256': self.sources.hair_parts['sha256']}}
        inputs = self.unit_inputs(generated['request'])
        return generated, config, inputs, self.ledger.unit_fingerprint([record['sha256'] for record in inputs], config)

    def gap_row(self, row_index, reason):
        evidence = self.ledger.unit_step_directory(character_key(row_index)) / RECEIPT_RECORD_NAME
        return character_gap_rows(row_index, CHARACTER_STEP, GAP_STATUS, reason, self.table_identity,
                                  evidence.relative_to(self.ledger.lane_folder).as_posix())[0]

    def converted_model_reason(self, generated):
        root_mesh = generated['rootMesh']
        if root_mesh['reason']:
            return root_mesh['reason'], None
        try:
            _, package = self.converter.package(root_mesh['package'])
            mesh_export = self.converter.select(package, root_mesh['object'], 'SkeletalMesh')
            animation_reference = serialized_animation_reference(package, mesh_export)
            reason = animation_reference_gap_reason(animation_reference, package.package_name)
            if reason:
                return reason, None
            return None, self.converter.convert({**generated['request'], 'animation': animation_reference},
                                                bound_tables_by_name={CHARGRP_TABLE_LAYOUT.name: self.sources.chargrp})
        except ReferenceClientLockError:
            raise
        except ValueError as error:
            return CONVERTER_REFUSED_REASON_PREFIX + path_free_reason(str(error), self.client_access.root, self.converter.output), None

    def sealed_outcome(self, row_index):
        receipt = self.ledger.sealed_receipt(character_key(row_index))
        gap_rows = receipt['gapRows']
        replace_step_gap_row(self.project_root, CHARACTER_LANE_NAME, CHARACTER_STEP, character_key(row_index), gap_rows[0] if gap_rows else None)
        return self.outcome(row_index, gap_rows[0]['reason'] if gap_rows else None, True, receipt['outputs'])

    def outcome(self, row_index, reason, cache_hit, outputs):
        return {'key': character_key(row_index), 'chargrpIndex': row_index, 'step': CHARACTER_STEP,
                'status': GAP_STATUS if reason else PASS_STATUS, 'reason': reason, 'cacheHit': cache_hit, 'outputs': list(outputs)}

    def convert(self, row_index):
        if is_padding_row(chargrp_row_at(self.sources.chargrp, row_index)):
            return {'key': None, 'chargrpIndex': row_index, 'step': CHARACTER_STEP, 'status': PADDING_STATUS, 'reason': None,
                    'cacheHit': False, 'outputs': []}
        key = character_key(row_index)
        generated, config, inputs, fingerprint = self.unit_work(row_index)
        if self.ledger.is_sealed(key, fingerprint):
            return self.synchronize_model_record(row_index, self.sealed_outcome(row_index))
        step_directory = self.ledger.begin(key, fingerprint)
        model_reason = model_gap_reason(config['censusReason'], generated)
        outputs, binding = [], None
        if model_reason is None:
            try:
                model_reason, result = self.converted_model_reason(generated)
            except TRANSIENT_FAILURES as error:
                return {**self.outcome(row_index, path_free_reason(str(error), self.client_access.root, self.converter.output), False, []),
                        'status': FAILED_STATUS}
            if result is not None:
                archive_copy = step_directory / MODEL_ARCHIVE_FILE_NAME
                link_or_copy_file(result['file'], archive_copy)
                outputs.append(file_output_record(self.ledger.lane_folder, archive_copy))
                binding = self.sealed_clip_binding(row_index, generated, archive_copy, step_directory, outputs)
        reason = model_reason or generated['profileFields']['reason'] or (binding and clip_binding_reason(binding))
        gap_row = self.gap_row(row_index, reason) if reason else None
        self.ledger.seal(key, fingerprint, {'config': config, 'inputs': inputs, 'outputs': outputs, 'gapRows': [gap_row] if gap_row else []})
        replace_step_gap_row(self.project_root, CHARACTER_LANE_NAME, CHARACTER_STEP, key, gap_row)
        return self.synchronize_model_record(row_index, self.outcome(row_index, reason, False, outputs))

    def sealed_clip_binding(self, row_index, generated, archive_path, step_directory, outputs):
        families_of_class = generated['profileFields']['animationFamilies']
        if families_of_class is None:
            return None
        binding = family_clip_binding(families_of_class, archive_animation_clip_names(archive_path), character_model_record_id(row_index))
        binding_path = step_directory / CLIP_BINDING_FILE_NAME
        binding_path.write_bytes(canonical_json_bytes(binding))
        outputs.append(file_output_record(self.ledger.lane_folder, binding_path))
        return binding

    def synchronize_model_record(self, row_index, outcome):
        record_id = character_model_record_id(row_index)
        if not outcome['outputs']:
            write_catalog_without_record(self.store_root, 'models', record_id)
            return outcome
        files, record = converted_model_store_files_and_record(record_id, self.ledger.lane_output_path(outcome['outputs'][0]['path']))
        catalog, before = read_store_catalog(self.store_root)
        catalog = catalog_with_records_replaced(catalog, 'models', [record], model_record_capacity(self.census))
        catalog['models'] = sorted(catalog['models'], key=lambda existing: existing['id'])
        write_store(self.store_root, files, before, json_bytes(catalog))
        return outcome
