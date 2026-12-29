import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from native_assets_lib.gltf import json_bytes
from native_store.catalog_writer import add_store_file, merge_catalog_slice, read_store_catalog, write_store
from native_store.store_paths import lane_store_root
from native_store.verified_file_writes import CatalogWriteError, sha256_hex
from native_store.verified_lane_records import (VerifiedLaneRecordsError, catalog_record_digest, read_verified_lane_records,
                                                verified_lane_records_path)
from native_store import write_lane_catalog as lane_catalog_module
from native_store.write_lane_catalog import write_lane_catalog
from test_lane_catalog_writer import (GOLDEN_CATALOG_BYTES, MODEL_VERSION_ONE_ARCHIVE, MODEL_VERSION_ONE_BYTES, MODEL_VERSION_ONE_RECORD,
                                      MODEL_VERSION_THREE_ARCHIVE, MODEL_VERSION_THREE_BYTES, MODEL_VERSION_THREE_RECORD, snapshot_tree)

RESEALED_MODEL_VERSION_ONE_RECORD = dict(MODEL_VERSION_ONE_RECORD, source={'object': 'SyntheticFixture.ResealedSource'})


class LaneRebaseChangedRecordsTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.project = Path(temporary_directory.name).resolve() / 'project'
        (self.project / 'artifacts').mkdir(parents=True)
        (self.project / 'public' / 'l2').mkdir(parents=True)
        (self.project / 'public' / 'l2' / 'catalog.json').write_bytes(GOLDEN_CATALOG_BYTES)
        self.actors_store = lane_store_root(self.project, 'actors')
        for record, relative, payload in ((MODEL_VERSION_ONE_RECORD, MODEL_VERSION_ONE_ARCHIVE, MODEL_VERSION_ONE_BYTES),
                                          (MODEL_VERSION_THREE_RECORD, MODEL_VERSION_THREE_ARCHIVE, MODEL_VERSION_THREE_BYTES)):
            catalog, before = read_store_catalog(self.actors_store)
            files = {}
            add_store_file(files, relative, payload)
            write_store(self.actors_store, files, before, json_bytes(merge_catalog_slice(catalog, 'models', record, 4)))

    def rebase_verifying_records(self, **arguments):
        verified_record_ids = []
        verify_pinned_store_files = lane_catalog_module.verify_pinned_store_files

        def record_the_verified_records(store_root, catalog, worker_count):
            verified_record_ids.extend(record['id'] for records in catalog.values() for record in records)
            return verify_pinned_store_files(store_root, catalog, worker_count)

        with patch.object(lane_catalog_module, 'verify_pinned_store_files', record_the_verified_records):
            summary = write_lane_catalog(self.project, 'actors', **arguments)
        return summary, sorted(verified_record_ids)

    def change_counts(self, summary):
        return summary['addedRecordsBySlice'], summary['replacedRecordsBySlice'], summary['skippedRecordsBySlice']

    def test_a_first_rebase_verifies_every_record_and_a_second_verifies_none_unless_asked_to(self):
        every_record_id = sorted([MODEL_VERSION_ONE_RECORD['id'], MODEL_VERSION_THREE_RECORD['id']])
        first, first_verified = self.rebase_verifying_records()
        self.assertEqual((first_verified, self.change_counts(first)), (every_record_id, ({'models': 2}, {}, {})))
        second, second_verified = self.rebase_verifying_records()
        self.assertEqual((second_verified, self.change_counts(second), second['filesWritten']), ([], ({}, {}, {'models': 2}), 0))
        full, full_verified = self.rebase_verifying_records(full_verify=True)
        self.assertEqual((full_verified, full['fullVerify']), (every_record_id, True))

    def test_a_record_changed_since_the_last_rebase_is_the_only_one_verified(self):
        self.rebase_verifying_records()
        catalog, before = read_store_catalog(self.actors_store)
        write_store(self.actors_store, {}, before, json_bytes(dict(catalog, models=[RESEALED_MODEL_VERSION_ONE_RECORD, MODEL_VERSION_THREE_RECORD])))
        summary, verified = self.rebase_verifying_records()
        self.assertEqual((verified, self.change_counts(summary)), ([RESEALED_MODEL_VERSION_ONE_RECORD['id']], ({}, {'models': 1}, {'models': 1})))

    def test_a_missing_pinned_file_of_a_verified_record_is_refused_only_by_a_full_verify(self):
        self.rebase_verifying_records()
        (self.actors_store / MODEL_VERSION_ONE_ARCHIVE).unlink()
        snapshot = snapshot_tree(self.project)
        with self.assertRaisesRegex(CatalogWriteError, f'^pinned store file is missing from .*: {MODEL_VERSION_ONE_ARCHIVE}$'):
            write_lane_catalog(self.project, 'actors', full_verify=True)
        self.assertEqual(snapshot_tree(self.project), snapshot)
        self.assertEqual(write_lane_catalog(self.project, 'actors')['skippedRecordsBySlice'], {'models': 2})

    def write_shared_models(self, models):
        shared_catalog_path = self.project / 'public' / 'l2' / 'catalog.json'
        shared_catalog_path.write_bytes(json_bytes(dict(json.loads(shared_catalog_path.read_bytes()), models=models)))

    def write_lane_models(self, models):
        catalog, before = read_store_catalog(self.actors_store)
        write_store(self.actors_store, {}, before, json_bytes(dict(catalog, models=models)))

    def test_a_lane_copy_of_a_record_public_l2_has_since_replaced_is_refused_before_the_rebase_writes(self):
        self.write_shared_models([MODEL_VERSION_ONE_RECORD, MODEL_VERSION_THREE_RECORD])
        write_lane_catalog(self.project, 'actors')
        self.write_shared_models([RESEALED_MODEL_VERSION_ONE_RECORD, MODEL_VERSION_THREE_RECORD])
        snapshot = snapshot_tree(self.project)
        with self.assertRaisesRegex(VerifiedLaneRecordsError, f'^lane actors catalog models record {MODEL_VERSION_ONE_RECORD["id"]} was written on '
                                                              'the public/l2 record [0-9a-f]{64}, but public/l2 now holds [0-9a-f]{64}; '):
            write_lane_catalog(self.project, 'actors')
        self.assertEqual(snapshot_tree(self.project), snapshot)

    def test_a_lane_change_on_an_unchanged_base_rebases_and_a_restaged_one_rebases_again(self):
        self.write_shared_models([MODEL_VERSION_ONE_RECORD, MODEL_VERSION_THREE_RECORD])
        write_lane_catalog(self.project, 'actors')
        self.write_lane_models([RESEALED_MODEL_VERSION_ONE_RECORD, MODEL_VERSION_THREE_RECORD])
        self.assertEqual(write_lane_catalog(self.project, 'actors')['replacedRecordsBySlice'], {'models': 1})
        self.write_shared_models([RESEALED_MODEL_VERSION_ONE_RECORD, MODEL_VERSION_THREE_RECORD])
        self.assertEqual(write_lane_catalog(self.project, 'actors')['skippedRecordsBySlice'], {'models': 2})
        self.write_shared_models([MODEL_VERSION_ONE_RECORD, MODEL_VERSION_THREE_RECORD])
        with self.assertRaisesRegex(VerifiedLaneRecordsError, 'a restage would carry the older lane record back over it'):
            write_lane_catalog(self.project, 'actors')

    def test_a_differing_record_without_a_recorded_base_on_a_moved_base_is_refused(self):
        self.write_shared_models([MODEL_VERSION_ONE_RECORD, MODEL_VERSION_THREE_RECORD])
        write_lane_catalog(self.project, 'actors')
        self.write_shared_models([RESEALED_MODEL_VERSION_ONE_RECORD, MODEL_VERSION_THREE_RECORD])
        verified_lane_records_path(self.project, 'actors').unlink()
        snapshot = snapshot_tree(self.project)
        with self.assertRaisesRegex(VerifiedLaneRecordsError, f'^lane actors catalog models record {MODEL_VERSION_ONE_RECORD["id"]} has no recorded '
                                                              'public/l2 base and the lane was built on an earlier public/l2 catalog'):
            write_lane_catalog(self.project, 'actors')
        self.assertEqual(snapshot_tree(self.project), snapshot)

    def test_a_record_a_converter_writes_after_a_rebase_on_the_current_base_rebases_with_that_base_recorded(self):
        self.write_shared_models([MODEL_VERSION_ONE_RECORD, MODEL_VERSION_THREE_RECORD])
        self.write_lane_models([MODEL_VERSION_THREE_RECORD])
        write_lane_catalog(self.project, 'actors')
        self.write_lane_models([RESEALED_MODEL_VERSION_ONE_RECORD, MODEL_VERSION_THREE_RECORD])
        summary = write_lane_catalog(self.project, 'actors')
        self.assertEqual((summary['addedRecordsBySlice'], summary['skippedRecordsBySlice']), ({'models': 1}, {'models': 1}))
        recorded_base = read_verified_lane_records(self.project, 'actors')[('models', MODEL_VERSION_ONE_RECORD['id'])].base_record_digest
        self.assertEqual(recorded_base, catalog_record_digest(MODEL_VERSION_ONE_RECORD))

    def test_the_pin_and_the_recorded_bases_come_from_one_read_of_the_public_l2_catalog(self):
        self.write_shared_models([MODEL_VERSION_ONE_RECORD, MODEL_VERSION_THREE_RECORD])
        shared_catalog_path = self.project / 'public' / 'l2' / 'catalog.json'
        read_catalog_bytes = shared_catalog_path.read_bytes()
        read_base_catalog_bytes = lane_catalog_module.read_base_catalog_bytes

        def read_then_restage_a_newer_catalog(project_root):
            base_catalog_bytes = read_base_catalog_bytes(project_root)
            self.write_shared_models([RESEALED_MODEL_VERSION_ONE_RECORD, MODEL_VERSION_THREE_RECORD])
            return base_catalog_bytes

        with patch.object(lane_catalog_module, 'read_base_catalog_bytes', read_then_restage_a_newer_catalog):
            summary = write_lane_catalog(self.project, 'actors')
        recorded_base = read_verified_lane_records(self.project, 'actors')[('models', MODEL_VERSION_ONE_RECORD['id'])].base_record_digest
        self.assertEqual((summary['sourceCatalogSha256'], recorded_base), (sha256_hex(read_catalog_bytes), catalog_record_digest(MODEL_VERSION_ONE_RECORD)))
        self.assertNotEqual(shared_catalog_path.read_bytes(), read_catalog_bytes)

    def test_a_malformed_verified_records_file_is_refused(self):
        write_lane_catalog(self.project, 'actors')
        verified_lane_records_path(self.project, 'actors').write_bytes(b'{"not": "rows"}')
        with self.assertRaisesRegex(VerifiedLaneRecordsError, "restore it from the lane's last catalog write, because without it no lane record has a known public/l2 base$"):
            write_lane_catalog(self.project, 'actors')


if __name__ == '__main__':
    unittest.main()
