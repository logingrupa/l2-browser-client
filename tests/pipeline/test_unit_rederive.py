import hashlib
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from native_store import store_paths
from native_store.converter_source_closure import process_scripts_source_index
from native_store.step_source_modules import STEP_SOURCE_MODULES_BY_LANE
from native_store.store_paths import PIPELINE_TEST_RUN_ENVIRONMENT_VARIABLE, RealLaneStoreWriteRefusedError
from native_store.unit_ledger import UnitLedger, UnitLedgerError
from world.unit_rederive import remove_unit_seal

UNIT_KEY = 'tile:20_21'
INPUT_SHA256 = 'a' * 64
UNIT_CONFIG = {'chunkSize': 4}
OUTPUT_PATH = 'l2/tiles/tile.json'
OUTPUT_BYTES = b'{"tile":"20_21"}\n'


def snapshot_tree(root):
    return {path.relative_to(root).as_posix(): (path.read_bytes(), path.stat().st_mtime_ns) for path in root.rglob('*') if path.is_file()}


class RemoveUnitSealTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.project = Path(temporary_directory.name).resolve() / 'project'
        (self.project / 'artifacts').mkdir(parents=True)
        self.lane_folder = self.project / 'artifacts' / 'lane-store' / 'world'

    def ledger(self, step='raw'):
        return UnitLedger(self.lane_folder / 'work', step, 1, host='DATABASE-PC')

    def begin_and_seal(self, ledger):
        fingerprint = ledger.unit_fingerprint([INPUT_SHA256], UNIT_CONFIG)
        ledger.begin(UNIT_KEY, fingerprint)
        output_path = self.lane_folder / OUTPUT_PATH
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_bytes(OUTPUT_BYTES)
        output = {'path': OUTPUT_PATH, 'sha256': hashlib.sha256(OUTPUT_BYTES).hexdigest(), 'bytes': len(OUTPUT_BYTES)}
        ledger.seal(UNIT_KEY, fingerprint, {'config': UNIT_CONFIG, 'inputs': [{'path': 'maps/20_21.unr', 'sha256': INPUT_SHA256}],
                                            'outputs': [output], 'gapRows': []})
        return fingerprint

    def test_removing_the_seal_makes_the_unit_unsealed_and_the_same_fingerprint_begins_and_seals_again(self):
        ledger = self.ledger()
        fingerprint = self.begin_and_seal(ledger)
        step_directory = ledger.unit_step_directory(UNIT_KEY)
        self.assertEqual(remove_unit_seal(ledger, UNIT_KEY), step_directory / 'complete.json')
        self.assertEqual(sorted(path.name for path in step_directory.iterdir()), ['owner.json', 'receipt.json'])
        self.assertIsNone(ledger.sealed_receipt(UNIT_KEY))
        self.assertFalse(ledger.is_sealed(UNIT_KEY, fingerprint))
        self.assertEqual(self.begin_and_seal(ledger), fingerprint)
        self.assertTrue(ledger.is_sealed(UNIT_KEY, fingerprint))

    def test_a_key_outside_the_ledger_and_a_unit_without_a_seal_are_refused_without_a_write(self):
        ledger = self.ledger()
        self.begin_and_seal(ledger)
        before = snapshot_tree(self.lane_folder)
        for unit_key in ('tile:../x', '../tile__20_21', 'tile:a/b', 'tile:..'):
            with self.subTest(unit_key=unit_key), self.assertRaises(UnitLedgerError):
                remove_unit_seal(ledger, unit_key)
        with self.assertRaisesRegex(UnitLedgerError, 'has no seal to remove'):
            remove_unit_seal(ledger, 'tile:20_22')
        with self.assertRaisesRegex(UnitLedgerError, 'has no seal to remove'):
            remove_unit_seal(self.ledger(step='terrain'), UNIT_KEY)
        self.assertEqual(snapshot_tree(self.lane_folder), before)

    def test_a_pipeline_test_run_refuses_to_remove_a_seal_in_the_real_lane_stores(self):
        ledger = self.ledger()
        self.begin_and_seal(ledger)
        with patch.dict(os.environ, {PIPELINE_TEST_RUN_ENVIRONMENT_VARIABLE: '1'}), \
                patch.object(store_paths, 'REAL_LANE_STORES_FOLDER', self.project / 'artifacts' / 'lane-store'), \
                self.assertRaisesRegex(RealLaneStoreWriteRefusedError, 'may not write the real lane stores'):
            remove_unit_seal(ledger, UNIT_KEY)
        self.assertIsNotNone(ledger.sealed_receipt(UNIT_KEY))


class UnitRederiveClosureTests(unittest.TestCase):
    def test_no_step_closure_holds_the_seal_removal_module(self):
        index = process_scripts_source_index()
        for lane_name, steps in STEP_SOURCE_MODULES_BY_LANE.items():
            for step, modules in steps.items():
                with self.subTest(lane=lane_name, step=step):
                    self.assertNotIn('world/unit_rederive.py', index.closure_relative_paths(modules))


if __name__ == '__main__':
    unittest.main()
