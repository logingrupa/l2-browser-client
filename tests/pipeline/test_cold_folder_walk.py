from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from native_store.cold_folder_walk import is_marker_leftover, remove_emptied_directories, walked_folder
from native_store.cold_move_manifest import reserved_name_of
from native_store.cold_move_schedule import ColdMoveStoppedForWindowError
from support.shared_lane_fixture import write_file


def stop_on_check(stopping_check):
    checks = []

    def require_before_next_window():
        checks.append(len(checks))
        if len(checks) == stopping_check:
            raise ColdMoveStoppedForWindowError('the window started')
    return checks, require_before_next_window


class ColdFolderWalkTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.folder = Path(temporary_directory.name).resolve()

    def test_the_walk_checks_the_window_before_each_directory_and_lists_files_folders_and_lock_folders(self):
        for relative in ('first.bin', 'nested/second.bin', 'nested/deeper/third.bin', 'nested/interprocess-locks/held.lock'):
            write_file(self.folder / relative, b'payload')
        walked = walked_folder(self.folder, lambda: None)
        self.assertEqual(([path.relative_to(self.folder).as_posix() for path in walked.files], len(walked.directories),
                          [path.name for path in walked.lock_folders]), (['first.bin', 'nested/deeper/third.bin', 'nested/second.bin'], 3, ['interprocess-locks']))
        checks, stop_on_the_second_directory = stop_on_check(2)
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'the window started'):
            walked_folder(self.folder, stop_on_the_second_directory)
        self.assertEqual(len(checks), 2)

    def test_reserved_names_match_in_any_letter_case_with_their_temporary_files(self):
        self.assertEqual([reserved_name_of(name) for name in ('Cold-Manifest.JSON', 'relocation-in-progress.json.x1.tmp', 'relocated-files.json.tmp',
                                                              'cold-manifest.restored.json', 'cold-manifest.json.bak', 'payload.bin')],
                         ['cold-manifest.json', 'relocation-in-progress.json', 'relocated-files.json', 'cold-manifest.restored.json', None, None])

    def test_a_marker_leftover_is_a_plain_file_named_after_the_marker(self):
        leftover = write_file(self.folder / 'relocation-in-progress.json.ab12.tmp', b'')
        (self.folder / 'relocation-in-progress.json.cd34.tmp').mkdir()
        self.assertEqual((is_marker_leftover(leftover), is_marker_leftover(self.folder / 'relocation-in-progress.json.cd34.tmp'),
                          is_marker_leftover(write_file(self.folder / 'other.tmp', b''))), (True, False, False))

    def test_emptied_directories_are_removed_deepest_first_with_a_window_check_per_batch(self):
        (self.folder / 'a' / 'b' / 'c').mkdir(parents=True)
        write_file(self.folder / 'kept' / 'file.bin', b'kept')
        directories = [self.folder / 'a', self.folder / 'a' / 'b', self.folder / 'a' / 'b' / 'c', self.folder / 'kept']
        checks = []
        remove_emptied_directories(directories, lambda: checks.append(True))
        self.assertEqual(((self.folder / 'a').exists(), (self.folder / 'kept' / 'file.bin').is_file(), len(checks)), (False, True, 1))
        _, stop_at_once = stop_on_check(1)
        (self.folder / 'later').mkdir()
        with self.assertRaises(ColdMoveStoppedForWindowError):
            remove_emptied_directories([self.folder / 'later'], stop_at_once)
        self.assertTrue((self.folder / 'later').is_dir())


if __name__ == '__main__':
    unittest.main()
