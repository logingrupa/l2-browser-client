import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
import native_assets
import native_batch_adapters as adapters
from native_assets_lib.gltf import json_bytes
from native_store.converter_cache_identity import holds_this_checkout_converter_identity
from support.native_batch_adapter_fixture import NativeBatchAdapterTestCase, current_converter_identity


class BatchAdapterConverterIdentityTests(NativeBatchAdapterTestCase):
    def test_only_the_converter_and_umodel_sha256_of_this_checkout_are_its_converter_identity(self):
        self.assertTrue(holds_this_checkout_converter_identity({**current_converter_identity(), 'sourcePath': 'sound/Test.uax'}))
        for field in ('converterSha256', 'umodelSha256'):
            with self.subTest(field=field):
                self.assertFalse(holds_this_checkout_converter_identity({**current_converter_identity(), field: '0' * 64}))
        self.assertFalse(holds_this_checkout_converter_identity({'converterSha256': native_assets.implementation_hash()}))
        self.assertFalse(holds_this_checkout_converter_identity(None))

    def test_an_index_record_of_another_converter_identity_is_fatal(self):
        for field in ('converterSha256', 'umodelSha256'):
            with self.subTest(field=field):
                _, index, _ = self.asset()
                record = json.loads(index.read_bytes()); record[field] = '0' * 64; index.write_bytes(json_bytes(record))
                with self.assertRaisesRegex(ValueError, 'Asset converter identity differs from this checkout'):
                    adapters.collect(self.job(), self.output, self.source, self.lock, self.root)

    def test_audio_without_a_current_converter_index_record_is_rejected(self):
        job = self.audio()
        index = next((self.output / 'cache/index').glob('*.json'))
        record = json.loads(index.read_bytes()); record['converterSha256'] = '0' * 64; index.write_bytes(json_bytes(record))
        self.audio_manifest()
        with self.assertRaisesRegex(ValueError, 'Asset converter identity differs from this checkout'):
            adapters.collect(job, self.output, self.source, self.lock, self.root)

    def test_migration_asset_needs_a_current_index_record_naming_its_folder(self):
        job = self.migration()
        index = next((self.output / 'index').glob('*.json'))
        record = json.loads(index.read_bytes()); record['converterSha256'] = '0' * 64; index.write_bytes(json_bytes(record))
        with self.assertRaisesRegex(ValueError, 'Asset converter identity differs from this checkout'):
            adapters.collect(job, self.output, self.source, self.lock, self.root)

    def test_a_migration_bundle_archive_takes_its_converter_identity_from_the_bundle_receipt_tools(self):
        result = adapters.collect(self.migration(bundle=True, bundle_tools=current_converter_identity()), self.output, self.source, self.lock, self.root)
        self.assertEqual((result['counts']['bundleCount'], result['counts']['audioAssets']), (1, 1))
        job = self.migration(bundle=True, bundle_tools={**current_converter_identity(), 'converterSha256': '0' * 64})
        with self.assertRaisesRegex(ValueError, 'Asset converter identity differs from this checkout'):
            adapters.collect(job, self.output, self.source, self.lock, self.root)


if __name__ == '__main__':
    unittest.main()
