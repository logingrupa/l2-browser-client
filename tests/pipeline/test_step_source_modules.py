import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS_ROOT = ROOT / 'scripts'
sys.path.insert(0, str(SCRIPTS_ROOT))

from native_store.canonical_json import canonical_json_bytes
from native_store.converter_source_closure import FINGERPRINT_BOUNDARY_SOURCE_ROLES, ScriptsSourceIndex
from native_store.step_source_modules import (STEP_SOURCE_MODULES_BY_LANE, StepSourceModulesError, step_converter_sources_sha256,
                                              step_source_modules)
from native_store.unit_ledger import UnitLedger, UnitLedgerError, sha256_of_bytes

LOADED_SCRIPTS_MODULES_PROGRAM = '''
import importlib
import json
from pathlib import Path
import sys
scripts_root = Path(sys.argv[1]).resolve()
loaded_by_entry = {}
for entry in sys.argv[2:]:
    for name in [name for name, module in sys.modules.items()
                 if getattr(module, '__file__', None) and Path(module.__file__).resolve().is_relative_to(scripts_root)]:
        del sys.modules[name]
    entry_folder = scripts_root.joinpath(*entry.split('.')[:-1])
    sys.path[:] = [str(entry_folder), str(scripts_root)] + [path for path in sys.path if path not in (str(entry_folder), str(scripts_root))]
    importlib.import_module(entry.split('.')[-1] if entry_folder != scripts_root else entry)
    loaded_by_entry[entry] = sorted({Path(module.__file__).resolve().relative_to(scripts_root).as_posix() for module in list(sys.modules.values())
                                     if getattr(module, '__file__', None) and Path(module.__file__).resolve().is_relative_to(scripts_root)})
print(json.dumps(loaded_by_entry))
'''
FIRST_INPUT_SHA256 = 'a' * 64
WORLD_PLACEMENT_SOURCES = ('world/static_placement_plan.py', 'world/static_placement.py', 'world/level_actors.py', 'world/seamless_map_index.py',
                           'world/minimap_radar_route_recipe.py')
SYNTHETIC_CONFIG = {'chunkSize': 4}
SKILL_EFFECT_RUN_STEPS = [('actors', 'skill-dispatch-class'), ('actors', 'skill-effect-root'), ('actors', 'skill-source-dispatch'), ('actors', 'weapon-effect-class')]


def distinct_entry_modules():
    return sorted({module for steps in STEP_SOURCE_MODULES_BY_LANE.values() for modules in steps.values() for module in modules})


def unbounded_closure(index, module_name):
    from native_store.converter_source_closure import module_source_path
    pending, reached = [module_source_path(SCRIPTS_ROOT, module_name)], set()
    while pending:
        source_path = pending.pop()
        if source_path in reached:
            continue
        reached.add(source_path)
        pending.extend(index.referenced_paths(source_path))
    return {index.relative_path(path) for path in reached}


def scripts_modules_loaded_by_importing(entry_modules):
    completed = subprocess.run([sys.executable, '-B', '-c', LOADED_SCRIPTS_MODULES_PROGRAM, str(SCRIPTS_ROOT), *entry_modules],
                               capture_output=True, text=True, check=True, cwd=ROOT)
    return json.loads(completed.stdout)


class StepSourceModulesTests(unittest.TestCase):
    def test_every_loaded_scripts_module_of_every_step_entry_is_in_its_static_closure_or_behind_the_fingerprint_boundary(self):
        index = ScriptsSourceIndex(SCRIPTS_ROOT)
        boundary_reach = {path for source in FINGERPRINT_BOUNDARY_SOURCE_ROLES if source.endswith('.py')
                          for path in unbounded_closure(index, source.removesuffix('.py').replace('/', '.'))}
        for entry, loaded in scripts_modules_loaded_by_importing(distinct_entry_modules()).items():
            with self.subTest(entry=entry):
                self.assertEqual(sorted(set(loaded) - set(index.closure_relative_paths((entry,))) - boundary_reach), [])

    def test_no_step_closure_holds_a_boundary_source_and_each_boundary_source_exists(self):
        index = ScriptsSourceIndex(SCRIPTS_ROOT)
        for source in FINGERPRINT_BOUNDARY_SOURCE_ROLES:
            self.assertTrue((SCRIPTS_ROOT / source).is_file(), source)
        for lane, steps in STEP_SOURCE_MODULES_BY_LANE.items():
            for step, modules in steps.items():
                with self.subTest(lane=lane, step=step):
                    self.assertEqual(sorted(set(index.closure_relative_paths(modules)) & set(FINGERPRINT_BOUNDARY_SOURCE_ROLES)), [])

    def test_the_db28_world_step_edits_stale_no_actors_step_but_the_material_programs_that_read_surface_programs(self):
        index = ScriptsSourceIndex(SCRIPTS_ROOT)
        db28_world_edits = {'world/static_mesh_step.py', 'world/collision_step.py', 'world/minimap_step.py', 'world/static_placement_plan.py',
                            'world/seamless_map_index.py', 'world/level_actors.py', 'world/minimap_join_census.py'}
        staled = sorted(step for step, modules in STEP_SOURCE_MODULES_BY_LANE['actors'].items()
                        if db28_world_edits & set(index.closure_relative_paths(modules)))
        self.assertEqual(staled, [])

    def test_each_actors_step_closure_holds_only_its_own_step_modules(self):
        index = ScriptsSourceIndex(SCRIPTS_ROOT)
        items = set(index.closure_relative_paths(step_source_modules('actors', 'items')))
        skills = set(index.closure_relative_paths(step_source_modules('actors', 'skill-effect-root')))
        self.assertIn('actors/item_conversion.py', items)
        self.assertNotIn('actors/skill_effect_conversion.py', items)
        self.assertNotIn('actors/item_conversion.py', skills)
        self.assertNotIn('actors/convert_actors.py', items | skills)
        self.assertNotIn('world/tile_census_validation.py', items | skills)

    def test_the_skill_source_dispatch_step_shares_the_skill_closure_that_holds_its_unit_and_its_placement_validator(self):
        from native_store.step_source_modules import SKILL_STEP_SOURCE_MODULES
        self.assertIs(step_source_modules('actors', 'skill-source-dispatch'), SKILL_STEP_SOURCE_MODULES)
        closure = set(ScriptsSourceIndex(SCRIPTS_ROOT).closure_relative_paths(SKILL_STEP_SOURCE_MODULES))
        self.assertTrue({'actors/skill_source_dispatch_unit.py', 'actors/skill_dispatch_placement.py'} <= closure)

    def test_the_source_dispatch_placement_edits_stale_only_the_skill_effect_run_steps(self):
        index = ScriptsSourceIndex(SCRIPTS_ROOT)
        placement_edits = {'actors/skill_dispatch_placement.py', 'actors/skill_dispatch_placement_summary.py', 'actors/skill_source_dispatch_unit.py',
                           'actors/skill_effect_conversion.py', 'actors/skill_binding_table.py', 'actors/skill_bundle_step_names.py',
                           'native_effect_bundle.py', 'stage-native-effect.mjs'}
        staled = sorted((lane, step) for lane, steps in STEP_SOURCE_MODULES_BY_LANE.items() for step, modules in steps.items()
                        if placement_edits & set(index.closure_relative_paths(modules)))
        self.assertEqual(staled, SKILL_EFFECT_RUN_STEPS)

    def test_the_skill_agent_flying_time_reader_sits_only_in_the_skill_effect_run_step_closures(self):
        index = ScriptsSourceIndex(SCRIPTS_ROOT)
        reaching = sorted((lane, step) for lane, steps in STEP_SOURCE_MODULES_BY_LANE.items() for step, modules in steps.items()
                          if 'actors/skill_agent_flying_time.py' in index.closure_relative_paths(modules))
        self.assertEqual(reaching, SKILL_EFFECT_RUN_STEPS)

    def test_the_weapon_effect_class_step_shares_the_skill_closure_that_holds_its_units_and_its_class_list(self):
        from native_store.step_source_modules import SKILL_STEP_SOURCE_MODULES
        self.assertIs(step_source_modules('actors', 'weapon-effect-class'), SKILL_STEP_SOURCE_MODULES)
        closure = set(ScriptsSourceIndex(SCRIPTS_ROOT).closure_relative_paths(SKILL_STEP_SOURCE_MODULES))
        self.assertTrue({'actors/weapon_effect_class_units.py', 'actors/weapon_effect_classes.py', 'native_effect_recipe.py',
                         'native_effect_source_selection.py'} <= closure)

    def test_a_weapon_effect_class_edit_stales_only_the_skill_effect_run_steps(self):
        index = ScriptsSourceIndex(SCRIPTS_ROOT)
        weapon_effect_class_edits = {'actors/weapon_effect_class_units.py', 'actors/weapon_effect_classes.py', 'native_effect_recipe.py',
                                     'native_effect_source_selection.py', 'actors/staged_effect_manifests.py'}
        staled = sorted((lane, step) for lane, steps in STEP_SOURCE_MODULES_BY_LANE.items() for step, modules in steps.items()
                        if weapon_effect_class_edits & set(index.closure_relative_paths(modules)))
        self.assertEqual(staled, SKILL_EFFECT_RUN_STEPS)

    def test_a_character_converter_edit_stales_only_the_characters_step(self):
        index = ScriptsSourceIndex(SCRIPTS_ROOT)
        character_converter_edits = {'actors/character_requests.py', 'actors/character_conversion.py', 'actors/character_census.py',
                                     'actors/character_player_profiles.py', 'actors/character_hair_recipe.py',
                                     'actors/character_head_part_routes.py', 'actors/character_class_sources.py',
                                     'actors/character_localization_sections.py', 'actors/character_class_chain_fields.py'}
        staled = sorted((lane, step) for lane, steps in STEP_SOURCE_MODULES_BY_LANE.items() for step, modules in steps.items()
                        if character_converter_edits & set(index.closure_relative_paths(modules)))
        self.assertEqual(staled, [('actors', 'characters')])

    def test_an_animation_family_recipe_edit_stales_the_characters_and_the_three_npc_steps_that_serve_its_families(self):
        index = ScriptsSourceIndex(SCRIPTS_ROOT)
        family_edits = {'actors/character_animation_family_recipe.py', 'actors/npc_animation_families.py'}
        staled = sorted((lane, step) for lane, steps in STEP_SOURCE_MODULES_BY_LANE.items() for step, modules in steps.items()
                        if family_edits & set(index.closure_relative_paths(modules)))
        self.assertEqual(staled, [('actors', 'characters'), ('actors', 'npc-model'), ('actors', 'npc-profile'), ('actors', 'npc-profile-pack')])

    def test_a_clip_name_matching_or_sealed_output_edit_stales_the_characters_and_the_three_npc_steps_and_a_family_clip_or_clip_pin_edit_only_the_npc_steps(self):
        closures = {(lane, step): set(ScriptsSourceIndex(SCRIPTS_ROOT).closure_relative_paths(modules))
                    for lane, steps in STEP_SOURCE_MODULES_BY_LANE.items() for step, modules in steps.items()}
        npc_steps = [('actors', 'npc-model'), ('actors', 'npc-profile'), ('actors', 'npc-profile-pack')]
        for edit, staled in (('actors/animation_clip_name_matching.py', [('actors', 'characters'), *npc_steps]),
                             ('actors/sealed_unit_outputs.py', [('actors', 'characters'), *npc_steps]),
                             ('actors/npc_family_clip_resolution.py', npc_steps),
                             ('actors/npc_profile_model_clip_pins.py', npc_steps)):
            with self.subTest(edit=edit):
                self.assertEqual(sorted(key for key, closure in closures.items() if edit in closure), staled)

    def test_an_animation_rate_reader_edit_stales_the_characters_and_the_three_npc_steps_that_serve_its_rates(self):
        closures = {(lane, step): set(ScriptsSourceIndex(SCRIPTS_ROOT).closure_relative_paths(modules))
                    for lane, steps in STEP_SOURCE_MODULES_BY_LANE.items() for step, modules in steps.items()}
        self.assertEqual(sorted(key for key, closure in closures.items() if 'actors/animation_rate_rows.py' in closure),
                         [('actors', 'characters'), ('actors', 'npc-model'), ('actors', 'npc-profile'), ('actors', 'npc-profile-pack')])

    def test_a_pre_pivot_rule_or_runtime_staging_edit_stales_every_actors_step_but_the_material_programs(self):
        closures = {(lane, step): set(ScriptsSourceIndex(SCRIPTS_ROOT).closure_relative_paths(modules))
                    for lane, steps in STEP_SOURCE_MODULES_BY_LANE.items() for step, modules in steps.items()}
        every_actors_step_but_material_programs = sorted(('actors', step) for step in STEP_SOURCE_MODULES_BY_LANE['actors'] if step != 'material-programs')
        for edit in ('actors/pawn_pre_pivot.py', 'stage_native_runtime.py'):
            with self.subTest(edit=edit):
                self.assertEqual(sorted(key for key, closure in closures.items() if edit in closure), every_actors_step_but_material_programs)

    def test_every_world_tile_step_names_its_own_module(self):
        from world.tile_step_registry import TILE_STEP_NAMES
        self.assertEqual(sorted(set(TILE_STEP_NAMES) - set(STEP_SOURCE_MODULES_BY_LANE['world'])), [])
        self.assertEqual(step_source_modules('world', 'meshes'), ('world.static_mesh_step',))

    def test_the_actor_material_programs_closure_reaches_the_surface_material_programs_without_any_world_placement_source(self):
        closure = ScriptsSourceIndex(SCRIPTS_ROOT).closure_relative_paths(step_source_modules('actors', 'material-programs'))
        self.assertIn('world/surface_material_programs.py', closure)
        self.assertEqual([path for path in WORLD_PLACEMENT_SOURCES if path in closure], [])

    def test_an_unlisted_step_is_refused(self):
        with self.assertRaisesRegex(StepSourceModulesError, 'step invented-step of lane world names no converter source modules'):
            step_source_modules('world', 'invented-step')


class LedgerConverterSourcesTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.work_root = Path(temporary_directory.name).resolve() / 'artifacts' / 'lane-store' / 'world' / 'work'

    def test_the_fingerprint_and_the_version_check_cover_the_step_converter_sources(self):
        ledger = UnitLedger(self.work_root, 'shared-sky', 1)
        self.assertEqual(ledger.converter_sources_sha256, step_converter_sources_sha256('world', 'shared-sky'))
        self.assertNotEqual(ledger.converter_sources_sha256, UnitLedger(self.work_root, 'meshes', 1).converter_sources_sha256)
        self.assertEqual(ledger.unit_fingerprint([FIRST_INPUT_SHA256], SYNTHETIC_CONFIG), sha256_of_bytes(canonical_json_bytes(
            {'algorithmVersion': 1, 'config': SYNTHETIC_CONFIG, 'converterSourcesSha256': ledger.converter_sources_sha256,
             'inputSha256s': [FIRST_INPUT_SHA256]})))
        current = {'algorithmVersion': 1, 'converterSourcesSha256': ledger.converter_sources_sha256}
        self.assertTrue(ledger.has_current_versions(current))
        self.assertFalse(ledger.has_current_versions({**current, 'converterSourcesSha256': 'b' * 64}))
        self.assertFalse(ledger.has_current_versions({'algorithmVersion': 1}))
        self.assertFalse(ledger.has_current_versions({**current, 'algorithmVersion': 2}))

    def test_a_ledger_of_an_unlisted_step_is_refused(self):
        with self.assertRaisesRegex(UnitLedgerError, 'names no converter source modules'):
            UnitLedger(self.work_root, 'invented-step', 1)


if __name__ == '__main__':
    unittest.main()
