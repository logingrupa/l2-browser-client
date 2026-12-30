import hashlib
import json
from pathlib import Path
import shutil
import sys
import unittest

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPOSITORY_ROOT / 'scripts'))
sys.path.insert(0, str(REPOSITORY_ROOT / 'tests' / 'pipeline'))

from actors.actor_unit_inventory import NPC_MODEL_UNIT_KIND, conversion_unit_key
from actors.sealed_unit_outputs import SealedUnitOutputError
from native_store.store_paths import lane_work_root
from support.npc_batch_fixture import NpcBatchFixture


class NpcBatchModelClipNamesTests(NpcBatchFixture):
    def sealed_pack_recipe(self):
        [pack_receipt] = sorted(lane_work_root(self.project_root, 'actors').glob('*/npc-profile-pack/receipt.json'))
        return json.loads(pack_receipt.read_bytes())['config']['recipe']

    def test_each_converted_model_seals_its_sorted_clip_names_next_to_its_archive(self):
        self.run_slice()
        for selection in self.selections:
            with self.subTest(mesh=selection['mesh']):
                step_directory = self.model_step_directory(selection)
                self.assertEqual(json.loads((step_directory / 'clip-names.json').read_bytes()), ['synthetic_run', 'synthetic_wait'])
                receipt = json.loads((step_directory / 'receipt.json').read_bytes())
                self.assertEqual([output['path'].rsplit('/', 1)[-1] for output in receipt['outputs']], ['asset.l2asset', 'clip-names.json'])

    def test_the_pack_recipe_pins_the_sealed_clip_names_of_each_member_model(self):
        self.run_slice()
        self.assertEqual(self.sealed_pack_recipe()['modelClipNames'], {
            conversion_unit_key(NPC_MODEL_UNIT_KIND, selection): hashlib.sha256((self.model_step_directory(selection) / 'clip-names.json').read_bytes()).hexdigest()
            for selection in self.selections})

    def test_a_member_model_whose_clips_change_misses_the_pack_cache(self):
        self.run_slice()
        shutil.rmtree(self.model_step_directory(self.selections[1]))
        self.converter.animation_names = ('synthetic_walk',)
        result = self.run_slice()
        self.assertEqual([(outcome['status'], outcome['cacheHit']) for outcome in result['packOutcomes']], [('pass', False)])
        changed_unit_key = conversion_unit_key(NPC_MODEL_UNIT_KIND, self.selections[1])
        self.assertEqual(self.sealed_pack_recipe()['modelClipNames'][changed_unit_key],
                         hashlib.sha256((self.model_step_directory(self.selections[1]) / 'clip-names.json').read_bytes()).hexdigest())

    def test_a_clip_names_file_that_differs_from_its_model_receipt_is_refused(self):
        self.run_slice()
        clip_names_path = self.model_step_directory(self.selections[0]) / 'clip-names.json'
        clip_names_path.write_bytes(clip_names_path.read_bytes().replace(b'synthetic_run', b'synthetic_rux'))
        with self.assertRaisesRegex(SealedUnitOutputError, 'clip-names.json differs from its receipt'):
            self.run_slice()


if __name__ == '__main__':
    unittest.main()
