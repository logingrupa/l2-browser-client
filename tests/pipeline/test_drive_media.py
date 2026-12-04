from pathlib import Path
from types import SimpleNamespace
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from native_store import drive_media
from native_store.drive_media import SEEK_PENALTY_REPLY_BYTES, drive_incurs_seek_penalty, redirection_of

DEVICE_HANDLE = 4242


class FakeKernel32:
    def __init__(self, opens=True, answers=True, reply_bytes=SEEK_PENALTY_REPLY_BYTES, descriptor_size=SEEK_PENALTY_REPLY_BYTES, seek_penalty=0):
        self.opens, self.answers, self.reply_bytes, self.descriptor_size, self.seek_penalty = opens, answers, reply_bytes, descriptor_size, seek_penalty
        self.opened_paths, self.closed_handles = [], []

    def CreateFileW(self, path, *arguments):
        self.opened_paths.append(path)
        return DEVICE_HANDLE if self.opens else drive_media.INVALID_HANDLE_VALUE

    def DeviceIoControl(self, handle, control_code, query, query_size, descriptor, descriptor_size, returned_bytes, overlapped):
        if not self.answers:
            return False
        descriptor._obj.Size, descriptor._obj.IncursSeekPenalty = self.descriptor_size, self.seek_penalty
        returned_bytes._obj.value = self.reply_bytes
        return True

    def CloseHandle(self, handle):
        self.closed_handles.append(handle)
        return True


class DriveMediaTests(unittest.TestCase):
    def query_with(self, kernel32, drive='D:'):
        with patch.object(drive_media, 'kernel32_device_functions', return_value=kernel32):
            return drive_incurs_seek_penalty(drive)

    def test_a_full_reply_gives_the_seek_penalty_and_the_device_handle_is_closed(self):
        for seek_penalty in (0, 1):
            kernel32 = FakeKernel32(seek_penalty=seek_penalty)
            self.assertEqual(self.query_with(kernel32), bool(seek_penalty))
            self.assertEqual((kernel32.opened_paths, kernel32.closed_handles), (['\\\\.\\D:'], [DEVICE_HANDLE]))

    def test_a_short_reply_or_a_short_descriptor_raises_instead_of_reading_as_solid_state(self):
        for kernel32 in (FakeKernel32(reply_bytes=SEEK_PENALTY_REPLY_BYTES - 1), FakeKernel32(descriptor_size=SEEK_PENALTY_REPLY_BYTES - 1)):
            with self.assertRaisesRegex(OSError, 'answered the seek penalty query with'):
                self.query_with(kernel32)
            self.assertEqual(kernel32.closed_handles, [DEVICE_HANDLE])

    def test_a_failed_query_raises_and_closes_the_handle(self):
        kernel32 = FakeKernel32(answers=False)
        with self.assertRaises(OSError):
            self.query_with(kernel32)
        self.assertEqual(kernel32.closed_handles, [DEVICE_HANDLE])

    def test_a_device_that_does_not_open_raises_without_a_handle_to_close(self):
        kernel32 = FakeKernel32(opens=False)
        with self.assertRaises(OSError):
            self.query_with(kernel32)
        self.assertEqual(kernel32.closed_handles, [])

    def test_anything_but_a_drive_letter_is_refused_before_any_device_is_opened(self):
        kernel32 = FakeKernel32()
        for drive in ('D', 'D:\\', 'DD:', '1:', 'D:/x', '\\\\localhost\\d$', 'D:\n'):
            with self.subTest(drive=drive):
                with self.assertRaisesRegex(OSError, 'is not a drive letter'):
                    self.query_with(kernel32, drive)
        self.assertEqual(kernel32.opened_paths, [])

    def test_a_location_on_another_volume_than_its_drive_root_names_the_mounted_volume(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        folder = Path(temporary_directory.name).resolve()
        real_stat = drive_media.os.stat

        def another_volume_below_the_anchor(path, *arguments, **options):
            status = real_stat(path, *arguments, **options)
            if Path(path) == folder:
                return SimpleNamespace(st_dev=status.st_dev + 1, st_ino=status.st_ino)
            return status

        with patch.object(drive_media.os, 'stat', side_effect=another_volume_below_the_anchor):
            self.assertEqual(redirection_of(folder / 'cold'), f'a volume mounted under {folder.anchor}')

    def test_a_location_reached_through_a_junction_names_its_real_location_and_a_plain_one_none(self):
        try:
            import _winapi
        except ImportError as error:
            self.skipTest(f'NTFS junctions unavailable: {error}')
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        folder = Path(temporary_directory.name).resolve()
        (folder / 'real' / 'cold').mkdir(parents=True)
        _winapi.CreateJunction(str(folder / 'real'), str(folder / 'alias'))
        self.addCleanup(lambda: (folder / 'alias').rmdir())
        self.assertEqual((redirection_of(folder / 'real' / 'cold' / 'not-yet'), redirection_of(folder / 'alias' / 'cold' / 'not-yet')),
                         (None, str(folder / 'real' / 'cold')))


if __name__ == '__main__':
    unittest.main()
