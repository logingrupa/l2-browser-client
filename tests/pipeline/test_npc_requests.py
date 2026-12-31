import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import sys
import tempfile
import unittest
from unittest.mock import patch

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPOSITORY_ROOT / 'scripts'))
sys.path.insert(0, str(REPOSITORY_ROOT / 'tests' / 'pipeline'))

from native_catalog.table_layouts.all_table_layouts import ALL_TABLE_LAYOUTS
from actors import convert_actors, npc_conversion
from actors.actor_unit_inventory import ACTOR_UNIT_CENSUS_RELATIVE_PATH, NPC_MODEL_UNIT_KIND, conversion_unit_key
from actors.npc_profile_model_clip_pins import recipe_with_model_clip_names
from actors.npc_requests import (NPC_SKINS_LOAD_LIMITATION, animation_reference_gap_reason, label_npc_sound_identities,
                                 npc_effect_binding_record, npc_model_request, npc_profile_recipe)
import native_actor_profiles
from native_assets_lib.source_table_binding import verify_source_table_binding
from native_catalog.ue2 import FormatError
from native_store.gap_rows import validate_gap_row
from native_store.store_paths import lane_store_root
from reference_client_guard import REFERENCE_CLIENT_LOCK_PATH
from support.synthetic_npc_rows import (SYNTHETIC_CLIP_NAMES_FILE, SYNTHETIC_MESH, SYNTHETIC_TEXTURE, model_catalog_id_of, synthetic_npcgrp_row,
                                        synthetic_npcgrp_table)

REFERENCE_CLIENT_ROOT = Path('E:/Lineage2-client')
SYNTHETIC_ANIMATION = 'SyntheticMonsters.synthetic_anim'


def synthetic_npc_model_unit(selection):
    return {'key': conversion_unit_key(NPC_MODEL_UNIT_KIND, selection), 'selection': selection}


class NpcModelRequestTests(unittest.TestCase):
    def setUp(self):
        self.table = synthetic_npcgrp_table(synthetic_npcgrp_row(1, mesh='Other.other_m00'), synthetic_npcgrp_row(7))
        self.unit = synthetic_npc_model_unit({'mesh': SYNTHETIC_MESH, 'textures': [SYNTHETIC_TEXTURE]})

    def test_request_cites_the_row_mesh_and_texture_fields_and_binds_the_texture_to_material_slot_zero(self):
        request = npc_model_request(self.unit, self.table, 1, SYNTHETIC_ANIMATION)
        self.assertEqual(request['sourceBinding'], {'table': 'npcgrp', 'sourceSha256': 'a' * 64, 'meshPath': ['npc', 1, 'mesh_name'],
                                                    'texturePath': ['npc', 1, 'texture_name', 0, 'param_texture_name']})
        self.assertEqual(request['materials'], [f'0={SYNTHETIC_TEXTURE}'])
        self.assertEqual((request['kind'], request['package'], request['object']), ('model', 'SyntheticMonsters', 'synthetic_m00'))
        self.assertEqual(request['name'], self.unit['key'].replace(':', '-'))
        self.assertTrue(request['withEventAudio'])
        self.assertIn(NPC_SKINS_LOAD_LIMITATION, request['limitations'])

    def test_request_animation_is_only_the_given_serialized_reference(self):
        self.assertEqual(npc_model_request(self.unit, self.table, 1, SYNTHETIC_ANIMATION)['animation'], SYNTHETIC_ANIMATION)
        request_without_reference = npc_model_request(self.unit, self.table, 1, None)
        self.assertIsNone(request_without_reference['animation'])
        self.assertNotIn('_anim', json.dumps(request_without_reference))

    def test_a_multi_texture_request_binds_every_texture_index_to_its_slot_and_overrides_only_non_empty_slots(self):
        textures = ['SyntheticMonstersTex.synthetic_t00', '', 'SyntheticMonstersTex.synthetic_t02']
        unit = synthetic_npc_model_unit({'mesh': SYNTHETIC_MESH, 'textures': textures})
        table = synthetic_npcgrp_table(synthetic_npcgrp_row(1, mesh='Other.other_m00'), synthetic_npcgrp_row(7, textures=textures))
        request = npc_model_request(unit, table, 1, SYNTHETIC_ANIMATION)
        self.assertEqual(request['sourceBinding']['slotBindings'],
                         [{'slot': index, 'texturePath': ['npc', 1, 'texture_name', index, 'param_texture_name']} for index in range(3)])
        self.assertNotIn('texturePath', request['sourceBinding'])
        self.assertEqual(request['materials'], [f'0={textures[0]}', f'2={textures[2]}'])
        evidence = verify_source_table_binding(request, {**table, 'schema': {'layout': 'synthetic'}, 'decodedSha256': 'd' * 64})
        self.assertEqual([(slot['slot'], slot['textureReference']) for slot in evidence['slotBindings']], list(enumerate(textures)))
        self.assertIn(NPC_SKINS_LOAD_LIMITATION, request['limitations'])

    def test_a_single_empty_texture_slot_overrides_nothing_since_set_texes_skips_the_none_name_rw21_q4(self):
        unit = synthetic_npc_model_unit({'mesh': SYNTHETIC_MESH, 'textures': ['']})
        table = synthetic_npcgrp_table(synthetic_npcgrp_row(1, mesh='Other.other_m00'), synthetic_npcgrp_row(7, textures=['']))
        request = npc_model_request(unit, table, 1, SYNTHETIC_ANIMATION)
        self.assertEqual(request['sourceBinding']['texturePath'], ['npc', 1, 'texture_name', 0, 'param_texture_name'])
        self.assertEqual(request['materials'], [])
        verify_source_table_binding(request, {**table, 'schema': {'layout': 'synthetic'}, 'decodedSha256': 'd' * 64})

    def test_request_refuses_a_row_that_names_another_mesh_or_texture(self):
        with self.assertRaisesRegex(ValueError, 'exact mesh and textures'):
            npc_model_request(self.unit, self.table, 0, SYNTHETIC_ANIMATION)
        differently_cased_unit = synthetic_npc_model_unit({'mesh': SYNTHETIC_MESH.lower(), 'textures': [SYNTHETIC_TEXTURE]})
        with self.assertRaisesRegex(ValueError, 'exact mesh and textures'):
            npc_model_request(differently_cased_unit, self.table, 1, SYNTHETIC_ANIMATION)


class NpcProfileRecipeTests(unittest.TestCase):
    def setUp(self):
        self.model_catalog_id = model_catalog_id_of({'mesh': SYNTHETIC_MESH, 'textures': [SYNTHETIC_TEXTURE]})
        self.recipe = recipe_with_model_clip_names(
            npc_profile_recipe(7, {'id': 7, 'name': 'Synthetic'}, synthetic_npcgrp_row(7), self.model_catalog_id, 'npcname-e.dat'),
            {self.model_catalog_id: SYNTHETIC_CLIP_NAMES_FILE})

    def test_generated_recipe_copies_the_rows_and_passes_the_profile_recipe_validator_with_model_catalog_id(self):
        self.assertEqual(self.recipe['id'], 'interlude:npc-profiles:7')
        self.assertEqual(self.recipe['profiles'], [{'npcId': 7, 'expectedName': 'Synthetic', 'expectedMesh': SYNTHETIC_MESH,
                                                    'expectedActorClass': 'SyntheticMonster.synthetic', 'modelCatalogId': self.model_catalog_id}])
        self.assertEqual(self.recipe['modelClipNames'], {self.model_catalog_id: hashlib.sha256(SYNTHETIC_CLIP_NAMES_FILE).hexdigest()})
        self.assertEqual(native_actor_profiles._recipe(self.recipe), self.recipe)

    def test_profile_recipe_refuses_a_model_catalog_id_of_the_wrong_form(self):
        for wrong in ('musveren:0', 'npc-model:' + 'A' * 64, 'npc-model:' + 'a' * 63, 7):
            recipe = json.loads(json.dumps(self.recipe))
            recipe['profiles'][0]['modelCatalogId'] = wrong
            with self.subTest(wrong=wrong), self.assertRaisesRegex(FormatError, 'modelCatalogId'):
                native_actor_profiles._recipe(recipe)

    def test_resolved_profile_copies_the_model_catalog_id(self):
        profile = native_actor_profiles.resolved_profile(self.recipe['profiles'][0], {'effectiveProperties': {
            'DrawScale': 1, 'DrawScale3D': {'X': 1, 'Y': 1, 'Z': 1}, 'CollisionRadius': 10, 'CollisionHeight': 15}}, 100, SYNTHETIC_MESH, {})
        self.assertEqual(profile['modelCatalogId'], self.model_catalog_id)

    def test_recipe_refuses_rows_of_another_npc(self):
        with self.assertRaisesRegex(ValueError, 'both belong'):
            npc_profile_recipe(7, {'id': 8, 'name': 'Other'}, synthetic_npcgrp_row(7), self.model_catalog_id, 'npcname-e.dat')


class AnimationReferenceGapTests(unittest.TestCase):
    def test_a_null_reference_is_missing_and_a_reference_into_another_package_is_outside_the_mesh_package(self):
        self.assertEqual(animation_reference_gap_reason(None, 'SyntheticMonsters'), 'animation-reference-missing')
        self.assertEqual(animation_reference_gap_reason('OtherAnimations.synthetic_anim', 'SyntheticMonsters'),
                         'animation-outside-mesh-package:OtherAnimations')
        self.assertEqual(animation_reference_gap_reason('syntheticmonsters.synthetic_anim', 'SyntheticMonsters'),
                         'animation-outside-mesh-package:syntheticmonsters')
        self.assertIsNone(animation_reference_gap_reason(SYNTHETIC_ANIMATION, 'SyntheticMonsters'))


class SoundIdentityLabelTests(unittest.TestCase):
    def labels(self, row, exports):
        return {(label['field'], label['index']): label for label in label_npc_sound_identities(row, exports)['labels']}

    def test_a_group_less_reference_with_one_package_leaf_export_is_a_unique_leaf_candidate(self):
        row = {'damage_sound': [{'param_damage_sound': 'MonSound.gremlin_dmg_1'}]}
        label = self.labels(row, {'monsound': ['MonSound.gremlin.gremlin_dmg_1']})[('damage_sound', 0)]
        self.assertEqual((label['status'], label['candidates'], label['gapReason']),
                         ('unique-package-leaf-candidate', ['MonSound.gremlin.gremlin_dmg_1'], None))

    def test_a_reference_without_candidate_is_unresolved_and_an_empty_reference_is_recorded_as_empty_without_a_gap(self):
        row = {'attack_sound1': [{'param_attack_sound1': ''}], 'defense_sound1': [{'param_defense_sound1': 'MonSound.Hit_Missing_1'}],
               'damage_sound': [{'param_damage_sound': 'NoSuchSound.thing'}], 'sound_radius': 50.0, 'sound_vol': 250.0}
        labels = self.labels(row, {'monsound': ['MonSound.gremlin.gremlin_dmg_1']})
        self.assertEqual((labels[('attack_sound1', 0)]['status'], labels[('attack_sound1', 0)]['gapReason']), ('empty', None))
        self.assertEqual(labels[('defense_sound1', 0)]['gapReason'], 'sound-identity-unresolved')
        self.assertEqual((labels[('damage_sound', 0)]['status'], labels[('damage_sound', 0)]['gapReason']),
                         ('sound-package-not-in-client', 'sound-identity-unresolved'))
        self.assertEqual(label_npc_sound_identities(row, {})['numericFields'], {'sound_radius': 50.0, 'sound_vol': 250.0})

    def test_effect_references_are_binding_records_only(self):
        self.assertEqual(npc_effect_binding_record({'attack_effect': 'LineageEffect.p_u002_a', 'deco_effect': []}),
                         [{'field': 'attack_effect', 'index': 0, 'reference': 'LineageEffect.p_u002_a', 'status': 'binding-record-only'}])


class UnresolvedActorDefaultTests(unittest.TestCase):
    def test_a_definition_without_draw_scale_raises_the_typed_error_that_is_still_a_format_error(self):
        selection = npc_profile_recipe(7, {'id': 7, 'name': 'Synthetic'}, synthetic_npcgrp_row(7), model_catalog_id_of(
            {'mesh': SYNTHETIC_MESH, 'textures': [SYNTHETIC_TEXTURE]}), 'npcname-e.dat')['profiles'][0]
        with self.assertRaises(native_actor_profiles.UnresolvedActorDefaultError) as raised:
            native_actor_profiles.resolved_profile(selection, {'effectiveProperties': {
                'DrawScale3D': {'X': 1, 'Y': 1, 'Z': 1}, 'CollisionRadius': 10, 'CollisionHeight': 15}}, 100, SYNTHETIC_MESH, {})
        self.assertEqual(raised.exception.field, 'DrawScale')
        self.assertIsInstance(raised.exception, FormatError)


class ConvertActorsGapReasonListTests(unittest.TestCase):
    def test_every_reason_the_actors_converter_writes_is_a_listed_gap_reason(self):
        reasons = [npc_conversion.NPC_NAME_ROW_MISSING_REASON, npc_conversion.NPC_NAME_EMPTY_REASON,
                   animation_reference_gap_reason(None, 'SyntheticMonsters'), animation_reference_gap_reason('Other.synthetic_anim', 'SyntheticMonsters'),
                   npc_conversion.ACTOR_DEFAULT_UNRESOLVED_REASON_PREFIX + 'DrawScale', npc_conversion.CONVERTER_REFUSED_REASON_PREFIX + 'Object missing: x',
                   'sound-identity-unresolved', 'no-mesh-in-row', 'class-closure-over-limit:96', 'profile-bundle-capacity-exceeded']
        for reason in reasons:
            with self.subTest(reason=reason):
                validate_gap_row({'key': 'npc:20001', 'part': 'npcs', 'step': 'npc-model', 'status': 'gap', 'reason': reason,
                                  'sourceIdentity': {'path': 'system/npcgrp.dat', 'sha256': 'a' * 64}, 'evidence': 'work/npc__20001/npc-model/receipt.json'})


class ActorsLaneStoreOutputTests(unittest.TestCase):
    def test_only_the_actors_lane_store_is_an_admitted_output(self):
        with tempfile.TemporaryDirectory() as temporary:
            project_root = Path(temporary).resolve()
            (project_root / 'artifacts').mkdir()
            actors_lane_store = lane_store_root(project_root, 'actors')
            self.assertEqual(convert_actors.require_actors_lane_store_output(project_root, actors_lane_store), actors_lane_store)
            with self.assertRaisesRegex(convert_actors.ConvertActorsError, 'may name only the actors lane store'):
                convert_actors.require_actors_lane_store_output(project_root, project_root / 'artifacts' / 'actors-trial' / 'l2')

    def test_the_command_line_refuses_a_trial_output_before_it_reads_the_client(self):
        trial_output = REPOSITORY_ROOT / 'artifacts' / 'actors-trial' / 'l2'
        with patch.object(convert_actors, 'require_reference_client') as require_reference_client,                 patch('sys.stderr', new_callable=io.StringIO) as stderr:
            exit_code = convert_actors.main(['--client', str(REFERENCE_CLIENT_ROOT), '--actor-sounds', 'npc:20001', '--output', str(trial_output)])
        self.assertEqual(exit_code, 1)
        require_reference_client.assert_not_called()
        self.assertIn('may name only the actors lane store', stderr.getvalue())
        self.assertFalse(trial_output.exists())

@unittest.skipUnless(REFERENCE_CLIENT_ROOT.is_dir() and REFERENCE_CLIENT_LOCK_PATH.is_file(), 'needs E:/Lineage2-client and the reference client lock')
class GremlinProfileRecipeFromDecodedRowsTests(unittest.TestCase):
    def test_gremlin_recipe_takes_its_mesh_from_the_decoded_row_and_its_name_table_from_the_census(self):
        from native_catalog.tables import decode_table
        from reference_client_guard import require_reference_client
        census = json.loads((REPOSITORY_ROOT / ACTOR_UNIT_CENSUS_RELATIVE_PATH).read_bytes())
        name_table = PurePosixPath(next(table['path'] for table in census['tables'] if table['table'] == 'npcname')).name
        client_root = require_reference_client(REFERENCE_CLIENT_ROOT).root
        npcgrp_row = next(row for row in decode_table(client_root, ALL_TABLE_LAYOUTS['npcgrp'])['data']['npc'] if row['npc_id'] == 20001)
        npcname_row = next(row for row in decode_table(client_root, ALL_TABLE_LAYOUTS['npcname'], source_filename=name_table)['data']['npc'] if row['id'] == 20001)
        selection = {'mesh': npcgrp_row['mesh_name'], 'textures': [slot['param_texture_name'] for slot in npcgrp_row['texture_name']]}
        recipe = recipe_with_model_clip_names(npc_profile_recipe(20001, npcname_row, npcgrp_row, model_catalog_id_of(selection), name_table),
                                              {model_catalog_id_of(selection): SYNTHETIC_CLIP_NAMES_FILE})
        self.assertEqual(recipe['profiles'][0]['expectedMesh'], 'LineageMonsters.gremlin_m00')
        self.assertEqual(recipe['nameTable'], name_table)
        self.assertEqual(native_actor_profiles._recipe(recipe), recipe)


if __name__ == '__main__':
    unittest.main()
