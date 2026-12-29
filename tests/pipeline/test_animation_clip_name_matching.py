import io
import json
from pathlib import Path
import struct
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from actors.animation_clip_name_matching import AnimationClipNameError, archive_animation_clip_names, bound_family_clip, glb_animation_clip_names
from support.converted_model_fixture import converted_model_archive, converted_model_glb

CLIP_NAMES = ['Wait_Hand_SyntheticFighter', 'run_Hand_SyntheticFighter', 'Atk01_Hand_SyntheticFighter', 'Death_SyntheticFighter']


def zip_archive_bytes(entries):
    payload = io.BytesIO()
    with zipfile.ZipFile(payload, 'w') as archive:
        for name, data in entries.items():
            archive.writestr(name, data)
    return payload.getvalue()


class BoundFamilyClipTests(unittest.TestCase):
    def test_an_exact_name_binds_as_exact_and_a_unique_ascii_case_variant_binds_as_case_only(self):
        self.assertEqual(bound_family_clip('run_Hand_SyntheticFighter', CLIP_NAMES), ('exact', 'run_Hand_SyntheticFighter', ['run_Hand_SyntheticFighter']))
        self.assertEqual(bound_family_clip('wait_Hand_SyntheticFighter', CLIP_NAMES),
                         ('case-only', 'Wait_Hand_SyntheticFighter', ['Wait_Hand_SyntheticFighter']))

    def test_two_case_variants_are_ambiguous_none_is_missing_and_a_none_name_has_no_family_value(self):
        self.assertEqual(bound_family_clip('run', ['Run', 'RUN'])[0:2], ('ambiguous', None))
        self.assertEqual(bound_family_clip('walk_Hand_SyntheticFighter', CLIP_NAMES), ('missing-clip', None, []))
        self.assertEqual(bound_family_clip(None, CLIP_NAMES), ('no-family-value', None, []))

    def test_only_ascii_letters_fold(self):
        self.assertEqual(bound_family_clip('straße', ['STRASSE'])[0], 'unsupported-syntax')
        self.assertEqual(bound_family_clip('Run', ['runİ'])[0], 'missing-clip')

    def test_an_empty_clip_list_leaves_every_name_missing(self):
        self.assertEqual(bound_family_clip('run_Hand_SyntheticFighter', []), ('missing-clip', None, []))


class GlbAnimationClipNameTests(unittest.TestCase):
    def test_the_clip_names_are_read_in_glb_order_and_a_glb_without_animations_has_none(self):
        self.assertEqual(glb_animation_clip_names(converted_model_glb([True], CLIP_NAMES)), CLIP_NAMES)
        self.assertEqual(glb_animation_clip_names(converted_model_glb([True])), [])

    def test_a_bad_header_duplicate_names_and_an_empty_name_are_refused(self):
        glb = converted_model_glb([True], CLIP_NAMES)
        refused = {'bad magic': b'xxxx' + glb[4:], 'wrong length': glb[:8] + struct.pack('<I', len(glb) + 4) + glb[12:], 'short': glb[:12],
                   'duplicate names': converted_model_glb([True], ['synthetic_run', 'synthetic_run']),
                   'empty name': converted_model_glb([True], ['synthetic_run', ''])}
        for label, payload in refused.items():
            with self.subTest(label=label), self.assertRaises(AnimationClipNameError):
                glb_animation_clip_names(payload)


class ArchiveAnimationClipNameTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.archive_path = Path(temporary.name) / 'asset.l2asset'

    def clip_names_of(self, archive_bytes):
        self.archive_path.write_bytes(archive_bytes)
        return archive_animation_clip_names(self.archive_path)

    def test_the_clip_names_of_the_model_entry_of_a_converted_archive_are_read(self):
        self.assertEqual(self.clip_names_of(converted_model_archive(converted_model_glb([True], CLIP_NAMES))), CLIP_NAMES)

    def test_a_non_zip_archive_a_missing_asset_json_and_a_missing_model_entry_are_clip_name_errors(self):
        refused = {'not a zip': (b'synthetic converted archive', 'not a zip archive'),
                   'no asset.json': (zip_archive_bytes({'model.glb': converted_model_glb([True])}), 'names no readable model entry'),
                   'no model entry': (zip_archive_bytes({'asset.json': json.dumps({'model': {'file': 'model.glb'}})}), 'names no readable model entry'),
                   'asset.json not json': (zip_archive_bytes({'asset.json': 'not json'}), 'asset.json is not JSON')}
        for label, (archive_bytes, message) in refused.items():
            with self.subTest(label=label), self.assertRaisesRegex(AnimationClipNameError, message):
                self.clip_names_of(archive_bytes)


if __name__ == '__main__':
    unittest.main()
