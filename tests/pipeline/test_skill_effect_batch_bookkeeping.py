import hashlib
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
from actors.actor_store_files import file_output_record
from actors.skill_binding_table import skill_bindings_by_visual_root
from actors.skill_source_dispatch_unit import SkillSourceDispatchUnits
from actors.skill_effect_conversion import (ROOT_OUTCOME_RECORD_NAME, STAGED_EFFECTS_FOLDER, STAGED_MANIFEST_NAME, convert_skill,
                                            convert_skill_batch_slice)
from native_assets_lib.gltf import json_bytes
from native_store.canonical_json import canonical_json_bytes
from native_store.catalog_index_keys import SKILL_EFFECT_COMPONENT_ID_PATTERN
from native_store.gap_rows import gap_reason_list_versions
from native_store.store_paths import lane_gap_rows_path
from support.synthetic_skill_agents import expected_authored_effect_agent
from test_skill_effect_root_outcomes import INPUT_RECORDS, SIMULATED_WITH_RIBBON, SyntheticSkillEffectRun, staged_component

TWO_LEVEL_ROOT, ONE_LEVEL_ROOT, UNSEALED_ROOT = 'skill.wh.1011', 'skill.wh.1012', 'skill.wh.1014'
TWO_LEVEL_ROOT_MANIFEST_SHA256, ONE_LEVEL_ROOT_MANIFEST_SHA256 = 'e' * 64, 'f' * 64
SKILL_TABLE_IDENTITY = {'path': 'system/skillgrp.dat', 'sha256': 'a' * 64}
SKILL_BINDING_CENSUS_RELATIVE_PATH = 'docs/parts/skills-effects/skill-binding-census.json'
UNQUALIFIED_REFERENCE_REASON = 'skill-visual-reference-unqualified'


def visual_root_binding(skill_id, level, visual_root):
    return {'key': f'skill:{skill_id}:{level}', 'skillId': skill_id, 'level': level, 'status': 'visual-root', 'visualRoot': visual_root,
            'soundRowOrdinal': 1, 'soundReason': None, 'reason': None}


BINDING_GAP_ROW = {'key': 'skill:1013:1', 'skillId': 1013, 'level': 1, 'status': 'gap', 'visualRoot': None, 'soundRowOrdinal': 1,
                   'soundReason': None, 'reason': UNQUALIFIED_REFERENCE_REASON}
BINDING_ROWS = [visual_root_binding(1011, 1, TWO_LEVEL_ROOT), visual_root_binding(1011, 2, TWO_LEVEL_ROOT),
                visual_root_binding(1012, 1, ONE_LEVEL_ROOT), BINDING_GAP_ROW, visual_root_binding(1014, 1, UNSEALED_ROOT)]


def effect_component_record(skill_id, level, visual_root, manifest_sha256):
    return {'id': f'interlude:skill:{skill_id}:level:{level}:native-description-action', 'bundleId': f'interlude:skill-root:{visual_root}',
            'manifest': f'/l2/effects/{manifest_sha256}/manifest.json', 'manifestSha256': manifest_sha256,
            'effectAgent': expected_authored_effect_agent(visual_root)}


EXPECTED_EFFECT_COMPONENT_RECORDS = [effect_component_record(1011, 1, TWO_LEVEL_ROOT, TWO_LEVEL_ROOT_MANIFEST_SHA256),
                                     effect_component_record(1011, 2, TWO_LEVEL_ROOT, TWO_LEVEL_ROOT_MANIFEST_SHA256),
                                     effect_component_record(1012, 1, ONE_LEVEL_ROOT, ONE_LEVEL_ROOT_MANIFEST_SHA256)]


def receipt_evidence(visual_root):
    return f'work/skill-root__{visual_root}/skill-effect-root/receipt.json'


def expected_gap_row(key, status, reason, evidence):
    return {'key': key, 'part': 'skills-effects', 'step': 'skills', 'status': status, 'reason': reason,
            'sourceIdentity': SKILL_TABLE_IDENTITY, 'evidence': evidence}


def expected_gap_row_document():
    return {'schemaVersion': 1, 'lane': 'actors', 'step': 'skills', 'reasonListVersions': gap_reason_list_versions(), 'rows': [
        expected_gap_row('skill:1011:1', 'pass', None, receipt_evidence(TWO_LEVEL_ROOT)),
        expected_gap_row('skill:1011:2', 'pass', None, receipt_evidence(TWO_LEVEL_ROOT)),
        expected_gap_row('skill:1012:1', 'pass', None, receipt_evidence(ONE_LEVEL_ROOT)),
        expected_gap_row('skill:1013:1', 'gap', UNQUALIFIED_REFERENCE_REASON, SKILL_BINDING_CENSUS_RELATIVE_PATH),
        expected_gap_row('skill:1014:1', 'pending', 'conversion-pending', SKILL_BINDING_CENSUS_RELATIVE_PATH)]}


def staged_manifest_bytes(visual_root):
    return canonical_json_bytes({'components': [staged_component(f'{visual_root}.SpriteEmitter0', 'Engine.SpriteEmitter', {'assetId': 't'})]})


class BatchSkillEffectRun(SyntheticSkillEffectRun):
    def __init__(self, project_root):
        super().__init__(project_root, SIMULATED_WITH_RIBBON)
        self.bindings_by_root = skill_bindings_by_visual_root(BINDING_ROWS)
        self.tables = SimpleNamespace(binding_rows=BINDING_ROWS, skill_table_identity=SKILL_TABLE_IDENTITY)

    def seal_converted_root_with_manifest(self, visual_root, manifest_sha256):
        unit_key, _, config, fingerprint = self.root_work(visual_root)
        step_directory = self.ledger.begin(unit_key, fingerprint)
        manifest_path = step_directory / STAGED_EFFECTS_FOLDER / manifest_sha256 / STAGED_MANIFEST_NAME
        manifest_path.parent.mkdir(parents=True)
        manifest_path.write_bytes(staged_manifest_bytes(visual_root))
        outcome_path = step_directory / ROOT_OUTCOME_RECORD_NAME
        outcome_path.write_bytes(canonical_json_bytes({'status': 'converted', 'reason': None, 'emitterClasses': ['Engine.SpriteEmitter'],
                                                       'manifestSha256': manifest_sha256,
                                                       'effectAgent': self.effect_agents.effect_agent(visual_root)}))
        outputs = [file_output_record(self.ledger.lane_folder, path) for path in (outcome_path, manifest_path)]
        self.ledger.seal(unit_key, fingerprint, {'config': config, 'inputs': INPUT_RECORDS, 'outputs': outputs, 'gapRows': []})


class SkillEffectBatchBookkeepingTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.project_root = Path(temporary_directory.name).resolve() / 'project'
        (self.project_root / 'artifacts').mkdir(parents=True)
        self.run = BatchSkillEffectRun(self.project_root)
        self.catalog_path = self.run.store_root / 'catalog.json'
        patcher = mock.patch.object(skill_effect_conversion, 'catalog_with_records_replaced',
                                    wraps=skill_effect_conversion.catalog_with_records_replaced)
        self.catalog_with_records_replaced = patcher.start()
        self.addCleanup(patcher.stop)

    def seal_both_converted_roots(self):
        self.run.seal_converted_root_with_manifest(ONE_LEVEL_ROOT, ONE_LEVEL_ROOT_MANIFEST_SHA256)
        self.run.seal_converted_root_with_manifest(TWO_LEVEL_ROOT, TWO_LEVEL_ROOT_MANIFEST_SHA256)

    def test_one_finish_writes_the_catalog_and_the_gap_rows_with_the_expected_bytes(self):
        self.seal_both_converted_roots()
        report = self.run.finish()
        self.assertEqual(report['gapRowStatuses'], {'gap': 1, 'pass': 3, 'pending': 1})
        self.assertEqual(self.catalog_path.read_bytes(),
                         json_bytes({'schemaVersion': 1, 'models': [], 'effectComponents': EXPECTED_EFFECT_COMPONENT_RECORDS}))
        self.assertEqual(lane_gap_rows_path(self.project_root, 'actors', 'skills').read_bytes(), canonical_json_bytes(expected_gap_row_document()))
        for visual_root, manifest_sha256 in ((TWO_LEVEL_ROOT, TWO_LEVEL_ROOT_MANIFEST_SHA256), (ONE_LEVEL_ROOT, ONE_LEVEL_ROOT_MANIFEST_SHA256)):
            self.assertEqual((self.run.store_root / 'effects' / manifest_sha256 / 'manifest.json').read_bytes(), staged_manifest_bytes(visual_root))

    def test_the_records_of_every_converted_root_reach_the_catalog_through_one_replacement(self):
        self.seal_both_converted_roots()
        self.run.finish()
        [replacement_call] = self.catalog_with_records_replaced.call_args_list
        self.assertEqual(replacement_call.args[1:], ('effectComponents', EXPECTED_EFFECT_COMPONENT_RECORDS, len(BINDING_ROWS)))

    def test_a_run_without_a_converted_root_makes_no_replacement(self):
        self.run.finish()
        self.assertEqual(self.catalog_with_records_replaced.call_count, 0)
        self.assertEqual(self.catalog_path.read_bytes(), json_bytes({'schemaVersion': 1, 'models': [], 'effectComponents': []}))


FIRST_CLASS, SECOND_CLASS, NOTIFY_CLASS = 'LineageEffect.s_u010_a', 'LineageEffect.s_u010_b', 'LineageEffect.mb_valakas_trample_ca'
CLASS_PACKAGE_SHA256 = 'd' * 64


def candidate_class_record(effect_object):
    return {'effectObject': effect_object, 'packageSha256': CLASS_PACKAGE_SHA256, 'nativeSuperClass': 'Engine.Emitter'}


def candidate_binding(index, effect_object):
    return {'index': index, 'stage': 'init', 'skillId': 1, 'levelRuns': [[1, 2]], 'dispatchKind': 'selector-table', 'caseIndex': 0,
            'caseVA': '0x104f3bec', 'entryGate': 'none', 'effectObject': effect_object}


CANDIDATE_DOCUMENT = {
    'classes': [candidate_class_record(FIRST_CLASS), candidate_class_record(SECOND_CLASS)],
    'bindings': [candidate_binding(0, SECOND_CLASS), candidate_binding(1, FIRST_CLASS)],
    'animationNotify': {'classes': [candidate_class_record(NOTIFY_CLASS)],
                        'bindings': [{'skillId': 4681, 'level': 1, 'routes': [{'npcId': 29028, 'sequence': 'atk01',
                                                                               'effects': [{'effectObject': NOTIFY_CLASS}]}]}]}}
DISPATCH_CANDIDATE_ENTRIES = [{'stage': 'init', 'case': {'dispatchKind': 'selector-table', 'caseIndex': 0, 'caseVA': '0x104f3bec'},
                               'candidateClasses': [FIRST_CLASS, SECOND_CLASS], 'entryGate': 'none'}]


def candidate_binding_row(skill_id, level, status, sound_row_ordinal, entries):
    return {'key': f'skill:{skill_id}:{level}', 'skillId': skill_id, 'level': level, 'status': status, 'visualRoot': None,
            'dispatchCandidates': entries, 'soundRowOrdinal': sound_row_ordinal, 'soundReason': None, 'reason': None}


CANDIDATE_BINDING_ROWS = [candidate_binding_row(1, 1, 'reviewed-native-dispatch-candidates', None, DISPATCH_CANDIDATE_ENTRIES),
                          candidate_binding_row(1, 2, 'reviewed-native-dispatch-candidates', 7, DISPATCH_CANDIDATE_ENTRIES),
                          candidate_binding_row(4681, 1, 'reviewed-animation-notify-candidates', None,
                                                [{'stage': 'animation-notify', 'candidateClasses': [NOTIFY_CLASS]}])]


def fake_manifest_sha256(recipe):
    return hashlib.sha256(recipe['id'].encode()).hexdigest()


class CandidateClassSkillEffectRun(SyntheticSkillEffectRun):
    def __init__(self, project_root):
        super().__init__(project_root, SIMULATED_WITH_RIBBON, CANDIDATE_DOCUMENT, BINDING_ROWS + CANDIDATE_BINDING_ROWS)
        self.bindings_by_root = skill_bindings_by_visual_root(BINDING_ROWS)
        self.tables = SimpleNamespace(binding_rows=BINDING_ROWS + CANDIDATE_BINDING_ROWS, skill_table_identity=SKILL_TABLE_IDENTITY)
        self.migrated_recipes = []

    def migrated_bundle_outcome(self, recipe, closure_item, closure_of, step_directory):
        self.migrated_recipes.append(recipe)
        manifest_sha256 = fake_manifest_sha256(recipe)
        manifest_path = step_directory / STAGED_EFFECTS_FOLDER / manifest_sha256 / STAGED_MANIFEST_NAME
        manifest_path.parent.mkdir(parents=True)
        manifest_path.write_bytes(staged_manifest_bytes(closure_item))
        return {'status': 'converted', 'reason': None, 'emitterClasses': ['Engine.SpriteEmitter'], 'manifestSha256': manifest_sha256}


class SkillDispatchClassUnitTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.project_root = Path(temporary_directory.name).resolve() / 'project'
        (self.project_root / 'artifacts').mkdir(parents=True)
        self.run = CandidateClassSkillEffectRun(self.project_root)

    def test_a_class_unit_pins_only_its_class_and_converts_from_the_lowest_candidate_row_with_an_exact_sound_row(self):
        unit_key, representative, config, _ = self.run.dispatch_classes.class_work(FIRST_CLASS)
        self.assertEqual((unit_key, representative['key']), ('skill-dispatch-class:LineageEffect.s_u010_a', 'skill:1:2'))
        self.assertEqual(set(config), {'effectObject', 'packageSha256', 'representativeKey', 'tools'})
        self.assertEqual(set(self.run.root_work(TWO_LEVEL_ROOT)[2]), {'visualRoot', 'representativeKey', 'tools'})
        self.run.dispatch_classes.convert_class(FIRST_CLASS)
        self.assertEqual(self.run.migrated_recipes, [{'schemaVersion': 1, 'id': 'interlude:skill-dispatch-class:LineageEffect.s_u010_a',
                                                      'skillId': 1, 'level': 2,
                                                      'effectClasses': [{'object': FIRST_CLASS, 'packageSha256': CLASS_PACKAGE_SHA256}]}])

    def test_a_class_whose_rows_have_no_exact_sound_row_seals_as_a_no_exact_skillsound_row_gap(self):
        outcome = self.run.dispatch_classes.convert_class(NOTIFY_CLASS)
        self.assertEqual((outcome['status'], outcome['reason']), ('gap', 'no-exact-skillsound-row'))
        self.assertEqual(self.run.migrated_recipes, [])
        self.assertTrue(self.run.dispatch_classes.is_sealed(NOTIFY_CLASS))

    def test_a_candidate_row_converts_each_of_its_classes_once_and_a_second_cast_only_skips(self):
        outcomes, _ = convert_skill(self.run, 1, 1)
        self.assertEqual([(outcome['key'], outcome['status']) for outcome in outcomes],
                         [('skill-dispatch-class:LineageEffect.s_u010_a', 'converted'), ('skill-dispatch-class:LineageEffect.s_u010_b', 'converted')])
        outcomes, _ = convert_skill(self.run, 1, 2)
        self.assertEqual([outcome['status'] for outcome in outcomes], ['skipped', 'skipped'])
        self.assertEqual(len(self.run.migrated_recipes), 2)

    def test_the_batch_converts_pending_roots_then_classes_in_first_row_order_counted_against_the_limit(self):
        outcomes, summary = convert_skill_batch_slice(self.run, 4, lambda: None)
        self.assertEqual([outcome['key'] for outcome in outcomes], ['skill-root:skill.wh.1011', 'skill-root:skill.wh.1012',
                                                                   'skill-root:skill.wh.1014', 'skill-dispatch-class:LineageEffect.s_u010_a'])
        self.assertEqual((summary['convertedRoots'], summary['convertedDispatchClasses']), (3, 1))
        _, summary = convert_skill_batch_slice(self.run, 10, lambda: None)
        self.assertEqual((summary['alreadySealedRoots'], summary['alreadySealedDispatchClasses'], summary['convertedDispatchClasses']), (3, 1, 2))

    def test_converted_classes_add_one_shared_record_each_that_no_skill_lookup_reads_and_candidate_rows_stay_gaps(self):
        convert_skill_batch_slice(self.run, 10, lambda: None)
        catalog = json.loads(self.catalog_bytes())
        class_records = [record for record in catalog['effectComponents'] if record['id'].startswith('interlude:skill-dispatch-class:')]
        self.assertEqual([record['id'] for record in class_records], ['interlude:skill-dispatch-class:LineageEffect.s_u010_a',
                                                                      'interlude:skill-dispatch-class:LineageEffect.s_u010_b'])
        self.assertTrue(all(record['bundleId'] == record['id'] for record in class_records))
        self.assertFalse(any(SKILL_EFFECT_COMPONENT_ID_PATTERN.match(record['id']) for record in class_records))
        rows = json.loads(lane_gap_rows_path(self.project_root, 'actors', 'skills').read_bytes())['rows']
        candidate_rows = {row['key']: (row['status'], row['reason']) for row in rows if row['key'] in ('skill:1:1', 'skill:1:2', 'skill:4681:1')}
        self.assertEqual(set(candidate_rows.values()), {('gap', 'skill-dispatch-candidate-runtime-unresolved')})

    def catalog_bytes(self):
        return (self.run.store_root / 'catalog.json').read_bytes()


POWER_STRIKE_RECIPE_RELATIVE_PATH = 'recipes/native-power-strike.json'
POWER_STRIKE_RECORD_ID = 'interlude:skill:3:level:1:raw-source-dispatch'
POWER_STRIKE_UNIT_KEY = 'skill-source-dispatch:3:1'
POWER_STRIKE_RECEIPT_EVIDENCE = 'work/skill-source-dispatch__3__1/skill-source-dispatch/receipt.json'
POWER_STRIKE_BINDING_ROW = {'key': 'skill:3:1', 'skillId': 3, 'level': 1, 'status': 'reviewed-source-dispatch', 'visualRoot': None,
                            'dispatchCandidates': None, 'soundRowOrdinal': 2, 'soundReason': None, 'reason': None}
SERVED_MANIFEST_SHA256 = '8' * 64
SERVED_POWER_STRIKE_RECORD = {'id': POWER_STRIKE_RECORD_ID, 'manifest': f'/l2/effects/{SERVED_MANIFEST_SHA256}/manifest.json',
                              'manifestSha256': SERVED_MANIFEST_SHA256}


def staged_source_dispatch_manifest_bytes(closure_item, source_dispatch):
    return canonical_json_bytes({'components': [staged_component(f'{closure_item}.SpriteEmitter0', 'Engine.SpriteEmitter', {'assetId': 't'})],
                                 'sourceDispatch': source_dispatch})


def rewrite_recipe(recipe_path, change_recipe):
    recipe = json.loads(recipe_path.read_bytes())
    change_recipe(recipe)
    recipe_path.write_text(json.dumps(recipe, indent=2) + '\n', encoding='utf-8')


class SourceDispatchSkillEffectRun(CandidateClassSkillEffectRun):
    def __init__(self, project_root):
        super().__init__(project_root)
        self.tables.binding_rows = [POWER_STRIKE_BINDING_ROW, *self.tables.binding_rows]
        self.source_dispatches = SkillSourceDispatchUnits(self, self.tables.binding_rows)

    def migrated_bundle_outcome(self, recipe, closure_item, closure_of, step_directory):
        if 'sourceDispatch' not in recipe:
            return super().migrated_bundle_outcome(recipe, closure_item, closure_of, step_directory)
        self.migrated_recipes.append(recipe)
        manifest_bytes = staged_source_dispatch_manifest_bytes(closure_item, recipe['sourceDispatch'])
        manifest_sha256 = hashlib.sha256(manifest_bytes).hexdigest()
        manifest_path = step_directory / STAGED_EFFECTS_FOLDER / manifest_sha256 / STAGED_MANIFEST_NAME
        manifest_path.parent.mkdir(parents=True)
        manifest_path.write_bytes(manifest_bytes)
        return {'status': 'converted', 'reason': None, 'emitterClasses': ['Engine.SpriteEmitter'], 'manifestSha256': manifest_sha256}


class SkillSourceDispatchUnitTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.project_root = Path(temporary_directory.name).resolve() / 'project'
        (self.project_root / 'artifacts').mkdir(parents=True)
        self.recipe_path = self.project_root / POWER_STRIKE_RECIPE_RELATIVE_PATH
        self.recipe_path.parent.mkdir(parents=True)
        shutil.copyfile(ROOT / POWER_STRIKE_RECIPE_RELATIVE_PATH, self.recipe_path)
        self.run = SourceDispatchSkillEffectRun(self.project_root)

    def power_strike_records(self):
        catalog = json.loads((self.run.store_root / 'catalog.json').read_bytes())
        return [record for record in catalog['effectComponents'] if record['id'] == POWER_STRIKE_RECORD_ID]

    def power_strike_gap_row(self):
        rows = json.loads(lane_gap_rows_path(self.project_root, 'actors', 'skills').read_bytes())['rows']
        [row] = [(row['key'], row['status'], row['reason'], row['evidence']) for row in rows if row['key'] == 'skill:3:1']
        return row

    def test_skill_3_level_1_seals_as_one_source_dispatch_unit_whose_published_manifest_holds_both_placement_blocks(self):
        outcomes, report = convert_skill(self.run, 3, 1)
        self.assertEqual([(outcome['key'], outcome['status'], outcome['cacheHit']) for outcome in outcomes],
                         [(POWER_STRIKE_UNIT_KEY, 'converted', False)])
        self.assertEqual(self.run.source_dispatches.ledger.step, 'skill-source-dispatch')
        self.assertTrue(self.run.source_dispatches.is_sealed('skill:3:1'))
        self.assertEqual([recipe['id'] for recipe in self.run.migrated_recipes], [POWER_STRIKE_RECORD_ID])
        [record] = self.power_strike_records()
        self.assertEqual(set(record), {'id', 'manifest', 'manifestSha256'})
        self.assertEqual(record['manifest'], f'/l2/effects/{record["manifestSha256"]}/manifest.json')
        published = json.loads((self.run.store_root / 'effects' / record['manifestSha256'] / 'manifest.json').read_bytes())
        recipe_observations = json.loads(self.recipe_path.read_bytes())['sourceDispatch']['reviewedObservations']
        for stage in ('init', 'shot'):
            self.assertEqual(published['sourceDispatch']['reviewedObservations'][stage]['placement'], recipe_observations[stage]['placement'])
        self.assertIsNone(published['sourceDispatch']['reviewedObservations']['init']['placement']['fadeOutStartRule'])
        self.assertEqual(report['gapRowStatuses']['pass'], 1)

    def test_a_second_cast_skips_and_a_recipe_change_converts_again(self):
        convert_skill(self.run, 3, 1)
        outcomes, _ = convert_skill(self.run, 3, 1)
        self.assertEqual([(outcome['status'], outcome['cacheHit']) for outcome in outcomes], [('skipped', True)])
        rewrite_recipe(self.recipe_path, lambda recipe: recipe['notes'].append('A reviewed note added after the first seal.'))
        self.assertFalse(self.run.source_dispatches.is_sealed('skill:3:1'))
        outcomes, _ = convert_skill(self.run, 3, 1)
        self.assertEqual([(outcome['status'], outcome['cacheHit']) for outcome in outcomes], [('converted', False)])
        self.assertEqual(len(self.run.migrated_recipes), 2)
        self.assertEqual(len(self.power_strike_records()), 1)

    def test_the_converted_record_replaces_the_served_record_of_the_same_id_and_adds_no_bundle_id(self):
        self.run.store_root.mkdir(parents=True)
        (self.run.store_root / 'catalog.json').write_bytes(json_bytes({'schemaVersion': 1, 'models': [],
                                                                       'effectComponents': [SERVED_POWER_STRIKE_RECORD]}))
        self.run.finish()
        self.assertEqual(self.power_strike_records(), [SERVED_POWER_STRIKE_RECORD])
        convert_skill(self.run, 3, 1)
        [record] = self.power_strike_records()
        self.assertNotEqual(record['manifestSha256'], SERVED_MANIFEST_SHA256)
        self.assertNotIn('bundleId', record)

    def test_the_source_dispatch_gap_row_is_pending_until_the_unit_seals_and_then_takes_its_outcome(self):
        self.run.finish()
        self.assertEqual(self.power_strike_gap_row()[1:3], ('pending', 'conversion-pending'))
        convert_skill(self.run, 3, 1)
        self.assertEqual(self.power_strike_gap_row(), ('skill:3:1', 'pass', None, POWER_STRIKE_RECEIPT_EVIDENCE))

    def test_the_batch_yields_the_source_dispatch_unit_after_the_roots_and_classes_and_counts_it(self):
        outcomes, summary = convert_skill_batch_slice(self.run, 10, lambda: None)
        self.assertEqual(outcomes[-1]['key'], POWER_STRIKE_UNIT_KEY)
        self.assertEqual((summary['convertedSourceDispatches'], summary['alreadySealedSourceDispatches']), (1, 0))
        outcomes, summary = convert_skill_batch_slice(self.run, 10, lambda: None)
        self.assertEqual((outcomes, summary['convertedSourceDispatches'], summary['alreadySealedSourceDispatches']), ([], 0, 1))

    def test_a_named_gap_placement_value_stops_the_unit_before_it_converts(self):
        rewrite_recipe(self.recipe_path, lambda recipe: recipe['sourceDispatch']['reviewedObservations']['init']['placement'].update(
            fadeOutStartRule='shot-time-plus-0.7'))
        with self.assertRaisesRegex(ValueError, 'fadeOutStartRule must stay null'):
            convert_skill(self.run, 3, 1)
        self.assertEqual(self.run.migrated_recipes, [])

    def test_a_contradicted_placement_claim_stops_the_unit_before_it_converts(self):
        rewrite_recipe(self.recipe_path, lambda recipe: recipe['sourceDispatch']['reviewedObservations']['init']['placement'].update(
            rotEmitter=True))
        with self.assertRaisesRegex(ValueError, 'rotEmitter contradicts its verified claim'):
            convert_skill(self.run, 3, 1)
        self.assertEqual(self.run.migrated_recipes, [])


if __name__ == '__main__':
    unittest.main()
