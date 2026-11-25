from collections import Counter
import hashlib
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from support.real_client_tile_bsp import REFERENCE_CLIENT, read_real_client_tile_bsp
from world.bsp_chunk_geometry import BSP_POLY_FLAGS_PATH, drawn_node_indices, is_drawn_polygon_node, is_show_flag_skipped, node_surface_flags, unsigned_flags
from world.export_bsp_player_view_fixtures import DELIVERY_COMMIT, MANIFEST_SHA256, require_report_counts_match_surface_rows, surface_rows
from world.export_day_night_fixtures import DayNightFixtureError

FIXTURES_FILE = ROOT / 'tests' / 'fixtures' / 'environment' / 'bsp-player-view-rm42-fixtures.json'
FIXTURES_FILE_SHA256 = '9c6b30cf6ee9e84ef9ed19e7a8cfd42cc2ab7f0ae6d9e9a5e6a49f87abeed8ca'
TILE_ID = '20_20'
BACKING_FACE_FLAGS = 0x0040a000
WATER_ROUTE_FLAG = 0x00080000
SKY_ZONE = 28
BRUSH397_TOP_CAP_NODE = 620
SURFACES_HEADER = 'surface,rawPolyFlags,brush,authoredMaterial,liveMaterial,submittedNodes,showGateSkippedNodes,otherUnsubmittedNodes\n'


def read_fixtures():
    return json.loads(FIXTURES_FILE.read_bytes())


def raw_poly_flags_of_surface(fixtures):
    return {surface: int(flags, 16) for flags, surfaces in fixtures['surfacesByRawPolyFlags'].items() for surface in surfaces}


def named_brush_nodes(fixtures, brush, column):
    surfaces = set(fixtures['namedBrushSurfaces'][brush])
    return sorted(node for node in fixtures['outcomeNodes'][column] if fixtures['surfaceOfNode'][node] in surfaces)


class CommittedBspPlayerViewFixturesTests(unittest.TestCase):
    def test_the_committed_file_holds_the_rm42_local_map_frame_of_the_pinned_delivery(self):
        data = FIXTURES_FILE.read_bytes()
        self.assertEqual(hashlib.sha256(data).hexdigest(), FIXTURES_FILE_SHA256)
        fixtures = json.loads(data)
        self.assertEqual((fixtures['source']['commit'], fixtures['source']['manifestSha256']), (DELIVERY_COMMIT, MANIFEST_SHA256))
        normal_play_show_flags = json.loads(BSP_POLY_FLAGS_PATH.read_text(encoding='utf-8'))['normalPlayShowFlagSkip']['normalPlayShowFlags']
        self.assertEqual((fixtures['frame']['model'], fixtures['frame']['showFlags'], fixtures['frame']['gIsL2NetLogin']),
                         ('20_20.Model798', normal_play_show_flags, 0))
        self.assertEqual({column: len(nodes) for column, nodes in fixtures['outcomeNodes'].items()},
                         {'submittedNodes': 3858, 'showGateSkippedNodes': 502, 'otherUnsubmittedNodes': 315})
        self.assertEqual((fixtures['counts']['flaggedSkipped'], fixtures['counts']['submitted']),
                         ({'nodes': 473, 'distinctSurfaces': 37}, {'nodes': 3858, 'distinctSurfaces': 2241}))

    def test_brush397_skips_its_nine_backing_faces_and_submits_its_top_cap_and_brush610_submits_ten_nodes(self):
        fixtures = read_fixtures()
        flags_of_surface = raw_poly_flags_of_surface(fixtures)
        skipped = named_brush_nodes(fixtures, '20_20.Brush397', 'showGateSkippedNodes')
        self.assertEqual((len(skipped), {flags_of_surface[fixtures['surfaceOfNode'][node]] for node in skipped}), (9, {BACKING_FACE_FLAGS}))
        self.assertEqual(named_brush_nodes(fixtures, '20_20.Brush397', 'submittedNodes'), [BRUSH397_TOP_CAP_NODE])
        self.assertEqual(len(named_brush_nodes(fixtures, '20_20.Brush610', 'submittedNodes')), 10)
        self.assertEqual(named_brush_nodes(fixtures, '20_20.Brush610', 'showGateSkippedNodes') + named_brush_nodes(fixtures, '20_20.Brush610', 'otherUnsubmittedNodes'), [])


class BspPlayerViewFixtureReaderTests(unittest.TestCase):
    def test_refuses_a_node_listed_under_two_outcomes(self):
        with self.assertRaises(DayNightFixtureError):
            surface_rows(SURFACES_HEADER + '0,0x00000000,Map.Brush1,Package.Material,Package.Material,4,4,\n')

    def test_refuses_surface_rows_whose_counts_differ_from_the_report(self):
        rows = surface_rows(SURFACES_HEADER + '0,0x00000000,Map.Brush1,Package.Material,Package.Material,4 5,,\n')
        empty = {'nodes': 0, 'distinctSurfaces': 0}
        report = {'rawValues': {}, 'flaggedVisited': empty, 'visited': {'nodes': 2, 'distinctSurfaces': 1}, 'submitted': {'nodes': 3, 'distinctSurfaces': 1},
                  'flaggedSkipped': empty, 'flaggedSubmitted': empty, 'otherShowGateSkips': empty, 'otherUnsubmitted': empty}
        with self.assertRaisesRegex(DayNightFixtureError, 'submitted counts'):
            require_report_counts_match_surface_rows(report, rows)


@unittest.skipUnless(REFERENCE_CLIENT.is_dir(), 'the conversion client E:/Lineage2-client is absent')
class RealClientBspPlayerViewTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fixtures = read_fixtures()
        cls.tile = read_real_client_tile_bsp(cls.addClassCleanup, TILE_ID)
        cls.drawn = set(drawn_node_indices(cls.tile.model, cls.tile.flags, cls.tile.sky_zones))

    def outcome(self, column):
        return set(self.fixtures['outcomeNodes'][column])

    def surface_flags(self, node):
        return node_surface_flags(self.tile.model, self.tile.model.nodes[node])

    def test_every_live_node_sits_on_the_same_surface_with_the_same_raw_flags_in_the_locked_package(self):
        model, flags_of_surface = self.tile.model, raw_poly_flags_of_surface(self.fixtures)
        self.assertEqual([node.i_surf for node in model.nodes], self.fixtures['surfaceOfNode'])
        self.assertEqual({surface: unsigned_flags(model.surfs[surface].flags) for surface in flags_of_surface}, flags_of_surface)

    def test_no_node_the_show_gate_skipped_is_drawn_and_each_is_refused_by_the_show_flag_rule_or_the_visual_skip_mask(self):
        skipped = self.outcome('showGateSkippedNodes')
        self.assertEqual(skipped & self.drawn, set())
        refusing_rule = Counter('show-flag' if is_show_flag_skipped(self.surface_flags(node), self.tile.flags.show_flag_skip)
                                else 'visual-skip-mask' if self.surface_flags(node) & self.tile.flags.visual_skip_mask else 'none' for node in skipped)
        self.assertEqual(refusing_rule, Counter({'show-flag': 473, 'visual-skip-mask': 29}))

    def test_every_submitted_node_is_drawn_except_the_53_sky_zone_nodes_the_sky_zone_rule_leaves_to_the_sky(self):
        undrawn = sorted(self.outcome('submittedNodes') - self.drawn)
        model = self.tile.model
        self.assertEqual(self.tile.sky_zones, frozenset({SKY_ZONE}))
        self.assertTrue(all(is_drawn_polygon_node(model, model.nodes[node], self.tile.flags) and SKY_ZONE in model.nodes[node].i_zone for node in undrawn))
        self.assertEqual(Counter(self.surface_flags(node) for node in undrawn), Counter({0x00400000: 10, 0x00400008: 1, 0x00400108: 42}))

    def test_brush397_draws_only_its_top_cap_and_brush610_draws_all_ten_nodes(self):
        brush397 = named_brush_nodes(self.fixtures, '20_20.Brush397', 'showGateSkippedNodes') + [BRUSH397_TOP_CAP_NODE]
        self.assertEqual(sorted(node for node in brush397 if node in self.drawn), [BRUSH397_TOP_CAP_NODE])
        brush610 = named_brush_nodes(self.fixtures, '20_20.Brush610', 'submittedNodes')
        self.assertEqual(len([node for node in brush610 if node in self.drawn]), 10)

    def test_the_only_drawn_nodes_the_frame_left_unsubmitted_are_the_33_water_route_nodes(self):
        unsubmitted_drawn = self.drawn - self.outcome('submittedNodes')
        self.assertEqual(unsubmitted_drawn - self.outcome('otherUnsubmittedNodes'), set())
        self.assertEqual(Counter(self.surface_flags(node) for node in unsubmitted_drawn), Counter({0x00088028: 26, 0x0008802c: 7}))
        self.assertTrue(all(self.surface_flags(node) & WATER_ROUTE_FLAG for node in unsubmitted_drawn))


if __name__ == '__main__':
    unittest.main()
