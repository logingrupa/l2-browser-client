import json
from pathlib import Path
from types import SimpleNamespace
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from world.bsp_leaf_membership import INDEX_NONE, PointLeaf, leaf_for_point

POINT_REGION_FIXTURES_FILE = ROOT / 'tests' / 'fixtures' / 'world' / 'point-region-db8-fixtures.json'
NOT_A_NUMBER = float('nan')


def fixture_node(record):
    return SimpleNamespace(plane=tuple(record['plane']), i_front=record['front'], i_back=record['back'], i_leaf=tuple(record['leaf']),
                           i_zone=tuple(record['zone']))


def path_node_model(document):
    return SimpleNamespace(nodes={record['node']: fixture_node(record) for record in document['nodes']})


def split_node(plane, front, back, leaves, zones):
    return SimpleNamespace(plane=plane, i_front=front, i_back=back, i_leaf=leaves, i_zone=zones)


def one_plane_model():
    return SimpleNamespace(nodes=[split_node((1.0, 0.0, 0.0, 100.0), INDEX_NONE, INDEX_NONE, (4, 7), (2, 5))])


class PointRegionDb8FixtureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.document = json.loads(POINT_REGION_FIXTURES_FILE.read_bytes())

    def test_leaf_for_point_reproduces_every_native_leaf_and_zone_of_20_21_along_the_native_path(self):
        model = path_node_model(self.document)
        for row in self.document['points']:
            with self.subTest(object=row['object'], control_word=row['controlWord'], group=row['group']):
                self.assertEqual(leaf_for_point(model, tuple(row['point'])), PointLeaf(row['leaf'], row['zone']))


class PointRegionSideTests(unittest.TestCase):
    def test_a_not_a_number_plane_dot_takes_the_back_side_as_the_unordered_compare_does(self):
        self.assertEqual(leaf_for_point(one_plane_model(), (NOT_A_NUMBER, 0.0, 0.0)), PointLeaf(4, 2))

    def test_a_point_on_the_plane_takes_the_front_side(self):
        self.assertEqual(leaf_for_point(one_plane_model(), (100.0, 0.0, 0.0)), PointLeaf(7, 5))

    def test_a_negative_plane_dot_takes_the_back_side(self):
        self.assertEqual(leaf_for_point(one_plane_model(), (99.0, 0.0, 0.0)), PointLeaf(4, 2))

    def test_a_model_without_nodes_gives_no_leaf_and_zone_zero(self):
        self.assertEqual(leaf_for_point(SimpleNamespace(nodes=[]), (0.0, 0.0, 0.0)), PointLeaf(INDEX_NONE, 0))


if __name__ == '__main__':
    unittest.main()
