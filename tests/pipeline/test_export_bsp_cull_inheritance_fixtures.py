import hashlib
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from world.export_day_night_fixtures import DayNightFixtureError
from world.export_bsp_cull_inheritance_fixtures import DELIVERY_COMMIT, MANIFEST_SHA256, VERIFIER_SHA256, census, replay_list

FIXTURES_FILE = ROOT / 'tests' / 'fixtures' / 'environment' / 'bsp-cull-inheritance-rm39-fixtures.json'
FIXTURES_FILE_SHA256 = 'fbdfa87c193670cdda1aa84163bf17b81b624f7c045a17e2878b164a64ec14c3'


def replay_events(material_pass, draw_pass):
    state = {'current194': 2}
    return [{'event': 'PushState'}, {'event': 'SetMaterial', 'transientColorModifier': True, 'pass18': material_pass},
            {'event': 'DrawPrimitive', 'node': 7, 'pass18': draw_pass, 'atComDrawIndexedPrimitive': 2}, {'event': 'PopState', 'after': state}]


def replay_entry(events):
    return {'model': 'Map.Model1', 'section': 3, 'sectionPolyFlags': '0x100', 'material': 'Package.Material', 'submittedNodes': [7], 'events': events}


class CommittedBspCullInheritanceFixturesTests(unittest.TestCase):
    def test_the_committed_file_holds_the_rm39_replay_sky_samples_and_census_of_the_pinned_delivery(self):
        data = FIXTURES_FILE.read_bytes()
        self.assertEqual(hashlib.sha256(data).hexdigest(), FIXTURES_FILE_SHA256)
        document = json.loads(data)
        self.assertEqual((document['source']['commit'], document['source']['manifestSha256'], document['source']['verifierSha256']),
                         (DELIVERY_COMMIT, MANIFEST_SHA256, VERIFIER_SHA256))
        self.assertEqual(len(document['replayScenarios']), 8)
        self.assertEqual([sample['role'] for sample in document['skySamples']], ['control-sky-background-cw', 'control-sky-stars-none'])
        self.assertEqual((len(document['census']['sections']), document['census']['realMixedCullSingleSections']), (95, 0))


class BspCullInheritanceFixtureReaderTests(unittest.TestCase):
    def test_reads_each_draw_with_its_pass_flag_and_the_cull_restored_at_pop(self):
        self.assertEqual(replay_list(replay_entry(replay_events(1, 1))),
                         {'model': 'Map.Model1', 'section': 3, 'sectionPolyFlags': 256, 'material': 'Package.Material', 'submittedNodes': [7],
                          'draws': [{'node': 7, 'sunZone': True, 'passTwoSided': 1, 'direct3dCull': 2}], 'savedCullAfterPop': 2})

    def test_refuses_a_draw_whose_pass_flag_differs_from_its_material(self):
        with self.assertRaises(DayNightFixtureError):
            replay_list(replay_entry(replay_events(0, 1)))

    def test_refuses_a_census_whose_section_count_differs_from_its_totals(self):
        with self.assertRaises(DayNightFixtureError):
            census({'status': 'answered', 'census': {'totals': {'totalSections': 95, 'realMixedCullSingleSections': 0}, 'maps': []}})


if __name__ == '__main__':
    unittest.main()
