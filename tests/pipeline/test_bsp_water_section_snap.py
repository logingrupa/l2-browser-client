import json
from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_catalog.ue2 import FormatError
from native_store.glb_container import glb_document_and_binary
from support.level_model_fixture import build_synthetic_level_model, square_points, synthetic_polygon
from support.real_client_tile_bsp import REFERENCE_CLIENT, read_real_client_tile_bsp
from synthetic_class_scripts import scratch_work_root
from test_world_bsp_step import MATERIAL, OTHER_MATERIAL, RECTANGLES, textured, whole_pieces
from world.bsp_chunk_geometry import BSP_POLY_FLAGS_PATH, build_chunk_sections, chunk_bsp_glb, load_bsp_poly_flags, node_source_polygon, water_snap_plan
from world.bsp_chunk_pieces import chunk_grid, clip_node_to_chunk_grid
from world.terrain_coordinates import f32

FLAGS = load_bsp_poly_flags()
WATER_SURFACE_FLAGS = 0x00088028
WATER_SURFACE_FLAG = 0x00080000
SNAPPED_Z = -3780.0
EXCLUSIVE_LOWER_Z = -3870.0
EXCLUSIVE_UPPER_Z = -3670.0
SEA_TILE = '15_22'
SEA_NODE = 59
SEA_PLANE_W = -3784.0
CHUNK_SEAM_X = 1024
MATERIALS = {MATERIAL: textured(MATERIAL), OTHER_MATERIAL: textured(OTHER_MATERIAL)}


def recipe_document():
    return json.loads(BSP_POLY_FLAGS_PATH.read_text(encoding='utf-8'))


def source_x_and_z_of_primitives(glb):
    document, binary = glb_document_and_binary(glb)
    primitives = []
    for mesh in document['meshes']:
        accessor = document['accessors'][mesh['primitives'][0]['attributes']['POSITION']]
        view = document['bufferViews'][accessor['bufferView']]
        values = struct.unpack_from(f'<{accessor["count"] * 3}f', binary, view.get('byteOffset', 0))
        primitives.append([(f32(values[index] / 0.01), f32(values[index + 1] / 0.01)) for index in range(0, len(values), 3)])
    return primitives


def source_z_of_primitives(glb):
    return [[height for _, height in primitive] for primitive in source_x_and_z_of_primitives(glb)]


def snapped_section_heights(polygons, materials):
    model = build_synthetic_level_model(polygons)
    sections = build_chunk_sections(model, whole_pieces(range(len(polygons))), materials, FLAGS, {})
    glb, records, _, _ = chunk_bsp_glb(model, 'chunk-0-0', sections, MATERIALS, water_snap_plan(model, FLAGS))
    return [(record['water'], heights) for record, heights in zip(records, source_z_of_primitives(glb))]


def scene_height(source_z):
    return f32(f32(source_z * 0.01) / 0.01)


def square_at(minimum_x, height):
    return square_points(minimum_x, 0, 100, height)


class WaterSectionSnapRecipeTests(unittest.TestCase):
    def test_the_recipe_pins_the_update_water_section_snap_literals_and_addresses(self):
        rule = recipe_document()['waterSectionVertexSnap']
        self.assertEqual((rule['surfaceFlag'], rule['surfaceFlagTestAddress'], rule['updateWaterSectionAddress'], rule['vertexWriteAddress']),
                         (WATER_SURFACE_FLAG, '0x10669e5f', '0x10666940', '0x10666a37'))
        self.assertEqual(rule['updateWaterSectionCallAddresses'], ['0x10669ee5', '0x10669f01', '0x10668b69', '0x10668b99'])
        self.assertEqual(rule['vertexCompareAddresses'], ['0x10666a21', '0x10666a35'])
        self.assertEqual([(rule[field]['value'], rule[field]['literalAddress'], rule[field]['literalType']) for field in ('exclusiveLowerZ', 'exclusiveUpperZ', 'snappedZ')],
                         [(EXCLUSIVE_LOWER_Z, '0x108dc8c0', 'f64'), (EXCLUSIVE_UPPER_Z, '0x108dc8b0', 'f64'), (SNAPPED_Z, '0x108dcf20', 'f32')])
        self.assertEqual([(source['item'], source['sha256'][:8]) for source in rule['sources']], [('RM-44', '3e7abf72'), ('RM-6', 'cf7a0248')])
        self.assertEqual(FLAGS.water_snap, (WATER_SURFACE_FLAG, EXCLUSIVE_LOWER_Z, EXCLUSIVE_UPPER_Z, SNAPPED_Z))

    def test_a_snap_rule_with_a_missing_field_or_a_literal_outside_its_range_is_refused(self):
        for field, value in (('vertexWriteAddress', None), ('snappedZ', {'value': -3900.0, 'literalAddress': '0x108dcf20', 'literalType': 'f32'}),
                             ('exclusiveLowerZ', {'value': -3870.0, 'literalAddress': '0x108dc8c0', 'literalType': 'f32'}), ('sources', [])):
            document = recipe_document()
            if value is None:
                del document['waterSectionVertexSnap'][field]
            else:
                document['waterSectionVertexSnap'][field] = value
            path = scratch_work_root(self, 'bsp-poly-flags-') / 'bsp-poly-flags.json'
            path.write_text(json.dumps(document), encoding='utf-8')
            with self.assertRaisesRegex(FormatError, 'waterSectionVertexSnap'):
                load_bsp_poly_flags(path)


class WaterSectionSnapTests(unittest.TestCase):
    def test_each_vertex_snaps_only_strictly_inside_the_general_range(self):
        heights = [-3871.0, EXCLUSIVE_LOWER_Z, -3869.75, -3784.0, -3670.25, EXCLUSIVE_UPPER_Z, -3669.0]
        polygons = [synthetic_polygon(square_at(index * 200, height), surface_flags=WATER_SURFACE_FLAGS) for index, height in enumerate(heights)]
        [(water, snapped)] = snapped_section_heights(polygons, [MATERIAL] * len(polygons))
        expected = [scene_height(SNAPPED_Z if EXCLUSIVE_LOWER_Z < height < EXCLUSIVE_UPPER_Z else height) for height in heights for _ in range(4)]
        self.assertEqual((water, snapped), (True, expected))

    def test_the_snap_tests_each_vertex_of_a_sloped_water_polygon_alone(self):
        sloped = [(0, 0, -3900.0), (100, 0, -3800.0), (100, 100, -3700.0), (0, 100, -3800.0)]
        [(_, snapped)] = snapped_section_heights([synthetic_polygon(sloped, surface_flags=WATER_SURFACE_FLAGS)], [MATERIAL])
        self.assertEqual(snapped, [scene_height(-3900.0), scene_height(SNAPPED_Z), scene_height(SNAPPED_Z), scene_height(SNAPPED_Z)])

    def test_a_sloped_water_polygon_cut_at_a_chunk_seam_interpolates_its_snapped_corners_on_the_cut_edge(self):
        sloped = [(974.0, 0.0, -3700.0), (1074.0, 0.0, -3600.0), (1074.0, 100.0, -3600.0), (974.0, 100.0, -3700.0)]
        model = build_synthetic_level_model([synthetic_polygon(sloped, surface_flags=WATER_SURFACE_FLAGS)])
        clip = clip_node_to_chunk_grid(0, node_source_polygon(model, model.nodes[0]), chunk_grid(RECTANGLES))
        self.assertEqual(sorted(clip.pieces), ['chunk-0-0', 'chunk-1-0'])
        expected_height_at_x = {974: SNAPPED_Z, CHUNK_SEAM_X: (SNAPPED_Z + -3600.0) / 2, 1074: -3600.0}
        for chunk_id, piece in clip.pieces.items():
            sections = build_chunk_sections(model, [piece], [MATERIAL], FLAGS, {})
            [vertices] = source_x_and_z_of_primitives(chunk_bsp_glb(model, chunk_id, sections, MATERIALS, water_snap_plan(model, FLAGS))[0])
            self.assertIn(CHUNK_SEAM_X, {round(x) for x, _ in vertices})
            self.assertEqual([height for _, height in vertices], [scene_height(expected_height_at_x[round(x)]) for x, _ in vertices])

    def test_a_render_section_without_a_water_surface_keeps_its_heights(self):
        [(water, heights)] = snapped_section_heights([synthetic_polygon(square_at(0, -3784.0))], [MATERIAL])
        self.assertEqual((water, heights), (False, [scene_height(-3784.0)] * 4))

    def test_a_water_node_splits_from_its_render_section_and_both_sections_snap(self):
        polygons = [synthetic_polygon(square_at(0, -3784.0)), synthetic_polygon(square_at(200, -3784.0), surface_flags=WATER_SURFACE_FLAGS),
                    synthetic_polygon(square_at(400, -3784.0), section=1)]
        self.assertEqual(snapped_section_heights(polygons, [MATERIAL] * 3),
                         [(False, [scene_height(SNAPPED_Z)] * 4), (True, [scene_height(SNAPPED_Z)] * 4), (False, [scene_height(-3784.0)] * 4)])

    def test_a_water_node_that_is_not_drawn_snaps_no_render_section(self):
        polygons = [synthetic_polygon(square_at(0, -3784.0)), synthetic_polygon(square_at(200, -3784.0), surface_flags=WATER_SURFACE_FLAGS | 0x1)]
        model = build_synthetic_level_model(polygons)
        self.assertEqual(water_snap_plan(model, FLAGS).render_sections, frozenset())

    def test_the_snap_leaves_the_node_plane_and_texture_coordinates_unchanged(self):
        polygons = [synthetic_polygon(square_at(0, -3784.0), surface_flags=WATER_SURFACE_FLAGS)]
        model = build_synthetic_level_model(polygons)
        sections = build_chunk_sections(model, whole_pieces([0]), [MATERIAL], FLAGS, {})
        snapped = chunk_bsp_glb(model, 'chunk-0-0', sections, MATERIALS, water_snap_plan(model, FLAGS))[0]
        unsnapped = chunk_bsp_glb(model, 'chunk-0-0', sections, MATERIALS, water_snap_plan(model, FLAGS)._replace(render_sections=frozenset()))[0]
        snapped_document, unsnapped_document = glb_document_and_binary(snapped)[0], glb_document_and_binary(unsnapped)[0]
        self.assertEqual(model.nodes[0].plane[3], -3784.0)
        self.assertEqual(snapped_document['extras'], unsnapped_document['extras'])
        self.assertNotEqual(snapped, unsnapped)


@unittest.skipUnless(REFERENCE_CLIENT.is_dir(), 'the conversion client E:/Lineage2-client is absent')
class RealClientSeaSnapTests(unittest.TestCase):
    def test_the_15_22_sea_draws_at_minus_3780_while_its_plane_stays_minus_3784(self):
        tile = read_real_client_tile_bsp(self.addCleanup, SEA_TILE)
        node = tile.model.nodes[SEA_NODE]
        snap_plan = water_snap_plan(tile.model, tile.flags)
        self.assertEqual((node.plane[3], snap_plan.render_sections), (SEA_PLANE_W, frozenset({node.i_section})))
        section_nodes = [index for index, other in enumerate(tile.model.nodes) if other.i_section == node.i_section and other.num_vertices >= 3]
        self.assertEqual(section_nodes, [SEA_NODE])
        sections = build_chunk_sections(tile.model, whole_pieces([SEA_NODE]), {tile.model.nodes[SEA_NODE].i_surf: MATERIAL}, tile.flags, {})
        glb, records, _, _ = chunk_bsp_glb(tile.model, 'chunk-0-0', sections, MATERIALS, snap_plan)
        self.assertEqual(([record['water'] for record in records], source_z_of_primitives(glb)), ([True], [[scene_height(SNAPPED_Z)] * 4]))
        source_heights = [tile.model.points[tile.model.verts[node.i_vert_pool + offset][0]][2] for offset in range(node.num_vertices)]
        self.assertEqual(source_heights, [SEA_PLANE_W] * 4)


if __name__ == '__main__':
    unittest.main()
