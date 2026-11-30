import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from actors.actor_sound_batch import ActorSoundBundles, combat_audio_capacity
from actors.actor_sound_bindings import actor_sound_gap_row, actor_sound_selections, build_actor_sound_recipe
from actors.actor_sound_character_bundles import (CharacterSoundBundlePlanError, character_actor_row, planned_character_sound_bundles,
                                                  skipped_character_bundles)
from actors.actor_sound_conversion import ActorSoundConversionError, ActorSoundConversionRun
from actors.character_census_identity import CHARACTER_CENSUS_RELATIVE_PATH
from actors.combat_role_routes import CONFIG_SETTINGS_FIELD, bound_config_settings
from actors.combat_sound_route_recipe import read_combat_sound_route_recipe
from catalog_store_fixture import write_profile_manifest, write_store_catalog
from native_assets_lib import combat_audio_bundle
from native_assets_lib.gltf import json_bytes
from native_assets_lib.sha256_identity import sha256_hex_digest
from native_store.converter_source_closure import lf_normalized_sha256
from native_store.store_paths import lane_store_root
from test_actor_sound_bindings import BOUND_PROOF, ActorSoundCorpusFixture
from test_actor_sound_bundle_reseal import FIRST_BUILDER_SHA256, SyntheticActorSoundRun
from test_native_combat_audio import ALAUDIO, ver111

VOICE_FIELDS = ('voice_snd_hand', 'voice_snd_1hs', 'voice_snd_2hs', 'voice_snd_dual', 'voice_snd_pole', 'voice_snd_bow', 'voice_snd_unknown',
                'voice_snd_fist')
VOICE_ITEM_KEYS = ('cnth', 'cnt1', 'cnt2', 'cntd', 'cntp', 'cntb', 'cntu', 'cntf')
GROUPS_WITH_MEMBERS = (0, 1, 2, 3, 4, 7)
FROZEN_BUILDER_LF_SHA256 = {'native_assets_lib/combat_audio_bundle.py': '7cb98c973e42844b2f8a1c41bdcbc1b1a1414335bf16e9d4e7b6fb49036f83c2'}


def chargrp_row(body_mesh, voiced_fields=tuple(VOICE_FIELDS[group] for group in GROUPS_WITH_MEMBERS)):
    row = {'body_mesh': {'body_mesh1': body_mesh, 'body_mesh2': ''}, 'attack_sound': [{'param_attack_sound': 'ItemSound.fist_1'}],
           'defense_sound': [{'param_defense_sound': 'ItemSound.armor_underwear_1'}], 'damage_sound': [{'param_damage_sound': 'ChrSound.MHFighter_Dmg_1'}]}
    for field, item_key in zip(VOICE_FIELDS, VOICE_ITEM_KEYS, strict=True):
        row[field] = [{item_key: 'ChrSound.MHFighter_1H_Atk_1' if field in voiced_fields else ''}]
    return row


CHARGRP_ROWS = [chargrp_row('Fighter.MFighter_m001_u'), chargrp_row('Fighter.FFighter_m001_u', ('voice_snd_hand',))]
CHARGRP_ROWS += [chargrp_row(f'Synthetic.Row{index}_m001_u') for index in range(2, 8)]
CHARGRP_ROWS += [chargrp_row('Magic.MMagic_m005_u')] + [chargrp_row(f'Synthetic.Row{index}_m001_u') for index in range(9, 14)]
CHARGRP_ROWS += [chargrp_row('', ())]


def chargrp_route(field_name, ordinal):
    return {'table': 'chargrp', 'descriptorSha256': 'c' * 64, 'fieldOrdinal': ordinal, 'fieldName': field_name, 'routeProof': BOUND_PROOF}


CHARGRP_BINDING = {'table': 'chargrp', 'unresolved': {}, 'routes': {
    'attackItem': chargrp_route('attack_sound', 18), 'defense': chargrp_route('defense_sound', 19), 'damage': chargrp_route('damage_sound', 20),
    'attackVoice': [{**chargrp_route(field, 21 + group), 'member': group} for group, field in enumerate(VOICE_FIELDS)]}}
CHAR_SOUND_GATE = bound_config_settings(next(entry for entry in read_combat_sound_route_recipe(ROOT)['document']['routes']
                                             if (entry['table'], entry['role']) == ('chargrp', 'damage')))[CONFIG_SETTINGS_FIELD]
GATED_CHARGRP_BINDING = {**CHARGRP_BINDING, 'routes': {**CHARGRP_BINDING['routes'],
                                                       'damage': {**chargrp_route('damage_sound', 20), CONFIG_SETTINGS_FIELD: CHAR_SOUND_GATE}}}


def served_profile(chargrp_index):
    return {'id': f'character-{chargrp_index}', 'chargrpIndex': chargrp_index, 'name': f'Synthetic.Class{chargrp_index}',
            'catalogId': f'character-model:{chargrp_index}', 'sourceObject': f'SyntheticModels.M{chargrp_index:03d}'}


def character_keys(chargrp_index, groups=GROUPS_WITH_MEMBERS):
    return [f'character:{chargrp_index}', *(f'character:{chargrp_index}:attack-voice:{group}' for group in groups)]


class CharacterPlanFixture(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.project_root = Path(temporary_directory.name).resolve() / 'project'
        (self.project_root / 'artifacts').mkdir(parents=True)
        self.store_root = lane_store_root(self.project_root, 'actors')
        self.table_reads = []

    def write_catalog(self, profiles):
        records = []
        if profiles:
            record = write_profile_manifest(self.store_root, 'native-player-profiles', profiles)
            records = [{**record, 'id': 'character-player-profiles'}, record]
        write_store_catalog(self.store_root, {'schemaVersion': 1, 'models': [], 'playerProfiles': records})
        return json.loads((self.store_root / 'catalog.json').read_bytes())

    def plan_run(self):
        def table(name):
            self.table_reads.append(name)
            return {'rows': CHARGRP_ROWS}
        return SimpleNamespace(project_root=self.project_root, store_root=self.store_root, table=table, routes=lambda name: CHARGRP_BINDING)

    def write_census(self, rows):
        census_path = self.project_root / CHARACTER_CENSUS_RELATIVE_PATH
        census_path.parent.mkdir(parents=True, exist_ok=True)
        census_path.write_text(json.dumps({'schemaVersion': 1, 'rows': rows}), encoding='utf-8')


class CharacterSoundBundlePlanTests(CharacterPlanFixture):
    def test_fourteen_served_rows_plan_one_character_key_and_one_key_per_voiced_attack_voice_group_each(self):
        plan = planned_character_sound_bundles(self.plan_run(), self.write_catalog([served_profile(index) for index in range(14)]))
        expected_keys = [key for index in range(14) for key in (character_keys(index, (0,)) if index == 1 else character_keys(index))]
        self.assertEqual(sorted(plan.actor_rows_by_key, key=lambda key: [int(part) for part in key.split(':') if part.isdigit()]), expected_keys)
        self.assertEqual(len(expected_keys), 14 + 13 * 6 + 1)
        self.assertEqual({key: plan.report[key] for key in ('count', 'attackVoiceGroupCount', 'droppedAttackVoiceGroupsByReason')},
                         {'count': 14, 'attackVoiceGroupCount': 79,
                          'droppedAttackVoiceGroupsByReason': {'character-attack-voice-group-names-no-sound': 14 * 8 - 79}})

    def test_the_actor_row_matches_the_nested_body_mesh_of_the_chargrp_row_not_the_profile_source_object(self):
        plan = planned_character_sound_bundles(self.plan_run(), self.write_catalog([served_profile(8)]))
        self.assertEqual(plan.actor_rows_by_key['character:8'], {
            'table': 'chargrp', 'kind': 'actor', 'label': 'Synthetic.Class8 (chargrp row 8)', 'catalogId': 'character-model:8',
            'sourceObject': 'SyntheticModels.M008', 'match': [{'pointer': '/body_mesh/body_mesh1', 'value': 'Magic.MMagic_m005_u'}]})
        self.assertEqual(plan.actor_rows_by_key['character:8:attack-voice:7'], {**plan.actor_rows_by_key['character:8'], 'attackVoiceGroup': 7})

    def test_without_served_character_profiles_no_chargrp_row_is_read_and_no_key_is_planned(self):
        plan = planned_character_sound_bundles(self.plan_run(), self.write_catalog([]))
        self.assertEqual((plan.actor_rows_by_key, self.table_reads, plan.report['count']), ({}, [], 0))

    def test_an_unresolved_attack_voice_route_plans_only_the_character_key(self):
        binding = {**CHARGRP_BINDING, 'routes': {role: route for role, route in CHARGRP_BINDING['routes'].items() if role != 'attackVoice'}}
        run = SimpleNamespace(**{**vars(self.plan_run()), 'routes': lambda name: binding})
        plan = planned_character_sound_bundles(run, self.write_catalog([served_profile(0)]))
        self.assertEqual((list(plan.actor_rows_by_key), plan.report['attackVoiceGroupCount']), (['character:0'], 0))

    def test_a_served_profile_outside_the_decoded_rows_or_on_a_row_without_a_body_mesh_is_refused(self):
        with self.assertRaisesRegex(CharacterSoundBundlePlanError, 'chargrp row 15 outside the 15 decoded rows'):
            character_actor_row(served_profile(15), CHARGRP_ROWS)
        with self.assertRaisesRegex(CharacterSoundBundlePlanError, 'names no /body_mesh/body_mesh1'):
            character_actor_row(served_profile(14), CHARGRP_ROWS)
        with self.assertRaisesRegex(CharacterSoundBundlePlanError, 'names no chargrpIndex'):
            planned_character_sound_bundles(self.plan_run(), self.write_catalog([{**served_profile(0), 'chargrpIndex': '0'}]))

    def test_skipped_rows_name_their_census_reason_and_served_rows_are_counted(self):
        self.assertEqual(skipped_character_bundles(self.project_root, {0}, 6, {}), {
            'count': 1, 'attackVoiceGroupCount': 6, 'droppedAttackVoiceGroupsByReason': {}, 'skippedReason': 'character-census-absent',
            'skippedByReason': {}})
        self.write_census([
            {'chargrpIndex': 0, 'padding': False, 'profile': 'written', 'gaps': []},
            {'chargrpIndex': 1, 'padding': False, 'profile': 'gap', 'gaps': [{'field': 'hair', 'reason': 'hair-layout-undecoded'},
                                                                              {'field': 'profile', 'reason': 'class-template-mapping-undecoded'}]},
            {'chargrpIndex': 2, 'padding': False, 'profile': 'gap', 'gaps': [{'field': 'profile', 'reason': 'class-template-mapping-undecoded'}]},
            {'chargrpIndex': 3, 'padding': False, 'profile': 'pending', 'gaps': []},
            {'chargrpIndex': 4, 'padding': False, 'profile': 'written', 'gaps': []},
            {'chargrpIndex': 5, 'padding': True, 'profile': None, 'gaps': [{'field': 'body_mesh1', 'reason': 'no-mesh-in-row'}]}])
        self.assertEqual(skipped_character_bundles(self.project_root, {0}, 6, {'character-attack-voice-group-names-no-sound': 2}), {
            'count': 1, 'attackVoiceGroupCount': 6, 'droppedAttackVoiceGroupsByReason': {'character-attack-voice-group-names-no-sound': 2},
            'skippedReason': None, 'skippedByReason': {'character-profile-not-served': 1, 'character-profile-pending': 1,
                                                       'class-template-mapping-undecoded': 2}})

    def test_a_census_row_without_a_chargrp_index_is_refused(self):
        self.write_census([{'padding': False, 'profile': 'written', 'gaps': []}])
        with self.assertRaisesRegex(ValueError, 'with indexed rows'):
            skipped_character_bundles(self.project_root, set(), 0, {})


CHARGRP_TABLE = {'identity': {'path': 'system/chargrp.dat', 'sha256': 'f' * 64}, 'original': b'synthetic chargrp', 'decoded': {'synthetic': 'chargrp'},
                 'rows': CHARGRP_ROWS}


class CharacterSoundRun(SyntheticActorSoundRun):
    def __init__(self, project_root):
        super().__init__(project_root, FIRST_BUILDER_SHA256)
        self.tables['chargrp'] = dict(CHARGRP_TABLE)

    def routes(self, name):
        return CHARGRP_BINDING if name == 'chargrp' else super().routes(name)


class CharacterSoundBundleBatchTests(CharacterPlanFixture):
    def test_the_batch_keys_hold_each_character_before_its_groups_and_the_capacity_counts_every_key(self):
        self.write_catalog([served_profile(1), served_profile(0)])
        run = CharacterSoundRun(self.project_root)
        bundles = ActorSoundBundles(run, [])
        self.assertEqual(bundles.keys, [*character_keys(0), *character_keys(1, (0,))])
        self.assertEqual(combat_audio_capacity(bundles.keys), 9)
        self.assertEqual(bundles.actor_rows(run, 'character:1:attack-voice:0'), [{**bundles.character_actor_rows['character:1'], 'attackVoiceGroup': 0}])
        self.assertIsNone(bundles.gap_only_bundle(run, 'character:0'))

    def test_each_bundle_pins_only_the_sounds_of_the_fields_it_selects(self):
        run = CharacterSoundRun(self.project_root)
        actor_row = character_actor_row(served_profile(8), CHARGRP_ROWS)
        self.assertEqual(ActorSoundConversionRun.bound_references(run, [actor_row]),
                         ['ItemSound.fist_1', 'ItemSound.armor_underwear_1', 'ChrSound.MHFighter_Dmg_1'])
        self.assertEqual(ActorSoundConversionRun.bound_references(run, [{**actor_row, 'attackVoiceGroup': 7}]), ['ChrSound.MHFighter_1H_Atk_1'])

    def test_the_conversion_selects_the_chargrp_row_through_its_nested_body_mesh_pointer(self):
        run = CharacterSoundRun(self.project_root)
        actor_row = character_actor_row(served_profile(8), CHARGRP_ROWS)
        self.assertIs(run.actor_table_row(actor_row), CHARGRP_ROWS[8])
        with self.assertRaisesRegex(ValueError, r'^Selected chargrp row is missing or ambiguous \(0 matches\)$'):
            run.actor_table_row({**actor_row, 'match': [{'pointer': '/body_mesh1', 'value': 'Magic.MMagic_m005_u'}]})


class CharacterSoundSelectionTests(ActorSoundCorpusFixture):
    def built_manifest(self, bundle_key, actor_row):
        recipe = build_actor_sound_recipe(bundle_key, [actor_row], [CHARGRP_ROWS[8]], {'chargrp': CHARGRP_BINDING},
                                          self.recipe_inputs('chargrp', 'Char', CHARGRP_ROWS))
        self.write('lane/recipe.json', json_bytes(recipe))
        return recipe, combat_audio_bundle.prepare(self.root, self.root / 'lane/recipe.json')[0]

    def test_the_character_bundle_holds_the_single_list_roles_and_each_group_bundle_holds_its_attack_voice_group(self):
        actor_row = character_actor_row(served_profile(8), CHARGRP_ROWS)
        _, manifest = self.built_manifest('character:8', actor_row)
        self.assertEqual([(selection['id'], sorted(selection['roles']), selection['rowOrdinal'], selection['catalogId'])
                          for selection in manifest['selections']],
                         [('character-8-chargrp', ['attackItem', 'damage', 'defense'], 8, 'character-model:8')])
        _, group_manifest = self.built_manifest('character:8:attack-voice:7', {**actor_row, 'attackVoiceGroup': 7})
        self.assertEqual([(selection['id'], list(selection['roles']), selection['roles']['attackVoice']['field'], selection['label'])
                          for selection in group_manifest['selections']],
                         [('character-8-chargrp-attack-voice-group-7', ['attackVoice'], 'voice_snd_fist',
                           'Synthetic.Class8 (chargrp row 8) attackVoice group 7')])

    def test_a_group_without_a_sound_yields_no_selection_and_every_member_in_one_bundle_is_refused_by_the_builder(self):
        actor_row = character_actor_row(served_profile(8), CHARGRP_ROWS)
        self.assertEqual(actor_sound_selections('character:8:attack-voice:5', {**actor_row, 'attackVoiceGroup': 5}, CHARGRP_BINDING,
                                                CHARGRP_ROWS[8]), [])
        recipe, _ = self.built_manifest('character:8', actor_row)
        recipe['selections'] += [actor_sound_selections(f'character:8:attack-voice:{group}', {**actor_row, 'attackVoiceGroup': group},
                                                        CHARGRP_BINDING, CHARGRP_ROWS[8])[0] for group in (0, 7)]
        self.write('lane/recipe.json', json_bytes(recipe))
        with self.assertRaisesRegex(ValueError, '^Duplicate actor catalog selection$'):
            combat_audio_bundle.prepare(self.root, self.root / 'lane/recipe.json')

    def test_an_attack_voice_group_gap_row_is_keyed_by_its_character_catalog_key(self):
        row = actor_sound_gap_row('character:8:attack-voice:7', 'sound-identity-unresolved', {'path': 'system/chargrp.dat', 'sha256': 'f' * 64},
                                  'work/character__8__attack-voice__7/actor-sounds/receipt.json')
        self.assertEqual(row['key'], 'character:8')

    def test_the_character_bundle_pins_the_char_sound_gate_of_its_damage_route_and_the_group_bundle_pins_none(self):
        actor_row = character_actor_row(served_profile(8), CHARGRP_ROWS)
        recipe_inputs = {**self.recipe_inputs('chargrp', 'Char', CHARGRP_ROWS), 'config': self.write('lane/tables/ALAudio.int', ver111(ALAUDIO))}
        recipe = build_actor_sound_recipe('character:8', [actor_row], [CHARGRP_ROWS[8]], {'chargrp': GATED_CHARGRP_BINDING}, recipe_inputs)
        self.assertEqual(recipe['config'], {'alaudio': {'original': recipe_inputs['config'], 'sections': {'CharSound': ['Random', 'Vol', 'Radius']}}})
        self.assertEqual(recipe['routes']['chargrp']['damage']['configSettings'], CHAR_SOUND_GATE)
        self.write('lane/recipe.json', json_bytes(recipe))
        manifest = combat_audio_bundle.prepare(self.root, self.root / 'lane/recipe.json')[0]
        self.assertEqual({(record['section'], record['key']): record['number'] for record in manifest['config']['alaudio']['records']},
                         {('CharSound', 'Random'): 50, ('CharSound', 'Vol'): 250.0, ('CharSound', 'Radius'): 30.0})
        self.assertEqual([sorted(selection['roles']) for selection in manifest['selections']], [['attackItem', 'damage', 'defense']])
        group_recipe = build_actor_sound_recipe('character:8:attack-voice:7', [{**actor_row, 'attackVoiceGroup': 7}], [CHARGRP_ROWS[8]],
                                                {'chargrp': GATED_CHARGRP_BINDING}, recipe_inputs)
        self.assertNotIn('config', group_recipe)


class CharacterSoundConfigPinTests(CharacterPlanFixture):
    def test_the_config_pin_copies_the_lock_guarded_alaudio_bytes_and_refuses_another_pin_or_two_files(self):
        run = CharacterSoundRun(self.project_root)
        payload = ver111(ALAUDIO)
        client_file = self.project_root / 'client' / 'ALAudio.int'
        client_file.parent.mkdir()
        client_file.write_bytes(payload)
        run.client_access = SimpleNamespace(require_equal_file_with_sha256=lambda relative_path: (client_file, sha256_hex_digest(payload)))
        settings = {**CHAR_SOUND_GATE, 'sha256': sha256_hex_digest(payload)}
        pin = run.config_pin([settings, settings])
        self.assertEqual((pin['bytes'], pin['sha256'], (self.project_root / pin['path']).read_bytes()), (len(payload), settings['sha256'], payload))
        self.assertTrue(pin['path'].endswith(f'/tables/{settings["sha256"]}/ALAudio.int'))
        with self.assertRaisesRegex(ActorSoundConversionError, 'differs from the route recipe pin'):
            run.config_pin([CHAR_SOUND_GATE])
        with self.assertRaisesRegex(ActorSoundConversionError, 'name 2 config files'):
            run.config_pin([settings, {**settings, 'file': 'system/Other.int'}])

    def test_the_config_pin_reads_the_client_file_once_per_run(self):
        run = CharacterSoundRun(self.project_root)
        payload = ver111(ALAUDIO)
        client_file = self.project_root / 'client' / 'ALAudio.int'
        client_file.parent.mkdir()
        client_file.write_bytes(payload)
        guarded_reads = []

        def require_equal_file_with_sha256(relative_path):
            guarded_reads.append(relative_path)
            return client_file, sha256_hex_digest(payload)
        run.client_access = SimpleNamespace(require_equal_file_with_sha256=require_equal_file_with_sha256)
        settings = {**CHAR_SOUND_GATE, 'sha256': sha256_hex_digest(payload)}
        self.assertEqual(run.config_pin([settings]), run.config_pin([settings]))
        self.assertEqual(guarded_reads, ['system/ALAudio.int'])

    def test_only_a_bundle_that_selects_the_gated_damage_route_lists_alaudio_as_an_input(self):
        run = CharacterSoundRun(self.project_root)
        run.routes = lambda name: GATED_CHARGRP_BINDING
        actor_row = character_actor_row(served_profile(8), CHARGRP_ROWS)
        character_work = run.bundle_work('character:8', [actor_row], None)
        group_work = run.bundle_work('character:8:attack-voice:7', [{**actor_row, 'attackVoiceGroup': 7}], None)
        self.assertIn('system/alaudio.int', [record['path'].casefold() for record in character_work.inputs])
        self.assertEqual([record['path'].casefold() for record in group_work.inputs], ['system/chargrp.dat'])


class FrozenCombatAudioBuilderTests(unittest.TestCase):
    def test_the_combat_audio_builder_keeps_its_frozen_content(self):
        self.assertEqual({relative: lf_normalized_sha256(ROOT / 'scripts' / relative) for relative in FROZEN_BUILDER_LF_SHA256},
                         FROZEN_BUILDER_LF_SHA256)


if __name__ == '__main__':
    unittest.main()
