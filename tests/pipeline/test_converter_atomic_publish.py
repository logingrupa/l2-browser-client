from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

import native_assets
from native_assets import CORRUPT_CONVERTER_TARGET_MESSAGE_PREFIX, publish_content_folder, publish_index_record
from native_store.partial_converter_targets import PartialConverterTargetError, raise_when_the_converter_target_is_partial

PRODUCTS = {'asset.l2asset': b'archive bytes', 'asset.json': b'{"files": []}', 'textures/base.png': b'png bytes'}


class ConverterAtomicPublishTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.output = Path(temporary_directory.name).resolve() / 'converter'
        (self.output / '.work').mkdir(parents=True)
        self.work = self.output / '.work' / 'job'
        self.work.mkdir()
        (self.work / 'umodel.log').write_bytes(b'export log')
        self.target = self.output / ('a' * 64)

    def test_a_published_content_folder_appears_whole_and_leaves_no_staged_folder(self):
        publish_content_folder(self.work, self.target, PRODUCTS)
        self.assertEqual({name: (self.target / name).read_bytes() for name in PRODUCTS}, PRODUCTS)
        self.assertTrue((self.target / 'evidence' / 'umodel.log').is_file())
        self.assertEqual(sorted(path.name for path in (self.output / '.work').iterdir()), ['job'])

    def test_a_published_folder_inherits_the_access_rules_of_its_parent(self):
        publish_content_folder(self.work, self.target, PRODUCTS)
        rules = subprocess.run(['icacls', str(self.target)], capture_output=True, text=True, check=True).stdout
        self.assertIn('(I)', rules)

    def test_a_folder_published_by_another_writer_first_is_kept_and_the_staged_copy_is_removed(self):
        real_replace = native_assets.os.replace

        def publish_the_other_copy_first(staged, target):
            if Path(target) == self.target:
                Path(target).mkdir()
                (Path(target) / 'asset.l2asset').write_bytes(b'the other writer')
            real_replace(staged, target)

        with patch.object(native_assets.os, 'replace', publish_the_other_copy_first):
            publish_content_folder(self.work, self.target, PRODUCTS)
        self.assertEqual(sorted(path.name for path in self.target.iterdir()), ['asset.l2asset'])
        self.assertEqual(sorted(path.name for path in (self.output / '.work').iterdir()), ['job'])

    def test_a_failed_publish_leaves_no_target_so_a_killed_writer_cannot_leave_a_partial_folder(self):
        with patch.object(native_assets, 'write_conversion_evidence', side_effect=OSError('killed while writing the evidence')):
            with self.assertRaisesRegex(OSError, 'killed while writing the evidence'):
                publish_content_folder(self.work, self.target, PRODUCTS)
        self.assertFalse(self.target.exists())

    def test_an_index_record_is_replaced_whole(self):
        index = self.output / 'index' / ('b' * 64 + '.json')
        index.parent.mkdir()
        publish_index_record(index, b'{"directory": "first"}')
        publish_index_record(index, b'{"directory": "second"}')
        self.assertEqual((index.read_bytes(), sorted(path.name for path in index.parent.iterdir())), (b'{"directory": "second"}', [index.name]))

    def test_the_corrupt_target_refusal_has_one_owner_shared_with_the_partial_target_check(self):
        with self.assertRaises(PartialConverterTargetError):
            raise_when_the_converter_target_is_partial(ValueError(f'{CORRUPT_CONVERTER_TARGET_MESSAGE_PREFIX}{self.target}'))


if __name__ == '__main__':
    unittest.main()
