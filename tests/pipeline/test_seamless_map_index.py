import json
from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from world.minimap_radar_route_recipe import read_minimap_radar_route_recipe
from world.seamless_map_index import SeamlessMapIndexError, seamless_map_index, zone_sampler_constants

DB27_TILE_INDEX = json.loads((ROOT / 'tests' / 'fixtures' / 'db27' / 'tile-index.json').read_text(encoding='utf-8'))


def float32_of_bits(hex_bits):
    return struct.unpack('>f', int(hex_bits, 16).to_bytes(4, 'big'))[0]


def float64_of_bits(hex_bits):
    return struct.unpack('>d', int(hex_bits, 16).to_bytes(8, 'big'))[0]


class SeamlessMapIndexTests(unittest.TestCase):
    def test_the_zone_sampler_row_holds_the_get_sw_map_xy_constants_rea_read_from_engine_dll(self):
        constants = {constant['name']: float64_of_bits(constant['u64Hex']) for constant in DB27_TILE_INDEX['binaryPins']['constants']}
        offset_x, offset_y, tile_size, bias = zone_sampler_constants()
        self.assertEqual((offset_x, offset_y, 1 / tile_size, bias),
                         (constants['x_offset_360448'], constants['y_offset_294912'], constants['scale_inv_32768'], constants['tile_bias_9']))
        self.assertEqual(read_minimap_radar_route_recipe()['document']['zoneSampler']['sampler']['address'], '0x10462970')

    def test_every_db27_fixture_gives_the_native_index_or_the_native_assert(self):
        fixtures = DB27_TILE_INDEX['replay']['fixtures']
        self.assertEqual(len(fixtures), 26)
        for fixture in fixtures:
            x, y = float32_of_bits(fixture['input']['xF32Hex']), float32_of_bits(fixture['input']['yF32Hex'])
            native = fixture['normalRuntimeCw027f']
            if native['getCurrentSWLevel']['asserted']:
                with self.assertRaises(SeamlessMapIndexError, msg=fixture['name']):
                    seamless_map_index(x, y)
                continue
            self.assertEqual(list(seamless_map_index(x, y)), native['getSWMapXY'], fixture['name'])

    def test_the_tile_id_is_the_two_digit_column_and_row(self):
        self.assertEqual(seamless_map_index(-0.5, 81920.0).tile_id(), '20_20')
        self.assertEqual(seamless_map_index(32767.99999, 81920.0).tile_id(), '21_20')


if __name__ == '__main__':
    unittest.main()
