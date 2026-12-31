import ast
import hashlib
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS_ROOT = ROOT / 'scripts'
sys.path.insert(0, str(SCRIPTS_ROOT))

from native_assets import TABLE_DECODER_SOURCE_MODULES
from native_catalog.table_format_pins import CLIENT_DERIVED_LAYOUT_FOLDER
from native_catalog.table_layouts.all_table_layouts import ALL_TABLE_LAYOUTS
from native_catalog.tables import checked_bytes
from native_store.converter_source_closure import ScriptsSourceIndex
from native_store.step_source_modules import STEP_SOURCE_MODULES_BY_LANE

TABLE_LAYOUT_FOLDER = 'native_catalog/table_layouts'
TABLE_LAYOUT_MODULE_SUFFIX = '_table_layout.py'
ALL_TABLE_LAYOUTS_MODULE = f'{TABLE_LAYOUT_FOLDER}/all_table_layouts.py'
TABLE_DECODER_MODULES = frozenset({'native_catalog/tables.py', 'native_catalog/table_format_pins.py'})
TABLE_FORMAT_PINS_MODULE_NAME = 'native_catalog.table_format_pins'
DATA_UI_DECODE_STEP = ('data-ui', 'decode')
NPC_STEPS = {('actors', 'npc-model'), ('actors', 'npc-profile'), ('actors', 'npc-profile-pack')}
SKILL_STEPS = {('actors', 'skill-effect-root'), ('actors', 'skill-dispatch-class'), ('actors', 'skill-source-dispatch'), ('actors', 'weapon-effect-class')}
ACTOR_SOUND_STEPS = {('actors', 'actor-sound'), ('actors', 'actor-sounds')}
MINIMAP_STEPS = {('world', 'minimap'), ('world', 'minimap-route'), ('world', 'manifest')}
MUSIC_STEPS = {('world', 'audio'), ('world', 'manifest')}
ITEM_STEPS = {('actors', 'items')}
CHARACTER_STEPS = {('actors', 'characters')}
EXPECTED_STALED_STEPS_BY_TABLE_LAYOUT = {
    'npcgrp': NPC_STEPS | ACTOR_SOUND_STEPS,
    'npcname': NPC_STEPS,
    'skillgrp': SKILL_STEPS,
    'skillsoundgrp': SKILL_STEPS | ACTOR_SOUND_STEPS,
    'weapongrp': ITEM_STEPS | ACTOR_SOUND_STEPS | SKILL_STEPS,
    'armorgrp': ITEM_STEPS | ACTOR_SOUND_STEPS,
    'etcitemgrp': ITEM_STEPS,
    'chargrp': CHARACTER_STEPS | ACTOR_SOUND_STEPS,
    'zonename': MINIMAP_STEPS,
    'huntingzone': MINIMAP_STEPS,
    'musicinfo': MUSIC_STEPS,
}
TABLE_DECODING_STEPS = {step for steps in EXPECTED_STALED_STEPS_BY_TABLE_LAYOUT.values() for step in steps} | {DATA_UI_DECODE_STEP}
ROUTES_THAT_DECODE_BOUND_TABLES_BY_RUNTIME_NAME = ('native_assets_lib/recipe_bound_tables.py', 'native_asset_recipe_batch.py', 'native_migration.py',
                                                   'native_batch_adapters.py')


def expected_staled_steps(table_name):
    return EXPECTED_STALED_STEPS_BY_TABLE_LAYOUT.get(table_name, set()) | {DATA_UI_DECODE_STEP}


def table_layout_module_path(table_name):
    return f'{TABLE_LAYOUT_FOLDER}/{table_name.replace("-", "_")}{TABLE_LAYOUT_MODULE_SUFFIX}'


def is_decoder_or_table_layout_module(path):
    return path in TABLE_DECODER_MODULES or path.startswith(TABLE_LAYOUT_FOLDER + '/')


def step_entries():
    return [((lane, step), modules) for lane, steps in STEP_SOURCE_MODULES_BY_LANE.items() for step, modules in steps.items()]


def imported_module_names(tree):
    names = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            names.extend(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            names.append(node.module)
    return names


def table_layout_pin_calls(tree):
    return [node for node in ast.walk(tree) if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == 'TableLayoutPin']


class TableLayoutStepClosureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.index = ScriptsSourceIndex(SCRIPTS_ROOT)
        cls.closures = {step: set(cls.index.closure_relative_paths(modules)) for step, modules in step_entries()}

    def test_a_table_layout_edit_stales_only_the_steps_that_decode_that_table(self):
        self.assertEqual(set(EXPECTED_STALED_STEPS_BY_TABLE_LAYOUT) - set(ALL_TABLE_LAYOUTS), set())
        for table_name in ALL_TABLE_LAYOUTS:
            with self.subTest(table=table_name):
                staled = {step for step, closure in self.closures.items() if table_layout_module_path(table_name) in closure}
                self.assertEqual(staled, expected_staled_steps(table_name))

    def test_a_simulated_edit_of_one_table_pin_moves_exactly_the_step_digests_of_its_decoding_steps(self):
        digests_before = {step: self.index.sources_sha256(modules) for step, modules in step_entries()}
        for table_name in ALL_TABLE_LAYOUTS:
            with self.subTest(table=table_name):
                pin_path = SCRIPTS_ROOT / table_layout_module_path(table_name)
                original_sha256 = self.index.content_sha256(pin_path)
                self.index.content_sha256_by_source_path[pin_path] = hashlib.sha256(b'an edited ' + table_name.encode() + b' layout pin').hexdigest()
                try:
                    moved = {step for step, modules in step_entries() if self.index.sources_sha256(modules) != digests_before[step]}
                finally:
                    self.index.content_sha256_by_source_path[pin_path] = original_sha256
                self.assertEqual(moved, expected_staled_steps(table_name))

    def test_only_the_data_ui_decode_step_reaches_the_all_table_layouts_registry(self):
        self.assertEqual({step for step, closure in self.closures.items() if ALL_TABLE_LAYOUTS_MODULE in closure}, {DATA_UI_DECODE_STEP})
        for route in ROUTES_THAT_DECODE_BOUND_TABLES_BY_RUNTIME_NAME:
            with self.subTest(route=route):
                self.assertEqual({step for step, closure in self.closures.items() if route in closure}, set())

    def test_the_table_free_steps_reach_no_decoder_and_no_table_pin(self):
        table_free_steps = sorted(set(self.closures) - TABLE_DECODING_STEPS)
        self.assertEqual(len(table_free_steps), 21)
        for step in table_free_steps:
            with self.subTest(step=step):
                self.assertEqual(sorted(path for path in self.closures[step] if is_decoder_or_table_layout_module(path)), [])

    def test_the_native_assets_implementation_closure_holds_no_decoder_and_no_table_pin(self):
        closure = self.index.closure_relative_paths(('native_assets',))
        self.assertEqual([path for path in closure if is_decoder_or_table_layout_module(path)], [])

    def test_the_decoder_closure_a_bound_cache_key_hashes_holds_the_decoder_and_no_table_pin(self):
        closure = self.index.closure_relative_paths(TABLE_DECODER_SOURCE_MODULES)
        self.assertEqual({path for path in closure if is_decoder_or_table_layout_module(path)}, TABLE_DECODER_MODULES)


class TableLayoutPinModuleTests(unittest.TestCase):
    def test_every_pin_module_holds_one_registered_pin_and_imports_only_the_format_pins(self):
        self.assertFalse((SCRIPTS_ROOT / TABLE_LAYOUT_FOLDER / '__init__.py').exists())
        self.assertEqual(imported_module_names(ast.parse((SCRIPTS_ROOT / 'native_catalog' / '__init__.py').read_bytes())), [])
        self.assertEqual(imported_module_names(ast.parse((SCRIPTS_ROOT / 'native_catalog' / 'table_format_pins.py').read_bytes())), [])
        pinned_names = set()
        for path in sorted((SCRIPTS_ROOT / TABLE_LAYOUT_FOLDER).glob('*' + TABLE_LAYOUT_MODULE_SUFFIX)):
            with self.subTest(module=path.name):
                tree = ast.parse(path.read_bytes())
                self.assertEqual(set(imported_module_names(tree)), {TABLE_FORMAT_PINS_MODULE_NAME})
                (pin_call,) = table_layout_pin_calls(tree)
                pin_name = pin_call.args[0].value
                self.assertEqual(table_layout_module_path(pin_name), f'{TABLE_LAYOUT_FOLDER}/{path.name}')
                self.assertEqual([type(statement) for statement in tree.body], [ast.ImportFrom, ast.Assign])
                pinned_names.add(pin_name)
        self.assertEqual(pinned_names, set(ALL_TABLE_LAYOUTS))

    def test_no_script_outside_the_table_layout_folder_constructs_a_table_layout_pin(self):
        constructing_scripts = sorted(path.relative_to(SCRIPTS_ROOT).as_posix() for path in SCRIPTS_ROOT.rglob('*.py')
                                      if '__pycache__' not in path.parts and table_layout_pin_calls(ast.parse(path.read_bytes())))
        self.assertEqual([path for path in constructing_scripts if not path.startswith(TABLE_LAYOUT_FOLDER + '/')], [])

    def test_a_client_derived_pin_names_its_tracked_layout_and_its_evidence_and_only_it_carries_evidence(self):
        for pin in ALL_TABLE_LAYOUTS.values():
            with self.subTest(table=pin.name):
                is_tracked_layout = pin.layout_file.startswith(CLIENT_DERIVED_LAYOUT_FOLDER)
                self.assertEqual(pin.client_layout_evidence is not None, is_tracked_layout)
                if is_tracked_layout:
                    checked_bytes(ROOT / pin.layout_file, pin.layout_sha256)


if __name__ == '__main__':
    unittest.main()
