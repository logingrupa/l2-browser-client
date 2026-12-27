from pathlib import Path, PurePosixPath, PureWindowsPath
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from actors.actor_sound_lane_inputs import config_file_input_path, decoded_table_input_path, original_table_input_path
from actors.actor_sound_table_layouts import ACTOR_SOUND_TABLE_LAYOUTS
from actors.combat_sound_route_recipe import read_combat_sound_route_recipe
from native_store.store_paths import REPOSITORY_ROOT, lane_folder

WINDOWS_MAX_PATH = 260
DELIBERATELY_LONG_WORKTREE_ROOT_LENGTH = 100
DELIBERATELY_LONG_WORKTREE_ROOT = 'C:/' + 'w' * (DELIBERATELY_LONG_WORKTREE_ROOT_LENGTH - len('C:/'))
ACTORS_LANE_NAME = 'actors'
SHA256_LENGTH_NAME = 'f' * 64
TEMPORARY_WRITE_PROBE_NAME = 'probe'


def temporary_write_name_extra_length():
    with tempfile.TemporaryDirectory() as directory, tempfile.NamedTemporaryFile(dir=directory, prefix=TEMPORARY_WRITE_PROBE_NAME + '.',
                                                                                 suffix='.tmp') as probe:
        return len(PureWindowsPath(probe.name).name) - len(TEMPORARY_WRITE_PROBE_NAME)


def route_recipe_config_file_names():
    document = read_combat_sound_route_recipe(REPOSITORY_ROOT)['document']
    settings = document['configRoutes'] + [route['configSettings'] for route in document['sharedFieldRoutes'] if 'configSettings' in route]
    return {PurePosixPath(setting['file']).name for setting in settings}


def actor_sound_lane_input_paths(worktree_root):
    actors_lane_folder = lane_folder(worktree_root, ACTORS_LANE_NAME)
    paths = [path for table_name in ACTOR_SOUND_TABLE_LAYOUTS for path in (original_table_input_path(actors_lane_folder, SHA256_LENGTH_NAME, table_name),
                                                                           decoded_table_input_path(actors_lane_folder, SHA256_LENGTH_NAME, table_name))]
    return paths + [config_file_input_path(actors_lane_folder, SHA256_LENGTH_NAME, name) for name in route_recipe_config_file_names()]


class ActorSoundLaneInputPathLengthTests(unittest.TestCase):
    def test_the_longest_table_input_with_its_temporary_write_suffix_stays_under_the_windows_path_limit_below_a_long_worktree_root(self):
        longest_path = max((str(PureWindowsPath(path)) for path in actor_sound_lane_input_paths(DELIBERATELY_LONG_WORKTREE_ROOT)), key=len)
        self.assertLess(len(longest_path) + temporary_write_name_extra_length(), WINDOWS_MAX_PATH, longest_path)

    def test_the_decoded_copy_is_named_by_its_own_content_hash_without_the_source_hash_level(self):
        decoded_path = decoded_table_input_path(Path('lane'), 'e' * 64, 'npcgrp')
        self.assertEqual(decoded_path.as_posix(), f'lane/work/actor-sounds/tables/decoded/{"e" * 64}/npcgrp.json')


if __name__ == '__main__':
    unittest.main()
