import hashlib
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from world.export_celestial_fixtures import (DB10_CELESTIAL_FIXTURES, DB30_REPORT, DB32_REPORT, celestial_inputs, celestial_section, require_manifest_lists,
                                             shared_sky_zone, transition_document_with_celestial)
from world.export_day_night_fixtures import DayNightFixtureError

FIXTURES_DIRECTORY = ROOT / 'tests' / 'fixtures' / 'environment'
COMMITTED_FILE_SHA256 = {
    'environment-transition-db10-fixtures.json': 'eb4658d0a641fa92e3d57b19db6f00da95f549e4714079b3b6a3a0b52b669128',
    'celestial-billboards-db30-fixtures.json': '7fc4fbc7ee6f0dfe738e3e75a1c93d3dddcd6525025cca3b683925989d5315b6',
}
INPUTS_STATEMENT = 'The manager uses phi 180 degrees and configured slope 30 degrees.'


def read_committed(name):
    return json.loads((FIXTURES_DIRECTORY / name).read_bytes())


class CommittedCelestialFixturesTests(unittest.TestCase):
    def test_the_committed_files_are_the_pinned_export(self):
        for name, sha256 in COMMITTED_FILE_SHA256.items():
            self.assertEqual(hashlib.sha256((FIXTURES_DIRECTORY / name).read_bytes()).hexdigest(), sha256, name)

    def test_the_celestial_section_carries_the_37_db10_rows_and_the_20_20_inputs(self):
        section = read_committed('environment-transition-db10-fixtures.json')['celestial']
        self.assertEqual(section['source']['sha256'], DB10_CELESTIAL_FIXTURES[1])
        self.assertEqual(len(section['fixtures']), 37)
        self.assertEqual((section['inputs']['phiDegrees'], section['inputs']['slopeDegrees']), (180, 30))

    def test_the_billboard_file_carries_db30_and_the_db32_sky_zone(self):
        document = read_committed('celestial-billboards-db30-fixtures.json')
        self.assertEqual(document['source']['report']['sha256'], DB30_REPORT[1])
        self.assertEqual(document['sharedSkyZone']['source']['sha256'], DB32_REPORT[1])
        self.assertEqual([len(document[field]) for field in ('fixtures', 'gateReplays', 'stageReplays')], [8, 11, 3])
        self.assertEqual(document['actorInputs']['sizingTextureUSize'], 32)


class CelestialFixturesExportTests(unittest.TestCase):
    def test_a_manifest_with_another_hash_is_refused(self):
        with self.assertRaisesRegex(DayNightFixtureError, 'does not list the pinned'):
            require_manifest_lists({'files': [{'file': 'C:\\out\\native-fixtures.json', 'sha256': '00'}]}, DB10_CELESTIAL_FIXTURES)

    def test_a_short_celestial_fixture_list_is_refused(self):
        with self.assertRaisesRegex(DayNightFixtureError, 'celestial fixtures count'):
            celestial_section({'passed': True, 'method': '', 'fixtures': [{'consumer': 'NSun'}]}, {'claims': []})

    def test_the_inputs_come_from_the_c_20_20_inputs_claim(self):
        inputs = celestial_inputs({'claims': [{'id': 'C-20-20-inputs', 'statement': INPUTS_STATEMENT}]})
        self.assertEqual((inputs['phiDegrees'], inputs['slopeDegrees']), (180, 30))
        with self.assertRaisesRegex(DayNightFixtureError, 'no longer states'):
            celestial_inputs({'claims': [{'id': 'C-20-20-inputs', 'statement': 'no inputs'}]})

    def test_a_sky_zone_whose_words_differ_from_its_location_is_refused(self):
        zone = {'zoneName': 'skylevel.SkyZoneInfo0', 'actor': [], 'zoneLocationWords': ['0x00000000', '0x48811e6b', '0x46bfb010'],
                'zoneLocation': [324.68359375, 264435.34375, 24536.03125]}
        with self.assertRaisesRegex(DayNightFixtureError, 'words differ'):
            shared_sky_zone({'zone': zone, 'tick': {'hourSource': ''}})

    def test_the_celestial_section_replaces_only_its_own_key(self):
        document = {'kind': 'environment-transition-db10-fixtures', 'transition': 1, 'celestial': 'old'}
        self.assertEqual(transition_document_with_celestial(document, 'new'), {'kind': 'environment-transition-db10-fixtures', 'transition': 1, 'celestial': 'new'})
        with self.assertRaisesRegex(DayNightFixtureError, 'is a other document'):
            transition_document_with_celestial({'kind': 'other'}, 'new')


if __name__ == '__main__':
    unittest.main()
