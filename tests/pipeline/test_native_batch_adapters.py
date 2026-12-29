import hashlib
import json
from pathlib import Path
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
import native_batch_adapters as adapters
import native_assets
from native_environment import build_products
from native_assets_lib.gltf import json_bytes
from native_catalog.table_layouts.all_table_layouts import ALL_TABLE_LAYOUTS
from native_store.converter_source_closure import ScriptsSourceIndex
from support.environment_source_files import FOG_SECTION_TEXT, WATER_VOLUME_SECTION_TEXT
from support.lineage2_ver111_text_files import encoded_lineage2_ver111_text


def sha(data):
    return hashlib.sha256(data).hexdigest()


def write(root, name, data):
    path = root / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data if isinstance(data, bytes) else json_bytes(data))
    return path


ENVIRONMENT_SETUP_SECTION_PAYLOAD = b'[EnvSetup]\r\nHAZERING=HazeRing_Final\r\nNumCloudColor=0\r\nSubLightNum=0\r\nTimeEnvFileName0=timeenv0.int\r\n'
ENVIRONMENT_SETUP_PAYLOAD = ENVIRONMENT_SETUP_SECTION_PAYLOAD + (FOG_SECTION_TEXT + WATER_VOLUME_SECTION_TEXT).encode('latin-1')


def current_converter_identity():
    return {'converterSha256': native_assets.implementation_hash(), 'umodelSha256': native_assets.UMODEL_SHA256}


def envelope(payload):
    return encoded_lineage2_ver111_text(payload, (1, 32))


class AdapterTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.output = self.root / 'output'
        self.output.mkdir()
        self.source = self.root / 'inputs'
        self.source.mkdir()
        self.lock = write(self.root, 'recipes/lock.json', {'schemaVersion': 1, 'files': [
            {'relativePath': 'sound/Test.uax', 'bytes': 3, 'sha256': sha(b'src')} ]})
        write(self.source, 'sound/Test.uax', b'src')

    def tearDown(self):
        self.temp.cleanup()

    def job(self, adapter='assets', **extra):
        value = {'id': 'fixture', 'adapter': adapter, 'source': 'original'}
        if adapter in ('assets', 'migration', 'sounds'):
            value['recipe'] = 'recipes/request.json'
        return {**value, **extra}

    def asset(self, request=None, directory=None):
        request = request or {'kind': 'audio', 'package': 'Test', 'object': 'tone'}
        source = {'edition': 'interlude', 'package': 'Test', 'object': 'Test.tone', 'sha256': sha(b'src')}
        provenance = {'schemaVersion': 2, 'request': request, 'source': source,
            'dependencies': {'sound/Test.uax': sha(b'src')}, 'metadata': {}}
        wav = b'RIFF' + struct.pack('<I', 38) + b'WAVEfmt ' + struct.pack('<IHHIIHH', 16, 1, 1, 22050, 44100, 2, 16) + b'data' + struct.pack('<Ih', 2, 0)
        files = {'audio.wav': wav, 'provenance.json': json_bytes(provenance)}
        manifest = {'schemaVersion': 1, 'id': 'interlude:Test.tone', 'kind': request['kind'], 'source': source,
            'limitations': ['Synthetic test fixture; no playback claim.'], 'animationEvents': [], 'audio': {'file': 'audio.wav'},
            'files': [{'path': name, 'sha256': sha(data), 'bytes': len(data), 'mime': 'application/octet-stream'} for name, data in files.items()]}
        archive = native_assets.archive_bytes(manifest, files)
        content = sha(archive)
        directory = directory or content
        target = self.output / directory
        for name, data in {**files, 'asset.json': json_bytes(manifest), 'asset.l2asset': archive}.items():
            write(target, name, data)
        outputs = {name: sha((target / name).read_bytes()) for name in ('asset.json', 'asset.l2asset', *files)}
        key = native_assets.converter_cache_key(request, {})
        index = write(self.output, 'index/' + key + '.json', {'directory': content, 'outputs': outputs, 'dependencies': provenance['dependencies'],
                                                               **current_converter_identity(), 'sourcePath': 'sound/Test.uax'})
        write(self.root, 'recipes/request.json', [request])
        return target, index, manifest

    def environment(self, type_payload=b'[SkyBoxColor]\r\nNUM=1\r\nCOLOR1=(T=12,R=66,G=124,B=176)\r\n', setup_payload=ENVIRONMENT_SETUP_PAYLOAD):
        originals = {'Env.int': envelope(setup_payload),'timeenv0.int': envelope(type_payload)}
        products = build_products(originals)
        for name, data in products.items(): write(self.output, name, data)
        write(self.lock.parent, self.lock.name, {'schemaVersion': 1, 'files': [
            {'relativePath': name, 'bytes': len(original), 'sha256': sha(original)} for name, original in originals.items()]})
        return self.job('environment', files=list(originals))

    def audio(self, unsupported=False):
        from native_audio import decode_native_audio
        module = adapters._sounds_module()
        request = {'kind': 'audio', 'package': 'sound/Test.uax', 'object': 'Test.tone'}
        write(self.root, 'recipes/request.json', {'fixture': 'sounds'})
        package = {'relativePath': 'sound/Test.uax', 'sha256': sha(b'src'), 'bytes': 3}
        wav = b'RIFF' + struct.pack('<I', 38) + b'WAVEfmt ' + struct.pack('<IHHIIHH', 16, 1, 1, 22050, 44100, 2, 16) + b'data' + struct.pack('<Ih', 2, 0)
        raw = b'prefix' + wav + b'tail'
        native_path = write(self.output, 'source/native.bin', wav)
        write(self.output, 'source/serialized.bin', raw)
        decoded, mime, metadata = decode_native_audio(native_path)
        metadata.update(nativeFormat='WAV', nativePayloadSha256=sha(wav), nativeExportIndex=3)
        source = {'stableId': 'exact-source-identity', 'id': 'interlude:Test.tone', 'sourcePackage': package,
            'export': {'object': 'Test.tone', 'exportIndex': 3, 'offset': 100, 'size': len(raw)},
            'nativeSound': {'nativeFormat': 'WAV', 'exportIndex': 3, 'embeddedPayloadOffsetUnwrapped': 106,
                            'embeddedPayloadBytes': len(wav), 'embeddedPayloadSha256': sha(wav)},
            'serializedExport': {'path': 'source/serialized.bin', 'bytes': len(raw), 'sha256': sha(raw)}}
        source['nativePayload'] = {'path': 'source/native.bin', 'bytes': len(wav), 'sha256': sha(wav)}
        inventory = {'counts': {'packages': 1, 'sounds': 1, 'unsupportedPackages': 0, 'unsupportedSourceRecords': 0},
                     'packages': [{'source': package, 'status': 'enumerated'}], 'expectedInventoryMatch': True,
                     'sounds': [source], 'limitations': ['Synthetic source only.']}
        native_source = {'edition': 'interlude', 'package': 'Test', 'object': 'Test.tone', 'sha256': sha(b'src')}
        provenance = {'schemaVersion': 2, 'request': request, 'source': native_source,
            'dependencies': {'sound/Test.uax': sha(b'src')}, 'metadata': metadata}
        files = {'audio.wav': decoded, 'provenance.json': json_bytes(provenance)}
        asset = {'schemaVersion': 1, 'id': 'interlude:Test.tone', 'kind': 'audio', 'source': native_source,
            'audio': {'file': 'audio.wav'}, 'files': [{'path': key, 'sha256': sha(data), 'bytes': len(data),
                'mime': mime if key.endswith('.wav') else 'application/json'} for key, data in files.items()]}
        archive = native_assets.archive_bytes(asset, files)
        folder = 'cache/' + sha(archive) + '/'
        for key, data in {**files, 'asset.json': json_bytes(asset), 'asset.l2asset': archive}.items():
            write(self.output, folder + key, data)
        write(self.output, module.converter_index_record_name(source), {'directory': sha(archive), 'dependencies': provenance['dependencies'],
                                                                        **current_converter_identity(), 'sourcePath': 'sound/Test.uax'})
        result = {'stableId': source['stableId'], 'status': 'exported-and-verified', 'products': {
            'archive': {'path': folder + 'asset.l2asset', 'bytes': len(archive), 'sha256': sha(archive)},
            'audio': {'path': folder + 'audio.wav', 'bytes': len(decoded), 'sha256': sha(decoded), 'mime': mime, 'metadata': metadata}}}
        if unsupported:
            result = {'stableId': source['stableId'], 'status': 'unsupported-codec', 'error': 'Synthetic unsupported codec.'}
        write(self.output, 'run.json', {'kind': 'native-staged-sound-products',
            'recipeSha256': sha((self.root / 'recipes/request.json').read_bytes()), 'inputLockSha256': sha(self.lock.read_bytes()),
            'implementation': module.implementation()})
        write(self.output, 'inventory.json', inventory)
        write(self.output, 'coverage.json', module.coverage_document(inventory, [result]))
        self.audio_manifest()
        return self.job('sounds')

    def audio_manifest(self):
        rows = [{'path': path.relative_to(self.output).as_posix(), 'bytes': path.stat().st_size, 'sha256': sha(path.read_bytes())}
                for path in sorted(self.output.rglob('*')) if path.is_file() and path.name != 'SHA256-MANIFEST.json']
        write(self.output, 'SHA256-MANIFEST.json', {'schemaVersion': 1, 'files': rows})

    def rewrite_audio(self, inventory=None, results=None):
        inventory = inventory or json.loads((self.output / 'inventory.json').read_bytes())
        results = results or json.loads((self.output / 'coverage.json').read_bytes())['sounds']
        write(self.output, 'inventory.json', inventory)
        write(self.output, 'coverage.json', adapters._sounds_module().coverage_document(inventory, results))
        self.audio_manifest()

    def bundle_archive(self, bundle_folder):
        target, index, asset = self.asset()
        bundle_target = bundle_folder / 'assets' / target.name
        for path in sorted(target.iterdir()):
            write(bundle_target, path.name, path.read_bytes())
            path.unlink()
        target.rmdir(); index.unlink()
        archive = bundle_target / 'asset.l2asset'
        return archive, asset, [path.relative_to(bundle_folder).as_posix() for path in sorted(bundle_target.iterdir())]

    def migration(self, bundle=False, bundle_tools=None):
        import native_migration
        if bundle:
            child_recipe = {'fixture': 'effect-bundle'}
            bundle_folder = self.output / 'effects/effect'
            manifest, receipt, archives = {'kind': 'native-effect-bundle', 'fixture': True}, {'outputs': ['manifest.json'],
                'dependencies': {'sound/Test.uax': sha(b'src')}}, []
            if bundle_tools is not None:
                archive, asset, archive_files = self.bundle_archive(bundle_folder)
                manifest['assets'] = [{'archive': archive.relative_to(bundle_folder).as_posix()}]
                receipt.update(outputs=['manifest.json', *archive_files], tools=bundle_tools)
                archives = [{'path': archive.relative_to(self.output).as_posix(), 'id': asset['id'], 'kind': asset['kind'], 'archiveVerified': True,
                             'sha256': sha(archive.read_bytes()), 'bytes': archive.stat().st_size}]
            write(bundle_folder, 'manifest.json', manifest)
            write(bundle_folder, 'receipt.json', receipt)
            rows = [{'id': 'effect', 'support': 'raw-data-extracted', 'path': 'effects/effect/manifest.json'}]
            validation = {'archives': archives, 'bundles': [{'path': 'effects/effect', 'kind': 'native-effect-bundle', 'verified': True}],
                          'passed': True, 'errors': []}
            job = {'id': 'effect', 'adapter': 'effect', 'recipe': 'recipes/child.json'}
        else:
            target, _, asset = self.asset()
            child_recipe = json.loads((self.root / 'recipes/request.json').read_bytes())
            archive = target / 'asset.l2asset'
            relative = archive.relative_to(self.output).as_posix()
            rows = [{'id': 'asset:0', 'support': 'converted', 'path': relative}]
            validation = {'archives': [{'path': relative, 'id': asset['id'], 'kind': asset['kind'], 'archiveVerified': True,
                'sha256': sha(archive.read_bytes()), 'bytes': archive.stat().st_size}], 'bundles': [], 'errors': [], 'passed': True}
            job = {'id': 'asset', 'adapter': 'assets', 'recipe': 'recipes/child.json'}
        write(self.root, 'recipes/child.json', child_recipe)
        write(self.root, 'recipes/acceptance.json', {'fixture': 'unchanged-tolerances'})
        recipe = {'schemaVersion': 1, 'sourceManifest': 'recipes/lock.json', 'acceptance': 'recipes/acceptance.json', 'jobs': [job]}
        write(self.root, 'recipes/request.json', recipe)
        write(self.output, 'coverage.json', {'migrationRecipe': recipe, 'sourceManifestSha256': sha(self.lock.read_bytes()),
            'acceptanceSha256': sha((self.root / 'recipes/acceptance.json').read_bytes()),
            'recipePins': {'recipes/child.json': sha((self.root / 'recipes/child.json').read_bytes())}, 'jobs': rows,
            'unsupportedPackages': [], 'deferred': ['Synthetic migration only.']})
        write(self.output, 'validation.json', validation)
        write(self.output, 'products.json', native_migration.product_files(self.output))
        return self.job('migration')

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

    def test_an_index_record_of_another_converter_identity_is_fatal(self):
        for field in ('converterSha256', 'umodelSha256'):
            with self.subTest(field=field):
                _, index, _ = self.asset()
                record = json.loads(index.read_bytes()); record[field] = '0' * 64; index.write_bytes(json_bytes(record))
                with self.assertRaisesRegex(ValueError, 'Asset converter identity differs from this checkout'):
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

    def test_audio_without_a_current_converter_index_record_is_rejected(self):
        job = self.audio()
        index = next((self.output / 'cache/index').glob('*.json'))
        record = json.loads(index.read_bytes()); record['converterSha256'] = '0' * 64; index.write_bytes(json_bytes(record))
        self.audio_manifest()
        with self.assertRaisesRegex(ValueError, 'Asset converter identity differs from this checkout'):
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

    def test_migration_asset_needs_a_current_index_record_naming_its_folder(self):
        job = self.migration()
        index = next((self.output / 'index').glob('*.json'))
        record = json.loads(index.read_bytes()); record['converterSha256'] = '0' * 64; index.write_bytes(json_bytes(record))
        with self.assertRaisesRegex(ValueError, 'Asset converter identity differs from this checkout'):
            adapters.collect(job, self.output, self.source, self.lock, self.root)

    def test_a_migration_bundle_archive_takes_its_converter_identity_from_the_bundle_receipt_tools(self):
        result = adapters.collect(self.migration(bundle=True, bundle_tools=current_converter_identity()), self.output, self.source, self.lock, self.root)
        self.assertEqual((result['counts']['bundleCount'], result['counts']['audioAssets']), (1, 1))
        job = self.migration(bundle=True, bundle_tools={**current_converter_identity(), 'converterSha256': '0' * 64})
        with self.assertRaisesRegex(ValueError, 'Asset converter identity differs from this checkout'):
            adapters.collect(job, self.output, self.source, self.lock, self.root)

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
