from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import shutil
import struct
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_store.gap_rows import validate_gap_row
from synthetic_class_scripts import TEST_SCRATCH_ROOT
from world import collision_step
from world.static_mesh_step import static_mesh_requests_by_reference
from world.tile_chunk_plan import read_raw_terrain_record

REFERENCE_CLIENT = Path('E:/Lineage2-client')
SOURCE_LANE = ROOT / 'artifacts' / 'lane-store' / 'world'
TILE_ID = '20_20'
COLLISION_7_DIGESTS_PATH = ROOT / 'tests/fixtures/world/collision-7-20-20-array-digests.json'
UPSTREAM_CONFIG = {name: name[0] * 64 for name in ('chunksFingerprint', 'meshesFingerprint', 'bspFingerprint', 'moversFingerprint', 'rulesSha256',
                                                         'traceRulesSha256')}
TRACE_ARRAY_NAMES = ('PLAC.collideActors', 'PLAC.blockZeroExtentTraces', 'PLAC.worldGeometry')
SPIDER_COUNTEREXAMPLES = ('Dungeon_deco_S.hed_spider_line03a', 'Dungeon_deco_S.hed_spider_line04a', 'Dungeon_deco_S.hed_spider_line05a',
                          'Dungeon_deco_S.hed_spider_line06a')
TYPED_ARRAY_FORMAT = {'uint8': 'B', 'int32': 'i', 'uint32': 'I', 'float32': 'f'}


def source_tile_folder():
    return SOURCE_LANE / 'work' / f'tile__{TILE_ID}'


def upstream_product(unit, name):
    return json.loads((source_tile_folder() / unit / 'products' / name).read_text(encoding='utf-8'))


def copy_cached_class_defaults(source, target):
    target.mkdir(parents=True)
    for path in source.glob('*.json'):
        shutil.copyfile(path, target / path.name)


def link_models(scratch_store, static_meshes, movers):
    for model_file in {model['model']['file'] for model in static_meshes['models']} | {mover['model']['file'] for mover in movers['movers']}:
        target = scratch_store / model_file
        target.parent.mkdir(parents=True, exist_ok=True)
        os.link(SOURCE_LANE / 'l2' / model_file, target)


def payload_arrays(store_root, resource):
    asset_path = store_root / resource.removeprefix('/l2/')
    asset = json.loads(asset_path.read_text(encoding='utf-8'))
    payload = (asset_path.parent / asset['payload']['file']).read_bytes()
    return {record['name']: (record['type'], payload[record['byteOffset']:record['byteOffset'] + record['byteLength']]) for record in asset['arrays']}


def array_values(array):
    kind, data = array
    return struct.unpack(f'<{len(data) // struct.calcsize(TYPED_ARRAY_FORMAT[kind])}{TYPED_ARRAY_FORMAT[kind]}', data)


def payload_digest(arrays, names):
    return hashlib.sha256(''.join(f'{name}:{hashlib.sha256(arrays[name][1]).hexdigest()}\n' for name in sorted(names)).encode('ascii')).hexdigest()


@unittest.skipUnless(REFERENCE_CLIENT.is_dir() and (source_tile_folder() / 'meshes' / 'products' / 'static-meshes.json').is_file(),
                     'the conversion client or the sealed 20_20 upstream units of this checkout are absent')
class ReferenceTileCollisionEightTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        TEST_SCRATCH_ROOT.mkdir(parents=True, exist_ok=True)
        cls.scratch_project = Path(tempfile.mkdtemp(prefix='collision-20-20-', dir=TEST_SCRATCH_ROOT))
        lane = cls.scratch_project / 'artifacts' / 'lane-store' / 'world'
        cls.store_root = lane / 'l2'
        static_meshes, movers = upstream_product('meshes', 'static-meshes.json'), upstream_product('movers', 'movers.json')
        copy_cached_class_defaults(SOURCE_LANE / 'work' / 'class-defaults', lane / 'work' / 'class-defaults')
        link_models(cls.store_root, static_meshes, movers)
        raw_products = source_tile_folder() / 'raw' / 'products'

        def scratch_unit(project_root, tile_id, lock_record):
            ledger = collision_step.collision_ledger(project_root)
            return collision_step.CollisionUnit(ledger, f'tile:{tile_id}', ledger.unit_fingerprint([], UPSTREAM_CONFIG), UPSTREAM_CONFIG, [], raw_products,
                                                upstream_product('chunks', 'chunk-plan.json'), static_meshes, static_mesh_requests_by_reference(raw_products),
                                                movers)

        terrain_unit = SimpleNamespace(terrain=read_raw_terrain_record(raw_products), raw_products=raw_products)
        with patch.object(collision_step, 'collision_unit', side_effect=scratch_unit), \
                patch.object(collision_step, 'sealed_terrain_chunks', return_value=(terrain_unit, None, None)):
            cls.row = collision_step.run_collision_step(cls.scratch_project, REFERENCE_CLIENT, TILE_ID)
        step_directory = lane / 'work' / f'tile__{TILE_ID}' / 'collision'
        cls.product = json.loads((step_directory / 'products' / 'collision.json').read_text(encoding='utf-8'))
        cls.receipt = json.loads((step_directory / 'receipt.json').read_text(encoding='utf-8'))
        cls.arrays_by_payload = {'tile': payload_arrays(cls.store_root, cls.product['tile']['resource']),
                                 **{chunk_id: payload_arrays(cls.store_root, chunk['resource']) for chunk_id, chunk in cls.product['chunks'].items()}}
        cls.mesh_of_actor = {actor['object']: actor['staticMesh']['object'] for actor in json.loads((raw_products / 'actors.json').read_text(encoding='utf-8'))
                             if actor.get('staticMesh')}

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.scratch_project)

    def placement_rows(self):
        for payload, arrays in self.arrays_by_payload.items():
            flags = zip(*(array_values(arrays[name]) for name in TRACE_ARRAY_NAMES))
            node_counts = array_values(arrays['TREE.nodeCount'])
            for flag_codes, tree_index in zip(flags, array_values(arrays['PLAC.collisionTree'])):
                yield payload, flag_codes, tree_index, node_counts[tree_index] if tree_index >= 0 else None

    def tree_asset_arrays(self, asset_sha256):
        return payload_arrays(self.store_root, f'/l2/static-mesh-collision-trees/{asset_sha256}/asset.json')

    def test_the_placement_census_matches_db35(self):
        rows = list(self.placement_rows())
        flag_counts = [Counter(codes[field] for _, codes, _, _ in rows)[1] for field in range(3)]
        self.assertEqual((len(rows), *flag_counts), (4183, 3643, 3642, 4183))
        self.assertEqual(sum(1 for _, codes, _, _ in rows if codes == (1, 1, 1)), 3642)
        self.assertEqual(sum(1 for _, codes, _, _ in rows if 1 in codes and codes != (1, 1, 1)), 541)
        self.assertEqual(Counter('nonempty' if nodes else 'empty' for _, _, index, nodes in rows if index >= 0), {'nonempty': 3571, 'empty': 71})
        self.assertTrue(all((index >= 0) == (codes == (1, 1, 1)) for _, codes, index, _ in rows))

    def test_268_meshes_reach_a_nonempty_tree_and_each_distinct_tree_is_one_written_asset(self):
        meshes_by_tree = {}
        for decision in self.product['decisions']:
            if decision['traceTree'] and decision['traceTree']['nodeCount']:
                meshes_by_tree.setdefault(decision['traceTree']['assetSha256'], set()).add(self.mesh_of_actor[decision['object']].casefold())
        self.assertEqual(len(set().union(*meshes_by_tree.values())), 268)
        written = [path for path in (self.store_root / 'static-mesh-collision-trees').rglob('*') if path.is_file()]
        self.assertEqual({path.parent.name for path in written}, set(meshes_by_tree))
        self.assertEqual(len(written), 2 * len(meshes_by_tree))
        self.assertEqual(sum(1 for output in self.receipt['outputs'] if '/static-mesh-collision-trees/' in output['path']), len(written))

    def test_the_spider_web_counterexamples_trace_their_slot_0_trees(self):
        spiders = [decision for decision in self.product['decisions'] if self.mesh_of_actor[decision['object']] in SPIDER_COUNTEREXAMPLES]
        self.assertEqual(len(spiders), 72)
        self.assertTrue(all(decision['traceTree'] and decision['traceTree']['nodeCount'] for decision in spiders))
        actor3132 = next(decision for decision in spiders if decision['object'] == '20_20.StaticMeshActor3132')
        self.assertEqual((actor3132['decision'], actor3132['slots'], actor3132['traceFlags']),
                         ('slots', [], {'collideActors': True, 'blockZeroExtentTraces': True, 'worldGeometry': True}))
        tree = self.tree_asset_arrays(actor3132['traceTree']['assetSha256'])
        self.assertEqual(array_values(tree['CTRI.materialIndex']), (0, 0, 0, 0))
        self.assertEqual((array_values(tree['CNOD.triangle'])[0], array_values(tree['CNOD.coplanar'])[0], array_values(tree['CNOD.children'])[:2]),
                         (0, 1, (-1, -1)))

    def test_the_db35_hit_actor_traces_the_tree09_tree(self):
        actor4268 = next(decision for decision in self.product['decisions'] if decision['object'] == '20_20.StaticMeshActor4268')
        tree = self.tree_asset_arrays(actor4268['traceTree']['assetSha256'])
        self.assertEqual((len(array_values(tree['CTRI.materialIndex'])), len(array_values(tree['CNOD.triangle']))), (43, 86))
        self.assertEqual(array_values(tree['CTRI.materialIndex'])[39], 1)
        self.assertEqual(array_values(tree['CNOD.children'])[:2], (1, -1))

    def test_every_collision_7_array_keeps_its_bytes_and_the_tile_status(self):
        expected = json.loads(COLLISION_7_DIGESTS_PATH.read_text(encoding='utf-8'))
        self.assertEqual(set(self.arrays_by_payload), set(expected['payloadDigests']))
        for payload, digest in expected['payloadDigests'].items():
            with self.subTest(payload=payload):
                names = expected['arrayNames'] if payload == 'tile' else expected['chunkArrayNames']
                self.assertEqual(payload_digest(self.arrays_by_payload[payload], names), digest)
        self.assertEqual((self.row['status'], self.row['reason']), (expected['tileStatus']['status'], expected['tileStatus']['reason']))

    def test_the_tile_volumes_carry_their_flags_and_no_trace_gap_rows_appear(self):
        tile = self.arrays_by_payload['tile']
        flags = Counter(zip(*(array_values(tile[f'VOLS.{field}']) for field in ('collideActors', 'blockZeroExtentTraces', 'worldGeometry'))))
        self.assertEqual(flags, {(1, 0, 1): 33, (1, 1, 0): 4})
        self.assertEqual(self.product['traceGapRows'], [])
        for row in self.product['gapRows']:
            validate_gap_row(row)
        self.assertEqual(collision_step.COLLISION_STEP_ALGORITHM_VERSION, 8)


if __name__ == '__main__':
    unittest.main()
