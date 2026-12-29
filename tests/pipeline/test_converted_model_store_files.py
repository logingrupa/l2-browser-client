import hashlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock
import zipfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from native_assets import archive_bytes
from native_assets_lib.gltf import json_bytes
from native_store import converted_model_store_files
from native_store.catalog_writer import StoreFileEntry
from native_store.converted_model_store_files import (MODEL_RECORD_FIELD_NAMES, archive_model_glb_bytes, converted_model_store_files_and_record,
                                                      stored_archive_model_glb_bytes, stored_model_record_is_current)
from native_store.verified_file_writes import StorePayloadIntegrityError

MODEL_BYTES = b'synthetic model glb bytes of one converted static mesh'
PROVENANCE_BYTES = json_bytes({'metadata': {}})
RECORD_ID = 'interlude:Synthetic.Rock'
REAL_READ_BYTES = Path.read_bytes
ARMOR_MESH_TYPE_SERVED_FIELDS = {'armorMeshType': {'meshType': 0, 'matrix': 'primary'}}


def sha256_hex(payload):
    return hashlib.sha256(payload).hexdigest()


def asset_manifest(model_sha256):
    return {'schemaVersion': 1, 'id': RECORD_ID, 'name': 'Rock', 'kind': 'model',
            'source': {'object': 'Synthetic.Rock', 'package': 'Synthetic', 'sha256': 'a' * 64},
            'model': {'file': 'model.glb'}, 'limitations': ['Synthetic converted model fixture.'],
            'files': [{'path': 'model.glb', 'bytes': len(MODEL_BYTES), 'sha256': model_sha256},
                      {'path': 'provenance.json', 'bytes': len(PROVENANCE_BYTES), 'sha256': sha256_hex(PROVENANCE_BYTES)}]}


def converted_archive_bytes():
    return archive_bytes(asset_manifest(sha256_hex(MODEL_BYTES)), {'model.glb': MODEL_BYTES, 'provenance.json': PROVENANCE_BYTES})


def archive_whose_manifest_pins_another_model_sha256():
    result = io.BytesIO()
    with zipfile.ZipFile(result, 'w', compression=zipfile.ZIP_STORED) as archive:
        archive.writestr('asset.json', json_bytes(asset_manifest('b' * 64)))
        archive.writestr('model.glb', MODEL_BYTES)
        archive.writestr('provenance.json', PROVENANCE_BYTES)
    return result.getvalue()


def with_one_flipped_model_byte(payload):
    offset = payload.index(MODEL_BYTES)
    return payload[:offset] + bytes([payload[offset] ^ 0x01]) + payload[offset + 1:]


class ConvertedModelStoreFilesTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.archive_path = Path(temporary_directory.name) / 'asset.l2asset'

    def reads_with_one_flipped_model_byte_at(self, flipped_read_index):
        reads_of_the_archive = []

        def read_bytes(path):
            payload = REAL_READ_BYTES(path)
            if Path(path) != self.archive_path:
                return payload
            reads_of_the_archive.append(path)
            return with_one_flipped_model_byte(payload) if len(reads_of_the_archive) - 1 == flipped_read_index else payload

        return mock.patch.object(Path, 'read_bytes', read_bytes)

    def test_an_intact_archive_is_named_by_the_hash_of_its_single_read_and_is_the_only_store_file(self):
        archive = converted_archive_bytes()
        self.archive_path.write_bytes(archive)
        files, record = converted_model_store_files_and_record(RECORD_ID, self.archive_path)
        archive_sha256 = sha256_hex(archive)
        self.assertEqual(list(files.values()), [StoreFileEntry(f'{archive_sha256}/asset.l2asset', archive, archive_sha256)])
        self.assertEqual((record['archive'], record['archiveSha256']), (f'/l2/{archive_sha256}/asset.l2asset', archive_sha256))
        self.assertFalse({'model', 'modelSha256'} & record.keys())

    def test_the_record_holds_exactly_the_exported_field_names_and_its_limitations_stay_in_the_archive_asset_json(self):
        archive = converted_archive_bytes()
        self.archive_path.write_bytes(archive)
        _, record = converted_model_store_files_and_record(RECORD_ID, self.archive_path)
        self.assertEqual(record.keys(), MODEL_RECORD_FIELD_NAMES)
        with zipfile.ZipFile(io.BytesIO(archive)) as archive_file:
            self.assertEqual(json.loads(archive_file.read('asset.json'))['limitations'], ['Synthetic converted model fixture.'])

    def built_record(self):
        archive = converted_archive_bytes()
        self.archive_path.write_bytes(archive)
        return sha256_hex(archive), converted_model_store_files_and_record(RECORD_ID, self.archive_path)[1]

    def test_a_stored_record_equal_to_the_builder_fields_plus_its_served_fields_with_the_sealed_archive_sha256_is_current(self):
        archive_sha256, record = self.built_record()
        self.assertTrue(stored_model_record_is_current(record, archive_sha256, {}))
        self.assertTrue(stored_model_record_is_current({**record, **ARMOR_MESH_TYPE_SERVED_FIELDS}, archive_sha256, ARMOR_MESH_TYPE_SERVED_FIELDS))

    def test_a_stored_record_is_not_current_when_it_misses_pins_another_archive_or_holds_another_field_set(self):
        archive_sha256, record = self.built_record()
        armor_record = {**record, **ARMOR_MESH_TYPE_SERVED_FIELDS}
        for name, stored_record, served_record_fields in (
                ('missing', None, {}),
                ('weapon with an older archive', {**record, 'archiveSha256': '1' * 64}, {}),
                ('armor with an older archive', {**armor_record, 'archiveSha256': '1' * 64}, ARMOR_MESH_TYPE_SERVED_FIELDS),
                ('weapon with inline limitations', {**record, 'limitations': ['moved to the archive']}, {}),
                ('armor with inline limitations', {**armor_record, 'limitations': ['moved to the archive']}, ARMOR_MESH_TYPE_SERVED_FIELDS),
                ('armor without its served field', record, ARMOR_MESH_TYPE_SERVED_FIELDS),
                ('armor with another served value', {**armor_record, 'armorMeshType': {'meshType': 1}}, ARMOR_MESH_TYPE_SERVED_FIELDS)):
            with self.subTest(name):
                self.assertFalse(stored_model_record_is_current(stored_record, archive_sha256, served_record_fields))

    def test_two_reads_of_the_archive_that_disagree_by_one_flipped_byte_raise_an_integrity_error_naming_the_archive(self):
        self.archive_path.write_bytes(converted_archive_bytes())
        for flipped_read_index in (0, 1):
            with self.subTest(flipped_read_index=flipped_read_index), self.reads_with_one_flipped_model_byte_at(flipped_read_index):
                with self.assertRaises(StorePayloadIntegrityError) as refusal:
                    converted_model_store_files_and_record(RECORD_ID, self.archive_path)
                self.assertNotIsInstance(refusal.exception, ValueError)
                self.assertIn(str(self.archive_path), str(refusal.exception))

    def test_the_archive_bytes_hash_differs_from_the_verified_sha256_names_both_hashes(self):
        archive = converted_archive_bytes()
        self.archive_path.write_bytes(archive)
        with self.reads_with_one_flipped_model_byte_at(0), \
                mock.patch.object(converted_model_store_files, 'verify_archive', return_value={'sha256': sha256_hex(archive)}):
            with self.assertRaises(StorePayloadIntegrityError) as refusal:
                converted_model_store_files_and_record(RECORD_ID, self.archive_path)
        self.assertEqual(str(refusal.exception), f'Archive {self.archive_path} read as SHA-256 {sha256_hex(with_one_flipped_model_byte(archive))} '
                                                 f'but verified as {sha256_hex(archive)}: payload changed in memory since verification')

    def test_a_bad_crc_of_model_glb_raises_an_integrity_error_naming_the_archive_and_not_a_bad_zip_file(self):
        self.archive_path.write_bytes(with_one_flipped_model_byte(converted_archive_bytes()))
        with self.assertRaises(StorePayloadIntegrityError) as refusal:
            converted_model_store_files_and_record(RECORD_ID, self.archive_path)
        self.assertIsInstance(refusal.exception.__cause__, zipfile.BadZipFile)
        self.assertEqual(str(refusal.exception), f'Archive {self.archive_path} is not a readable zip: Bad CRC-32 for file \'model.glb\'')

    def test_the_model_glb_is_read_from_the_archive_and_refused_when_it_differs_from_the_manifest_entry(self):
        self.assertEqual(archive_model_glb_bytes(self.archive_path, converted_archive_bytes()), MODEL_BYTES)
        with self.assertRaises(StorePayloadIntegrityError) as refusal:
            archive_model_glb_bytes(self.archive_path, archive_whose_manifest_pins_another_model_sha256())
        self.assertEqual(str(refusal.exception), f'Archive {self.archive_path} model.glb hashes to {sha256_hex(MODEL_BYTES)} where its manifest '
                                                 f'pins {"b" * 64}: payload changed in memory since verification')

    def test_a_stored_archive_is_read_by_its_pin_and_refused_when_its_bytes_differ_from_the_pinned_sha256(self):
        store_root = self.archive_path.parent
        archive = converted_archive_bytes()
        archive_sha256 = sha256_hex(archive)
        stored_path = store_root / archive_sha256 / 'asset.l2asset'
        stored_path.parent.mkdir()
        stored_path.write_bytes(archive)
        archive_pin = {'file': f'{archive_sha256}/asset.l2asset', 'sha256': archive_sha256}
        self.assertEqual(stored_archive_model_glb_bytes(store_root, archive_pin), MODEL_BYTES)
        stored_path.write_bytes(with_one_flipped_model_byte(archive))
        with self.assertRaises(StorePayloadIntegrityError) as refusal:
            stored_archive_model_glb_bytes(store_root, archive_pin)
        self.assertEqual(str(refusal.exception), f'Archive {stored_path} hashes to {sha256_hex(with_one_flipped_model_byte(archive))} '
                                                 f'where its record pins {archive_sha256}')


if __name__ == '__main__':
    unittest.main()
