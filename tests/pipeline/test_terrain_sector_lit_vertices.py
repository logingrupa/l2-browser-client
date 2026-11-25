import hashlib
import json
from pathlib import Path
import struct
import sys
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from native_catalog.ue2 import FormatError
from world.lighting_payload import terrain_sector_lit_vertex_arrays
from world.lighting_step import terrain_sector_lit_vertex_outcome
from world.native_terrain_sectors import terrain_points, vertex_normal
from world.terrain_coordinates import coords_point
from world.terrain_seam_rim import UNSTITCHED_RIM_HEIGHTS
from world.terrain_lighting import TerrainSectorLighting
from world.terrain_sector_serialization import TerrainSectorLight
from world.terrain_sector_lit_vertices import (SEAMLESS_SECTOR_COUNT, SECTOR_VERTEX_COUNT, TerrainSectorLitVertex, TerrainSectorLitVertices,
                                               sector_world_box, terrain_sector_lit_vertices)

DB20_FIXTURES = ROOT / 'tests/fixtures/db20'
NATIVE_FIXTURE = json.loads((DB20_FIXTURES / 'terrain-sector20-native.json').read_text(encoding='utf-8'))
STAGED_FIXTURE = json.loads((DB20_FIXTURES / 'terrain-sector20-staged.json').read_text(encoding='utf-8'))
EDGE_FIXTURE = json.loads((ROOT / 'tests/fixtures/db21/terrain-sector207-21_14-edge-rows.json').read_text(encoding='utf-8'))
DB22_LIGHT_STATE = json.loads((ROOT / 'tests/fixtures/db22/terrain-light-state-db22.json').read_text(encoding='utf-8'))
DB22_SECTOR_TWENTY = json.loads((ROOT / 'tests/fixtures/db22/terrain-sector20-20_21-converter.json').read_text(encoding='utf-8'))
REA_EDGE_FIXTURE_PATH = Path('C:/laragon/l2b-orchestration/rea-in/20261113-roadmap/terrain-normals-db21/fixture-edge.json')
HEIGHTMAP_SIDE = 256
SECTOR_QUADS = 16
SECTOR_TWENTY = STAGED_FIXTURE['sector']['sectorIndex']
FIRST_SYNTHETIC_SECTOR_EXPORT = 3000


def float_of_hex(text):
    return struct.unpack('<f', bytes.fromhex(text))[0]


def float_hex(value):
    return struct.pack('<f', value).hex()


def row_major_offset(sector_index):
    return [(sector_index % 16) * SECTOR_QUADS, (sector_index // 16) * SECTOR_QUADS]


def sector_export_index(sector_index):
    return STAGED_FIXTURE['sector']['exportIndex'] if sector_index == SECTOR_TWENTY else FIRST_SYNTHETIC_SECTOR_EXPORT + sector_index


def staged_native(offsets=None, fixture=STAGED_FIXTURE, export_index_of_sector=sector_export_index):
    to_world = fixture['toWorld']
    sector_offsets = offsets or [row_major_offset(index) for index in range(SEAMLESS_SECTOR_COUNT)]
    return {'width': HEIGHTMAP_SIDE, 'height': HEIGHTMAP_SIDE,
            'toWorld': {'origin': [float_of_hex(value) for value in to_world['originHex']],
                        'axes': [[float_of_hex(value) for value in axis] for axis in to_world['axesHex']]},
            'sectors': [{'exportIndex': export_index_of_sector(index), 'offset': offset} for index, offset in enumerate(sector_offsets)]}


def staged_samples(fixture=STAGED_FIXTURE):
    window = fixture['heightWindow']
    samples = [0] * (HEIGHTMAP_SIDE * HEIGHTMAP_SIDE)
    origin_x, origin_y = window['origin']
    for row, values in enumerate(window['samples']):
        start = (origin_y + row) * HEIGHTMAP_SIDE + origin_x
        samples[start:start + len(values)] = values
    return samples


def staged_edge_turn_words(fixture=STAGED_FIXTURE):
    window = fixture['edgeTurnWindow']
    words = [0] * (HEIGHTMAP_SIDE * HEIGHTMAP_SIDE // 32)
    origin_x, origin_y = window['origin']
    for row, bits in enumerate(window['rows']):
        for column, value in enumerate(bits):
            if value == '1':
                index = (origin_y + row) * HEIGHTMAP_SIDE + origin_x + column
                words[index // 32] |= 1 << (index & 31)
    return words


def sector_twenty_lights():
    return tuple(TerrainSectorLight(light['exportIndex'], bytes.fromhex(light['visibilityMaskHex'])) for light in NATIVE_FIXTURE['lights'])


def sectors_lighting(lights_by_sector, export_index_of_sector=sector_export_index):
    return tuple(TerrainSectorLighting(export_index_of_sector(index), f'Fixture.TerrainSector{index}', lights_by_sector.get(index, ()), ())
                 for index in range(SEAMLESS_SECTOR_COUNT))


def staged_rows(lights_by_sector, offsets=None, rim_heights=UNSTITCHED_RIM_HEIGHTS):
    native = staged_native(offsets)
    return terrain_sector_lit_vertices(native, terrain_points(native, staged_samples()), staged_edge_turn_words(), sectors_lighting(lights_by_sector),
                                       rim_heights)


def row_record(row):
    return [row.vertex, [float_hex(value) for value in row.position], [float_hex(value) for value in row.normal]]


class SectorTwentyLitVertexTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sectors = staged_rows({SECTOR_TWENTY: sector_twenty_lights()})

    def test_the_converter_rebuilds_the_staged_sector_twenty_rows_from_the_source_window(self):
        sector = self.sectors[SECTOR_TWENTY]
        self.assertEqual(sector.offset, tuple(STAGED_FIXTURE['sector']['offset']))
        self.assertEqual([row_record(row) for row in sector.rows], STAGED_FIXTURE['litVertices'])
        self.assertEqual(sum(len(other.rows) for index, other in enumerate(self.sectors) if index != SECTOR_TWENTY), 0)

    def test_the_lit_vertices_are_the_ascending_vertices_any_db20_mask_sets(self):
        lit = [row.vertex for row in self.sectors[SECTOR_TWENTY].rows]
        self.assertEqual(len(lit), NATIVE_FIXTURE['litVertexCount'])
        self.assertEqual(lit, sorted(lit))
        static_columns = [NATIVE_FIXTURE['streamColumns'].index(name) for name in ('staticB', 'staticG', 'staticR', 'staticA')]
        unlit_static_bases = {tuple(row[column] for column in static_columns) for row in NATIVE_FIXTURE['stream'] if row[0] not in lit}
        self.assertEqual(unlit_static_bases, {(0, 0, 0, 255)})

    def test_the_six_named_db20_vertices_sit_at_the_serialized_to_world_position(self):
        native = staged_native()
        points = terrain_points(native, staged_samples())
        rows = {row.vertex: row for row in self.sectors[SECTOR_TWENTY].rows}
        for vertex in NATIVE_FIXTURE['namedVertices']:
            with self.subTest(role=vertex['role']):
                x, y = vertex['globalXY']
                self.assertEqual([float_hex(value) for value in points[y * HEIGHTMAP_SIDE + x]], vertex['worldPositionHex'])
                if vertex['staticLightTerms']:
                    self.assertEqual([float_hex(value) for value in rows[vertex['localIndex']].position], vertex['worldPositionHex'])


def edge_fixture_export_index(sector_index):
    return EDGE_FIXTURE['sector']['exportIndex'] if sector_index == EDGE_FIXTURE['sector']['sectorIndex'] else FIRST_SYNTHETIC_SECTOR_EXPORT + sector_index


def edge_fixture_rows():
    native = staged_native(fixture=EDGE_FIXTURE, export_index_of_sector=edge_fixture_export_index)
    light = EDGE_FIXTURE['light']
    lighting = sectors_lighting({EDGE_FIXTURE['sector']['sectorIndex']: (TerrainSectorLight(light['exportIndex'], bytes.fromhex(light['maskHex'])),)},
                                edge_fixture_export_index)
    sectors = terrain_sector_lit_vertices(native, terrain_points(native, staged_samples(EDGE_FIXTURE)), staged_edge_turn_words(EDGE_FIXTURE), lighting,
                                          UNSTITCHED_RIM_HEIGHTS)
    return sectors[EDGE_FIXTURE['sector']['sectorIndex']]


def rea_sample_record(sample):
    return [sample['k'], sample['positionF32LE'], sample['normalF32LE']]


class EdgeSectorTwoHundredSevenTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sector = edge_fixture_rows()
        cls.rows = {row.vertex: row for row in cls.sector.rows}

    def test_the_fixture_names_the_pinned_rea_db21_edge_replay(self):
        expected = EDGE_FIXTURE['source']['expected']
        self.assertEqual((expected['commit'], expected['file'], expected['sha256']),
                         ('b597f2b68e4237c8559bce575e941ae6437e9609', 'fixture-edge.json',
                          '34d08895e258aa9c80270b1809c9b9cb852c917257ef568783b67294efc5ccdf'))
        self.assertEqual((EDGE_FIXTURE['sector']['offset'], EDGE_FIXTURE['sector']['object']), ([240, 192], '21_14.TerrainInfo0.TerrainSector207'))

    @unittest.skipUnless(REA_EDGE_FIXTURE_PATH.is_file(), 'the REA DB-21 delivery is not on this machine')
    def test_the_rea_samples_in_the_fixture_are_the_delivered_bytes(self):
        delivered_bytes = REA_EDGE_FIXTURE_PATH.read_bytes()
        self.assertEqual(hashlib.sha256(delivered_bytes).hexdigest(), EDGE_FIXTURE['source']['expected']['sha256'])
        delivered = json.loads(delivered_bytes)
        self.assertEqual([rea_sample_record(sample) for sample in delivered['setBitSamples']],
                         [rea_sample_record(sample) for sample in EDGE_FIXTURE['reaSetBitSamples']])
        self.assertEqual(delivered['tlit']['maskHex'], EDGE_FIXTURE['light']['maskHex'])

    def test_every_set_bit_vertex_takes_the_native_position_and_normal_including_the_extended_x_column(self):
        converted = [[sample['k'], ''.join(float_hex(value) for value in self.rows[sample['k']].position),
                      ''.join(float_hex(value) for value in self.rows[sample['k']].normal)] for sample in EDGE_FIXTURE['reaSetBitSamples']]
        self.assertEqual(converted, [rea_sample_record(sample) for sample in EDGE_FIXTURE['reaSetBitSamples']])
        self.assertEqual([sample['k'] for sample in EDGE_FIXTURE['reaSetBitSamples'] if sample['k'] % 17 == 16], [16, 33, 50, 67])

    def test_the_rows_are_the_set_bits_and_every_vertex_past_the_34_byte_serialized_mask(self):
        set_bits = [sample['k'] for sample in EDGE_FIXTURE['reaSetBitSamples']]
        self.assertEqual(len(bytes.fromhex(EDGE_FIXTURE['light']['maskHex'])), 34)
        self.assertEqual([row.vertex for row in self.sector.rows], [*set_bits, *range(272, SECTOR_VERTEX_COUNT)])
        self.assertEqual([row_record(row) for row in self.sector.rows], EDGE_FIXTURE['litVertices'])


class SectorLayoutGuardTests(unittest.TestCase):
    def test_an_edge_sector_holds_rows_whose_far_samples_take_the_own_last_height_and_the_clamped_normal(self):
        full_mask = (TerrainSectorLight(7, b'\xff' * 37),)
        native = staged_native()
        points = terrain_points(native, staged_samples())
        sectors = staged_rows({15: full_mask, 240: full_mask, 255: full_mask, SECTOR_TWENTY: full_mask})
        for sector_index in (15, 240, 255, SECTOR_TWENTY):
            with self.subTest(sector=sector_index):
                self.assertEqual([row.vertex for row in sectors[sector_index].rows], list(range(SECTOR_VERTEX_COUNT)))
        last = HEIGHTMAP_SIDE - 1
        for sector_index, vertex, sample in ((15, 16, (256, 0)), (240, 272, (0, 256)), (255, 288, (256, 256))):
            with self.subTest(sector=sector_index, vertex=vertex):
                row = sectors[sector_index].rows[vertex]
                clamped_x, clamped_y = min(sample[0], last), min(sample[1], last)
                self.assertEqual(row.position, (*coords_point(native['toWorld'], [*sample, 0])[:2], points[clamped_y * HEIGHTMAP_SIDE + clamped_x][2]))
                self.assertEqual(list(row.normal), vertex_normal(points, staged_edge_turn_words(), HEIGHTMAP_SIDE, HEIGHTMAP_SIDE, clamped_x, clamped_y))

    def test_a_converted_row_and_column_neighbour_give_the_rim_rows_their_stitched_z_but_not_the_corner_or_the_world_box(self):
        full_mask = (TerrainSectorLight(7, b'\xff' * 37),)
        rim_heights = {'row': [5000.0 + x for x in range(HEIGHTMAP_SIDE)], 'column': [7000.0 + y for y in range(HEIGHTMAP_SIDE)]}
        unstitched = staged_rows({15: full_mask, 240: full_mask, 255: full_mask})
        stitched = staged_rows({15: full_mask, 240: full_mask, 255: full_mask}, rim_heights=rim_heights)
        native = staged_native()
        for sector_index, vertex, sample, height in ((240, 272, (0, 256), 5000.0), (240, 288, (16, 256), 5016.0), (255, 280, (248, 256), 5248.0),
                                                     (15, 16, (256, 0), 7000.0), (255, 152, (256, 248), 7248.0)):
            with self.subTest(sector=sector_index, vertex=vertex):
                row = stitched[sector_index].rows[vertex]
                self.assertEqual(row.position, (*coords_point(native['toWorld'], [*sample, 0])[:2], height))
                self.assertEqual(row.normal, unstitched[sector_index].rows[vertex].normal)
        self.assertEqual(stitched[255].rows[288], unstitched[255].rows[288])
        self.assertEqual([sector.world_box for sector in stitched], [sector.world_box for sector in unstitched])

    def test_vertices_past_a_short_serialized_mask_become_rows_and_bits_past_vertex_288_are_ignored(self):
        sectors = staged_rows({SECTOR_TWENTY: (TerrainSectorLight(7, b'\x00' * 36 + b'\xfe' + b'\xff'),),
                               21: (TerrainSectorLight(8, b'\x01'),), 22: (TerrainSectorLight(9, b''),)})
        self.assertEqual(sectors[SECTOR_TWENTY].rows, ())
        self.assertEqual([row.vertex for row in sectors[21].rows], [0, *range(8, SECTOR_VERTEX_COUNT)])
        self.assertEqual([row.vertex for row in sectors[22].rows], list(range(SECTOR_VERTEX_COUNT)))

    def test_offsets_off_the_seamless_grid_are_refused(self):
        grid = [row_major_offset(index) for index in range(SEAMLESS_SECTOR_COUNT)]
        for label, offsets, message in (('count', grid[:-1], 'needs 256 sectors'), ('stride', [[8, 0], *grid[1:]], 'not a multiple of 16'),
                                        ('range', [[256, 0], *grid[1:]], 'in 0..240')):
            with self.subTest(label), self.assertRaisesRegex(FormatError, message):
                native = staged_native(offsets)
                terrain_sector_lit_vertices(native, [], [], sectors_lighting({}), UNSTITCHED_RIM_HEIGHTS)

    def test_sector_lighting_in_another_order_than_the_terrain_info_is_refused(self):
        native = staged_native()
        lighting = sectors_lighting({})
        with self.assertRaisesRegex(FormatError, 'differ from the TerrainInfo sector order'):
            terrain_sector_lit_vertices(native, [], [], (lighting[1], lighting[0], *lighting[2:]), UNSTITCHED_RIM_HEIGHTS)


class SectorWorldBoxTests(unittest.TestCase):
    def test_the_box_is_the_f32_minimum_and_maximum_of_the_four_calc_location_grid_corners(self):
        native = staged_native()
        points = terrain_points(native, staged_samples())
        sectors = staged_rows({})
        offset_x, offset_y = STAGED_FIXTURE['sector']['offset']
        corners = [points[(offset_y + y) * HEIGHTMAP_SIDE + offset_x + x] for x, y in ((0, 0), (0, 16), (16, 16), (16, 0))]
        expected = (*(min(corner[axis] for corner in corners) for axis in range(3)), *(max(corner[axis] for corner in corners) for axis in range(3)))
        self.assertEqual(sectors[SECTOR_TWENTY].world_box, expected)
        self.assertEqual([float_hex(value) for value in sectors[SECTOR_TWENTY].world_box], DB22_SECTOR_TWENTY['worldBoxF32Hex'])

    def test_the_converter_rebuilds_the_rea_db22_20_20_sector_117_box_from_its_four_corner_heights(self):
        box = DB22_LIGHT_STATE['sectorBox']
        to_world = box['toWorld']
        native = {'width': HEIGHTMAP_SIDE, 'height': HEIGHTMAP_SIDE, 'toWorld': {'origin': to_world[0:3], 'axes': [to_world[3:6], to_world[6:9], to_world[9:12]]},
                  'sectors': []}
        samples = [0] * (HEIGHTMAP_SIDE * HEIGHTMAP_SIDE)
        for corner in box['corners']:
            samples[corner['y'] * HEIGHTMAP_SIDE + corner['x']] = corner['height']
        points = terrain_points(native, samples)
        for corner in box['corners']:
            self.assertEqual(points[corner['y'] * HEIGHTMAP_SIDE + corner['x']], corner['world'])
        sector_offset = [min(corner['x'] for corner in box['corners']), min(corner['y'] for corner in box['corners'])]
        self.assertEqual(''.join(float_hex(value) for value in sector_world_box(native, points, sector_offset)), box['decodedBoundsHex'][:48])

    def test_an_edge_sector_box_takes_the_x_256_corners_at_the_own_last_height(self):
        native = staged_native()
        points = terrain_points(native, staged_samples())
        box = sector_world_box(native, points, (240, 0))
        last = HEIGHTMAP_SIDE - 1
        far_corners = [(*coords_point(native['toWorld'], [256, y, 0])[:2], points[y * HEIGHTMAP_SIDE + last][2]) for y in (0, 16)]
        near_corners = [points[y * HEIGHTMAP_SIDE + 240] for y in (0, 16)]
        corners = [*near_corners, *far_corners]
        self.assertEqual(box, (*(min(corner[axis] for corner in corners) for axis in range(3)), *(max(corner[axis] for corner in corners) for axis in range(3))))


class TerrainSectorLitVertexArrayTests(unittest.TestCase):
    def test_the_payload_holds_offsets_prefix_starts_and_one_row_per_lit_vertex(self):
        lit = (TerrainSectorLitVertices((0, 0), (TerrainSectorLitVertex(3, (1.0, 2.0, 3.0), (0.0, 0.0, 1.0)),
                                                 TerrainSectorLitVertex(20, (7.0, 8.0, 9.0), (0.0, 1.0, 0.0))), (0.0, 0.0, -1.0, 2048.0, 2048.0, 1.0)),
               TerrainSectorLitVertices((240, 0), (), (30720.0, 0.0, -2.0, 32768.0, 2048.0, 2.0)))
        self.assertEqual({typed_array.name: (typed_array.type, typed_array.values) for typed_array in terrain_sector_lit_vertex_arrays(lit)},
                         {'TSEC.offset': ('int32', (0, 0, 240, 0)),
                          'TSEC.worldBox': ('float32', (0.0, 0.0, -1.0, 2048.0, 2048.0, 1.0, 30720.0, 0.0, -2.0, 32768.0, 2048.0, 2.0)),
                          'TSEC.litVertexStart': ('uint32', (0, 2, 2)), 'TSLV.vertex': ('uint32', (3, 20)),
                          'TSLV.position': ('float32', (1.0, 2.0, 3.0, 7.0, 8.0, 9.0)), 'TSLV.nativeNormal': ('float32', (0.0, 0.0, 1.0, 0.0, 1.0, 0.0))})


class TerrainSectorLitVertexOutcomeTests(unittest.TestCase):
    def test_a_refused_terrain_layout_leaves_out_only_the_lit_vertex_arrays_and_names_a_gap(self):
        refusal = FormatError('Inverted terrain requires separately verified rendering/normals')
        with mock.patch('world.lighting_step.terrain_sector_lit_vertices_of_tile', side_effect=refusal):
            arrays, lit_vertex_count, reasons = terrain_sector_lit_vertex_outcome(None, None, [], None, (), UNSTITCHED_RIM_HEIGHTS)
        self.assertEqual((arrays, lit_vertex_count, reasons),
                         ([], 0, ['terrain-sector-lit-vertices-unread:Inverted terrain requires separately verified rendering/normals']))

    def test_a_read_terrain_layout_ships_the_lit_vertex_arrays_and_counts_their_rows(self):
        lit = (TerrainSectorLitVertices((0, 0), (TerrainSectorLitVertex(3, (1.0, 2.0, 3.0), (0.0, 0.0, 1.0)),), (0.0, 0.0, 0.0, 1.0, 1.0, 1.0)),)
        with mock.patch('world.lighting_step.terrain_sector_lit_vertices_of_tile', return_value=lit):
            arrays, lit_vertex_count, reasons = terrain_sector_lit_vertex_outcome(None, None, [], None, (), UNSTITCHED_RIM_HEIGHTS)
        self.assertEqual(([typed_array.name for typed_array in arrays], lit_vertex_count, reasons),
                         ([typed_array.name for typed_array in terrain_sector_lit_vertex_arrays(lit)], 1, []))


if __name__ == '__main__':
    unittest.main()
