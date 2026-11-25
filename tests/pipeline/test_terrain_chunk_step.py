import hashlib
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_catalog.ue2 import FormatError
from native_store.gap_rows import validate_gap_row
from world import terrain_layers
from world.native_terrain_sectors import sector_oracle, select_terrain_sectors
from world.terrain_chunk_step import (TERRAIN_CHUNK_STEP_ALGORITHM_VERSION, build_tile_terrain_chunks, layers_after_valid_prefix, terrain_layer_gap_rows,
                                      tile_layer_summaries, tile_terrain_row)
from world.terrain_coordinates import f32, native_to_gltf
from world.terrain_layers import SEAMLESS_MASK_UV_FORMULA, layer_matrix_gap_reasons, layer_records, seamless_mask_uv_rule
from world.terrain_rectangle_mesh import build_terrain_rectangle_gltf
from world.terrain_sector_layer_selection import valid_layer_prefix
from world.tile_chunk_plan import plan_tile_chunks
from synthetic_terrain_fixture import (IDENTITY_TEXTURE_MATRIX, SYNTHETIC_TERRAIN_OBJECT, glb_mesh_arrays, glb_triangle_positions,
                                       synthetic_layer_records, synthetic_serialized_layers, synthetic_terrain, synthetic_topology_words)

TILE_ID = '20_21'
SOURCE_IDENTITY = {'path': 'maps/20_21.unr', 'sha256': 'a' * 64}
EVIDENCE = 'work/tile__20_21/terrain/receipt.json'
REAL_TERRAIN_INDEX_PATH = ROOT / 'artifacts/lane-store/world/work/tile__20_21/terrain/products/terrain-chunks.json'
WORLD_07_DISCRIMINATING_CASES_PATH = ROOT / 'tests/fixtures/world-07/discriminating-cases.json'
THREE_LAYER_FOUR_SECTOR_CHUNK_GLB_SHA256 = 'dadfba4613c3802021a0e11d01e356b8d8dfb825a1ffc8cebc0ef1a4aca31e45'
NO_SEAM_STRIP = {'column': None, 'row': None, 'corner': None}
SYNTHETIC_TO_WORLD = {'origin': [0.0, 0.0, 0.0], 'axes': [[128.0, 0.0, 0.0], [0.0, 128.0, 0.0], [0.0, 0.0, 1.0]]}
SYNTHETIC_TO_HEIGHTMAP = {'origin': [0.0, 0.0, 0.0], 'axes': [[1 / 128, 0.0, 0.0], [0.0, 1 / 128, 0.0], [0.0, 0.0, 1.0]]}


def synthetic_chunk_plan(native):
    terrain_actor = {'id': 'interlude:Fixture.TerrainInfo0', 'object': native['object'],
                     'sourceTransform': {'Location': {'status': 'serialized', 'value': {'X': 0.0, 'Y': 0.0, 'Z': 0.0}}}}
    terrain_record = {'id': terrain_actor['id'], 'terrainScale': {'X': 128.0, 'Y': 128.0, 'Z': 76.0}}
    return plan_tile_chunks(TILE_ID, native, terrain_record, [terrain_actor], (None, 'player-start-missing'))


def build_synthetic_chunks(sector_columns, sector_rows, layer_indices=(0, 1, 2), words=None, mutate=None, seam_far_heights=None):
    native, points = synthetic_terrain(sector_columns, sector_rows)
    if mutate:
        mutate(native)
    plan = synthetic_chunk_plan(native)
    records = synthetic_layer_records(layer_indices)
    results = build_tile_terrain_chunks(TILE_ID, native, points, words or synthetic_topology_words(native), records, tile_layer_summaries(records),
                                        plan['chunks'], SOURCE_IDENTITY, EVIDENCE, seam_far_heights or NO_SEAM_STRIP)
    return native, points, plan, {record['chunkId']: (record, glb) for record, glb in results}, [record for record, _ in results]


def synthetic_terrain_layer_records(serialized_layers):
    terrain = {'id': f'interlude:{SYNTHETIC_TERRAIN_OBJECT}', 'layers': serialized_layers}
    native = {'object': SYNTHETIC_TERRAIN_OBJECT, 'exportIndex': 1, 'toWorld': SYNTHETIC_TO_WORLD, 'toHeightmap': SYNTHETIC_TO_HEIGHTMAP}
    package = SimpleNamespace(exports=[{'object': SYNTHETIC_TERRAIN_OBJECT}])
    with patch.object(terrain_layers, 'layer_sampling_source', return_value=None):
        return layer_records(terrain, native, package, 'maps/Fixture.unr')


def float32_point(point):
    return tuple(f32(value) for value in native_to_gltf(point))


class VerifiedMaskUvRuleTests(unittest.TestCase):
    def test_the_rule_is_the_seamless_db13_mask_uv_formula_labelled_verified(self):
        rule = seamless_mask_uv_rule()
        self.assertEqual({key: rule[key] for key in ('id', 'formula', 'status')},
                         {'id': 'db13-uv-alpha-seamless-mask-uv', 'formula': SEAMLESS_MASK_UV_FORMULA, 'status': 'verified'})
        self.assertIn('UV-ALPHA', rule['source'])
        self.assertEqual(TERRAIN_CHUNK_STEP_ALGORITHM_VERSION, 6)

    def test_every_chunk_record_and_glb_carries_the_verified_label_and_its_source(self):
        _, _, _, by_chunk, records = build_synthetic_chunks(8, 8)
        self.assertEqual(len(records), 4)
        for record in records:
            with self.subTest(chunk=record['chunkId']):
                self.assertEqual(record['maskUvRule'], 'verified')
                self.assertEqual(record['maskUvRuleSource'], 'db13-uv-alpha-seamless-mask-uv')
                self.assertEqual(glb_mesh_arrays(by_chunk[record['chunkId']][1])['extras']['maskUVRule']['status'], 'verified')


class ChunkGeometryTests(unittest.TestCase):
    def test_chunk_positions_are_the_source_points_of_its_rectangle(self):
        native, points, plan, by_chunk, _ = build_synthetic_chunks(8, 8)
        for chunk in plan['chunks']:
            with self.subTest(chunk=chunk['chunkId']):
                record, glb = by_chunk[chunk['chunkId']]
                (first_x, first_y), (last_x, last_y) = chunk['sectorRectangle']['minOffset'], chunk['sectorRectangle']['maxOffset']
                expected = [float32_point(points[y * native['width'] + x])
                            for y in range(first_y, last_y + 3) for x in range(first_x, last_x + 3)]
                self.assertEqual(glb_mesh_arrays(glb)['POSITION'], expected)
                self.assertEqual(record['terrain']['bytes'], len(glb))
                self.assertEqual(record['triangleCount'], 8 * 8 * 2)
                self.assertEqual(record['hiddenQuads'], 0)
                self.assertEqual(record['gapRows'], [])

    def test_horizontal_neighbours_share_an_identical_boundary_vertex_column(self):
        _, _, _, by_chunk, _ = build_synthetic_chunks(8, 8)
        left, right = (glb_mesh_arrays(by_chunk[name][1]) for name in ('chunk-0-0', 'chunk-1-0'))
        row_length = 9
        for attribute in ('POSITION', 'NORMAL'):
            left_edge = [left[attribute][row * row_length + row_length - 1] for row in range(row_length)]
            right_edge = [right[attribute][row * row_length] for row in range(row_length)]
            self.assertEqual(left_edge, right_edge, attribute)


class ChunkAdjacencyTests(unittest.TestCase):
    def test_chunk_triangles_together_equal_the_whole_rectangle_and_no_quad_is_emitted_twice(self):
        native, points, _, by_chunk, records = build_synthetic_chunks(8, 8)
        words = synthetic_topology_words(native)
        oracle = sector_oracle(native, points)
        whole_rectangle = {'minOffset': [0, 0], 'maxOffset': [14, 14]}
        region, _ = select_terrain_sectors(native, oracle, {'terrainSectorRectangle': whole_rectangle})
        whole_files, whole_statistics = build_terrain_rectangle_gltf(native, points, words, synthetic_layer_records((0, 1, 2)), region,
                                                                     seamless_mask_uv_rule(), whole_rectangle, 'terrain_chunk_step.py',
                                                                     NO_SEAM_STRIP)
        chunk_triangles = [glb_triangle_positions(glb_mesh_arrays(glb)) for _, glb in by_chunk.values()]
        self.assertEqual(sum(len(triangles) for triangles in chunk_triangles), whole_statistics['triangleCount'])
        self.assertEqual(sum(record['triangleCount'] for record in records), whole_statistics['triangleCount'])
        self.assertEqual(set().union(*chunk_triangles), glb_triangle_positions(glb_mesh_arrays(whole_files['terrain.glb'])))

    def test_vertical_neighbours_share_an_identical_boundary_vertex_row(self):
        _, _, _, by_chunk, _ = build_synthetic_chunks(8, 8)
        lower, upper = (glb_mesh_arrays(by_chunk[name][1]) for name in ('chunk-0-0', 'chunk-0-1'))
        row_length = 9
        for attribute in ('POSITION', 'NORMAL'):
            self.assertEqual(lower[attribute][-row_length:], upper[attribute][:row_length], attribute)


class EmptyAndFailedChunkTests(unittest.TestCase):
    def test_a_chunk_whose_quads_are_all_hidden_has_no_terrain_no_glb_and_no_gap_row(self):
        native, points = synthetic_terrain(4, 4)
        words = synthetic_topology_words(native, visibility_word=0)
        plan = synthetic_chunk_plan(native)
        records = synthetic_layer_records((0,))
        [(record, glb)] = build_tile_terrain_chunks(TILE_ID, native, points, words, records, tile_layer_summaries(records), plan['chunks'],
                                                    SOURCE_IDENTITY, EVIDENCE, NO_SEAM_STRIP)
        self.assertIsNone(glb)
        self.assertIsNone(record['terrain'])
        self.assertEqual((record['hiddenQuads'], record['triangleCount'], record['gapRows']), (64, 0, []))
        self.assertEqual(tile_terrain_row(TILE_ID, SOURCE_IDENTITY, [], [record], [], EVIDENCE)['status'], 'pass')

    def test_a_chunk_whose_sector_xy_bounds_disagree_with_the_samples_gets_one_decode_gap_row(self):
        def shift_one_sector_x_bound(native):
            native['sectors'][36]['bounds'][0] += 1.0
        _, _, _, by_chunk, records = build_synthetic_chunks(8, 8, mutate=shift_one_sector_x_bound)
        record, glb = by_chunk['chunk-1-1']
        self.assertIsNone(glb)
        self.assertIsNone(record['terrain'])
        [gap_row] = record['gapRows']
        validate_gap_row(gap_row)
        self.assertEqual(gap_row['reason'], 'decode-failed:Selected rectangle has not passed its declared native bounds oracle policy')
        self.assertEqual(gap_row['sourceIdentity'], {**SOURCE_IDENTITY, 'object': 'Fixture.TerrainInfo0.TerrainSector36'})
        self.assertEqual((gap_row['key'], gap_row['step'], gap_row['status']), ('tile:20_21', 'terrain', 'gap'))
        self.assertIn('Fixture.TerrainInfo0.TerrainSector36', record['sectorObjects'])
        self.assertTrue(all(by_chunk[name][1] is not None for name in ('chunk-0-0', 'chunk-0-1', 'chunk-1-0')))
        tile_row = tile_terrain_row(TILE_ID, SOURCE_IDENTITY, [], records, [], EVIDENCE)
        self.assertEqual((tile_row['status'], tile_row['reason']), ('gap', gap_row['reason']))

    def test_two_builds_of_the_same_source_give_byte_identical_records_and_glbs(self):
        first, second = build_synthetic_chunks(8, 8)[3], build_synthetic_chunks(8, 8)[3]
        self.assertEqual(json.dumps({name: record for name, (record, _) in first.items()}, sort_keys=True),
                         json.dumps({name: record for name, (record, _) in second.items()}, sort_keys=True))
        self.assertEqual({name: glb for name, (_, glb) in first.items()}, {name: glb for name, (_, glb) in second.items()})


class LayerOrderTests(unittest.TestCase):
    def test_layers_keep_serialized_index_order_and_count_when_diffuse_names_sort_differently(self):
        textures = {0: 'Fixture.Zeta', 1: 'Fixture.Alpha', 2: 'Fixture.Mu', 3: 'Fixture.Beta'}
        summaries = tile_layer_summaries(synthetic_layer_records((0, 1, 2, 3), textures))
        self.assertEqual([layer['index'] for layer in summaries], [0, 1, 2, 3])
        self.assertEqual([layer['texture'] for layer in summaries], ['Fixture.Zeta', 'Fixture.Alpha', 'Fixture.Mu', 'Fixture.Beta'])
        _, _, _, _, chunk_records = build_synthetic_chunks(4, 4, layer_indices=(0, 1, 2, 3))
        self.assertEqual([layer['index'] for layer in chunk_records[0]['layers']], [0, 1, 2, 3])

    def test_the_world_07_seven_layer_order_survives_into_the_chunk_records_and_glb(self):
        observed_layers = json.loads(WORLD_07_DISCRIMINATING_CASES_PATH.read_text(encoding='utf-8'))['sevenLayers']['layers']
        self.assertEqual(observed_layers, [0, 2, 3, 4, 5, 6, 7])
        _, _, _, by_chunk, chunk_records = build_synthetic_chunks(4, 4, layer_indices=observed_layers)
        self.assertEqual([layer['index'] for layer in chunk_records[0]['layers']], observed_layers)
        extras = glb_mesh_arrays(by_chunk['chunk-0-0'][1])['extras']
        self.assertEqual([layer['index'] for layer in extras['nativeLayers']], observed_layers)


class ValidLayerPrefixTests(unittest.TestCase):
    def test_a_slot_without_both_texture_and_alpha_map_ends_the_drawn_prefix_and_later_slots_are_recorded_without_a_gap_row(self):
        serialized_layers = synthetic_serialized_layers((0, 1, 2, 3, 4), texture_only_indices=(2,))
        records = synthetic_terrain_layer_records(serialized_layers)
        self.assertEqual([record['index'] for record in records], [0, 1])
        self.assertEqual(layers_after_valid_prefix(serialized_layers, records), [2, 3, 4])
        self.assertEqual(layer_matrix_gap_reasons(records), {})
        self.assertEqual(terrain_layer_gap_rows(TILE_ID, SOURCE_IDENTITY, SYNTHETIC_TERRAIN_OBJECT, layer_matrix_gap_reasons(records), EVIDENCE), [])

    def test_an_empty_first_slot_leaves_no_drawn_layer_and_the_height_mesh_has_no_base_layer_uv_set(self):
        self.assertEqual(valid_layer_prefix(synthetic_serialized_layers((0, 1), empty_indices=(0,))), [])
        native, points, _, by_chunk, chunk_records = build_synthetic_chunks(4, 4, layer_indices=())
        [(record, glb)] = by_chunk.values()
        self.assertEqual((record['triangleCount'], record['layers']), (8 * 8 * 2, []))
        arrays = glb_mesh_arrays(glb)
        self.assertEqual(arrays['attributeNames'], ['NORMAL', 'POSITION', 'TEXCOORD_0'])
        self.assertEqual(arrays['POSITION'], [float32_point(points[y * native['width'] + x]) for y in range(9) for x in range(9)])
        self.assertEqual((arrays['extras']['maskUvSet'], arrays['extras']['baseLayerUvSet'], arrays['extras']['nativeLayers']), (0, None, []))
        self.assertEqual(tile_terrain_row(TILE_ID, SOURCE_IDENTITY, [], chunk_records, [], EVIDENCE)['status'], 'pass')

    def test_a_three_layer_chunk_keeps_its_pinned_glb_and_texcoord_1_from_its_first_layer(self):
        glb = build_synthetic_chunks(4, 4)[3]['chunk-0-0'][1]
        self.assertEqual(hashlib.sha256(glb).hexdigest(), THREE_LAYER_FOUR_SECTOR_CHUNK_GLB_SHA256)
        arrays = glb_mesh_arrays(glb)
        self.assertEqual(arrays['attributeNames'], ['NORMAL', 'POSITION', 'TEXCOORD_0', 'TEXCOORD_1'])
        self.assertEqual((arrays['extras']['maskUvSet'], arrays['extras']['baseLayerUvSet']), (0, 1))


class LayerMatrixTests(unittest.TestCase):
    PLACEMENTS = {'xz axis': {'TextureMapAxis': 1}, 'yz axis': {'TextureMapAxis': 2}, 'texture rotation': {'TextureRotation': 16384.0},
                  'layer rotation': {'LayerRotation': {'Pitch': 0, 'Roll': 0, 'Yaw': 16384}}, 'u pan': {'UPan': 4.0}, 'v pan': {'VPan': 4.0},
                  'unequal scale': {'UScale': 2.0, 'VScale': 3.5}}

    def test_every_axis_rotation_pan_and_scale_converts_through_the_recipe_and_a_differing_serialized_matrix_is_a_gap_row(self):
        for case, placement in self.PLACEMENTS.items():
            with self.subTest(case=case):
                records = synthetic_terrain_layer_records(synthetic_serialized_layers((0, 1), placement_overrides={1: placement}))
                self.assertEqual([record['index'] for record in records], [0, 1])
                self.assertTrue(records[0]['serializedMatrixMatches'])
                self.assertNotEqual(records[1]['worldToTextureRowMajor'], records[0]['worldToTextureRowMajor'])
                self.assertIs(records[1]['serializedMatrixMatches'], False)
                self.assertEqual(layer_matrix_gap_reasons(records), {1: 'terrain-layer-matrix-differs:1'})
                [gap_row] = terrain_layer_gap_rows(TILE_ID, SOURCE_IDENTITY, SYNTHETIC_TERRAIN_OBJECT, layer_matrix_gap_reasons(records), EVIDENCE)
                validate_gap_row(gap_row)
                self.assertEqual((gap_row['step'], gap_row['status'], gap_row['reason']), ('terrain', 'gap', 'terrain-layer-matrix-differs:1'))

    def test_an_unrotated_unit_scale_layer_takes_the_recipe_matrix_equal_to_its_serialized_matrix_and_the_verified_mask_uv(self):
        [record] = synthetic_terrain_layer_records(synthetic_serialized_layers((0,)))
        self.assertEqual(record['worldToTextureRowMajor'], IDENTITY_TEXTURE_MATRIX)
        self.assertTrue(record['serializedMatrixMatches'])
        self.assertEqual((record['maskUV'], record['maskUVStatus']), (SEAMLESS_MASK_UV_FORMULA, 'verified'))

    def test_a_layer_without_a_serialized_matrix_still_converts_through_the_recipe_and_has_no_check_to_fail(self):
        serialized = synthetic_serialized_layers((0, 1))
        serialized[1]['properties'] = [prop for prop in serialized[1]['properties'] if prop['name'] != 'TerrainMatrix']
        records = synthetic_terrain_layer_records(serialized)
        self.assertEqual([(record['worldToTextureRowMajor'], record['serializedMatrixMatches']) for record in records],
                         [(IDENTITY_TEXTURE_MATRIX, True), (IDENTITY_TEXTURE_MATRIX, None)])
        self.assertEqual(layer_matrix_gap_reasons(records), {})

    def test_a_layer_missing_a_scale_is_refused(self):
        with self.assertRaisesRegex(FormatError, 'does not serialize UScale'):
            synthetic_terrain_layer_records(synthetic_serialized_layers((0,), placement_overrides={0: {'UScale': None}}))


@unittest.skipUnless(REAL_TERRAIN_INDEX_PATH.is_file(), 'the 20_21 terrain unit is not sealed in this checkout')
class RealTileTerrainTests(unittest.TestCase):
    def test_the_sealed_20_21_terrain_writes_every_chunk_labelled_verified_with_the_research_z_mismatch_count(self):
        index = json.loads(REAL_TERRAIN_INDEX_PATH.read_text(encoding='utf-8'))
        self.assertEqual(len(index['chunks']), 16)
        self.assertTrue(all(chunk['terrain'] is not None for chunk in index['chunks']))
        self.assertEqual({chunk['maskUvRule'] for chunk in index['chunks']}, {'verified'})
        self.assertEqual(sum(chunk['cachedZBoundsMismatched'] for chunk in index['chunks']), 238)
        self.assertEqual({len(chunk['layers']) for chunk in index['chunks']}, {9})


if __name__ == '__main__':
    unittest.main()
