import hashlib
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from world.export_day_night_fixtures import DayNightFixtureError
from world.export_movable_sun_fixtures import RM32_MANIFEST_SHA256, RM32_REPORT_SHA256, hour_row, manifest_lists_report

FIXTURES_FILE = ROOT / 'tests' / 'fixtures' / 'environment' / 'movable-sun-rm32-fixtures.json'
FIXTURES_FILE_SHA256 = '473753da432fa34fcd7378f0ad600f06ab8b1ed388c4b66ff3d5381fecb3162a'
STATIC_RECEIVER_FLAGS_HEX = '0x816'


class CommittedMovableSunFixturesTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = FIXTURES_FILE.read_bytes()
        cls.document = json.loads(cls.data)

    def test_the_committed_file_is_pinned_to_the_rm32_report_and_manifest(self):
        self.assertEqual(hashlib.sha256(self.data).hexdigest(), FIXTURES_FILE_SHA256)
        self.assertEqual((self.document['source']['report']['sha256'], self.document['source']['manifest']['sha256']), (RM32_REPORT_SHA256, RM32_MANIFEST_SHA256))

    def test_it_holds_the_nine_partD_hours_with_their_day_parts(self):
        hours = self.document['hours']
        self.assertEqual([row['hour'] for row in hours], [0.0, 6.0, 12.0, 14.6286, 18.0, 3.0, 5.5, 9.5, 22.5])
        self.assertEqual([row['dayPart'] for row in hours], [3, 0, 1, 1, 1, 3, 3, 1, 2])
        self.assertEqual(hours[2]['d3dDiffuseOverbrightHex'], '5cde663e5cde663e5cde663e00000000')

    def test_the_rm28_static_receivers_0x816_take_the_sun_without_a_trace(self):
        static_case = self.document['gateCases'][0]
        self.assertEqual((static_case['flagsHex'], static_case['velocity'], static_case['traceCalled'], static_case['target']),
                         (STATIC_RECEIVER_FLAGS_HEX, [0.0, 0.0, 0.0], False, 1))
        self.assertEqual(self.document['receiverLayout'], {'flagsOffsetHex': '0x2e4', 'velocityOffsetHex': '0x1d4', 'unlitCheck': '0x20', 'culledSunlight': '0x40'})

    def test_the_live_hours_are_the_rm32_inversions_of_the_rm28_captures(self):
        self.assertEqual([(row['hour'], row['rotation']) for row in self.document['liveHours']], [(12.158168, [-9032, 24988, 0]), (12.175993, [-9052, 24949, 0])])


class MovableSunFixturesDocumentTests(unittest.TestCase):
    def test_a_manifest_that_lists_another_report_is_refused(self):
        manifest = {'question': 'RM-32', 'reportSha256': RM32_REPORT_SHA256, 'files': [{'archivePath': 'movable-sun-hardware-lighting.json', 'sha256': '00'}]}
        with self.assertRaisesRegex(DayNightFixtureError, 'does not list the pinned report'):
            manifest_lists_report(manifest)

    def test_an_hour_whose_tick_and_colour_hours_differ_is_refused(self):
        with self.assertRaisesRegex(DayNightFixtureError, 'different hours'):
            hour_row({'tickHour': 12.0, 'colorHour': 14.6286, 'slopeFlipGlobal': 0})


if __name__ == '__main__':
    unittest.main()
