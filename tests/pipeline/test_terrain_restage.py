from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_store.converter_source_closure import process_scripts_source_index
from native_store.step_source_modules import step_converter_sources_sha256, step_source_modules
from native_store.store_paths import lane_work_root
from native_store.unit_ledger import UnitLedger
from synthetic_class_scripts import scratch_work_root
from world.lighting_step import LIGHTING_STEP_ALGORITHM_VERSION
from world.terrain_chunk_step import TERRAIN_CHUNK_STEP_ALGORITHM_VERSION, TERRAIN_STEP_NAME, terrain_step_ledger
from world.terrain_material_step import TERRAIN_MATERIAL_STEP_ALGORITHM_VERSION, TERRAIN_MATERIAL_STEP_NAME

COMMITTED_TERRAIN_V5_CONVERTER_SOURCES_SHA256 = '27d47305a7e77fd79732f602863a4537be066350aae64b786c010f24ea305058'
COMMITTED_TERRAIN_MATERIAL_V1_CONVERTER_SOURCES_SHA256 = 'e8ef7c215de6d035cafd13519cbd1c4d5325c49de80d08ff65da0a8f0f0848f8'
TERRAIN_V5_ALGORITHM_VERSION = 5
SYNTHETIC_INPUT_SHA256S = ['a' * 64, 'b' * 64]
SYNTHETIC_TERRAIN_CONFIG = {'chunksFingerprint': 'c' * 64, 'cachedSectorBoundsPolicy': 'require-xy-preserve-z-discrepancies', 'seamNeighbours': {},
                            'seamRulesSha256': 'd' * 64}


def step_closure(step):
    return process_scripts_source_index().closure_relative_paths(step_source_modules('world', step))


class TerrainRestageTests(unittest.TestCase):
    def test_the_step_versions_are_terrain_6_terrain_material_2_and_lighting_still_15(self):
        self.assertEqual((TERRAIN_CHUNK_STEP_ALGORITHM_VERSION, TERRAIN_MATERIAL_STEP_ALGORITHM_VERSION, LIGHTING_STEP_ALGORITHM_VERSION), (6, 2, 15))

    def test_the_source_closures_hold_the_recipe_the_selection_and_the_shared_sector_reader(self):
        self.assertLessEqual({'world/terrain_layer_tex_coords.py', 'world/terrain_layers.py', 'world/terrain_sector_layer_selection.py'},
                             set(step_closure(TERRAIN_STEP_NAME)))
        self.assertLessEqual({'world/terrain_tile_layer_selection.py', 'world/terrain_sector_layer_groups.py', 'world/terrain_sector_serialization.py',
                              'world/terrain_layer_coverage.py', 'world/terrain_layer_selection_inputs.py'}, set(step_closure(TERRAIN_MATERIAL_STEP_NAME)))
        self.assertIn('world/terrain_sector_serialization.py', step_closure('lighting'))

    def test_every_terrain_and_terrain_material_unit_restages_because_its_version_and_source_closure_moved(self):
        self.assertNotEqual(step_converter_sources_sha256('world', TERRAIN_STEP_NAME), COMMITTED_TERRAIN_V5_CONVERTER_SOURCES_SHA256)
        self.assertNotEqual(step_converter_sources_sha256('world', TERRAIN_MATERIAL_STEP_NAME), COMMITTED_TERRAIN_MATERIAL_V1_CONVERTER_SOURCES_SHA256)
        project_root = scratch_work_root(self, 'terrain-restage-')
        current = terrain_step_ledger(project_root)
        previous = UnitLedger(lane_work_root(project_root, 'world'), TERRAIN_STEP_NAME, TERRAIN_V5_ALGORITHM_VERSION)
        self.assertNotEqual(current.unit_fingerprint(SYNTHETIC_INPUT_SHA256S, SYNTHETIC_TERRAIN_CONFIG),
                            previous.unit_fingerprint(SYNTHETIC_INPUT_SHA256S, SYNTHETIC_TERRAIN_CONFIG))
        self.assertFalse(current.has_current_versions({'algorithmVersion': TERRAIN_V5_ALGORITHM_VERSION,
                                                       'converterSourcesSha256': COMMITTED_TERRAIN_V5_CONVERTER_SOURCES_SHA256}))


if __name__ == '__main__':
    unittest.main()
