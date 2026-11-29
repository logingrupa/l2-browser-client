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
from actors.skill_effect_conversion import SkillEffectConversionRun, convert_skill
from actors.skill_source_dispatch_unit import SkillSourceDispatchUnits, source_dispatch_class_closure
from native_assets_lib.gltf import json_bytes
from native_catalog.ue2 import FormatError
from native_store.store_paths import lane_gap_rows_path
from test_skill_effect_batch_bookkeeping import (POWER_STRIKE_BINDING_ROW, POWER_STRIKE_RECIPE_RELATIVE_PATH, POWER_STRIKE_RECORD_ID,
                                                 SERVED_POWER_STRIKE_RECORD, SourceDispatchSkillEffectRun, rewrite_recipe)

INIT_CLASS, SHOT_CLASS = 'LineageEffect.s_u002_a', 'LineageEffect.p_u004_a'
NATIVE_SUPERCLASS_BY_CLASS = {INIT_CLASS: 'Engine.Emitter', SHOT_CLASS: 'Engine.Emitter', 'Engine.Emitter': 'Engine.Actor',
                              'Engine.Actor': 'Core.Object', 'Core.Object': None}
REFUSED_MIGRATION_MESSAGE = 'Reviewed native dispatch check failed: init/selector'


class ClassChainPackages:
    def resolve(self, reference, export_kind):
        return {'object': reference}, self, {'superIndex': NATIVE_SUPERCLASS_BY_CLASS[reference]}

    def object_name(self, super_index):
        return super_index


class RefusableSourceDispatchRun(SourceDispatchSkillEffectRun):
    def __init__(self, project_root, power_strike_binding_row=POWER_STRIKE_BINDING_ROW):
        super().__init__(project_root)
        self.tables.binding_rows = [power_strike_binding_row, *self.tables.binding_rows[1:]]
        self.source_dispatches = SkillSourceDispatchUnits(self, self.tables.binding_rows)
        self.refuse_migration = False

    def migrated_bundle_outcome(self, recipe, closure_item, closure_of, step_directory):
        if self.refuse_migration:
            return SkillEffectConversionRun.migrated_bundle_outcome(self, recipe, closure_item, closure_of, step_directory)
        return super().migrated_bundle_outcome(recipe, closure_item, closure_of, step_directory)


class SkillSourceDispatchUnitOutcomeTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.project_root = Path(temporary_directory.name).resolve() / 'project'
        (self.project_root / 'artifacts').mkdir(parents=True)
        self.recipe_path = self.project_root / POWER_STRIKE_RECIPE_RELATIVE_PATH
        self.recipe_path.parent.mkdir(parents=True)
        shutil.copyfile(ROOT / POWER_STRIKE_RECIPE_RELATIVE_PATH, self.recipe_path)

    def make_run(self, power_strike_binding_row=POWER_STRIKE_BINDING_ROW):
        run = RefusableSourceDispatchRun(self.project_root, power_strike_binding_row)
        run.packages = ClassChainPackages()
        run.client_access = SimpleNamespace(root=self.project_root / 'client')
        return run

    def power_strike_records(self, run):
        catalog = json.loads((run.store_root / 'catalog.json').read_bytes())
        return [record for record in catalog['effectComponents'] if record['id'] == POWER_STRIKE_RECORD_ID]

    def power_strike_gap_row(self):
        rows = json.loads(lane_gap_rows_path(self.project_root, 'actors', 'skills').read_bytes())['rows']
        [row] = [(row['status'], row['reason']) for row in rows if row['key'] == 'skill:3:1']
        return row

    def test_the_class_closure_is_the_union_of_the_init_and_shot_class_chains(self):
        recipe = json.loads(self.recipe_path.read_bytes())
        self.assertEqual([effect_class['object'] for effect_class in recipe['effectClasses']], [INIT_CLASS, SHOT_CLASS])
        self.assertEqual(source_dispatch_class_closure(ClassChainPackages(), recipe),
                         ('Core.Object', 'Engine.Actor', 'Engine.Emitter', SHOT_CLASS, INIT_CLASS))

    def test_a_binding_without_an_exact_sound_row_seals_a_gap_and_writes_no_record(self):
        run = self.make_run({**POWER_STRIKE_BINDING_ROW, 'soundRowOrdinal': None})
        outcomes, _ = convert_skill(run, 3, 1)
        self.assertEqual([(outcome['status'], outcome['reason']) for outcome in outcomes], [('gap', 'no-exact-skillsound-row')])
        self.assertEqual(run.migrated_recipes, [])
        self.assertTrue(run.source_dispatches.is_sealed('skill:3:1'))
        self.assertEqual(self.power_strike_records(run), [])
        self.assertEqual(self.power_strike_gap_row(), ('gap', 'no-exact-skillsound-row'))

    def test_the_real_migration_receives_the_recipe_and_its_class_closure_and_a_refusal_seals_a_gap(self):
        run = self.make_run()
        run.refuse_migration = True
        with mock.patch.object(skill_effect_conversion, 'class_limit_reason', wraps=skill_effect_conversion.class_limit_reason) as limit_check, \
                mock.patch.object(skill_effect_conversion, 'migrate_effect_bundle', side_effect=FormatError(REFUSED_MIGRATION_MESSAGE)) as migrate:
            outcomes, _ = convert_skill(run, 3, 1)
        [(closure_item, closure_of)] = [call.args for call in limit_check.call_args_list]
        self.assertEqual((closure_item, closure_of(closure_item)),
                         (POWER_STRIKE_RECORD_ID, ('Core.Object', 'Engine.Actor', 'Engine.Emitter', SHOT_CLASS, INIT_CLASS)))
        self.assertEqual(migrate.call_args.args[1]['id'], POWER_STRIKE_RECORD_ID)
        self.assertEqual([(outcome['status'], outcome['reason']) for outcome in outcomes],
                         [('gap', 'converter-refused:' + REFUSED_MIGRATION_MESSAGE)])

    def test_a_refusal_after_a_converted_seal_removes_the_served_record_and_the_row_becomes_a_gap(self):
        run = self.make_run()
        run.store_root.mkdir(parents=True)
        (run.store_root / 'catalog.json').write_bytes(json_bytes({'schemaVersion': 1, 'models': [],
                                                                  'effectComponents': [SERVED_POWER_STRIKE_RECORD]}))
        convert_skill(run, 3, 1)
        self.assertEqual(len(self.power_strike_records(run)), 1)
        rewrite_recipe(self.recipe_path, lambda recipe: recipe['notes'].append('A reviewed note added after the first seal.'))
        run.refuse_migration = True
        with mock.patch.object(skill_effect_conversion, 'migrate_effect_bundle', side_effect=FormatError(REFUSED_MIGRATION_MESSAGE)):
            convert_skill(run, 3, 1)
        self.assertEqual(self.power_strike_records(run), [])
        self.assertEqual(self.power_strike_gap_row(), ('gap', 'converter-refused:' + REFUSED_MIGRATION_MESSAGE))


if __name__ == '__main__':
    unittest.main()
