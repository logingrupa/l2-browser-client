from pathlib import Path
import posixpath
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

import argparse
import hashlib
import json
import re
from typing import NamedTuple

from hash_reference_client_tree import canonical_json_bytes as compact_canonical_json_bytes
from native_store.canonical_json import canonical_json_bytes
from native_store.catalog_writer import bundle_folder_of, pinned_file_references
from native_store.glb_container import GlbContainerError, glb_document_and_binary
from native_store.verified_file_writes import CatalogWriteError
from world.committed_world_data import REPOSITORY_ROOT, require_committed_destination, write_committed_world_bytes

WORLD_ORACLE_RELATIVE_PATH = 'recipes/world/oracle/20_20/expected.json'
WORLD_ORACLE_SCHEMA_VERSION = 2
ORACLE_TILE_ID = '20_20'
DEFAULT_STORE_ROOT = REPOSITORY_ROOT / 'public' / 'l2'
TILES_SLICE_NAME = 'tiles'
ENVIRONMENT_RECORD_ID = 'interlude'
ENVIRONMENTS_SLICE_NAME = 'environments'
SHARED_SKY_RECORD_ID = 'skylevel'
SKIES_SLICE_NAME = 'skies'
MOVERS_RESOURCE_KIND = 'movers'
WORLD_AUDIO_RESOURCE_KIND = 'world-audio'
STORE_URL_PREFIX = '/l2/'
CATALOG_FILE_NAME = 'catalog.json'
MANIFEST_FILE_NAME = 'manifest.json'
MAXIMUM_STORE_FILE_BYTES = 32 * 1024 * 1024
SHA256_TEXT_PATTERN = re.compile(r'[0-9a-f]{64}')
LONG_ENCODED_RUN_PATTERN = re.compile(r'[A-Za-z0-9+/=]{65,}')
ORACLE_FIELDS = frozenset({'schemaVersion', 'catalogSha256', 'tile', 'sky', 'environment', 'movers', 'worldAudio'})
TILE_FIELDS = frozenset({'id', 'sourceMapSha256', 'chunks'})
TILE_CHUNK_FIELDS = frozenset({'chunkId', 'placementCount', 'placementsCanonicalSha256', 'bsp'})
TILE_CHUNK_BSP_FIELDS = frozenset({'nodeCount', 'nodesCanonicalSha256'})
MOVERS_FIELDS = frozenset({'manifestSha256', 'sourceMapSha256', 'moverIds', 'modelIds'})
PINNED_MANIFEST_FIELDS = frozenset({'kind', 'manifestSha256', 'manifestBytes', 'pinnedFileCount', 'pinnedFileBytes'})


class WorldOracleError(ValueError):
    pass


class TileChunkContents(NamedTuple):
    chunk_id: str
    placements: list
    bsp_node_indices: list | None


def read_bounded_store_bytes(store_root, relative_path):
    store_root = Path(store_root).resolve()
    path = (store_root / relative_path).resolve()
    if not path.is_relative_to(store_root):
        raise WorldOracleError(f'store path escapes the store root: {relative_path}')
    if not path.is_file():
        raise WorldOracleError(f'store file is missing: {relative_path}')
    with open(path, 'rb') as stream:
        payload = stream.read(MAXIMUM_STORE_FILE_BYTES + 1)
    if len(payload) > MAXIMUM_STORE_FILE_BYTES:
        raise WorldOracleError(f'store file exceeds {MAXIMUM_STORE_FILE_BYTES} bytes: {relative_path}')
    return payload


def sha256_hex(payload):
    return hashlib.sha256(payload).hexdigest()


def canonical_sha256(value):
    return sha256_hex(compact_canonical_json_bytes(value))


def decode_json_object(payload, relative_path):
    try:
        document = json.loads(payload.decode('utf-8'))
    except ValueError as error:
        raise WorldOracleError(f'store file is not JSON: {relative_path}: {error}') from error
    if not isinstance(document, dict):
        raise WorldOracleError(f'store file is not a JSON object: {relative_path}')
    return document


def read_pinned_bytes(store_root, relative_path, expected_sha256, expected_bytes=None):
    payload = read_bounded_store_bytes(store_root, relative_path)
    if sha256_hex(payload) != expected_sha256:
        raise WorldOracleError(f'{relative_path} hashes to {sha256_hex(payload)}, not the pinned {expected_sha256}')
    if expected_bytes is not None and len(payload) != expected_bytes:
        raise WorldOracleError(f'{relative_path} holds {len(payload)} bytes, not the pinned {expected_bytes}')
    return payload


def read_pinned_json(store_root, relative_path, expected_sha256, expected_bytes=None):
    return decode_json_object(read_pinned_bytes(store_root, relative_path, expected_sha256, expected_bytes), relative_path)


def store_relative_path(store_url):
    if not (isinstance(store_url, str) and store_url.startswith(STORE_URL_PREFIX)):
        raise WorldOracleError(f'store manifest path must start with {STORE_URL_PREFIX}: {store_url!r}')
    return store_url[len(STORE_URL_PREFIX):]


def catalog_record(catalog, slice_name, record_id):
    records = [record for record in catalog.get(slice_name, []) if isinstance(record, dict) and record.get('id') == record_id]
    if len(records) != 1:
        raise WorldOracleError(f'catalog {slice_name} must hold exactly one {record_id} record, found {len(records)}')
    return records[0]


def has_catalog_record(catalog, slice_name, record_id):
    return any(isinstance(record, dict) and record.get('id') == record_id for record in catalog.get(slice_name, []))


def record_id(record):
    return record['id']


def read_store_catalog(store_root):
    payload = read_bounded_store_bytes(store_root, CATALOG_FILE_NAME)
    return payload, decode_json_object(payload, CATALOG_FILE_NAME)


def oracle_tile_manifest(store_root, catalog):
    record = catalog_record(catalog, TILES_SLICE_NAME, ORACLE_TILE_ID)
    return read_pinned_json(store_root, store_relative_path(record['manifest']), record['manifestSha256'], record['manifestBytes'])


def tile_chunk_placements(chunk_manifest):
    return sorted(({'id': placement['id'], 'modelId': placement['modelId'], 'sourceMesh': placement['sourceMesh'], 'matrix': placement['matrix']}
                   for model in chunk_manifest['models'] for placement in model['placements']), key=record_id)


def chunk_bsp_node_indices(store_root, bsp):
    if bsp is None:
        return None
    relative_path = store_relative_path(bsp['resource'])
    try:
        document, _ = glb_document_and_binary(read_pinned_bytes(store_root, relative_path, bsp['sha256']))
    except GlbContainerError as error:
        raise WorldOracleError(f'chunk BSP {relative_path} is not a GLB container: {error}') from error
    return sorted({node_range['node'] for node_range in document['extras']['nativeBspNodeRanges']})


def read_tile_chunk_contents(store_root, tile):
    contents = []
    for chunk in tile['chunks']:
        manifest = read_pinned_json(store_root, store_relative_path(chunk['manifest']), chunk['manifestSha256'], chunk['manifestBytes'])
        contents.append(TileChunkContents(chunk['chunkId'], tile_chunk_placements(manifest), chunk_bsp_node_indices(store_root, manifest['bsp'])))
    return sorted(contents, key=lambda content: content.chunk_id)


def require_oracle_fields(read_oracle_part):
    try:
        return read_oracle_part()
    except (KeyError, TypeError) as error:
        raise WorldOracleError(f'store manifest is missing a field the oracle needs: {error!r}') from error


def read_from_oracle_tile(store_root, read_tile_part):
    _, catalog = read_store_catalog(store_root)
    return require_oracle_fields(lambda: read_tile_part(store_root, oracle_tile_manifest(store_root, catalog)))


def tile_chunk_oracle(content):
    bsp = None if content.bsp_node_indices is None else {'nodeCount': len(content.bsp_node_indices),
                                                          'nodesCanonicalSha256': canonical_sha256(content.bsp_node_indices)}
    return {'chunkId': content.chunk_id, 'placementCount': len(content.placements), 'placementsCanonicalSha256': canonical_sha256(content.placements),
            'bsp': bsp}


def tile_chunk_oracles(contents):
    return [tile_chunk_oracle(content) for content in contents]


def tile_oracle(store_root, tile):
    return {'id': tile['tileId'], 'sourceMapSha256': tile['sourceSha256'], 'chunks': tile_chunk_oracles(read_tile_chunk_contents(store_root, tile))}


ABSENT_SKY_ORACLE = {'manifestSha256': None, 'sourceId': None, 'files': []}
ABSENT_ENVIRONMENT_ORACLE = {'manifestSha256': None, 'files': []}


def sky_oracle(store_root, catalog):
    if not has_catalog_record(catalog, SKIES_SLICE_NAME, SHARED_SKY_RECORD_ID):
        return ABSENT_SKY_ORACLE
    record = catalog_record(catalog, SKIES_SLICE_NAME, SHARED_SKY_RECORD_ID)
    manifest = read_pinned_json(store_root, store_relative_path(record['manifest']), record['manifestSha256'])
    return {'manifestSha256': record['manifestSha256'], 'sourceId': manifest['id'],
            'files': [{'path': path, 'sha256': manifest['files'][path]['sha256'], 'bytes': manifest['files'][path]['bytes']}
                      for path in sorted(manifest['files'])]}


def environment_oracle(store_root, catalog):
    if not has_catalog_record(catalog, ENVIRONMENTS_SLICE_NAME, ENVIRONMENT_RECORD_ID):
        return ABSENT_ENVIRONMENT_ORACLE
    record = catalog_record(catalog, ENVIRONMENTS_SLICE_NAME, ENVIRONMENT_RECORD_ID)
    manifest_relative_path = store_relative_path(record['manifest'])
    manifest = read_pinned_json(store_root, manifest_relative_path, record['manifestSha256'])
    listed_files = [manifest['conversionManifest'], manifest['tables']]
    read_pinned_json(store_root, posixpath.join(posixpath.dirname(manifest_relative_path), manifest['conversionManifest']['file']),
                     manifest['conversionManifest']['sha256'])
    files = [{'path': MANIFEST_FILE_NAME, 'sha256': record['manifestSha256'], 'bytes': record['manifestBytes']}]
    files.extend({'path': listed['file'], 'sha256': listed['sha256'], 'bytes': listed['bytes']} for listed in listed_files)
    return {'manifestSha256': record['manifestSha256'], 'files': sorted(files, key=lambda file: file['path'])}


def tile_resources(tile, kind):
    return [resource for resource in tile['resources'] if resource['kind'] == kind]


def read_tile_resource(store_root, resource):
    relative_path = store_relative_path(resource['manifest'])
    return relative_path, read_pinned_json(store_root, relative_path, resource['manifestSha256'], resource['manifestBytes'])


def tile_movers_resource(tile):
    resources = tile_resources(tile, MOVERS_RESOURCE_KIND)
    if len(resources) != 1:
        raise WorldOracleError(f'tile {tile["tileId"]} must list exactly one {MOVERS_RESOURCE_KIND} resource, found {len(resources)}')
    return resources[0]


def read_tile_movers(store_root, tile):
    resource = tile_movers_resource(tile)
    _, manifest = read_tile_resource(store_root, resource)
    return resource['manifestSha256'], manifest


def movers_oracle(store_root, tile):
    manifest_sha256, manifest = read_tile_movers(store_root, tile)
    return {'manifestSha256': manifest_sha256, 'sourceMapSha256': manifest['sourceMap']['sha256'],
            'moverIds': sorted(mover['id'] for mover in manifest['movers']), 'modelIds': sorted(model['id'] for model in manifest['models'])}


def unique_pinned_files(manifest, label, manifest_relative_path):
    bundle_folder = bundle_folder_of(manifest_relative_path)
    try:
        references = pinned_file_references(manifest, f'{label} manifest', bundle_folder)
    except CatalogWriteError as error:
        raise WorldOracleError(f'{label} manifest pins are invalid: {error}') from error
    pinned_files = {}
    for reference in references:
        if reference.bundle_folder != bundle_folder:
            raise WorldOracleError(f'{label} manifest pins {reference.relative} outside its bundle folder {bundle_folder}')
        if reference.byte_length is None:
            raise WorldOracleError(f'{label} manifest pins {reference.relative} without a byte length')
        known = pinned_files.setdefault(reference.relative, reference)
        if (known.sha256, known.byte_length) != (reference.sha256, reference.byte_length):
            raise WorldOracleError(f'{label} manifest pins {reference.relative} twice with different SHA-256 values or byte lengths')
    return pinned_files


def pinned_manifest_oracle(store_root, resource):
    relative_path, manifest = read_tile_resource(store_root, resource)
    pinned_files = unique_pinned_files(manifest, manifest['kind'], relative_path)
    return {'kind': manifest['kind'], 'manifestSha256': resource['manifestSha256'], 'manifestBytes': resource['manifestBytes'],
            'pinnedFileCount': len(pinned_files), 'pinnedFileBytes': sum(reference.byte_length for reference in pinned_files.values())}


def world_audio_oracles(store_root, tile):
    return sorted((pinned_manifest_oracle(store_root, resource) for resource in tile_resources(tile, WORLD_AUDIO_RESOURCE_KIND)),
                  key=lambda record: record['kind'])


def world_oracle_of_catalog(store_root, catalog_payload, catalog):
    tile = oracle_tile_manifest(store_root, catalog)
    return {'schemaVersion': WORLD_ORACLE_SCHEMA_VERSION, 'catalogSha256': sha256_hex(catalog_payload), 'tile': tile_oracle(store_root, tile),
            'sky': sky_oracle(store_root, catalog), 'environment': environment_oracle(store_root, catalog),
            'movers': movers_oracle(store_root, tile), 'worldAudio': world_audio_oracles(store_root, tile)}


def freeze_world_oracle(store_root):
    catalog_payload, catalog = read_store_catalog(store_root)
    return validate_world_oracle(require_oracle_fields(lambda: world_oracle_of_catalog(store_root, catalog_payload, catalog)))


def is_hash_field(field_name):
    return field_name == 'sha256' or field_name.endswith('Sha256')


def require_no_encoded_payload(value, field_name):
    if isinstance(value, dict):
        for key, item in value.items():
            require_no_encoded_payload(item, key)
    elif isinstance(value, list):
        for item in value:
            require_no_encoded_payload(item, field_name)
    elif isinstance(value, str):
        if is_hash_field(field_name):
            if not SHA256_TEXT_PATTERN.fullmatch(value):
                raise WorldOracleError(f'oracle field {field_name} must be 64 lowercase hex characters: {value!r}')
        elif LONG_ENCODED_RUN_PATTERN.search(value):
            raise WorldOracleError(f'oracle field {field_name} holds an encoded run longer than 64 characters')


def require_sorted_unique(items, description):
    if items != sorted(set(items)):
        raise WorldOracleError(f'oracle {description} must be sorted with no repeats')


def require_exact_fields(value, fields, description):
    if not (isinstance(value, dict) and set(value) == fields):
        raise WorldOracleError(f'world oracle {description} must hold exactly {", ".join(sorted(fields))}')


def validate_tile_oracle(tile):
    require_exact_fields(tile, TILE_FIELDS, 'tile')
    if not isinstance(tile['chunks'], list):
        raise WorldOracleError('world oracle tile chunks must be a list')
    for chunk in tile['chunks']:
        require_exact_fields(chunk, TILE_CHUNK_FIELDS, 'tile chunks')
        if chunk['bsp'] is not None:
            require_exact_fields(chunk['bsp'], TILE_CHUNK_BSP_FIELDS, 'tile chunk bsp')
    require_sorted_unique([chunk['chunkId'] for chunk in tile['chunks']], 'tile chunk ids')


def validate_world_oracle(oracle):
    if not (isinstance(oracle, dict) and set(oracle) == ORACLE_FIELDS and oracle['schemaVersion'] == WORLD_ORACLE_SCHEMA_VERSION):
        raise WorldOracleError(f'world oracle must be schemaVersion {WORLD_ORACLE_SCHEMA_VERSION} with exactly {", ".join(sorted(ORACLE_FIELDS))}')
    validate_tile_oracle(oracle['tile'])
    require_exact_fields(oracle['movers'], MOVERS_FIELDS, 'movers')
    records = oracle['worldAudio']
    if not (isinstance(records, list) and all(isinstance(record, dict) and set(record) == PINNED_MANIFEST_FIELDS for record in records)):
        raise WorldOracleError(f'world oracle worldAudio records must hold exactly {", ".join(sorted(PINNED_MANIFEST_FIELDS))}')
    for description, items in (('worldAudio kinds', [record['kind'] for record in records]),
                               ('sky files', [file['path'] for file in oracle['sky']['files']]),
                               ('environment files', [file['path'] for file in oracle['environment']['files']]),
                               ('mover ids', oracle['movers']['moverIds']), ('mover model ids', oracle['movers']['modelIds'])):
        require_sorted_unique(items, description)
    require_no_encoded_payload(oracle, 'oracle')
    return oracle


def world_oracle_bytes(oracle):
    return canonical_json_bytes(validate_world_oracle(oracle))


def world_oracle_summary(oracle):
    chunks = oracle['tile']['chunks']
    return {'output': WORLD_ORACLE_RELATIVE_PATH, 'catalogSha256': oracle['catalogSha256'], 'tile': oracle['tile']['id'], 'chunks': len(chunks),
            'placements': sum(chunk['placementCount'] for chunk in chunks),
            'bspNodes': sum(chunk['bsp']['nodeCount'] for chunk in chunks if chunk['bsp'] is not None),
            'skyManifestSha256': oracle['sky']['manifestSha256'], 'skyFiles': len(oracle['sky']['files']),
            'environmentManifestSha256': oracle['environment']['manifestSha256'], 'moversManifestSha256': oracle['movers']['manifestSha256'],
            'movers': len(oracle['movers']['moverIds']), 'moverModels': len(oracle['movers']['modelIds']),
            'worldAudioRecords': len(oracle['worldAudio']), 'worldAudioPinnedFiles': sum(record['pinnedFileCount'] for record in oracle['worldAudio'])}


def main(argv=None):
    parser = argparse.ArgumentParser(description='Freeze the 20_20 world oracle from the tile route of a native store root, read only, into the committed recipe.')
    parser.add_argument('--store-root', type=Path, default=DEFAULT_STORE_ROOT)
    arguments = parser.parse_args(argv)
    try:
        require_committed_destination(WORLD_ORACLE_RELATIVE_PATH)
        oracle = freeze_world_oracle(arguments.store_root)
        write_committed_world_bytes(WORLD_ORACLE_RELATIVE_PATH, world_oracle_bytes(oracle))
    except (OSError, ValueError) as error:
        print(f'World oracle freeze failed: {error}', file=sys.stderr)
        return 1
    print(json.dumps(world_oracle_summary(oracle), indent=1))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
