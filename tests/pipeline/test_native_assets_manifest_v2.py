import io
import json
from pathlib import Path
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch
import wave
import zipfile

ROOT = Path(__file__).resolve().parents[2]
GOLDEN = ROOT / 'tests' / 'fixtures' / 'golden'
sys.path.insert(0, str(ROOT / 'scripts'))
from native_assets import Converter, archive_bytes, implementation_hash, sha, verify_archive
from native_assets_lib.asset_manifest import reference_client_build
from reference_client_guard import read_reference_client_lock
from reference_client_lock_fixture import lock_client_as_reference_root, use_reference_client_lock


def golden_manifest(name):
    with zipfile.ZipFile(GOLDEN / name) as archive:
        return json.loads(archive.read('asset.json'))


def repacked_with_manifest(name, manifest):
    with zipfile.ZipFile(GOLDEN / name) as archive:
        files = {item.filename: archive.read(item.filename) for item in archive.infolist() if item.filename != 'asset.json'}
    return archive_bytes(manifest, files)


def synthetic_wav():
    output = io.BytesIO()
    with wave.open(output, 'wb') as stream:
        stream.setnchannels(1)
        stream.setsampwidth(2)
        stream.setframerate(8000)
        stream.writeframes(struct.pack('<h', 3) * 80)
    return output.getvalue()


class VerifyArchiveVersionTests(unittest.TestCase):
    def test_accepts_golden_v1_and_v3_packages(self):
        for name in ('model-v1.l2asset', 'model-v3.l2asset', 'audio-v3.l2asset'):
            self.assertEqual(verify_archive(GOLDEN / name)['kind'], golden_manifest(name)['kind'])

    def test_rejects_schema_version_four(self):
        manifest = golden_manifest('model-v3.l2asset')
        manifest['schemaVersion'] = 4
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'version-four.l2asset'
            path.write_bytes(repacked_with_manifest('model-v3.l2asset', manifest))
            with self.assertRaisesRegex(ValueError, 'schemaVersion'):
                verify_archive(path)


class ConverterManifestTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.root = Path(temporary_directory.name)
        self.client = self.root / 'source'
        self.output = self.root / 'artifacts' / 'output'
        self.client.mkdir()
        self.media = self.client / 'sample.wav'
        self.media.write_bytes(synthetic_wav())
        self.tool = self.root / 'tool.exe'
        self.tool.write_bytes(b'not executed by the media adapter')

    def convert_sample(self):
        with patch('native_assets.UMODEL_SHA256', sha(self.tool.read_bytes())):
            return Converter(self.client, self.output, self.tool, project_root=self.root).convert({'kind': 'audio', 'media': 'sample.wav'})

    def test_converter_writes_its_identity_and_the_client_relative_source_path_into_the_index_record_and_not_into_the_archive(self):
        lock_path = lock_client_as_reference_root(self, self.client)
        with zipfile.ZipFile(self.convert_sample()['file']) as archive:
            manifest = json.loads(archive.read('asset.json'))
            provenance = json.loads(archive.read('provenance.json'))
        self.assertEqual(manifest['schemaVersion'], 3)
        self.assertEqual(manifest['clientBuild'], reference_client_build(read_reference_client_lock(lock_path)))
        self.assertNotIn('converterVersion', manifest)
        self.assertNotIn('coordinates', manifest)
        self.assertEqual(provenance['schemaVersion'], 2)
        self.assertEqual(set(provenance), {'schemaVersion', 'request', 'source', 'dependencies', 'formatDefinitionPins', 'metadata'})
        for source in (manifest['source'], provenance['source']):
            self.assertNotIn('path', source)
        index_records = list((self.output / 'index').glob('*.json'))
        self.assertEqual(len(index_records), 1)
        index_record = json.loads(index_records[0].read_bytes())
        self.assertEqual({field: index_record[field] for field in ('converterSha256', 'umodelSha256', 'sourcePath')},
                         {'converterSha256': implementation_hash(), 'umodelSha256': sha(self.tool.read_bytes()), 'sourcePath': 'sample.wav'})

    def test_converter_refuses_to_write_without_the_reference_lock(self):
        use_reference_client_lock(self, self.root / 'absent.lock.json')
        with self.assertRaisesRegex(ValueError, 'reference client lock missing'):
            self.convert_sample()
        self.assertFalse(self.output.exists())

    def test_converter_refuses_to_stamp_a_build_its_client_engine_library_does_not_match(self):
        lock_client_as_reference_root(self, self.client)
        engine_library = self.client / 'system/Engine.dll'
        for description, change_engine_library in (('differing', lambda: engine_library.write_bytes(b'another engine library')),
                                                    ('missing', engine_library.unlink)):
            with self.subTest(engine_library=description):
                change_engine_library()
                with self.assertRaisesRegex(ValueError, 'system/Engine.dll under .* is missing or differs from the locked reference build'):
                    self.convert_sample()
                self.assertEqual(list(self.output.rglob('asset.l2asset')), [])


if __name__ == '__main__':
    unittest.main()
