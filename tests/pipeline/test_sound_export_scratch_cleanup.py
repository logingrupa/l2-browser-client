from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from native_assets_lib.sound_export_guards import clean_adapter_work
from native_store import scratch_folder_removal
from native_store.scratch_folder_removal import remove_scratch_folder


class AdapterScratchCleanupTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.cache = Path(temporary_directory.name) / 'cache'
        self.work = self.cache / '.work'
        self.job_folder = self.work / ('0123456789ab-' + 'job_7x')
        self.job_folder.mkdir(parents=True)
        (self.job_folder / 'export.log').write_bytes(b'held by another process')

    def test_a_job_folder_left_under_its_removing_name_by_a_failed_removal_is_removed_by_the_next_cleanup(self):
        real_rmtree = shutil.rmtree

        def refuse_the_first_removal(path, *arguments, **options):
            refuse_the_first_removal.calls += 1
            if refuse_the_first_removal.calls == 1:
                raise PermissionError('held by another process')
            return real_rmtree(path, *arguments, **options)

        refuse_the_first_removal.calls = 0
        with patch.object(scratch_folder_removal.shutil, 'rmtree', refuse_the_first_removal):
            self.assertFalse(remove_scratch_folder(self.job_folder))
        self.assertEqual([path.name for path in self.work.iterdir()], ['0123456789ab-job_7x.removing'])
        clean_adapter_work(self.cache)
        self.assertEqual(list(self.work.iterdir()), [])

    def test_an_entry_that_is_not_a_job_folder_is_still_refused(self):
        (self.work / 'authored.removing').mkdir()
        with self.assertRaisesRegex(ValueError, 'Unexpected adapter scratch entry'):
            clean_adapter_work(self.cache)


if __name__ == '__main__':
    unittest.main()
