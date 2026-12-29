import hashlib
import json
from pathlib import Path
import struct
import tempfile
import unittest

import native_assets
import native_batch_adapters as adapters
from native_assets_lib.gltf import json_bytes
from native_environment import build_products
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


class NativeBatchAdapterTestCase(unittest.TestCase):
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
