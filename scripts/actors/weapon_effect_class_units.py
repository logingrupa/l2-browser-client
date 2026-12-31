from actors.actor_unit_inventory import WEAPONGRP_TABLE_NAME
from actors.effect_bundle_packing import native_class_closure
from actors.skill_bundle_step_names import WEAPON_EFFECT_CLASS_STEP
from actors.weapon_effect_classes import WEAPONGRP_EFFECT_FIELD, weapon_effect_classes
from native_catalog.ue2 import FormatError
from native_store.unit_ledger import UnitLedger

WEAPON_EFFECT_CLASS_ALGORITHM_VERSION = 1
WEAPON_EFFECT_CLASS_BUNDLE_ID_PREFIX = 'interlude:weapon-effect-class:'
WEAPON_EFFECT_CLASS_OUTCOME_RECORD_NAME = 'weapon-effect-class-outcome.json'


def weapon_effect_class_bundle_id(effect_object):
    return WEAPON_EFFECT_CLASS_BUNDLE_ID_PREFIX + effect_object


def weapon_effect_class_key(effect_object):
    return f'{WEAPON_EFFECT_CLASS_STEP}:{effect_object}'


class WeaponEffectClassUnits:
    def __init__(self, run, weapongrp_table, input_records):
        self.run = run
        self.ledger = UnitLedger(run.ledger.work_root, WEAPON_EFFECT_CLASS_STEP, WEAPON_EFFECT_CLASS_ALGORITHM_VERSION)
        self.item_ids_by_class = weapon_effect_classes(weapongrp_table)
        self.input_records = input_records
        self.package_resolution_by_class = {}

    def classes_in_item_order(self):
        return sorted(self.item_ids_by_class, key=lambda effect_object: (self.item_ids_by_class[effect_object][0], effect_object))

    def class_package_resolution(self, effect_object):
        if effect_object not in self.package_resolution_by_class:
            try:
                self.package_resolution_by_class[effect_object] = (self.run.packages.resolve(effect_object, 'Class')[0]['packageSha256'], None)
            except FormatError as refusal:
                self.package_resolution_by_class[effect_object] = (None, refusal)
        return self.package_resolution_by_class[effect_object]

    def class_work(self, effect_object):
        package_sha256, _ = self.class_package_resolution(effect_object)
        config = {'effectObject': effect_object, 'packageSha256': package_sha256, 'itemIds': self.item_ids_by_class[effect_object],
                  'tools': self.run.tool_identity}
        fingerprint = self.ledger.unit_fingerprint([record['sha256'] for record in self.input_records], config)
        return weapon_effect_class_key(effect_object), config, fingerprint

    def is_sealed(self, effect_object):
        unit_key, _, fingerprint = self.class_work(effect_object)
        return self.ledger.is_sealed(unit_key, fingerprint)

    def weapon_effect_class_recipe(self, effect_object, package_sha256):
        return {'schemaVersion': 1, 'id': weapon_effect_class_bundle_id(effect_object),
                'weaponRows': {'table': WEAPONGRP_TABLE_NAME, 'field': WEAPONGRP_EFFECT_FIELD, 'itemIds': self.item_ids_by_class[effect_object]},
                'effectClasses': [{'object': effect_object, 'packageSha256': package_sha256}]}

    def class_conversion_outcome(self, effect_object, step_directory):
        package_sha256, refusal = self.class_package_resolution(effect_object)
        if refusal is not None:
            return self.run.refused_bundle_outcome(refusal, step_directory)
        return self.run.migrated_bundle_outcome(self.weapon_effect_class_recipe(effect_object, package_sha256), effect_object,
                                                lambda name: native_class_closure(self.run.packages, name), step_directory)

    def convert_class(self, effect_object):
        unit_key, config, fingerprint = self.class_work(effect_object)
        return self.run.convert_bundle_unit(self.ledger, unit_key, config, fingerprint, self.input_records, WEAPON_EFFECT_CLASS_OUTCOME_RECORD_NAME,
                                            lambda step_directory: self.class_conversion_outcome(effect_object, step_directory))

    def class_outcomes(self):
        outcomes = {}
        for effect_object in sorted(self.item_ids_by_class):
            unit_key, _, fingerprint = self.class_work(effect_object)
            sealed = self.run.sealed_bundle_outcome(self.ledger, unit_key, fingerprint, WEAPON_EFFECT_CLASS_OUTCOME_RECORD_NAME)
            if sealed is not None:
                outcomes[effect_object] = self.run.published_bundle_outcome(self.ledger.unit_step_directory(unit_key), sealed)
        return outcomes
