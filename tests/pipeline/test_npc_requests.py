import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPOSITORY_ROOT / 'scripts'))
sys.path.insert(0, str(REPOSITORY_ROOT / 'tests' / 'pipeline'))

from native_catalog.table_layouts.all_table_layouts import ALL_TABLE_LAYOUTS
from actors import convert_actors, npc_conversion
from actors.actor_unit_inventory import ACTOR_UNIT_CENSUS_RELATIVE_PATH, NPC_MODEL_UNIT_KIND, conversion_unit_key
from actors.npc_family_clip_resolution import clip_names_file_bytes
from actors.npc_profile_model_clip_pins import recipe_with_model_clip_names
from actors.npc_requests import (NPC_SKINS_LOAD_LIMITATION, animation_reference_gap_reason, label_npc_sound_identities,
                                 npc_effect_binding_record, npc_model_request, npc_profile_recipe)
import native_actor_profiles
from native_assets_lib.source_table_binding import verify_source_table_binding
from native_catalog.ue2 import FormatError
from native_store.catalog_writer import add_store_file, read_store_catalog
from native_store.gap_rows import read_gap_rows, validate_gap_row
from native_store.store_paths import lane_store_root, lane_work_root
from native_store.unit_ledger import UnitLedger
from reference_client_guard import ReferenceClientAccess, read_reference_client_lock
from support.converted_model_fixture import converted_model_archive, converted_model_glb

REFERENCE_CLIENT_ROOT = Path('E:/Lineage2-client')
REFERENCE_CLIENT_LOCK = REPOSITORY_ROOT / 'recipes' / 'reference-client-tree.lock.json'
SYNTHETIC_MESH = 'SyntheticMonsters.synthetic_m00'
SYNTHETIC_TEXTURE = 'SyntheticMonstersTex.synthetic_t00'
SYNTHETIC_ANIMATION = 'SyntheticMonsters.synthetic_anim'
FIRST_PROFILE_TOOL_PINS = {'implementation': {'native_actor_profiles.py': 'd' * 64}, 'uelibSha256': 'e' * 64}
CHANGED_PROFILE_TOOL_PINS = {'implementation': {'native_actor_profiles.py': 'f' * 64}, 'uelibSha256': 'e' * 64}
SYNTHETIC_CLIP_NAMES = ('synthetic_wait', 'synthetic_run')
SYNTHETIC_CLIP_NAMES_FILE = clip_names_file_bytes(SYNTHETIC_CLIP_NAMES)


def synthetic_npcgrp_row(npc_id, mesh=SYNTHETIC_MESH, textures=(SYNTHETIC_TEXTURE,), class_name='SyntheticMonster.synthetic'):
    return {'npc_id': npc_id, 'class_name': class_name, 'mesh_name': mesh,
            'texture_name': [{'param_texture_name': texture} for texture in textures]}


def synthetic_npcgrp_table(*rows):
    return {'source': 'system/npcgrp.dat', 'sourceSha256': 'a' * 64, 'data': {'data': len(rows), 'npc': list(rows)}}


def synthetic_npc_model_unit(selection):
    return {'key': conversion_unit_key(NPC_MODEL_UNIT_KIND, selection), 'selection': selection}


def model_catalog_id_of(selection):
    return conversion_unit_key(NPC_MODEL_UNIT_KIND, selection)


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


class ConvertNpcGapTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.project_root = Path(temporary.name)
        self.converter = Mock(spec=['output', 'package', 'select', 'convert'])
        self.converter.output = self.project_root / 'artifacts' / 'lane-store' / 'actors' / 'converter'
        self.client_access = ReferenceClientAccess(self.project_root / 'client', read_reference_client_lock(REFERENCE_CLIENT_LOCK), True)
        self.convertible_selection = {'mesh': 'LineageMonsters.synthetic_m00', 'textures': ['LineageMonstersTex.synthetic_t00']}
        self.gap_selection = {'mesh': 'LineageMonsters.synthetic_m01', 'textures': ['LineageMonstersTex.synthetic_t01', 'LineageMonstersTex.synthetic_t02']}
        self.npcgrp = synthetic_npcgrp_table(synthetic_npcgrp_row(1, *self.convertible_selection.values()),
                                             synthetic_npcgrp_row(2, *self.gap_selection.values()), synthetic_npcgrp_row(3, mesh='', textures=()))
        self.npcname = {'source': 'system/npcname-e.dat', 'sourceSha256': 'b' * 64, 'data': {'data': 2, 'npc': [
            {'id': 1, 'name': 'Synthetic'}, {'id': 4, 'name': ''}]}}
        mesh_identity = {'path': 'animations/LineageMonsters.ukx', 'sha256': 'c' * 64}
        census = {'tables': [{'table': 'npcgrp', 'path': 'system/npcgrp.dat', 'sha256': 'a' * 64},
                             {'table': 'npcname', 'path': 'system/npcname-e.dat', 'sha256': 'b' * 64}],
                  'units': [{'key': model_catalog_id_of(self.convertible_selection), 'unitKind': NPC_MODEL_UNIT_KIND, 'status': 'convertible',
                             'reason': None, 'sourceIdentity': {**mesh_identity, 'object': 'LineageMonsters.synthetic_m00'}, 'selection': self.convertible_selection},
                            {'key': model_catalog_id_of(self.gap_selection), 'unitKind': NPC_MODEL_UNIT_KIND, 'status': 'gap',
                             'reason': 'skeletal-licensee-unsupported:123/31', 'sourceIdentity': mesh_identity, 'selection': self.gap_selection}]}
        census_path = self.project_root / ACTOR_UNIT_CENSUS_RELATIVE_PATH
        census_path.parent.mkdir(parents=True)
        census_path.write_text(json.dumps(census), encoding='utf-8')
        tables = {'npcgrp': self.npcgrp, 'npcname': self.npcname}
        patcher = patch.object(npc_conversion, 'decode_table', side_effect=lambda root, pin, **options: tables[pin.name])
        patcher.start()
        self.addCleanup(patcher.stop)

    def run_npc(self, npc_id):
        return npc_conversion.convert_npc(self.project_root, self.client_access, self.converter, npc_id,
                                          lane_work_root(self.project_root, 'actors'), lane_store_root(self.project_root, 'actors'))

    def conversion_run(self, profile_tool_pins=FIRST_PROFILE_TOOL_PINS):
        return npc_conversion.NpcConversionRun(self.project_root, self.client_access, self.converter, lane_work_root(self.project_root, 'actors'),
                                               lane_store_root(self.project_root, 'actors'), lambda: profile_tool_pins)

    def lane_reasons(self):
        return {(row['key'], row['step']): row['reason'] for row in read_gap_rows(self.project_root, 'actors')}

    def convert_convertible_model(self, run, archive_bytes):
        converted_archive = self.project_root / 'converted.l2asset'
        converted_archive.write_bytes(archive_bytes)
        self.converter.package.return_value = (None, SimpleNamespace(package_name='LineageMonsters'))
        self.converter.convert.return_value = {'file': converted_archive, 'cacheHit': False}
        with patch.object(npc_conversion, 'serialized_animation_reference', return_value='LineageMonsters.synthetic_anim'):
            return run.convert_model('npc:1', self.npcgrp['data']['npc'][0])

    def seal_convertible_model(self, clip_names=SYNTHETIC_CLIP_NAMES):
        return self.convert_convertible_model(self.conversion_run(), converted_model_archive(converted_model_glb([True], clip_names)))

    def test_a_census_gap_row_is_copied_and_sealed_without_any_converter_call_and_skipped_on_rerun(self):
        self.assertEqual([(outcome['status'], outcome['reason'], outcome['cacheHit']) for outcome in self.run_npc(2)],
                         [('gap', 'skeletal-licensee-unsupported:123/31', False)])
        self.assertEqual([(outcome['status'], outcome['cacheHit']) for outcome in self.run_npc(2)], [('gap', True)])
        self.assertEqual(self.run_npc(3)[0]['reason'], 'no-mesh-in-row')
        self.assertEqual(self.converter.mock_calls, [])
        self.assertEqual(self.lane_reasons(), {('npc:2', 'npc-model'): 'skeletal-licensee-unsupported:123/31', ('npc:3', 'npc-model'): 'no-mesh-in-row'})

    def test_a_missing_and_an_empty_npcname_row_and_an_unresolved_actor_default_are_listed_profile_gaps(self):
        self.seal_convertible_model()
        run = self.conversion_run()
        model_unit_key = model_catalog_id_of(self.convertible_selection)
        missing = run.convert_profile(2, 'npc:2', synthetic_npcgrp_row(2), model_unit_key, 'animations/LineageMonsters.ukx')
        empty = run.convert_profile(4, 'npc:4', synthetic_npcgrp_row(4), model_unit_key, 'animations/LineageMonsters.ukx')
        def migrate_excluding_the_only_profile(client_root, recipe, bundle_root, clip_names_files_by_model_catalog_id):
            bundle_root.mkdir(parents=True, exist_ok=True)
            (bundle_root / 'manifest.json').write_text(json.dumps({'profiles': [], 'excludedProfiles': [
                {'npcId': recipe['profiles'][0]['npcId'], 'field': 'DrawScale'}]}), encoding='utf-8')

        with patch.object(npc_conversion, 'migrate_npc_profiles', side_effect=migrate_excluding_the_only_profile):
            unresolved = run.convert_profile(1, 'npc:1', synthetic_npcgrp_row(1, *self.convertible_selection.values()), model_unit_key,
                                             'animations/LineageMonsters.ukx')
        self.assertEqual([outcome['reason'] for outcome in (missing, empty, unresolved)],
                         ['npc-name-row-missing', 'npc-name-empty', 'actor-default-unresolved:DrawScale'])
        self.assertEqual(self.lane_reasons(), {('npc:1', 'npc-profile'): 'actor-default-unresolved:DrawScale',
                                               ('npc:2', 'npc-profile'): 'npc-name-row-missing', ('npc:4', 'npc-profile'): 'npc-name-empty'})

    def test_a_sealed_profile_is_a_cache_hit_until_its_profile_tool_pins_change(self):
        self.seal_convertible_model()
        model_unit_key = model_catalog_id_of(self.convertible_selection)
        def convert_missing_name_profile(profile_tool_pins):
            return self.conversion_run(profile_tool_pins).convert_profile(2, 'npc:2', synthetic_npcgrp_row(2), model_unit_key,
                                                                          'animations/LineageMonsters.ukx')
        self.assertFalse(convert_missing_name_profile(FIRST_PROFILE_TOOL_PINS)['cacheHit'])
        self.assertTrue(convert_missing_name_profile(FIRST_PROFILE_TOOL_PINS)['cacheHit'])
        resealed = convert_missing_name_profile(CHANGED_PROFILE_TOOL_PINS)
        self.assertEqual((resealed['status'], resealed['reason'], resealed['cacheHit']), ('gap', 'npc-name-row-missing', False))
        receipt = json.loads((lane_work_root(self.project_root, 'actors') / 'npc__2' / 'npc-profile' / 'receipt.json').read_bytes())
        self.assertEqual(receipt['config']['profileToolPins'], CHANGED_PROFILE_TOOL_PINS)

    def test_a_profile_seals_its_lock_present_class_localization_and_reruns_when_that_file_changes(self):
        self.seal_convertible_model()
        model_unit_key = model_catalog_id_of(self.convertible_selection)
        def convert_missing_name_profile(class_name):
            return self.conversion_run().convert_profile(2, 'npc:2', synthetic_npcgrp_row(2, class_name=class_name), model_unit_key,
                                                         'animations/LineageMonsters.ukx')
        def sealed_input_paths():
            receipt = json.loads((lane_work_root(self.project_root, 'actors') / 'npc__2' / 'npc-profile' / 'receipt.json').read_bytes())
            return [record['path'] for record in receipt['inputs']]
        self.assertFalse(convert_missing_name_profile('LineageMonster.ant')['cacheHit'])
        self.assertIn('system/LineageMonster.int', sealed_input_paths())
        self.assertTrue(convert_missing_name_profile('LineageMonster.ant')['cacheHit'])
        locked = npc_conversion.locked_input_records
        def locked_with_changed_class_localization(relative_paths):
            return [{**record, 'sha256': 'f' * 64} if record['path'] == 'system/LineageMonster.int' else record for record in locked(relative_paths)]
        with patch.object(npc_conversion, 'locked_input_records', side_effect=locked_with_changed_class_localization):
            self.assertFalse(convert_missing_name_profile('LineageMonster.ant')['cacheHit'])
        self.assertFalse(convert_missing_name_profile('LineageDeco.flag_a')['cacheHit'])
        self.assertFalse(any(path.endswith('.int') for path in sealed_input_paths()))

    def test_a_converted_model_archive_is_a_second_name_of_its_converter_file_and_its_receipt_holds_it_and_its_sorted_clip_names(self):
        run, unit_key = self.conversion_run(), model_catalog_id_of(self.convertible_selection)
        outcome = self.convert_convertible_model(run, converted_model_archive(converted_model_glb([True], SYNTHETIC_CLIP_NAMES)))
        converted_archive = self.project_root / 'converted.l2asset'
        step_directory = run.model_ledger.unit_step_directory(unit_key)
        archive_copy, clip_names_path = step_directory / 'asset.l2asset', step_directory / 'clip-names.json'
        self.assertEqual((os.stat(archive_copy).st_ino, os.stat(archive_copy).st_nlink), (os.stat(converted_archive).st_ino, 2))
        self.assertEqual(json.loads(clip_names_path.read_bytes()), ['synthetic_run', 'synthetic_wait'])
        records = [{'path': path.relative_to(run.model_ledger.lane_folder).as_posix(), 'sha256': hashlib.sha256(path.read_bytes()).hexdigest(),
                    'bytes': len(path.read_bytes())} for path in (archive_copy, clip_names_path)]
        self.assertEqual((outcome['status'], outcome['outputs'], run.model_ledger.sealed_receipt(unit_key)['outputs']), ('pass', records, records))

    def test_a_model_without_clips_seals_an_empty_clip_names_file(self):
        run, unit_key = self.conversion_run(), model_catalog_id_of(self.convertible_selection)
        self.assertEqual(self.convert_convertible_model(run, converted_model_archive(converted_model_glb([True])))['status'], 'pass')
        self.assertEqual(json.loads((run.model_ledger.unit_step_directory(unit_key) / 'clip-names.json').read_bytes()), [])

    def test_a_model_archive_whose_clips_cannot_be_read_is_a_sealed_gap_of_that_model_unit_only(self):
        run, unit_key = self.conversion_run(), model_catalog_id_of(self.convertible_selection)
        unreadable_archives = {'not a zip': b'synthetic converted archive',
                               'duplicate clip names': converted_model_archive(converted_model_glb([True], ('synthetic_run', 'synthetic_run')))}
        for label, archive_bytes in unreadable_archives.items():
            with self.subTest(label=label):
                shutil.rmtree(run.model_ledger.unit_step_directory(unit_key), ignore_errors=True)
                outcome = self.convert_convertible_model(run, archive_bytes)
                self.assertEqual((outcome['status'], outcome['outputs']), ('gap', []))
                self.assertTrue(outcome['reason'].startswith('converter-refused:'), outcome['reason'])
                self.assertEqual(run.model_ledger.sealed_receipt(unit_key)['outputs'], [])
                self.assertEqual(self.lane_reasons(), {('npc:1', 'npc-model'): outcome['reason']})

    def test_a_profile_pins_the_sealed_clip_names_of_its_model_and_converts_again_when_they_change(self):
        model_unit_key = model_catalog_id_of(self.convertible_selection)
        migrations = []

        def record_migration(client_root, recipe, bundle_root, clip_names_files_by_model_catalog_id):
            migrations.append((recipe['modelClipNames'], clip_names_files_by_model_catalog_id))
            raise ValueError('Synthetic profile refusal')

        def convert_profile():
            with patch.object(npc_conversion, 'migrate_npc_profiles', side_effect=record_migration):
                return self.conversion_run().convert_profile(1, 'npc:1', synthetic_npcgrp_row(1, *self.convertible_selection.values()), model_unit_key,
                                                             'animations/LineageMonsters.ukx')
        self.seal_convertible_model()
        self.assertFalse(convert_profile()['cacheHit'])
        self.assertTrue(convert_profile()['cacheHit'])
        shutil.rmtree(lane_work_root(self.project_root, 'actors') / model_unit_key.replace(':', '__') / 'npc-model')
        changed_clip_file = clip_names_file_bytes(('synthetic_walk',))
        self.seal_convertible_model(('synthetic_walk',))
        self.assertFalse(convert_profile()['cacheHit'])
        self.assertEqual(migrations, [({model_unit_key: hashlib.sha256(SYNTHETIC_CLIP_NAMES_FILE).hexdigest()}, {model_unit_key: SYNTHETIC_CLIP_NAMES_FILE}),
                                      ({model_unit_key: hashlib.sha256(changed_clip_file).hexdigest()}, {model_unit_key: changed_clip_file})])
        receipt = json.loads((lane_work_root(self.project_root, 'actors') / 'npc__1' / 'npc-profile' / 'receipt.json').read_bytes())
        self.assertEqual(receipt['config']['modelClipNamesSha256'], hashlib.sha256(changed_clip_file).hexdigest())

    def test_a_converter_refusal_is_a_path_free_listed_gap_and_an_os_error_is_failed_and_unsealed(self):
        unit_key = model_catalog_id_of(self.convertible_selection)
        self.converter.package.side_effect = ValueError(f'Package table adapter refused {self.converter.output}\\.work\\x.log')
        refused = self.run_npc(1)[0]
        self.assertTrue(refused['reason'].startswith('converter-refused:Package table adapter refused <output>'), refused['reason'])
        self.assertEqual(self.lane_reasons()[('npc:1', 'npc-model')], refused['reason'])
        shutil.rmtree(lane_work_root(self.project_root, 'actors') / unit_key.replace(':', '__'))
        self.converter.package.side_effect = OSError('disk went away')
        failed = self.run_npc(1)[0]
        self.assertEqual((failed['status'], failed['reason']), ('failed', 'disk went away'))
        self.assertFalse((lane_work_root(self.project_root, 'actors') / unit_key.replace(':', '__') / 'npc-model' / 'complete.json').exists())

    def test_a_reconverted_npc_replaces_its_model_and_profile_records_in_the_lane_store(self):
        run = self.conversion_run()
        model_unit_key = model_catalog_id_of(self.convertible_selection)
        written_records = []
        for archive_sha256, manifest_sha256 in (('1' * 64, '3' * 64), ('2' * 64, '4' * 64)):
            model_files, model_record = {}, {'id': model_unit_key, 'archive': f'/l2/{archive_sha256}/asset.l2asset',
                                              'archiveSha256': archive_sha256, 'source': {'object': self.convertible_selection['mesh']}}
            add_store_file(model_files, f'{archive_sha256}/asset.l2asset', archive_sha256.encode())
            profile_files, profile_record = {}, {'id': 'interlude:npc-profiles:1', 'manifest': f'/l2/npc-profiles/{manifest_sha256}/manifest.json',
                                                  'manifestSha256': manifest_sha256, 'manifestBytes': len(manifest_sha256)}
            add_store_file(profile_files, f'npc-profiles/{manifest_sha256}/manifest.json', manifest_sha256.encode())
            with (patch.object(run, 'sealed_outcome', return_value={'outputs': [{'path': 'work/model/asset.l2asset'}]}),
                  patch.object(npc_conversion, 'converted_model_store_files_and_record', return_value=(model_files, model_record)),
                  patch.object(npc_conversion, 'profile_bundle_store_files_and_record', return_value=(profile_files, profile_record))):
                run.write_store_records(model_unit_key, 'npc:1')
            written_records.append((model_record, profile_record))
        catalog, _ = read_store_catalog(lane_store_root(self.project_root, 'actors'))
        self.assertEqual((catalog['models'], catalog['npcProfiles']), ([written_records[1][0]], [written_records[1][1]]))

    def test_the_profile_row_and_the_sound_identity_row_are_on_disk_when_the_profile_unit_is_sealed(self):
        self.seal_convertible_model()
        run = self.conversion_run()
        row = {**synthetic_npcgrp_row(2), 'damage_sound': [{'param_damage_sound': 'NoSuchSound.thing'}]}
        lane_reasons_at_each_seal = []
        seal_unit = UnitLedger.seal

        def seal_after_reading_the_lane_gap_rows(ledger, unit_key, fingerprint, receipt):
            lane_reasons_at_each_seal.append(self.lane_reasons())
            return seal_unit(ledger, unit_key, fingerprint, receipt)

        with patch.object(UnitLedger, 'seal', seal_after_reading_the_lane_gap_rows):
            outcome = run.convert_profile(2, 'npc:2', row, model_catalog_id_of(self.convertible_selection), 'animations/LineageMonsters.ukx')
        self.assertEqual((outcome['status'], outcome['reason']), ('gap', 'npc-name-row-missing'))
        self.assertEqual(lane_reasons_at_each_seal, [{('npc:2', 'npc-profile'): 'npc-name-row-missing',
                                                      ('npc:2', 'npc-sound-identities'): 'sound-identity-unresolved'}])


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

@unittest.skipUnless(REFERENCE_CLIENT_ROOT.is_dir() and REFERENCE_CLIENT_LOCK.is_file(), 'needs E:/Lineage2-client and the reference client lock')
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
