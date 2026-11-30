from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from native_assets_lib.class_default_inheritance import DefaultReader
from world import mover_class_defaults


class MoverClassDefaultReaderTests(unittest.TestCase):
    def test_the_mover_class_loader_builds_the_class_default_reader_with_its_current_arguments(self):
        built_readers = []

        class RecordedDefaultReader(DefaultReader):
            def __init__(self, *arguments):
                super().__init__(*arguments)
                built_readers.append(self)

            def get(self, reference, trail=()):
                raise LookupError('the reader was built; no class is read in this test')

        with tempfile.TemporaryDirectory() as directory, \
                patch.object(mover_class_defaults, 'DefaultReader', RecordedDefaultReader), \
                patch.object(mover_class_defaults, 'SourcePackages', lambda client: 'synthetic packages'):
            with self.assertRaisesRegex(LookupError, 'the reader was built'):
                mover_class_defaults.load_mover_class_defaults(Path(directory), Path(directory) / 'products', lambda name, value: name)
        [reader] = built_readers
        self.assertEqual((reader.packages, reader.decompile_cache), ('synthetic packages', None))


if __name__ == '__main__':
    unittest.main()
