import json
from pathlib import Path
import shutil
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from actors import skill_effect_conversion
from actors.skill_effect_conversion import convert_skill_batch_slice, convert_skill_unit
from actors.skill_unit_workers import skill_run_identity
from actors.weapon_effect_class_units import WeaponEffectClassUnits
from native_catalog.ue2 import FormatError
from native_effect_recipe import validated_effect_recipe
from native_effect_source_selection import select_weapon_rows_naming_the_effect_class
from native_store.catalog_index_keys import SKILL_EFFECT_COMPONENT_ID_PATTERN
from support.synthetic_skill_agents import SYNTHETIC_CLIENT_ROOT
from test_skill_effect_batch_bookkeeping import POWER_STRIKE_RECIPE_RELATIVE_PATH, POWER_STRIKE_UNIT_KEY, SourceDispatchSkillEffectRun
from test_weapon_effect_classes import THROWN_ITEM_MESHES, thrown_weapon_rows, weapon_row, weapongrp_table

THROWN_EFFECT_CLASS = 'LineageEffect.e_u034_p'
THROWN_UNIT_KEY = 'weapon-effect-class:LineageEffect.e_u034_p'
THROWN_RECORD_ID = 'interlude:weapon-effect-class:LineageEffect.e_u034_p'
CLASS_PACKAGE_SHA256 = 'd' * 64
WEAPON_INPUT_RECORDS = [{'path': 'system/weapongrp.dat', 'sha256': 'c' * 64}]
MISSING_CLASS, AMBIGUOUS_PACKAGE_CLASS = 'Fixture.MissingThrow', 'Ambiguous.Throw'
REFUSAL_BY_CLASS_KEY = {MISSING_CLASS.casefold(): 'Native object missing/ambiguous: ' + MISSING_CLASS,
                        AMBIGUOUS_PACKAGE_CLASS.casefold(): 'Native package missing/ambiguous: Ambiguous'}


class ClassResolvingPackages:
    def __init__(self, skill_agent_packages):
        self.skill_agent_packages = skill_agent_packages
        self.resolved_class_references = []

    def resolve(self, reference, expected=None):
        if expected != 'Class':
            return self.skill_agent_packages.resolve(reference, expected)
        self.resolved_class_references.append(reference)
        if reference.casefold() in REFUSAL_BY_CLASS_KEY:
            raise FormatError(REFUSAL_BY_CLASS_KEY[reference.casefold()])
        return {'object': reference, 'packageSha256': CLASS_PACKAGE_SHA256}, None, None


class ThrownWeaponSkillEffectRun(SourceDispatchSkillEffectRun):
    def __init__(self, project_root, weapon_rows=None):
        super().__init__(project_root)
        self.client_access = SimpleNamespace(root=SYNTHETIC_CLIENT_ROOT)
        self.packages = ClassResolvingPackages(self.packages)
        self.weapon_effect_classes = WeaponEffectClassUnits(self, weapongrp_table(thrown_weapon_rows() if weapon_rows is None else weapon_rows),
                                                            WEAPON_INPUT_RECORDS)


class WeaponEffectClassUnitTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.project_root = Path(temporary_directory.name).resolve() / 'project'
        (self.project_root / 'artifacts').mkdir(parents=True)
        recipe_path = self.project_root / POWER_STRIKE_RECIPE_RELATIVE_PATH
        recipe_path.parent.mkdir(parents=True)
        shutil.copyfile(ROOT / POWER_STRIKE_RECIPE_RELATIVE_PATH, recipe_path)
        self.run = ThrownWeaponSkillEffectRun(self.project_root)

    def effect_component_records(self):
        return json.loads((self.run.store_root / 'catalog.json').read_bytes())['effectComponents']

    def thrown_records(self):
        return [record for record in self.effect_component_records() if record['id'] == THROWN_RECORD_ID]

    def weapon_unit_outcomes(self, outcomes):
        return [(outcome['key'], outcome['status'], outcome['reason']) for outcome in outcomes if outcome['key'].startswith('weapon-effect-class:')]

    def test_the_mesh_less_thrown_class_is_resolved_on_first_use_and_its_fingerprint_covers_package_items_tools_and_weapongrp(self):
        units = self.run.weapon_effect_classes
        self.assertEqual(units.classes_in_item_order(), [THROWN_EFFECT_CLASS])
        self.assertEqual(self.run.packages.resolved_class_references, [])
        unit_key, config, fingerprint = units.class_work(THROWN_EFFECT_CLASS)
        self.assertEqual((unit_key, units.ledger.step), (THROWN_UNIT_KEY, 'weapon-effect-class'))
        self.assertEqual(config, {'effectObject': THROWN_EFFECT_CLASS, 'packageSha256': CLASS_PACKAGE_SHA256, 'itemIds': [4028],
                                  'tools': self.run.tool_identity})
        self.assertEqual(fingerprint, units.ledger.unit_fingerprint(['c' * 64], config))
        self.assertFalse(units.is_sealed(THROWN_EFFECT_CLASS))
        self.assertEqual(self.run.packages.resolved_class_references, [THROWN_EFFECT_CLASS])
        units.input_records = [{'path': 'system/weapongrp.dat', 'sha256': 'e' * 64}]
        self.assertNotEqual(units.class_work(THROWN_EFFECT_CLASS)[2], fingerprint)
        units.input_records = WEAPON_INPUT_RECORDS
        units.package_resolution_by_class[THROWN_EFFECT_CLASS] = ('f' * 64, None)
        self.assertNotEqual(units.class_work(THROWN_EFFECT_CLASS)[2], fingerprint)

    def test_a_weapon_class_converts_from_a_weapon_row_recipe_seals_with_the_weapongrp_inputs_and_then_skips(self):
        outcome = convert_skill_unit(self.run, 'weaponEffectClass', THROWN_EFFECT_CLASS)
        self.assertEqual((outcome['key'], outcome['status']), (THROWN_UNIT_KEY, 'converted'))
        recipe = {'schemaVersion': 1, 'id': THROWN_RECORD_ID, 'weaponRows': {'table': 'weapongrp', 'field': 'effect', 'itemIds': [4028]},
                  'effectClasses': [{'object': THROWN_EFFECT_CLASS, 'packageSha256': CLASS_PACKAGE_SHA256}]}
        self.assertEqual(self.run.migrated_recipes, [recipe])
        self.assertEqual(validated_effect_recipe(recipe), recipe)
        self.assertEqual(self.run.weapon_effect_classes.ledger.sealed_receipt(THROWN_UNIT_KEY)['inputs'], WEAPON_INPUT_RECORDS)
        self.assertEqual(convert_skill_unit(self.run, 'weaponEffectClass', THROWN_EFFECT_CLASS)['status'], 'skipped')

    def test_the_batch_yields_the_weapon_class_after_roots_classes_and_source_dispatches_and_counts_it_against_the_limit(self):
        outcomes, summary = convert_skill_batch_slice(self.run, 7, lambda: None)
        self.assertEqual(outcomes[-1]['key'], POWER_STRIKE_UNIT_KEY)
        self.assertEqual((summary['convertedWeaponEffectClasses'], summary['alreadySealedWeaponEffectClasses']), (0, 0))
        outcomes, summary = convert_skill_batch_slice(self.run, 10, lambda: None)
        self.assertEqual([outcome['key'] for outcome in outcomes], [THROWN_UNIT_KEY])
        self.assertEqual((summary['convertedWeaponEffectClasses'], summary['alreadySealedWeaponEffectClasses']), (1, 0))
        outcomes, summary = convert_skill_batch_slice(self.run, 10, lambda: None)
        self.assertEqual((outcomes, summary['convertedWeaponEffectClasses'], summary['alreadySealedWeaponEffectClasses']), ([], 0, 1))

    def test_a_converted_weapon_class_adds_one_shared_record_that_no_skill_lookup_reads_and_a_later_finish_keeps(self):
        convert_skill_batch_slice(self.run, 10, lambda: None)
        [record] = self.thrown_records()
        self.assertEqual(record, {'id': THROWN_RECORD_ID, 'bundleId': THROWN_RECORD_ID, 'manifest': f'/l2/effects/{record["manifestSha256"]}/manifest.json',
                                  'manifestSha256': record['manifestSha256']})
        self.assertIsNone(SKILL_EFFECT_COMPONENT_ID_PATTERN.match(record['id']))
        self.assertTrue((self.run.store_root / 'effects' / record['manifestSha256'] / 'manifest.json').is_file())
        self.run.finish()
        ThrownWeaponSkillEffectRun(self.project_root).finish()
        self.assertEqual(self.thrown_records(), [record])

    def test_the_effect_component_capacity_counts_the_weapon_classes(self):
        with mock.patch.object(skill_effect_conversion, 'catalog_with_records_replaced',
                               wraps=skill_effect_conversion.catalog_with_records_replaced) as replacement:
            convert_skill_unit(self.run, 'weaponEffectClass', THROWN_EFFECT_CLASS)
            self.run.finish()
        [replacement_call] = replacement.call_args_list
        self.assertEqual(replacement_call.args[3], len(self.run.tables.binding_rows) + len(self.run.dispatch_classes.classes)
                         + len(self.run.source_dispatches.bindings) + 1)
        self.assertEqual([record['id'] for record in replacement_call.args[2]], [THROWN_RECORD_ID])

    def test_a_run_whose_thrown_rows_all_name_a_mesh_has_no_weapon_class_unit(self):
        mesh_rows = [weapon_row(item_id, 'LineageEffect.NSpear', mesh) for item_id, mesh in THROWN_ITEM_MESHES.items()]
        run = ThrownWeaponSkillEffectRun(self.project_root, mesh_rows)
        self.assertEqual(run.weapon_effect_classes.classes_in_item_order(), [])
        outcomes, _ = convert_skill_batch_slice(run, 10, lambda: None)
        self.assertNotIn('weapon-effect-class', {outcome['key'].split(':')[0] for outcome in outcomes})

    def test_an_unresolvable_or_ambiguous_class_seals_as_its_own_converter_refused_gap_and_the_batch_converts_the_next_class(self):
        rows = [weapon_row(1, MISSING_CLASS, ''), weapon_row(2, AMBIGUOUS_PACKAGE_CLASS, ''), *thrown_weapon_rows()]
        run = ThrownWeaponSkillEffectRun(self.project_root, rows)
        self.assertEqual(run.weapon_effect_classes.classes_in_item_order(), [MISSING_CLASS, AMBIGUOUS_PACKAGE_CLASS, THROWN_EFFECT_CLASS])
        outcomes, summary = convert_skill_batch_slice(run, 20, lambda: None)
        self.assertEqual(self.weapon_unit_outcomes(outcomes), [
            (f'weapon-effect-class:{MISSING_CLASS}', 'gap', f'converter-refused:Native object missing/ambiguous: {MISSING_CLASS}'),
            (f'weapon-effect-class:{AMBIGUOUS_PACKAGE_CLASS}', 'gap', 'converter-refused:Native package missing/ambiguous: Ambiguous'),
            (THROWN_UNIT_KEY, 'converted', None)])
        self.assertEqual(summary['convertedWeaponEffectClasses'], 3)
        self.assertEqual({effect_object: (outcome['status'], outcome['converted'])
                          for effect_object, outcome in run.weapon_effect_classes.class_outcomes().items()},
                         {MISSING_CLASS: ('gap', False), AMBIGUOUS_PACKAGE_CLASS: ('gap', False), THROWN_EFFECT_CLASS: ('pass', True)})
        self.assertEqual([record['id'] for record in self.effect_component_records() if record['id'].startswith('interlude:weapon-effect-class:')],
                         [THROWN_RECORD_ID])
        self.assertEqual(run.weapon_effect_classes.class_work(MISSING_CLASS)[1]['packageSha256'], None)
        self.assertEqual(self.weapon_unit_outcomes(convert_skill_batch_slice(run, 20, lambda: None)[0]), [])
        run.weapon_effect_classes.package_resolution_by_class[MISSING_CLASS] = (CLASS_PACKAGE_SHA256, None)
        self.assertFalse(run.weapon_effect_classes.is_sealed(MISSING_CLASS))

    def test_two_spellings_of_one_class_become_one_unit_named_by_the_first_row_whose_recipe_selects_both_rows(self):
        rows = [weapon_row(9002, 'Fixture.MeshlessThrow', ''), weapon_row(9001, 'fixture.MESHLESSTHROW', '')]
        run = ThrownWeaponSkillEffectRun(self.project_root, rows)
        self.assertEqual(run.weapon_effect_classes.classes_in_item_order(), ['Fixture.MeshlessThrow'])
        outcome = convert_skill_unit(run, 'weaponEffectClass', 'Fixture.MeshlessThrow')
        self.assertEqual((outcome['key'], outcome['status']), ('weapon-effect-class:Fixture.MeshlessThrow', 'converted'))
        [recipe] = run.migrated_recipes
        self.assertEqual((recipe['id'], recipe['weaponRows']['itemIds'], recipe['effectClasses'][0]['object']),
                         ('interlude:weapon-effect-class:Fixture.MeshlessThrow', [9001, 9002], 'Fixture.MeshlessThrow'))
        self.assertEqual(select_weapon_rows_naming_the_effect_class(weapongrp_table(rows), recipe['weaponRows']['itemIds'],
                                                                    recipe['effectClasses'][0]['object']), [rows[1], rows[0]])

    def test_the_worker_run_identity_carries_the_weapon_effect_class_converter_sources(self):
        identity = skill_run_identity(self.run)
        self.assertEqual(identity['weaponEffectClassSourcesSha256'], self.run.weapon_effect_classes.ledger.converter_sources_sha256)


if __name__ == '__main__':
    unittest.main()
