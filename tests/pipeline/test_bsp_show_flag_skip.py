import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_catalog.ue2 import FormatError
from support.level_model_fixture import build_synthetic_level_model, square_points, synthetic_polygon
from synthetic_class_scripts import scratch_work_root
from world.bsp_chunk_geometry import BSP_POLY_FLAGS_PATH, build_chunk_sections, drawn_node_indices, load_bsp_poly_flags, unsigned_flags
from world.bsp_step import BspGapRows, add_untraced_show_flag_route_gaps, chunk_grid_pieces
from world.raw_map_step import read_tile_map_lock_record
from world.static_placement_plan import ChunkRectangle

PLAYER_VIEW_HIDDEN_SURFACE_FLAG = 0x2000
PLAYER_VIEW_SHOW_FLAG = 0x800
NORMAL_PLAY_SHOW_FLAGS = 0x334cc80c
VIEW_ACTOR_SHOW_FLAGS = 0x33c6844d
SEA_FLOOR_SURFACE_FLAGS = 0x0040a000
SEA_WATER_SURFACE_FLAGS = 0x00088028
HIDDEN_WATER_SURFACE_FLAGS = 0x0008a000
WATER_ROUTE_FLAG = 0x00080000
MIRROR_ROUTE_FLAG = 0x20000000
ANTIPORTAL_ROUTE_FLAG = 0x08000000
AUTO_V_PAN_ROUTE_FLAG = 0x00000400
UNLIT_FLAG = 0x00400000
MATERIAL = 'SyntheticTextures.Floor'
RECTANGLES = [ChunkRectangle('chunk-0-0', (0.0, 0.0), (1024.0, 1024.0)), ChunkRectangle('chunk-1-0', (1024.0, 0.0), (2048.0, 1024.0))]
REFERENCE_CLIENT = Path('E:/Lineage2-client')
PACKAGE = SimpleNamespace(object_name=lambda reference: '00_00.Brush5')


def recipe_document():
    return json.loads(BSP_POLY_FLAGS_PATH.read_text(encoding='utf-8'))


class NormalPlayShowFlagRuleTests(unittest.TestCase):
    def write_recipe(self, document):
        path = scratch_work_root(self, 'bsp-poly-flags-') / 'bsp-poly-flags.json'
        path.write_text(json.dumps(document), encoding='utf-8')
        return path

    def test_the_recipe_pins_the_rm41_process_node_surface_and_show_flag_tests(self):
        rule = recipe_document()['normalPlayShowFlagSkip']
        self.assertEqual((rule['surfaceFlag'], rule['showFlag'], rule['normalPlayShowFlags']),
                         (PLAYER_VIEW_HIDDEN_SURFACE_FLAG, PLAYER_VIEW_SHOW_FLAG, NORMAL_PLAY_SHOW_FLAGS))
        self.assertEqual((rule['address'], rule['surfaceFlagTestAddress'], rule['showFlagTestAddress'], rule['skipBranchAddress']),
                         ('0x10689fd0', '0x1068b692', '0x1068b676', '0x1068b680'))
        self.assertEqual(rule['normalPlayShowFlagsStoreAddresses'], ['0x105c80e0', '0x10763ae9'])
        self.assertEqual((rule['source']['item'], rule['source']['sha256'][:8], rule['source']['manifestSha256'][:8]), ('RM-41', 'ff6f2d0a', '3ffbbc12'))
        self.assertEqual(load_bsp_poly_flags().show_flag_skip.surface_flag, PLAYER_VIEW_HIDDEN_SURFACE_FLAG)
        self.assertFalse(load_bsp_poly_flags().visual_skip_mask & PLAYER_VIEW_HIDDEN_SURFACE_FLAG)

    def test_the_recipe_pins_every_process_node_route_that_leaves_before_the_0x2000_test(self):
        exits = [(row['surfaceFlag'], row['testAddress'], row['conditionAddresses']) for row in recipe_document()['normalPlayShowFlagSkip']['routeExits']]
        self.assertEqual(exits, [(0x80, '0x1068a0df', []), (WATER_ROUTE_FLAG, '0x1068a4d7', ['0x1068a4cf', '0x1068a4e8', '0x1068a4f0']),
                                 (MIRROR_ROUTE_FLAG, '0x1068a669', []), (0x04000000, '0x1068a7ab', ['0x1068a79f']),
                                 (ANTIPORTAL_ROUTE_FLAG, '0x1068adf3', ['0x1068ae03']), (AUTO_V_PAN_ROUTE_FLAG, '0x1068b351', ['0x1068b363'])])
        show_flag_skip = load_bsp_poly_flags().show_flag_skip
        self.assertEqual(show_flag_skip.route_exit_mask, 0x80 | WATER_ROUTE_FLAG | MIRROR_ROUTE_FLAG | 0x04000000 | ANTIPORTAL_ROUTE_FLAG | AUTO_V_PAN_ROUTE_FLAG)
        self.assertEqual(show_flag_skip.conditional_route_exit_flags, (WATER_ROUTE_FLAG, 0x04000000, ANTIPORTAL_ROUTE_FLAG, AUTO_V_PAN_ROUTE_FLAG))

    def test_show_flags_without_bit_0x800_keep_raw_flag_0x2000_drawn(self):
        document = recipe_document()
        document['normalPlayShowFlagSkip']['normalPlayShowFlags'] = VIEW_ACTOR_SHOW_FLAGS
        flags = load_bsp_poly_flags(self.write_recipe(document))
        self.assertEqual(flags._replace(show_flag_skip=flags.show_flag_skip._replace(surface_flag=PLAYER_VIEW_HIDDEN_SURFACE_FLAG)), load_bsp_poly_flags())
        model = build_synthetic_level_model([synthetic_polygon(square_points(0, 0, 100), surface_flags=SEA_FLOOR_SURFACE_FLAGS)])
        self.assertEqual(drawn_node_indices(model, flags, frozenset()), [0])

    def test_a_rule_missing_a_field_or_with_a_malformed_address_is_refused(self):
        repeated_exit = recipe_document()['normalPlayShowFlagSkip']['routeExits'][:1] * 2
        for field, value in (('showFlag', None), ('skipBranchAddress', '1068b680'), ('normalPlayShowFlagsStoreAddresses', []), ('routeExits', []),
                             ('routeExits', [{'surfaceFlag': 128, 'testAddress': '0x1068a0df'}]), ('routeExits', repeated_exit)):
            document = recipe_document()
            if value is None:
                del document['normalPlayShowFlagSkip'][field]
            else:
                document['normalPlayShowFlagSkip'][field] = value
            with self.assertRaisesRegex(FormatError, 'normalPlayShowFlagSkip is invalid'):
                load_bsp_poly_flags(self.write_recipe(document))


class ShowFlagSkippedNodeTests(unittest.TestCase):
    def test_the_sea_floor_is_skipped_while_the_sea_and_the_same_floor_without_0x2000_draw(self):
        polygons = [synthetic_polygon(square_points(0, 0, 100), surface_flags=SEA_FLOOR_SURFACE_FLAGS),
                    synthetic_polygon(square_points(200, 0, 100), surface_flags=SEA_WATER_SURFACE_FLAGS),
                    synthetic_polygon(square_points(400, 0, 100), surface_flags=SEA_FLOOR_SURFACE_FLAGS & ~PLAYER_VIEW_HIDDEN_SURFACE_FLAG)]
        self.assertEqual(drawn_node_indices(build_synthetic_level_model(polygons), load_bsp_poly_flags(), frozenset()), [1, 2])

    def test_a_hidden_water_surface_stays_on_the_sea_water_route_and_names_its_untraced_route_in_a_gap_row(self):
        polygons = [synthetic_polygon(square_points(0, 0, 100), surface_flags=SEA_WATER_SURFACE_FLAGS),
                    synthetic_polygon(square_points(200, 0, 100), surface_flags=HIDDEN_WATER_SURFACE_FLAGS)]
        model, flags = build_synthetic_level_model(polygons), load_bsp_poly_flags()
        drawn = drawn_node_indices(model, flags, frozenset())
        gaps = BspGapRows('00_00', {'path': 'maps/00_00.unr', 'sha256': '0' * 64}, '')
        add_untraced_show_flag_route_gaps(model, PACKAGE, drawn, flags, gaps)
        self.assertEqual(drawn, [0, 1])
        self.assertEqual([(row['status'], row['reason'], row['sourceIdentity']['object']) for row in gaps.rows()],
                         [('gap', 'bsp-show-flag-route-untraced:0x00080000', '00_00.Brush5')])

    def test_a_mirror_surface_with_0x2000_draws_without_a_gap_and_conditional_routes_each_name_their_flag(self):
        polygons = [synthetic_polygon(square_points(0, 0, 100), surface_flags=MIRROR_ROUTE_FLAG | PLAYER_VIEW_HIDDEN_SURFACE_FLAG),
                    synthetic_polygon(square_points(200, 0, 100), surface_flags=ANTIPORTAL_ROUTE_FLAG | PLAYER_VIEW_HIDDEN_SURFACE_FLAG),
                    synthetic_polygon(square_points(400, 0, 100), surface_flags=AUTO_V_PAN_ROUTE_FLAG | PLAYER_VIEW_HIDDEN_SURFACE_FLAG),
                    synthetic_polygon(square_points(600, 0, 100), surface_flags=ANTIPORTAL_ROUTE_FLAG)]
        model, flags = build_synthetic_level_model(polygons), load_bsp_poly_flags()
        drawn = drawn_node_indices(model, flags, frozenset())
        gaps = BspGapRows('00_00', {'path': 'maps/00_00.unr', 'sha256': '0' * 64}, '')
        add_untraced_show_flag_route_gaps(model, PACKAGE, drawn, flags, gaps)
        self.assertEqual(drawn, [0, 1, 2, 3])
        self.assertEqual([row['reason'] for row in gaps.rows()], ['bsp-show-flag-route-untraced:0x00000400', 'bsp-show-flag-route-untraced:0x08000000'])

    def test_a_node_spanning_two_chunks_is_skipped_before_splitting_and_a_drawn_one_keeps_its_surface_flags_in_every_piece(self):
        spanning = square_points(900, 100, 300)
        model = build_synthetic_level_model([synthetic_polygon(spanning, surface_flags=SEA_FLOOR_SURFACE_FLAGS),
                                             synthetic_polygon(spanning, surface_flags=SEA_FLOOR_SURFACE_FLAGS & ~PLAYER_VIEW_HIDDEN_SURFACE_FLAG)])
        flags = load_bsp_poly_flags()
        drawn = drawn_node_indices(model, flags, frozenset())
        pieces_by_chunk = chunk_grid_pieces(model, PACKAGE, drawn, RECTANGLES, BspGapRows('00_00', {'path': 'maps/00_00.unr', 'sha256': '0' * 64}, ''))
        self.assertEqual({chunk_id: [(piece.node, piece.triangles is not None) for piece in pieces] for chunk_id, pieces in pieces_by_chunk.items()},
                         {'chunk-0-0': [(1, True)], 'chunk-1-0': [(1, True)]})
        for pieces in pieces_by_chunk.values():
            self.assertEqual({unsigned_flags(model.surfs[model.nodes[piece.node].i_surf].flags) for piece in pieces},
                             {SEA_FLOOR_SURFACE_FLAGS & ~PLAYER_VIEW_HIDDEN_SURFACE_FLAG})
            self.assertEqual([section.key.unlit for section in build_chunk_sections(model, pieces, [MATERIAL, MATERIAL], flags, {})], [True])


@unittest.skipUnless(REFERENCE_CLIENT.is_dir(), 'the conversion client E:/Lineage2-client is absent')
class RealClientShowFlagSkipTests(unittest.TestCase):
    def tile_drawn_nodes(self, tile_id):
        from test_world_lighting_real_client import reference_class_defaults
        from world.level_model import read_level_model
        from world.level_zones import read_level_zones, sky_zone_indices
        from world.light_actors import reference_client_class_chains
        from world.tile_chunk_plan import read_locked_map_package
        package = read_locked_map_package(REFERENCE_CLIENT, tile_id, read_tile_map_lock_record(tile_id))
        level = read_level_model(package)
        class_defaults = reference_class_defaults(self, f'show-flag-{tile_id}-')
        sky_zones = sky_zone_indices(read_level_zones(package, level, class_defaults, reference_client_class_chains(class_defaults)))
        flags = load_bsp_poly_flags()
        without_show_flag_skip = flags._replace(show_flag_skip=flags.show_flag_skip._replace(surface_flag=0))
        return level.model, drawn_node_indices(level.model, flags, sky_zones), drawn_node_indices(level.model, without_show_flag_skip, sky_zones)

    def test_15_22_skips_the_brush5_sea_floor_node_58_and_draws_the_sea_node_59(self):
        model, drawn, drawn_without_skip = self.tile_drawn_nodes('15_22')
        self.assertEqual([(model.nodes[node].i_surf, unsigned_flags(model.surfs[model.nodes[node].i_surf].flags)) for node in (58, 59)],
                         [(5, SEA_FLOOR_SURFACE_FLAGS), (37, SEA_WATER_SURFACE_FLAGS)])
        self.assertEqual((drawn, drawn_without_skip), ([59], [58, 59]))

    def test_20_21_skips_297_of_its_4242_drawn_nodes(self):
        _, drawn, drawn_without_skip = self.tile_drawn_nodes('20_21')
        self.assertEqual((len(drawn), len(drawn_without_skip) - len(drawn)), (3945, 297))


if __name__ == '__main__':
    unittest.main()
