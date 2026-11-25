import hashlib
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from support.level_model_fixture import build_synthetic_level_model, square_points, synthetic_polygon
from test_world_bsp_step import EVIDENCE, FLAGS, MATERIAL, RECTANGLES, SOURCE_IDENTITY, TILE_ID, glb_document, textured, whole_pieces
from world.bsp_chunk_geometry import build_chunk_sections, chunk_bsp_glb, node_source_polygon, water_snap_plan
from world.bsp_chunk_pieces import chunk_grid, clip_node_to_chunk_grid, newell_normal, whole_node_piece
from world.bsp_step import BspGapRows, chunk_grid_pieces
from world.static_placement_plan import ChunkRectangle

TILE_MINIMUM = (-163840.0, 131072.0)
TILE_EDGE = 32768.0
CHUNK_EDGE = 8160.0
CHUNKS_PER_EDGE = 4
SEA_HEIGHT = -3784.0
STEP_10_THREE_NODE_GLB_SHA256 = 'a137e69abc9087e2769ac8a818ab0d32335546b1bff628b76d5b6697f1ce3c75'


def sea_grid_rectangles():
    rectangles = []
    for row in range(CHUNKS_PER_EDGE):
        for column in range(CHUNKS_PER_EDGE):
            minimum = (TILE_MINIMUM[0] + CHUNK_EDGE * column, TILE_MINIMUM[1] + CHUNK_EDGE * row)
            rectangles.append(ChunkRectangle(f'chunk-{column}-{row}', minimum, (minimum[0] + CHUNK_EDGE, minimum[1] + CHUNK_EDGE)))
    return rectangles


def single_polygon_model(points):
    return build_synthetic_level_model([synthetic_polygon(points)])


def node_clip(model, rectangles):
    return clip_node_to_chunk_grid(0, node_source_polygon(model, model.nodes[0]), chunk_grid(rectangles))


def piece_positions(piece):
    return [vertex.position for triangle in piece.triangles for vertex in triangle.vertices]


def piece_area(piece):
    return sum(abs(newell_normal([vertex.position for vertex in triangle.vertices])[2]) / 2 for triangle in piece.triangles)


def tile_clamped_rectangle(rectangle):
    tile_maximum = tuple(minimum + TILE_EDGE for minimum in TILE_MINIMUM)
    return rectangle.minimum, tuple(tile_maximum[axis] if rectangle.maximum[axis] == TILE_MINIMUM[axis] + CHUNK_EDGE * CHUNKS_PER_EDGE
                                    else rectangle.maximum[axis] for axis in range(2))


class SeaQuadPieceTests(unittest.TestCase):
    def setUp(self):
        self.rectangles = sea_grid_rectangles()
        self.model = single_polygon_model(square_points(*TILE_MINIMUM, TILE_EDGE, SEA_HEIGHT))
        self.clip = node_clip(self.model, self.rectangles)

    def test_the_tile_wide_sea_quad_gives_one_piece_per_chunk_that_keeps_its_node(self):
        self.assertEqual(sorted(self.clip.pieces), sorted(rectangle.chunk_id for rectangle in self.rectangles))
        self.assertEqual({piece.node for piece in self.clip.pieces.values()}, {0})
        self.assertTrue(all(piece.triangles is not None for piece in self.clip.pieces.values()))

    def test_the_pieces_tile_the_quad_at_the_chunk_corners_and_the_edge_chunks_reach_the_tile_edge(self):
        for rectangle in self.rectangles:
            piece = self.clip.pieces[rectangle.chunk_id]
            minimum, maximum = tile_clamped_rectangle(rectangle)
            corners = {(x, y, SEA_HEIGHT) for x in (minimum[0], maximum[0]) for y in (minimum[1], maximum[1])}
            self.assertEqual(set(piece_positions(piece)), corners, rectangle.chunk_id)
            self.assertEqual(piece_area(piece), (maximum[0] - minimum[0]) * (maximum[1] - minimum[1]), rectangle.chunk_id)
        self.assertEqual(sum(piece_area(piece) for piece in self.clip.pieces.values()), TILE_EDGE * TILE_EDGE)

    def test_the_edge_chunks_own_the_seam_strip_past_the_chunk_grid_so_the_sea_has_no_gap_row(self):
        self.assertFalse(self.clip.outside_grid)
        self.assertEqual(chunk_grid(self.rectangles).uncovered_cells, [])
        gaps = BspGapRows(TILE_ID, SOURCE_IDENTITY, EVIDENCE)
        pieces_by_chunk = chunk_grid_pieces(self.model, SimpleNamespace(object_name=lambda reference: '00_00.Brush8'), [0], self.rectangles, gaps)
        self.assertEqual(sum(len(pieces) for pieces in pieces_by_chunk.values()), CHUNKS_PER_EDGE * CHUNKS_PER_EDGE)
        self.assertEqual(gaps.rows(), [])

    def test_each_chunk_glb_draws_its_piece_as_one_range_of_the_node_with_vertex_sources(self):
        for rectangle in self.rectangles:
            piece = self.clip.pieces[rectangle.chunk_id]
            sections = build_chunk_sections(self.model, [piece], [MATERIAL], FLAGS, {})
            glb, _, node_ranges, triangles = chunk_bsp_glb(self.model, rectangle.chunk_id, sections, {MATERIAL: textured(MATERIAL)}, water_snap_plan(self.model, FLAGS))
            document = glb_document(glb)
            [node_range] = node_ranges
            self.assertEqual((node_range['node'], node_range['firstIndex'], len(node_range['vertexSources'])), (0, 0, len(piece_positions(piece))))
            self.assertEqual(node_range['indexCount'], 3 * sum(len(triangle.vertices) - 2 for triangle in piece.triangles))
            self.assertEqual(document['extras']['nativeBspNodeRanges'], [{'node': 0, 'primitive': 0, 'firstIndex': 0, 'indexCount': node_range['indexCount']}])
            self.assertEqual(triangles, node_range['indexCount'] // 3)


class ChunkEdgePieceTests(unittest.TestCase):
    def test_nodes_wholly_inside_one_chunk_keep_the_bsp_step_10_glb_bytes(self):
        polygons = [synthetic_polygon(square_points(0, 0, 100)), synthetic_polygon([(200, 0, 0), (300, 0, 0), (350, 50, 0), (300, 100, 0), (200, 100, 0)]),
                    synthetic_polygon(square_points(400, 0, 100), surface_flags=0x00400000)]
        model = build_synthetic_level_model(polygons)
        grid = chunk_grid(RECTANGLES)
        clips = [clip_node_to_chunk_grid(node, node_source_polygon(model, model.nodes[node]), grid) for node in range(3)]
        self.assertEqual([(clip.pieces, clip.outside_grid) for clip in clips], [({'chunk-0-0': whole_node_piece(node)}, False) for node in range(3)])
        sections = build_chunk_sections(model, whole_pieces([0, 1, 2]), [MATERIAL] * 3, FLAGS, {})
        glb = chunk_bsp_glb(model, 'chunk-0-0', sections, {MATERIAL: textured(MATERIAL)}, water_snap_plan(model, FLAGS))[0]
        self.assertEqual(hashlib.sha256(glb).hexdigest(), STEP_10_THREE_NODE_GLB_SHA256)

    def test_a_floor_ending_on_a_chunk_edge_is_whole_in_the_lower_chunk_and_a_wall_on_the_edge_belongs_to_the_upper_chunk(self):
        floor = node_clip(single_polygon_model(square_points(976, 0, 48)), RECTANGLES)
        wall = node_clip(single_polygon_model([(1024, 0, 0), (1024, 100, 0), (1024, 100, 100), (1024, 0, 100)]), RECTANGLES)
        self.assertEqual((floor.pieces, floor.outside_grid), ({'chunk-0-0': whole_node_piece(0)}, False))
        self.assertEqual((wall.pieces, wall.outside_grid), ({'chunk-1-0': whole_node_piece(0)}, False))

    def test_a_floor_across_a_chunk_edge_splits_at_the_edge_and_drops_its_zero_area_fan_triangle(self):
        clip = node_clip(single_polygon_model([(900, 0, 0), (1100, 0, 0), (1100, 100, 0), (900, 100, 0), (900, 50, 0)]), RECTANGLES)
        self.assertEqual((sorted(clip.pieces), clip.outside_grid), (['chunk-0-0', 'chunk-1-0'], False))
        triangles = [triangle for piece in clip.pieces.values() for triangle in piece.triangles]
        self.assertNotIn((0, 4, 3), [triangle.corners for triangle in triangles])
        self.assertTrue(all(any(newell_normal([vertex.position for vertex in triangle.vertices])) for triangle in triangles))
        self.assertEqual({chunk_id: piece_area(piece) for chunk_id, piece in clip.pieces.items()}, {'chunk-0-0': 12400.0, 'chunk-1-0': 7600.0})
        self.assertEqual({position[0] for position in piece_positions(clip.pieces['chunk-1-0'])}, {1024.0, 1100.0})


if __name__ == '__main__':
    unittest.main()
