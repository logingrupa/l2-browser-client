import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
import native_batch  # noqa: E402

MODELS = ROOT / 'artifacts/native-parity/research/dev-sheet-audio-20261107/models'
MAIN_LOCK = ROOT / 'recipes/native-inputs.lock.json'
MAGIC_LOCK = ROOT / 'recipes/native-pipeline-magic.inputs.lock.json'
CHARGRP = '2bb52de25ef3558f51e458c0095efcd9c509dfd5b5695a269f268b5f235fbc0f'
CLASSES = {'MMagic': ('human-male-mystic', 8), 'FMagic': ('human-female-mystic', 9)}
HEIGHT_FITTING_AND_SCALE_OVERRIDE_KEYS = {'scale', 'height', 'drawScale', 'recenter', 'ground'}


def load(path):
    return json.loads(path.read_bytes())


class RecipeTests(unittest.TestCase):
    def test_lock_is_main_lock_subset_plus_one_additive_original(self):
        main = {row['relativePath']: row for row in load(MAIN_LOCK)['files']}
        magic = load(MAGIC_LOCK)
        rows = {row['relativePath']: row for row in magic['files']}
        self.assertNotIn('systextures/MMagic.utx', main)
        self.assertEqual({name for name in rows if name not in main}, {'systextures/MMagic.utx'})
        for name, row in rows.items():
            if name in main:
                self.assertEqual(row, main[name])
        self.assertEqual(rows['systextures/MMagic.utx']['sha256'], magic['additiveInputs'][0]['remoteSha256'])
        self.assertEqual([row['relativePath'] for row in magic['files']], sorted(rows, key=str.casefold))

    def test_assemblies_follow_chargrp_rows_and_class_hair(self):
        for name, (job, row) in CLASSES.items():
            recipe = load(ROOT / f'recipes/native-{name.lower()}.json')
            self.assertEqual(len(recipe), 1)
            request = recipe[0]
            self.assertEqual((request['name'], request['animation'], request['withEventAudio']),
                             (f'{name}-native-body-face0-hair0', f'{name}_anim', True))
            parts = request['parts']
            self.assertEqual(len(parts), 7)
            for index, part in enumerate(parts[:5]):
                binding = part['sourceBinding']
                self.assertEqual((binding['table'], binding['sourceSha256'], binding['meshPath'][1]), ('chargrp', CHARGRP, row))
                self.assertEqual(binding['meshPath'][2], 'body_mesh' if index < 4 else 'face_mesh')
            for index, part in zip((4, 5), parts[5:]):
                self.assertNotIn('sourceBinding', part)
                attachment = part.get('rigidAttachment')
                if attachment:
                    self.assertEqual(attachment['bone'], 'Bip01_head')
                    self.assertEqual(attachment['source']['class'], 'LineageWarrior.' + name)
                    self.assertEqual(attachment['source']['meshPath'], ['SubMeshes', index])
            self.assertFalse(HEIGHT_FITTING_AND_SCALE_OVERRIDE_KEYS & {key.casefold() for key in request})
        male_binding = load(ROOT / 'recipes/native-mmagic.json')[0]['animationFamilyBinding']
        female_binding = load(ROOT / 'recipes/native-fmagic.json')[0]['animationFamilyBinding']
        self.assertEqual((male_binding['section'], female_binding['section']), ('MMagic', 'FMagic'))
        self.assertEqual({**male_binding, 'section': 'FMagic'}, female_binding)

    def test_pipeline_recipes_use_the_magic_lock(self):
        for name, (job, _) in CLASSES.items():
            recipe = load(ROOT / f'recipes/native-pipeline-{name.lower()}.json')
            self.assertEqual(recipe['sources']['interlude']['lock'], 'recipes/native-pipeline-magic.inputs.lock.json')
            self.assertEqual(recipe['jobs'], [{'id': job, 'adapter': 'assets', 'source': 'interlude', 'recipe': f'recipes/native-{name.lower()}.json'}])


class OutputVerificationTests(unittest.TestCase):
    def test_batches_verify_without_conversion(self):
        import native_assets
        for name in CLASSES:
            output = MODELS / 'build' / name.lower()
            if not (output / 'complete.json').is_file():
                self.skipTest('Mystic batch output is absent')
            owner = load(output / 'owner.json')
            staged_converter_fingerprint = owner['jobs'][0]['descriptor']['adapterPins'].get('fingerprint:native-assets')
            if staged_converter_fingerprint != native_assets.implementation_hash():
                self.skipTest('Converter fingerprint changed since the staged mystic batch; rebuild into a fresh output to verify')
            result = native_batch.run(ROOT / f'recipes/native-pipeline-{name.lower()}.json', output, verify_only=True)
            self.assertEqual((result['mode'], result['status'], result['writes'], result['adapterExecutions']), ('verify', 'converted', 0, 0))


if __name__ == '__main__':
    unittest.main()
