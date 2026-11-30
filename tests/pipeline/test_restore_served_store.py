import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from native_store import restore_served_store as restore_command
from native_store.restore_served_store import RestoreServedStoreRefusedError, restore_served_store, served_catalog_bytes
from native_store.verified_file_writes import CatalogWriteError, sha256_hex
from test_merge_lane_store import LANE_MODEL_RECORD, LaneStoreFixture, relative_resource, snapshot_tree, write_file


def file_bytes(root):
    return {relative: payload for relative, (payload, _) in snapshot_tree(root).items()}


class RestoreServedStoreTests(unittest.TestCase):
    def setUp(self):
        self.fixture = LaneStoreFixture(self)
        self.target_root = self.fixture.temporary_root / 'served' / 'public' / 'l2'
        self.target_root.mkdir(parents=True)
        self.lane_catalog = json.loads((self.fixture.lane_root / 'catalog.json').read_bytes())

    def restore(self, plan_only=False):
        return restore_served_store(self.fixture.lane_root, self.target_root, plan_only)

    def test_an_emptied_served_store_restores_to_the_same_catalog_and_files(self):
        first = self.restore()
        restored = file_bytes(self.target_root)
        self.assertEqual(restored['catalog.json'], served_catalog_bytes({'models': self.lane_catalog['models']}))
        self.assertEqual((first['recordsBySlice'], first['catalogSha256']), ({'models': 1}, sha256_hex(restored['catalog.json'])))
        self.assertNotIn('sourceCatalogSha256', json.loads(restored['catalog.json']))
        self.assertEqual({relative for relative in restored if relative != 'catalog.json'},
                         {relative_resource(path) for path in self.fixture.lane_files})
        (self.target_root / 'catalog.json').unlink()
        (self.target_root / relative_resource(LANE_MODEL_RECORD['model'])).unlink()
        second = self.restore()
        self.assertEqual(file_bytes(self.target_root), restored)
        self.assertEqual((second['filesToRestore'], second['filesAlreadyInPlace'], second['filesWritten']), (1, 1, 2))

    def test_a_plan_writes_nothing_and_counts_the_files_to_restore(self):
        report = self.restore(plan_only=True)
        self.assertEqual((report['planOnly'], report['filesToRestore'], report['filesAlreadyInPlace']), (True, 2, 0))
        self.assertNotIn('filesWritten', report)
        self.assertEqual(file_bytes(self.target_root), {})

    def test_a_corrupt_lane_file_is_refused_before_any_write(self):
        write_file(self.fixture.lane_root / relative_resource(LANE_MODEL_RECORD['model']), b'a flipped lane file')
        with self.assertRaisesRegex(CatalogWriteError, 'pinned store file SHA-256 differs from its pin'):
            self.restore()
        self.assertEqual(file_bytes(self.target_root), {})

    def test_a_served_store_that_still_has_a_catalog_is_refused(self):
        write_file(self.target_root / 'catalog.json', b'{"schemaVersion": 1, "models": []}')
        snapshot = snapshot_tree(self.target_root)
        with self.assertRaisesRegex(RestoreServedStoreRefusedError, '^the served store still has a catalog'):
            self.restore()
        self.assertEqual(snapshot_tree(self.target_root), snapshot)

    def test_a_served_file_with_other_bytes_at_a_pinned_path_is_refused_and_kept(self):
        stale_path = self.target_root / relative_resource(LANE_MODEL_RECORD['model'])
        write_file(stale_path, b'bytes another build left here')
        with self.assertRaisesRegex(CatalogWriteError, '^Existing immutable store file differs; preserved: '):
            self.restore()
        self.assertEqual((stale_path.read_bytes(), (self.target_root / 'catalog.json').exists()), (b'bytes another build left here', False))


class RestoreServedStoreCommandLineTests(unittest.TestCase):
    def setUp(self):
        self.fixture = LaneStoreFixture(self)
        self.addCleanup(os.chdir, os.getcwd())
        self.main_checkout = self.fixture.temporary_root / 'main-checkout'
        self.main_checkout.mkdir()
        subprocess.run(['git', 'init', '--quiet', str(self.main_checkout)], check=True, capture_output=True)
        (self.main_checkout / 'public' / 'l2').mkdir(parents=True)

    def run_main_in(self, current_directory, arguments, script_checkout):
        os.chdir(current_directory)
        output, errors = io.StringIO(), io.StringIO()
        with (patch.object(restore_command, 'run_at_below_normal_priority'), patch.object(restore_command, 'SCRIPT_CHECKOUT_ROOT', script_checkout),
              contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors)):
            exit_code = restore_command.main(arguments)
        return exit_code, output.getvalue(), errors.getvalue()

    def test_the_main_checkout_restores_public_l2_and_a_linked_worktree_is_refused(self):
        arguments = ['--lane-store', str(self.fixture.lane_root), '--target', 'public/l2']
        exit_code, output, errors = self.run_main_in(ROOT, arguments, self.main_checkout)
        self.assertEqual((exit_code, output), (1, ''))
        self.assertIn('runs only in the main checkout', errors)
        exit_code, output, errors = self.run_main_in(self.main_checkout, arguments, self.main_checkout)
        self.assertEqual((exit_code, errors, json.loads(output)['recordsBySlice']), (0, '', {'models': 1}))
        self.assertTrue((self.main_checkout / 'public' / 'l2' / 'catalog.json').is_file())


if __name__ == '__main__':
    unittest.main()
