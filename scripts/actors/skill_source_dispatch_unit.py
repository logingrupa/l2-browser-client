import json

from actors.effect_bundle_packing import native_class_closure
from actors.skill_binding_table import (NO_EXACT_SKILLSOUND_ROW_REASON, REVIEWED_SOURCE_DISPATCH_STATUS,
                                        reviewed_source_dispatch_recipe_paths_by_key)
from actors.skill_bundle_step_names import SKILL_SOURCE_DISPATCH_STEP
from actors.skill_dispatch_placement import validate_skill_dispatch_placement
from native_store.converter_source_closure import lf_normalized_sha256
from native_store.unit_ledger import UnitLedger

SKILL_SOURCE_DISPATCH_ALGORITHM_VERSION = 1
SOURCE_DISPATCH_OUTCOME_RECORD_NAME = 'source-dispatch-outcome.json'


def skill_source_dispatch_key(skill_id, level):
    return f'{SKILL_SOURCE_DISPATCH_STEP}:{skill_id}:{level}'


def source_dispatch_class_closure(packages, recipe):
    return tuple(sorted({name for effect_class in recipe['effectClasses'] for name in native_class_closure(packages, effect_class['object'])}))


class SkillSourceDispatchUnits:
    def __init__(self, run, binding_rows):
        self.run = run
        self.ledger = UnitLedger(run.ledger.work_root, SKILL_SOURCE_DISPATCH_STEP, SKILL_SOURCE_DISPATCH_ALGORITHM_VERSION)
        self.bindings = {row['key']: row for row in binding_rows if row['status'] == REVIEWED_SOURCE_DISPATCH_STATUS}
        self.recipe_paths = reviewed_source_dispatch_recipe_paths_by_key(run.project_root) if self.bindings else {}

    def keys_in_skill_order(self):
        return sorted(self.bindings, key=lambda binding_key: (self.bindings[binding_key]['skillId'], self.bindings[binding_key]['level']))

    def unit_work(self, binding_key):
        binding = self.bindings[binding_key]
        recipe_path = self.run.project_root / self.recipe_paths[binding_key]
        recipe = json.loads(recipe_path.read_text(encoding='utf-8-sig'))
        validate_skill_dispatch_placement(recipe['sourceDispatch'])
        config = {'skillKey': binding_key, 'recipeSha256': lf_normalized_sha256(recipe_path), 'tools': self.run.tool_identity}
        fingerprint = self.ledger.unit_fingerprint([record['sha256'] for record in self.run.input_records], config)
        return skill_source_dispatch_key(binding['skillId'], binding['level']), recipe, config, fingerprint

    def is_sealed(self, binding_key):
        unit_key, _, _, fingerprint = self.unit_work(binding_key)
        return self.ledger.is_sealed(unit_key, fingerprint)

    def convert_source_dispatch(self, binding_key):
        unit_key, recipe, config, fingerprint = self.unit_work(binding_key)
        return self.run.convert_bundle_unit(self.ledger, unit_key, config, fingerprint, self.run.input_records,
                                            SOURCE_DISPATCH_OUTCOME_RECORD_NAME,
                                            lambda step_directory: self.source_dispatch_outcome(binding_key, recipe, step_directory))

    def source_dispatch_outcome(self, binding_key, recipe, step_directory):
        if self.bindings[binding_key]['soundRowOrdinal'] is None:
            return self.run.gap_outcome(NO_EXACT_SKILLSOUND_ROW_REASON)
        return self.run.migrated_bundle_outcome(recipe, recipe['id'], lambda _: source_dispatch_class_closure(self.run.packages, recipe),
                                                step_directory)

    def source_dispatch_outcomes(self):
        outcomes = {}
        for binding_key in sorted(self.bindings):
            unit_key, recipe, _, fingerprint = self.unit_work(binding_key)
            sealed = self.run.sealed_bundle_outcome(self.ledger, unit_key, fingerprint, SOURCE_DISPATCH_OUTCOME_RECORD_NAME)
            if sealed is not None:
                outcomes[binding_key] = {**self.run.published_bundle_outcome(self.ledger.unit_step_directory(unit_key), sealed),
                                         'recordId': recipe['id'], 'unitKey': unit_key}
        return outcomes
