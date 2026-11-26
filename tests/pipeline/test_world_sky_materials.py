import hashlib
import io
import json
from pathlib import Path
import struct
import sys
import unittest
from unittest.mock import patch

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_assets_lib.material_graph import read_material_graph
from native_assets_lib.material_resources import write_material_program_record
from native_assets_lib.texture_mips import REVIEWED_VERSIONS
from native_assets_lib.texture_package_118 import PACKAGE_118_LAYOUT, PACKAGE_118_LAYOUT_EVIDENCE, PACKAGE_118_LICENSEE, PACKAGE_118_VERSION, \
    UnrealPackage118, read_unreal_package
from native_catalog.ue2 import FormatError, Package
from native_store.gap_rows import is_listed_reason, load_gap_reason_patterns
from ue2_package_fixture import compact, package_bytes, tag
from world import pinned_image_decoder, sky_materials, sky_root_conversion
from world.material_texture_images import MaterialTexturePng
from world.sky_materials import SkyTextureUnsupported, native_texture_source, sky_material_program, sky_texture_pngs_by_node, \
    sky_texture_products, sky_texture_products_by_node

SKY_PACKAGE_FILENAME = 'Sky_T.utx'
PACKAGE_VERSION_OFFSET = 4
TEXTURE_IMPORTS = [('Core', 'Package', 0, 'Engine'), ('Core', 'Class', -1, 'Texture')]
TEXTURE_CLASS_REFERENCE = -2
TEXTURE_PROPERTY_NAMES = ['Format', 'USize', 'VSize']
BYTE_PROPERTY_KIND = 1
INTEGER_PROPERTY_KIND = 2
DXT1_FORMAT = 3
DXT3_FORMAT = 7
DDS_HEADER_BYTES = 128
UNREVIEWED_FORMAT = 4
DXT1_BLOCK = bytes(range(8))
COMPLETE_MIPS = ((2, 2, (1, 1)), (1, 1, (0, 0)))
REFERENCE_CLIENT = Path('E:/Lineage2-client')
SKY_TEXTURE_PACKAGE_PATH = 'textures/l2_skies.utx'
SUN01_TEXTURE = 'L2_Skies.FlareSet.Sun01'
DXT3_SKY_TEXTURES = (SUN01_TEXTURE, 'L2_Skies.moon.OpenEyeMoon_Aura4', 'L2_Skies.moon.OpenEyeMoon_Eye2')
SUN01_FIRST_BC2_BLOCK = bytes.fromhex('ffffffffffffffff0000010000000000')
SUN01_TEXEL_0_0_RGBA = (0, 0, 0, 255)
BC2_BLOCK_BYTES = 16
BC2_BLOCK_EDGE = 4
BC2_COLOUR_BLOCK_OFFSET = 8


def texture_properties(names, format_id, width, height):
    return (tag(names, 'Format', BYTE_PROPERTY_KIND, bytes([format_id])) + tag(names, 'USize', INTEGER_PROPERTY_KIND, struct.pack('<i', width))
            + tag(names, 'VSize', INTEGER_PROPERTY_KIND, struct.pack('<i', height)) + compact(names['None']))


def texture_package_bytes(package_version, licensee, texture_body):
    data = bytearray(package_bytes(TEXTURE_PROPERTY_NAMES, TEXTURE_IMPORTS,
                                   [{'name': 'Haze', 'class': TEXTURE_CLASS_REFERENCE, 'body': texture_body}]))
    struct.pack_into('<HH', data, PACKAGE_VERSION_OFFSET, package_version, licensee)
    return bytes(data)


def properties_only_texture_body(format_id):
    return lambda offset, names: texture_properties(names, format_id, 2, 2)


def texture_118_body(mips, format_id=DXT1_FORMAT, dimensions=(2, 2), lazy_array_end_shift=0, trailing=b'', block=DXT1_BLOCK):
    def body(offset, names):
        record = texture_properties(names, format_id, *dimensions) + compact(len(mips))
        for width, height, bits in mips:
            payload, size = block, compact(len(block))
            payload_end = offset + len(record) + 4 + len(size) + len(payload)
            record += struct.pack('<i', payload_end + lazy_array_end_shift) + size + payload + struct.pack('<ii', width, height) + bytes(bits)
        return record + trailing
    return body


def package_118_bytes(**texture_options):
    return texture_package_bytes(PACKAGE_118_VERSION, PACKAGE_118_LICENSEE, texture_118_body(COMPLETE_MIPS, **texture_options))


def dxt3_dds_of_pixels(pixels):
    image = Image.new('RGBA', (4, 4))
    image.putdata(pixels)
    buffer = io.BytesIO()
    image.save(buffer, format='DDS', pixel_format='DXT3')
    return buffer.getvalue()


def rgb565_bit_replicated(colour):
    red, green, blue = colour >> 11 & 0x1f, colour >> 5 & 0x3f, colour & 0x1f
    return red << 3 | red >> 2, green << 2 | green >> 4, blue << 3 | blue >> 2


def dxt3_block_texel(block, column, row):
    texel = row * BC2_BLOCK_EDGE + column
    alpha = block[texel // 2] >> 4 * (texel % 2) & 0xf
    endpoint0, endpoint1, indices = struct.unpack_from('<HHI', block, BC2_COLOUR_BLOCK_OFFSET)
    colour0, colour1 = rgb565_bit_replicated(endpoint0), rgb565_bit_replicated(endpoint1)
    palette = (colour0, colour1, tuple((2 * first + second) // 3 for first, second in zip(colour0, colour1)),
               tuple((first + 2 * second) // 3 for first, second in zip(colour0, colour1)))
    return (*palette[indices >> 2 * texel & 3], alpha << 4 | alpha)


def dxt3_mip_texels(payload, width):
    blocks_per_row = width // BC2_BLOCK_EDGE
    texels = {}
    for block_index in range(len(payload) // BC2_BLOCK_BYTES):
        block = payload[block_index * BC2_BLOCK_BYTES:(block_index + 1) * BC2_BLOCK_BYTES]
        block_column, block_row = block_index % blocks_per_row, block_index // blocks_per_row
        for row in range(BC2_BLOCK_EDGE):
            for column in range(BC2_BLOCK_EDGE):
                texels[block_column * BC2_BLOCK_EDGE + column, block_row * BC2_BLOCK_EDGE + row] = dxt3_block_texel(block, column, row)
    return texels


def texture_118_source(data):
    package = read_unreal_package(data, SKY_PACKAGE_FILENAME)
    return native_texture_source(package, package.exports[0])


class TableLayoutTextureRefusalTests(unittest.TestCase):
    def refusal_reason(self, licensee, format_id):
        package = Package(texture_package_bytes(123, licensee, properties_only_texture_body(format_id)), SKY_PACKAGE_FILENAME)
        with self.assertRaises(SkyTextureUnsupported) as caught:
            native_texture_source(package, package.exports[0])
        return caught.exception.reason

    def test_an_unreviewed_texture_package_licensee_is_a_licensee_gap_not_a_format_gap(self):
        reason = self.refusal_reason(31, DXT1_FORMAT)
        self.assertEqual(reason, 'texture-licensee-unsupported:123/31')
        self.assertTrue(is_listed_reason(reason, load_gap_reason_patterns(ROOT)))

    def test_an_unreviewed_format_in_a_reviewed_package_is_a_format_gap(self):
        self.assertEqual(self.refusal_reason(28, UNREVIEWED_FORMAT), f'sky-texture-format-unsupported:{UNREVIEWED_FORMAT}')


class SkyTexture118Tests(unittest.TestCase):
    def test_a_complete_dxt1_record_keeps_every_mip_payload_and_its_metadata(self):
        data = package_118_bytes()
        package = read_unreal_package(data, SKY_PACKAGE_FILENAME)
        self.assertIsInstance(package, UnrealPackage118)
        self.assertEqual(package.exports[0]['object'], 'Sky_T.Haze')
        metadata, files = native_texture_source(package, package.exports[0])
        self.assertEqual(metadata['format'], {'id': DXT1_FORMAT, 'name': 'DXT1', 'propertyStatus': 'authored'})
        self.assertEqual((metadata['layout']['packageVersion'], metadata['layout']['licenseeVersion']), (PACKAGE_118_VERSION, PACKAGE_118_LICENSEE))
        self.assertEqual([(mip['width'], mip['height'], mip['sourceBytes']) for mip in metadata['mips']], [(2, 2, 8), (1, 1, 8)])
        self.assertTrue(metadata['completeTo1x1'])
        self.assertEqual((files['native/mip00.bin'], files['native/mip01.bin']), (DXT1_BLOCK, DXT1_BLOCK))
        export = package.exports[0]
        self.assertEqual(files['native/texture-export.bin'], data[export['offset']:export['offset'] + export['size']])

    def test_a_layout_other_than_118_0_is_refused(self):
        data = bytearray(package_118_bytes())
        struct.pack_into('<HH', data, PACKAGE_VERSION_OFFSET, PACKAGE_118_VERSION, 11)
        with self.assertRaisesRegex(FormatError, 'is not the reviewed package layout 118/0'):
            read_unreal_package(bytes(data), SKY_PACKAGE_FILENAME)

    def test_an_export_past_the_package_end_is_refused(self):
        with self.assertRaisesRegex(FormatError, 'export 1 lies outside the package'):
            UnrealPackage118(package_118_bytes()[:-1], SKY_PACKAGE_FILENAME)

    def test_a_mip_whose_lazy_array_end_differs_from_its_payload_is_refused(self):
        with self.assertRaisesRegex(FormatError, 'lazy-array end differs from payload range'):
            texture_118_source(package_118_bytes(lazy_array_end_shift=1))

    def test_mip_bits_that_disagree_with_the_mip_size_are_refused(self):
        data = texture_package_bytes(PACKAGE_118_VERSION, PACKAGE_118_LICENSEE, texture_118_body(((2, 2, (1, 0)),)))
        with self.assertRaisesRegex(FormatError, 'dimensions disagree with bits'):
            texture_118_source(data)

    def test_a_first_mip_that_disagrees_with_usize_and_vsize_is_refused(self):
        with self.assertRaisesRegex(FormatError, 'mip0 dimensions differ from texture properties'):
            texture_118_source(package_118_bytes(dimensions=(4, 4)))

    def test_bytes_after_the_last_mip_are_refused(self):
        with self.assertRaisesRegex(FormatError, 'Unconsumed native texture bytes'):
            texture_118_source(package_118_bytes(trailing=b'\0'))

    def test_a_format_without_a_dds_block_wrapper_is_a_format_gap(self):
        with self.assertRaises(SkyTextureUnsupported) as caught:
            texture_118_source(package_118_bytes(format_id=UNREVIEWED_FORMAT))
        self.assertEqual(caught.exception.reason, f'sky-texture-format-unsupported:{UNREVIEWED_FORMAT}')


class SkyTextureBc2Tests(unittest.TestCase):
    def test_a_dxt3_texture_decodes_mip_0_like_the_dds_plugin_and_keeps_no_dds_file(self):
        dds = dxt3_dds_of_pixels([(index * 16, 255 - index * 16, index * 37 % 256, index * 53 % 256) for index in range(16)])
        block = dds[DDS_HEADER_BYTES:]
        data = texture_package_bytes(PACKAGE_118_VERSION, PACKAGE_118_LICENSEE,
                                     texture_118_body(((4, 4, (2, 2)),), format_id=DXT3_FORMAT, dimensions=(4, 4), block=block))
        package = read_unreal_package(data, SKY_PACKAGE_FILENAME)
        products, gap_reasons = sky_texture_products_by_node(package, read_material_graph(package, package.exports[0]))
        receipt, files = products['Sky_T.Haze']
        self.assertEqual(gap_reasons, [])
        self.assertEqual((receipt['format']['name'], receipt['dds']), ('DXT3', None))
        self.assertEqual(sorted(files), ['Haze.export.bin', 'Haze.mip0.bin', 'Haze.native.json', 'Haze.png'])
        reference = Image.open(io.BytesIO(dds)).convert('RGBA')
        self.assertEqual(Image.open(io.BytesIO(files['Haze.png'])).convert('RGBA').tobytes(), reference.tobytes())
        self.assertEqual(receipt['decodedRgbaSha256'], hashlib.sha256(reference.tobytes()).hexdigest())


@unittest.skipUnless((REFERENCE_CLIENT / SKY_TEXTURE_PACKAGE_PATH).is_file(), 'the conversion client E:/Lineage2-client is absent on this host')
class RealClientDxt3SkyTextureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        packages = sky_root_conversion.SkyMaterialPackages(REFERENCE_CLIENT)
        cls.package = packages.get(SKY_TEXTURE_PACKAGE_PATH)
        cls.exports = {texture: packages.resolve(texture)[1] for texture in DXT3_SKY_TEXTURES}

    def sun01_mip0(self):
        metadata, originals = native_texture_source(self.package, self.exports[SUN01_TEXTURE])
        mip0 = metadata['mips'][0]
        return originals[mip0['file']], mip0['width']

    def sun01_png_image(self):
        receipt, files = sky_texture_products(self.package, self.exports[SUN01_TEXTURE])
        return Image.open(io.BytesIO(files[receipt['png']['file']])).convert('RGBA')

    def test_sun01_texel_0_0_decodes_from_its_first_source_block_to_the_pixel_the_step_produces(self):
        payload, _ = self.sun01_mip0()
        block = payload[:BC2_BLOCK_BYTES]
        self.assertEqual(block, SUN01_FIRST_BC2_BLOCK)
        self.assertEqual(dxt3_block_texel(block, 0, 0), SUN01_TEXEL_0_0_RGBA)
        self.assertEqual(self.sun01_png_image().getpixel((0, 0)), SUN01_TEXEL_0_0_RGBA)

    def test_every_sun01_mip_0_texel_matches_the_bit_replicated_truncated_bc2_reference_decode(self):
        payload, width = self.sun01_mip0()
        image = self.sun01_png_image()
        reference_texels = dxt3_mip_texels(payload, width)
        self.assertEqual(len(reference_texels), image.width * image.height)
        self.assertEqual(reference_texels, {position: image.getpixel(position) for position in reference_texels})

    def test_the_three_dxt3_sky_textures_pass_the_reviewed_118_0_layout(self):
        self.assertIsInstance(self.package, UnrealPackage118)
        layout = (self.package.summary['version'], self.package.summary['licenseeVersion'])
        self.assertEqual(layout, PACKAGE_118_LAYOUT)
        self.assertIn(layout, REVIEWED_VERSIONS)
        for texture, item in self.exports.items():
            metadata, _ = native_texture_source(self.package, item)
            with self.subTest(texture=texture):
                self.assertEqual(metadata['format'], {'id': DXT3_FORMAT, 'name': 'DXT3', 'propertyStatus': 'authored'})
                self.assertEqual((metadata['layout']['packageVersion'], metadata['layout']['licenseeVersion']), PACKAGE_118_LAYOUT)
                self.assertEqual({name: metadata['layout']['evidence'][name] for name in PACKAGE_118_LAYOUT_EVIDENCE}, PACKAGE_118_LAYOUT_EVIDENCE)


class SharedPinnedImageDecoderTests(unittest.TestCase):
    def test_sky_textures_decode_through_the_shared_pinned_image_decoder(self):
        self.assertIs(sky_materials.require_pinned_image_decoder, pinned_image_decoder.require_pinned_image_decoder)
        pinned_image_decoder.require_pinned_image_decoder()

    def test_another_pillow_version_is_refused(self):
        with patch.object(pinned_image_decoder.PIL, '__version__', '0.0.0'), self.assertRaisesRegex(FormatError, 'pinned Pillow 12.3.0, found 0.0.0'):
            pinned_image_decoder.require_pinned_image_decoder()

    def test_a_changed_png_plugin_is_refused(self):
        with patch.object(pinned_image_decoder, 'PNG_PLUGIN_SHA256', '0' * 64), self.assertRaisesRegex(FormatError, 'Pinned input changed'):
            pinned_image_decoder.require_pinned_image_decoder()


class SkyProgramTextureImageTests(unittest.TestCase):
    texture_declarations = {'Engine.Texture': [{'field': 'USize', 'declaredType': 'int', 'declaringClass': 'Engine.Texture', 'enumMembers': None,
                                                'classDefault': {'field': 'USize', 'value': None, 'provenance': 'ue-zero',
                                                                 'declaringClass': 'Engine.Texture'}}]}

    def texture_root_program(self, data):
        package = read_unreal_package(data, SKY_PACKAGE_FILENAME)
        graph = read_material_graph(package, package.exports[0])
        products, gap_reasons = sky_texture_products_by_node(package, graph)
        pngs_by_node, level_gap_reasons = sky_texture_pngs_by_node(products)
        self.assertEqual(level_gap_reasons, [])
        with patch.object(sky_materials, 'kept_material_class_defaults', return_value=self.texture_declarations):
            program = sky_material_program(graph, None, None, pngs_by_node)
        return program, products, gap_reasons

    def test_a_sky_texture_whose_level_retention_is_refused_keeps_its_png_without_levels_and_names_the_texture_gap(self):
        package = read_unreal_package(package_118_bytes(), SKY_PACKAGE_FILENAME)
        products, _ = sky_texture_products_by_node(package, read_material_graph(package, package.exports[0]))
        receipt, files = products['Sky_T.Haze']
        native = json.loads(files['Haze.native.json'])
        native['propertyTags'].append({'name': 'MinLOD', 'type': INTEGER_PROPERTY_KIND, 'status': 'decoded', 'value': 3})
        products['Sky_T.Haze'] = receipt, {**files, 'Haze.native.json': json.dumps(native).encode('utf-8')}
        pngs_by_node, level_gap_reasons = sky_texture_pngs_by_node(products)
        self.assertEqual(pngs_by_node, {'Sky_T.Haze': MaterialTexturePng(files[receipt['png']['file']], None)})
        self.assertEqual(len(level_gap_reasons), 1)
        self.assertRegex(level_gap_reasons[0], r'^decode-failed:MaterialTextureMipChainError:.*retains')

    def test_the_sky_program_pins_the_png_and_the_original_mip_blocks_of_the_sky_texture_the_step_converts(self):
        program, products, gap_reasons = self.texture_root_program(package_118_bytes())
        receipt, files = products['Sky_T.Haze']
        png = files[receipt['png']['file']]
        png_sha256 = hashlib.sha256(png).hexdigest()
        block_sha256 = hashlib.sha256(DXT1_BLOCK).hexdigest()
        level_pins = [{'width': width, 'height': height, 'bytes': len(DXT1_BLOCK), 'sha256': block_sha256,
                       'path': f'/l2/native-materials/texture-mips/{block_sha256}/level.bin'} for width, height, _ in COMPLETE_MIPS]
        self.assertEqual(gap_reasons, [])
        self.assertEqual([node['image'] for node in program['nodes']],
                         [{'path': f'/l2/native-materials/textures/{png_sha256}/texture.png', 'sha256': png_sha256, 'bytes': len(png),
                           'mips': {'format': 'DXT1', 'firstMip': 0, 'levels': level_pins}}])

    def test_a_sky_texture_the_library_refuses_keeps_a_null_image_and_its_gap_reason(self):
        program, products, gap_reasons = self.texture_root_program(package_118_bytes(format_id=UNREVIEWED_FORMAT))
        self.assertEqual((products, gap_reasons), ({}, [f'sky-texture-format-unsupported:{UNREVIEWED_FORMAT}']))
        self.assertEqual([node['image'] for node in program['nodes']], [None])

    def test_the_sky_root_conversion_writes_its_programs_through_the_one_program_record_writer(self):
        self.assertFalse(hasattr(sky_materials, 'write_sky_material_program'))
        self.assertIs(sky_root_conversion.write_material_program_record, write_material_program_record)


if __name__ == '__main__':
    unittest.main()
