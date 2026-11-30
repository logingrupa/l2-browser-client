import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from native_store import interprocess_lock as interprocess_lock_module
from native_store import relink_shared_store_copies as relinking_command
from native_store.interprocess_lock import (ARTIFACTS_FOLDER_NAME, INTERPROCESS_LOCK_FOLDER_NAME, STORE_LOCK_KEY_PREFIX, lane_sharing_lock,
                                            lock_file_path)
from support.shared_lane_fixture import file_number, link_count, payload_of, write_file

ARCHIVE = payload_of('archive')
ARCHIVE_RELATIVE = 'a' * 64 + '/model.glb'
LANE_NAMES = ('actors', 'world')


class SharedStoreRelinkingCommandTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.temporary_root = Path(temporary_directory.name).resolve()
        self.project = self.temporary_root / 'main-checkout'
        self.shared_root = self.project / 'public' / 'l2'
        self.lane_stores_root = self.project / 'artifacts' / 'lane-store'
        self.lane_files = [write_file(self.lane_stores_root / lane_name / 'l2' / lane_name / ARCHIVE_RELATIVE, ARCHIVE) for lane_name in LANE_NAMES]
        self.shared_files = [write_file(self.shared_root / lane_name / ARCHIVE_RELATIVE, ARCHIVE) for lane_name in LANE_NAMES]
        subprocess.run(['git', 'init', '--quiet', str(self.project)], check=True, capture_output=True)
        self.addCleanup(os.chdir, os.getcwd())

    def lane_work_root(self, lane_name):
        return self.lane_stores_root / lane_name / 'work'

    def run_main_in(self, current_directory, *arguments):
        os.chdir(current_directory)
        output, errors = io.StringIO(), io.StringIO()
        with (patch.object(relinking_command, 'run_at_below_normal_priority'), contextlib.redirect_stdout(output),
              contextlib.redirect_stderr(errors)):
            exit_code = relinking_command.main([str(argument) for argument in arguments])
        return exit_code, output.getvalue(), errors.getvalue()

    def shared_names_are_separate_files(self):
        return [link_count(path) for path in self.shared_files] == [1, 1]

    def test_a_real_run_from_a_linked_worktree_or_outside_a_checkout_is_refused_before_any_name_changes(self):
        not_a_checkout = self.temporary_root / 'not-a-checkout'
        not_a_checkout.mkdir()
        with patch.dict(os.environ, {'GIT_CEILING_DIRECTORIES': str(self.temporary_root)}):
            outside = self.run_main_in(not_a_checkout, self.shared_root, self.lane_stores_root)
        linked_worktree = self.run_main_in(ROOT, self.shared_root, self.lane_stores_root)
        self.assertEqual((outside[0], linked_worktree[0]), (1, 1))
        self.assertIn('not a git checkout', outside[2])
        self.assertIn('is written only from the main checkout', linked_worktree[2])
        self.assertTrue(self.shared_names_are_separate_files())

    def test_a_real_run_on_a_store_other_than_public_l2_of_the_main_checkout_is_refused(self):
        other_shared_root = self.temporary_root / 'other' / 'public' / 'l2'
        other_shared_root.mkdir(parents=True)
        exit_code, output, errors = self.run_main_in(self.project, other_shared_root, self.lane_stores_root)
        self.assertEqual((exit_code, output), (1, ''))
        self.assertIn('must be public/l2 of the main checkout', errors)

    def test_a_real_run_holds_every_lane_lock_and_the_shared_store_lock_while_it_links(self):
        held_while_relinking = {}
        relink = relinking_command.relink_shared_store_copies
        taken_lane_locks = []
        take_lane_sharing_lock = relinking_command.lane_sharing_lock

        def record_the_lane_lock(lane_work_root):
            taken_lane_locks.append(Path(lane_work_root))
            return take_lane_sharing_lock(lane_work_root)

        def relink_recording_the_held_store_lock(*arguments):
            held_while_relinking['store'] = interprocess_lock_module.held_lock_file_path
            return relink(*arguments)

        with (patch.object(relinking_command, 'lane_sharing_lock', record_the_lane_lock),
              patch.object(relinking_command, 'relink_shared_store_copies', relink_recording_the_held_store_lock)):
            exit_code, output, errors = self.run_main_in(self.project, 'public/l2', self.lane_stores_root)
        self.assertEqual((exit_code, errors, json.loads(output)['relinkedNames']), (0, '', 2))
        self.assertEqual(taken_lane_locks, [self.lane_work_root(lane_name) for lane_name in LANE_NAMES])
        real_shared_root = Path(os.path.realpath(self.shared_root))
        self.assertEqual(held_while_relinking['store'], lock_file_path(self.project / ARTIFACTS_FOLDER_NAME / INTERPROCESS_LOCK_FOLDER_NAME,
                                                                       STORE_LOCK_KEY_PREFIX + real_shared_root.as_posix()))
        self.assertEqual([file_number(path) for path in self.shared_files], [file_number(path) for path in self.lane_files])

    def test_one_busy_lane_refuses_the_whole_run_before_any_name_changes_and_the_locks_taken_are_released(self):
        with lane_sharing_lock(self.lane_work_root('world')):
            exit_code, output, errors = self.run_main_in(self.project, 'public/l2', self.lane_stores_root)
        self.assertEqual((exit_code, output), (1, ''))
        self.assertIn('lane world is in use', errors)
        self.assertTrue(self.shared_names_are_separate_files())
        with lane_sharing_lock(self.lane_work_root('actors')):
            pass
        self.assertEqual(self.run_main_in(self.project, 'public/l2', self.lane_stores_root)[0], 0)


if __name__ == '__main__':
    unittest.main()
