import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS_ROOT = ROOT / 'scripts'
sys.path.insert(0, str(SCRIPTS_ROOT))

from catalog_store_fixture import GOLDEN_TILE_MANIFEST, SHA256_A, SHA256_B, changed, golden_store_json
from native_store import tile_manifest_validation
from native_store.canonical_json import canonical_json_bytes
from native_store.tile_manifest_validation import (CHUNK_COMPONENT_PATH_TEMPLATES, CHUNK_MANIFEST_PATH_TEMPLATE, MASK_UV_RULES_BASE,
                                                   MAXIMUM_CHUNK_MODELS, MAXIMUM_CHUNK_PLACEMENTS, MODEL_ARCHIVE_PATH_TEMPLATE, RESOURCE_KIND_PATTERN,
                                                   VOCABULARY_FILE, VOCABULARY_SCHEMA_VERSION, TileManifestError, load_tile_manifest_vocabulary,
                                                   validate_tile_chunk_manifest, validate_tile_manifest)

BROWSER_TILE_MANIFEST_SOURCES = tuple(ROOT / 'src' / 'scene' / 'world' / name
                                      for name in ('nativeTileManifest.ts', 'nativeTileChunkManifest.ts', 'nativeBspResources.ts'))
BROWSER_TILE_MANIFEST_VOCABULARY_SOURCE = ROOT / 'src' / 'scene' / 'world' / 'nativeTileManifestVocabulary.ts'
REPOSITORY_VOCABULARY = json.loads((ROOT / VOCABULARY_FILE).read_text(encoding='utf-8'))
REPOSITORY_RESOURCE_KIND_ENTRIES = {entry['kind']: entry for entry in REPOSITORY_VOCABULARY['resourceKinds']}
GOLDEN_CHUNK_MANIFEST = golden_store_json(GOLDEN_TILE_MANIFEST['chunks'][0]['manifest'])
FILE_IMPORT_REFUSAL_SCRIPT = '''
import builtins, io, pathlib, sys
import copy, hashlib, json, math, os, re, stat, tempfile, typing
sys.path.insert(0, sys.argv[1])
def refuse_file_read(*arguments, **keywords):
    raise AssertionError('file read at import time: ' + repr(arguments))
builtins.open = io.open = refuse_file_read
pathlib.Path.open = pathlib.Path.read_text = pathlib.Path.read_bytes = refuse_file_read
import native_store.tile_manifest_validation
print('imported')
'''


def vocabulary_document(list_version, resource_kind_entries):
    return {'schemaVersion': VOCABULARY_SCHEMA_VERSION, 'listVersion': list_version, 'resourceKinds': list(resource_kind_entries), 'maskUvRules': []}


def repository_vocabulary_document(list_version, kinds):
    return vocabulary_document(list_version, [REPOSITORY_RESOURCE_KIND_ENTRIES[kind] for kind in kinds])


FIRST_WORLD_VOCABULARY = repository_vocabulary_document(1, ())
MOVERS_VOCABULARY = repository_vocabulary_document(2, ('movers',))
FOUR_KIND_VOCABULARY = repository_vocabulary_document(5, ('movers', 'map-emitters', 'world-audio', 'minimap'))
WEATHER_TEMPLATE = '/l2/weather/<sha256>/tile-weather.json'


def pinned_resource(kind, sha256, path_template=None):
    template = path_template or REPOSITORY_RESOURCE_KIND_ENTRIES[kind]['pathTemplate']
    return {'kind': kind, 'manifest': template.replace('<sha256>', sha256), 'manifestSha256': sha256, 'manifestBytes': 10}


def chunk_terrain(sha256):
    return {'resource': f'/l2/maps/{sha256}/native-tile-chunk-terrain/terrain.glb', 'sha256': sha256, 'maskUvRule': 'verified'}


def chunk_placement(model_id, placement_id='placement-1', **fields):
    return {'id': placement_id, 'modelId': model_id, 'sourceActor': 'SyntheticFixture.StaticMeshActor0', 'exportIndex': 1,
            'sourceMesh': 'SyntheticFixture.Mesh', 'matrix': [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], 'materialOverrides': [],
            'collision': {}, **fields}


def chunk_model(placements, model_id='interlude:SyntheticFixture.Model'):
    return {'id': model_id, 'archive': f'/l2/{SHA256_A}/asset.l2asset', 'archiveSha256': SHA256_A,
            'vertexStreams': {'gapReason': 'static-mesh-colour-stream-join-mismatch'}, 'placements': placements}


def write_vocabulary_root(test_case, document):
    temporary_directory = tempfile.TemporaryDirectory()
    test_case.addCleanup(temporary_directory.cleanup)
    vocabulary_path = Path(temporary_directory.name) / VOCABULARY_FILE
    vocabulary_path.parent.mkdir(parents=True)
    vocabulary_path.write_text(document if isinstance(document, str) else json.dumps(document), encoding='utf-8')
    return Path(temporary_directory.name)


class TileManifestVocabularyTests(unittest.TestCase):
    def test_missing_file_is_refused_naming_the_path(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaises(TileManifestError) as refusal:
                load_tile_manifest_vocabulary(directory)
        self.assertIn('tile manifest vocabulary file missing', str(refusal.exception))
        self.assertIn(str(Path(directory) / VOCABULARY_FILE), str(refusal.exception))

    def test_import_reads_no_file(self):
        result = subprocess.run([sys.executable, '-B', '-c', FILE_IMPORT_REFUSAL_SCRIPT, str(SCRIPTS_ROOT)],
                                capture_output=True, text=True, check=False)
        self.assertEqual((result.returncode, result.stdout.strip()), (0, 'imported'), result.stderr)

    def test_first_world_shape_gives_the_base_sets_and_refuses_movers(self):
        vocabulary = load_tile_manifest_vocabulary(write_vocabulary_root(self, FIRST_WORLD_VOCABULARY))
        self.assertEqual((dict(vocabulary.resource_path_templates), vocabulary.repeatable_resource_kinds, vocabulary.mask_uv_rules),
                         ({}, frozenset(), frozenset(MASK_UV_RULES_BASE)))
        self.assertEqual(MASK_UV_RULES_BASE, ('verified',))
        with self.assertRaisesRegex(TileManifestError, "resource kind 'movers' is not in the tile manifest vocabulary"):
            validate_tile_manifest(changed(GOLDEN_TILE_MANIFEST, resources=[pinned_resource('movers', SHA256_A)]), vocabulary)

    def test_movers_shape_accepts_a_movers_resource(self):
        vocabulary = load_tile_manifest_vocabulary(write_vocabulary_root(self, MOVERS_VOCABULARY))
        manifest = changed(GOLDEN_TILE_MANIFEST, resources=[pinned_resource('movers', SHA256_A)])
        self.assertEqual(validate_tile_manifest(manifest, vocabulary), manifest)

    def test_four_kind_shape_accepts_every_kind_in_kind_and_manifest_order(self):
        vocabulary = load_tile_manifest_vocabulary(write_vocabulary_root(self, FOUR_KIND_VOCABULARY))
        resources = [pinned_resource('map-emitters', SHA256_A), pinned_resource('minimap', SHA256_A), pinned_resource('movers', SHA256_A),
                     pinned_resource('world-audio', SHA256_A), pinned_resource('world-audio', SHA256_B)]
        manifest = changed(GOLDEN_TILE_MANIFEST, resources=resources)
        self.assertEqual(validate_tile_manifest(manifest, vocabulary), manifest)

    def test_vocabulary_file_refusals(self):
        movers = REPOSITORY_RESOURCE_KIND_ENTRIES['movers']
        cases = {
            'listVersion 0': (changed(FIRST_WORLD_VOCABULARY, listVersion=0), 'listVersion must be an integer'),
            'listVersion 1.5': (changed(FIRST_WORLD_VOCABULARY, listVersion=1.5), 'listVersion must be an integer'),
            'schemaVersion 1': (changed(FIRST_WORLD_VOCABULARY, schemaVersion=1), 'schemaVersion must be 2'),
            'extra key': (changed(FIRST_WORLD_VOCABULARY, extra=[]), 'must hold exactly'),
            'missing maskUvRules': ({'schemaVersion': 2, 'listVersion': 1, 'resourceKinds': []}, 'must hold exactly'),
            'repeated kind': (vocabulary_document(1, [movers, movers]), 'resource kind movers is listed twice'),
            'base mask rule repeated': (changed(FIRST_WORLD_VOCABULARY, maskUvRules=['verified']), 'entry verified repeats a base entry'),
            'empty kind': (vocabulary_document(1, [changed(movers, kind='')]), 'resource kind must match'),
            'upper case kind': (vocabulary_document(1, [changed(movers, kind='Movers')]), 'resource kind must match'),
            'bare kind name': (changed(FIRST_WORLD_VOCABULARY, resourceKinds=['movers']), 'must be an object holding kind, pathTemplate, repeatable'),
            'kind without repeatable': (vocabulary_document(1, [{'kind': 'movers', 'pathTemplate': movers['pathTemplate']}]), 'must hold exactly'),
            'repeatable as a number': (vocabulary_document(1, [changed(movers, repeatable=1)]), 'repeatable must be true or false'),
            'template outside /l2/': (vocabulary_document(1, [changed(movers, pathTemplate='/etc/<sha256>/tile-movers.json')]), 'pathTemplate must start with /l2/'),
            'template without its hash': (vocabulary_document(1, [changed(movers, pathTemplate='/l2/movers/tile-movers.json')]), 'hold <sha256> once'),
            'template with two hashes': (vocabulary_document(1, [changed(movers, pathTemplate='/l2/<sha256>/<sha256>.json')]), 'hold <sha256> once'),
            'non-list kinds': (changed(FIRST_WORLD_VOCABULARY, resourceKinds='movers'), 'resourceKinds must be a list'),
            'duplicate JSON key': ('{"schemaVersion": 2, "schemaVersion": 2, "listVersion": 1, "resourceKinds": [], "maskUvRules": []}', 'not JSON'),
        }
        for label, (document, message) in cases.items():
            with self.subTest(label), self.assertRaisesRegex(TileManifestError, message):
                load_tile_manifest_vocabulary(write_vocabulary_root(self, document))


class TileManifestValidationTests(unittest.TestCase):
    def setUp(self):
        self.vocabulary = load_tile_manifest_vocabulary(write_vocabulary_root(self, FIRST_WORLD_VOCABULARY))
        self.four_kind_vocabulary = load_tile_manifest_vocabulary(write_vocabulary_root(self, FOUR_KIND_VOCABULARY))

    def test_golden_tile_and_chunk_manifests_pass(self):
        self.assertEqual(validate_tile_manifest(GOLDEN_TILE_MANIFEST, self.vocabulary), GOLDEN_TILE_MANIFEST)
        self.assertEqual(validate_tile_chunk_manifest(GOLDEN_CHUNK_MANIFEST, self.vocabulary), GOLDEN_CHUNK_MANIFEST)

    def test_validation_without_a_vocabulary_loads_the_repository_file(self):
        missing_file = TileManifestError('tile manifest vocabulary file missing: ' + str(ROOT / VOCABULARY_FILE))
        for validate, manifest in ((validate_tile_manifest, GOLDEN_TILE_MANIFEST), (validate_tile_chunk_manifest, GOLDEN_CHUNK_MANIFEST)):
            with (self.subTest(validate.__name__),
                  patch.object(tile_manifest_validation, 'load_tile_manifest_vocabulary', side_effect=missing_file) as loader,
                  self.assertRaisesRegex(TileManifestError, 'tile manifest vocabulary file missing')):
                validate(manifest)
            loader.assert_called_once_with()

    def test_tile_manifest_refusals(self):
        chunk = GOLDEN_TILE_MANIFEST['chunks'][0]
        later_chunk = changed(chunk, chunkId='chunk-1-0')
        cases = {
            'other kind': (changed(GOLDEN_TILE_MANIFEST, kind='map-section-runtime'), 'kind must be native-tile-runtime'),
            'schemaVersion 2': (changed(GOLDEN_TILE_MANIFEST, schemaVersion=2), 'schemaVersion must be 1'),
            'other source map': (changed(GOLDEN_TILE_MANIFEST, sourceMap='maps/00_01.unr'), 'sourceMap must be maps/00_00.unr'),
            'two-number vector': (changed(GOLDEN_TILE_MANIFEST, frame=changed(GOLDEN_TILE_MANIFEST['frame'], location=[0, 0])), 'three finite numbers'),
            'NaN vector': (changed(GOLDEN_TILE_MANIFEST, frame=changed(GOLDEN_TILE_MANIFEST['frame'], terrainScale=[1, float('nan'), 1])),
                           'three finite numbers'),
            'zero chunks': (changed(GOLDEN_TILE_MANIFEST, chunks=[]), 'needs at least one chunk'),
            'duplicate chunk': (changed(GOLDEN_TILE_MANIFEST, chunks=[chunk, chunk]), 'lists chunk chunk-0-0 twice'),
            'chunk order': (changed(GOLDEN_TILE_MANIFEST, chunks=[later_chunk, chunk]), r'sorted by \(column, row\)'),
            'unknown kind': (changed(GOLDEN_TILE_MANIFEST, resources=[pinned_resource('lighting', SHA256_A)]), 'not in the tile manifest vocabulary'),
            'kind order': (changed(GOLDEN_TILE_MANIFEST, resources=[pinned_resource('world-audio', SHA256_B), pinned_resource('world-audio', SHA256_A)]),
                           r'sorted by \(kind, manifest\)'),
            'repeated pair': (changed(GOLDEN_TILE_MANIFEST, resources=[pinned_resource('world-audio', SHA256_A), pinned_resource('world-audio', SHA256_A)]),
                              'twice'),
            'two minimap resources': (changed(GOLDEN_TILE_MANIFEST, resources=[pinned_resource('minimap', SHA256_A), pinned_resource('minimap', SHA256_B)]),
                                      'lists more than one minimap resource'),
            'two map emitter resources': (changed(GOLDEN_TILE_MANIFEST, resources=[pinned_resource('map-emitters', SHA256_A),
                                                                                   pinned_resource('map-emitters', SHA256_A)]),
                                          'lists more than one map-emitters resource'),
            'map emitters outside their template': (changed(GOLDEN_TILE_MANIFEST, resources=[
                changed(pinned_resource('map-emitters', SHA256_A), manifest=f'/l2/{SHA256_A}/x.json')]),
                r'map-emitters resource manifest path must match \^/l2/map\\-emitters/'),
            'map emitters under another kind folder': (changed(GOLDEN_TILE_MANIFEST, resources=[
                changed(pinned_resource('map-emitters', SHA256_A), manifest=pinned_resource('minimap', SHA256_A)['manifest'])]),
                'map-emitters resource manifest path must match'),
            'other tile gap': (changed(GOLDEN_TILE_MANIFEST, gaps=[changed(GOLDEN_CHUNK_MANIFEST['gaps'][0], key='tile:00_01')]),
                               'must be keyed tile:00_00'),
            'extra key': (changed(GOLDEN_TILE_MANIFEST, models=[]), 'must hold exactly'),
        }
        for label, (manifest, message) in cases.items():
            with self.subTest(label), self.assertRaisesRegex(TileManifestError, message):
                validate_tile_manifest(manifest, self.four_kind_vocabulary)

    def test_chunk_manifest_refusals(self):
        sector_range = GOLDEN_CHUNK_MANIFEST['sectorRange']
        terrain = chunk_terrain(SHA256_A)
        gaps_without_terrain = [row for row in GOLDEN_CHUNK_MANIFEST['gaps'] if row['step'] != 'terrain']
        passing_terrain_gap = changed(next(row for row in GOLDEN_CHUNK_MANIFEST['gaps'] if row['step'] == 'terrain'), status='pass', reason=None)
        model_id = 'interlude:SyntheticFixture.Model'
        model = changed(chunk_model([chunk_placement(model_id)]), archiveSha256=SHA256_B)
        one_placement_per_model = [chunk_model([chunk_placement(f'model-{index}', f'placement-{index}')], f'model-{index}')
                                   for index in range(MAXIMUM_CHUNK_MODELS + 1)]
        too_many_placements = [chunk_model([chunk_placement(model_id, f'placement-{index}') for index in range(MAXIMUM_CHUNK_PLACEMENTS + 1)])]
        cases = {
            'terrain archive path': (changed(GOLDEN_CHUNK_MANIFEST, terrain=changed(terrain, resource=f'/l2/{SHA256_A}/asset.l2asset')),
                                     'terrain resource path must match'),
            'collision in the terrain folder': (changed(GOLDEN_CHUNK_MANIFEST, collision={'resource': terrain['resource'], 'sha256': SHA256_A}),
                                                'collision resource path must match'),
            'bsp at a hash path': (changed(GOLDEN_CHUNK_MANIFEST, bsp={'resource': f'/l2/maps/{SHA256_A}/x.glb', 'sha256': SHA256_A}),
                                   'bsp resource path must match'),
            'model without placements': (changed(GOLDEN_CHUNK_MANIFEST, models=[chunk_model([])]), 'placements must be a non-empty list'),
            'placement of another model': (changed(GOLDEN_CHUNK_MANIFEST, models=[chunk_model([chunk_placement('other')])]), 'modelId must be its model'),
            'placement without a qualified actor': (changed(GOLDEN_CHUNK_MANIFEST, models=[chunk_model([chunk_placement(model_id, sourceActor='Actor')])]),
                                                    'sourceActor must be a qualified object name'),
            'placement export index zero': (changed(GOLDEN_CHUNK_MANIFEST, models=[chunk_model([chunk_placement(model_id, exportIndex=0)])]),
                                            'exportIndex must be a safe integer of at least 1'),
            'placement singular matrix': (changed(GOLDEN_CHUNK_MANIFEST, models=[chunk_model([chunk_placement(model_id, matrix=[0] * 15 + [1])])]),
                                          'invertible affine transform'),
            'placement material overrides': (changed(GOLDEN_CHUNK_MANIFEST, models=[chunk_model([chunk_placement(model_id, materialOverrides=[{}])])]),
                                             'materialOverrides must be an empty list'),
            'placement listed twice': (changed(GOLDEN_CHUNK_MANIFEST, models=[chunk_model([chunk_placement(model_id), chunk_placement(model_id)])]),
                                       'listed once in the chunk'),
            'placement without collision object': (changed(GOLDEN_CHUNK_MANIFEST, models=[chunk_model([chunk_placement(model_id, collision=None)])]),
                                                   'collision must be an object'),
            'models over the bound': (changed(GOLDEN_CHUNK_MANIFEST, models=one_placement_per_model), f'at most {MAXIMUM_CHUNK_MODELS} models'),
            'placements over the bound': (changed(GOLDEN_CHUNK_MANIFEST, models=too_many_placements), f'the bound is {MAXIMUM_CHUNK_PLACEMENTS}'),
            'chunk id off the range': (changed(GOLDEN_CHUNK_MANIFEST, chunkId='chunk-1-0'), 'chunk id must be chunk-'),
            'unaligned first column': (changed(GOLDEN_CHUNK_MANIFEST, sectorRange=changed(sector_range, firstColumn=2)), 'multiple of 4'),
            'five sectors wide': (changed(GOLDEN_CHUNK_MANIFEST, sectorRange=changed(sector_range, lastColumn=4)), 'span 1 to 4 sectors'),
            'terrain without gap row': (changed(GOLDEN_CHUNK_MANIFEST, gaps=gaps_without_terrain), 'has no terrain'),
            'terrain with passing gap row': (changed(GOLDEN_CHUNK_MANIFEST, gaps=[*gaps_without_terrain, passing_terrain_gap]), 'has no terrain'),
            'captured mask rule': (changed(GOLDEN_CHUNK_MANIFEST, terrain=changed(terrain, maskUvRule='captured')), "maskUvRule 'captured'"),
            'model archive SHA differs': (changed(GOLDEN_CHUNK_MANIFEST, models=[model]), 'differs from its pin'),
            'vertex streams outside their folder': (changed(GOLDEN_CHUNK_MANIFEST, models=[changed(chunk_model([chunk_placement(model_id)]),
                vertexStreams={'resource': f'/l2/{SHA256_A}/vertex-streams.json', 'sha256': SHA256_A, 'bytes': 10})]), 'vertexStreams path must match'),
            'vertex streams gap without a reason': (changed(GOLDEN_CHUNK_MANIFEST, models=[changed(chunk_model([chunk_placement(model_id)]),
                vertexStreams={'gapReason': ''})]), 'gapReason must be a non-empty string'),
            'bsp short sha256': (changed(GOLDEN_CHUNK_MANIFEST, bsp={'resource': f'/l2/{SHA256_A}/asset.l2asset', 'sha256': 'abc'}),
                                 'SHA-256 must be 64 lowercase hex'),
        }
        for label, (manifest, message) in cases.items():
            with self.subTest(label), self.assertRaisesRegex(TileManifestError, message):
                validate_tile_chunk_manifest(manifest, self.vocabulary)

    def test_chunk_with_terrain_and_no_models_passes(self):
        gaps = [row for row in GOLDEN_CHUNK_MANIFEST['gaps'] if row['step'] != 'terrain']
        manifest = changed(GOLDEN_CHUNK_MANIFEST, terrain=chunk_terrain(SHA256_A), gaps=gaps)
        self.assertEqual(validate_tile_chunk_manifest(manifest, self.vocabulary)['models'], [])

    def test_chunk_with_a_placed_model_and_every_component_passes(self):
        gaps = [row for row in GOLDEN_CHUNK_MANIFEST['gaps'] if row['step'] not in ('terrain', 'bsp', 'collision')]
        model_id = 'interlude:SyntheticFixture.Model'
        manifest = changed(GOLDEN_CHUNK_MANIFEST, terrain=chunk_terrain(SHA256_A), gaps=gaps, models=[chunk_model([chunk_placement(model_id)])],
                           bsp={'resource': f'/l2/maps/{SHA256_B}/native-tile-chunk-bsp/bsp.glb', 'sha256': SHA256_B},
                           collision={'resource': f'/l2/maps/{SHA256_B}/native-tile-chunk-collision/asset.json', 'sha256': SHA256_B})
        self.assertEqual(validate_tile_chunk_manifest(manifest, self.vocabulary), manifest)

    def test_a_recipe_kind_takes_its_path_template_and_repeatable_flag_from_the_recipe(self):
        weather = {'kind': 'weather', 'pathTemplate': WEATHER_TEMPLATE, 'repeatable': True}
        repeatable = load_tile_manifest_vocabulary(write_vocabulary_root(self, vocabulary_document(1, [weather])))
        two_weather = changed(GOLDEN_TILE_MANIFEST, resources=[pinned_resource('weather', SHA256_A, WEATHER_TEMPLATE),
                                                              pinned_resource('weather', SHA256_B, WEATHER_TEMPLATE)])
        self.assertEqual(validate_tile_manifest(two_weather, repeatable), two_weather)
        single = load_tile_manifest_vocabulary(write_vocabulary_root(self, vocabulary_document(1, [changed(weather, repeatable=False)])))
        with self.assertRaisesRegex(TileManifestError, 'lists more than one weather resource'):
            validate_tile_manifest(two_weather, single)
        with self.assertRaisesRegex(TileManifestError, 'weather resource manifest path must match'):
            validate_tile_manifest(changed(GOLDEN_TILE_MANIFEST, resources=[pinned_resource('weather', SHA256_A, '/l2/maps/<sha256>/weather.json')]),
                                   repeatable)
        with self.assertRaisesRegex(TileManifestError, "resource kind 'weather' is not in the tile manifest vocabulary"):
            validate_tile_manifest(changed(GOLDEN_TILE_MANIFEST, resources=[pinned_resource('weather', SHA256_A, WEATHER_TEMPLATE)]),
                                   load_tile_manifest_vocabulary())

    def test_the_vocabulary_digest_is_the_canonical_recipe_hash_and_moves_with_the_recipe(self):
        vocabulary = load_tile_manifest_vocabulary()
        self.assertEqual(vocabulary.sha256, hashlib.sha256(canonical_json_bytes(REPOSITORY_VOCABULARY)).hexdigest())
        changed_vocabulary = load_tile_manifest_vocabulary(write_vocabulary_root(self, changed(REPOSITORY_VOCABULARY,
                                                                                                listVersion=REPOSITORY_VOCABULARY['listVersion'] + 1)))
        self.assertNotEqual(changed_vocabulary.sha256, vocabulary.sha256)


def browser_path_regex_text(template):
    return '/^' + template.replace('/', '\\/').replace('.', '\\.').replace('<sha256>', '([a-f0-9]{64})') + '$/'


class TileManifestBrowserParityTests(unittest.TestCase):
    def setUp(self):
        self.tile_source = BROWSER_TILE_MANIFEST_SOURCES[0].read_text(encoding='utf-8')
        self.browser_sources = '\n'.join(path.read_text(encoding='utf-8') for path in BROWSER_TILE_MANIFEST_SOURCES)

    def test_the_browser_reader_reads_its_resource_kinds_from_the_vocabulary_recipe(self):
        vocabulary_source = BROWSER_TILE_MANIFEST_VOCABULARY_SOURCE.read_text(encoding='utf-8')
        self.assertIn(f'from "../../../{VOCABULARY_FILE}?raw";', vocabulary_source)
        self.assertIn(f'const vocabularySchemaVersion = {VOCABULARY_SCHEMA_VERSION};', vocabulary_source)
        self.assertIn(f'const resourceKindPattern = /{RESOURCE_KIND_PATTERN.pattern}/;', vocabulary_source)
        self.assertIn('from "./nativeTileManifestVocabulary";', self.tile_source)
        for entry in REPOSITORY_VOCABULARY['resourceKinds']:
            with self.subTest(kind=entry['kind']):
                self.assertNotIn(entry['pathTemplate'], self.browser_sources)

    def test_chunk_paths_and_bounds_match_the_browser_reader(self):
        for template in (CHUNK_MANIFEST_PATH_TEMPLATE, MODEL_ARCHIVE_PATH_TEMPLATE, *CHUNK_COMPONENT_PATH_TEMPLATES.values()):
            with self.subTest(template):
                self.assertIn(browser_path_regex_text(template), self.browser_sources)
        self.assertIn(f'const maximumChunkModels = {MAXIMUM_CHUNK_MODELS};', self.browser_sources)
        self.assertIn(f'const maximumChunkPlacements = {MAXIMUM_CHUNK_PLACEMENTS};', self.browser_sources)


if __name__ == '__main__':
    unittest.main()
