import subprocess
import sys
import tempfile
import unittest
from unittest import mock
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from remove_worktree_safely import WorktreeRemovalRefused, reparse_points_inside, remove_worktree_safely


def git(repository, *arguments):
    subprocess.run(['git', '-C', str(repository), *arguments], check=True, capture_output=True, text=True)


def create_junction(link, target):
    subprocess.run(['cmd', '/c', 'mklink', '/J', str(link), str(target)], check=True, capture_output=True, text=True)


@unittest.skipUnless(sys.platform == 'win32', 'junctions are a Windows reparse point')
class RemoveWorktreeSafelyTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.scratch = Path(directory.name)
        self.repository = self.scratch / 'repository'
        self.repository.mkdir()
        git(self.repository, 'init', '-q', '-b', 'main')
        (self.repository / 'readme.txt').write_text('base', encoding='utf-8')
        git(self.repository, 'add', 'readme.txt')
        git(self.repository, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '-m', 'base')
        self.worktree = self.scratch / 'worktree'
        git(self.repository, 'worktree', 'add', '-q', '-b', 'side', str(self.worktree))
        self.store = self.scratch / 'store'
        (self.store / 'hash').mkdir(parents=True)
        (self.store / 'catalog.json').write_text('{}', encoding='utf-8')
        (self.store / 'hash' / 'asset.bin').write_bytes(b'asset')

    def test_unlinks_a_nested_junction_on_its_own_and_keeps_every_file_it_points_to(self):
        (self.worktree / 'public').mkdir()
        create_junction(self.worktree / 'public' / 'l2', self.store)
        reported = []
        unlinked = remove_worktree_safely(self.repository, self.worktree, reported.append)
        self.assertEqual([path.name for path in unlinked], ['l2'])
        self.assertEqual(reported, [f'unlinking reparse point {unlinked[0]}'])
        self.assertFalse(self.worktree.exists())
        self.assertEqual(sorted(path.relative_to(self.store).as_posix() for path in self.store.rglob('*')), ['catalog.json', 'hash', 'hash/asset.bin'])

    def test_never_descends_into_a_junction_while_listing(self):
        create_junction(self.worktree / 'store-link', self.store)
        self.assertEqual([path.name for path in reparse_points_inside(self.worktree)], ['store-link'])

    def test_keeps_the_worktree_when_a_link_survives_unlinking(self):
        create_junction(self.worktree / 'store-link', self.store)
        with mock.patch('remove_worktree_safely.unlink_reparse_point'):
            with self.assertRaisesRegex(WorktreeRemovalRefused, 'reparse points remain'):
                remove_worktree_safely(self.repository, self.worktree, lambda message: None)
        self.assertTrue(self.worktree.exists())
        self.assertTrue((self.store / 'hash' / 'asset.bin').exists())

    def test_refuses_a_folder_that_is_not_a_worktree_of_the_repository(self):
        stranger = self.scratch / 'stranger'
        stranger.mkdir()
        with self.assertRaisesRegex(WorktreeRemovalRefused, 'is not a git worktree'):
            remove_worktree_safely(self.repository, stranger)
        self.assertTrue(stranger.exists())

    def test_refuses_the_main_worktree(self):
        with self.assertRaisesRegex(WorktreeRemovalRefused, 'is the main worktree'):
            remove_worktree_safely(self.repository, self.repository)
        self.assertTrue((self.repository / 'readme.txt').exists())


if __name__ == '__main__':
    unittest.main()
