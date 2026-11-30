import argparse
import os
import stat
import subprocess
import sys
from pathlib import Path

REMOVE_WORKTREE_SAFELY_DESCRIPTION = ('Remove a git worktree only after every junction or symbolic link inside it is unlinked on its own, '
                                      'so no recursive delete can reach the folder a link points to.')


class WorktreeRemovalRefused(Exception):
    pass


def is_reparse_point(path):
    attributes = getattr(os.lstat(path), 'st_file_attributes', 0)
    return path.is_symlink() or path.is_junction() or bool(attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def reparse_points_inside(root):
    found = []
    pending = [root]
    while pending:
        directory = pending.pop()
        with os.scandir(directory) as entries:
            for entry in entries:
                path = Path(entry.path)
                if is_reparse_point(path):
                    found.append(path)
                elif entry.is_dir(follow_symlinks=False):
                    pending.append(path)
    return sorted(found)


def registered_worktrees(repository):
    listing = subprocess.run(['git', '-C', str(repository), 'worktree', 'list', '--porcelain'], check=True, capture_output=True, text=True).stdout
    return [Path(line.removeprefix('worktree ')).resolve() for line in listing.splitlines() if line.startswith('worktree ')]


def require_removable_worktree(repository, worktree):
    worktrees = registered_worktrees(repository)
    if worktree not in worktrees:
        raise WorktreeRemovalRefused(f'{worktree} is not a git worktree of {repository}')
    if worktree == worktrees[0]:
        raise WorktreeRemovalRefused(f'{worktree} is the main worktree, which is never removed')


def unlink_reparse_point(path):
    if path.is_dir():
        os.rmdir(path)
    else:
        os.unlink(path)


def remove_worktree_safely(repository, worktree, report=print):
    worktree = worktree.resolve()
    require_removable_worktree(repository, worktree)
    links = reparse_points_inside(worktree)
    for link in links:
        report(f'unlinking reparse point {link}')
        unlink_reparse_point(link)
    remaining = reparse_points_inside(worktree)
    if remaining:
        raise WorktreeRemovalRefused('reparse points remain, so the worktree is kept: ' + ', '.join(str(path) for path in remaining))
    subprocess.run(['git', '-C', str(repository), 'worktree', 'remove', str(worktree)], check=True)
    return links


def main():
    parser = argparse.ArgumentParser(description=REMOVE_WORKTREE_SAFELY_DESCRIPTION)
    parser.add_argument('worktree', type=Path, help='The worktree folder to remove')
    parser.add_argument('--repository', type=Path, default=Path(__file__).resolve().parents[1], help='Any checkout of the repository')
    arguments = parser.parse_args()
    try:
        remove_worktree_safely(arguments.repository, arguments.worktree)
    except WorktreeRemovalRefused as refusal:
        print(f'Refused: {refusal}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
