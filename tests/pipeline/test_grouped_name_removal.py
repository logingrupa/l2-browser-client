import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from native_store import durable_cold_copies, grouped_name_removal
from native_store.cold_file_moves import surveyed_file
from native_store.durable_cold_copies import DurableCopyError, copy_with_verified_sha256
from native_store.grouped_name_removal import remove_name_groups

PAST_MODIFICATION_TIME_NS = 1_700_000_000 * 10 ** 9


class GroupedNameRemovalTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.folder = Path(temporary_directory.name).resolve()
        self.first, self.second = self.folder / 'first.bin', self.folder / 'second.bin'
        self.first.write_bytes(b'first name of the group')
        self.second.write_bytes(b'second name of the group')
        self.group = [surveyed_file('first.bin', self.first), surveyed_file('second.bin', self.second)]
        self.real_set_delete_disposition = grouped_name_removal.set_delete_disposition

    def marking_that_fails_on_the_second_name(self, reset_fails):
        def set_delete_disposition(kernel32, descriptor, delete):
            if delete and os.fstat(descriptor).st_ino == os.stat(self.second).st_ino:
                raise OSError('marking refused')
            if not delete and reset_fails:
                raise OSError('unmarking refused')
            return self.real_set_delete_disposition(kernel32, descriptor, delete)
        return set_delete_disposition

    def test_a_group_whose_second_name_cannot_be_marked_keeps_every_name(self):
        with patch.object(grouped_name_removal, 'set_delete_disposition', self.marking_that_fails_on_the_second_name(False)):
            removed, refused = remove_name_groups([self.group], lambda: None)
        self.assertEqual((removed, [refusal['names'] for refusal in refused]), ([], [['first.bin', 'second.bin']]))
        self.assertEqual((self.first.is_file(), self.second.is_file(), grouped_name_removal.descriptors_held_marked_for_deletion), (True, True, []))

    def test_a_name_that_cannot_be_unmarked_keeps_its_handle_open_and_the_group_is_reported(self):
        with patch.object(grouped_name_removal, 'set_delete_disposition', self.marking_that_fails_on_the_second_name(True)):
            removed, refused = remove_name_groups([self.group], lambda: None)
        held = list(grouped_name_removal.descriptors_held_marked_for_deletion)
        grouped_name_removal.descriptors_held_marked_for_deletion.clear()
        self.addCleanup(os.close, held[0])
        self.assertEqual((removed, len(held)), ([], 1))
        self.assertIn('1 names already marked could not be unmarked; their handles stay open', refused[0]['reason'])
        self.assertTrue(self.first.is_file() and self.second.is_file())
        self.real_set_delete_disposition(grouped_name_removal.kernel32_disposition_functions(), held[0], False)

    def test_an_unpinned_copy_whose_cached_pages_differ_from_the_disk_is_refused(self):
        write_hashed_source_chunks = durable_cold_copies.write_hashed_source_chunks

        def copy_a_flipped_cached_page(source_path, stream):
            sha256 = write_hashed_source_chunks(source_path, stream)
            stream.seek(0)
            stream.write(b'X')
            return '0' * 64 if sha256 else sha256

        destination = self.folder / 'copies' / 'first.bin'
        with patch.object(durable_cold_copies, 'write_hashed_source_chunks', copy_a_flipped_cached_page):
            with self.assertRaisesRegex(DurableCopyError, 'cached pages differ from the disk'):
                copy_with_verified_sha256(self.first, destination, PAST_MODIFICATION_TIME_NS, None, self.first.stat().st_size)
        self.assertEqual(list((self.folder / 'copies').iterdir()), [])


if __name__ == '__main__':
    unittest.main()
