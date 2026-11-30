import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from native_store.partial_converter_targets import (PartialConverterTarget, PartialConverterTargetError, partial_converter_targets,
                                                    raise_when_the_converter_target_is_partial, remove_partial_converter_targets)

INDEXED_FOLDER, PARTIAL_FOLDER = 'a' * 64, 'b' * 64


class PartialConverterTargetTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.lane_folder = Path(temporary_directory.name).resolve() / 'project' / 'artifacts' / 'lane-store' / 'actors'
        self.converter_folder = self.lane_folder / 'converter'
        (self.converter_folder / 'index').mkdir(parents=True)
        (self.converter_folder / 'index' / ('c' * 64 + '.json')).write_text(json.dumps({'directory': INDEXED_FOLDER}))
        for folder_name in (INDEXED_FOLDER, PARTIAL_FOLDER):
            (self.converter_folder / folder_name).mkdir()
            (self.converter_folder / folder_name / 'asset.l2asset').write_bytes(b'archive bytes')
        (self.converter_folder / '.work').mkdir()

    def test_a_content_folder_no_index_record_names_is_listed_with_its_age_and_removed_alone(self):
        partial = partial_converter_targets(self.lane_folder, now=(self.converter_folder / PARTIAL_FOLDER).stat().st_mtime + 90)
        self.assertEqual(partial, [PartialConverterTarget('converter', PARTIAL_FOLDER, 90)])
        remove_partial_converter_targets(self.lane_folder, partial)
        self.assertEqual(sorted(path.name for path in self.converter_folder.iterdir()), ['.work', INDEXED_FOLDER, 'index'])
        self.assertEqual(partial_converter_targets(self.lane_folder), [])

    def test_the_corrupt_target_refusal_of_the_converter_becomes_an_unsealing_error_and_other_refusals_pass(self):
        with self.assertRaisesRegex(PartialConverterTargetError, 'a stopped conversion left it partial, so this unit stays unsealed; '
                                                                 '.*find_partial_converter_targets.py --lane <lane> --remove$'):
            raise_when_the_converter_target_is_partial(ValueError(f'Existing content-addressed output is corrupt: {self.converter_folder}'))
        self.assertIsInstance(PartialConverterTargetError('x'), OSError)
        self.assertIsNone(raise_when_the_converter_target_is_partial(ValueError('Texture has no adapter')))


if __name__ == '__main__':
    unittest.main()
