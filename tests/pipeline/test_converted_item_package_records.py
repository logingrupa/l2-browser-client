import hashlib
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from actors.item_requests import ARMOR_MESH_TYPE_FIELD
from native_store.converted_model_store_files import (MODEL_RECORD_CONTRACT_ASSET_MANIFEST_VERSION, MODEL_RECORD_FIELD_NAMES,
                                                      converted_model_store_files_and_record, manifest_of_archive, read_archive_members)
from native_assets_lib.gltf import json_bytes

ACTORS_LANE_STORE = ROOT / 'artifacts' / 'lane-store' / 'actors' / 'l2'
GOLDEN_PACKAGES = ROOT / 'tests' / 'fixtures' / 'golden'
RETIRED_MODEL_RECORD_FIELDS = {'model': '/l2/model.glb', 'modelSha256': 'a' * 64}
CONVERTED_ITEM_PACKAGE_CHECK = 'test_every_converted_item_package_keeps_every_listed_file_and_its_record_adds_no_socket_or_attachment_data'


def asset_manifest_version_of_archive(archive_path):
    return read_archive_members(archive_path, archive_path.read_bytes(), manifest_of_archive)['schemaVersion']


def sealed_before_the_model_record_contract_reason(archive_path):
    sealed_version = asset_manifest_version_of_archive(archive_path)
    if sealed_version >= MODEL_RECORD_CONTRACT_ASSET_MANIFEST_VERSION:
        return None
    return (f'sealed with asset.json schemaVersion {sealed_version}, before the schemaVersion {MODEL_RECORD_CONTRACT_ASSET_MANIFEST_VERSION} '
            'model record field set; its field set is checked after the reseal')


class ConvertedItemPackageTests(unittest.TestCase):
    store_root = ACTORS_LANE_STORE

    def test_every_converted_item_package_keeps_every_listed_file_and_its_record_adds_no_socket_or_attachment_data(self):
        catalog_path = self.store_root / 'catalog.json'
        if not catalog_path.is_file():
            self.skipTest('the actors lane store has no catalog; run convert_actors.py --item 1 first')
        models = json.loads(catalog_path.read_bytes())['models']
        item_records = [record for record in models if record['id'].startswith('interlude:item:')]
        if not item_records:
            self.skipTest('no item model record is converted in the actors lane store')
        for record in item_records:
            with self.subTest(record['id']):
                archive_path = self.store_root / record['archive'].removeprefix('/l2/')
                _, rebuilt = converted_model_store_files_and_record(record['id'], archive_path)
                self.assertEqual({field: record[field] for field in rebuilt if field in record}, rebuilt)
                sealed_before_reason = sealed_before_the_model_record_contract_reason(archive_path)
                if sealed_before_reason:
                    self.skipTest(sealed_before_reason)
                served_fields = {ARMOR_MESH_TYPE_FIELD} if ':armor:' in record['id'] else set()
                self.assertEqual(set(record) - served_fields, MODEL_RECORD_FIELD_NAMES)


class ConvertedItemPackagePremiseTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.store_root = Path(temporary_directory.name)

    def stored_golden_archive(self, golden_package_name):
        archive_bytes = (GOLDEN_PACKAGES / golden_package_name).read_bytes()
        archive_path = self.store_root / hashlib.sha256(archive_bytes).hexdigest() / 'asset.l2asset'
        archive_path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(GOLDEN_PACKAGES / golden_package_name, archive_path)
        return archive_path

    def rebuilt_record(self, record_id, golden_package_name):
        return converted_model_store_files_and_record(record_id, self.stored_golden_archive(golden_package_name))[1]

    def item_package_check_result(self, records):
        (self.store_root / 'catalog.json').write_bytes(json_bytes({'models': records}))
        check = ConvertedItemPackageTests(CONVERTED_ITEM_PACKAGE_CHECK)
        check.store_root = self.store_root
        result = unittest.TestResult()
        check.run(result)
        return result

    def assert_one_failure_naming(self, result, record_id):
        self.assertEqual((len(result.failures), result.errors), (1, []))
        self.assertIn(record_id, str(result.failures[0][0]))

    def test_a_current_contract_record_passes(self):
        result = self.item_package_check_result([self.rebuilt_record('interlude:item:1:body-part:7:weapon', 'model-v3.l2asset')])
        self.assertEqual((result.testsRun, result.failures, result.errors, result.skipped), (1, [], [], []))

    def test_a_current_contract_record_still_carrying_model_fails(self):
        record = self.rebuilt_record('interlude:item:1:body-part:7:weapon', 'model-v3.l2asset')
        result = self.item_package_check_result([{**record, **RETIRED_MODEL_RECORD_FIELDS}])
        self.assert_one_failure_naming(result, 'interlude:item:1:body-part:7:weapon')
        self.assertEqual(result.skipped, [])

    def test_a_record_sealed_before_the_contract_whose_rebuilt_field_differs_fails_instead_of_skipping(self):
        record = self.rebuilt_record('interlude:item:2:body-part:7:weapon', 'model-v1.l2asset')
        result = self.item_package_check_result([{**record, **RETIRED_MODEL_RECORD_FIELDS, 'assetId': 'interlude:another-asset'}])
        self.assert_one_failure_naming(result, 'interlude:item:2:body-part:7:weapon')
        self.assertEqual(result.skipped, [])

    def test_a_record_sealed_before_the_contract_skips_only_its_field_set_check_and_every_later_record_is_still_checked(self):
        sealed_before = self.rebuilt_record('interlude:item:2:body-part:7:weapon', 'model-v1.l2asset')
        resealed = self.rebuilt_record('interlude:item:1:body-part:7:weapon', 'model-v3.l2asset')
        resealed_still_carrying_model = self.rebuilt_record('interlude:item:3:body-part:7:weapon', 'model-v3.l2asset')
        result = self.item_package_check_result([{**sealed_before, **RETIRED_MODEL_RECORD_FIELDS}, resealed,
                                                 {**resealed_still_carrying_model, **RETIRED_MODEL_RECORD_FIELDS}])
        self.assert_one_failure_naming(result, 'interlude:item:3:body-part:7:weapon')
        self.assertEqual(len(result.skipped), 1)
        skipped_subtest, skip_reason = result.skipped[0]
        self.assertIn('interlude:item:2:body-part:7:weapon', str(skipped_subtest))
        self.assertEqual(skip_reason, 'sealed with asset.json schemaVersion 1, before the schemaVersion 3 model record field set; '
                                      'its field set is checked after the reseal')


if __name__ == '__main__':
    unittest.main()
