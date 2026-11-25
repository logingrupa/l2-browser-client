import hashlib
from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_catalog.ue2 import FormatError
from support.locked_terrain_tile import CONVERSION_CLIENT_ROOT, read_locked_terrain_tile
from support.terrain_layer_rea_fixtures import read_db23_fixture, read_rea_fixture
from world.terrain_layer_tex_coords import (CORE_CONSTANT_SOURCES, CORE_DLL_PATH, CORE_DLL_SHA256, LAYER_TEX_COORDS_PARAMETERS, UNIT_COORDS,
                                            LayerTexCoordsParameters, TerrainCoords, calc_layer_tex_coords_matrix, inverse_rotate_coords,
                                            native_terrain_coords)
from world.terrain_layers import layer_tex_coords_parameters, serialized_matrix
from world.terrain_sector_layer_selection import valid_layer_prefix

MATRIX_WORDS = 16
TWENTY_TWENTY_ONE_PACKAGE_XOR_KEY = 0xac
PARAMETER_STRUCT_FORMATS = {'UScale': '<f', 'VScale': '<f', 'UPan': '<f', 'VPan': '<f', 'TextureMapAxis': '<B', 'TextureRotation': '<f',
                            'LayerRotation': '<iii'}
PE_HEADER_OFFSET_FIELD = 0x3c
PE_SECTION_HEADER_BYTES = 40
TILES_WITH_AXIS_SCALE_AND_PAN_LAYERS = ('22_15', '21_20', '20_17')


def row_major_matrix_float32_bytes(matrix):
    return struct.pack('<16f', *(value for row in matrix for value in row))


def coords_of_twelve_floats(values):
    return TerrainCoords(tuple(values[0:3]), tuple(values[3:6]), tuple(values[6:9]), tuple(values[9:12]))


def matrix_words(matrix):
    payload = row_major_matrix_float32_bytes(matrix)
    return [payload[4 * word:4 * word + 4] for word in range(MATRIX_WORDS)]


def portable_executable_bytes_at(image, virtual_address, size):
    header = struct.unpack_from('<I', image, PE_HEADER_OFFSET_FIELD)[0]
    section_count, optional_header_bytes = struct.unpack_from('<H', image, header + 6)[0], struct.unpack_from('<H', image, header + 20)[0]
    image_base = struct.unpack_from('<I', image, header + 52)[0]
    for section in range(section_count):
        _, virtual_size, section_address, raw_size, raw_offset = struct.unpack_from(
            '<8sIIII', image, header + 24 + optional_header_bytes + PE_SECTION_HEADER_BYTES * section)
        relative = virtual_address - image_base - section_address
        if 0 <= relative < min(virtual_size, raw_size):
            return image[raw_offset + relative:raw_offset + relative + size]
    raise AssertionError(f'{virtual_address:#x} lies in no Core.dll section')


class Q11ExecutedMatrixTests(unittest.TestCase):
    def test_the_recipe_equals_the_four_executed_engine_matrices_for_every_axis_scale_pan_and_rotation_bit_for_bit(self):
        examples = read_rea_fixture('terrain-layer-mapping-q11/uv-examples.json')['uvExamples']
        self.assertEqual([(example['input']['axis'], example['input']['rotation']) for example in examples], [(0, 0.0), (1, 0.0), (2, 0.0), (0, 16384.0)])
        for example in examples:
            with self.subTest(axis=example['input']['axis'], rotation=example['input']['rotation']):
                given = example['input']
                parameters = LayerTexCoordsParameters(given['uScale'], given['vScale'], given['uPan'], given['vPan'], given['axis'], given['rotation'],
                                                      tuple(given['layerRotation']))
                matrix = calc_layer_tex_coords_matrix(coords_of_twelve_floats(example['nativeToWorld']), coords_of_twelve_floats(example['nativeToHeightmap']),
                                                      parameters)
                self.assertEqual(row_major_matrix_float32_bytes(matrix), struct.pack('<16f', *example['nativeMatrix']))

    def test_a_zero_or_non_finite_scale_is_refused_because_the_engine_takes_its_reciprocal(self):
        coords = UNIT_COORDS
        for scales in ((0.0, 1.0), (1.0, float('inf'))):
            with self.subTest(scales=scales), self.assertRaisesRegex(FormatError, 'has no finite reciprocal'):
                calc_layer_tex_coords_matrix(coords, coords, LayerTexCoordsParameters(*scales, 0.0, 0.0, 0, 0.0, (0, 0, 0)))

    def test_a_zero_rotation_leaves_the_unit_coords_bit_for_bit_and_a_quarter_yaw_swaps_the_axes(self):
        unrotated = inverse_rotate_coords(UNIT_COORDS, 0, 0, 0)
        self.assertEqual([struct.pack('<3f', *vector) for vector in unrotated], [struct.pack('<3f', *vector) for vector in UNIT_COORDS])
        quarter_yaw = inverse_rotate_coords(UNIT_COORDS, 0, 16384, 0)
        self.assertEqual([round(value, 6) for value in quarter_yaw.x_axis], [0.0, 1.0, 0.0])
        self.assertEqual([round(value, 6) for value in quarter_yaw.y_axis], [-1.0, 0.0, 0.0])

    def test_a_layer_missing_a_parameter_that_calc_layer_tex_coords_reads_is_refused(self):
        with self.assertRaisesRegex(FormatError, 'does not serialize VPan'):
            layer_tex_coords_parameters(2, [{'name': name, 'arrayIndex': None, 'value': 1.0} for name in LAYER_TEX_COORDS_PARAMETERS if name != 'VPan'])


@unittest.skipUnless(CONVERSION_CLIENT_ROOT.is_dir(), 'the conversion client E:/Lineage2-client is absent')
class LockedClientTexCoordsTests(unittest.TestCase):
    def test_the_negative_zero_and_sine_table_constants_are_the_core_dll_bytes_at_their_addresses(self):
        image = (CONVERSION_CLIENT_ROOT / CORE_DLL_PATH).read_bytes()
        self.assertEqual(hashlib.sha256(image).hexdigest(), CORE_DLL_SHA256)
        for source in CORE_CONSTANT_SOURCES:
            with self.subTest(address=hex(source.virtual_address)):
                self.assertEqual(portable_executable_bytes_at(image, source.virtual_address, struct.calcsize(source.struct_format)).hex(),
                                 source.little_endian_hex)

    def test_the_twenty_twenty_one_recipe_reproduces_all_144_native_load_matrix_words_from_the_rea_inputs(self):
        load, inputs = read_db23_fixture('load-matrices.json'), read_db23_fixture('matrix-inputs.json')
        tile = read_locked_terrain_tile('20_21')
        self.assertEqual(tile.package.source_hash, load['mapSha256'])
        self.assertEqual(load['mapSha256'], inputs['mapSha256'])
        decoded_map = bytes(byte ^ TWENTY_TWENTY_ONE_PACKAGE_XOR_KEY for byte in (CONVERSION_CLIENT_ROOT / 'maps/20_21.unr').read_bytes())
        slots = {layer['index']: layer['properties'] for layer in tile.serialized_layers}
        to_world, to_heightmap = native_terrain_coords(tile.native['toWorld']), native_terrain_coords(tile.native['toHeightmap'])
        inputs_by_layer = {int(row['layer'], 16): row for row in inputs['layers']}
        equal_words = 0
        for native_row in load['matrices']:
            layer_index = int(native_row['layer'], 16)
            with self.subTest(layer=layer_index):
                parameters = layer_tex_coords_parameters(layer_index, slots[layer_index])
                offsets = inputs_by_layer[layer_index]['parameterOffsetsAndSizes']
                native_values = [struct.unpack(PARAMETER_STRUCT_FORMATS[name], decoded_map[int(offsets[name][0], 16):int(offsets[name][0], 16)
                                                                                         + int(offsets[name][1], 16)]) for name in LAYER_TEX_COORDS_PARAMETERS]
                self.assertEqual([*(values[0] for values in native_values[:6]), native_values[6]], [*parameters[:6], parameters.layer_rotation])
                serialized_components = [struct.unpack('<f', decoded_map[int(offset, 16):int(offset, 16) + 4])[0]
                                         for offset in inputs_by_layer[layer_index]['matrixComponentOffsets']]
                self.assertEqual(row_major_matrix_float32_bytes(serialized_matrix(slots[layer_index])).hex(), struct.pack('<16f', *serialized_components).hex())
                self.assertEqual(struct.pack('<16f', *serialized_components).hex(), native_row['serializedHexLE'])
                recipe = matrix_words(calc_layer_tex_coords_matrix(to_world, to_heightmap, parameters))
                native = [bytes.fromhex(native_row['recomputedHexLE'])[4 * word:4 * word + 4] for word in range(MATRIX_WORDS)]
                equal_words += sum(ours == theirs for ours, theirs in zip(recipe, native))
        self.assertEqual(equal_words, 144)

    def test_axis_swapped_unequally_scaled_and_panned_layers_equal_their_serialized_matrices_bit_for_bit(self):
        for tile_id in TILES_WITH_AXIS_SCALE_AND_PAN_LAYERS:
            tile = read_locked_terrain_tile(tile_id)
            to_world, to_heightmap = native_terrain_coords(tile.native['toWorld']), native_terrain_coords(tile.native['toHeightmap'])
            slots = {layer['index']: layer['properties'] for layer in tile.serialized_layers}
            for layer_index, _, _ in valid_layer_prefix(tile.serialized_layers):
                with self.subTest(tile=tile_id, layer=layer_index):
                    matrix = calc_layer_tex_coords_matrix(to_world, to_heightmap, layer_tex_coords_parameters(layer_index, slots[layer_index]))
                    self.assertEqual(row_major_matrix_float32_bytes(matrix), row_major_matrix_float32_bytes(serialized_matrix(slots[layer_index])))


if __name__ == '__main__':
    unittest.main()
