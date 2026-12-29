import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from native_assets_lib.gltf import json_bytes
from native_store.catalog_writer import read_store_catalog, write_store
from native_store.merge_lane_store import LaneStoreMergeRefusedError, lane_record_changes
from native_store.print_lane_union_catalog import lane_union_catalog_document
from native_store.publish_changed_units import publish_changed_units
from native_store import retire_served_records as retire_command
from native_store.retire_served_records import retire_served_records, withdraw_retired_records
from native_store.retired_records import RetiredRecordsError
from native_store.store_paths import lane_store_root
from native_store.verified_lane_records import catalog_record_digest
from native_store.write_lane_catalog import write_lane_catalog
from test_lane_catalog_writer import GOLDEN_CATALOG, MODEL_VERSION_THREE_RECORD, snapshot_tree
from test_publish_changed_units import UNION_LANE_NAMES, RecordingConverter, build_unioned_main_checkout

SECTION_RECORD = GOLDEN_CATALOG['sections'][0]
SECTION_KEY = ('sections', SECTION_RECORD['id'])
SECTION_ENTRY = {'slice': 'sections', 'id': SECTION_RECORD['id'], 'recordSha256': catalog_record_digest(SECTION_RECORD)}


class RetireServedRecordsTests(unittest.TestCase):
    def setUp(self):
        self.project = build_unioned_main_checkout(self)
        self.shared_catalog_path = self.project / 'public' / 'l2' / 'catalog.json'
        self.world_store = lane_store_root(self.project, 'world')

    def retire_the_section_in(self, lane_name='world'):
        return retire_served_records(self.project, lane_name, [SECTION_KEY])

    def lane_catalog(self, lane_name):
        return read_store_catalog(lane_store_root(self.project, lane_name))[0]

    def test_a_retirement_records_the_served_digest_once_and_refuses_an_absent_or_lane_held_record(self):
        report = self.retire_the_section_in()
        self.assertEqual((report['added'], self.lane_catalog('world')['retiredRecords']), ([SECTION_ENTRY], [SECTION_ENTRY]))
        self.assertEqual((self.retire_the_section_in()['added'], self.retire_the_section_in()['filesWritten']), ([], 0))
        with self.assertRaisesRegex(RetiredRecordsError, '^public/l2 sections holds 0 records of id missing-section'):
            retire_served_records(self.project, 'world', [('sections', 'missing-section')])
        with self.assertRaisesRegex(RetiredRecordsError, f'^lane world holds models record {MODEL_VERSION_THREE_RECORD["id"]}; '):
            retire_served_records(self.project, 'world', [('models', MODEL_VERSION_THREE_RECORD['id'])])

    def test_one_publish_removes_the_retired_record_from_public_l2_keeps_its_files_and_a_repeat_counts_it_already_retired(self):
        self.retire_the_section_in()
        files_before = {path for path in (self.project / 'public' / 'l2').rglob('*') if path.is_file() and path.name != 'catalog.json'}
        reports = publish_changed_units(self.project, None, [], ['world'], 'integration', list(UNION_LANE_NAMES), True,
                                        run_command=RecordingConverter(self.project), report_step=lambda line, flush: None)
        union, restage_plan, restage = reports[1], reports[2], reports[3]
        self.assertEqual((union['unionRetiredRecords'], restage_plan['retiredRecordsBySlice'], restage['retiredRecordsBySlice']),
                         (1, {'sections': 1}, {'sections': 1}))
        self.assertEqual(json.loads(self.shared_catalog_path.read_bytes()).get('sections', []), [])
        self.assertNotIn('retiredRecords', json.loads(self.shared_catalog_path.read_bytes()))
        self.assertEqual({path for path in (self.project / 'public' / 'l2').rglob('*') if path.is_file() and path.name != 'catalog.json'},
                         files_before)
        integration_catalog_bytes = (lane_store_root(self.project, 'integration') / 'catalog.json').read_bytes()
        repeat = lane_record_changes(integration_catalog_bytes, self.shared_catalog_path.read_bytes())
        self.assertEqual((repeat.retired_record_counts, repeat.already_retired_record_counts, repeat.catalog_bytes),
                         ({}, {'sections': 1}, self.shared_catalog_path.read_bytes()))

    def test_the_dev_overlay_serves_the_catalog_the_restage_writes_with_the_retirement(self):
        self.retire_the_section_in()
        write_lane_catalog(self.project, 'world')
        write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)
        document = lane_union_catalog_document(lane_store_root(self.project, 'integration'), self.project / 'public' / 'l2')
        self.assertEqual(json.loads(document['unionCatalogText']).get('sections', []), [])
        self.assertEqual(lane_record_changes((lane_store_root(self.project, 'integration') / 'catalog.json').read_bytes(),
                                             self.shared_catalog_path.read_bytes()).catalog_bytes, document['unionCatalogText'].encode('utf-8'))

    def test_a_served_record_changed_since_its_retirement_was_written_is_refused_and_public_l2_keeps_it(self):
        self.retire_the_section_in()
        write_lane_catalog(self.project, 'world')
        write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)
        integration_catalog_bytes = (lane_store_root(self.project, 'integration') / 'catalog.json').read_bytes()
        changed_shared = json.loads(self.shared_catalog_path.read_bytes())
        changed_shared['sections'] = [dict(SECTION_RECORD, limitations=['changed after the retirement'])]
        with self.assertRaisesRegex(LaneStoreMergeRefusedError, f'^target sections record {SECTION_RECORD["id"]} holds [0-9a-f]{{64}}, not the '
                                                                f'retired digest {SECTION_ENTRY["recordSha256"]}; preserved$'):
            lane_record_changes(integration_catalog_bytes, json_bytes(changed_shared))

    def test_union_lanes_retiring_one_record_at_two_digests_or_holding_a_record_another_retires_are_refused(self):
        self.retire_the_section_in('world')
        actors_store = lane_store_root(self.project, 'actors')
        actors_catalog, before = read_store_catalog(actors_store)
        write_store(actors_store, {}, before, json_bytes({**actors_catalog, 'retiredRecords': [dict(SECTION_ENTRY, recordSha256='b' * 64)]}))
        snapshot = snapshot_tree(self.project)
        with self.assertRaisesRegex(RetiredRecordsError, f'^union lanes world and actors retire sections record {SECTION_RECORD["id"]} at '
                                                         'different digests; preserved$'):
            write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)
        self.assertEqual(snapshot_tree(self.project), snapshot)
        integration_catalog_bytes = (lane_store_root(self.project, 'integration') / 'catalog.json').read_bytes()
        actors_catalog, before = read_store_catalog(actors_store)
        write_store(actors_store, {}, before, json_bytes({**{key: value for key, value in actors_catalog.items() if key != 'retiredRecords'},
                                                          'sections': [SECTION_RECORD]}))
        with self.assertRaisesRegex(RetiredRecordsError, f'^union both holds and retires sections record {SECTION_RECORD["id"]}; preserved$'):
            write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)
        self.assertEqual((lane_store_root(self.project, 'integration') / 'catalog.json').read_bytes(), integration_catalog_bytes)

    def test_the_union_target_takes_no_retirement_and_a_union_reports_the_entries_it_no_longer_carries(self):
        snapshot = snapshot_tree(self.project)
        with self.assertRaisesRegex(RetiredRecordsError, '^lane integration is the union target and keeps only the retirements its union lanes '):
            self.retire_the_section_in('integration')
        self.assertEqual(snapshot_tree(self.project), snapshot)
        self.retire_the_section_in()
        write_lane_catalog(self.project, 'world')
        self.assertEqual(write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)['droppedRetiredRecords'], [])
        withdraw_retired_records(self.project, 'world', [SECTION_KEY])
        write_lane_catalog(self.project, 'world')
        union = write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)
        self.assertEqual((union['droppedRetiredRecords'], union['unionRetiredRecords']), ([SECTION_ENTRY], 0))
        self.assertNotIn('retiredRecords', self.lane_catalog('integration'))

    def test_a_withdrawal_removes_only_the_named_entries_and_refuses_one_the_lane_does_not_retire(self):
        self.retire_the_section_in()
        with self.assertRaisesRegex(RetiredRecordsError, '^lane world retires no tables:syntheticfixture; preserved$'):
            withdraw_retired_records(self.project, 'world', [('tables', 'syntheticfixture')])
        report = withdraw_retired_records(self.project, 'world', [SECTION_KEY])
        self.assertEqual((report['withdrawn'], report['retiredRecords']), ([SECTION_ENTRY], 0))
        self.assertNotIn('retiredRecords', self.lane_catalog('world'))

    def test_a_retirement_staled_by_a_changed_served_record_is_refused_by_the_rebase_with_the_withdraw_command(self):
        self.retire_the_section_in()
        changed_shared = json.loads(self.shared_catalog_path.read_bytes())
        changed_shared['sections'] = [dict(SECTION_RECORD, limitations=['changed after the retirement'])]
        self.shared_catalog_path.write_bytes(json_bytes(changed_shared))
        world_catalog = (self.world_store / 'catalog.json').read_bytes()
        with self.assertRaisesRegex(RetiredRecordsError, f'but public/l2 now holds [0-9a-f]{{64}}; withdraw it with python -B '
                                                         f'scripts/native_store/retire_served_records.py --lane world --withdraw sections:'
                                                         f'{SECTION_RECORD["id"]} and retire it again'):
            write_lane_catalog(self.project, 'world')
        self.assertEqual((self.world_store / 'catalog.json').read_bytes(), world_catalog)
        withdraw_retired_records(self.project, 'world', [SECTION_KEY])
        self.retire_the_section_in()
        self.assertEqual(write_lane_catalog(self.project, 'world')['lane'], 'world')

    def test_a_retirement_that_writes_the_lane_catalog_refreshes_its_coverage_and_a_repeat_does_not(self):
        with patch.object(retire_command, 'refresh_lane_coverage') as refresh_lane_coverage:
            self.retire_the_section_in()
            self.retire_the_section_in()
        self.assertEqual([call.args for call in refresh_lane_coverage.call_args_list], [(self.project, 'world')])

    def test_a_malformed_retirement_list_is_refused_by_the_rebase(self):
        catalog, before = read_store_catalog(self.world_store)
        write_store(self.world_store, {}, before, json_bytes({**catalog, 'retiredRecords': [{'slice': 'sections', 'id': 'x'}]}))
        with self.assertRaisesRegex(RetiredRecordsError, '^lane world retiredRecords must be a list of '):
            write_lane_catalog(self.project, 'world')


if __name__ == '__main__':
    unittest.main()
