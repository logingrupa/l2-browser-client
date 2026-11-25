from functools import partial
from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from support.locked_terrain_tile import (CONVERSION_CLIENT_ROOT, locked_tile_layer_groups, locked_tile_selection_layers, read_locked_terrain_tile,
                                         texture_class_default_transparency_flags, texture_export_transparency)
from support.terrain_layer_rea_fixtures import read_db23_fixture
from world.native_terrain_sectors import bit
from world.terrain_layer_coverage import FIRST_TRIANGLE, SECOND_TRIANGLE, AlphaMapLayoutUnreviewed
from world.terrain_layers import seamless_mask_uv_rule, terrain_mask_uv
from world.terrain_seam_strip import CONVERTED_STATE, SeamNeighbour, far_heights_of_neighbour, far_vertex_point, neighbour_tile_id
from world.terrain_sector_layer_groups import AUTHORED_EDGE_TURN_BITMAP, AUTHORED_QUAD_VISIBILITY_BITMAP, pass_should_render_triangle, post_load_quad_visibility
from world.terrain_sector_layer_selection import ALL_ZERO_OUTCOME, SectorCoverageScanner, TerrainSelectionLayer

OWNER_TILE = '20_21'
NEIGHBOUR_TILE = '20_22'
HEIGHTMAP_SIDE = 256
SECTOR_SIDE = 16
GROUP_TUPLE_FIELDS = ('originalGroupIndex', 'finalGroupIndex', 'authoredLayer', 'tri0PassShouldRender', 'tri1PassShouldRender', 'quadSelected',
                      'emittedTriangleCount')
BORDER_QUADS = 511
KEPT_QUAD_GROUP_ROWS = 3100
SPLIT_TRIANGLE_DECISIONS = 51
QUAD_TRIANGLES = 2
STOCK_TEXTURE_PACKAGE_OF_UNREVIEWED_LAYOUT = ('T_Dion.', '123/19')
OWNER_LAST_ROW_MASK_V_BITS = 0x3f7f8000
NEIGHBOUR_FIRST_ROW_MASK_V_BITS = 0x3b000000
HEIGHT_SAMPLE_BYTES = 2
ALPHA_USE_LAYER = 6
DXT1_FORMAT_ID = 3


def float32_bits(value):
    return struct.unpack('<I', struct.pack('<f', value))[0]


def fixture_coords(to_world):
    return {'origin': to_world[0:3], 'axes': [to_world[3:6], to_world[6:9], to_world[9:12]]}


@unittest.skipUnless(CONVERSION_CLIENT_ROOT.is_dir(), 'the conversion client E:/Lineage2-client is absent')
class TwentyTwentyOneDb23Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from world.map_sources import MapSources
        from world.terrain_layer_selection_inputs import read_layer_alpha_map
        cls.map_sources = MapSources(CONVERSION_CLIENT_ROOT.resolve())
        cls.read_alpha_map = staticmethod(partial(read_layer_alpha_map, cls.map_sources))
        cls.tile = read_locked_terrain_tile(OWNER_TILE)
        cls.groups = locked_tile_layer_groups(cls.tile, cls.map_sources)
        cls.layers = {layer.index: layer for layer in locked_tile_selection_layers(cls.tile, cls.map_sources)}
        cls.sectors = {sector.object.rsplit('.', 1)[1]: sector for sector in cls.groups.sectors}
        cls.border = read_db23_fixture('border-quads.json')

    def test_all_511_border_quads_replay_every_kept_group_and_all_51_split_decisions_bit_for_bit(self):
        scanner = SectorCoverageScanner(self.tile.native, self.read_alpha_map)
        self.assertEqual(self.border['borderQuadsSchema']['groupTuple'], list(GROUP_TUPLE_FIELDS))
        self.assertEqual(len(self.border['borderQuads']), BORDER_QUADS)
        rows, split = 0, 0
        for quad in self.border['borderQuads']:
            sector = self.sectors[quad['sector']]
            (grid_x, grid_y), (local_x, local_y) = quad['globalXY'], quad['localXY']
            self.assertEqual((sector.export_index, sector.offset[0] + local_x, sector.offset[1] + local_y), (int(quad['sectorExportHex'], 16), grid_x, grid_y))
            retained = [self.layers[index] for index in sector.retained_layers]
            positions = {group.layer_index: (position, group) for position, group in enumerate(sector.groups)}
            for original, final, layer_index, first, second, selected, emitted in quad['groups']:
                rows += 1
                self.assertEqual(sector.retained_layers.index(layer_index), original, quad['id'])
                if original > 0:
                    decisions = tuple(int(pass_should_render_triangle(original, retained, (), grid_x, grid_y, triangle, quad['et'], scanner).renders)
                                      for triangle in (FIRST_TRIANGLE, SECOND_TRIANGLE))
                    self.assertEqual(decisions, (first, second), (quad['id'], layer_index))
                    split += first != second
                position, group = positions.get(layer_index, (None, None))
                drawn = int(group is not None and local_y * SECTOR_SIDE + local_x in group.quad_indices)
                self.assertEqual((drawn, emitted), (selected, QUAD_TRIANGLES * selected), (quad['id'], layer_index))
                if selected:
                    self.assertEqual(position, final, (quad['id'], layer_index))
        self.assertEqual((rows, split), (KEPT_QUAD_GROUP_ROWS, SPLIT_TRIANGLE_DECISIONS))
        self.assertEqual((self.border['summary']['totalKeptQuadGroupEvaluations'], self.border['summary']['splitTriangleDecisions']['totalSplitDecisions']),
                         (KEPT_QUAD_GROUP_ROWS, SPLIT_TRIANGLE_DECISIONS))
        self.assertEqual([quad for quad, bits in enumerate(self.groups.unresolved_quad_layer_bits) if bits], [])

    def test_post_load_orig_visibility_and_edge_turns_equal_every_border_quad_of_the_fixture(self):
        words = self.tile.bitmap_words
        orig = post_load_quad_visibility(words[AUTHORED_QUAD_VISIBILITY_BITMAP], HEIGHTMAP_SIDE, HEIGHTMAP_SIDE)
        for quad in self.border['borderQuads']:
            grid_x, grid_y = quad['globalXY']
            self.assertEqual((int(bit(words[AUTHORED_QUAD_VISIBILITY_BITMAP], HEIGHTMAP_SIDE, grid_x, grid_y)), int(bit(orig, HEIGHTMAP_SIDE, grid_x, grid_y)),
                              int(bit(words[AUTHORED_EDGE_TURN_BITMAP], HEIGHTMAP_SIDE, grid_x, grid_y))), (quad['visSer'], quad['visOrig'], quad['et']), quad['id'])
        self.assertEqual(list(orig), list(words['QuadVisibilityBitmapOrig']))
        self.assertEqual(list(words[AUTHORED_EDGE_TURN_BITMAP]), list(words['EdgeTurnBitmapOrig']))

    def neighbour_height_mip(self, neighbour_package, seam):
        from world.reader_cross_check_rows import declared_terrain_map_reference
        from world.terrain_height_texture import read_g16
        relative_path, height_package, height_item = self.map_sources.resolve(declared_terrain_map_reference(neighbour_package), 'Texture')
        self.assertEqual(relative_path, seam['tiles'][NEIGHBOUR_TILE]['texture']['relativePath'])
        return read_g16(height_package, height_item)['mips'][0]

    def test_the_seam_strip_owner_keeps_layers_masks_and_uvs_and_the_neighbour_row_0_supplies_the_row_256_height(self):
        seam = read_db23_fixture('seam-strip.json')
        self.assertEqual((seam['ownership']['stripOwner'], seam['ownership']['neighbor']), (f'{OWNER_TILE}.TerrainInfo0', f'{NEIGHBOUR_TILE}.TerrainInfo0'))
        self.assertEqual(neighbour_tile_id(OWNER_TILE, 'row'), NEIGHBOUR_TILE)
        neighbour = read_locked_terrain_tile(NEIGHBOUR_TILE)
        for tile_id, native in ((OWNER_TILE, self.tile.native), (NEIGHBOUR_TILE, neighbour.native)):
            self.assertEqual(native['toWorld'], fixture_coords(seam['tiles'][tile_id]['toWorld']), tile_id)
        height_mip = self.neighbour_height_mip(neighbour.package, seam)
        texture_xor, wrapper_bytes = seam['tiles'][NEIGHBOUR_TILE]['texture']['xor'], seam['tiles'][NEIGHBOUR_TILE]['texture']['wrapperBytes']
        samples = struct.unpack(f'<{len(height_mip["raw"]) // HEIGHT_SAMPLE_BYTES}H', height_mip['raw'])
        for vertex in (vertex for vertex in seam['fixture']['vertices'] if vertex['heightSource'] == NEIGHBOUR_TILE):
            column, row = vertex['height']['xy']
            sample_index = row * HEIGHTMAP_SIDE + column
            decoded = height_mip['raw'][HEIGHT_SAMPLE_BYTES * sample_index:HEIGHT_SAMPLE_BYTES * (sample_index + 1)]
            self.assertEqual((height_mip['sourceOffset'] + wrapper_bytes + HEIGHT_SAMPLE_BYTES * sample_index, decoded.hex(),
                              bytes(value ^ texture_xor for value in bytes.fromhex(vertex['height']['encodedLE'])).hex(), samples[sample_index]),
                             (vertex['height']['byteOffset'], vertex['height']['decodedLE'], vertex['height']['decodedLE'], vertex['height']['height16']),
                             vertex['grid'])
        frame = {'coords': neighbour.native['toWorld'], 'samples': samples, 'heightmapSize': [HEIGHTMAP_SIDE, HEIGHTMAP_SIDE]}
        far_heights = far_heights_of_neighbour(self.tile.native, None, SeamNeighbour('row', NEIGHBOUR_TILE, CONVERTED_STATE, frame))
        mask_uv_rule = seamless_mask_uv_rule()
        for vertex in seam['fixture']['vertices']:
            grid_x, grid_y = vertex['grid']
            mask_uv = terrain_mask_uv(grid_x, grid_y, HEIGHTMAP_SIDE, HEIGHTMAP_SIDE, mask_uv_rule)
            self.assertEqual(struct.pack('<2f', *mask_uv).hex(), vertex['alphaUVLE'], vertex['grid'])
            if vertex['heightSource'] == NEIGHBOUR_TILE:
                self.assertEqual(far_vertex_point(self.tile.native, grid_x, grid_y, far_heights[grid_x]), vertex['stitchedXYZ'], vertex['grid'])
                neighbour_uv = terrain_mask_uv(grid_x, 0, HEIGHTMAP_SIDE, HEIGHTMAP_SIDE, mask_uv_rule)
                self.assertEqual([struct.unpack('<f', struct.pack('<f', value))[0] for value in neighbour_uv], vertex['neighborAlphaUVAtSameXY'])
                self.assertEqual((float32_bits(mask_uv[1]), float32_bits(neighbour_uv[1])), (OWNER_LAST_ROW_MASK_V_BITS, NEIGHBOUR_FIRST_ROW_MASK_V_BITS))
        owner_sector = next(sector for sector in self.groups.sectors if sector.export_index == seam['tiles'][OWNER_TILE]['sector']['export'])
        self.assertEqual(list(owner_sector.offset), seam['tiles'][OWNER_TILE]['sector']['offset'])
        for quad in seam['fixture']['quads']:
            grid_x, grid_y = quad['grid']
            local_quad = quad['localPassMaskIndexBypassed']
            owner_bits = sum(1 << group.layer_index for group in owner_sector.groups if local_quad in group.quad_indices)
            self.assertEqual((self.groups.quad_layer_bits[grid_y * HEIGHTMAP_SIDE + grid_x], quad['postLoadOrigVisibility']), (owner_bits, 1), quad['grid'])
            self.assertTrue(owner_bits & 1)

    def test_the_authored_use_alpha_bool_reaches_no_selection_input_and_the_alpha_use_sector_drops_its_layer_6_by_coverage_alone(self):
        from world.terrain_sector_serialization import read_terrain_sector_serializations
        alpha_use = read_db23_fixture('alpha-use.json')
        vertex = alpha_use['sector136Vertex128_128']
        self.assertEqual((vertex['selected'], vertex['layer6Pass'], vertex['coverageU16']), (False, None, 0))
        self.assertEqual(TerrainSelectionLayer._fields, ('index', 'texture', 'alpha_map', 'is_transparent'))
        layer_six = next(layer for layer in self.tile.serialized_layers if layer['index'] == ALPHA_USE_LAYER)
        self.assertTrue(next(prop['value'] for prop in layer_six['properties'] if prop['name'] == 'bUseAlpha'))
        sector = self.sectors['TerrainSector136']
        cache = next(item for item in read_terrain_sector_serializations(self.tile.package, self.tile.native) if item.export_index == sector.export_index)
        self.assertEqual(list(cache.layer_alpha_cache[:len(vertex['authoredLayerCoverages'])]), vertex['authoredLayerCoverages'])
        self.assertEqual((sector.decisions[ALPHA_USE_LAYER].outcome, ALPHA_USE_LAYER in sector.drawn_layers()), (ALL_ZERO_OUTCOME, False))
        flipped = self.tile._replace(serialized_layers=[{**layer, 'properties': [{**prop, 'value': not prop['value']} if prop['name'] == 'bUseAlpha' else prop
                                                                               for prop in layer['properties']]}
                                                        for layer in self.tile.serialized_layers])
        flipped_groups = locked_tile_layer_groups(flipped, self.map_sources)
        self.assertEqual((flipped_groups.quad_layer_bits, flipped_groups.sectors), (self.groups.quad_layer_bits, self.groups.sectors))

    def test_the_18_stock_layer_inputs_keep_their_serialized_dxt1_format_and_false_transparency_that_no_traced_writer_changes(self):
        writers = read_db23_fixture('texture-writers.json')
        self.assertTrue(writers['conclusion'].startswith('No such mutation appears on the traced stock path for these eighteen objects.'))
        class_default_flags = texture_class_default_transparency_flags()
        objects = [(layer['layer'], role, layer[role]) for layer in writers['layers'] for role in ('Texture', 'AlphaMap')]
        self.assertEqual(len(objects), 18)
        prefix = {layer.index: layer for layer in locked_tile_selection_layers(self.tile, self.map_sources)}
        for layer_index, role, record in objects:
            self.assertEqual(record['object'], prefix[layer_index].texture if role == 'Texture' else prefix[layer_index].alpha_map)
            self.assertEqual((record['format'], record['bMaskedTag'], record['bAlphaTextureTag']), (DXT1_FORMAT_ID, None, None))
            source = self.read_alpha_map(record['object'])
            package_prefix, layout = STOCK_TEXTURE_PACKAGE_OF_UNREVIEWED_LAYOUT
            if record['object'].startswith(package_prefix):
                self.assertEqual((role, source), ('Texture', AlphaMapLayoutUnreviewed(record['object'], layout)))
            else:
                self.assertEqual(source.format_id, record['format'], record['object'])
            self.assertIs(texture_export_transparency(self.map_sources, record['object'], class_default_flags), False)
        self.assertTrue(all(layer.is_transparent is False for layer in prefix.values()))


if __name__ == '__main__':
    unittest.main()
