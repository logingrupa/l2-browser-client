import argparse
import copy
import io
import json
from pathlib import Path
import re
import sys
import tempfile
import unittest
import wave

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from actors.actor_sound_batch import (actor_sound_key_argument, bundle_sort_key, decoded_config_keys, route_census_entries,
                                      run_actor_sound_slice, write_bundle_catalog_records)
from actors.actor_sound_bindings import (ACTOR_SOUND_BUNDLE_ID_PREFIX, NPC_NATIVE_NUMERIC_FIELDS, SKILL_SOUND_ROW_NAMES_NO_SOUND_REASON,
                                         actor_sound_bundle_id, actor_sound_gap_row, actor_sound_gap_rows,
                                         actor_sound_reference_counts, actor_sound_selections, build_actor_sound_recipe, skill_sound_row_actor_row,
                                         unrouted_field_gap_rows)
from actors.actor_sound_conversion import BundleStoreState, bundle_store_state
from actors.skill_sound_row_join import SKILL_SOUND_ROW_IDENTICAL_PAIR_REASON_PREFIX
from native_assets import archive_bytes
from native_assets_lib import combat_audio_bundle
from native_assets_lib.gltf import json_bytes
from native_assets_lib.sha256_identity import sha256_hex_digest
from native_store.gap_rows import load_gap_reason_patterns, validate_gap_row

PACKAGE_SHA256 = sha256_hex_digest(b'synthetic sound package')
NPCGRP_IDENTITY = {'path': 'system/npcgrp.dat', 'sha256': 'a' * 64}
EVIDENCE = 'work/actor-sounds/npc_20001/receipt.json'
BOUND_PROOF = {'proofPath': 'proof.json', 'proofSha256': 'b' * 64, 'anchors': ['Getter 0x1', 'Serialize 0x2']}


def bound_route(field_name, ordinal):
    return {'table': 'npcgrp', 'descriptorSha256': 'c' * 64, 'fieldOrdinal': ordinal, 'fieldName': field_name, 'routeProof': BOUND_PROOF}


BOUND_ROUTES = {'npcgrp': {'table': 'npcgrp', 'routes': {'attackItem': bound_route('attack_sound1', 8), 'defense': bound_route('defense_sound1', 9),
                                                         'damage': bound_route('damage_sound', 10)},
                           'unresolved': {'attackVoice': {'reason': 'combat-role-route-unresolved:npcgrp/attackVoice', 'detail': 'no member'}}}}
NO_BOUND_ROUTES = {'npcgrp': {'table': 'npcgrp', 'routes': {}, 'unresolved': {
    role: {'reason': f'combat-role-route-unresolved:npcgrp/{role}', 'detail': 'FL2NpcData::Serialize 0x104654f0 names no sound member in DAT order'}
    for role in ('attackItem', 'attackVoice', 'defense', 'damage')}}}
GREMLIN_ROW = {'npc_id': 20001, 'mesh_name': 'LineageMonsters.gremlin_m00', 'attack_sound1': [{'param_attack_sound1': ''}],
               'defense_sound1': [{'param_defense_sound1': 'MonSound.Hit_Wet_4'}],
               'damage_sound': [{'param_damage_sound': 'MonSound.gremlin_dmg_1'}, {'param_damage_sound': 'MonSound.gremlin_dmg_9'},
                                {'param_damage_sound': 'MonSound.gremlin_dmg_2'}],
               'sound_radius': 1234.5, 'sound_vol': 0.25, 'sound_random': 70.125}
GREMLIN_ACTOR_ROW = {'table': 'npcgrp', 'kind': 'actor', 'label': 'Gremlin (npcgrp npc_id 20001)', 'catalogId': 'npc-model:gremlin',
                     'sourceObject': 'LineageMonsters.gremlin_m00', 'match': [{'pointer': '/npc_id', 'value': 20001}]}


class ActorSoundCorpusFixture(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix='actor-sounds-')
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.inventory = {'kind': 'native-staged-sound-inventory', 'sounds': []}
        self.coverage = {'kind': 'native-staged-sound-coverage', 'sounds': []}
        for index, name in enumerate(['monsound.Public_Hit_Wet.Hit_Wet_4', 'monsound.gremlin.gremlin_dmg_1', 'monsound.gremlin.gremlin_dmg_2'], start=1):
            self.add_sound(name, index)
        self.rows = [{'npc_id': 1, 'mesh_name': 'Other.mesh'}, copy.deepcopy(GREMLIN_ROW)]

    def write(self, name, data):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return {'path': name, 'bytes': len(data), 'sha256': sha256_hex_digest(data)}

    def add_sound(self, object_name, export_index, verified=True):
        stream = io.BytesIO()
        with wave.open(stream, 'wb') as writer:
            writer.setnchannels(1)
            writer.setsampwidth(2)
            writer.setframerate(22050)
            writer.writeframes(bytes([export_index, 0]) * 8)
        wav = stream.getvalue()
        prefix, stable = f'cache/{export_index}', f'FIXTURE:{PACKAGE_SHA256}:{export_index}'
        asset = {'schemaVersion': 1, 'kind': 'audio', 'id': 'interlude:' + object_name,
                 'source': {'edition': 'interlude', 'object': object_name, 'sha256': PACKAGE_SHA256}, 'audio': {'file': 'audio.wav'}, 'animationEvents': []}
        payloads = {'audio.wav': wav, 'provenance.json': json_bytes({'metadata': {'nativeExportIndex': export_index,
                                                                                  'nativePayloadSha256': sha256_hex_digest(wav), 'encodedAudioUnchanged': True}})}
        asset['files'] = [{'path': name, 'bytes': len(data), 'sha256': sha256_hex_digest(data)} for name, data in payloads.items()]
        archive = self.write('lane/' + prefix + '/asset.l2asset', archive_bytes(asset, payloads))
        audio = self.write('lane/' + prefix + '/audio.wav', wav)
        native = self.write(f'lane/source/{export_index}.bin', wav)
        self.inventory['sounds'].append({'stableId': stable, 'status': 'source-ready', 'id': asset['id'],
                                         'export': {'object': object_name, 'classObject': 'Engine.Sound', 'exportIndex': export_index},
                                         'sourcePackage': {'sha256': PACKAGE_SHA256, 'relativePath': 'Sounds/MonSound.uax'},
                                         'nativePayload': {**native, 'path': f'source/{export_index}.bin'},
                                         'nativeSound': {'exportIndex': export_index, 'embeddedPayloadSha256': sha256_hex_digest(wav)},
                                         'serializedExport': {'offsetUnwrapped': export_index * 1000}})
        if verified:
            self.coverage['sounds'].append({'stableId': stable, 'status': 'exported-and-verified', 'products': {
                'archive': {**archive, 'path': prefix + '/asset.l2asset'}, 'audio': {**audio, 'path': prefix + '/audio.wav'}}})

    def recipe_inputs(self, table_name='npcgrp', collection='npc', rows=None):
        rows = self.rows if rows is None else rows
        original = self.write(f'lane/tables/{table_name}.dat', f'synthetic {table_name} original'.encode())
        table = {'schemaVersion': 1, 'edition': 'interlude', 'source': f'system/{table_name}.dat', 'sourceSha256': original['sha256'],
                 'decodedSha256': sha256_hex_digest(json_bytes(rows)), 'schema': {'fixture': True},
                 'data': {collection: rows, 'data': len(rows)}}
        decoded = self.write(f'lane/tables/{table_name}.json', json_bytes(table))
        inventory = self.write('lane/inventory.json', json_bytes(self.inventory))
        coverage = self.write('lane/coverage.json', json_bytes({**self.coverage, 'inventorySha256': inventory['sha256']}))
        return {'corpus': {'root': 'lane', 'inventory': inventory, 'coverage': coverage},
                'tables': {table_name: {'original': original, 'decoded': decoded}}}

    def built_manifest(self, routes=BOUND_ROUTES):
        recipe = build_actor_sound_recipe('npc:20001', [GREMLIN_ACTOR_ROW], [self.rows[1]], routes, self.recipe_inputs())
        self.write('lane/recipe.json', json_bytes(recipe))
        manifest, _, _ = combat_audio_bundle.prepare(self.root, self.root / 'lane/recipe.json')
        return recipe, manifest


class ActorSoundRecipeTests(ActorSoundCorpusFixture):
    def test_the_recipe_holds_one_actor_selection_routed_only_by_bound_routes(self):
        recipe = build_actor_sound_recipe('npc:20001', [GREMLIN_ACTOR_ROW], [GREMLIN_ROW], BOUND_ROUTES, self.recipe_inputs())
        self.assertEqual(recipe['kind'], combat_audio_bundle.RECIPE_KIND)
        self.assertEqual(recipe['referencePolicy'], combat_audio_bundle.POLICY)
        self.assertEqual(len(recipe['selections']), 1)
        selection = recipe['selections'][0]
        self.assertEqual(selection['roles'], {'attackItem': 'attack_sound1', 'defense': 'defense_sound1', 'damage': 'damage_sound'})
        self.assertNotIn('attackVoice', selection['roles'])
        self.assertEqual((selection['id'], selection['catalogId'], selection['sourceObject']),
                         ('npc-20001-npcgrp', 'npc-model:gremlin', 'LineageMonsters.gremlin_m00'))
        self.assertEqual(recipe['routes'], {'npcgrp': BOUND_ROUTES['npcgrp']['routes']})
        self.assertNotIn('config', recipe)
        self.assertEqual(actor_sound_bundle_id('npc:20001'), 'actor-sounds:npc:20001')

    def test_the_builder_keeps_source_slot_positions_and_labels_each_reference(self):
        _, manifest = self.built_manifest()
        roles = manifest['selections'][0]['roles']
        self.assertEqual([(slot['index'], slot['reference'], slot['status']) for slot in roles['damage']['slots']], [
            (0, 'MonSound.gremlin_dmg_1', 'unique-package-leaf-candidate'), (1, 'MonSound.gremlin_dmg_9', 'no-package-leaf-candidate-in-inventory'),
            (2, 'MonSound.gremlin_dmg_2', 'unique-package-leaf-candidate')])
        self.assertEqual([(slot['status'], slot['dependencyId']) for slot in roles['attackItem']['slots']], [('empty', None)])
        self.assertEqual(actor_sound_reference_counts(manifest), {'exactIdentity': 0, 'uniquePackageLeafCandidate': 3, 'unresolved': 1, 'empty': 1})

    def test_the_npcgrp_floats_reach_the_manifest_as_native_radius_volume_and_random_unrounded(self):
        _, manifest = self.built_manifest()
        self.assertEqual(manifest['selections'][0]['numeric'], {'soundRadius': 1234.5, 'soundVolume': 0.25, 'soundRandom': 70.125})
        self.assertEqual(NPC_NATIVE_NUMERIC_FIELDS, {'soundRadius': 'sound_radius', 'soundVolume': 'sound_vol', 'soundRandom': 'sound_random'})

    def test_unbound_roles_and_unadmitted_references_become_gap_rows_and_an_empty_field_records_none(self):
        _, manifest = self.built_manifest()
        rows = actor_sound_gap_rows('npc:20001', [GREMLIN_ACTOR_ROW], BOUND_ROUTES, manifest, {'npcgrp': NPCGRP_IDENTITY}, EVIDENCE, {})
        self.assertEqual([(row['reason'], row['sourceIdentity'].get('object')) for row in rows], [
            ('combat-role-route-unresolved:npcgrp/attackVoice', None), ('sound-identity-unresolved', 'MonSound.gremlin_dmg_9')])
        reason_patterns = load_gap_reason_patterns()
        for row in rows:
            self.assertEqual((row['part'], row['step'], row['status'], row['evidence']), ('audio', 'actor-sounds', 'gap', EVIDENCE))
            validate_gap_row(row, reason_patterns)

    def test_with_no_bound_route_the_selection_is_left_out_and_every_role_is_a_gap_row(self):
        self.assertIsNone(build_actor_sound_recipe('npc:20001', [GREMLIN_ACTOR_ROW], [GREMLIN_ROW], NO_BOUND_ROUTES, self.recipe_inputs()))
        rows = actor_sound_gap_rows('npc:20001', [GREMLIN_ACTOR_ROW], NO_BOUND_ROUTES, None, {'npcgrp': NPCGRP_IDENTITY}, EVIDENCE, {})
        self.assertEqual([row['reason'] for row in rows], [f'combat-role-route-unresolved:npcgrp/{role}'
                                                           for role in ('attackItem', 'attackVoice', 'defense', 'damage')])

    def test_two_builds_give_byte_identical_recipes_and_gap_rows(self):
        first_recipe, first_manifest = self.built_manifest()
        second_recipe, second_manifest = self.built_manifest()
        self.assertEqual(json_bytes(first_recipe), json_bytes(second_recipe))
        gap_rows = [json_bytes(actor_sound_gap_rows('npc:20001', [GREMLIN_ACTOR_ROW], BOUND_ROUTES, manifest, {'npcgrp': NPCGRP_IDENTITY}, EVIDENCE, {}))
                    for manifest in (first_manifest, second_manifest)]
        self.assertEqual(gap_rows[0], gap_rows[1])


class ActorSoundIdentityBoundaryTests(ActorSoundCorpusFixture):
    def test_one_exact_identity_binds_exact_and_a_group_less_reference_with_one_leaf_binds_as_a_candidate(self):
        self.rows[1]['defense_sound1'] = [{'param_defense_sound1': 'monsound.Public_Hit_Wet.Hit_Wet_4'}]
        _, manifest = self.built_manifest()
        roles = manifest['selections'][0]['roles']
        self.assertEqual(roles['defense']['slots'][0]['status'], 'exact-identity')
        self.assertEqual(roles['damage']['slots'][0]['status'], 'unique-package-leaf-candidate')

    def test_two_leaf_candidates_stay_unresolved_with_a_gap_row(self):
        self.add_sound('monsound.Other_Group.gremlin_dmg_1', 9)
        _, manifest = self.built_manifest()
        slot = manifest['selections'][0]['roles']['damage']['slots'][0]
        self.assertEqual((slot['status'], slot['dependencyId']), ('ambiguous-package-leaf-candidates', None))
        rows = actor_sound_gap_rows('npc:20001', [GREMLIN_ACTOR_ROW], BOUND_ROUTES, manifest, {'npcgrp': NPCGRP_IDENTITY}, EVIDENCE, {})
        self.assertIn(('sound-identity-unresolved', 'MonSound.gremlin_dmg_1'), [(row['reason'], row['sourceIdentity'].get('object')) for row in rows])

    def test_a_candidate_whose_conversion_was_refused_records_the_converter_reason(self):
        self.coverage['sounds'] = [row for row in self.coverage['sounds'] if not row['stableId'].endswith(':2')]
        _, manifest = self.built_manifest()
        refused = {f'FIXTURE:{PACKAGE_SHA256}:2': 'converter-refused:Native Sound lazy-array boundaries do not match export'}
        rows = actor_sound_gap_rows('npc:20001', [GREMLIN_ACTOR_ROW], BOUND_ROUTES, manifest, {'npcgrp': NPCGRP_IDENTITY}, EVIDENCE, refused)
        self.assertIn('converter-refused:Native Sound lazy-array boundaries do not match export', [row['reason'] for row in rows])


class ActorSoundSourceRuleTests(unittest.TestCase):
    def test_the_python_and_typescript_generated_bundle_prefixes_are_equal(self):
        source = (ROOT / 'src' / 'audio' / 'generatedActorSoundBundlePrefix.ts').read_text(encoding='utf-8')
        match = re.search(r'generatedActorSoundBundlePrefix = "([^"]+)"', source)
        self.assertEqual(match.group(1), ACTOR_SOUND_BUNDLE_ID_PREFIX)

    def test_no_binding_code_selects_a_sound_by_partial_case_folded_or_nearest_name(self):
        for name in ('actor_sound_bindings.py', 'combat_role_routes.py', 'actor_sound_conversion.py'):
            source = (ROOT / 'scripts' / 'actors' / name).read_text(encoding='utf-8')
            with self.subTest(name):
                self.assertIsNone(re.search(r'difflib|get_close_matches|startswith\(|casefold\(\)\.find|fuzzy', source, re.IGNORECASE))
                self.assertNotIn('previousValue', source)


SKILL_SOUND_ROW = {'skill_id': 4, 'skill_level': 1, 'cast_first': 'SkillSound.dash_cast', 'cast_second': '', 'cast_third': 'SkillSound.dash_echo',
                   'shot_first': 'SkillSound.dash_shot', 'shot_second': '', 'shot_third': '',
                   'caster_first': 'chrsound.m_hfighter_white', 'caster_second': '', 'caster_reserved': '', 'caster_shot_first': '',
                   'cast_first_volume': 1.0, 'cast_first_radius': 2.0, 'cast_third_volume': 3.0, 'cast_third_radius': 4.0,
                   'shot_first_volume': 5.0, 'shot_first_radius': 6.0}


def skill_member_route(field_name, ordinal, member, stage, volume_ordinal):
    return {'table': 'skillsoundgrp', 'descriptorSha256': 'c' * 64, 'fieldOrdinal': ordinal, 'fieldName': field_name, 'routeProof': BOUND_PROOF,
            'member': member, 'stage': stage, 'volume': {'fieldOrdinal': volume_ordinal, 'fieldName': f'{field_name}_volume'},
            'radius': {'fieldOrdinal': volume_ordinal + 1, 'fieldName': f'{field_name}_radius'}}


def caster_route(field_name, ordinal, mesh_type, mesh_class):
    return {'table': 'skillsoundgrp', 'descriptorSha256': 'c' * 64, 'fieldOrdinal': ordinal, 'fieldName': field_name, 'routeProof': BOUND_PROOF,
            'meshType': mesh_type, 'meshClass': mesh_class}


SKILL_ROUTES = {'skillsoundgrp': {'table': 'skillsoundgrp', 'unresolved': {}, 'routes': {
    'cast': [skill_member_route('cast_first', 2, 0, 1, 5), skill_member_route('cast_second', 11, 1, 1, 14), skill_member_route('cast_third', 20, 2, 1, 23)],
    'shot': [skill_member_route('shot_first', 3, 0, 2, 7), skill_member_route('shot_second', 12, 1, 2, 16), skill_member_route('shot_third', 21, 2, 2, 25)]}}}
CASTER_SKILL_ROUTES = {'skillsoundgrp': {**SKILL_ROUTES['skillsoundgrp'], 'casterIndexedRoutes': {
    'cast': [caster_route('caster_first', 29, 0, 'LineageWarrior.MFighter'), caster_route('caster_second', 30, 1, 'LineageWarrior.FFighter')]},
    'unroutedFields': [{'reason': 'skill-sound-caster-index-unresolved:cast',
                        'fields': [{'fieldOrdinal': 29, 'fieldName': 'caster_first'}, {'fieldOrdinal': 43, 'fieldName': 'caster_reserved'}]},
                       {'reason': 'skill-sound-caster-index-unresolved:shot', 'fields': [{'fieldOrdinal': 44, 'fieldName': 'caster_shot_first'}]}]}}


class ActorSoundSkillAndCharacterTests(ActorSoundCorpusFixture):
    def test_a_skill_sound_row_actor_row_names_its_row_ordinal_and_matches_its_skill_id_and_level(self):
        self.assertEqual(skill_sound_row_actor_row(3, SKILL_SOUND_ROW, []), {
            'table': 'skillsoundgrp', 'kind': 'skill', 'label': 'skillsoundgrp row 3 (skill 4 level 1)', 'skillId': 4, 'level': 1, 'rowOrdinal': 3,
            'match': [{'pointer': '/skill_id', 'value': 4}, {'pointer': '/skill_level', 'value': 1}]})

    def test_a_skill_sound_row_yields_one_selection_per_member_that_names_a_sound(self):
        actor_row = skill_sound_row_actor_row(3, SKILL_SOUND_ROW, [])
        selections = actor_sound_selections('skill-sound-row:3', actor_row, SKILL_ROUTES['skillsoundgrp'], SKILL_SOUND_ROW)
        self.assertEqual([(selection['id'], selection['roles']) for selection in selections], [
            ('skill-sound-row-3-skillsoundgrp-cast-member-0', {'cast': 'cast_first'}),
            ('skill-sound-row-3-skillsoundgrp-cast-member-2', {'cast': 'cast_third'}),
            ('skill-sound-row-3-skillsoundgrp-shot-member-0', {'shot': 'shot_first'})])
        self.assertEqual({(selection['kind'], selection['skillId'], selection['level']) for selection in selections}, {('skill', 4, 1)})
        self.assertEqual(selections[1]['label'], 'skillsoundgrp row 3 (skill 4 level 1) cast member 2')
        self.assertEqual([selection['nativeNumeric'] for selection in selections], [
            {'soundVolume': 'cast_first_volume', 'soundRadius': 'cast_first_radius'},
            {'soundVolume': 'cast_third_volume', 'soundRadius': 'cast_third_radius'},
            {'soundVolume': 'shot_first_volume', 'soundRadius': 'shot_first_radius'}])

    def test_a_caster_indexed_entry_that_names_a_sound_gets_a_selection_labelled_with_its_mesh_class(self):
        actor_row = skill_sound_row_actor_row(3, SKILL_SOUND_ROW, [])
        selections = actor_sound_selections('skill-sound-row:3', actor_row, CASTER_SKILL_ROUTES['skillsoundgrp'], SKILL_SOUND_ROW)
        caster = [selection for selection in selections if 'caster' in selection['id']]
        self.assertEqual([(selection['id'], selection['roles'], selection['sourceObject'], selection['label']) for selection in caster], [
            ('skill-sound-row-3-skillsoundgrp-cast-caster-mesh-type-0', {'cast': 'caster_first'}, 'LineageWarrior.MFighter',
             'skillsoundgrp row 3 (skill 4 level 1) cast caster mesh type 0 (LineageWarrior.MFighter)')])

    def test_a_caster_indexed_selection_reads_the_row_voice_bank_sound_volume_and_radius_as_its_native_numeric(self):
        actor_row = skill_sound_row_actor_row(3, SKILL_SOUND_ROW, [])
        selections = actor_sound_selections('skill-sound-row:3', actor_row, CASTER_SKILL_ROUTES['skillsoundgrp'], SKILL_SOUND_ROW)
        caster = [selection for selection in selections if 'caster' in selection['id']]
        self.assertEqual([selection['nativeNumeric'] for selection in caster], [{'soundVolume': 'cast_volume', 'soundRadius': 'cast_rad'}])
        self.assertEqual(next(selection for selection in selections if 'caster' not in selection['id'])['nativeNumeric'],
                         {'soundVolume': 'cast_first_volume', 'soundRadius': 'cast_first_radius'})

    def test_unrouted_fields_become_gap_rows_only_when_the_row_names_a_sound_there(self):
        actor_row = skill_sound_row_actor_row(3, SKILL_SOUND_ROW, [])
        rows = unrouted_field_gap_rows('skill-sound-row:3', [actor_row], [SKILL_SOUND_ROW], CASTER_SKILL_ROUTES, {'skillsoundgrp': NPCGRP_IDENTITY},
                                       EVIDENCE)
        self.assertEqual([row['reason'] for row in rows], ['skill-sound-caster-index-unresolved:cast'])
        reason_patterns = load_gap_reason_patterns()
        for row in rows:
            validate_gap_row(row, reason_patterns)
        self.assertEqual(unrouted_field_gap_rows('npc:20001', [GREMLIN_ACTOR_ROW], [GREMLIN_ROW], BOUND_ROUTES, {'npcgrp': NPCGRP_IDENTITY},
                                                 EVIDENCE), [])

    def test_an_npc_actor_row_keeps_one_selection_with_its_id_unchanged(self):
        selections = actor_sound_selections('npc:20001', GREMLIN_ACTOR_ROW, BOUND_ROUTES['npcgrp'], GREMLIN_ROW)
        self.assertEqual([(selection['id'], sorted(selection['roles'])) for selection in selections],
                         [('npc-20001-npcgrp', ['attackItem', 'damage', 'defense'])])

    def test_the_builder_accepts_the_member_selections_of_a_skill_sound_row(self):
        recipe = build_actor_sound_recipe('skill-sound-row:0', [skill_sound_row_actor_row(0, SKILL_SOUND_ROW, [])], [SKILL_SOUND_ROW], SKILL_ROUTES,
                                          self.recipe_inputs('skillsoundgrp', 'skillsound', [SKILL_SOUND_ROW]))
        self.write('lane/recipe.json', json_bytes(recipe))
        manifest, _, _ = combat_audio_bundle.prepare(self.root, self.root / 'lane/recipe.json')
        self.assertEqual([(selection['id'], list(selection['roles']), selection['rowOrdinal']) for selection in manifest['selections']], [
            ('skill-sound-row-0-skillsoundgrp-cast-member-0', ['cast'], 0), ('skill-sound-row-0-skillsoundgrp-cast-member-2', ['cast'], 0),
            ('skill-sound-row-0-skillsoundgrp-shot-member-0', ['shot'], 0)])
        self.assertEqual([selection['numeric'] for selection in manifest['selections']], [
            {'soundVolume': 1.0, 'soundRadius': 2.0}, {'soundVolume': 3.0, 'soundRadius': 4.0}, {'soundVolume': 5.0, 'soundRadius': 6.0}])
        self.assertEqual(recipe['routes'], {'skillsoundgrp': SKILL_ROUTES['skillsoundgrp']['routes']})

    def test_the_skill_sound_row_gap_only_reasons_are_listed_gap_reasons(self):
        reason_patterns = load_gap_reason_patterns()
        for reason in (SKILL_SOUND_ROW_NAMES_NO_SOUND_REASON, f'{SKILL_SOUND_ROW_IDENTICAL_PAIR_REASON_PREFIX}2'):
            with self.subTest(reason):
                validate_gap_row(actor_sound_gap_row('skill-sound-row:0', reason, NPCGRP_IDENTITY, EVIDENCE), reason_patterns)

    def test_a_character_and_its_attack_voice_group_keys_are_actor_sound_bundles_and_other_forms_are_refused(self):
        for key in ('skill-sound-row:3', 'character:0', 'character:13', 'character:13:attack-voice:7'):
            with self.subTest(key):
                self.assertEqual(actor_sound_key_argument(key), key)
        for key in ('skill:4:2', 'character:0:attack-voice', 'character:0:attack-voice:10', 'character:0:defense:1', 'character:-1'):
            with self.subTest(key), self.assertRaises(argparse.ArgumentTypeError):
                actor_sound_key_argument(key)


class FakeSoundBundles:
    def __init__(self, keys, sealed_keys):
        self.keys, self.sealed_keys, self.converted, self.synchronized, self.capacity_checks = keys, sealed_keys, [], [], []

    def sealed_store_state(self, run, bundle_key):
        return BundleStoreState(None, []) if bundle_key in self.sealed_keys else None

    def convert(self, run, bundle_key):
        self.converted.append(bundle_key)
        return {'key': bundle_key}, BundleStoreState(None, [])

    def require_capacity(self, run, planned_keys, skipped_sealed_states):
        self.capacity_checks.append((list(planned_keys), list(skipped_sealed_states)))

    def synchronize_store(self, run, converted_states, skipped_sealed_states):
        self.synchronized.append((list(converted_states), list(skipped_sealed_states)))
        return set()


class ActorSoundBatchSliceTests(unittest.TestCase):
    def test_bundle_keys_order_npcs_then_skill_sound_rows_by_number(self):
        keys = ['skill-sound-row:2', 'npc:100', 'skill-sound-row:10', 'npc:20001', 'npc:9']
        self.assertEqual(sorted(keys, key=bundle_sort_key), ['npc:9', 'npc:100', 'npc:20001', 'skill-sound-row:2', 'skill-sound-row:10'])

    def test_character_keys_follow_npcs_with_each_character_before_its_attack_voice_groups(self):
        keys = ['skill-sound-row:0', 'character:10', 'character:2:attack-voice:7', 'character:2', 'npc:5', 'character:2:attack-voice:0']
        self.assertEqual(sorted(keys, key=bundle_sort_key), ['npc:5', 'character:2', 'character:2:attack-voice:0', 'character:2:attack-voice:7',
                                                             'character:10', 'skill-sound-row:0'])

    def test_a_slice_skips_sealed_bundles_converts_up_to_the_limit_and_runs_the_preflight_before_each(self):
        sealed_keys = ('npc:1', 'npc:3')
        bundles, preflights = FakeSoundBundles(['npc:1', 'npc:2', 'npc:3', 'npc:4'], sealed_keys), []
        outcomes, _ = run_actor_sound_slice(None, bundles, 1, lambda: preflights.append(len(bundles.converted)))
        self.assertEqual([outcome['key'] for outcome in outcomes], ['npc:2'])
        self.assertEqual(bundles.synchronized, [(['npc:2'], ['npc:1'])])
        self.assertEqual(bundles.capacity_checks, [(['npc:2'], ['npc:1'])])
        unlimited_bundles = FakeSoundBundles(bundles.keys, sealed_keys)
        outcomes, _ = run_actor_sound_slice(None, unlimited_bundles, 5, lambda: None)
        self.assertEqual([outcome['key'] for outcome in outcomes], ['npc:2', 'npc:4'])
        self.assertEqual(unlimited_bundles.synchronized, [(['npc:2', 'npc:4'], ['npc:1', 'npc:3'])])
        self.assertEqual(preflights, [0])

    def test_the_census_names_the_gate_of_a_gated_route_and_lists_a_shared_field_route_with_its_shared_role(self):
        gate = {'file': 'system/ALAudio.int', 'sha256': 'f' * 64, 'section': 'CharSound', 'values': {'Random': 50}, 'nativeDefaults': {'Random': 100},
                'anchors': ['Getter 0x1']}
        binding = {'table': 'weapongrp', 'routes': {'attackItem': {**bound_route('swing', 4), 'configSettings': gate}},
                   'sharedFieldRoutes': {'shield': {**bound_route('swing', 4), 'sharesRole': 'attackItem'}}, 'unresolved': {}}
        entries = route_census_entries(binding)
        self.assertEqual(entries['attackItem'], {'status': 'bound', 'fieldOrdinal': 4, 'fieldName': 'swing', 'reason': None,
                                                 'anchors': BOUND_PROOF['anchors'], 'configSettings': gate})
        self.assertEqual((entries['shield']['fieldName'], entries['shield']['sharesRole']), ('swing', 'attackItem'))
        self.assertNotIn('configSettings', route_census_entries(BOUND_ROUTES['npcgrp'])['damage'])

    def test_the_census_names_the_open_gaps_of_single_list_and_shared_routes(self):
        riding = [{'name': 'riding-weapon-type', 'detail': 'text'}]
        fallback = [{'name': 'shield-defense-fallback', 'detail': 'text'}]
        binding = {'table': 'weapongrp', 'unresolved': {}, 'routes': {
            'attackItem': bound_route('swing', 4), 'attackVoice': [{**bound_route('voice', 5), 'member': 0, 'openGaps': riding}]},
            'sharedFieldRoutes': {'shield': {**bound_route('swing', 4), 'sharesRole': 'attackItem', 'openGaps': fallback}}}
        entries = route_census_entries(binding)
        self.assertEqual((entries['attackVoice']['openGaps'], entries['shield']['openGaps']), (riding, fallback))
        self.assertNotIn('openGaps', entries['attackItem'])

    def test_the_alaudio_config_keys_are_read_per_section_in_file_order_without_comments(self):
        decoded = b'[Public]\r\nObject=(Name=X)\r\n; Commented=1\r\n[EtcSound]\r\nCriticalSound=SkillSound.Critical_Hit_02\r\nCriticalSound_Vol=250.0\r\n'
        self.assertEqual(decoded_config_keys(decoded), ['Public.Object', 'EtcSound.CriticalSound', 'EtcSound.CriticalSound_Vol'])

    def test_a_repeated_alaudio_section_and_key_give_one_effective_key(self):
        decoded = (b'[EtcSound]\r\nCriticalSound=SkillSound.Critical_Hit_01\r\n[Public]\r\nObject=(Name=X)\r\n'
                   b'[etcsound]\r\ncriticalsound=SkillSound.Critical_Hit_02\r\nCriticalSound_Vol=250.0\r\n')
        self.assertEqual(decoded_config_keys(decoded), ['EtcSound.criticalsound', 'EtcSound.CriticalSound_Vol', 'Public.Object'])


class ActorSoundCatalogRecordTests(unittest.TestCase):
    def test_a_resealed_bundle_replaces_its_own_combat_audio_record(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            store_root = Path(temporary_directory).resolve() / 'artifacts' / 'lane-store' / 'actors' / 'l2'
            for manifest_sha256 in ('a' * 64, 'b' * 64):
                receipt = {'config': {'actorRows': [GREMLIN_ACTOR_ROW]}, 'gapRows': [],
                           'outputs': [{'path': f'l2/combat-audio/{manifest_sha256}/manifest.json', 'bytes': 10, 'sha256': manifest_sha256}]}
                write_bundle_catalog_records(store_root, {'npc:20001': bundle_store_state('npc:20001', receipt)}, {}, ['npc:20001'])
            catalog = json.loads((store_root / 'catalog.json').read_bytes())
        self.assertEqual(catalog['combatAudio'], [{'id': 'actor-sounds:npc:20001', 'manifest': f'/l2/combat-audio/{"b" * 64}/manifest.json',
                                                   'manifestBytes': 10, 'manifestSha256': 'b' * 64}])


if __name__ == '__main__':
    unittest.main()
