import hashlib
import json
from pathlib import Path
from types import SimpleNamespace
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from world.export_day_night_fixtures import DayNightFixtureError
from world.export_point_region_fixtures import DELIVERY_MANIFEST_SHA256, DELIVERY_ZIP_SHA256, require_native_path
from world.export_zone_ambient_fixtures import zone_ambient_row

FIXTURES_DIRECTORY = ROOT / 'tests' / 'fixtures' / 'world'
POINT_REGION_FIXTURES_SHA256 = '5be84f0ad42a402b77c5f326436ce9514f5824e4a3f04b1889dda728930a0b2c'
ZONE_AMBIENT_FIXTURES_SHA256 = 'fc1a101cbb904b5a5c69584bd22b48e54e818cad3581548a47b184525587c0f6'


def committed_document(name, expected_sha256, test):
    data = (FIXTURES_DIRECTORY / name).read_bytes()
    test.assertEqual(hashlib.sha256(data).hexdigest(), expected_sha256)
    return json.loads(data)


def two_node_model():
    return SimpleNamespace(nodes=[SimpleNamespace(i_front=1, i_back=-1, i_leaf=(3, -1), i_zone=(4, 0)),
                                  SimpleNamespace(i_front=-1, i_back=-1, i_leaf=(5, 6), i_zone=(7, 8))])


def native_row(path, leaf, zone):
    return {'path': [{'nodeIndex': node, 'side': side} for node, side in path], 'leafIndex': leaf, 'zoneIndex': zone}


def ambient_row(**changes):
    return {'hue': 0, 'saturation': 255, 'brightness': 10, 'controlWord': '0x27f', 'AmbientVector': [0.25, 0.25, 0.25], 'bspBaseBGRA': [20, 20, 20, 127]} | changes


class CommittedDb8FixturesTests(unittest.TestCase):
    def test_the_point_region_fixture_pins_the_db8_delivery_the_engine_and_the_locked_20_21_package(self):
        document = committed_document('point-region-db8-fixtures.json', POINT_REGION_FIXTURES_SHA256, self)
        self.assertEqual((document['source']['manifestSha256'], document['source']['zipSha256']), (DELIVERY_MANIFEST_SHA256, DELIVERY_ZIP_SHA256))
        self.assertEqual(document['source']['fileSha256'], '54ce2ac3aadc4a3ee689502d6f84f5cc600482eed685f65ff8d4f7869632b462')
        self.assertEqual(document['source']['engineSha256'], '4dd2f63c606df5671702911fa1f8ddcc4099bf2b98b81e8aa88eed47f5405b08')
        self.assertEqual(document['package'], {'map': '20_21', 'sha256': 'e123be27672ce30235829fc09a3da0aa381e7be14add0fe30ce15f1dd4379f93', 'nodeCount': 4493,
                                               'zoneCount': 39})
        self.assertEqual([sum(row['group'] == group for row in document['points']) for group in ('allActorTests', 'fixtures')], [129, 4])
        self.assertEqual({row['controlWord'] for row in document['points'] if row['group'] == 'fixtures'}, {'0x27f'})

    def test_the_zone_ambient_fixture_pins_the_db8_ambient_file_and_its_six_rows(self):
        document = committed_document('zone-ambient-db8-fixtures.json', ZONE_AMBIENT_FIXTURES_SHA256, self)
        self.assertEqual(document['source']['fileSha256'], '72d9662ae988c97bb39a4e0adc6d7b747e3dc26333b39439d57d2dd8b9cfe8f8')
        self.assertEqual([(row['brightness'], row['bspBaseBgra']) for row in document['fixtures'] if row['controlWord'] == '0x27f'],
                         [(10, [20, 20, 20, 127]), (50, [45, 45, 45, 127])])


class NativePathCheckTests(unittest.TestCase):
    def test_accepts_a_path_that_follows_the_package_children_to_the_native_leaf_and_zone(self):
        require_native_path(two_node_model(), native_row([(0, 1), (1, 0)], 5, 7), 'row')

    def test_refuses_a_path_that_does_not_start_at_node_zero(self):
        with self.assertRaisesRegex(DayNightFixtureError, 'does not start its path at node 0'):
            require_native_path(two_node_model(), native_row([(1, 0)], 5, 7), 'row')

    def test_refuses_a_step_the_package_child_does_not_take(self):
        with self.assertRaisesRegex(DayNightFixtureError, 'the package child is -1'):
            require_native_path(two_node_model(), native_row([(0, 0), (1, 0)], 5, 7), 'row')

    def test_refuses_a_native_leaf_the_last_package_node_does_not_hold(self):
        with self.assertRaisesRegex(DayNightFixtureError, 'does not hold'):
            require_native_path(two_node_model(), native_row([(0, 1), (1, 1)], 5, 7), 'row')


class ZoneAmbientRowTests(unittest.TestCase):
    def test_renames_the_native_fields_of_one_row(self):
        self.assertEqual(zone_ambient_row(ambient_row(), 0), {'hue': 0, 'saturation': 255, 'brightness': 10, 'controlWord': '0x27f',
                                                              'ambientVector': [0.25, 0.25, 0.25], 'bspBaseBgra': [20, 20, 20, 127]})

    def test_refuses_a_base_colour_byte_outside_0_to_255(self):
        with self.assertRaisesRegex(DayNightFixtureError, 'four BSP base bytes'):
            zone_ambient_row(ambient_row(bspBaseBGRA=[20, 20, 256, 127]), 0)


if __name__ == '__main__':
    unittest.main()
