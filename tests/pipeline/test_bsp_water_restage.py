from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_store.converter_source_closure import process_scripts_source_index
from native_store.step_source_modules import WORLD_STEP_SOURCE_MODULES, step_converter_sources_sha256, step_source_modules
from world.bsp_step import BSP_STEP_NAME, bsp_ledger
from synthetic_class_scripts import scratch_work_root

COMMITTED_BSP_V9_CONVERTER_SOURCES_SHA256 = '6e2ab78f49d4dd61e48ae97c22bef451b4b70ed6d4f9fea2f1d20a50c8db0ffe'
BSP_V9_ALGORITHM_VERSION = 9
WATER_SNAP_SOURCE = 'world/bsp_chunk_geometry.py'
STEPS_RESTAGED_BY_THE_WATER_SNAP = {'bsp', 'bsp-visibility', 'collision', 'lighting', 'manifest', 'shared-sky'}


def step_closure(step):
    return set(process_scripts_source_index().closure_relative_paths(step_source_modules('world', step)))


class BspWaterRestageTests(unittest.TestCase):
    def test_exactly_the_steps_whose_closure_holds_the_snap_source_restage(self):
        holders = {step for step in WORLD_STEP_SOURCE_MODULES if WATER_SNAP_SOURCE in step_closure(step)}
        self.assertEqual(holders, STEPS_RESTAGED_BY_THE_WATER_SNAP)

    def test_every_bsp_unit_restages_because_its_version_and_source_closure_moved(self):
        self.assertNotEqual(step_converter_sources_sha256('world', BSP_STEP_NAME), COMMITTED_BSP_V9_CONVERTER_SOURCES_SHA256)
        self.assertFalse(bsp_ledger(scratch_work_root(self, 'bsp-restage-')).has_current_versions(
            {'algorithmVersion': BSP_V9_ALGORITHM_VERSION, 'converterSourcesSha256': COMMITTED_BSP_V9_CONVERTER_SOURCES_SHA256}))


if __name__ == '__main__':
    unittest.main()
