import hashlib
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))
import native_actor_profiles as profiles
from actors.npc_family_clip_resolution import clip_names_file_bytes
from actors.npc_profile_model_clip_pins import model_clip_names_of_files
from native_catalog.ue2 import FormatError
from support.npc_profile_recipe_fixture import (SYNTHETIC_CLIP_NAMES_FILE, SYNTHETIC_MODEL_CATALOG_ID, committed_npc_profiles_recipe,
                                                committed_npc_profiles_recipe_with_synthetic_model)


class NpcProfileModelClipPinTests(unittest.TestCase):
    def test_model_clip_names_pin_exactly_the_model_catalog_ids_of_the_profiles_by_clip_names_sha256(self):
        pinned = committed_npc_profiles_recipe_with_synthetic_model()
        self.assertEqual(profiles._recipe(pinned)['modelClipNames'], {SYNTHETIC_MODEL_CATALOG_ID: hashlib.sha256(SYNTHETIC_CLIP_NAMES_FILE).hexdigest()})
        uncovered = {**pinned, 'modelClipNames': {}}
        extra = {**pinned, 'modelClipNames': {**pinned['modelClipNames'], 'npc-model:' + 'd' * 64: 'e' * 64}}
        absent = {key: value for key, value in pinned.items() if key != 'modelClipNames'}
        modelless_with_pins = {**committed_npc_profiles_recipe(), 'modelClipNames': pinned['modelClipNames']}
        for label, value in (('uncovered', uncovered), ('extra', extra), ('absent', absent), ('modelless', modelless_with_pins)):
            with self.subTest(label=label), self.assertRaisesRegex(FormatError, 'modelClipNames must name exactly the modelCatalogId'):
                profiles._recipe(value)
        with self.assertRaisesRegex(FormatError, 'clip-names.json sha256'):
            profiles._recipe({**pinned, 'modelClipNames': {SYNTHETIC_MODEL_CATALOG_ID: 'not a sha256'}})

    def test_the_clip_names_files_must_be_the_pinned_bytes_of_exactly_the_pinned_models(self):
        pinned = profiles._recipe(committed_npc_profiles_recipe_with_synthetic_model())
        self.assertEqual(model_clip_names_of_files(pinned, {SYNTHETIC_MODEL_CATALOG_ID: SYNTHETIC_CLIP_NAMES_FILE}),
                         {SYNTHETIC_MODEL_CATALOG_ID: ['synthetic_run', 'synthetic_wait']})
        with self.assertRaisesRegex(FormatError, 'differs from the recipe modelClipNames sha256'):
            model_clip_names_of_files(pinned, {SYNTHETIC_MODEL_CATALOG_ID: clip_names_file_bytes(['synthetic_walk'])})
        for files in ({}, {SYNTHETIC_MODEL_CATALOG_ID: SYNTHETIC_CLIP_NAMES_FILE, 'npc-model:' + 'd' * 64: SYNTHETIC_CLIP_NAMES_FILE}):
            with self.subTest(files=sorted(files)), self.assertRaisesRegex(FormatError, 'must cover exactly the recipe modelClipNames'):
                model_clip_names_of_files(pinned, files)


if __name__ == '__main__':
    unittest.main()
