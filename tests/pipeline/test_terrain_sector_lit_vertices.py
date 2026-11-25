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
from world.native_terrain_sectors import terrain_points
from world.terrain_lighting import TerrainSectorLight, TerrainSectorLighting
from world.terrain_sector_lit_vertices import (SEAMLESS_SECTOR_COUNT, SECTOR_VERTEX_COUNT, TerrainSectorLitVertex, TerrainSectorLitVertices,
                                               terrain_sector_lit_vertices)

DB20_FIXTURES = ROOT / 'tests/fixtures/db20'
NATIVE_FIXTURE = json.loads((DB20_FIXTURES / 'terrain-sector20-native.json').read_text(encoding='utf-8'))
STAGED_FIXTURE = json.loads((DB20_FIXTURES / 'terrain-sector20-staged.json').read_text(encoding='utf-8'))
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


def staged_vertex_colours():
    window = STAGED_FIXTURE['vertexColourWindow']
    colours = bytearray(HEIGHTMAP_SIDE * HEIGHTMAP_SIDE * 4)
    origin_x, origin_y = window['origin']
    for row, row_hex in enumerate(window['rowsHex']):
        start = ((origin_y + row) * HEIGHTMAP_SIDE + origin_x) * 4
        colours[start:start + len(row_hex) // 2] = bytes.fromhex(row_hex)
    return bytes(colours)


def staged_native(offsets=None):
    to_world = STAGED_FIXTURE['toWorld']
    sector_offsets = offsets or [row_major_offset(index) for index in range(SEAMLESS_SECTOR_COUNT)]
    return {'width': HEIGHTMAP_SIDE, 'height': HEIGHTMAP_SIDE,
            'toWorld': {'origin': [float_of_hex(value) for value in to_world['originHex']],
                        'axes': [[float_of_hex(value) for value in axis] for axis in to_world['axesHex']]},
            'sectors': [{'exportIndex': sector_export_index(index), 'offset': offset} for index, offset in enumerate(sector_offsets)],
            'vertexColorsBGRA': staged_vertex_colours()}


def staged_samples():
    window = STAGED_FIXTURE['heightWindow']
    samples = [0] * (HEIGHTMAP_SIDE * HEIGHTMAP_SIDE)
    origin_x, origin_y = window['origin']
    for row, values in enumerate(window['samples']):
        start = (origin_y + row) * HEIGHTMAP_SIDE + origin_x
        samples[start:start + len(values)] = values
    return samples


def staged_edge_turn_words():
    window = STAGED_FIXTURE['edgeTurnWindow']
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


def sectors_lighting(lights_by_sector):
    return tuple(TerrainSectorLighting(sector_export_index(index), f'Fixture.TerrainSector{index}', lights_by_sector.get(index, ()), ())
                 for index in range(SEAMLESS_SECTOR_COUNT))


def staged_rows(lights_by_sector, offsets=None):
    native = staged_native(offsets)
    return terrain_sector_lit_vertices(native, terrain_points(native, staged_samples()), staged_edge_turn_words(), sectors_lighting(lights_by_sector))


def row_record(row):
    return [row.vertex, [float_hex(value) for value in row.position], [float_hex(value) for value in row.normal], list(row.serialized_colour_bgra)]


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

    def test_the_serialized_colour_of_every_lit_vertex_equals_the_db20_static_base(self):
        static_columns = [NATIVE_FIXTURE['streamColumns'].index(name) for name in ('staticB', 'staticG', 'staticR', 'staticA')]
        static_base_by_vertex = {row[0]: [row[column] for column in static_columns] for row in NATIVE_FIXTURE['stream']}
        for row in self.sectors[SECTOR_TWENTY].rows:
            with self.subTest(vertex=row.vertex):
                self.assertEqual(list(row.serialized_colour_bgra), static_base_by_vertex[row.vertex])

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


class SectorLayoutGuardTests(unittest.TestCase):
    def test_an_edge_sector_with_set_mask_bits_holds_no_rows(self):
        full_mask = (TerrainSectorLight(7, b'\xff' * 37),)
        sectors = staged_rows({15: full_mask, 240: full_mask, SECTOR_TWENTY: full_mask})
        self.assertEqual((sectors[15].offset, sectors[15].rows), ((240, 0), ()))
        self.assertEqual((sectors[240].offset, sectors[240].rows), ((0, 240), ()))
        self.assertEqual(len(sectors[SECTOR_TWENTY].rows), SECTOR_VERTEX_COUNT)

    def test_mask_bits_past_vertex_288_and_bytes_past_a_short_mask_are_ignored(self):
        sectors = staged_rows({SECTOR_TWENTY: (TerrainSectorLight(7, b'\x00' * 36 + b'\xfe' + b'\xff'),),
                               21: (TerrainSectorLight(8, b'\x01'),)})
        self.assertEqual((sectors[SECTOR_TWENTY].rows, [row.vertex for row in sectors[21].rows]), ((), [0]))

    def test_a_reference_zero_light_still_marks_its_vertices(self):
        sectors = staged_rows({21: (TerrainSectorLight(0, b'\x02'),)})
        self.assertEqual([row.vertex for row in sectors[21].rows], [1])

    def test_offsets_off_the_seamless_grid_are_refused(self):
        grid = [row_major_offset(index) for index in range(SEAMLESS_SECTOR_COUNT)]
        for label, offsets, message in (('count', grid[:-1], 'needs 256 sectors'), ('stride', [[8, 0], *grid[1:]], 'not a multiple of 16'),
                                        ('range', [[256, 0], *grid[1:]], 'in 0..240')):
            with self.subTest(label), self.assertRaisesRegex(FormatError, message):
                native = staged_native(offsets)
                terrain_sector_lit_vertices(native, [], [], sectors_lighting({}))

    def test_sector_lighting_in_another_order_than_the_terrain_info_is_refused(self):
        native = staged_native()
        lighting = sectors_lighting({})
        with self.assertRaisesRegex(FormatError, 'differ from the TerrainInfo sector order'):
            terrain_sector_lit_vertices(native, [], [], (lighting[1], lighting[0], *lighting[2:]))


class TerrainSectorLitVertexArrayTests(unittest.TestCase):
    def test_the_payload_holds_offsets_prefix_starts_and_one_row_per_lit_vertex(self):
        lit = (TerrainSectorLitVertices((0, 0), (TerrainSectorLitVertex(3, (1.0, 2.0, 3.0), (0.0, 0.0, 1.0), bytes((4, 5, 6, 255))),
                                                 TerrainSectorLitVertex(20, (7.0, 8.0, 9.0), (0.0, 1.0, 0.0), bytes((1, 2, 3, 255))))),
               TerrainSectorLitVertices((240, 0), ()))
        named = {typed_array.name: typed_array for typed_array in terrain_sector_lit_vertex_arrays(lit)}
        self.assertEqual({name: (named[name].type, named[name].values) for name in ('TSEC.offset', 'TSEC.litVertexStart', 'TSLV.vertex', 'TSLV.position',
                                                                                    'TSLV.normal')},
                         {'TSEC.offset': ('int32', (0, 0, 240, 0)), 'TSEC.litVertexStart': ('uint32', (0, 2, 2)), 'TSLV.vertex': ('uint32', (3, 20)),
                          'TSLV.position': ('float32', (1.0, 2.0, 3.0, 7.0, 8.0, 9.0)), 'TSLV.normal': ('float32', (0.0, 0.0, 1.0, 0.0, 1.0, 0.0))})
        self.assertEqual((named['TSLV.serializedColour'].type, bytes(named['TSLV.serializedColour'].values)), ('uint8', bytes((4, 5, 6, 255, 1, 2, 3, 255))))


class TerrainSectorLitVertexOutcomeTests(unittest.TestCase):
    def test_a_refused_terrain_layout_leaves_out_only_the_lit_vertex_arrays_and_names_a_gap(self):
        refusal = FormatError('Inverted terrain requires separately verified rendering/normals')
        with mock.patch('world.lighting_step.terrain_sector_lit_vertices_of_tile', side_effect=refusal):
            arrays, lit_vertex_count, reasons = terrain_sector_lit_vertex_outcome(None, None, [], None, ())
        self.assertEqual((arrays, lit_vertex_count, reasons),
                         ([], 0, ['terrain-sector-lit-vertices-unread:Inverted terrain requires separately verified rendering/normals']))

    def test_a_read_terrain_layout_ships_the_lit_vertex_arrays_and_counts_their_rows(self):
        lit = (TerrainSectorLitVertices((0, 0), (TerrainSectorLitVertex(3, (1.0, 2.0, 3.0), (0.0, 0.0, 1.0), bytes((4, 5, 6, 255))),)),)
        with mock.patch('world.lighting_step.terrain_sector_lit_vertices_of_tile', return_value=lit):
            arrays, lit_vertex_count, reasons = terrain_sector_lit_vertex_outcome(None, None, [], None, ())
        self.assertEqual(([typed_array.name for typed_array in arrays], lit_vertex_count, reasons),
                         ([typed_array.name for typed_array in terrain_sector_lit_vertex_arrays(lit)], 1, []))


if __name__ == '__main__':
    unittest.main()
