from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from native_store import interprocess_lock
from native_store.interprocess_lock import STORE_LOCK_KEY_PREFIX, lock_file_path
import stage_native_animation_audio
import stage_native_combat_audio
import stage_native_players
import stage_native_runtime
import stage_native_stepsound_package


class StageWriterPublishLockTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.project_root = Path(temporary_directory.name).resolve()
        self.store_root = self.project_root / 'public' / 'l2'
        self.store_root.mkdir(parents=True)
        self.store_lock_path = lock_file_path(self.project_root / 'artifacts' / 'interprocess-locks',
                                              STORE_LOCK_KEY_PREFIX + self.store_root.as_posix())

    def held_lock_during(self, module, unlocked_function_name, run_stage):
        held_lock_paths = []
        with patch.object(module, unlocked_function_name, side_effect=lambda *arguments, **options: held_lock_paths.append(
                interprocess_lock.held_lock_file_path)):
            run_stage()
        return held_lock_paths

    def test_every_public_l2_stage_writer_holds_the_shared_store_publish_lock_while_it_stages(self):
        bundle_writers = (stage_native_stepsound_package, stage_native_combat_audio, stage_native_animation_audio)
        for module in bundle_writers:
            with self.subTest(writer=module.__name__):
                self.assertEqual(self.held_lock_during(module, 'stage_without_publish_lock', lambda: module.stage(
                    self.project_root / 'bundle', 'a' * 64, 'b' * 64, root=self.project_root)), [self.store_lock_path])
        with self.subTest(writer='stage_native_players'):
            self.assertEqual(self.held_lock_during(stage_native_players, 'stage_without_publish_lock', lambda: stage_native_players.stage(
                self.project_root / 'recipe.json', self.store_root, 'b' * 64)), [self.store_lock_path])
        with self.subTest(writer='stage_native_runtime'):
            self.assertEqual(self.held_lock_during(stage_native_runtime, 'stage_runtime_without_publish_lock', lambda: stage_native_runtime.stage_runtime(
                self.project_root / 'migration', self.store_root)), [self.store_lock_path])
        self.assertIsNone(interprocess_lock.held_lock_file_path)


if __name__ == '__main__':
    unittest.main()
