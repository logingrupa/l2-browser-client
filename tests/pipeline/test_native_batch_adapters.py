import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
import native_batch_adapters as adapters
import native_assets
from native_assets_lib.gltf import json_bytes
from native_catalog.table_layouts.all_table_layouts import ALL_TABLE_LAYOUTS
from native_store.converter_source_closure import ScriptsSourceIndex
from support.native_batch_adapter_fixture import ENVIRONMENT_SETUP_SECTION_PAYLOAD, NativeBatchAdapterTestCase, sha, write


class AdapterTests(NativeBatchAdapterTestCase):
    def test_four_named_adapters_have_no_arbitrary_shell_or_staging_fields(self):
        for adapter in adapters.ADAPTERS:
            with self.subTest(adapter=adapter):
                adapters.validate_job(self.job(adapter))
        for value in ['stage', 'native-launch', ['assets'], None]:
            with self.subTest(adapter=value), self.assertRaises(ValueError):
                adapters.validate_job(self.job(value))
        for key, value in [('argv', ['--stage-runtime']), ('script', 'evil.py'), ('command', 'cmd'), ('stage', True)]:
            with self.subTest(field=key), self.assertRaises(ValueError):
                adapters.validate_job(self.job(**{key: value}))

    def test_only_supported_job_specific_fields_are_admitted(self):
        for job in [self.job('environment', recipe='recipes/a.json'),
                    self.job(files=['Env.int']), {k: v for k, v in self.job().items() if k != 'recipe'},
                    self.job('environment', files=[]), self.job('environment', files=['../test.int']),
                    self.job('environment', files=['Env.int', 'env.int']), self.job(dependsOn=['fixture']),
                    self.job(dependsOn=['other', 'other']), self.job(id='../outside')]:
            with self.subTest(job=job), self.assertRaises(ValueError): adapters.validate_job(job)

    def test_windows_path_forms_cannot_escape_or_alias_products(self):
        for name in ['../x', '/x', 'C:/x', 'x\\y', 'x//y', 'CON.txt', 'x/NUL', 'x:stream', 'name.', 'name ', 'x/./y']:
            with self.subTest(path=name), self.assertRaises(ValueError): adapters.relative_name(name)

    def test_command_argv_for_all_adapters_is_fixed_and_offline(self):
        scripts = {'assets': 'native_asset_recipe_batch.py', 'migration': 'native_migration.py', 'environment': 'export-native-environment.py',
                   'sounds': 'export-native-sounds.py'}
        for filename in scripts.values(): write(self.root, 'scripts/' + filename, b'# fixture')
        write(self.root, 'recipes/request.json', [])
        for adapter in ['assets', 'environment', 'sounds']:
            job = self.job(adapter)
            if adapter == 'environment': job['files'] = ['test.int']
            argv = adapters.command(job, self.source, self.lock, self.output, self.root)
            self.assertEqual(argv[:3], [sys.executable, '-B', str(self.root / 'scripts' / scripts[adapter])])
            self.assertNotIn('--stage-runtime', argv); self.assertNotIn('--fleet-stage', argv)
            self.assertIn(str(self.output), argv)
        self.assertEqual(adapters.command(self.job(), self.source, self.lock, self.output, self.root)[3:],
                         [str(self.root / 'recipes/request.json'), '--client', str(self.source.absolute()), '--output', str(self.output.absolute())])
        migration = {'schemaVersion': 1, 'sourceManifest': 'recipes/lock.json', 'acceptance': 'recipes/acceptance.json',
                     'jobs': [{'id': 'one', 'adapter': 'assets', 'recipe': 'recipes/child.json'}]}
        write(self.root, 'recipes/request.json', migration)
        write(self.root, 'recipes/acceptance.json', {'fixture': True})
        write(self.root, 'recipes/child.json', [])
        paths = adapters.recipe_paths(self.job('migration'), self.root)
        self.assertEqual({p.name for p in paths}, {'request.json', 'lock.json', 'acceptance.json', 'child.json'})
        argv = adapters.command(self.job('migration'), self.source, self.lock, self.output, self.root)
        self.assertNotIn('--verify-only', argv)
        other = write(self.root, 'recipes/other.json', {'schemaVersion': 1, 'files': []})
        with self.assertRaisesRegex(ValueError, 'source lock differs'):
            adapters.command(self.job('migration'), self.source, other, self.output, self.root)

    def test_duplicate_json_keys_are_not_silently_selected(self):
        path = write(self.root, 'bad.json', b'{"schemaVersion":1,"schemaVersion":2}')
        with self.assertRaisesRegex(ValueError, 'Duplicate JSON key'): adapters.read_json(path)

    def test_asset_collector_uses_exact_request_index_and_preserves_scope(self):
        target, index, manifest = self.asset()
        write(self.output, '.work/ignored/failure.txt', b'historical diagnostics')
        result = adapters.collect(self.job(), self.output, self.source, self.lock, self.root)
        self.assertEqual(result['status'], 'converted')
        self.assertEqual(result['counts'], {'audioAssets': 1, 'animationEvents': 0, 'requestedAssets': 1})
        self.assertEqual(result['sourceDependencies'], {'sound/Test.uax': sha(b'src')})
        self.assertIn(index.relative_to(self.output).as_posix(), result['products'])
        self.assertNotIn('.work/ignored/failure.txt', result['products'])
        self.assertTrue(any('no browser staging' in row for row in result['limits']))
        self.assertEqual(json.loads((target / 'asset.json').read_bytes()), manifest)

    def test_changed_request_cannot_reuse_unrelated_cached_output(self):
        self.asset()
        write(self.root, 'recipes/request.json', [{'kind': 'audio', 'package': 'Test', 'object': 'other'}])
        with self.assertRaisesRegex(ValueError, 'Missing/escaped regular file'):
            adapters.collect(self.job(), self.output, self.source, self.lock, self.root)

    def test_loose_archive_or_source_corruption_is_fatal(self):
        target, index, _ = self.asset()
        (target / 'audio.wav').write_bytes(b'corrupt')
        with self.assertRaisesRegex(ValueError, 'hash differs'):
            adapters.collect(self.job(), self.output, self.source, self.lock, self.root)

    def test_wrong_source_lock_is_fatal_even_when_archive_bytes_are_valid(self):
        self.asset()
        write(self.root, 'recipes/lock.json', {'schemaVersion': 1, 'files': [
            {'relativePath': 'sound/Test.uax', 'bytes': 3, 'sha256': '0' * 64}]})
        with self.assertRaisesRegex(ValueError, 'source dependency'):
            adapters.collect(self.job(), self.output, self.source, self.lock, self.root)

    def test_content_index_must_list_required_products(self):
        _, index, _ = self.asset()
        value = json.loads(index.read_bytes()); del value['outputs']['asset.l2asset']; index.write_bytes(json_bytes(value))
        with self.assertRaisesRegex(ValueError, 'lacks required products'):
            adapters.collect(self.job(), self.output, self.source, self.lock, self.root)

    def test_environment_collect_reconstructs_exact_products_without_writes(self):
        job = self.environment()
        before = {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in self.output.rglob('*') if p.is_file()}
        result = adapters.collect(job, self.output, self.source, self.lock, self.root)
        self.assertEqual(result['status'], 'converted')
        self.assertEqual((result['counts']['environmentTypes'], result['counts']['tables'], result['counts']['rows']), (1, 17, 1))
        self.assertEqual(len(result['products']), 9)
        self.assertEqual(before, {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in self.output.rglob('*') if p.is_file()})

    def test_environment_rows_past_num_are_not_loaded(self):
        job = self.environment(b'[SkyBoxColor]\nNUM=1\nCOLOR1=(T=0,R=1,G=2,B=3)\nCOLOR2=(T=12,R=66,G=124,B=176)\n')
        result = adapters.collect(job, self.output, self.source, self.lock, self.root)
        self.assertEqual(result['status'], 'converted')
        self.assertEqual(result['counts']['rows'], 1)

    def test_environment_unresolved_field_is_partial_not_success(self):
        job = self.environment(b'[SkyBoxColor]\nNUM=1\nCOLOR1=(T=0,R=invalid)\n')
        result = adapters.collect(job, self.output, self.source, self.lock, self.root)
        self.assertEqual(result['status'], 'partial')
        self.assertEqual(result['unsupported'], [{'status': 'time-tables-unresolved',
                                                  'reasons': ['time-table-field-unparsed:timeenv0.int:SkyBoxColor:COLOR1:R']}])

    def test_environment_without_fog_sections_is_partial_with_each_missing_fog_key_that_has_no_native_default(self):
        job = self.environment(setup_payload=ENVIRONMENT_SETUP_SECTION_PAYLOAD)
        result = adapters.collect(job, self.output, self.source, self.lock, self.root)
        self.assertEqual(result['status'], 'partial')
        fog_keys = [*(f'StartRange{index}' for index in range(1, 6)), *(f'EndRange{index}' for index in range(1, 6)), 'FogSpeed', 'WaterVolumeFogColor']
        self.assertEqual(result['unsupported'], [{'status': 'time-tables-unresolved',
                                                  'reasons': sorted(f'environment-setup-value-missing:{key}' for key in fog_keys)}])

    def test_environment_derived_table_or_implementation_tamper_fails(self):
        job = self.environment()
        path = self.output / 'time-tables.json'
        value = json.loads(path.read_bytes()); value['rowCount'] = 999; path.write_bytes(json_bytes(value))
        with self.assertRaisesRegex(ValueError, 'reconstructed product differs'):
            adapters.collect(job, self.output, self.source, self.lock, self.root)

    def test_wrong_environment_product_kind_fails(self):
        job = self.environment()
        path = self.output / 'manifest.json'; value = json.loads(path.read_bytes()); value['kind'] = 'other'; path.write_bytes(json_bytes(value))
        with self.assertRaisesRegex(ValueError, 'Wrong environment'):
            adapters.collect(job, self.output, self.source, self.lock, self.root)

    def test_missing_product_output_is_not_inferred_from_exit_status(self):
        for adapter in ['environment', 'sounds', 'migration']:
            with self.subTest(adapter=adapter), self.assertRaises((ValueError, FileNotFoundError)):
                adapters.collect(self.job(adapter), self.output, self.source, self.lock, self.root)

    def test_missing_or_unpinned_external_tool_is_rejected_before_command_run(self):
        tool = write(self.root, 'tool.exe', b'wrong-tool')
        with patch.object(native_assets, 'UMODEL', tool), self.assertRaisesRegex(ValueError, 'UModel differs'):
            adapters.adapter_pins('assets')

    def test_every_adapter_pins_only_files_that_exist(self):
        for adapter in sorted(adapters.ADAPTERS):
            with self.subTest(adapter=adapter):
                pinned_files = [name for name in adapters.adapter_pins(adapter) if name.startswith('scripts/')]
                self.assertTrue(pinned_files)
                self.assertEqual([name for name in pinned_files if not (ROOT / name).is_file()], [])

    def test_the_adapters_that_decode_recipe_bound_tables_pin_the_closure_of_every_table_layout(self):
        index = ScriptsSourceIndex(ROOT / 'scripts')
        route = (adapters.RECIPE_BOUND_TABLES_MODULE,)
        closure = set(index.closure_relative_paths(route))
        self.assertLessEqual({'native_catalog/tables.py', 'native_catalog/table_format_pins.py'}, closure)
        for adapter in sorted(adapters.ADAPTERS):
            with self.subTest(adapter=adapter):
                pins = adapters.adapter_pins(adapter)
                if adapter in adapters.ADAPTERS_THAT_DECODE_RECIPE_BOUND_TABLES:
                    self.assertEqual(pins['fingerprint:recipe-bound-tables'], index.sources_sha256(route))
                else:
                    self.assertNotIn('fingerprint:recipe-bound-tables', pins)
        self.assertIn('scripts/native_asset_recipe_batch.py', adapters.adapter_pins('assets'))
        fingerprint_before = index.sources_sha256(route)
        for table_name in ALL_TABLE_LAYOUTS:
            with self.subTest(table=table_name):
                pin_path = ROOT / 'scripts/native_catalog/table_layouts' / (table_name.replace('-', '_') + '_table_layout.py')
                self.assertIn(index.relative_path(pin_path), closure)
                original_sha256 = index.content_sha256(pin_path)
                index.content_sha256_by_source_path[pin_path] = sha(b'an edited ' + table_name.encode() + b' layout pin')
                try:
                    self.assertNotEqual(index.sources_sha256(route), fingerprint_before)
                finally:
                    index.content_sha256_by_source_path[pin_path] = original_sha256

    def test_environment_pins_are_current_concrete_files(self):
        pins = adapters.adapter_pins('environment')
        self.assertEqual(pins['scripts/native_environment.py'], sha((ROOT / 'scripts/native_environment.py').read_bytes()))
        self.assertEqual(pins['scripts/native_catalog/lineage2_ver111_text.py'], sha((ROOT / 'scripts/native_catalog/lineage2_ver111_text.py').read_bytes()))
        self.assertIn('scripts/export-native-environment.py', pins)
        self.assertEqual(pins['scripts/world/environment_time_tables.py'], sha((ROOT / 'scripts/world/environment_time_tables.py').read_bytes()))
        self.assertIn('recipes/world/environment-native-rules.json', pins)

    def test_case_colliding_source_lock_fails_before_collector(self):
        self.asset()
        row = {'relativePath': 'sound/Test.uax', 'bytes': 3, 'sha256': sha(b'src')}
        write(self.root, 'recipes/lock.json', {'schemaVersion': 1, 'files': [row, {**row, 'relativePath': 'SOUND/test.uax'}]})
        with self.assertRaisesRegex(ValueError, 'duplicate locked source'):
            adapters.collect(self.job(), self.output, self.source, self.lock, self.root)

    def test_sound_collector_joins_serialized_native_and_decoded_payloads_without_writes(self):
        job = self.audio()
        before = {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in self.output.rglob('*') if p.is_file()}
        result = adapters.collect(job, self.output, self.source, self.lock, self.root)
        self.assertEqual(result['status'], 'converted')
        self.assertEqual(result['counts']['exportedSounds'], 1)
        self.assertEqual(result['sourceDependencies'], {'sound/Test.uax': sha(b'src')})
        self.assertEqual(before, {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in self.output.rglob('*') if p.is_file()})

    def test_missing_sound_identity_does_not_vacuously_equal_none(self):
        job = self.audio()
        inventory = json.loads((self.output / 'inventory.json').read_bytes())
        results = json.loads((self.output / 'coverage.json').read_bytes())['sounds']
        del inventory['sounds'][0]['stableId']; del results[0]['stableId']
        self.rewrite_audio(inventory, results)
        with self.assertRaisesRegex(ValueError, 'source/result identity'):
            adapters.collect(job, self.output, self.source, self.lock, self.root)

    def test_audio_identity_mismatch_is_rejected_even_with_rehashed_outer_receipts(self):
        job = self.audio()
        results = json.loads((self.output / 'coverage.json').read_bytes())['sounds']
        results[0]['stableId'] = 'other-source'
        self.rewrite_audio(results=results)
        with self.assertRaisesRegex(ValueError, 'source/result identity'):
            adapters.collect(job, self.output, self.source, self.lock, self.root)

    def test_audio_wrong_source_object_is_rejected_even_with_rehashed_receipts(self):
        job = self.audio()
        inventory = json.loads((self.output / 'inventory.json').read_bytes())
        inventory['sounds'][0]['export']['object'] = 'Test.different'
        self.rewrite_audio(inventory)
        with self.assertRaisesRegex(ValueError, 'Missing/escaped regular file: cache/index/'):
            adapters.collect(job, self.output, self.source, self.lock, self.root)

    def test_audio_wrong_native_export_index_is_rejected(self):
        job = self.audio()
        inventory = json.loads((self.output / 'inventory.json').read_bytes())
        inventory['sounds'][0]['nativeSound']['exportIndex'] = 4
        self.rewrite_audio(inventory)
        with self.assertRaisesRegex(ValueError, 'payload/export-index join'):
            adapters.collect(job, self.output, self.source, self.lock, self.root)

    def test_audio_serialized_payload_corruption_is_rejected_despite_new_hashes(self):
        job = self.audio()
        path = self.output / 'source/serialized.bin'
        data = path.read_bytes().replace(b'RIFF', b'RIFX'); path.write_bytes(data)
        inventory = json.loads((self.output / 'inventory.json').read_bytes())
        inventory['sounds'][0]['serializedExport']['sha256'] = sha(data)
        self.rewrite_audio(inventory)
        with self.assertRaisesRegex(ValueError, 'retained serialized'):
            adapters.collect(job, self.output, self.source, self.lock, self.root)

    def test_audio_native_payload_corruption_is_rejected_despite_new_manifest(self):
        job = self.audio()
        path = self.output / 'source/native.bin'; path.write_bytes(path.read_bytes()[:-2] + b'xx')
        inventory = json.loads((self.output / 'inventory.json').read_bytes())
        inventory['sounds'][0]['nativePayload']['sha256'] = sha(path.read_bytes())
        self.rewrite_audio(inventory)
        with self.assertRaisesRegex(ValueError, 'payload/export-index join'):
            adapters.collect(job, self.output, self.source, self.lock, self.root)

    def test_audio_unsupported_rows_are_partial_not_converted(self):
        job = self.audio(unsupported=True)
        result = adapters.collect(job, self.output, self.source, self.lock, self.root)
        self.assertEqual(result['status'], 'partial')
        self.assertEqual(result['counts']['exportedSounds'], 0)
        self.assertEqual(result['unsupported'][0]['status'], 'unsupported-codec')

    def test_migration_collector_uses_active_archives_and_never_calls_writing_validator(self):
        import native_migration
        job = self.migration()
        before = {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in self.output.rglob('*') if p.is_file()}
        with patch.object(native_migration, 'validate_products', side_effect=AssertionError('Writing validator called')):
            result = adapters.collect(job, self.output, self.source, self.lock, self.root)
        self.assertEqual(result['status'], 'converted'); self.assertEqual(result['counts']['audioAssets'], 1)
        self.assertEqual(before, {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in self.output.rglob('*') if p.is_file()})

    def test_migration_bundle_collection_checks_saved_validation_identity(self):
        job = self.migration(bundle=True)
        result = adapters.collect(job, self.output, self.source, self.lock, self.root)
        self.assertEqual(result['counts']['bundleCount'], 1)
        path = self.output / 'validation.json'; value = json.loads(path.read_bytes()); value['bundles'][0]['kind'] = 'wrong'
        path.write_bytes(json_bytes(value))
        with self.assertRaisesRegex(ValueError, 'bundle validation identity'):
            adapters.collect(job, self.output, self.source, self.lock, self.root)

    def test_migration_bare_pass_without_per_archive_validation_is_rejected(self):
        job = self.migration()
        write(self.output, 'validation.json', {'passed': True, 'errors': [], 'archives': [], 'bundles': []})
        with self.assertRaisesRegex(ValueError, 'archive validation coverage'):
            adapters.collect(job, self.output, self.source, self.lock, self.root)

    def test_migration_changed_archive_validation_hash_is_rejected(self):
        job = self.migration()
        path = self.output / 'validation.json'; value = json.loads(path.read_bytes()); value['archives'][0]['sha256'] = '0' * 64
        path.write_bytes(json_bytes(value))
        with self.assertRaisesRegex(ValueError, 'archive validation identity'):
            adapters.collect(job, self.output, self.source, self.lock, self.root)

    def test_migration_unrelated_unsupported_packages_keep_partial_status(self):
        job = self.migration()
        path = self.output / 'coverage.json'; value = json.loads(path.read_bytes())
        value['unsupportedPackages'] = [{'status': 'unsupported-package', 'source': 'fixture'}]; path.write_bytes(json_bytes(value))
        result = adapters.collect(job, self.output, self.source, self.lock, self.root)
        self.assertEqual(result['status'], 'partial'); self.assertEqual(len(result['unsupported']), 1)


if __name__ == '__main__':
    unittest.main()
