import json
import math
from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT/'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_catalog.ue2 import FormatError
from support.actor_class_defaults import SyntheticActorClassDefaults
from world.static_placement import gltf_placement, resolved_static_values, rotation_rows, static_matrix
from world.static_placement_plan import ChunkRectangle, chunk_owning_origin, plan_static_placements
from world.terrain_coordinates import native_to_gltf
from test_world_static_mesh_step import CLASS_CHAINS

DB28_ACTORS = json.loads((ROOT / 'tests/fixtures/db28/actors.json').read_text(encoding='utf-8'))
TILE_EDGE_SOURCE_UNITS = 32768
CHUNKS_PER_TILE_EDGE = 4


FRACTION_BITS = 192
PI_DECIMAL_DIGITS = '31415926535897932384626433832795028841971693993751058209749445923078164062862089986280348253421170679'
SCALED_PI = (int(PI_DECIMAL_DIGITS) << FRACTION_BITS) // 10**(len(PI_DECIMAL_DIGITS) - 1)


def row_point(matrix, point):
    return [sum([*point, 1][i]*matrix[i][j] for i in range(4)) for j in range(3)]


def exactly_scaled(value):
    numerator, denominator = value.as_integer_ratio()
    return (numerator << FRACTION_BITS) // denominator


def scaled_sine(scaled_angle):
    reduced, sign = scaled_angle, 1
    if reduced > SCALED_PI:
        reduced, sign = reduced - SCALED_PI, -1
    if reduced > SCALED_PI >> 1:
        reduced = SCALED_PI - reduced
    squared = (reduced*reduced) >> FRACTION_BITS
    term, total, order = reduced, reduced, 1
    while term:
        term = -((term*squared) >> FRACTION_BITS) // (2*order*(2*order + 1))
        total += term
        order += 1
    return sign*total


def float32_step(value, steps):
    bits = struct.unpack('<i', struct.pack('<f', value))[0]
    return struct.unpack('<f', struct.pack('<i', bits + steps))[0]


def builder_table_entry(entry):
    sine = scaled_sine(exactly_scaled(entry*2*math.pi/16384))
    if sine == 0:
        return 0.0
    magnitude = abs(sine)
    nearest = struct.unpack('<f', struct.pack('<f', magnitude / (1 << FRACTION_BITS)))[0]
    lower, upper = (exactly_scaled((float32_step(nearest, -1) + nearest)/2), exactly_scaled((nearest + float32_step(nearest, 1))/2))
    margin = magnitude >> 50
    if not (magnitude - lower > margin and upper - magnitude > margin):
        raise ValueError(f'sine table entry {entry} lies within 2^-50 of a float32 rounding midpoint')
    return nearest if sine > 0 else -nearest


class StaticPlacementTests(unittest.TestCase):
    def values(self):
        return {name: {'value': value} for name, value in {
            'Location': {'X': 1000, 'Y': -2000, 'Z': 50}, 'PrePivot': {'X': 3, 'Y': 4, 'Z': 5},
            'DrawScale': 2, 'DrawScale3D': {'X': 1, 'Y': 2, 'Z': -1},
            'Rotation': {'Pitch': 0, 'Yaw': 16384, 'Roll': 0}}.items()}

    def test_prepivot_is_removed_before_scale_rotation_and_translation(self):
        matrix = static_matrix(self.values())
        for actual, expected in zip(row_point(matrix, [3, 4, 5]), [1000, -2000, 50]):
            self.assertAlmostEqual(actual, expected)
        for actual, expected in zip(row_point(matrix, [4, 4, 5]), [1000, -1998, 50]):
            self.assertAlmostEqual(actual, expected)

    def test_basis_conjugation_does_not_scale_existing_gltf_mesh_twice(self):
        native = static_matrix(self.values())
        flattened = gltf_placement(native)
        gltf_rows = [flattened[i:i+4] for i in range(0, 16, 4)]
        local_native = [12, -3, 14]
        actual = row_point(gltf_rows, native_to_gltf(local_native))
        expected = native_to_gltf(row_point(native, local_native))
        for a, b in zip(actual, expected):
            self.assertAlmostEqual(a, b)

    def test_rotation_uses_native_table_quantization(self):
        self.assertEqual(rotation_rows({'Pitch': 0, 'Yaw': 16384, 'Roll': 0}),
                         rotation_rows({'Pitch': 0, 'Yaw': 16387, 'Roll': 0}))
        self.assertNotEqual(rotation_rows({'Pitch': 0, 'Yaw': 16384, 'Roll': 0}),
                            rotation_rows({'Pitch': 0, 'Yaw': 16388, 'Roll': 0}))

    def test_rotation_table_equals_the_core_dll_global_math_builder_at_every_entry(self):
        differing = [entry for entry in range(16384)
                     if rotation_rows({'Pitch': entry*4, 'Yaw': 0, 'Roll': 0})[0][2] != builder_table_entry(entry)]
        self.assertEqual(differing, [])

    def test_exact_class_defaults_and_zero_initialization_are_attributed(self):
        evidence = SyntheticActorClassDefaults()
        actor = {'classObject': 'Engine.StaticMeshActor', 'sourceTransform': {name: {'status': 'omitted-class-default-unresolved'}
                 for name in ('Location', 'Rotation', 'PrePivot', 'DrawScale', 'DrawScale3D')}}
        result = resolved_static_values(actor, evidence)
        self.assertEqual((result['DrawScale']['source'], result['DrawScale']['provenance']), ('Engine.Actor', 'class-default'))
        self.assertEqual((result['PrePivot']['value'], result['PrePivot']['provenance']), ({'X': 0, 'Y': 0, 'Z': 0}, 'ue-zero'))
        actor['classObject'] = 'Custom.StaticMeshActor'
        with self.assertRaises(FormatError):
            resolved_static_values(actor, evidence)



def float32_of_bits(hex_bits):
    return struct.unpack('>f', int(hex_bits, 16).to_bytes(4, 'big'))[0]


def tile_rectangles(tile_id):
    tile_x, tile_y = (int(part) for part in tile_id.split('_'))
    origin_x, origin_y, edge = (tile_x - 20) * TILE_EDGE_SOURCE_UNITS, (tile_y - 18) * TILE_EDGE_SOURCE_UNITS, TILE_EDGE_SOURCE_UNITS // CHUNKS_PER_TILE_EDGE
    return [ChunkRectangle(f'chunk-{column}-{row}', (float(origin_x + column * edge), float(origin_y + row * edge)),
                           (float(origin_x + (column + 1) * edge), float(origin_y + (row + 1) * edge)))
            for column in range(CHUNKS_PER_TILE_EDGE) for row in range(CHUNKS_PER_TILE_EDGE)]


def db28_actor(row, *, deleted):
    x, y, z = (float32_of_bits(bits) for bits in row['locationBits'])
    transform = {name: {'status': 'omitted-class-default-unresolved'} for name in ('Rotation', 'PrePivot', 'DrawScale', 'DrawScale3D')}
    transform['Location'] = {'status': 'serialized', 'value': {'X': x, 'Y': y, 'Z': z}}
    properties = [{'name': name, 'arrayIndex': None, 'value': row[name]['value']} for name in ('bDeleteMe', 'bPendingDelete') if deleted]
    return {'id': f'interlude:{row["object"]}', 'object': row['object'], 'classObject': 'Engine.StaticMeshActor', 'exportIndex': int(row['exportIndex'], 16),
            'staticMesh': {'index': -1, 'object': row['StaticMesh']['value']}, 'materialOverrides': [], 'collision': {}, 'sourceTransform': transform,
            'properties': properties}


class Db28StaticPlacementTests(unittest.TestCase):
    def test_the_23_outlying_19_20_exports_are_deleted_exports_absent_from_level_actors_and_never_placed(self):
        outliers = DB28_ACTORS['maps']['19_20']['outliers']
        self.assertEqual(len(outliers), 23)
        self.assertTrue(all(row['arrayReferenceOffsets'] == {'+0x48': None, '+0x38': None} for row in outliers))
        actors = [db28_actor(row, deleted=True) for row in outliers]
        plan = plan_static_placements(actors, tile_rectangles('19_20'), CLASS_CHAINS, '19_20', frozenset())
        self.assertEqual((plan.unplaced, plan.author_slot_draw_rejected), ([], []))
        self.assertTrue(all(not placements for placements in plan.placements_by_chunk.values()))
        coffin = next(record for record in plan.absent_exports if record['object'] == '19_20.StaticMeshActor526')
        self.assertEqual(coffin, {'object': '19_20.StaticMeshActor526', 'exportIndex': 0x2ad1, 'reason': 'deleted-export',
                                  'flags': {'bDeleteMe': True, 'bPendingDelete': True}})

    def test_the_16_25_level_actors_control_keeps_its_model_but_its_static_draw_is_rejected_for_its_19_19_origin(self):
        row = DB28_ACTORS['maps']['16_25']['outliers'][0]
        self.assertEqual(row['arrayReferenceOffsets']['+0x38'], '0x000e2852')
        actor = db28_actor(row, deleted=False)
        plan = plan_static_placements([actor], tile_rectangles('16_25'), CLASS_CHAINS, '16_25', frozenset([actor['exportIndex']]))
        self.assertEqual([(placement['sourceActor'], placement['originTileId']) for placement in plan.author_slot_draw_rejected],
                         [('16_25.StaticMeshActor442', '19_19')])
        self.assertEqual((plan.unplaced, plan.absent_exports), ([], []))

    def test_an_export_outside_level_actors_without_a_serialized_bdeleteme_is_a_format_error(self):
        actor = db28_actor(DB28_ACTORS['maps']['19_20']['outliers'][0], deleted=False)
        with self.assertRaises(FormatError):
            plan_static_placements([actor], tile_rectangles('19_20'), CLASS_CHAINS, '19_20', frozenset())

    def test_an_origin_in_the_edge_strip_lands_in_the_edge_chunk_and_the_west_fraction_stays_in_its_tile(self):
        rectangles = tile_rectangles('20_20')
        self.assertEqual(chunk_owning_origin(rectangles, '20_20', 32700.0, 81920.0), 'chunk-3-2')
        self.assertEqual(chunk_owning_origin(rectangles, '20_20', -0.5, 81920.0), 'chunk-0-2')
        self.assertIsNone(chunk_owning_origin(rectangles, '20_20', 32767.99999, 81920.0))
        self.assertIsNone(chunk_owning_origin(tile_rectangles('19_20'), '19_20', -0.5, 81920.0))


if __name__ == '__main__':
    unittest.main()
