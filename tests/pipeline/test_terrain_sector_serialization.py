import hashlib
from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_catalog.ue2 import FormatError, Package
from support.locked_terrain_tile import CONVERSION_CLIENT_ROOT, read_locked_terrain_tile
from support.terrain_layer_rea_fixtures import read_db13_fixture
from ue2_package_fixture import compact, package_bytes
from world.terrain_sector_serialization import TerrainSectorLight, read_terrain_sector_serialization

SECTOR_IMPORTS = [('Core', 'Package', 0, 'Engine'), ('Core', 'Class', -1, 'TerrainSector')]
SECTOR_CLASS_IMPORT = -2
LAYER_ALPHA_CACHE = (0xffff, 255, 0, 0xfffe) + (0x8001,) * 28
QUAD_PASS_MASKS = (0x8003, 7, 0)
TWENTY_TWENTY_ONE_TERRAIN_LIGHTING_PAYLOAD_SHA256 = '0c1d68d49dd2961b45bc81326b06e27d4419730bd4b198194e9d50e30f8183b8'
LIGHTING_PAYLOAD_METADATA = {'sourceSha256': '0' * 64, 'converterVersion': 'lighting_step.py:1'}


def sector_body(intensity_active=1, mask_word_count=len(QUAD_PASS_MASKS), trailing=b''):
    def body(offset, names):
        head = compact(names['None']) + compact(0) + struct.pack('<4i', 16, 16, 0, 0) + struct.pack('<6f', 0, 0, 0, 1, 1, 1) + bytes([1])
        lights = compact(1) + compact(3) + compact(2) + b'\x01\x02'
        shadow_maps = struct.pack('<ii', intensity_active, 1) + compact(4) + b'\x05\x06\x07\x08'
        tail = struct.pack('<32H', *LAYER_ALPHA_CACHE) + compact(mask_word_count) + struct.pack(f'<{len(QUAD_PASS_MASKS)}H', *QUAD_PASS_MASKS)
        return head + lights + shadow_maps + tail + trailing
    return body


def sector_package(body):
    return Package(package_bytes([], SECTOR_IMPORTS, [{'name': 'TerrainSector0', 'class': SECTOR_CLASS_IMPORT, 'body': body}]), '00_00.unr')


class SectorSerializationTests(unittest.TestCase):
    def test_the_tail_holds_32_unsigned_layer_alpha_cache_words_and_the_quad_pass_mask_words(self):
        sector = read_terrain_sector_serialization(sector_package(sector_body()), 1)
        self.assertEqual((sector.layer_alpha_cache, sector.quad_pass_masks), (LAYER_ALPHA_CACHE, QUAD_PASS_MASKS))
        self.assertEqual((sector.lights, sector.intensity_active, sector.shadow_maps), ((TerrainSectorLight(3, b'\x01\x02'),), 1, (b'\x05\x06\x07\x08',)))

    def test_an_inactive_intensity_flag_is_read_so_layer_selection_can_use_the_sector(self):
        self.assertEqual(read_terrain_sector_serialization(sector_package(sector_body(intensity_active=0)), 1).intensity_active, 0)

    def test_a_non_boolean_intensity_flag_a_huge_mask_count_and_trailing_bytes_are_refused(self):
        with self.assertRaisesRegex(FormatError, 'TerrainSector0 intensityActive is 2, not the int32 boolean 0 or 1'):
            read_terrain_sector_serialization(sector_package(sector_body(intensity_active=2)), 1)
        with self.assertRaisesRegex(FormatError, 'declares 65537 quad pass mask words'):
            read_terrain_sector_serialization(sector_package(sector_body(mask_word_count=65_537)), 1)
        with self.assertRaisesRegex(FormatError, 'holds 1 bytes after its quad pass masks'):
            read_terrain_sector_serialization(sector_package(sector_body(trailing=b'\x00')), 1)


@unittest.skipUnless(CONVERSION_CLIENT_ROOT.is_dir(), 'the conversion client E:/Lineage2-client is absent')
class TwentyTwentyOneSectorTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tile = read_locked_terrain_tile('20_21')

    def test_the_rea_group_fixture_sectors_read_the_same_unsigned_layer_alpha_cache(self):
        for fixture in read_db13_fixture('group-fixtures.json')['fixtures']:
            sector = read_terrain_sector_serialization(self.tile.package, fixture['exportIndex'])
            self.assertEqual((sector.object, list(sector.layer_alpha_cache), len(sector.quad_pass_masks)),
                             (fixture['object'], fixture['layerAlphaCache'], 256))

    def test_the_lighting_step_reads_byte_identical_terrain_lighting_through_the_shared_reader(self):
        from world.lighting_payload import terrain_lighting_arrays
        from world.terrain_lighting import read_terrain_lighting
        from world.typed_payload import typed_payload_asset
        payload = typed_payload_asset(terrain_lighting_arrays(read_terrain_lighting(self.tile.package, self.tile.native)), LIGHTING_PAYLOAD_METADATA)
        self.assertEqual(hashlib.sha256(payload.payload_bytes).hexdigest(), TWENTY_TWENTY_ONE_TERRAIN_LIGHTING_PAYLOAD_SHA256)


if __name__ == '__main__':
    unittest.main()
