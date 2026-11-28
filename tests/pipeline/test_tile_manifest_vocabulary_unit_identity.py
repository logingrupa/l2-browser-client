from contextlib import ExitStack
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from native_store.tile_manifest_validation import VOCABULARY_FILE, load_tile_manifest_vocabulary
from world import bsp_step, minimap_step, mover_step, terrain_chunk_step, tile_manifest_step
from world.mover_step import mover_ledger, mover_unit_config
from world.terrain_chunk_step import TerrainUnit
from world.tile_manifest_step import tile_manifest_ledger, tile_manifest_unit_config

VOCABULARY_KEY = 'tileManifestVocabularySha256'
LOCKED_SOURCE_SHA256 = 'e' * 64
VOCABULARY_READING_STEP_MODULES = (bsp_step, minimap_step, mover_step, terrain_chunk_step, tile_manifest_step)
MANIFEST_UPSTREAM_STEPS = ('meshes', 'bsp', 'collision', 'movers', 'bsp-visibility', 'emitters', 'audio', 'lighting', 'minimap',
                           'static-mesh-materials', 'terrain-material')


def write_vocabulary_root(test_case, list_version_offset):
    temporary_directory = tempfile.TemporaryDirectory()
    test_case.addCleanup(temporary_directory.cleanup)
    document = json.loads((ROOT / VOCABULARY_FILE).read_text(encoding='utf-8'))
    document['listVersion'] += list_version_offset
    vocabulary_path = Path(temporary_directory.name) / VOCABULARY_FILE
    vocabulary_path.parent.mkdir(parents=True)
    vocabulary_path.write_text(json.dumps(document), encoding='utf-8')
    return Path(temporary_directory.name)


def manifest_unit_config():
    terrain_unit = TerrainUnit(None, 'tile:20_21', 'a' * 64, {}, [], 'b' * 64, {}, None, None)
    return tile_manifest_unit_config(terrain_unit, {step: (f'{step}-fingerprint', None) for step in MANIFEST_UPSTREAM_STEPS}, 'c' * 64)


def mover_config():
    return mover_unit_config('c' * 64, 'd' * 64)


class TileManifestVocabularyUnitIdentityTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.project_root = Path(temporary_directory.name)
        self.vocabularies = [load_tile_manifest_vocabulary(write_vocabulary_root(self, offset)) for offset in (0, 1)]

    def fingerprints_under_each_vocabulary(self, ledger, build_config):
        fingerprints = []
        for vocabulary in self.vocabularies:
            with ExitStack() as patches:
                for module in VOCABULARY_READING_STEP_MODULES:
                    patches.enter_context(patch.object(module, 'load_tile_manifest_vocabulary', return_value=vocabulary))
                fingerprints.append(ledger.unit_fingerprint([LOCKED_SOURCE_SHA256], build_config()))
        return fingerprints

    def test_a_changed_vocabulary_recipe_changes_the_manifest_unit_fingerprint(self):
        first, second = self.fingerprints_under_each_vocabulary(tile_manifest_ledger(self.project_root), manifest_unit_config)
        self.assertNotEqual(first, second)

    def test_a_changed_vocabulary_recipe_changes_the_mover_unit_fingerprint(self):
        first, second = self.fingerprints_under_each_vocabulary(mover_ledger(self.project_root), mover_config)
        self.assertNotEqual(first, second)

    def test_every_pure_validating_step_config_holds_the_recipe_digest(self):
        configs = {'manifest': manifest_unit_config(), 'movers': mover_config(), 'terrain': terrain_chunk_step.terrain_unit_config('c' * 64, [], 'f' * 64),
                   'bsp': bsp_step.bsp_unit_config('c' * 64, None), 'minimap': minimap_step.minimap_unit_config('a' * 64, 'b' * 64, 'c' * 64)}
        for step, config in configs.items():
            with self.subTest(step=step):
                self.assertEqual(config[VOCABULARY_KEY], load_tile_manifest_vocabulary().sha256)


if __name__ == '__main__':
    unittest.main()
