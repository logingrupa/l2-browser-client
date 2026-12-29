import io
import json
from pathlib import Path
import zipfile

from native_assets import verify_archive
from native_store.catalog_writer import NATIVE_RESOURCE_PREFIX, StoreFileEntry, add_store_file_entry
from native_store.store_paths import confined_child_path
from native_store.verified_file_writes import StorePayloadIntegrityError, sha256_hex

MODEL_ARCHIVE_FILE_NAME = 'asset.l2asset'
ASSET_MANIFEST_FILE_NAME = 'asset.json'
PAYLOAD_CHANGED_IN_MEMORY = 'payload changed in memory since verification'
MODEL_RECORD_FIELD_NAMES = frozenset({'id', 'assetId', 'source', 'archive', 'archiveSha256', 'nativeSkinAdapter'})
MODEL_RECORD_CONTRACT_ASSET_MANIFEST_VERSION = 3


def unreadable_archive_error(archive_path, error):
    return StorePayloadIntegrityError(f'Archive {archive_path} is not a readable zip: {error}')


def verified_archive_sha256(archive_path):
    try:
        return verify_archive(archive_path)['sha256']
    except zipfile.BadZipFile as error:
        raise unreadable_archive_error(archive_path, error) from error


def read_archive_members(archive_path, archive_bytes, read_members):
    try:
        with zipfile.ZipFile(io.BytesIO(archive_bytes)) as archive:
            return read_members(archive)
    except zipfile.BadZipFile as error:
        raise unreadable_archive_error(archive_path, error) from error


def manifest_of_archive(archive):
    return json.loads(archive.read(ASSET_MANIFEST_FILE_NAME))


def manifest_and_model_of_archive(archive):
    manifest = manifest_of_archive(archive)
    return manifest, archive.read(manifest['model']['file'])


def archive_model_glb_bytes(archive_path, archive_bytes):
    manifest, model_bytes = read_archive_members(archive_path, archive_bytes, manifest_and_model_of_archive)
    model_file = manifest['model']['file']
    pinned_sha256 = next(entry['sha256'] for entry in manifest['files'] if entry['path'] == model_file)
    model_sha256 = sha256_hex(model_bytes)
    if model_sha256 != pinned_sha256:
        raise StorePayloadIntegrityError(f'Archive {archive_path} {model_file} hashes to {model_sha256} where its manifest pins {pinned_sha256}: '
                                         f'{PAYLOAD_CHANGED_IN_MEMORY}')
    return model_bytes


def stored_archive_model_glb_bytes(store_root, archive_pin):
    archive_path = confined_child_path(store_root, archive_pin['file'])
    archive_bytes = archive_path.read_bytes()
    archive_sha256 = sha256_hex(archive_bytes)
    if archive_sha256 != archive_pin['sha256']:
        raise StorePayloadIntegrityError(f'Archive {archive_path} hashes to {archive_sha256} where its record pins {archive_pin["sha256"]}')
    return archive_model_glb_bytes(archive_path, archive_bytes)


def converted_model_store_files_and_record(record_id, archive_path):
    archive_bytes = Path(archive_path).read_bytes()
    archive_sha256 = sha256_hex(archive_bytes)
    verified_sha256 = verified_archive_sha256(archive_path)
    if archive_sha256 != verified_sha256:
        raise StorePayloadIntegrityError(f'Archive {archive_path} read as SHA-256 {archive_sha256} but verified as {verified_sha256}: '
                                         f'{PAYLOAD_CHANGED_IN_MEMORY}')
    manifest = read_archive_members(archive_path, archive_bytes, manifest_of_archive)
    files = {}
    add_store_file_entry(files, StoreFileEntry(f'{archive_sha256}/{MODEL_ARCHIVE_FILE_NAME}', archive_bytes, archive_sha256))
    record = {'id': record_id, 'assetId': manifest['id'], 'source': manifest['source'],
              'archive': f'{NATIVE_RESOURCE_PREFIX}{archive_sha256}/{MODEL_ARCHIVE_FILE_NAME}', 'archiveSha256': archive_sha256,
              'nativeSkinAdapter': manifest['model'].get('nativeSkinAdapter')}
    return files, record


def stored_model_record_is_current(stored_record, sealed_archive_sha256, served_record_fields):
    return (stored_record is not None and stored_record.keys() == MODEL_RECORD_FIELD_NAMES | served_record_fields.keys()
            and stored_record['archiveSha256'] == sealed_archive_sha256
            and all(stored_record[field] == value for field, value in served_record_fields.items()))
