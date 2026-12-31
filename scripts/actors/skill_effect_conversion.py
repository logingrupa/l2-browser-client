from pathlib import Path
import hashlib
import json
import subprocess
import sys

from collections import Counter

from actors.effect_bundle_packing import native_class_closure, pack_items_by_class_closure
from actors.emitter_feature_coverage import read_emitter_feature_rules
from actors.npc_requests import CONVERTER_REFUSED_REASON_PREFIX, FAILED_STATUS, GAP_STATUS, TRANSIENT_FAILURES
from actors.actor_store_files import file_output_record
from actors.path_free_messages import path_free_reason
from actors.skill_agent_flying_time import SKILL_AGENT_CLASS_OBJECT, SkillEffectAgents
from actors.skill_binding_table import (DISPATCH_CANDIDATE_STATUSES, EFFECT_BUNDLE_CLASS_LIMIT_REASON_PREFIX, NO_EXACT_SKILLSOUND_ROW_REASON,
                                        REVIEWED_SOURCE_DISPATCH_STATUS, SKILLS_GAP_ROW_STEP, VISUAL_ROOT_STATUS, DecodedSkillTables,
                                        emitter_class_root_outcome, representative_skill_binding, skill_binding_gap_rows,
                                        skill_bindings_by_visual_root, visual_roots_in_first_key_order)
from actors.skill_bundle_step_names import (SKILL_DISPATCH_CLASS_STEP, SKILL_EFFECT_ROOT_STEP, SKILL_SOURCE_DISPATCH_STEP,
                                            SOURCE_BUNDLE_FOLDER, WEAPON_EFFECT_CLASS_STEP)
from native_store.step_source_modules import require_step_converter_sources_unchanged
from actors.skill_dispatch_class_conversion import (SKILL_DISPATCH_CLASS_BUNDLE_ID_PREFIX, SkillDispatchClassUnits,
                                                    skill_dispatch_class_bundle_id)
from actors.skill_source_dispatch_unit import SkillSourceDispatchUnits
from actors.skill_unit_inventory import skill_root_key
from actors.staged_effect_manifests import (STAGED_EFFECTS_FOLDER, STAGED_MANIFEST_NAME, emitter_feature_gap_roots_by_reason,
                                           read_staged_manifest, staged_emitter_classes, staged_emitter_feature_gaps,
                                           unbound_simulated_component_reason)
from actors.weapon_effect_class_units import WEAPON_EFFECT_CLASS_BUNDLE_ID_PREFIX, WeaponEffectClassUnits, weapon_effect_class_bundle_id
from native_assets import UMODEL_SHA256, implementation_hash
from native_assets_lib.gltf import json_bytes
from native_catalog.table_layouts.weapongrp_table_layout import WEAPONGRP_TABLE_LAYOUT
from native_catalog.tables import decode_table
from native_catalog.unreal_class_sources import UELIB_SHA256, SourcePackages, skill_actions
from native_catalog.ue2 import FormatError
from native_effect_bundle import migrate_effect_bundle
from native_assets_lib.class_default_inheritance import MAX_CLASSES
from native_assets_lib.class_defaults import ReferenceClientClassScripts
from native_assets_lib.emitter_classes import read_simulated_emitter_classes
from native_store.canonical_json import canonical_json_bytes
from native_store.catalog_record_replacement import catalog_with_records_replaced, catalog_without_records
from native_store.catalog_writer import add_store_file, read_store_catalog, write_store
from native_store.gap_rows import write_gap_rows
from native_store.unit_ledger import RECEIPT_RECORD_NAME, UnitLedger, locked_input_records
from reference_client_guard import ReferenceClientLockError

SKILL_EFFECT_ROOT_ALGORITHM_VERSION = 1
SKILL_EFFECT_COMPONENT_SUFFIX = 'native-description-action'
SKILL_ROOT_BUNDLE_ID_PREFIX = 'interlude:skill-root:'
ROOT_UNIT_KIND = 'root'
DISPATCH_CLASS_UNIT_KIND = 'dispatchClass'
SOURCE_DISPATCH_UNIT_KIND = 'sourceDispatch'
WEAPON_EFFECT_CLASS_UNIT_KIND = 'weaponEffectClass'
SUMMARY_NAME_BY_UNIT_KIND = {ROOT_UNIT_KIND: 'Roots', DISPATCH_CLASS_UNIT_KIND: 'DispatchClasses', SOURCE_DISPATCH_UNIT_KIND: 'SourceDispatches',
                             WEAPON_EFFECT_CLASS_UNIT_KIND: 'WeaponEffectClasses'}
SKILL_RUN_STEPS = (SKILL_EFFECT_ROOT_STEP, SKILL_DISPATCH_CLASS_STEP, SKILL_SOURCE_DISPATCH_STEP, WEAPON_EFFECT_CLASS_STEP)
EFFECT_STORE_FOLDER = 'effects'
ROOT_OUTCOME_RECORD_NAME = 'root-outcome.json'
CONVERTER_WORK_FOLDER = 'converter'
CONVERTED_ROOT_STATUS = 'converted'
MAXIMUM_SKILL_ROOT_CLASS_CLOSURE = MAX_CLASSES
DEFAULT_READER_CLASS_LIMIT_MESSAGE = 'Native class inheritance/dependency limit exceeded'
STAGE_SCRIPT_RELATIVE_PATH = 'scripts/stage-native-effect.mjs'
TOOL_IDENTITY_FILES = ('scripts/native_effect_bundle.py', 'scripts/native_effect_recipe.py', 'scripts/native_effect_source_selection.py',
                       'scripts/native_assets_lib/class_default_inheritance.py',
                       'scripts/native_assets_lib/object_property_values.py', 'scripts/native_assets_lib/emitter_classes.py',
                       STAGE_SCRIPT_RELATIVE_PATH, 'scripts/native_assets_lib/effect_readiness.py')
STAGE_TIMEOUT_SECONDS = 600


class SkillEffectConversionError(ValueError):
    pass


def skill_effect_component_id(skill_id, level):
    return f'interlude:skill:{skill_id}:level:{level}:{SKILL_EFFECT_COMPONENT_SUFFIX}'


def skill_root_bundle_id(visual_root):
    return SKILL_ROOT_BUNDLE_ID_PREFIX + visual_root


def skill_root_class_closure(packages, visual_root):
    root, package, item = packages.resolve(visual_root, 'SkillVisualEffect')
    stages, _ = skill_actions(package, item)
    closure = set(native_class_closure(packages, item['classObject']))
    for stage in stages:
        closure.update(native_class_closure(packages, stage['class']))
        effect_class = stage['properties'].get('EffectClass')
        if isinstance(effect_class, dict) and effect_class.get('object'):
            closure.update(native_class_closure(packages, effect_class['object']))
    return tuple(sorted(closure))


def class_limit_reason(visual_root, closure_of):
    packing = pack_items_by_class_closure([visual_root], closure_of, MAXIMUM_SKILL_ROOT_CLASS_CLOSURE + 1, 1)
    if packing.over_limit_items:
        return f'{EFFECT_BUNDLE_CLASS_LIMIT_REASON_PREFIX}{len(closure_of(visual_root))}'
    return None


def stage_effect_bundle(project_root, bundle_root, effects_root):
    command = ['node', str(Path(project_root) / STAGE_SCRIPT_RELATIVE_PATH), '--bundle', str(bundle_root), '--output', str(effects_root),
               '--python', sys.executable]
    run = subprocess.run(command, capture_output=True, text=True, timeout=STAGE_TIMEOUT_SECONDS, stdin=subprocess.DEVNULL, check=False)
    if run.returncode:
        raise SkillEffectConversionError(run.stderr.strip().splitlines()[-1] if run.stderr.strip() else 'native effect stage failed')
    return json.loads(run.stdout)['manifestSha256']


def add_staged_effect_store_files(files, staged_root, manifest_sha256):
    for path in sorted(staged_root.rglob('*')):
        if path.is_file():
            add_store_file(files, f'{EFFECT_STORE_FOLDER}/{manifest_sha256}/{path.relative_to(staged_root).as_posix()}', path.read_bytes())


def skill_effect_component_record(skill_id, level, visual_root, manifest_sha256, effect_agent):
    return {'id': skill_effect_component_id(skill_id, level), 'bundleId': skill_root_bundle_id(visual_root),
            'manifest': f'/l2/{EFFECT_STORE_FOLDER}/{manifest_sha256}/{STAGED_MANIFEST_NAME}', 'manifestSha256': manifest_sha256,
            'effectAgent': effect_agent}


def skill_source_dispatch_component_record(record_id, manifest_sha256):
    return {'id': record_id, 'manifest': f'/l2/{EFFECT_STORE_FOLDER}/{manifest_sha256}/{STAGED_MANIFEST_NAME}', 'manifestSha256': manifest_sha256}


def class_component_record(bundle_id, manifest_sha256):
    return {'id': bundle_id, 'bundleId': bundle_id, 'manifest': f'/l2/{EFFECT_STORE_FOLDER}/{manifest_sha256}/{STAGED_MANIFEST_NAME}',
            'manifestSha256': manifest_sha256}


def skill_dispatch_class_component_record(effect_object, manifest_sha256):
    return class_component_record(skill_dispatch_class_bundle_id(effect_object), manifest_sha256)


def weapon_effect_class_component_record(effect_object, manifest_sha256):
    return class_component_record(weapon_effect_class_bundle_id(effect_object), manifest_sha256)


class SkillEffectConversionRun:
    def __init__(self, project_root, client_access, store_root, ledger_root, packages=None):
        self.project_root, self.client_access, self.store_root = Path(project_root), client_access, Path(store_root)
        self.tables = DecodedSkillTables(project_root, client_access.root)
        self.bindings_by_root = skill_bindings_by_visual_root(self.tables.binding_rows)
        self.ledger = UnitLedger(ledger_root, SKILL_EFFECT_ROOT_STEP, SKILL_EFFECT_ROOT_ALGORITHM_VERSION)
        self.simulated_emitter_classes = read_simulated_emitter_classes(project_root)
        self.emitter_feature_rules = read_emitter_feature_rules(project_root)
        self.packages = packages or SourcePackages(client_access.root)
        self.effect_agents = SkillEffectAgents(self.packages, ReferenceClientClassScripts(client_access.root), self.ledger.work_root,
                                               (SKILL_AGENT_CLASS_OBJECT,))
        self.tool_identity = {'umodelSha256': UMODEL_SHA256, 'uelibSha256': UELIB_SHA256, 'converterSha256': implementation_hash(),
                              **{path: hashlib.sha256((self.project_root / path).read_bytes()).hexdigest() for path in TOOL_IDENTITY_FILES}}
        self.input_records = locked_input_records(sorted({self.tables.skill_table['source'], self.tables.sound_table['source']}))
        self.dispatch_classes = SkillDispatchClassUnits(self, self.tables.dispatch_candidates['document'], self.tables.binding_rows)
        self.source_dispatches = SkillSourceDispatchUnits(self, self.tables.binding_rows)
        weapongrp_table = decode_table(client_access.root, WEAPONGRP_TABLE_LAYOUT)
        self.weapon_effect_classes = WeaponEffectClassUnits(self, weapongrp_table, locked_input_records([weapongrp_table['source']]))

    def root_work(self, visual_root):
        representative = representative_skill_binding(self.bindings_by_root[visual_root])
        config = {'visualRoot': visual_root, 'representativeKey': representative['key'] if representative else None,
                  'tools': self.tool_identity}
        fingerprint = self.ledger.unit_fingerprint([record['sha256'] for record in self.input_records], config)
        return skill_root_key(visual_root), representative, config, fingerprint

    def sealed_bundle_outcome(self, ledger, unit_key, fingerprint, outcome_record_name):
        if not ledger.is_sealed(unit_key, fingerprint):
            return None
        step_directory = ledger.unit_step_directory(unit_key)
        return {**json.loads((step_directory / outcome_record_name).read_bytes()),
                'evidence': (step_directory / RECEIPT_RECORD_NAME).relative_to(ledger.lane_folder).as_posix()}

    def sealed_root_outcome(self, visual_root):
        unit_key, _, _, fingerprint = self.root_work(visual_root)
        return self.sealed_bundle_outcome(self.ledger, unit_key, fingerprint, ROOT_OUTCOME_RECORD_NAME)

    def convert_bundle_unit(self, ledger, unit_key, config, fingerprint, input_records, outcome_record_name, bundle_outcome):
        if ledger.is_sealed(unit_key, fingerprint):
            return {'key': unit_key, 'status': 'skipped', 'reason': 'already sealed', 'cacheHit': True}
        step_directory = ledger.begin(unit_key, fingerprint)
        try:
            outcome = bundle_outcome(step_directory)
        except ReferenceClientLockError:
            raise
        except TRANSIENT_FAILURES as error:
            return {'key': unit_key, 'status': FAILED_STATUS, 'reason': path_free_reason(str(error), self.client_access.root, step_directory),
                    'cacheHit': False}
        outcome_path = step_directory / outcome_record_name
        outcome_path.write_bytes(canonical_json_bytes(outcome))
        staged_files = sorted(path for path in (step_directory / STAGED_EFFECTS_FOLDER).rglob('*') if path.is_file()) \
            if outcome['status'] == CONVERTED_ROOT_STATUS else []
        outputs = [file_output_record(ledger.lane_folder, path) for path in [outcome_path, *staged_files]]
        ledger.seal(unit_key, fingerprint, {'config': config, 'inputs': input_records, 'outputs': outputs, 'gapRows': []})
        return {'key': unit_key, 'status': outcome['status'], 'reason': outcome['reason'], 'cacheHit': False}

    def convert_root(self, visual_root):
        unit_key, representative, config, fingerprint = self.root_work(visual_root)
        return self.convert_bundle_unit(self.ledger, unit_key, config, fingerprint, self.input_records, ROOT_OUTCOME_RECORD_NAME,
                                        lambda step_directory: self.root_conversion_outcome(visual_root, representative, step_directory))

    def gap_outcome(self, reason):
        return {'status': GAP_STATUS, 'reason': reason, 'emitterClasses': [], 'manifestSha256': None}

    def root_conversion_outcome(self, visual_root, representative, step_directory):
        effect_agent = self.effect_agents.effect_agent(visual_root)
        return {**self.root_bundle_outcome(visual_root, representative, step_directory), 'effectAgent': effect_agent}

    def root_bundle_outcome(self, visual_root, representative, step_directory):
        if representative is None:
            return self.gap_outcome(NO_EXACT_SKILLSOUND_ROW_REASON)
        recipe = {'schemaVersion': 1, 'id': skill_root_bundle_id(visual_root), 'skillId': representative['skillId'],
                  'level': representative['level']}
        return self.migrated_bundle_outcome(recipe, visual_root, lambda root: skill_root_class_closure(self.packages, root), step_directory)

    def refused_bundle_outcome(self, error, step_directory):
        message = str(error)
        if DEFAULT_READER_CLASS_LIMIT_MESSAGE in message:
            return self.gap_outcome(f'{EFFECT_BUNDLE_CLASS_LIMIT_REASON_PREFIX}{MAX_CLASSES + 1}')
        return self.gap_outcome(CONVERTER_REFUSED_REASON_PREFIX + path_free_reason(message, self.client_access.root, step_directory))

    def migrated_bundle_outcome(self, recipe, closure_item, closure_of, step_directory):
        try:
            limit_reason = class_limit_reason(closure_item, closure_of)
            if limit_reason is not None:
                return self.gap_outcome(limit_reason)
            migrate_effect_bundle(self.client_access.root, recipe, step_directory / SOURCE_BUNDLE_FOLDER,
                                  self.ledger.lane_folder / CONVERTER_WORK_FOLDER)
            manifest_sha256 = stage_effect_bundle(self.project_root, step_directory / SOURCE_BUNDLE_FOLDER,
                                                  step_directory / STAGED_EFFECTS_FOLDER)
        except (FormatError, SkillEffectConversionError) as error:
            return self.refused_bundle_outcome(error, step_directory)
        manifest = read_staged_manifest(step_directory, manifest_sha256)
        return {'status': CONVERTED_ROOT_STATUS, 'reason': None, 'emitterClasses': staged_emitter_classes(manifest),
                'manifestSha256': manifest_sha256}

    def published_bundle_outcome(self, step_directory, sealed):
        if sealed['status'] != CONVERTED_ROOT_STATUS:
            return {**sealed, 'converted': False}
        manifest = read_staged_manifest(step_directory, sealed['manifestSha256'])
        unbound_reason = unbound_simulated_component_reason(manifest, self.simulated_emitter_classes)
        if unbound_reason is not None:
            return {**sealed, 'status': GAP_STATUS, 'reason': unbound_reason, 'converted': False}
        status, reason = emitter_class_root_outcome(sealed['emitterClasses'], self.simulated_emitter_classes)
        feature_gaps = staged_emitter_feature_gaps(manifest, self.emitter_feature_rules)
        if status != GAP_STATUS and feature_gaps:
            status, reason = GAP_STATUS, feature_gaps[0]['reason']
        return {**sealed, 'status': status, 'reason': reason, 'converted': True, 'emitterFeatureGaps': feature_gaps}

    def root_outcomes(self):
        outcomes = {}
        for visual_root in self.bindings_by_root:
            sealed = self.sealed_root_outcome(visual_root)
            if sealed is not None:
                outcomes[visual_root] = self.published_bundle_outcome(self.ledger.unit_step_directory(skill_root_key(visual_root)), sealed)
        return outcomes

    def write_gap_rows(self, root_outcomes, source_dispatch_outcomes):
        rows = skill_binding_gap_rows(self.tables.binding_rows, root_outcomes, source_dispatch_outcomes, self.tables.skill_table_identity)
        write_gap_rows(self.project_root, self.ledger.lane_name, SKILLS_GAP_ROW_STEP, rows)
        return rows

    def add_class_records(self, files, records, class_units, class_outcomes, component_record):
        for effect_object, outcome in sorted(class_outcomes.items()):
            if outcome['converted']:
                unit_key = class_units.class_work(effect_object)[0]
                staged_root = class_units.ledger.unit_step_directory(unit_key) / STAGED_EFFECTS_FOLDER / outcome['manifestSha256']
                add_staged_effect_store_files(files, staged_root, outcome['manifestSha256'])
                records.append(component_record(effect_object, outcome['manifestSha256']))

    def write_store_records(self, root_outcomes, class_outcomes, source_dispatch_outcomes, weapon_class_outcomes):
        catalog, before = read_store_catalog(self.store_root)
        catalog['effectComponents'] = [record for record in catalog.get('effectComponents', [])
                                       if not str(record.get('bundleId', '')).startswith((SKILL_ROOT_BUNDLE_ID_PREFIX,
                                                                                         SKILL_DISPATCH_CLASS_BUNDLE_ID_PREFIX,
                                                                                         WEAPON_EFFECT_CLASS_BUNDLE_ID_PREFIX))]
        catalog = catalog_without_records(catalog, 'effectComponents',
                                          {outcome['recordId'] for outcome in source_dispatch_outcomes.values() if not outcome['converted']})
        files, records = {}, []
        for visual_root, outcome in sorted(root_outcomes.items()):
            if not outcome['converted']:
                continue
            staged_root = self.ledger.unit_step_directory(skill_root_key(visual_root)) / STAGED_EFFECTS_FOLDER / outcome['manifestSha256']
            add_staged_effect_store_files(files, staged_root, outcome['manifestSha256'])
            records += [skill_effect_component_record(binding['skillId'], binding['level'], visual_root, outcome['manifestSha256'],
                                                      outcome['effectAgent']) for binding in self.bindings_by_root[visual_root]]
        self.add_class_records(files, records, self.dispatch_classes, class_outcomes, skill_dispatch_class_component_record)
        self.add_class_records(files, records, self.weapon_effect_classes, weapon_class_outcomes, weapon_effect_class_component_record)
        for outcome in source_dispatch_outcomes.values():
            if not outcome['converted']:
                continue
            staged_root = self.source_dispatches.ledger.unit_step_directory(outcome['unitKey']) / STAGED_EFFECTS_FOLDER / outcome['manifestSha256']
            add_staged_effect_store_files(files, staged_root, outcome['manifestSha256'])
            records.append(skill_source_dispatch_component_record(outcome['recordId'], outcome['manifestSha256']))
        if records:
            catalog = catalog_with_records_replaced(catalog, 'effectComponents', records, len(self.tables.binding_rows)
                                                    + len(self.dispatch_classes.classes) + len(self.source_dispatches.bindings)
                                                    + len(self.weapon_effect_classes.item_ids_by_class))
        catalog['effectComponents'] = sorted(catalog.get('effectComponents', []), key=lambda record: record['id'])
        after = json_bytes(catalog)
        return write_store(self.store_root, files, before, after)

    def finish(self):
        root_outcomes = self.root_outcomes()
        class_outcomes = self.dispatch_classes.class_outcomes()
        source_dispatch_outcomes = self.source_dispatches.source_dispatch_outcomes()
        gap_rows = self.write_gap_rows(root_outcomes, source_dispatch_outcomes)
        store = self.write_store_records(root_outcomes, class_outcomes, source_dispatch_outcomes, self.weapon_effect_classes.class_outcomes())
        return {'store': store, 'gapRowStatuses': {status: sum(1 for row in gap_rows if row['status'] == status)
                                                   for status in sorted({row['status'] for row in gap_rows})},
                'emitterFeatureGapRoots': emitter_feature_gap_roots_by_reason(root_outcomes)}


def binding_of_skill(run, skill_id, level):
    matches = [row for row in run.tables.binding_rows if row['skillId'] == skill_id and row['level'] == level]
    if len(matches) != 1:
        raise SkillEffectConversionError(f'skillgrp has no row for skill {skill_id} level {level}')
    return matches[0]


def candidate_classes_of_binding(binding):
    return sorted({effect_object for entry in binding['dispatchCandidates'] for effect_object in entry['candidateClasses']})


def convert_skill(run, skill_id, level):
    binding = binding_of_skill(run, skill_id, level)
    if binding['status'] == VISUAL_ROOT_STATUS:
        outcomes = [run.convert_root(binding['visualRoot'])]
    elif binding['status'] in DISPATCH_CANDIDATE_STATUSES:
        outcomes = [run.dispatch_classes.convert_class(effect_object) for effect_object in candidate_classes_of_binding(binding)]
    elif binding['status'] == REVIEWED_SOURCE_DISPATCH_STATUS:
        outcomes = [run.source_dispatches.convert_source_dispatch(binding['key'])]
    else:
        outcomes = [{'key': binding['key'], 'status': binding['status'], 'reason': binding['reason'], 'cacheHit': False}]
    return outcomes, run.finish()


def pending_skill_units(run):
    for visual_root in visual_roots_in_first_key_order(run.tables.binding_rows):
        unit_key, _, _, fingerprint = run.root_work(visual_root)
        yield ROOT_UNIT_KIND, visual_root, run.ledger.is_sealed(unit_key, fingerprint)
    for effect_object in run.dispatch_classes.classes_in_first_row_order():
        yield DISPATCH_CLASS_UNIT_KIND, effect_object, run.dispatch_classes.is_sealed(effect_object)
    for binding_key in run.source_dispatches.keys_in_skill_order():
        yield SOURCE_DISPATCH_UNIT_KIND, binding_key, run.source_dispatches.is_sealed(binding_key)
    for effect_object in run.weapon_effect_classes.classes_in_item_order():
        yield WEAPON_EFFECT_CLASS_UNIT_KIND, effect_object, run.weapon_effect_classes.is_sealed(effect_object)


def convert_skill_unit(run, unit_kind, unit_name):
    converters = {ROOT_UNIT_KIND: run.convert_root, DISPATCH_CLASS_UNIT_KIND: run.dispatch_classes.convert_class,
                  SOURCE_DISPATCH_UNIT_KIND: run.source_dispatches.convert_source_dispatch,
                  WEAPON_EFFECT_CLASS_UNIT_KIND: run.weapon_effect_classes.convert_class}
    if unit_kind not in converters:
        raise SkillEffectConversionError(f'unknown skill unit kind {unit_kind}')
    return converters[unit_kind](unit_name)


def selected_skill_units(run, limit):
    selected, already_sealed = [], Counter()
    for unit_kind, unit_name, sealed in pending_skill_units(run):
        if len(selected) >= limit:
            break
        if sealed:
            already_sealed[unit_kind] += 1
        else:
            selected.append((unit_kind, unit_name))
    return selected, already_sealed


def skill_batch_summary(run, selected, already_sealed):
    for step in SKILL_RUN_STEPS:
        require_step_converter_sources_unchanged(run.ledger.lane_name, step)
    converted = Counter(unit_kind for unit_kind, _ in selected)
    return {**run.finish(), **{f'{prefix}{summary_name}': counts[unit_kind] for unit_kind, summary_name in SUMMARY_NAME_BY_UNIT_KIND.items()
                               for prefix, counts in (('converted', converted), ('alreadySealed', already_sealed))}}


def convert_skill_batch_slice(run, limit, preflight):
    selected, already_sealed = selected_skill_units(run, limit)
    outcomes = []
    for unit_kind, unit_name in selected:
        preflight()
        outcomes.append(convert_skill_unit(run, unit_kind, unit_name))
    return outcomes, skill_batch_summary(run, selected, already_sealed)


def printed_skill_outcome(outcome):
    return {key: outcome[key] for key in ('key', 'status', 'reason', 'cacheHit')}


def skill_outcomes_failed(outcomes):
    return any(outcome['status'] == FAILED_STATUS for outcome in outcomes)

