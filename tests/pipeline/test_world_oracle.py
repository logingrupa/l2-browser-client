import copy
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
from support import served_tile_oracle
from world import freeze_world_oracle as world_oracle
from world.committed_world_data import CommittedWorldDataError, require_committed_destination
from world.freeze_world_oracle import (ORACLE_TILE_ID, WORLD_ORACLE_RELATIVE_PATH, WorldOracleError, canonical_sha256, freeze_world_oracle,
                                       read_from_oracle_tile, read_tile_chunk_contents, read_tile_movers, tile_chunk_oracles, validate_world_oracle,
                                       world_oracle_bytes)

SHARED_STORE_ROOT = ROOT / 'public' / 'l2'
COMMITTED_ORACLE_PATH = ROOT / WORLD_ORACLE_RELATIVE_PATH
IDENTITY_MATRIX = [1.0, 0.0, 0.0, 0, 0.0, 1.0, 0.0, 0, 0.0, 0.0, 1.0, 0, 1.5, -2.25, 3.0, 1]
SYNTHETIC_SKY_SOURCE_ID = 'interlude:skylevel.Model1.SkyZoneInfo0'
GLB_MAGIC_WORD = 0x46546C67
GLB_HEADER_AND_JSON_CHUNK_HEADER_BYTES = 20


def json_payload(document):
    return json.dumps(document, indent=1).encode('utf-8')


def sha256_hex(payload):
    return hashlib.sha256(payload).hexdigest()


def fake_hash(label):
    return sha256_hex(label.encode('utf-8'))


def resource(file_name, label, size=10):
    return {'file': file_name, 'sha256': fake_hash(label), 'bytes': size}


def synthetic_bsp_glb(nodes):
    text = json.dumps({'asset': {'version': '2.0'}, 'extras': {'nativeBspNodeRanges': [{'node': node, 'primitive': 0, 'firstIndex': 0, 'indexCount': 3}
                                                                                       for node in nodes]}}).encode('ascii')
    text += b' ' * (-len(text) % 4)
    return struct.pack('<III', GLB_MAGIC_WORD, 2, GLB_HEADER_AND_JSON_CHUNK_HEADER_BYTES + len(text)) + struct.pack('<I4s', len(text), b'JSON') + text


def synthetic_placement(identifier, model_id):
    return {'id': identifier, 'modelId': model_id, 'sourceMesh': model_id.split(':', 1)[1], 'matrix': IDENTITY_MATRIX, 'exportIndex': 1}


class SyntheticOracleStore:
    def __init__(self, test_case):
        temporary_directory = tempfile.TemporaryDirectory()
        test_case.addCleanup(temporary_directory.cleanup)
        self.folder = Path(temporary_directory.name)
        self.root = self.folder / 'l2'
        self.chunk_manifests = {
            'chunk-1-0': {'models': [{'id': 'interlude:pkg.Zeta', 'placements': [synthetic_placement('interlude:99_99.StaticMeshActor9', 'interlude:pkg.Zeta')]},
                                     {'id': 'interlude:pkg.Alpha', 'placements': [synthetic_placement('interlude:99_99.StaticMeshActor1', 'interlude:pkg.Alpha')]}],
                          'bsp': self.write_bsp([12, 4, 12])},
            'chunk-0-0': {'models': [], 'bsp': None}}
        sky_manifest = {'id': SYNTHETIC_SKY_SOURCE_ID, 'files': {'sky.json': {'sha256': fake_hash('sky-json'), 'bytes': 4},
                                                                 'sky.glb': {'sha256': fake_hash('sky-glb'), 'bytes': 8}}}
        self.sky_payload = json_payload(sky_manifest)
        self.write(f'skies/{sha256_hex(self.sky_payload)}/manifest.json', self.sky_payload)
        self.sky_record = {'id': 'skylevel', 'manifest': f'/l2/skies/{sha256_hex(self.sky_payload)}/manifest.json',
                           'manifestSha256': sha256_hex(self.sky_payload), 'manifestBytes': len(self.sky_payload)}
        conversion_payload = json_payload({'kind': 'synthetic-environment-conversion'})
        environment_manifest_payload = json_payload({
            'conversionManifest': {'file': 'conversion-manifest.json', 'sha256': sha256_hex(conversion_payload), 'bytes': len(conversion_payload)},
            'tables': resource('time-tables.json', 'tables')})
        self.environment_manifest_sha256 = sha256_hex(environment_manifest_payload)
        environment_folder = f'environments/{self.environment_manifest_sha256}'
        self.write(f'{environment_folder}/conversion-manifest.json', conversion_payload)
        self.write(f'{environment_folder}/manifest.json', environment_manifest_payload)
        self.environment_record = {'id': 'interlude', 'manifest': f'/l2/{environment_folder}/manifest.json',
                                   'manifestSha256': self.environment_manifest_sha256, 'manifestBytes': len(environment_manifest_payload)}
        self.movers_resources = [self.write_resource('movers', 'movers', 'tile-movers.json', {
            'kind': 'native-tile-movers', 'sourceMap': {'path': 'maps/99_99.unr', 'sha256': fake_hash('map')},
            'movers': [{'id': 'interlude:99_99.Mover2'}, {'id': 'interlude:99_99.Mover1'}], 'models': [{'id': 'interlude:pkg.Door'}]})]
        self.world_audio_manifests = {
            'native-map-music': {'kind': 'native-map-music', 'tracks': [{'file': 'music/a.ogg', 'sha256': fake_hash('a'), 'bytes': 100}]},
            'native-map-ambience': {'kind': 'native-map-ambience',
                                    'emitters': [{'sound': {'file': 'sounds/wind.wav', 'sha256': fake_hash('wind'), 'bytes': 40}},
                                                 {'sound': {'file': 'sounds/wind.wav', 'sha256': fake_hash('wind'), 'bytes': 40}},
                                                 {'sound': {'file': 'sounds/bird.wav', 'sha256': fake_hash('bird'), 'bytes': 25}}]}}
        self.world_audio_bytes = {}
        self.write_catalog()

    def write(self, relative_path, payload):
        path = self.root / relative_path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(payload)

    def write_bsp(self, nodes):
        glb = synthetic_bsp_glb(nodes)
        self.write(f'maps/{sha256_hex(glb)}/native-tile-chunk-bsp/bsp.glb', glb)
        return {'resource': f'/l2/maps/{sha256_hex(glb)}/native-tile-chunk-bsp/bsp.glb', 'sha256': sha256_hex(glb)}

    def write_resource(self, kind, folder, file_name, manifest, manifest_bytes=None):
        payload = json_payload(manifest)
        manifest_sha256 = sha256_hex(payload)
        self.write(f'{folder}/{manifest_sha256}/{file_name}', payload)
        return {'kind': kind, 'manifest': f'/l2/{folder}/{manifest_sha256}/{file_name}', 'manifestSha256': manifest_sha256,
                'manifestBytes': len(payload) if manifest_bytes is None else manifest_bytes}

    def write_chunk(self, chunk_id, manifest):
        payload = json_payload({'kind': 'native-tile-chunk-runtime', 'tileId': ORACLE_TILE_ID, 'chunkId': chunk_id, **manifest})
        self.write(f'maps/{sha256_hex(payload)}/native-tile-chunk/manifest.json', payload)
        return {'chunkId': chunk_id, 'manifest': f'/l2/maps/{sha256_hex(payload)}/native-tile-chunk/manifest.json', 'manifestSha256': sha256_hex(payload),
                'manifestBytes': len(payload)}

    def write_catalog(self):
        world_audio = [self.write_resource('world-audio', 'world-audio', 'manifest.json', manifest, self.world_audio_bytes.get(kind))
                       for kind, manifest in self.world_audio_manifests.items()]
        self.chunk_records = [self.write_chunk(chunk_id, manifest) for chunk_id, manifest in self.chunk_manifests.items()]
        tile_payload = json_payload({'kind': 'native-tile-runtime', 'tileId': ORACLE_TILE_ID, 'sourceSha256': fake_hash('map'), 'chunks': self.chunk_records,
                                     'resources': [*self.movers_resources, *world_audio]})
        self.tile_record = {'id': ORACLE_TILE_ID, 'manifest': f'/l2/tiles/{sha256_hex(tile_payload)}/tile.json', 'manifestSha256': sha256_hex(tile_payload),
                            'manifestBytes': len(tile_payload)}
        self.write(f'tiles/{sha256_hex(tile_payload)}/tile.json', tile_payload)
        catalog = {'tiles': [self.tile_record], 'environments': [self.environment_record], 'skies': [self.sky_record]}
        self.write('catalog.json', json_payload(catalog))


class SyntheticWorldOracleTests(unittest.TestCase):
    def setUp(self):
        self.store = SyntheticOracleStore(self)

    def test_the_freeze_digests_each_tile_chunk_sorted_by_chunk_id(self):
        oracle = freeze_world_oracle(self.store.root)
        self.assertEqual(oracle['catalogSha256'], sha256_hex((self.store.root / 'catalog.json').read_bytes()))
        self.assertEqual((oracle['tile']['id'], oracle['tile']['sourceMapSha256']), (ORACLE_TILE_ID, fake_hash('map')))
        placements = [{'id': 'interlude:99_99.StaticMeshActor1', 'modelId': 'interlude:pkg.Alpha', 'sourceMesh': 'pkg.Alpha', 'matrix': IDENTITY_MATRIX},
                      {'id': 'interlude:99_99.StaticMeshActor9', 'modelId': 'interlude:pkg.Zeta', 'sourceMesh': 'pkg.Zeta', 'matrix': IDENTITY_MATRIX}]
        self.assertEqual(oracle['tile']['chunks'], [
            {'chunkId': 'chunk-0-0', 'placementCount': 0, 'placementsCanonicalSha256': canonical_sha256([]), 'bsp': None},
            {'chunkId': 'chunk-1-0', 'placementCount': 2, 'placementsCanonicalSha256': canonical_sha256(placements),
             'bsp': {'nodeCount': 2, 'nodesCanonicalSha256': canonical_sha256([4, 12])}}])
        self.assertEqual((oracle['sky']['sourceId'], [file['path'] for file in oracle['sky']['files']]), (SYNTHETIC_SKY_SOURCE_ID, ['sky.glb', 'sky.json']))
        self.assertEqual([file['path'] for file in oracle['environment']['files']], ['conversion-manifest.json', 'manifest.json', 'time-tables.json'])
        self.assertEqual(oracle['environment']['manifestSha256'], self.store.environment_manifest_sha256)
        self.assertEqual(oracle['movers'], {'manifestSha256': self.store.movers_resources[0]['manifestSha256'], 'sourceMapSha256': fake_hash('map'),
                                            'moverIds': ['interlude:99_99.Mover1', 'interlude:99_99.Mover2'], 'modelIds': ['interlude:pkg.Door']})

    def test_the_tile_readers_give_the_chunk_contents_and_movers_the_freeze_pins(self):
        contents = read_from_oracle_tile(self.store.root, read_tile_chunk_contents)
        self.assertEqual([(content.chunk_id, content.bsp_node_indices) for content in contents], [('chunk-0-0', None), ('chunk-1-0', [4, 12])])
        oracle = freeze_world_oracle(self.store.root)
        self.assertEqual(tile_chunk_oracles(contents), oracle['tile']['chunks'])
        manifest_sha256, manifest = read_from_oracle_tile(self.store.root, read_tile_movers)
        self.assertEqual((manifest_sha256, manifest['kind']), (oracle['movers']['manifestSha256'], 'native-tile-movers'))

    def test_a_tile_manifest_missing_a_field_the_readers_need_is_refused(self):
        self.store.chunk_manifests['chunk-0-0'] = {'bsp': None}
        self.store.write_catalog()
        with self.assertRaisesRegex(WorldOracleError, "missing a field the oracle needs: KeyError\\('models'\\)"):
            read_from_oracle_tile(self.store.root, read_tile_chunk_contents)

    def test_served_tile_chunks_that_differ_from_the_frozen_oracle_fail_and_name_the_re_freeze(self):
        frozen = freeze_world_oracle(self.store.root)
        drifted = copy.deepcopy(frozen)
        drifted['tile']['chunks'][1]['placementCount'] += 1
        with patch.object(served_tile_oracle, 'DEFAULT_STORE_ROOT', self.store.root):
            with patch.object(served_tile_oracle, 'committed_world_oracle', return_value=frozen):
                self.assertEqual([content.chunk_id for content in served_tile_oracle.served_tile_chunks_frozen_in_the_oracle(self)], ['chunk-0-0', 'chunk-1-0'])
            with patch.object(served_tile_oracle, 'committed_world_oracle', return_value=drifted):
                with self.assertRaisesRegex(AssertionError, 'differ from the frozen world oracle; re-freeze it'):
                    served_tile_oracle.served_tile_chunks_frozen_in_the_oracle(self)

    def test_the_freeze_counts_world_audio_pins_sorted_by_kind(self):
        oracle = freeze_world_oracle(self.store.root)
        self.assertEqual([(record['kind'], record['pinnedFileCount'], record['pinnedFileBytes']) for record in oracle['worldAudio']],
                         [('native-map-ambience', 2, 65), ('native-map-music', 1, 100)])
        music_payload = json_payload(self.store.world_audio_manifests['native-map-music'])
        self.assertEqual((oracle['worldAudio'][1]['manifestSha256'], oracle['worldAudio'][1]['manifestBytes']), (sha256_hex(music_payload), len(music_payload)))

    def test_a_catalog_without_the_shared_sky_record_freezes_an_absent_sky(self):
        self.store.sky_record = {**self.store.sky_record, 'id': 'other'}
        self.store.write_catalog()
        self.assertEqual(freeze_world_oracle(self.store.root)['sky'], {'manifestSha256': None, 'sourceId': None, 'files': []})

    def test_a_catalog_without_the_environments_record_freezes_an_absent_environment(self):
        self.store.environment_record = {**self.store.environment_record, 'id': 'other'}
        self.store.write_catalog()
        self.assertEqual(freeze_world_oracle(self.store.root)['environment'], {'manifestSha256': None, 'files': []})

    def test_a_catalog_without_the_oracle_tile_is_refused(self):
        self.store.tile_record['id'] = '99_99'
        self.store.write('catalog.json', json_payload({'tiles': [self.store.tile_record], 'skies': [self.store.sky_record]}))
        with self.assertRaisesRegex(WorldOracleError, 'exactly one 20_20 record, found 0'):
            freeze_world_oracle(self.store.root)

    def test_an_environments_record_whose_manifest_differs_from_its_pin_is_refused(self):
        self.store.write(self.store.environment_record['manifest'][len('/l2/'):], json_payload({'tables': []}))
        with self.assertRaisesRegex(WorldOracleError, 'not the pinned'):
            freeze_world_oracle(self.store.root)

    def test_a_chunk_manifest_that_does_not_hash_to_the_tile_pin_is_refused(self):
        self.store.write(self.store.chunk_records[0]['manifest'][len('/l2/'):], json_payload({'models': [], 'bsp': None}))
        with self.assertRaisesRegex(WorldOracleError, 'not the pinned'):
            freeze_world_oracle(self.store.root)

    def test_a_chunk_bsp_that_differs_from_its_pin_or_is_not_a_glb_is_refused(self):
        bsp = self.store.chunk_manifests['chunk-1-0']['bsp']
        self.store.write(bsp['resource'][len('/l2/'):], synthetic_bsp_glb([5]))
        with self.assertRaisesRegex(WorldOracleError, 'not the pinned'):
            freeze_world_oracle(self.store.root)
        self.store.write('maps/broken/native-tile-chunk-bsp/bsp.glb', b'not a glb')
        self.store.chunk_manifests['chunk-1-0']['bsp'] = {'resource': '/l2/maps/broken/native-tile-chunk-bsp/bsp.glb', 'sha256': sha256_hex(b'not a glb')}
        self.store.write_catalog()
        with self.assertRaisesRegex(WorldOracleError, 'is not a GLB container'):
            freeze_world_oracle(self.store.root)

    def test_a_tile_without_exactly_one_movers_resource_is_refused(self):
        self.store.movers_resources = self.store.movers_resources * 2
        self.store.write_catalog()
        with self.assertRaisesRegex(WorldOracleError, 'exactly one movers resource, found 2'):
            freeze_world_oracle(self.store.root)

    def test_a_world_audio_manifest_whose_length_differs_from_the_tile_pin_is_refused(self):
        self.store.world_audio_bytes['native-map-music'] = 1
        self.store.write_catalog()
        with self.assertRaisesRegex(WorldOracleError, 'not the pinned 1'):
            freeze_world_oracle(self.store.root)

    def test_pins_named_twice_with_two_hashes_without_a_length_or_outside_the_bundle_are_refused(self):
        for sounds, message in (
                ([{'file': 'a.wav', 'sha256': fake_hash('one'), 'bytes': 1}, {'file': 'a.wav', 'sha256': fake_hash('two'), 'bytes': 1}], 'twice with different'),
                ([{'file': 'a.wav', 'sha256': fake_hash('one')}], 'without a byte length'),
                ([{'resource': '/l2/elsewhere/a.wav', 'sha256': fake_hash('one')}], 'outside its bundle folder')):
            with self.subTest(message=message):
                self.store.world_audio_manifests['native-map-ambience'] = {'kind': 'native-map-ambience', 'sounds': sounds}
                self.store.write_catalog()
                with self.assertRaisesRegex(WorldOracleError, message):
                    freeze_world_oracle(self.store.root)

    def test_an_oracle_missing_a_field_or_holding_an_extra_record_field_is_refused(self):
        oracle = freeze_world_oracle(self.store.root)
        for field_name in ('tile', 'worldAudio', 'movers'):
            with self.subTest(missing=field_name):
                tampered = copy.deepcopy(oracle)
                del tampered[field_name]
                with self.assertRaisesRegex(WorldOracleError, 'exactly'):
                    validate_world_oracle(tampered)
        for container_path, message in ((('worldAudio', 0), 'records must hold exactly'), (('tile', 'chunks', 0), 'tile chunks must hold exactly'),
                                        (('tile', 'chunks', 1, 'bsp'), 'tile chunk bsp must hold exactly'), (('movers',), 'movers must hold exactly')):
            with self.subTest(extra_field=container_path):
                tampered = copy.deepcopy(oracle)
                container = tampered
                for key in container_path:
                    container = container[key]
                container['pinnedPaths'] = []
                with self.assertRaisesRegex(WorldOracleError, message):
                    validate_world_oracle(tampered)

    def test_repeated_tile_chunk_ids_are_refused(self):
        tampered = freeze_world_oracle(self.store.root)
        tampered['tile']['chunks'][1]['chunkId'] = tampered['tile']['chunks'][0]['chunkId']
        with self.assertRaisesRegex(WorldOracleError, 'tile chunk ids must be sorted with no repeats'):
            validate_world_oracle(tampered)

    def test_a_store_file_over_the_size_bound_is_refused(self):
        with patch.object(world_oracle, 'MAXIMUM_STORE_FILE_BYTES', 16):
            with self.assertRaisesRegex(WorldOracleError, 'exceeds 16 bytes'):
                freeze_world_oracle(self.store.root)

    def test_two_freezes_are_byte_identical(self):
        self.assertEqual(world_oracle_bytes(freeze_world_oracle(self.store.root)), world_oracle_bytes(freeze_world_oracle(self.store.root)))

    def test_a_long_encoded_run_outside_a_hash_field_is_refused(self):
        oracle = freeze_world_oracle(self.store.root)
        for field_path, value in ((('tile', 'id'), 'A' * 65), (('sky', 'sourceId'), 'ab' * 40)):
            with self.subTest(field_path=field_path):
                tampered = copy.deepcopy(oracle)
                container = tampered
                for key in field_path[:-1]:
                    container = container[key]
                container[field_path[-1]] = value
                with self.assertRaisesRegex(WorldOracleError, 'encoded run longer than 64'):
                    validate_world_oracle(tampered)


class CommittedDestinationTests(unittest.TestCase):
    def test_a_destination_inside_the_shared_store_is_refused(self):
        with tempfile.TemporaryDirectory() as repository_root:
            (Path(repository_root) / 'public' / 'l2').mkdir(parents=True)
            with self.assertRaisesRegex(CommittedWorldDataError, 'shared native store'):
                require_committed_destination('public/l2/expected.json', repository_root)

    def test_a_destination_behind_a_reparse_point_is_refused(self):
        if not SHARED_STORE_ROOT.is_junction():
            self.skipTest('public/l2 is not a junction in this checkout')
        with self.assertRaisesRegex(CommittedWorldDataError, 'reparse'):
            require_committed_destination('public/l2/catalog.json')

    def test_the_oracle_destination_resolves_inside_this_repository(self):
        self.assertEqual(require_committed_destination(WORLD_ORACLE_RELATIVE_PATH), COMMITTED_ORACLE_PATH.resolve())


def string_fields(value, field_name='oracle'):
    if isinstance(value, dict):
        for key, item in value.items():
            yield from string_fields(item, key)
    elif isinstance(value, list):
        for item in value:
            yield from string_fields(item, field_name)
    elif isinstance(value, str):
        yield field_name, value


def stale_committed_oracle_reason(oracle):
    return (f'the shared store catalog is not the {oracle["catalogSha256"][:8]} catalog {WORLD_ORACLE_RELATIVE_PATH} was frozen from; '
            'refreeze it with scripts/world/freeze_world_oracle.py after the reseal')


class CommittedWorldOracleTests(unittest.TestCase):
    shared_store_root = SHARED_STORE_ROOT

    def setUp(self):
        self.oracle = json.loads(COMMITTED_ORACLE_PATH.read_text(encoding='utf-8'))

    def test_the_committed_oracle_validates_and_holds_the_frozen_20_20_tile_facts(self):
        validate_world_oracle(self.oracle)
        tile = self.oracle['tile']
        self.assertEqual((tile['id'], tile['sourceMapSha256'][:8], len(tile['chunks'])), ('20_20', '1beddad2', 16))
        self.assertEqual((sum(chunk['placementCount'] for chunk in tile['chunks']),
                          sum(chunk['bsp']['nodeCount'] for chunk in tile['chunks'] if chunk['bsp'] is not None)), (4183, 3994))
        self.assertEqual([chunk['chunkId'] for chunk in tile['chunks'] if chunk['bsp'] is None], ['chunk-2-3', 'chunk-3-3'])
        self.assertEqual((self.oracle['sky']['manifestSha256'][:8], len(self.oracle['sky']['files']), self.oracle['environment']['manifestSha256'][:8]),
                         ('640baef0', 93, '40416299'))
        self.assertEqual((self.oracle['movers']['manifestSha256'][:8], len(self.oracle['movers']['moverIds']), self.oracle['movers']['modelIds']),
                         ('dac72908', 8, ['interlude:l2fortress_02_s.Fort02_indoor', 'interlude:l2fortress_02_s.fort02_wall_door']))
        self.assertEqual([(record['kind'], record['manifestSha256'][:8], record['manifestBytes'], record['pinnedFileCount'], record['pinnedFileBytes'])
                          for record in self.oracle['worldAudio']],
                         [('native-map-ambience', '7610eb3b', 553992, 106, 21664812), ('native-map-music', 'fdf8f738', 23022, 18, 19414492),
                          ('native-tile-placement-audio', '84a72587', 105816, 15, 244646)])

    def test_the_committed_oracle_holds_no_long_encoded_run_outside_hash_fields(self):
        for field_name, value in string_fields(self.oracle):
            if field_name != 'sha256' and not field_name.endswith('Sha256'):
                self.assertNotRegex(value, r'[A-Za-z0-9+/=]{65,}', field_name)

    def test_a_fresh_freeze_of_the_shared_store_equals_the_committed_oracle(self):
        catalog_path = self.shared_store_root / 'catalog.json'
        if not catalog_path.is_file():
            self.skipTest('the shared store has no catalog.json')
        if sha256_hex(catalog_path.read_bytes()) != self.oracle['catalogSha256']:
            self.skipTest(stale_committed_oracle_reason(self.oracle))
        self.assertEqual(freeze_world_oracle(self.shared_store_root), self.oracle)


class StaleCommittedOracleSkipTests(unittest.TestCase):
    def test_a_shared_store_with_another_catalog_skips_the_fresh_freeze_naming_the_oracle_to_refreeze(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        store_root = Path(temporary_directory.name)
        (store_root / 'catalog.json').write_bytes(json_payload({'models': []}))
        check = CommittedWorldOracleTests('test_a_fresh_freeze_of_the_shared_store_equals_the_committed_oracle')
        check.shared_store_root = store_root
        result = unittest.TestResult()
        check.run(result)
        oracle = json.loads(COMMITTED_ORACLE_PATH.read_text(encoding='utf-8'))
        self.assertEqual((result.failures, result.errors, [reason for _, reason in result.skipped]), ([], [], [stale_committed_oracle_reason(oracle)]))
        self.assertIn(WORLD_ORACLE_RELATIVE_PATH, result.skipped[0][1])


if __name__ == '__main__':
    unittest.main()
