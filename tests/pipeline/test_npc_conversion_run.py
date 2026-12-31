import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPOSITORY_ROOT / 'scripts'))
sys.path.insert(0, str(REPOSITORY_ROOT / 'tests' / 'pipeline'))

from actors import npc_conversion, npc_model_clip_names
from actors.actor_unit_inventory import ACTOR_UNIT_CENSUS_RELATIVE_PATH, NPC_MODEL_UNIT_KIND
from actors.npc_family_clip_resolution import clip_names_file_bytes
from native_store.catalog_writer import add_store_file, read_store_catalog
from native_store.gap_rows import read_gap_rows
from native_store.store_paths import lane_store_root, lane_work_root
from native_store.unit_ledger import UnitLedger
from reference_client_guard import REFERENCE_CLIENT_LOCK_PATH, ReferenceClientAccess, read_reference_client_lock
from support.converted_model_fixture import converted_model_archive, converted_model_glb
from support.synthetic_npc_rows import SYNTHETIC_CLIP_NAMES, SYNTHETIC_CLIP_NAMES_FILE, model_catalog_id_of, synthetic_npcgrp_row, synthetic_npcgrp_table

FIRST_PROFILE_TOOL_PINS = {'implementation': {'native_actor_profiles.py': 'd' * 64}, 'uelibSha256': 'e' * 64}
CHANGED_PROFILE_TOOL_PINS = {'implementation': {'native_actor_profiles.py': 'f' * 64}, 'uelibSha256': 'e' * 64}


class ConvertNpcGapTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.project_root = Path(temporary.name)
        self.converter = Mock(spec=['output', 'package', 'select', 'convert'])
        self.converter.output = self.project_root / 'artifacts' / 'lane-store' / 'actors' / 'converter'
        self.client_access = ReferenceClientAccess(self.project_root / 'client', read_reference_client_lock(REFERENCE_CLIENT_LOCK_PATH), True)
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

    def convert_convertible_model(self, run, archive_bytes, native_sequence_names=SYNTHETIC_CLIP_NAMES):
        converted_archive = self.project_root / 'converted.l2asset'
        converted_archive.write_bytes(archive_bytes)
        native_animation = {'sequences': [{'name': name} for name in native_sequence_names]}
        self.converter.package.return_value = (None, SimpleNamespace(package_name='LineageMonsters', animation=lambda export: native_animation))
        self.converter.convert.return_value = {'file': converted_archive, 'cacheHit': False}
        with patch.object(npc_model_clip_names, 'serialized_animation_reference', return_value='LineageMonsters.synthetic_anim'):
            return run.convert_model('npc:1', self.npcgrp['data']['npc'][0])

    def seal_convertible_model(self, clip_names=SYNTHETIC_CLIP_NAMES):
        return self.convert_convertible_model(self.conversion_run(), converted_model_archive(converted_model_glb([True], clip_names)), clip_names)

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
        self.assertEqual(self.convert_convertible_model(run, converted_model_archive(converted_model_glb([True])), ())['status'], 'pass')
        self.assertEqual(json.loads((run.model_ledger.unit_step_directory(unit_key) / 'clip-names.json').read_bytes()), [])

    def test_a_model_archive_whose_clips_cannot_be_read_is_a_sealed_gap_of_that_model_unit_only(self):
        run, unit_key = self.conversion_run(), model_catalog_id_of(self.convertible_selection)
        unreadable_archives = {'not a zip': b'synthetic converted archive',
                               'duplicate clip names': converted_model_archive(converted_model_glb([True], ('synthetic_run', 'synthetic_run'))),
                               'clips other than the native sequences': converted_model_archive(converted_model_glb([True], ('synthetic_run', 'synthetic_walk')))}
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


if __name__ == '__main__':
    unittest.main()
