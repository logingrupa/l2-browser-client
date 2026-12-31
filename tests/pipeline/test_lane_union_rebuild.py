import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from actors.item_requests import ITEM_STEP, etcitem_model_record_id
from native_assets_lib.gltf import json_bytes
from native_store.catalog_index_keys import character_model_record_id
from native_store.catalog_writer import add_store_file, merge_catalog_slice, read_store_catalog, write_store
from native_store.verified_file_writes import CatalogWriteError, sha256_hex
from native_store.gap_rows import write_gap_rows
from native_store.interprocess_lock import LaneInUseError, lane_sharing_lock
from native_store.store_paths import lane_store_root, lane_work_root
from native_store.verified_lane_records import ABSENT_BASE_RECORD, catalog_record_digest, read_verified_lane_records
from native_store import write_lane_catalog as lane_catalog_module
from native_store.write_lane_catalog import LaneCatalogError, write_lane_catalog
from test_lane_catalog_writer import (GOLDEN_CATALOG_BYTES, MODEL_VERSION_ONE_ARCHIVE, MODEL_VERSION_ONE_BYTES, MODEL_VERSION_ONE_RECORD,
                                      MODEL_VERSION_THREE_ARCHIVE, MODEL_VERSION_THREE_BYTES, MODEL_VERSION_THREE_RECORD, snapshot_tree)

RESEALED_MODEL_VERSION_ONE_RECORD = dict(MODEL_VERSION_ONE_RECORD, source={'object': 'SyntheticFixture.ResealedSource'})
DISAGREEING_MODEL_VERSION_THREE_RECORD = dict(MODEL_VERSION_THREE_RECORD, source={'object': 'SyntheticFixture.DisagreeingSource'})
UNION_LANE_NAMES = ('world', 'actors')
GAPPED_CHARACTER_INDEX = 8
GAPPED_CHARACTER_KEY = f'character:{GAPPED_CHARACTER_INDEX}'
GAPPED_CHARACTER_ARCHIVE_BYTES = b'synthetic character model 8 archive'
GAPPED_CHARACTER_ARCHIVE_SHA256 = sha256_hex(GAPPED_CHARACTER_ARCHIVE_BYTES)
GAPPED_CHARACTER_ARCHIVE_FOLDER = GAPPED_CHARACTER_ARCHIVE_SHA256
GAPPED_CHARACTER_ARCHIVE = f'{GAPPED_CHARACTER_ARCHIVE_FOLDER}/asset.l2asset'
GAPPED_CHARACTER_RECORD = {'id': character_model_record_id(GAPPED_CHARACTER_INDEX), 'archive': f'/l2/{GAPPED_CHARACTER_ARCHIVE}',
                           'archiveSha256': GAPPED_CHARACTER_ARCHIVE_SHA256, 'source': {'object': 'SyntheticFixture.CharacterModelEight'}}
SHARED_ARCHIVE_CHARACTER_RECORD = dict(MODEL_VERSION_ONE_RECORD, id=character_model_record_id(GAPPED_CHARACTER_INDEX))
CHARACTER_REFUSAL_REASON = 'converter-refused:Rigid attachment requires one verified root-only rigid skin'
CENSUS_GAP_REASON = 'converter-refused:Synthetic census gap of a sibling step'
CHARGRP_SOURCE_IDENTITY = {'path': 'system/chargrp.dat', 'sha256': 'c' * 64}
CHARACTER_MODEL_STEP = 'characters'
UNOWNED_GAPPED_CHARACTER_REFUSAL = f'^lane integration catalog models record {GAPPED_CHARACTER_RECORD["id"]} is owned by no union lane, and '
DROPPED_ARROW_ITEM_ID, CURRENT_ARROW_ITEM_ID = 17, 1341
ETCITEMGRP_SOURCE_IDENTITY = {'path': 'system/etcitemgrp.dat', 'sha256': 'e' * 64}
ARROW_REFUSAL_REASON = 'converter-refused:Synthetic arrow mesh refused'


def arrow_model_record(item_id):
    archive_bytes = f'synthetic arrow model {item_id} archive'.encode()
    archive_sha256 = sha256_hex(archive_bytes)
    return ({'id': etcitem_model_record_id(item_id), 'archive': f'/l2/{archive_sha256}/asset.l2asset', 'archiveSha256': archive_sha256,
             'source': {'object': f'SyntheticFixture.ArrowModel{item_id}'}}, f'{archive_sha256}/asset.l2asset', archive_bytes)


def character_gap_row(step, status, reason):
    return {'key': GAPPED_CHARACTER_KEY, 'part': 'player-characters', 'step': step, 'status': status, 'reason': reason,
            'sourceIdentity': CHARGRP_SOURCE_IDENTITY, 'evidence': 'docs/parts/player-characters/EVIDENCE.md'}


class LaneUnionRebuildTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.project = Path(temporary_directory.name).resolve() / 'project'
        (self.project / 'artifacts').mkdir(parents=True)
        (self.project / 'public' / 'l2').mkdir(parents=True)
        (self.project / 'public' / 'l2' / 'catalog.json').write_bytes(GOLDEN_CATALOG_BYTES)
        self.world_store = lane_store_root(self.project, 'world')
        self.actors_store = lane_store_root(self.project, 'actors')
        self.integration_store = lane_store_root(self.project, 'integration')
        self.stage_model(self.world_store, MODEL_VERSION_THREE_RECORD, MODEL_VERSION_THREE_ARCHIVE, MODEL_VERSION_THREE_BYTES)
        self.stage_model(self.actors_store, MODEL_VERSION_ONE_RECORD, MODEL_VERSION_ONE_ARCHIVE, MODEL_VERSION_ONE_BYTES)
        write_lane_catalog(self.project, 'world')
        write_lane_catalog(self.project, 'actors')
        write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)

    def stage_model(self, store_root, record, relative, payload):
        catalog, before = read_store_catalog(store_root)
        files = {}
        add_store_file(files, relative, payload)
        write_store(store_root, files, before, json_bytes(merge_catalog_slice(catalog, 'models', record, 4)))

    def replace_lane_catalog(self, store_root, **fields):
        catalog, before = read_store_catalog(store_root)
        write_store(store_root, {}, before, json_bytes(dict(catalog, **fields)))

    def integration_models(self):
        return json.loads((self.integration_store / 'catalog.json').read_bytes())['models']

    def union_a_converted_character_then_drop_it_from_the_actors_lane(self, *gap_rows):
        self.stage_model(self.actors_store, GAPPED_CHARACTER_RECORD, GAPPED_CHARACTER_ARCHIVE, GAPPED_CHARACTER_ARCHIVE_BYTES)
        write_lane_catalog(self.project, 'actors')
        write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)
        self.replace_lane_catalog(self.actors_store, models=[MODEL_VERSION_ONE_RECORD])
        shutil.rmtree(self.actors_store / GAPPED_CHARACTER_ARCHIVE_FOLDER)
        write_lane_catalog(self.project, 'actors')
        self.write_actors_gap_rows(*gap_rows)

    def union_a_character_sharing_an_archive_then_drop_it_from_the_actors_lane(self, *gap_rows):
        self.replace_lane_catalog(self.actors_store, models=[MODEL_VERSION_ONE_RECORD, SHARED_ARCHIVE_CHARACTER_RECORD])
        write_lane_catalog(self.project, 'actors')
        write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)
        self.replace_lane_catalog(self.actors_store, models=[MODEL_VERSION_ONE_RECORD])
        write_lane_catalog(self.project, 'actors')
        self.write_actors_gap_rows(*gap_rows)

    def write_actors_gap_rows(self, *gap_rows):
        for gap_row in gap_rows:
            write_gap_rows(self.project, 'actors', gap_row['step'], [gap_row])

    def assert_union_rebuild_refused_before_any_write(self, refusal_pattern):
        snapshot = snapshot_tree(self.project)
        with self.assertRaisesRegex(LaneCatalogError, refusal_pattern):
            write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)
        self.assertEqual(snapshot_tree(self.project), snapshot)

    def stage_material_program(self, store_root):
        program_bytes = b'{"kind": "synthetic program"}'
        program_sha256 = sha256_hex(program_bytes)
        listing = {'kind': 'native-actor-material-program', 'schemaVersion': 1, 'sourceObject': 'Synthetic.Material',
                   'program': {'directory': f'native-materials/{program_sha256}', 'programSha256': program_sha256}, 'rootPorted': True,
                   'gapReasons': [], 'files': {f'{program_sha256}/program.json': {'sha256': program_sha256, 'bytes': len(program_bytes)}}}
        listing_bytes = json_bytes(listing)
        listing_relative = f'native-materials/material-program-{sha256_hex(listing_bytes)}.json'
        record = {'id': 'material-program:Synthetic.Material', 'manifest': f'/l2/{listing_relative}', 'manifestSha256': sha256_hex(listing_bytes),
                  'manifestBytes': len(listing_bytes)}
        catalog, before = read_store_catalog(store_root)
        files = {}
        add_store_file(files, f'native-materials/{program_sha256}/program.json', program_bytes)
        add_store_file(files, listing_relative, listing_bytes)
        write_store(store_root, files, before, json_bytes(merge_catalog_slice(catalog, 'materialPrograms', record, 4)))
        return record, f'native-materials/{program_sha256}/program.json', listing_relative

    def test_the_union_merges_material_program_records_and_copies_every_file_their_listing_pins(self):
        record, program_relative, listing_relative = self.stage_material_program(self.actors_store)
        write_lane_catalog(self.project, 'actors')
        rebuilt = write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)
        self.assertEqual(json.loads((self.integration_store / 'catalog.json').read_bytes())['materialPrograms'], [record])
        self.assertEqual(rebuilt['recordsBySlice'], {'models': 2, 'materialPrograms': 1})
        for relative in (program_relative, listing_relative):
            self.assertEqual((self.integration_store / relative).read_bytes(), (self.actors_store / relative).read_bytes())

    def test_a_material_program_listing_missing_its_program_file_and_an_unknown_slice_are_refused_before_any_write(self):
        _, program_relative, _ = self.stage_material_program(self.actors_store)
        (self.actors_store / program_relative).unlink()
        snapshot = snapshot_tree(self.project)
        with self.assertRaisesRegex(CatalogWriteError, f'pinned store file is missing from .*: {program_relative}'):
            write_lane_catalog(self.project, 'actors')
        self.assertEqual(snapshot_tree(self.project), snapshot)
        self.replace_lane_catalog(self.actors_store, materialProgramsDraft=[])
        self.assert_union_rebuild_refused_before_any_write('union lane actors catalog holds unknown fields materialProgramsDraft')

    def test_a_resealed_lane_record_replaces_the_earlier_union_record(self):
        self.replace_lane_catalog(self.actors_store, models=[RESEALED_MODEL_VERSION_ONE_RECORD])
        write_lane_catalog(self.project, 'actors')
        rebuilt = write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)
        self.assertEqual(self.integration_models(), [MODEL_VERSION_THREE_RECORD, RESEALED_MODEL_VERSION_ONE_RECORD])
        self.assertEqual((rebuilt['filesWritten'], rebuilt['recordsBySlice'], rebuilt['retiredRecords']), (1, {'models': 2}, []))

    def test_two_union_lanes_disagreeing_on_one_record_are_refused_naming_both_lanes_before_any_write(self):
        self.stage_model(self.actors_store, DISAGREEING_MODEL_VERSION_THREE_RECORD, MODEL_VERSION_THREE_ARCHIVE, MODEL_VERSION_THREE_BYTES)
        write_lane_catalog(self.project, 'actors')
        snapshot = snapshot_tree(self.project)
        with self.assertRaisesRegex(LaneCatalogError, f'^catalog models record {MODEL_VERSION_THREE_RECORD["id"]} differs between union lanes '
                                                      'world and actors; preserved$'):
            write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)
        self.assertEqual(snapshot_tree(self.project), snapshot)

    def test_an_earlier_union_record_whose_owning_step_gapped_its_unit_is_retired_with_its_own_store_file(self):
        self.union_a_converted_character_then_drop_it_from_the_actors_lane(
            character_gap_row('census', 'gap', CENSUS_GAP_REASON), character_gap_row(CHARACTER_MODEL_STEP, 'gap', CHARACTER_REFUSAL_REASON))
        self.assertEqual(len(self.integration_models()), 3)
        self.assertTrue((self.integration_store / GAPPED_CHARACTER_ARCHIVE).is_file())
        input_lane_snapshots = [snapshot_tree(self.world_store), snapshot_tree(self.actors_store)]
        snapshot = snapshot_tree(self.project)
        with self.assertRaisesRegex(LaneCatalogError, f'retires store files {GAPPED_CHARACTER_ARCHIVE}; a retirement that removes store files '
                                                      'runs only under --full-verify'):
            write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)
        self.assertEqual(snapshot_tree(self.project), snapshot)
        rebuilt = write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES, full_verify=True)
        self.assertEqual(self.integration_models(), [MODEL_VERSION_THREE_RECORD, MODEL_VERSION_ONE_RECORD])
        self.assertEqual(rebuilt['retiredRecords'], [{'slice': 'models', 'id': GAPPED_CHARACTER_RECORD['id'], 'unitKey': GAPPED_CHARACTER_KEY,
                                                      'lane': 'actors', 'step': CHARACTER_MODEL_STEP, 'status': 'gap',
                                                      'reason': CHARACTER_REFUSAL_REASON, 'removedStoreFiles': [GAPPED_CHARACTER_ARCHIVE]}])
        self.assertFalse((self.integration_store / GAPPED_CHARACTER_ARCHIVE_FOLDER).exists())
        self.assertEqual([snapshot_tree(self.world_store), snapshot_tree(self.actors_store)], input_lane_snapshots)
        self.assertEqual(write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)['filesWritten'], 0)

    def test_a_union_retires_a_dropped_arrow_etcitem_record_its_items_step_gapped_and_keeps_the_current_arrow_record(self):
        (dropped_record, dropped_archive, dropped_bytes), (current_record, current_archive, current_bytes) = (
            arrow_model_record(DROPPED_ARROW_ITEM_ID), arrow_model_record(CURRENT_ARROW_ITEM_ID))
        self.stage_model(self.actors_store, dropped_record, dropped_archive, dropped_bytes)
        self.stage_model(self.actors_store, current_record, current_archive, current_bytes)
        write_lane_catalog(self.project, 'actors')
        write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)
        self.replace_lane_catalog(self.actors_store, models=[MODEL_VERSION_ONE_RECORD, current_record])
        shutil.rmtree(self.actors_store / dropped_archive.split('/', 1)[0])
        write_lane_catalog(self.project, 'actors')
        self.write_actors_gap_rows({'key': f'item:{DROPPED_ARROW_ITEM_ID}', 'part': 'items', 'step': ITEM_STEP, 'status': 'gap',
                                    'reason': ARROW_REFUSAL_REASON, 'sourceIdentity': ETCITEMGRP_SOURCE_IDENTITY,
                                    'evidence': 'docs/parts/items/item-census.json'})
        rebuilt = write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES, full_verify=True)
        self.assertEqual(rebuilt['retiredRecords'], [{'slice': 'models', 'id': dropped_record['id'], 'unitKey': f'item:{DROPPED_ARROW_ITEM_ID}',
                                                      'lane': 'actors', 'step': ITEM_STEP, 'status': 'gap', 'reason': ARROW_REFUSAL_REASON,
                                                      'removedStoreFiles': [dropped_archive]}])
        self.assertEqual(self.integration_models(), [MODEL_VERSION_THREE_RECORD, MODEL_VERSION_ONE_RECORD, current_record])
        self.assertFalse((self.integration_store / dropped_archive).exists())
        self.assertEqual((self.integration_store / current_archive).read_bytes(), current_bytes)

    def test_a_retired_record_keeps_a_store_file_another_record_still_pins(self):
        self.union_a_character_sharing_an_archive_then_drop_it_from_the_actors_lane(
            character_gap_row(CHARACTER_MODEL_STEP, 'gap', CHARACTER_REFUSAL_REASON))
        rebuilt = write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)
        self.assertEqual([(record['id'], record['removedStoreFiles']) for record in rebuilt['retiredRecords']],
                         [(SHARED_ARCHIVE_CHARACTER_RECORD['id'], [])])
        self.assertEqual((self.integration_store / MODEL_VERSION_ONE_ARCHIVE).read_bytes(), MODEL_VERSION_ONE_BYTES)

    def test_a_gap_row_of_a_sibling_step_does_not_retire_the_record(self):
        self.union_a_converted_character_then_drop_it_from_the_actors_lane(character_gap_row('census', 'gap', CENSUS_GAP_REASON))
        self.assert_union_rebuild_refused_before_any_write(
            f'{UNOWNED_GAPPED_CHARACTER_REFUSAL}no union lane {CHARACTER_MODEL_STEP} row records its unit {GAPPED_CHARACTER_KEY}; preserved$')

    def test_an_owning_step_row_other_than_gap_refuses_the_retirement(self):
        for status, reason in (('failed', CHARACTER_REFUSAL_REASON), ('pending', 'conversion-pending'), ('pass', None)):
            with self.subTest(status=status):
                self.union_a_converted_character_then_drop_it_from_the_actors_lane(character_gap_row(CHARACTER_MODEL_STEP, status, reason))
                self.assert_union_rebuild_refused_before_any_write(
                    f'{UNOWNED_GAPPED_CHARACTER_REFUSAL}union lane actors records its unit {GAPPED_CHARACTER_KEY} at step '
                    f'{CHARACTER_MODEL_STEP} as {status}; only a gap row of that step retires it; preserved$')

    def test_an_earlier_union_record_no_union_lane_owns_or_gaps_is_refused_before_any_write(self):
        snapshot = snapshot_tree(self.project)
        with self.assertRaisesRegex(LaneCatalogError, f'^lane integration catalog models record {MODEL_VERSION_ONE_RECORD["id"]} '
                                                      'is owned by no union lane, and its id maps to no unit key; preserved$'):
            write_lane_catalog(self.project, 'integration', ('world',))
        self.assertEqual(snapshot_tree(self.project), snapshot)

    def test_an_unknown_field_in_the_earlier_union_catalog_is_refused_instead_of_dropped(self):
        for unknown_field, value in (('futureSlice', []), ('generatedAt', '2026-11-14')):
            with self.subTest(unknown_field=unknown_field):
                self.replace_lane_catalog(self.integration_store, **{unknown_field: value})
                snapshot = snapshot_tree(self.project)
                with self.assertRaisesRegex(LaneCatalogError, f'^lane integration catalog holds unknown fields {unknown_field}; preserved$'):
                    write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)
                self.assertEqual(snapshot_tree(self.project), snapshot)
                catalog, before = read_store_catalog(self.integration_store)
                del catalog[unknown_field]
                write_store(self.integration_store, {}, before, json_bytes(catalog))

    def test_an_input_lane_missing_a_pinned_file_of_an_unchanged_record_is_refused_by_a_full_verify_and_skipped_otherwise(self):
        (self.actors_store / MODEL_VERSION_ONE_ARCHIVE).unlink()
        snapshot = snapshot_tree(self.project)
        with self.assertRaisesRegex(CatalogWriteError, f'^pinned store file is missing from .*: {MODEL_VERSION_ONE_ARCHIVE}$'):
            write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES, full_verify=True)
        self.assertEqual(snapshot_tree(self.project), snapshot)
        summary = write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)
        self.assertEqual((summary['filesWritten'], summary['skippedRecordsBySlice'], summary['fullVerify']), (0, {'models': 2}, False))
        self.assertEqual(snapshot_tree(self.project), snapshot)

    def union_verifying_records(self, **arguments):
        verified_record_ids = []
        verify_pinned_store_files = lane_catalog_module.verify_pinned_store_files

        def record_the_verified_records(store_root, catalog, worker_count):
            verified_record_ids.extend(record['id'] for records in catalog.values() if isinstance(records, list) for record in records)
            return verify_pinned_store_files(store_root, catalog, worker_count)

        with patch.object(lane_catalog_module, 'verify_pinned_store_files', record_the_verified_records):
            summary = write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES, **arguments)
        return summary, sorted(verified_record_ids)

    def test_an_unchanged_union_rebuild_is_byte_identical_writes_nothing_and_verifies_no_record_unless_asked_to(self):
        catalog_bytes = (self.integration_store / 'catalog.json').read_bytes()
        snapshot = snapshot_tree(self.project)
        summary, verified_record_ids = self.union_verifying_records()
        self.assertEqual((summary['filesWritten'], verified_record_ids), (0, []))
        self.assertEqual((summary['addedRecordsBySlice'], summary['replacedRecordsBySlice'], summary['skippedRecordsBySlice']),
                         ({}, {}, {'models': 2}))
        self.assertEqual((self.integration_store / 'catalog.json').read_bytes(), catalog_bytes)
        self.assertEqual(snapshot_tree(self.project), snapshot)
        full_summary, fully_verified_record_ids = self.union_verifying_records(full_verify=True)
        self.assertEqual((full_summary['filesWritten'], full_summary['fullVerify'], fully_verified_record_ids),
                         (0, True, sorted([MODEL_VERSION_ONE_RECORD['id'], MODEL_VERSION_THREE_RECORD['id']])))
        self.assertEqual(snapshot_tree(self.project), snapshot)

    def test_a_shared_archive_retirement_whose_input_lane_lost_a_pinned_file_is_refused_and_keeps_the_target_file(self):
        self.union_a_character_sharing_an_archive_then_drop_it_from_the_actors_lane(
            character_gap_row(CHARACTER_MODEL_STEP, 'gap', CHARACTER_REFUSAL_REASON))
        (self.actors_store / MODEL_VERSION_ONE_ARCHIVE).unlink()
        snapshot = snapshot_tree(self.project)
        with self.assertRaisesRegex(LaneCatalogError, f'retires store files {MODEL_VERSION_ONE_ARCHIVE}; '):
            write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)
        with self.assertRaisesRegex(CatalogWriteError, f'^pinned store file is missing from .*: {MODEL_VERSION_ONE_ARCHIVE}$'):
            write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES, full_verify=True)
        self.assertEqual(snapshot_tree(self.project), snapshot)
        self.assertEqual((self.integration_store / MODEL_VERSION_ONE_ARCHIVE).read_bytes(), MODEL_VERSION_ONE_BYTES)

    def test_a_corrupt_input_lane_file_the_target_lacks_is_verified_against_its_pin_and_refused(self):
        (self.integration_store / MODEL_VERSION_ONE_ARCHIVE).unlink()
        (self.actors_store / MODEL_VERSION_ONE_ARCHIVE).write_bytes(MODEL_VERSION_ONE_BYTES[:-1] + bytes([MODEL_VERSION_ONE_BYTES[-1] ^ 1]))
        snapshot = snapshot_tree(self.project)
        with self.assertRaisesRegex(CatalogWriteError, f'pinned store file SHA-256 differs from its pin .*: {MODEL_VERSION_ONE_ARCHIVE}$'):
            write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)
        self.assertEqual(snapshot_tree(self.project), snapshot)

    def test_an_input_lane_file_the_target_lacks_verifies_that_whole_lane_before_it_is_copied(self):
        (self.integration_store / MODEL_VERSION_ONE_ARCHIVE).unlink()
        summary, verified_record_ids = self.union_verifying_records()
        self.assertEqual((summary['fullyVerifiedUnionLanes'], verified_record_ids, summary['filesWritten']),
                         (['actors'], [MODEL_VERSION_ONE_RECORD['id']], 1))
        self.assertEqual((self.integration_store / MODEL_VERSION_ONE_ARCHIVE).read_bytes(), MODEL_VERSION_ONE_BYTES)

    def test_a_union_records_every_union_record_of_its_target_lane_with_its_public_l2_base(self):
        shared_catalog = json.loads((self.project / 'public' / 'l2' / 'catalog.json').read_bytes())
        shared_digest_by_id = {record['id']: catalog_record_digest(record) for record in shared_catalog['models']}
        rows = read_verified_lane_records(self.project, 'integration')
        self.assertEqual(sorted(rows), sorted(('models', record['id']) for record in self.integration_models()))
        for (slice_name, record_id), verified_record in rows.items():
            self.assertEqual(verified_record.base_record_digest, shared_digest_by_id.get(record_id, ABSENT_BASE_RECORD), record_id)

    def test_a_union_is_refused_before_any_write_while_a_relink_holds_a_lane(self):
        snapshot = snapshot_tree(self.project)
        with lane_sharing_lock(lane_work_root(self.project, 'actors')):
            with self.assertRaisesRegex(LaneInUseError, '^lane actors is in use by '):
                write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)
        self.assertEqual(snapshot_tree(self.project), snapshot)
        self.assertEqual(write_lane_catalog(self.project, 'integration', UNION_LANE_NAMES)['filesWritten'], 0)

    def test_a_union_verifies_only_the_records_it_adds_or_replaces(self):
        self.replace_lane_catalog(self.actors_store, models=[RESEALED_MODEL_VERSION_ONE_RECORD, GAPPED_CHARACTER_RECORD])
        gapped_archive_path = self.actors_store / GAPPED_CHARACTER_ARCHIVE
        gapped_archive_path.parent.mkdir(parents=True)
        gapped_archive_path.write_bytes(GAPPED_CHARACTER_ARCHIVE_BYTES)
        write_lane_catalog(self.project, 'actors')
        summary, verified_record_ids = self.union_verifying_records()
        self.assertEqual(verified_record_ids, sorted([RESEALED_MODEL_VERSION_ONE_RECORD['id'], GAPPED_CHARACTER_RECORD['id']]))
        self.assertEqual((summary['addedRecordsBySlice'], summary['replacedRecordsBySlice'], summary['skippedRecordsBySlice']),
                         ({'models': 1}, {'models': 1}, {'models': 1}))
        self.assertEqual((self.integration_store / GAPPED_CHARACTER_ARCHIVE).read_bytes(), GAPPED_CHARACTER_ARCHIVE_BYTES)
        self.assertIn(RESEALED_MODEL_VERSION_ONE_RECORD, self.integration_models())


if __name__ == '__main__':
    unittest.main()
