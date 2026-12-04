from pathlib import Path
import tempfile
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from native_store import cold_file_moves, drive_media
from native_store.cold_file_moves import ColdArtifactsError, require_cold_free_bytes, require_cold_root_on_an_ssd
from native_store.move_unreferenced_lane_history import plan_lane_history
from native_store.move_unreferenced_served_files import plan_served_prune
from support.cold_move_windows import GIBIBYTE, d_drive_with_free_bytes


class ColdRootOnAnSsdTests(unittest.TestCase):
    def media_query(self, incurs_seek_penalty=False, error=None):
        queried_drives = []

        def query_media_of(drive):
            queried_drives.append(drive)
            if error is not None:
                raise error
            return incurs_seek_penalty

        redirection_of = drive_media.redirection_of

        def redirection_without_touching_the_ssds(location):
            if Path(location).drive.upper() in ('D:', 'E:'):
                return None
            return redirection_of(location)

        for replacement in (patch.object(drive_media, 'drive_incurs_seek_penalty', side_effect=query_media_of),
                            patch.object(drive_media, 'redirection_of', side_effect=redirection_without_touching_the_ssds)):
            replacement.start()
            self.addCleanup(replacement.stop)
        return queried_drives

    def test_the_hard_drives_and_the_hot_drive_are_refused_before_their_media_is_queried(self):
        queried_drives = self.media_query()
        for cold_root in ('Y:/l2b-cold', 'w:/l2b-cold', 'Z:/l2b-cold', 'C:/l2b-cold'):
            with self.subTest(cold_root=cold_root):
                with self.assertRaisesRegex(ColdArtifactsError, '^a cold root lives only on the SSDs D:, E:, never on the hot drive C: or a hard drive'):
                    require_cold_root_on_an_ssd(cold_root)
        self.assertEqual(queried_drives, [])

    def test_an_ssd_drive_letter_whose_media_reports_a_seek_penalty_or_cannot_be_read_is_refused(self):
        queried_drives = self.media_query(incurs_seek_penalty=True)
        with self.assertRaisesRegex(ColdArtifactsError, '^D: reports a seek penalty, so it is a hard drive and .* is refused as a cold root$'):
            require_cold_root_on_an_ssd('d:/l2b-cold')
        self.assertEqual(queried_drives, ['D:'])
        self.media_query(error=OSError('the device is not ready'))
        with self.assertRaisesRegex(ColdArtifactsError, '^the media type of E: cannot be read, so .* is refused as a cold root: the device is not ready$'):
            require_cold_root_on_an_ssd('E:/l2b-cold')

    def test_d_and_e_are_cold_roots_when_their_media_has_no_seek_penalty(self):
        queried_drives = self.media_query()
        self.assertEqual((require_cold_root_on_an_ssd('d:/l2b-cold'), require_cold_root_on_an_ssd('E:/l2b-cold')),
                         (Path('d:/l2b-cold'), Path('E:/l2b-cold')))
        self.assertEqual(queried_drives, ['D:', 'E:'])

    def test_the_served_prune_and_lane_history_plans_refuse_a_hard_drive_cold_root_before_reading_anything(self):
        queried_drives = self.media_query()
        never_read = ROOT / 'artifacts' / 'never-read-by-a-refused-plan'
        with self.assertRaisesRegex(ColdArtifactsError, 'a cold root lives only on the SSDs'):
            plan_served_prune(never_read, '0' * 64, ROOT, cold_root='Y:/l2b-cold')
        with self.assertRaisesRegex(ColdArtifactsError, 'a cold root lives only on the SSDs'):
            plan_lane_history(never_read, cold_root='Z:/l2b-cold')
        self.assertEqual((queried_drives, never_read.exists()), ([], False))

    def test_a_cold_root_reached_through_a_junction_is_refused_before_its_media_is_queried(self):
        try:
            import _winapi
        except ImportError as error:
            self.skipTest(f'NTFS junctions unavailable: {error}')
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        folder = Path(temporary_directory.name).resolve()
        (folder / 'real').mkdir()
        _winapi.CreateJunction(str(folder / 'real'), str(folder / 'alias'))
        self.addCleanup(lambda: (folder / 'alias').rmdir())
        queried_drives = self.media_query()
        with patch.object(cold_file_moves, 'SSD_COLD_ROOT_DRIVES', (folder.drive.upper(),)):
            with self.assertRaisesRegex(ColdArtifactsError, 'through a junction, symbolic link, short name, mounted volume or substituted drive'):
                require_cold_root_on_an_ssd(folder / 'alias' / 'l2b-cold')
            self.assertEqual(require_cold_root_on_an_ssd(folder / 'real' / 'l2b-cold'), folder / 'real' / 'l2b-cold')
        self.assertEqual(queried_drives, [folder.drive.upper()])

    def test_a_short_d_drive_tells_the_owner_and_never_offers_a_hard_drive(self):
        d_drive = d_drive_with_free_bytes(self, 150 * GIBIBYTE)
        with self.assertRaisesRegex(ColdArtifactsError, 'exceed the .* free bytes of D:.*: ask the owner for room on an SSD, since a hard drive is never a '
                                                        'cold root$'):
            require_cold_free_bytes(Path('D:/l2b-cold-test-root-never-written'), 60 * GIBIBYTE)
        self.assertEqual(d_drive.writes, [])


if __name__ == '__main__':
    unittest.main()
