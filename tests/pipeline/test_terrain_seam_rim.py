from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_catalog.ue2 import FormatError
from native_store.gap_rows import is_listed_reason, load_gap_reason_patterns, validate_gap_row
from support.terrain_layer_rea_fixtures import read_db23_fixture
from world.lighting_step import lighting_gap_rows, neighbour_terrain_intensity_maps, terrain_intensity_map_outcome
from world.raw_map_step import read_tile_map_lock_record
from world.terrain_intensity_maps import TerrainIntensityMaps
from world.terrain_seam_facts import RAW_STEP_PENDING_REASON, terrain_seam_frame
from world.terrain_seam_rim import RIM_CORNER_SAMPLE, SET_HORI_EDGE_RIM_ROW_START, seam_rim_intensity_maps, stitched_rim_heights
from world.terrain_seam_strip import ABSENT_STATE, CONVERTED_STATE, PENDING_STATE, UNAVAILABLE_STATE, SeamNeighbour, seam_neighbours
from world.terrain_sector_lit_vertices import stitched_sector_vertex_position
from world.tile_chunk_plan import read_locked_map_package
from world.native_terrain_sectors import native_terrain

CONVERSION_CLIENT_ROOT = Path('E:/Lineage2-client')
MAP_WIDTH = 257
MAP_SAMPLES = MAP_WIDTH * MAP_WIDTH
HEIGHTMAP_SIDE = 256
OWNER_TILE_ID, COLUMN_TILE_ID, ROW_TILE_ID, CORNER_TILE_ID = '20_21', '21_21', '20_22', '21_22'
SOURCE_IDENTITY = {'path': 'maps/20_21.unr', 'sha256': 'a' * 64}
EVIDENCE = 'work/tile__20_21/lighting/receipt.json'
ROW_RIM_COLUMNS_DIFFERING_BEFORE_THE_COPY = (239, 242, 210, 239, 237, 237, 242, 209)
COLUMN_RIM_ROWS_DIFFERING_BEFORE_THE_COPY = (235, 251, 49, 235, 253, 250, 251, 251)
SERIALIZED_20_21_RIM_CORNERS = (178, 158, 75, 178, 233, 226, 158, 47)
OWNER_LOCATION = [16384.0, 114688.0, 0.0]
NEIGHBOUR_LOCATION_ONE_TILE_EAST = [49152.0, 147456.0, 0.0]
CALL_ORDER_STATUS = ('gap', 'terrain-seam-rim-corner-intensity-call-order-untraced')


def synthetic_maps(first_value, count, width=MAP_WIDTH):
    intensities = tuple(bytes((first_value + map_index * 7 + sample * 13) % 256 for sample in range(width * width)) for map_index in range(count))
    return TerrainIntensityMaps(tuple(1.5 + 3.0 * map_index for map_index in range(count)), width, width, intensities)


def neighbours(row=ABSENT_STATE, column=ABSENT_STATE, corner=ABSENT_STATE):
    return {role: SeamNeighbour(role, tile_id, state, None)
            for role, tile_id, state in (('row', ROW_TILE_ID, row), ('column', COLUMN_TILE_ID, column), ('corner', CORNER_TILE_ID, corner))}


def row_rim(intensity):
    return intensity[SET_HORI_EDGE_RIM_ROW_START:SET_HORI_EDGE_RIM_ROW_START + MAP_WIDTH]


def column_rim(intensity):
    return bytes(intensity[y * MAP_WIDTH + MAP_WIDTH - 1] for y in range(MAP_WIDTH))


def first_column(intensity):
    return bytes(intensity[y * MAP_WIDTH] for y in range(MAP_WIDTH))


def without_rims(intensity):
    return bytes(intensity[y * MAP_WIDTH + x] for y in range(MAP_WIDTH - 1) for x in range(MAP_WIDTH - 1))


def rim_corners(maps):
    return [values[RIM_CORNER_SAMPLE] for values in maps.intensities]


def float_hex_of_point(point):
    return b''.join(struct.pack('<f', value) for value in point).hex()


class SetHoriEdgeAndSetVertiEdgeIntensityTests(unittest.TestCase):
    def test_a_row_neighbour_alone_gives_all_257_samples_of_row_256_its_row_0_as_the_rea_replay_checks(self):
        owner, row = synthetic_maps(3, 8), synthetic_maps(101, 8)
        stitched, statuses = seam_rim_intensity_maps(owner, neighbours(row=CONVERTED_STATE), {ROW_TILE_ID: row}.__getitem__)
        self.assertEqual(statuses, [])
        replay = read_db23_fixture('seam-strip.json')['controlledReplay']
        for owner_map, row_map, stitched_map in zip(owner.intensities, row.intensities, stitched.intensities):
            self.assertEqual(len(row_rim(stitched_map)), replay['syntheticIntensityRowBytesChecked'])
            self.assertEqual(row_rim(stitched_map), row_map[:MAP_WIDTH])
            self.assertEqual(stitched_map[:SET_HORI_EDGE_RIM_ROW_START], owner_map[:SET_HORI_EDGE_RIM_ROW_START])

    def test_a_column_neighbour_alone_gives_all_257_samples_of_column_256_its_column_0(self):
        owner, column = synthetic_maps(3, 8), synthetic_maps(101, 8)
        stitched, statuses = seam_rim_intensity_maps(owner, neighbours(column=CONVERTED_STATE), {COLUMN_TILE_ID: column}.__getitem__)
        self.assertEqual(statuses, [])
        for owner_map, column_map, stitched_map in zip(owner.intensities, column.intensities, stitched.intensities):
            self.assertEqual(column_rim(stitched_map), first_column(column_map))
            self.assertEqual(row_rim(stitched_map)[:-1], row_rim(owner_map)[:-1])
            self.assertEqual(without_rims(stitched_map), without_rims(owner_map))

    def test_slots_pair_by_index_without_comparing_their_times(self):
        owner, row = synthetic_maps(3, 2), synthetic_maps(101, 2)
        stitched, _ = seam_rim_intensity_maps(owner, neighbours(row=CONVERTED_STATE), {ROW_TILE_ID: row._replace(times=(20.0, 22.0))}.__getitem__)
        self.assertEqual([row_rim(values) for values in stitched.intensities], [values[:MAP_WIDTH] for values in row.intensities])

    def test_differing_map_counts_copy_no_sample_and_keep_the_owner_rims(self):
        owner = synthetic_maps(3, 8)
        for neighbour_count in (0, 7, 9):
            with self.subTest(neighbour_count=neighbour_count):
                read_maps = {ROW_TILE_ID: synthetic_maps(101, neighbour_count), COLUMN_TILE_ID: synthetic_maps(57, neighbour_count)}.__getitem__
                self.assertEqual(seam_rim_intensity_maps(owner, neighbours(row=CONVERTED_STATE, column=CONVERTED_STATE), read_maps), (owner, []))

    def test_an_order_dependent_rim_corner_keeps_the_owner_sample_and_names_the_untraced_call_order(self):
        owner, row, column, corner = synthetic_maps(3, 2), synthetic_maps(101, 2), synthetic_maps(57, 2), synthetic_maps(11, 2)
        read_maps = {ROW_TILE_ID: row, COLUMN_TILE_ID: column, CORNER_TILE_ID: corner}.__getitem__
        cases = {'row and column': neighbours(row=CONVERTED_STATE, column=CONVERTED_STATE),
                 'row and the corner that may stitch the row first': neighbours(row=CONVERTED_STATE, corner=CONVERTED_STATE)}
        for case, neighbours_by_role in cases.items():
            with self.subTest(case=case):
                stitched, statuses = seam_rim_intensity_maps(owner, neighbours_by_role, read_maps)
                self.assertEqual(statuses, [CALL_ORDER_STATUS])
                self.assertTrue(is_listed_reason(statuses[0][1], load_gap_reason_patterns()))
                self.assertEqual(rim_corners(stitched), rim_corners(owner))
                self.assertEqual([row_rim(values)[:-1] for values in stitched.intensities], [values[:MAP_WIDTH - 1] for values in row.intensities])

    def test_a_rim_corner_with_one_possible_writer_value_takes_it(self):
        owner, row = synthetic_maps(3, 2), synthetic_maps(101, 2)
        row_corners = [values[MAP_WIDTH - 1] for values in row.intensities]
        stitched, statuses = seam_rim_intensity_maps(owner, neighbours(row=CONVERTED_STATE, corner=CONVERTED_STATE),
                                                     {ROW_TILE_ID: row, CORNER_TILE_ID: synthetic_maps(11, 3)}.__getitem__)
        self.assertEqual((rim_corners(stitched), statuses), (row_corners, []))
        column = synthetic_maps(57, 2)
        agreeing_column = column._replace(intensities=tuple(values[:SET_HORI_EDGE_RIM_ROW_START] + bytes([row_corner]) + values[SET_HORI_EDGE_RIM_ROW_START + 1:]
                                                            for values, row_corner in zip(column.intensities, row_corners)))
        stitched, statuses = seam_rim_intensity_maps(owner, neighbours(row=CONVERTED_STATE, column=CONVERTED_STATE),
                                                     {ROW_TILE_ID: row, COLUMN_TILE_ID: agreeing_column}.__getitem__)
        self.assertEqual((rim_corners(stitched), statuses), (row_corners, []))

    def test_no_maps_copy_nothing_and_maps_that_are_not_257_wide_keep_the_owner_maps_with_a_named_size(self):
        empty = synthetic_maps(3, 0, 129)
        self.assertEqual(seam_rim_intensity_maps(empty, neighbours(row=CONVERTED_STATE), {ROW_TILE_ID: synthetic_maps(101, 0, 129)}.__getitem__), (empty, []))
        narrow = synthetic_maps(3, 1, 129)
        stitched, statuses = seam_rim_intensity_maps(narrow, neighbours(row=CONVERTED_STATE), {ROW_TILE_ID: synthetic_maps(101, 1, 129)}.__getitem__)
        self.assertEqual((stitched, statuses), (narrow, [('gap', 'terrain-seam-rim-intensity-map-size-unsupported:129x129')]))
        self.assertTrue(is_listed_reason(statuses[0][1], load_gap_reason_patterns()))


class SeamRimNeighbourStateTests(unittest.TestCase):
    def test_a_pending_unavailable_or_unreadable_neighbour_keeps_the_owner_maps_and_names_why_the_rim_is_unknown(self):
        owner = synthetic_maps(3, 8)

        def unreadable(neighbour_id):
            raise FormatError(f'{neighbour_id} intensity maps are unreadable')

        cases = {'pending': (neighbours(row=PENDING_STATE), None, ('pending', RAW_STEP_PENDING_REASON)),
                 'unavailable': (neighbours(row=UNAVAILABLE_STATE), None, ('gap', 'terrain-seam-neighbour-unavailable:20_22')),
                 'unreadable': (neighbours(row=CONVERTED_STATE), unreadable, ('gap', 'terrain-seam-neighbour-unavailable:20_22'))}
        for case, (neighbours_by_role, read_maps, status) in cases.items():
            with self.subTest(case=case):
                self.assertEqual(seam_rim_intensity_maps(owner, neighbours_by_role, read_maps), (owner, [status]))
                for row in lighting_gap_rows(OWNER_TILE_ID, SOURCE_IDENTITY, EVIDENCE, [], [status]):
                    validate_gap_row(row)
                    self.assertEqual((row['step'], row['status'], row['reason']), ('lighting', *status))

    def test_an_unknown_corner_names_itself_only_when_a_rim_copy_reaches_the_corner(self):
        owner, row = synthetic_maps(3, 2), synthetic_maps(101, 2)
        self.assertEqual(seam_rim_intensity_maps(owner, neighbours(corner=PENDING_STATE), None), (owner, []))
        stitched, statuses = seam_rim_intensity_maps(owner, neighbours(row=CONVERTED_STATE, corner=PENDING_STATE), {ROW_TILE_ID: row}.__getitem__)
        self.assertEqual((rim_corners(stitched), statuses), (rim_corners(owner), [('pending', RAW_STEP_PENDING_REASON)]))

    def test_a_neighbour_whose_map_x_differs_or_whose_map_y_is_not_the_next_writes_nothing_and_names_the_rim_unknown(self):
        owner = synthetic_maps(3, 8)
        native = {'width': HEIGHTMAP_SIDE, 'height': HEIGHTMAP_SIDE}
        neighbour_input = {'role': 'row', 'tileId': ROW_TILE_ID, 'mapSha256': 'b' * 64, 'eligible': True, 'rawFingerprint': 'c' * 64}
        for case, location in (('map x differs', NEIGHBOUR_LOCATION_ONE_TILE_EAST), ('map y is not the next', OWNER_LOCATION)):
            with self.subTest(case=case):
                frame = terrain_seam_frame(ROW_TILE_ID, location, [128.0, 128.0, 256.0], HEIGHTMAP_SIDE, HEIGHTMAP_SIDE, [0] * 65536, 'd' * 64)
                neighbour, = seam_neighbours(lambda neighbour_id: (frame, None), OWNER_TILE_ID, native, OWNER_LOCATION, [neighbour_input])
                self.assertEqual(neighbour.state, UNAVAILABLE_STATE)
                neighbours_by_role = {**neighbours(), 'row': neighbour}
                self.assertEqual(seam_rim_intensity_maps(owner, neighbours_by_role, None), (owner, [('gap', 'terrain-seam-neighbour-unavailable:20_22')]))
                self.assertEqual(stitched_rim_heights(neighbours_by_role), {'row': None, 'column': None})


def fixture_coords(to_world):
    return {'origin': to_world[0:3], 'axes': [to_world[3:6], to_world[6:9], to_world[9:12]]}


class ReaSeamFixtureRimHeightTests(unittest.TestCase):
    def test_the_owner_rim_vertices_take_the_20_22_row_0_z_and_reproduce_the_rea_stitched_positions(self):
        seam = read_db23_fixture('seam-strip.json')
        rim_vertices = [vertex for vertex in seam['fixture']['vertices'] if vertex['grid'][1] == HEIGHTMAP_SIDE]
        self.assertEqual(({vertex['heightSource'] for vertex in rim_vertices}, len(rim_vertices)), ({ROW_TILE_ID}, 3))
        samples = [0] * (HEIGHTMAP_SIDE * HEIGHTMAP_SIDE)
        for vertex in rim_vertices:
            x, y = vertex['height']['xy']
            samples[y * HEIGHTMAP_SIDE + x] = vertex['height']['height16']
        frame = {'coords': fixture_coords(seam['tiles'][ROW_TILE_ID]['toWorld']), 'samples': samples, 'heightmapSize': [HEIGHTMAP_SIDE, HEIGHTMAP_SIDE]}
        rim_heights = stitched_rim_heights({**neighbours(), 'row': SeamNeighbour('row', ROW_TILE_ID, CONVERTED_STATE, frame)})
        owner_native = {'width': HEIGHTMAP_SIDE, 'height': HEIGHTMAP_SIDE, 'toWorld': fixture_coords(seam['tiles'][OWNER_TILE_ID]['toWorld'])}
        for vertex in rim_vertices:
            with self.subTest(grid=vertex['grid']):
                position = stitched_sector_vertex_position(owner_native, [], rim_heights, *vertex['grid'])
                self.assertEqual(list(position), vertex['stitchedXYZ'])
                self.assertEqual(float_hex_of_point(position), vertex['xyzLE'])
                self.assertNotEqual(vertex['stitchedXYZ'], vertex['preAttachOwnerXYZ'])


def staged_intensity_maps(arrays, map_count):
    staged = bytes(next(typed_array for typed_array in arrays if typed_array.name == 'TINT.intensity').values)
    return [staged[index * MAP_SAMPLES:(index + 1) * MAP_SAMPLES] for index in range(map_count)]


@unittest.skipUnless(CONVERSION_CLIENT_ROOT.is_dir(), 'the conversion client E:/Lineage2-client is absent')
class RealSeamRimIntensityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.package = read_locked_map_package(CONVERSION_CLIENT_ROOT, OWNER_TILE_ID, read_tile_map_lock_record(OWNER_TILE_ID))
        cls.terrain = native_terrain(cls.package)
        cls.neighbour_maps = {tile_id: neighbour_terrain_intensity_maps(CONVERSION_CLIENT_ROOT, tile_id)
                              for tile_id in (ROW_TILE_ID, COLUMN_TILE_ID, CORNER_TILE_ID)}
        arrays, count, _, _ = terrain_intensity_map_outcome(cls.package, cls.terrain, neighbours(), None)
        cls.serialized = staged_intensity_maps(arrays, count)

    def stitched_outcome(self, neighbours_by_role, neighbour_maps):
        arrays, count, reasons, statuses = terrain_intensity_map_outcome(self.package, self.terrain, neighbours_by_role, neighbour_maps.__getitem__)
        return staged_intensity_maps(arrays, count), reasons, statuses

    def test_before_the_copy_the_20_21_rims_differ_from_the_20_22_row_0_and_the_21_21_column_0(self):
        row, column = self.neighbour_maps[ROW_TILE_ID].intensities, self.neighbour_maps[COLUMN_TILE_ID].intensities
        self.assertEqual(tuple(sum(a != b for a, b in zip(row_rim(owner), row_map[:MAP_WIDTH])) for owner, row_map in zip(self.serialized, row)),
                         ROW_RIM_COLUMNS_DIFFERING_BEFORE_THE_COPY)
        self.assertEqual(tuple(sum(a != b for a, b in zip(column_rim(owner)[:-1], first_column(column_map)[:-1]))
                               for owner, column_map in zip(self.serialized, column)), COLUMN_RIM_ROWS_DIFFERING_BEFORE_THE_COPY)

    def test_with_only_20_22_the_20_21_row_256_takes_all_257_samples_of_the_20_22_row_0_in_all_8_hour_maps(self):
        staged, reasons, statuses = self.stitched_outcome(neighbours(row=CONVERTED_STATE), self.neighbour_maps)
        self.assertEqual((len(staged), reasons, statuses), (8, [], []))
        for staged_map, serialized_map, row_map in zip(staged, self.serialized, self.neighbour_maps[ROW_TILE_ID].intensities):
            self.assertEqual(row_rim(staged_map), row_map[:MAP_WIDTH])
            self.assertEqual(staged_map[:SET_HORI_EDGE_RIM_ROW_START], serialized_map[:SET_HORI_EDGE_RIM_ROW_START])

    def test_with_all_three_neighbours_both_rims_take_their_neighbour_and_the_corner_stays_serialized_and_named(self):
        staged, reasons, statuses = self.stitched_outcome(neighbours(CONVERTED_STATE, CONVERTED_STATE, CONVERTED_STATE), self.neighbour_maps)
        self.assertEqual((reasons, statuses), ([], [CALL_ORDER_STATUS]))
        for staged_map, serialized_map, row_map, column_map in zip(staged, self.serialized, self.neighbour_maps[ROW_TILE_ID].intensities,
                                                                   self.neighbour_maps[COLUMN_TILE_ID].intensities):
            self.assertEqual(row_rim(staged_map)[:-1], row_map[:MAP_WIDTH - 1])
            self.assertEqual(column_rim(staged_map)[:-1], first_column(column_map)[:-1])
            self.assertEqual(without_rims(staged_map), without_rims(serialized_map))
        self.assertEqual(tuple(staged_map[RIM_CORNER_SAMPLE] for staged_map in staged), SERIALIZED_20_21_RIM_CORNERS)

    def test_a_20_22_with_another_map_count_leaves_the_20_21_rim_as_serialized(self):
        row = self.neighbour_maps[ROW_TILE_ID]
        fewer = {ROW_TILE_ID: row._replace(times=row.times[:7], intensities=row.intensities[:7])}
        staged, reasons, statuses = self.stitched_outcome(neighbours(row=CONVERTED_STATE), fewer)
        self.assertEqual((staged, reasons, statuses), (self.serialized, [], []))


if __name__ == '__main__':
    unittest.main()
