import hashlib
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from synthetic_class_scripts import scratch_work_root
from test_material_program_images import synthetic_png_bytes
from world import material_texture_png_cache
from world.material_texture_png_cache import (CACHE_RECORDS_FOLDER, CACHED_PNGS_FOLDER, MaterialTexturePngCacheError, cached_material_texture_png,
                                              material_texture_png_cache_folder)

TEXTURE_OBJECT = 'Synthetic_T.Wall'
PACKAGE_SHA256 = 'a' * 64
OTHER_PACKAGE_SHA256 = 'b' * 64
NEWER_CONVERTER_SHA256 = 'e' * 64
OTHER_UMODEL_SHA256 = 'd' * 64


class MaterialTexturePngCacheTests(unittest.TestCase):
    def setUp(self):
        self.output = scratch_work_root(self, 'material-texture-png-cache-')
        self.converted_references = []

    def converter(self, png=None):
        def texture(work, reference):
            if png is None:
                self.fail('a cached texture must not reach UModel again')
            self.converted_references.append(reference)
            return png, {}, reference
        return SimpleNamespace(output=self.output, texture=texture)

    def test_a_later_converter_on_the_same_work_folder_reads_the_png_back_from_its_verified_file(self):
        png = synthetic_png_bytes()
        self.assertEqual(cached_material_texture_png(self.converter(png), TEXTURE_OBJECT, PACKAGE_SHA256), png)
        self.assertEqual(cached_material_texture_png(self.converter(), TEXTURE_OBJECT.upper(), PACKAGE_SHA256), png)
        self.assertEqual(self.converted_references, [TEXTURE_OBJECT])
        cache_folder = material_texture_png_cache_folder(self.converter())
        self.assertEqual([path.name for path in (cache_folder / CACHED_PNGS_FOLDER).iterdir()], [f'{hashlib.sha256(png).hexdigest()}.png'])

    def test_the_cache_module_keeps_no_png_bytes_in_the_process(self):
        cached_material_texture_png(self.converter(synthetic_png_bytes()), TEXTURE_OBJECT, PACKAGE_SHA256)
        retained = [name for name, value in vars(material_texture_png_cache).items()
                    if not name.startswith('__') and isinstance(value, (dict, list, set, bytes))]
        self.assertEqual(retained, [])

    def test_a_changed_converter_umodel_or_package_source_converts_again(self):
        png = synthetic_png_bytes()
        cached_material_texture_png(self.converter(png), TEXTURE_OBJECT, PACKAGE_SHA256)
        cached_material_texture_png(self.converter(png), TEXTURE_OBJECT, OTHER_PACKAGE_SHA256)
        with patch.object(material_texture_png_cache, 'implementation_hash', return_value=NEWER_CONVERTER_SHA256):
            cached_material_texture_png(self.converter(png), TEXTURE_OBJECT, PACKAGE_SHA256)
        with patch.object(material_texture_png_cache, 'UMODEL_SHA256', OTHER_UMODEL_SHA256):
            cached_material_texture_png(self.converter(png), TEXTURE_OBJECT, PACKAGE_SHA256)
        self.assertEqual(self.converted_references, [TEXTURE_OBJECT] * 4)

    def test_a_cached_png_that_differs_from_its_record_is_refused_and_is_not_a_conversion_gap(self):
        png = synthetic_png_bytes()
        cached_material_texture_png(self.converter(png), TEXTURE_OBJECT, PACKAGE_SHA256)
        cached_png = material_texture_png_cache_folder(self.converter()) / CACHED_PNGS_FOLDER / f'{hashlib.sha256(png).hexdigest()}.png'
        flipped = bytearray(png)
        flipped[-20] ^= 0x10
        cached_png.write_bytes(bytes(flipped))
        with self.assertRaisesRegex(MaterialTexturePngCacheError, 'differs from its record'):
            cached_material_texture_png(self.converter(), TEXTURE_OBJECT, PACKAGE_SHA256)
        self.assertFalse(issubclass(MaterialTexturePngCacheError, ValueError))

    def test_a_malformed_cache_record_is_refused(self):
        cached_material_texture_png(self.converter(synthetic_png_bytes()), TEXTURE_OBJECT, PACKAGE_SHA256)
        record_path = next((material_texture_png_cache_folder(self.converter()) / CACHE_RECORDS_FOLDER).iterdir())
        record_path.write_bytes(b'{"sha256": "short", "bytes": 1}')
        with self.assertRaisesRegex(MaterialTexturePngCacheError, 'malformed'):
            cached_material_texture_png(self.converter(), TEXTURE_OBJECT, PACKAGE_SHA256)


if __name__ == '__main__':
    unittest.main()
