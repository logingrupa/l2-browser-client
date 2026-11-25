from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_store.glb_container import glb_document_and_binary
from support.level_model_fixture import build_synthetic_level_model, square_points, synthetic_polygon
from world.bsp_chunk_geometry import (BspSurfaceMaterial, build_chunk_sections, chunk_bsp_glb, load_bsp_poly_flags, node_source_polygon,
                                      round_half_up_by_floor, water_snap_plan)
from world.bsp_chunk_pieces import chunk_grid, clip_node_to_chunk_grid, whole_node_piece
from world.bsp_material_mapping_size import MaterialMappingSize
from world.static_placement_plan import ChunkRectangle

FLAGS = load_bsp_poly_flags()
MATERIAL = 'SyntheticTextures.Floor'
SQUARE_TEXTURE_COORDINATES_AT_64_BY_32 = [[-1.0, -2.0], [0.5625, -2.0], [0.5625, 1.125], [-1.0, 1.125]]


def texture_coordinates_of_primitives(glb):
    document, binary = glb_document_and_binary(glb)
    primitives = []
    for mesh in document['meshes']:
        attributes = mesh['primitives'][0]['attributes']
        if 'TEXCOORD_0' not in attributes:
            primitives.append(None)
            continue
        accessor = document['accessors'][attributes['TEXCOORD_0']]
        view = document['bufferViews'][accessor['bufferView']]
        values = struct.unpack_from(f'<{accessor["count"] * 2}f', binary, view.get('byteOffset', 0))
        primitives.append([list(values[index:index + 2]) for index in range(0, len(values), 2)])
    return primitives


def chunk_texture_coordinates(model, mapping_size):
    sections = build_chunk_sections(model, [whole_node_piece(node) for node in range(len(model.nodes))], [MATERIAL] * len(model.nodes), FLAGS, {})
    glb, _, _, _ = chunk_bsp_glb(model, 'chunk-0-0', sections, {MATERIAL: BspSurfaceMaterial(MATERIAL, None, mapping_size, False, None)},
                                 water_snap_plan(model, FLAGS))
    return texture_coordinates_of_primitives(glb)


class BspTextureCoordinateTests(unittest.TestCase):
    def test_each_vertex_projects_from_the_surface_base_over_the_mapping_size_then_drops_the_rounded_node_mean(self):
        model = build_synthetic_level_model([synthetic_polygon(square_points(0, 0, 100))])
        self.assertEqual(chunk_texture_coordinates(model, MaterialMappingSize(64, 32)), [SQUARE_TEXTURE_COORDINATES_AT_64_BY_32])

    def test_the_projection_is_relative_to_the_surface_base_point(self):
        moved = build_synthetic_level_model([synthetic_polygon(square_points(200, 0, 100))])
        self.assertEqual(chunk_texture_coordinates(moved, MaterialMappingSize(64, 32)), [SQUARE_TEXTURE_COORDINATES_AT_64_BY_32])
        model = build_synthetic_level_model([synthetic_polygon(square_points(0, 0, 100))])
        model.surfs[0].p_base = 2
        self.assertEqual(chunk_texture_coordinates(model, MaterialMappingSize(64, 32)),
                         [[[-0.5625, -1.125], [1.0, -1.125], [1.0, 2.0], [-0.5625, 2.0]]])

    def test_every_node_recentres_on_its_own_mean_and_adds_no_pan(self):
        model = build_synthetic_level_model([synthetic_polygon(square_points(0, 0, 100)), synthetic_polygon(square_points(0, 200, 100))])
        self.assertEqual(chunk_texture_coordinates(model, MaterialMappingSize(64, 32)), [SQUARE_TEXTURE_COORDINATES_AT_64_BY_32 * 2])

    def test_a_negative_mapping_size_divides_as_a_signed_value(self):
        model = build_synthetic_level_model([synthetic_polygon(square_points(0, 0, 100))])
        self.assertEqual(chunk_texture_coordinates(model, MaterialMappingSize(-64, 32)),
                         [[[1.0, -2.0], [-0.5625, -2.0], [-0.5625, 1.125], [1.0, 1.125]]])

    def test_a_material_without_a_mapping_size_writes_no_texture_coordinates(self):
        model = build_synthetic_level_model([synthetic_polygon(square_points(0, 0, 100))])
        self.assertEqual(chunk_texture_coordinates(model, None), [None])

    def test_a_square_split_over_four_chunks_draws_the_whole_node_mapping_at_every_clip_point(self):
        model = build_synthetic_level_model([synthetic_polygon(square_points(0, 0, 100))])
        rectangles = [ChunkRectangle(f'chunk-{column}-{row}', (x_low, y_low), (x_high, y_high))
                      for row, (y_low, y_high) in enumerate(((-128.0, 75.0), (75.0, 128.0))) for column, (x_low, x_high) in enumerate(((-128.0, 25.0), (25.0, 128.0)))]
        pieces = clip_node_to_chunk_grid(0, node_source_polygon(model, model.nodes[0]), chunk_grid(rectangles)).pieces
        self.assertEqual(len(pieces), 4)
        material = {MATERIAL: BspSurfaceMaterial(MATERIAL, None, MaterialMappingSize(64, 32), False, None)}
        for chunk_id, piece in pieces.items():
            glb = chunk_bsp_glb(model, chunk_id, build_chunk_sections(model, [piece], [MATERIAL], FLAGS, {}), material, water_snap_plan(model, FLAGS))[0]
            positions = [vertex.position for triangle in piece.triangles for vertex in triangle.vertices]
            self.assertEqual(texture_coordinates_of_primitives(glb), [[[x / 64 - 1, y / 32 - 2] for x, y, _ in positions]], chunk_id)

    def test_the_mean_rounds_by_adding_one_half_then_taking_the_floor(self):
        self.assertEqual([round_half_up_by_floor(value) for value in (0.78125, 1.5625, 0.5, -0.5, -0.78125, -1.5625, 2.4999)],
                         [1, 2, 1, 0, -1, -2, 2])


if __name__ == '__main__':
    unittest.main()
