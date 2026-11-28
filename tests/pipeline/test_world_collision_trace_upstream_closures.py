from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from native_store.converter_source_closure import process_scripts_source_index
from native_store.step_source_modules import step_converter_sources_sha256, step_source_modules
from world.mover_step import collision_rules_sha256, sealed_movers
from world.raw_map_step import read_tile_map_lock_record
from world.static_mesh_step import sealed_static_meshes
from world.world_lane_names import WORLD_LANE_NAME

COLLISION_TRACE_ONLY_MODULES = ('world/static_mesh_collision_tree.py', 'world/collision_trace_sources.py', 'world/collision_trace_payload_groups.py')
PINNED_UPSTREAM_CONVERTER_SOURCES_SHA256 = {
    'meshes': '07155eb8a2999f23266178d986628c8c7e8ead893f0d62decf6abfff3499c9e8',
    'static-mesh-materials': 'e821619f13ede18e5e12ef3475aaba40f5c49644dd979d8e9e6ce483158b35f4',
    'movers': '331a5d31a1e3f372df51002ae709855920da3dd1d3c25bd213505b16ab94af29',
    'bsp-visibility': '5b59f65897631b7193950515326291a99cf4e6bf5952f6dced9caece2da455dd',
}
MOVER_COLLISION_RULES_SHA256_AT_B2C9C968 = 'a8f2ef5d1ad6d1f59e72fbf98f9b1267f961359555f5862bb99181d37219c334'
REFERENCE_TILE_ID = '20_20'
REFERENCE_TILE_FOLDER = ROOT / 'artifacts' / 'lane-store' / WORLD_LANE_NAME / 'work' / f'tile__{REFERENCE_TILE_ID}'


def closure_relative_paths(step):
    return process_scripts_source_index().closure_relative_paths(step_source_modules(WORLD_LANE_NAME, step))


class CollisionTraceUpstreamClosureTests(unittest.TestCase):
    def test_the_collision_closure_holds_every_collision_trace_module(self):
        self.assertTrue(set(COLLISION_TRACE_ONLY_MODULES) <= set(closure_relative_paths('collision')))

    def test_no_upstream_step_closure_reaches_a_collision_trace_module(self):
        for step in PINNED_UPSTREAM_CONVERTER_SOURCES_SHA256:
            with self.subTest(step=step):
                self.assertFalse(set(COLLISION_TRACE_ONLY_MODULES) & set(closure_relative_paths(step)))

    def test_every_upstream_step_keeps_its_pinned_converter_sources_so_a_collision_trace_change_leaves_its_units_sealed(self):
        for step, expected in PINNED_UPSTREAM_CONVERTER_SOURCES_SHA256.items():
            with self.subTest(step=step):
                self.assertEqual(step_converter_sources_sha256(WORLD_LANE_NAME, step), expected)

    def test_the_mover_unit_keeps_its_base_collision_rules_digest(self):
        self.assertEqual(collision_rules_sha256(), MOVER_COLLISION_RULES_SHA256_AT_B2C9C968)


@unittest.skipUnless((REFERENCE_TILE_FOLDER / 'meshes').is_dir() and (REFERENCE_TILE_FOLDER / 'movers').is_dir(),
                     'the sealed 20_20 meshes and movers units of this checkout are absent')
class ReferenceTileUpstreamSealTests(unittest.TestCase):
    def test_the_20_20_meshes_and_movers_units_stay_sealed_for_the_collision_step(self):
        lock_record = read_tile_map_lock_record(REFERENCE_TILE_ID)
        meshes_fingerprint, _ = sealed_static_meshes(ROOT, REFERENCE_TILE_ID, lock_record)
        movers_fingerprint, _ = sealed_movers(ROOT, REFERENCE_TILE_ID, lock_record)
        self.assertIsNotNone(meshes_fingerprint)
        self.assertIsNotNone(movers_fingerprint)


if __name__ == '__main__':
    unittest.main()
