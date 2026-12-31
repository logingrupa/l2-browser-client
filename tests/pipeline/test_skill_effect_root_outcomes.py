from pathlib import Path
import json
import sys
from types import SimpleNamespace
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from actors.npc_requests import CONVERTER_REFUSED_REASON_PREFIX
from actors.skill_agent_flying_time import SKILL_AGENT_CLASS_NAME, SkillEffectAgents
from actors.skill_binding_table import skill_bindings_by_visual_root
from actors.emitter_feature_coverage import EmitterFeatureCoverageError, read_emitter_feature_rules, unported_emitter_feature_reasons
from actors.skill_bundle_step_names import SKILL_EFFECT_ROOT_STEP
from actors.skill_effect_conversion import (ROOT_OUTCOME_RECORD_NAME, SKILL_EFFECT_ROOT_ALGORITHM_VERSION, STAGED_EFFECTS_FOLDER,
                                            STAGED_MANIFEST_NAME, SkillEffectConversionRun, convert_skill_batch_slice, skill_root_bundle_id)
from actors.staged_effect_manifests import emitter_feature_gap_roots_by_reason
from actors.actor_store_files import file_output_record
from actors.skill_dispatch_class_conversion import SkillDispatchClassUnits
from actors.skill_source_dispatch_unit import SkillSourceDispatchUnits
from actors.weapon_effect_class_units import WeaponEffectClassUnits
from native_assets_lib.gltf import json_bytes
from native_store.canonical_json import canonical_json_bytes
from native_store.catalog_writer import STORE_CATALOG_NAME, read_store_catalog
from native_store.store_paths import lane_work_root
from native_store.unit_ledger import UnitLedger
from native_catalog.ue2 import FormatError
from support.synthetic_skill_agents import (EXACT_QUALIFIED_RESOLUTION, LEAF_REFERENCE_RESOLUTION, SyntheticSkillAgent,
                                            SyntheticSkillAgentPackages, authored_skill_agent, authored_skill_agent_packages,
                                            expected_authored_effect_agent, expected_effect_agent, float_tag)
from synthetic_class_scripts import SyntheticClassScripts

VISUAL_ROOT = 'skill.wh.1011'
STAGED_MANIFEST_SHA256 = 'e' * 64
INPUT_RECORDS = [{'path': 'system/skillgrp.dat', 'sha256': 'a' * 64}]
SIMULATED_BEFORE_RIBBON = frozenset({'Engine.MeshEmitter', 'Engine.SpriteEmitter'})
SIMULATED_WITH_RIBBON = SIMULATED_BEFORE_RIBBON | {'Engine.RibbonEmitter'}
SYNTHETIC_CLASS_DEFAULTS = json.loads((ROOT / 'tests' / 'fixtures' / 'particles' / 'synthetic-class-defaults.json').read_text(encoding='utf-8'))
EMITTER_FEATURE_RULES = read_emitter_feature_rules(ROOT)
BOUND_MESH = {'mesh': {'assetId': 'm'}, 'texture': None, 'primitiveMaterials': [{'textureResourceKey': 't'}]}
NO_CANDIDATE_DOCUMENT = {'classes': [], 'bindings': [], 'animationNotify': {'classes': [], 'bindings': []}}
SYNTHETIC_AGENT_REFERENCES = (VISUAL_ROOT, 'skill.wh.1012', 'skill.wh.1014')
CONVERTED_AGENT_ROOT, GAP_AGENT_ROOT, LEAF_AGENT_ROOT, ABSENT_AGENT_ROOT = 'skill.syn.1', 'skill.syn.2', 'skill.syn.3', 'skill.syn.4'
LEAF_AGENT_OBJECT = 'Skill.other.3'
SKILL_TABLE_IDENTITY = {'path': 'system/skillgrp.dat', 'sha256': 'a' * 64}
WEAPON_INPUT_RECORDS = [{'path': 'system/weapongrp.dat', 'sha256': 'c' * 64}]
NO_EFFECT_WEAPONGRP_TABLE = {'source': 'system/weapongrp.dat', 'sourceSha256': 'c' * 64, 'data': {'item': []}}


def synthetic_effective_properties(emitter_class, overrides):
    return {**SYNTHETIC_CLASS_DEFAULTS['Engine.ParticleEmitter'], **SYNTHETIC_CLASS_DEFAULTS.get(emitter_class, {}),
            **({'UseMeshBlendMode': False} if emitter_class == 'Engine.MeshEmitter' else {}), **overrides}


def staged_component(object_name, emitter_class, texture, overrides=None, bindings=None):
    return {'object': object_name, 'class': emitter_class, 'effectiveProperties': synthetic_effective_properties(emitter_class, overrides or {}),
            'bindings': bindings or {'mesh': None, 'texture': texture, 'primitiveMaterials': []}}


def sprite_feature_reasons(overrides):
    return unported_emitter_feature_reasons(staged_component('fx.a.SpriteEmitter0', 'Engine.SpriteEmitter', {'assetId': 't'}, overrides),
                                            EMITTER_FEATURE_RULES)


class SyntheticSkillEffectRun(SkillEffectConversionRun):
    def __init__(self, project_root, simulated_emitter_classes, candidate_document=NO_CANDIDATE_DOCUMENT, candidate_binding_rows=(),
                 skill_agent_packages=None, weapongrp_table=NO_EFFECT_WEAPONGRP_TABLE):
        self.project_root = Path(project_root)
        self.ledger = UnitLedger(lane_work_root(project_root, 'actors'), SKILL_EFFECT_ROOT_STEP, SKILL_EFFECT_ROOT_ALGORITHM_VERSION)
        self.store_root = self.project_root / 'artifacts' / 'lane-store' / 'actors' / 'l2'
        self.bindings_by_root = {VISUAL_ROOT: [{'key': 'skill:1011:1', 'skillId': 1011, 'level': 1, 'soundRowOrdinal': 1}]}
        self.tables = SimpleNamespace(binding_rows=self.bindings_by_root[VISUAL_ROOT])
        self.simulated_emitter_classes = simulated_emitter_classes
        self.emitter_feature_rules = EMITTER_FEATURE_RULES
        self.tool_identity = {'converterSha256': 'b' * 64}
        self.input_records = INPUT_RECORDS
        self.dispatch_classes = SkillDispatchClassUnits(self, candidate_document, list(candidate_binding_rows))
        self.source_dispatches = SkillSourceDispatchUnits(self, list(candidate_binding_rows))
        self.packages = skill_agent_packages or authored_skill_agent_packages(SYNTHETIC_AGENT_REFERENCES)
        self.effect_agents = SkillEffectAgents(self.packages, SyntheticClassScripts({}), self.ledger.work_root, ())
        self.weapon_effect_classes = WeaponEffectClassUnits(self, weapongrp_table, WEAPON_INPUT_RECORDS)

    def seal_converted_root(self, components):
        unit_key, _, config, fingerprint = self.root_work(VISUAL_ROOT)
        step_directory = self.ledger.begin(unit_key, fingerprint)
        manifest_path = step_directory / STAGED_EFFECTS_FOLDER / STAGED_MANIFEST_SHA256 / STAGED_MANIFEST_NAME
        manifest_path.parent.mkdir(parents=True)
        manifest_path.write_bytes(canonical_json_bytes({'components': components}))
        outcome_path = step_directory / ROOT_OUTCOME_RECORD_NAME
        outcome_path.write_bytes(canonical_json_bytes({'status': 'converted', 'reason': None,
                                                       'emitterClasses': sorted({component['class'] for component in components}),
                                                       'manifestSha256': STAGED_MANIFEST_SHA256,
                                                       'effectAgent': self.effect_agents.effect_agent(VISUAL_ROOT)}))
        outputs = [file_output_record(self.ledger.lane_folder, path) for path in (outcome_path, manifest_path)]
        self.ledger.seal(unit_key, fingerprint, {'config': config, 'inputs': INPUT_RECORDS, 'outputs': outputs, 'gapRows': []})


class SealedSkillRootOutcomeTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.project_root = Path(temporary_directory.name).resolve() / 'project'
        (self.project_root / 'artifacts').mkdir(parents=True)
        components = [staged_component('fx.a.SpriteEmitter0', 'Engine.SpriteEmitter', {'assetId': 't'}),
                      staged_component('fx.a.RibbonEmitter1', 'Engine.RibbonEmitter', None)]
        SyntheticSkillEffectRun(self.project_root, SIMULATED_BEFORE_RIBBON).seal_converted_root(components)

    def test_a_root_sealed_before_its_unbound_class_was_simulated_is_refused_and_not_published_once_it_is(self):
        outcome = SyntheticSkillEffectRun(self.project_root, SIMULATED_WITH_RIBBON).root_outcomes()[VISUAL_ROOT]
        self.assertEqual((outcome['status'], outcome['reason'], outcome['converted']),
                         ('gap', 'converter-refused:fx.a.RibbonEmitter1 has no converted resource', False))

    def test_the_same_seal_stays_an_unported_class_gap_while_its_unbound_class_is_not_simulated(self):
        outcome = SyntheticSkillEffectRun(self.project_root, SIMULATED_BEFORE_RIBBON).root_outcomes()[VISUAL_ROOT]
        self.assertEqual((outcome['status'], outcome['reason'], outcome['converted']),
                         ('gap', 'emitter-class-unported:Engine.RibbonEmitter', True))

    def test_a_rewrite_with_unchanged_outcomes_keeps_the_compact_lane_catalog_bytes_the_other_actor_writers_wrote(self):
        run = SyntheticSkillEffectRun(self.project_root, SIMULATED_BEFORE_RIBBON)
        run.write_store_records(run.root_outcomes(), {}, {}, {})
        catalog, _ = read_store_catalog(run.store_root)
        compact_catalog_bytes = json_bytes(catalog)
        (run.store_root / STORE_CATALOG_NAME).write_bytes(compact_catalog_bytes)
        run.write_store_records(run.root_outcomes(), {}, {}, {})
        self.assertEqual((run.store_root / STORE_CATALOG_NAME).read_bytes(), compact_catalog_bytes)


class ConvertedRootEmitterFeatureTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.project_root = Path(temporary_directory.name).resolve() / 'project'
        (self.project_root / 'artifacts').mkdir(parents=True)

    def root_outcomes_of(self, components):
        run = SyntheticSkillEffectRun(self.project_root, SIMULATED_WITH_RIBBON)
        run.seal_converted_root(components)
        return run.root_outcomes()

    def test_a_converted_root_with_an_unported_feature_is_a_converted_feature_gap(self):
        outcomes = self.root_outcomes_of([staged_component('fx.a.SpriteEmitter0', 'Engine.SpriteEmitter', {'assetId': 't'}, {'UseCollision': True})])
        outcome = outcomes[VISUAL_ROOT]
        self.assertEqual((outcome['status'], outcome['reason'], outcome['converted']), ('gap', 'emitter-feature-unported:UseCollision', True))
        self.assertEqual(outcome['emitterFeatureGaps'], [{'emitter': 'fx.a.SpriteEmitter0', 'reason': 'emitter-feature-unported:UseCollision'}])
        self.assertEqual(emitter_feature_gap_roots_by_reason(outcomes), {'emitter-feature-unported:UseCollision': 1})

    def test_a_converted_root_without_an_unported_feature_keeps_its_class_verdict(self):
        outcome = self.root_outcomes_of([staged_component('fx.a.SpriteEmitter0', 'Engine.SpriteEmitter', {'assetId': 't'})])[VISUAL_ROOT]
        self.assertEqual((outcome['status'], outcome['reason'], outcome['converted'], outcome['emitterFeatureGaps']), ('pass', None, True, []))

    def test_a_mesh_emitter_that_keeps_its_static_mesh_materials_is_a_use_mesh_blend_mode_gap(self):
        components = [staged_component('fx.a.SpriteEmitter0', 'Engine.SpriteEmitter', {'assetId': 't'}),
                      staged_component('fx.a.MeshEmitter1', 'Engine.MeshEmitter', None, {'UseMeshBlendMode': True}, BOUND_MESH)]
        outcome = self.root_outcomes_of(components)[VISUAL_ROOT]
        self.assertEqual((outcome['status'], outcome['reason'], outcome['converted']), ('gap', 'emitter-feature-unported:UseMeshBlendMode', True))

    def test_every_unported_feature_of_every_component_is_listed_and_the_first_names_the_root(self):
        components = [staged_component('fx.a.SpriteEmitter0', 'Engine.SpriteEmitter', {'assetId': 't'}, {'WeatherEffect': True, 'UseDirectionAs': 1, 'SpinParticles': True}),
                      staged_component('fx.a.MeshEmitter1', 'Engine.MeshEmitter', None, {'CoordinateSystem': 3, 'UseMeshBlendMode': True}, BOUND_MESH)]
        outcome = self.root_outcomes_of(components)[VISUAL_ROOT]
        self.assertEqual(outcome['reason'], 'emitter-feature-unported:WeatherEffect')
        self.assertEqual([f"{gap['emitter']} {gap['reason']}" for gap in outcome['emitterFeatureGaps']], [
            'fx.a.SpriteEmitter0 emitter-feature-unported:WeatherEffect', 'fx.a.SpriteEmitter0 emitter-feature-unported:UseDirectionAs',
            'fx.a.MeshEmitter1 emitter-feature-unported:CoordinateSystem', 'fx.a.MeshEmitter1 emitter-feature-unported:UseMeshBlendMode'])


def agent_binding_row(skill_id, level, visual_root, sound_row_ordinal):
    return {'key': f'skill:{skill_id}:{level}', 'skillId': skill_id, 'level': level, 'status': 'visual-root', 'visualRoot': visual_root,
            'soundRowOrdinal': sound_row_ordinal, 'soundReason': None, 'reason': None}


AGENT_BINDING_ROWS = [agent_binding_row(21, 1, CONVERTED_AGENT_ROOT, 1), agent_binding_row(21, 2, CONVERTED_AGENT_ROOT, 2),
                      agent_binding_row(22, 1, GAP_AGENT_ROOT, None), agent_binding_row(23, 1, LEAF_AGENT_ROOT, 1),
                      agent_binding_row(24, 1, ABSENT_AGENT_ROOT, 1)]


class AgentServingSkillEffectRun(SyntheticSkillEffectRun):
    def __init__(self, project_root):
        leaf_agent = SyntheticSkillAgent(LEAF_AGENT_OBJECT, (float_tag('FlyingTime', 0.25),))
        packages = SyntheticSkillAgentPackages([authored_skill_agent(CONVERTED_AGENT_ROOT), authored_skill_agent(GAP_AGENT_ROOT), leaf_agent])
        super().__init__(project_root, SIMULATED_WITH_RIBBON, skill_agent_packages=packages)
        self.bindings_by_root = skill_bindings_by_visual_root(AGENT_BINDING_ROWS)
        self.tables = SimpleNamespace(binding_rows=AGENT_BINDING_ROWS, skill_table_identity=SKILL_TABLE_IDENTITY)

    def migrated_bundle_outcome(self, recipe, closure_item, closure_of, step_directory):
        try:
            self.packages.resolve(closure_item, SKILL_AGENT_CLASS_NAME)
        except FormatError as error:
            return self.gap_outcome(CONVERTER_REFUSED_REASON_PREFIX + str(error))
        manifest_path = step_directory / STAGED_EFFECTS_FOLDER / STAGED_MANIFEST_SHA256 / STAGED_MANIFEST_NAME
        manifest_path.parent.mkdir(parents=True)
        manifest_path.write_bytes(canonical_json_bytes({'components': [staged_component('fx.a.SpriteEmitter0', 'Engine.SpriteEmitter', {'assetId': 't'})]}))
        return {'status': 'converted', 'reason': None, 'emitterClasses': ['Engine.SpriteEmitter'], 'manifestSha256': STAGED_MANIFEST_SHA256}

    def sealed_effect_agent(self, visual_root):
        return self.sealed_root_outcome(visual_root)['effectAgent']


class SkillEffectAgentServingTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.project_root = Path(temporary_directory.name).resolve() / 'project'
        (self.project_root / 'artifacts').mkdir(parents=True)
        self.run = AgentServingSkillEffectRun(self.project_root)
        self.outcomes, _ = convert_skill_batch_slice(self.run, 10, lambda: None)
        catalog, _ = read_store_catalog(self.run.store_root)
        self.records_by_root = {}
        for record in catalog['effectComponents']:
            self.records_by_root.setdefault(record['bundleId'], []).append(record)

    def test_every_record_of_a_converted_root_serves_the_agent_its_bundle_id_names(self):
        records = self.records_by_root[skill_root_bundle_id(CONVERTED_AGENT_ROOT)]
        self.assertEqual([record['id'] for record in records], ['interlude:skill:21:level:1:native-description-action',
                                                                'interlude:skill:21:level:2:native-description-action'])
        for record in records:
            self.assertEqual(record['effectAgent'], expected_authored_effect_agent(CONVERTED_AGENT_ROOT))
            self.assertEqual(record['effectAgent']['object'].lower(), record['bundleId'].removeprefix('interlude:skill-root:').lower())
        self.assertEqual(self.run.sealed_effect_agent(CONVERTED_AGENT_ROOT), expected_authored_effect_agent(CONVERTED_AGENT_ROOT))

    def test_a_root_without_an_exact_skillsound_row_still_seals_its_agent(self):
        self.assertEqual({outcome['key']: outcome['status'] for outcome in self.outcomes}[f'skill-root:{GAP_AGENT_ROOT}'], 'gap')
        self.assertEqual(self.run.sealed_effect_agent(GAP_AGENT_ROOT), expected_authored_effect_agent(GAP_AGENT_ROOT))
        self.assertNotIn(skill_root_bundle_id(GAP_AGENT_ROOT), self.records_by_root)

    def test_an_agent_found_by_its_last_name_part_serves_its_flying_time_with_the_object_the_client_loads(self):
        [record] = self.records_by_root[skill_root_bundle_id(LEAF_AGENT_ROOT)]
        self.assertEqual(record['effectAgent'], expected_effect_agent(
            LEAF_AGENT_ROOT, LEAF_REFERENCE_RESOLUTION, {'status': 'authored', 'seconds': 0.25}, LEAF_AGENT_OBJECT))

    def test_an_agent_absent_from_skill_usk_is_sealed_as_absent_and_the_batch_converts_every_other_root(self):
        self.assertEqual([(outcome['key'], outcome['status']) for outcome in self.outcomes],
                         [(f'skill-root:{CONVERTED_AGENT_ROOT}', 'converted'), (f'skill-root:{GAP_AGENT_ROOT}', 'gap'),
                          (f'skill-root:{LEAF_AGENT_ROOT}', 'converted'), (f'skill-root:{ABSENT_AGENT_ROOT}', 'gap')])
        self.assertEqual(self.run.sealed_effect_agent(ABSENT_AGENT_ROOT), expected_effect_agent(
            ABSENT_AGENT_ROOT, None, {'status': 'absent', 'reason': f'skill-effect-agent-absent-from-skill-usk:{ABSENT_AGENT_ROOT}'}))
        self.assertEqual(self.run.sealed_root_outcome(ABSENT_AGENT_ROOT)['reason'],
                         f'{CONVERTER_REFUSED_REASON_PREFIX}Native object missing/ambiguous: {ABSENT_AGENT_ROOT}')
        self.assertEqual(self.run.sealed_effect_agent(LEAF_AGENT_ROOT)['resolution'], LEAF_REFERENCE_RESOLUTION)
        self.assertEqual(self.run.sealed_effect_agent(CONVERTED_AGENT_ROOT)['resolution'], EXACT_QUALIFIED_RESOLUTION)


class EmitterFeatureRuleTests(unittest.TestCase):
    def test_the_age_driven_atlas_blend_needs_blending_no_random_cell_and_more_than_one_cell(self):
        blending = {'BlendBetweenSubdivisions': True, 'UseRandomSubdivision': False}
        self.assertEqual(sprite_feature_reasons({**blending, 'TextureUSubdivisions': 2, 'TextureVSubdivisions': 1}),
                         ['emitter-feature-unported:BlendBetweenSubdivisions'])
        self.assertEqual(sprite_feature_reasons({**blending, 'TextureUSubdivisions': 1, 'TextureVSubdivisions': 0}), [])
        self.assertEqual(sprite_feature_reasons({**blending, 'UseRandomSubdivision': True, 'TextureUSubdivisions': 4}), [])

    def test_every_direction_usage_and_a_negative_spawn_source_are_ported(self):
        for direction_usage in range(8):
            self.assertEqual(sprite_feature_reasons({'UseDirectionAs': direction_usage, 'SpinParticles': False, 'SpawnFromOtherEmitter': -1}), [])
        self.assertEqual(sprite_feature_reasons({'UseDirectionAs': 4, 'SpawnFromOtherEmitter': 0}), ['emitter-feature-unported:SpawnFromOtherEmitter'])

    def test_spinning_oriented_axes_and_an_owner_turned_projection_normal_stay_unported(self):
        self.assertEqual(sprite_feature_reasons({'UseDirectionAs': 7, 'SpinParticles': True}), [])
        self.assertEqual(sprite_feature_reasons({'UseDirectionAs': 1, 'SpinParticles': True}), ['emitter-feature-unported:UseDirectionAs'])
        self.assertEqual(sprite_feature_reasons({'UseDirectionAs': 4, 'UseRotationFrom': 1}), ['emitter-feature-unported:UseDirectionAs'])
        self.assertEqual(sprite_feature_reasons({'UseDirectionAs': 5, 'UseRotationFrom': 1}), [])

    def test_sprite_only_features_do_not_apply_to_a_mesh_emitter(self):
        mesh = staged_component('fx.a.MeshEmitter1', 'Engine.MeshEmitter', None,
                                {'UseDirectionAs': 4, 'BlendBetweenSubdivisions': True, 'TextureUSubdivisions': 4}, BOUND_MESH)
        self.assertEqual(unported_emitter_feature_reasons(mesh, EMITTER_FEATURE_RULES), [])

    def test_a_component_without_a_class_default_feature_field_is_refused(self):
        component = staged_component('fx.a.SpriteEmitter0', 'Engine.SpriteEmitter', {'assetId': 't'})
        del component['effectiveProperties']['SpawnFromOtherEmitter']
        with self.assertRaisesRegex(EmitterFeatureCoverageError, 'no Interlude class default SpawnFromOtherEmitter'):
            unported_emitter_feature_reasons(component, EMITTER_FEATURE_RULES)

    def test_a_feature_field_of_the_wrong_type_is_refused(self):
        with self.assertRaisesRegex(EmitterFeatureCoverageError, 'UseCollision is not a boolean'):
            sprite_feature_reasons({'UseCollision': 1})

    def test_a_recipe_condition_outside_the_rule_vocabulary_is_refused(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            recipe_path = Path(temporary_directory) / 'recipes' / 'actors' / 'emitter-feature-coverage.json'
            recipe_path.parent.mkdir(parents=True)
            recipe = json.loads((ROOT / 'recipes' / 'actors' / 'emitter-feature-coverage.json').read_text(encoding='utf-8'))
            recipe['features'][0]['when']['test'] = 'is-odd'
            recipe_path.write_text(json.dumps(recipe), encoding='utf-8')
            with self.assertRaisesRegex(EmitterFeatureCoverageError, 'condition outside'):
                read_emitter_feature_rules(temporary_directory)


if __name__ == '__main__':
    unittest.main()
