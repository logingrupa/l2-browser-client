from datetime import date
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from native_assets import UMODEL_SHA256, converter_index_key, implementation_hash, publish_content_folder, table_decoder_sources_sha256
from native_assets_lib.gltf import json_bytes
from native_store import cold_move_manifest, durable_cold_copies
from native_store.cold_file_moves import D_DRIVE_COLD_ROOT_FREE_BYTES_FLOOR, ColdArtifactsError
from native_store.cold_move_schedule import ColdMoveStoppedForWindowError, ColdMoveWindowRefusedError
from native_catalog.table_layouts.npcgrp_table_layout import NPCGRP_TABLE_LAYOUT
from native_store.interprocess_lock import INTERPROCESS_LOCK_FOLDER_NAME, LaneInUseError, lane_sharing_lock
from native_store import move_unreferenced_lane_history as lane_history_command
from support.cold_move_windows import WindowAfterTheFirstCall
from native_store.cold_move_manifest import run_cold_folder_restore
from native_store.move_unreferenced_lane_history import move_lane_history, plan_lane_history, require_reviewed_plan, run_lane_history_restore
from native_store.verified_file_writes import sha256_hex
from native_store.unit_ledger import BATCH_MINIMUM_FREE_BYTES
from support.cold_move_windows import (GIBIBYTE, FakeColdMoveSchedule, cold_root_with_free_bytes, d_drive_with_free_bytes,
                                       schedule_inside_the_church_relay_disk_window, window_after_the_first_cold_copy,
                                       window_after_the_first_removed_group)
from support.cold_move_windows import cold_roots_allowed_on_the_ssd_drive_of
from support.second_volume_simulation import simulate_a_second_volume
from support.shared_lane_fixture import file_number, link_count, payload_of, write_file
from test_merge_lane_store import LANE_SCRATCH_FILES, MODEL_VERSION_ONE_RECORD, MODEL_VERSION_THREE_RECORD, LaneStoreFixture, relative_resource

OLD_MODEL_PAYLOAD = payload_of('old model generation', 7000)
ORPHAN_ARCHIVE_PAYLOAD = payload_of('archive of a converter target no index record names', 5000)
ORPHAN_MANIFEST_PAYLOAD = payload_of('manifest of a converter target no index record names', 1500)
PARTIAL_TARGET_PAYLOAD = payload_of('converter work folder of a stopped conversion', 3000)
INDEXED_TARGET_PAYLOAD = payload_of('converter target named by an index record', 4000)
LINKED_FOLDER_PAYLOAD = payload_of('unindexed target with a name linked elsewhere', 2500)
RECEIPT_OUTPUT_PAYLOAD = payload_of('output only a sealed receipt names', 2000)
CLASS_DECOMPILE_PAYLOAD = payload_of('class decompile cache entry', 1000)
COVERAGE_PAYLOAD = b'{"coverage": "live lane report"}'
OUTSIDE_PAYLOAD = payload_of('file whose other name lives outside the lane stores', 900)
INDEXED_CONTENT_FOLDER = 'a' * 64
ORPHAN_CONTENT_FOLDER = 'b' * 64
LINKED_CONTENT_FOLDER = 'c' * 64
PAST_MODIFICATION_TIME_NS = 1_700_000_000 * 10 ** 9
MOVE_DATE = date(2026, 11, 30)
STALE_IDENTITY_FIELDS = {'converterSha256': 'f' * 64, 'umodelSha256': '1' * 64}
SYNTHETIC_NPCGRP_LAYOUT_IDENTITY = {'schema': {'file': NPCGRP_TABLE_LAYOUT.layout_file}, 'formatDefinitionPins': {}}
TABLE_LAYOUT_IDENTITY_TARGET = 'native_store.converter_cache_identity.table_layout_identity'
SCHEMA_FILE_READ_TARGET = 'native_catalog.tables.checked_bytes'
WORLD_CATALOG_BYTES = b'{"schemaVersion": 1, "models": []}'
CONTENT_FILE_BYTES = 1200
MOVED_NAMES = ('actors/converter/.work/stopped/partial.bin', f'actors/converter/{ORPHAN_CONTENT_FOLDER}/asset.json',
               f'actors/converter/{ORPHAN_CONTENT_FOLDER}/asset.l2asset', 'actors/l2/old/old-model-again.l2asset', 'actors/l2/old/old-model.l2asset')
CONVERTER_BYTES_FREED = len(ORPHAN_ARCHIVE_PAYLOAD) + len(ORPHAN_MANIFEST_PAYLOAD) + len(PARTIAL_TARGET_PAYLOAD)


def git(*arguments):
    subprocess.run(['git', '-c', 'user.name=history-fixture', '-c', 'user.email=history-fixture@example.invalid', *arguments],
                   check=True, capture_output=True)


def tree_bytes_and_times(folder):
    return {path.relative_to(folder).as_posix(): (path.read_bytes(), path.stat().st_mtime_ns)
            for path in sorted(folder.rglob('*')) if path.is_file() and INTERPROCESS_LOCK_FOLDER_NAME not in path.relative_to(folder).parts}


class LaneHistoryTestCase(unittest.TestCase):
    def setUp(self):
        self.fixture = LaneStoreFixture(self)
        self.temporary_root = self.fixture.temporary_root
        self.main_checkout = self.temporary_root / 'main-checkout'
        self.lane_checkout = self.temporary_root / 'autonomous-roadmap'
        git('init', '--quiet', str(self.main_checkout))
        git('-C', str(self.main_checkout), 'commit', '--quiet', '--allow-empty', '-m', 'fixture')
        git('-C', str(self.main_checkout), 'worktree', 'add', '--quiet', str(self.lane_checkout))
        self.addCleanup(git, '-C', str(self.main_checkout), 'worktree', 'remove', '--force', str(self.lane_checkout))
        self.served_root = self.main_checkout / 'public' / 'l2'
        shutil.copytree(self.fixture.target_root, self.served_root)
        self.lane_stores = self.lane_checkout / 'artifacts' / 'lane-store'
        self.actors = self.lane_stores / 'actors'
        lane_scratch_names = shutil.ignore_patterns(*(Path(scratch).name for scratch in LANE_SCRATCH_FILES))
        shutil.copytree(self.fixture.lane_root, self.actors / 'l2', ignore=lane_scratch_names)
        shutil.copytree(self.fixture.lane_root, self.lane_stores / 'integration' / 'l2', ignore=lane_scratch_names)
        (self.lane_stores / 'world' / 'work').mkdir(parents=True)
        self.write_history_and_references()
        self.cold_root = self.temporary_root / 'cold'
        FakeColdMoveSchedule(self)
        self.approved_name_files = []

    def write_history_and_references(self):
        old_model = write_file(self.actors / 'l2' / 'old' / 'old-model.l2asset', OLD_MODEL_PAYLOAD)
        os.link(old_model, self.actors / 'l2' / 'old' / 'old-model-again.l2asset')
        served_archive = relative_resource(MODEL_VERSION_ONE_RECORD['archive'])
        write_file(self.actors / 'l2' / served_archive, (self.served_root / served_archive).read_bytes())
        os.link(self.served_root / served_archive, self.actors / 'l2' / 'old' / 'linked-to-the-served-store.l2asset')
        write_file(self.actors / 'l2' / 'coverage.json', COVERAGE_PAYLOAD)
        os.link(self.lane_stores / 'integration' / 'l2' / relative_resource(MODEL_VERSION_THREE_RECORD['archive']),
                self.actors / 'l2' / 'old' / 'linked-to-the-union.l2asset')
        os.link(write_file(self.temporary_root / 'outside' / 'kept-outside.bin', OUTSIDE_PAYLOAD), self.actors / 'l2' / 'old' / 'linked-outside.bin')
        write_file(self.actors / 'l2' / 'receipt-only' / 'output.bin', RECEIPT_OUTPUT_PAYLOAD)
        self.write_sealed_receipt('armor-mesh__a', 'l2/receipt-only/output.bin')
        converter = self.actors / 'converter'
        write_file(converter / INDEXED_CONTENT_FOLDER / 'asset.l2asset', INDEXED_TARGET_PAYLOAD)
        write_file(converter / 'index' / ('d' * 64 + '.json'), json_bytes({
            'directory': INDEXED_CONTENT_FOLDER, 'dependencies': {}, 'outputs': {'asset.l2asset': sha256_hex(INDEXED_TARGET_PAYLOAD)}}))
        write_file(converter / ORPHAN_CONTENT_FOLDER / 'asset.l2asset', ORPHAN_ARCHIVE_PAYLOAD)
        write_file(converter / ORPHAN_CONTENT_FOLDER / 'asset.json', ORPHAN_MANIFEST_PAYLOAD)
        write_file(converter / LINKED_CONTENT_FOLDER / 'asset.l2asset', LINKED_FOLDER_PAYLOAD)
        os.link(self.served_root / served_archive, converter / LINKED_CONTENT_FOLDER / 'asset.json')
        write_file(converter / '.work' / 'stopped' / 'partial.bin', PARTIAL_TARGET_PAYLOAD)
        write_file(converter / 'class-decompiles' / 'key.uc', CLASS_DECOMPILE_PAYLOAD)
        for path in self.lane_stores.rglob('*'):
            if path.is_file():
                os.utime(path, ns=(PAST_MODIFICATION_TIME_NS, PAST_MODIFICATION_TIME_NS))

    def write_sealed_receipt(self, unit_folder, output_path, lane_folder=None):
        step_folder = (lane_folder or self.actors) / 'work' / unit_folder / 'items'
        receipt_bytes = json_bytes({'inputs': [{'path': 'system/armorgrp.dat', 'sha256': 'c' * 64}],
                                    'outputs': [{'path': output_path, 'sha256': 'e' * 64, 'bytes': 1}]})
        write_file(step_folder / 'receipt.json', receipt_bytes)
        write_file(step_folder / 'complete.json', json_bytes({'receiptSha256': sha256_hex(receipt_bytes)}))

    def simulate_a_cold_volume(self):
        simulate_a_second_volume(self)
        cold_roots_allowed_on_the_ssd_drive_of(self, self.cold_root)

    def reviewed_plan(self, move_linked_stale_folders=False):
        names_path = self.temporary_root / 'approved' / f'names-{len(self.approved_name_files)}.tsv'
        self.approved_name_files.append(names_path)
        report = plan_lane_history(self.lane_checkout, move_linked_stale_folders, names_out=names_path)
        return {'servedCatalogSha256': report['servedCatalogSha256'], 'laneCatalogSha256s': report['laneCatalogSha256s'],
                'converterSha256': report['converterIdentity']['converterSha256'], 'approvedNames': names_path,
                'approvedNamesSha256': report['namesSha256']}

    def reviewed_move(self, move_linked_stale_folders=False, reviewed_plan=None):
        return move_lane_history(self.lane_checkout, self.cold_root, reviewed_plan or self.reviewed_plan(move_linked_stale_folders), MOVE_DATE,
                                 move_linked_stale_folders)

    def kept_tree(self, before):
        return {relative: value for relative, value in before.items() if relative not in MOVED_NAMES}

    def make_junction(self, link, target_name):
        try:
            import _winapi
        except ImportError as error:
            self.skipTest(f'NTFS junctions unavailable: {error}')
        target = self.temporary_root / target_name
        target.mkdir()
        _winapi.CreateJunction(str(target), str(link))



class UnreferencedLaneHistoryTests(LaneHistoryTestCase):
    def test_a_plan_counts_only_files_no_reference_reaches_and_writes_nothing(self):
        before = tree_bytes_and_times(self.lane_stores)
        report = plan_lane_history(self.lane_checkout)
        self.assertEqual(tree_bytes_and_times(self.lane_stores), before)
        self.assertEqual((report['planOnly'], report['lanesSurveyed'], report['filesToMove'], report['bytesFreed']),
                         (True, ['actors', 'integration', 'world'], 5, len(OLD_MODEL_PAYLOAD) + CONVERTER_BYTES_FREED))
        self.assertEqual(report['lanes'], {'actors': {
            'converter': {'files': 3, 'bytesFreed': CONVERTER_BYTES_FREED,
                          'byFolder': {'.work': len(PARTIAL_TARGET_PAYLOAD), '<content folders>': CONVERTER_BYTES_FREED - len(PARTIAL_TARGET_PAYLOAD)}},
            'l2': {'files': 2, 'bytesFreed': len(OLD_MODEL_PAYLOAD), 'byFolder': {'old': len(OLD_MODEL_PAYLOAD)}}}})
        self.assertEqual((report['contentFoldersMoved'], report['contentFoldersKeptWhole'], report['unreferencedNamesKept'],
                          report['servedCatalogSha256']), (1, 1, 5, sha256_hex((self.served_root / 'catalog.json').read_bytes())))

    def test_a_plan_refuses_a_movable_name_that_cold_folders_keep_for_themselves_and_writes_no_names_list(self):
        reserved = write_file(self.lane_stores / 'actors' / 'l2' / 'old' / 'cold-manifest.json', b'an old lane file')
        names_path = self.temporary_root / 'approved' / 'refused-names.tsv'
        with self.assertRaisesRegex(ColdArtifactsError, 'carries the name cold-manifest.json that cold folders keep for their own files .1 such files.'):
            plan_lane_history(self.lane_checkout, names_out=names_path)
        self.assertEqual((names_path.exists(), reserved.read_bytes()), (False, b'an old lane file'))

    def test_a_plan_names_the_kept_name_that_holds_each_unreferenced_file_and_the_records_that_reach_it(self):
        holders = plan_lane_history(self.lane_checkout)['unreferencedKeptByHolder']
        outside_holders = [holder for holder in holders if holder.startswith('outside the lane stores: ')]
        served_archive_bytes = (self.served_root / relative_resource(MODEL_VERSION_ONE_RECORD['archive'])).stat().st_size
        union_archive_bytes = (self.lane_stores / 'integration' / 'l2' / relative_resource(MODEL_VERSION_THREE_RECORD['archive'])).stat().st_size
        self.assertEqual((len(outside_holders), holders[outside_holders[0]]), (1, {'files': 1, 'bytes': len(OUTSIDE_PAYLOAD)}))
        self.assertEqual({holder: value for holder, value in holders.items() if holder not in outside_holders}, {
            'public/l2 referenced': {'files': 1, 'bytes': served_archive_bytes, 'recordsBySlice': {'models': 1}, 'heldFilesNoRecordReaches': 0},
            'integration union referenced': {'files': 1, 'bytes': union_archive_bytes, 'recordsBySlice': {'models': 1}, 'heldFilesNoRecordReaches': 0},
            'kept with its content folder': {'files': 1, 'bytes': len(LINKED_FOLDER_PAYLOAD)}})

    def test_a_move_keeps_every_referenced_file_and_a_restore_brings_the_history_back(self):
        self.simulate_a_cold_volume()
        before = tree_bytes_and_times(self.lane_stores)
        moved = self.reviewed_move()
        self.assertEqual(tree_bytes_and_times(self.lane_stores), self.kept_tree(before))
        self.assertEqual((self.actors / 'l2' / 'coverage.json').read_bytes(), COVERAGE_PAYLOAD)
        cold_folder = self.cold_root / 'autonomous-roadmap' / 'history-2026-11-30'
        self.assertEqual((moved['coldFolder'], moved['pointer']),
                         (cold_folder.as_posix(), (self.lane_checkout / 'artifacts' / 'cold-moves' / 'history-2026-11-30.json').as_posix()))
        self.assertEqual(sorted(tree_bytes_and_times(cold_folder)), sorted(['cold-manifest.json', *MOVED_NAMES[:4]]))
        self.assertEqual(tree_bytes_and_times(cold_folder)[MOVED_NAMES[3]], before[MOVED_NAMES[4]])
        self.assertEqual([(self.actors / 'converter' / folder).exists() for folder in (ORPHAN_CONTENT_FOLDER, '.work')], [False, False])
        restored = run_lane_history_restore(moved['pointer'])
        self.assertEqual(restored['restoredNames'], 5)
        self.assertEqual(tree_bytes_and_times(self.lane_stores), before)
        old_model = self.actors / 'l2' / 'old' / 'old-model.l2asset'
        self.assertEqual((file_number(self.actors / 'l2' / 'old' / 'old-model-again.l2asset'), link_count(old_model)), (file_number(old_model), 2))
        self.assertFalse(Path(moved['pointer']).exists())

    def test_a_conversion_publishes_into_a_content_folder_the_move_emptied(self):
        self.simulate_a_cold_volume()
        self.reviewed_move()
        target = self.actors / 'converter' / ORPHAN_CONTENT_FOLDER
        (self.actors / 'converter' / '.work' / 'job').mkdir(parents=True)
        products = {'asset.l2asset': ORPHAN_ARCHIVE_PAYLOAD, 'asset.json': ORPHAN_MANIFEST_PAYLOAD}
        publish_content_folder(self.actors / 'converter' / '.work' / 'job', target, products)
        self.assertEqual({name: (target / name).read_bytes() for name in products}, products)

    def test_a_second_move_on_the_same_day_takes_the_next_history_folder(self):
        self.simulate_a_cold_volume()
        self.reviewed_move()
        write_file(self.actors / 'l2' / 'old' / 'later.bin', b'history written after the first move')
        second = self.reviewed_move()
        self.assertEqual((Path(second['coldFolder']).name, second['filesToMove']), ('history-2026-11-30-1', 1))

    def test_a_lane_in_use_refuses_the_move_before_any_copy(self):
        self.simulate_a_cold_volume()
        before = tree_bytes_and_times(self.lane_stores)
        with lane_sharing_lock(self.lane_stores / 'world' / 'work'):
            with self.assertRaisesRegex(LaneInUseError, 'lane world is in use'):
                self.reviewed_move()
        self.assertEqual((tree_bytes_and_times(self.lane_stores), self.cold_root.exists()), (before, False))

    def assert_a_reference_change_during_the_copy_removes_nothing(self, change_references, message):
        self.simulate_a_cold_volume()
        before = tree_bytes_and_times(self.lane_stores)
        cold_copies_of = cold_move_manifest.cold_copies_of
        reviewed_plan = self.reviewed_plan()

        def copy_then_change_the_references(cold_folder, files, pinned_sha256_by_source_file, require_before_next_window):
            copies = cold_copies_of(cold_folder, files, pinned_sha256_by_source_file, require_before_next_window)
            change_references()
            return copies

        with patch.object(cold_move_manifest, 'cold_copies_of', copy_then_change_the_references):
            with self.assertRaisesRegex(ColdArtifactsError, message + '.*; nothing was removed, and the copies made so far stay in '):
                self.reviewed_move(reviewed_plan=reviewed_plan)
        after = tree_bytes_and_times(self.lane_stores)
        self.assertEqual({relative: after[relative] for relative in before}, before)
        self.assertFalse((self.lane_checkout / 'artifacts' / 'cold-moves').exists())

    def test_a_new_seal_written_during_the_copy_removes_nothing(self):
        self.assert_a_reference_change_during_the_copy_removes_nothing(
            lambda: self.write_sealed_receipt('armor-mesh__b', 'l2/old/old-model.l2asset'),
            '^the catalog, seals or converter index of lane actors changed during the move')

    def test_a_lane_added_during_the_copy_removes_nothing(self):
        self.assert_a_reference_change_during_the_copy_removes_nothing(
            lambda: (self.lane_stores / 'data-ui' / 'work').mkdir(parents=True), '^the lane list changed during the move')

    def test_a_path_its_scripts_pin_stays_with_every_name_of_its_file_and_is_reported(self):
        self.simulate_a_cold_volume()
        write_file(self.lane_checkout / 'scripts' / 'pinned_input.py',
                   b"PINNED_INPUT = 'artifacts/lane-store/actors/l2/old/old-model.l2asset'\n")
        before = tree_bytes_and_times(self.lane_stores)
        report = plan_lane_history(self.lane_checkout)
        self.assertEqual((report['keptForRepositoryPins'], report['filesToMove']), (1, 3))
        self.reviewed_move()
        after = tree_bytes_and_times(self.lane_stores)
        self.assertEqual({name: after[name] for name in MOVED_NAMES[3:]}, {name: before[name] for name in MOVED_NAMES[3:]})

    def test_a_sha256_name_a_recipe_pins_keeps_its_file(self):
        write_file(self.lane_checkout / 'recipes' / 'pinned-old-model.json',
                   ('{"sha256": "' + sha256_hex(OLD_MODEL_PAYLOAD) + '", "folder": "' + ORPHAN_CONTENT_FOLDER + '"}').encode())
        report = plan_lane_history(self.lane_checkout)
        self.assertEqual((report['keptForRepositoryPins'], report['filesToMove']), (2, 3))

    def test_a_move_whose_catalogs_or_names_differ_from_the_reviewed_plan_moves_nothing(self):
        self.simulate_a_cold_volume()
        reviewed_plan = self.reviewed_plan()
        before = tree_bytes_and_times(self.lane_stores)
        for changed_plan, message in (({**reviewed_plan, 'servedCatalogSha256': '0' * 64}, '^the served catalog is .* not the reviewed'),
                                      ({**reviewed_plan, 'laneCatalogSha256s': {}}, '^the lane catalogs are .* not the reviewed'),
                                      ({**reviewed_plan, 'converterSha256': '0' * 64}, '^the converter identity is .* not the reviewed'),
                                      ({**reviewed_plan, 'approvedNamesSha256': '0' * 64}, '^the approved names file .* not the reviewed')):
            with self.subTest(message=message):
                with self.assertRaisesRegex(ColdArtifactsError, message):
                    self.reviewed_move(reviewed_plan=changed_plan)
        write_file(self.actors / 'l2' / 'old' / 'written-after-the-review.bin', b'history the review did not see')
        with self.assertRaisesRegex(ColdArtifactsError, '^1 names this move would take are not in the approved list'):
            self.reviewed_move(reviewed_plan=reviewed_plan)
        after = tree_bytes_and_times(self.lane_stores)
        self.assertEqual(({name: after[name] for name in before}, self.cold_root.exists()), (before, False))

    def move_with_misread_paths(self, misread_paths, reviewed_plan):
        sha256_of_file_from_disk = durable_cold_copies.sha256_of_file_from_disk

        def misread_as_zeros(path):
            return '0' * 64 if Path(path) in misread_paths else sha256_of_file_from_disk(path)

        with patch.object(durable_cold_copies, 'sha256_of_file_from_disk', side_effect=misread_as_zeros):
            return self.reviewed_move(reviewed_plan=reviewed_plan)

    def test_a_cold_copy_that_reads_back_with_other_bytes_keeps_only_the_groups_of_its_file_and_the_rest_move(self):
        self.simulate_a_cold_volume()
        reviewed_plan = self.reviewed_plan()
        before = tree_bytes_and_times(self.lane_stores)
        cold_copy = self.cold_root / 'autonomous-roadmap' / 'history-2026-11-30' / MOVED_NAMES[3]
        moved = self.move_with_misread_paths({cold_copy}, reviewed_plan)
        self.assertEqual(sorted(name for refusal in moved['refusedGroups'] for name in refusal['names']), sorted(MOVED_NAMES[3:]))
        self.assertIn('reads back from disk as 0', moved['refusedGroups'][0]['reason'])
        after = tree_bytes_and_times(self.lane_stores)
        self.assertEqual({name: after.get(name) for name in MOVED_NAMES}, {**{name: None for name in MOVED_NAMES[:3]},
                                                                           **{name: before[name] for name in MOVED_NAMES[3:]}})
        self.assertEqual(sorted(row[0] for row in json.loads(Path(moved['pointer']).read_bytes())['files']), sorted(MOVED_NAMES[:3]))

    def test_a_source_that_misreads_mid_run_keeps_its_content_folder_whole_and_the_rest_move(self):
        self.simulate_a_cold_volume()
        reviewed_plan = self.reviewed_plan()
        before = tree_bytes_and_times(self.lane_stores)
        moved = self.move_with_misread_paths({self.lane_stores / MOVED_NAMES[2]}, reviewed_plan)
        self.assertEqual([sorted(refusal['names']) for refusal in moved['refusedGroups']], [sorted(MOVED_NAMES[1:3])])
        self.assertIn('changed while it was copied or its cached pages differ from the disk', moved['refusedGroups'][0]['reason'])
        after = tree_bytes_and_times(self.lane_stores)
        self.assertEqual({name: after.get(name) for name in MOVED_NAMES},
                         {MOVED_NAMES[0]: None, MOVED_NAMES[1]: before[MOVED_NAMES[1]], MOVED_NAMES[2]: before[MOVED_NAMES[2]],
                          MOVED_NAMES[3]: None, MOVED_NAMES[4]: None})

    def test_a_rerun_resumes_the_unfinished_history_folder_reusing_only_copies_that_read_back_right(self):
        self.simulate_a_cold_volume()
        reviewed_plan = self.reviewed_plan()
        before = tree_bytes_and_times(self.lane_stores)
        cold_copies_of = cold_move_manifest.cold_copies_of

        def copy_then_stop(cold_folder, files, pinned_sha256_by_source_file, require_before_next_window):
            cold_copies_of(cold_folder, files, pinned_sha256_by_source_file, require_before_next_window)
            raise OSError('the run stopped after its copies')

        with patch.object(cold_move_manifest, 'cold_copies_of', copy_then_stop):
            with self.assertRaisesRegex(OSError, 'the run stopped after its copies'):
                self.reviewed_move(reviewed_plan=reviewed_plan)
        unfinished = self.cold_root / 'autonomous-roadmap' / 'history-2026-11-30'
        damaged_copy = unfinished / MOVED_NAMES[0]
        damaged_copy.write_bytes(b'X' + damaged_copy.read_bytes()[1:])
        self.assertEqual(tree_bytes_and_times(self.lane_stores), before)
        flushed_folders, flush_directory = [], durable_cold_copies.flush_directory

        def record_flush(folder):
            flushed_folders.append(Path(folder))
            flush_directory(folder)

        with patch.object(durable_cold_copies, 'flush_directory', record_flush):
            resumed = self.reviewed_move(reviewed_plan=reviewed_plan)
        self.assertEqual((resumed['coldFolder'], resumed['resumedColdFolder'], resumed['reusedColdCopies'], resumed['refusedGroups']),
                         (unfinished.as_posix(), True, 3, []))
        cold_copy_folders = {path.parent for path in unfinished.rglob('*') if path.is_file() and path.name != cold_move_manifest.COLD_MANIFEST_NAME}
        self.assertEqual(cold_copy_folders - set(flushed_folders), set())
        self.assertEqual(damaged_copy.read_bytes(), before[MOVED_NAMES[0]][0])
        self.assertEqual(tree_bytes_and_times(self.lane_stores), self.kept_tree(before))

    def test_a_restore_that_meets_a_destination_with_other_bytes_restores_nothing(self):
        self.simulate_a_cold_volume()
        moved = self.reviewed_move()
        write_file(self.actors / 'l2' / 'old' / 'old-model.l2asset', b'bytes another writer left')
        with self.assertRaisesRegex(ColdArtifactsError, '^1 manifest rows cannot be restored, so nothing was restored'):
            run_lane_history_restore(moved['pointer'])
        self.assertFalse((self.actors / 'converter' / ORPHAN_CONTENT_FOLDER).exists())
        self.assertTrue(Path(moved['pointer']).is_file())

    def test_a_served_store_without_a_catalog_and_the_main_checkout_are_refused(self):
        with self.assertRaisesRegex(ColdArtifactsError, 'the main checkout lane stores move only with the owner'):
            plan_lane_history(self.main_checkout)
        (self.served_root / 'catalog.json').unlink()
        with self.assertRaisesRegex(ColdArtifactsError, '^the served store has no catalog'):
            plan_lane_history(self.lane_checkout)

    def test_a_seal_that_does_not_match_its_receipt_is_refused(self):
        write_file(self.actors / 'work' / 'armor-mesh__a' / 'items' / 'complete.json', json_bytes({'receiptSha256': 'e' * 64}))
        with self.assertRaisesRegex(ColdArtifactsError, 'does not match its receipt'):
            plan_lane_history(self.lane_checkout)

    def test_a_junction_at_a_lane_l2_or_converter_root_or_inside_a_lane_store_is_refused_before_any_copy(self):
        self.simulate_a_cold_volume()
        for link, message in ((self.lane_stores / 'world' / 'l2', '^a junction or symlink inside a lane store is refused'),
                              (self.lane_stores / 'world' / 'converter', '^a junction or symlink inside a lane store is refused'),
                              (self.actors / 'l2' / 'old' / 'junction', 'a junction or symlink inside a cold artifacts folder is refused')):
            with self.subTest(link=link.relative_to(self.lane_stores).as_posix()):
                self.make_junction(link, 'junction-target-' + link.name)
                try:
                    with self.assertRaisesRegex(ValueError, message):
                        self.reviewed_move()
                    with self.assertRaisesRegex(ValueError, message):
                        plan_lane_history(self.lane_checkout)
                    self.assertFalse(self.cold_root.exists())
                finally:
                    os.rmdir(link)


class LaneHistoryWindowTests(LaneHistoryTestCase):
    def test_a_move_and_a_restore_inside_the_church_relay_disk_window_are_refused_and_a_plan_runs(self):
        self.simulate_a_cold_volume()
        schedule = schedule_inside_the_church_relay_disk_window(self)
        reviewed_plan = self.reviewed_plan()
        before = tree_bytes_and_times(self.lane_stores)
        with self.assertRaisesRegex(ColdMoveWindowRefusedError, 'lane history move on [A-Z]: is refused on DATABASE-PC: inside church livestream'):
            self.reviewed_move(reviewed_plan=reviewed_plan)
        self.assertEqual((tree_bytes_and_times(self.lane_stores), self.cold_root.exists()), (before, False))
        self.assertEqual(plan_lane_history(self.lane_checkout)['filesToMove'], 5)
        schedule.active_window = None
        moved = self.reviewed_move(reviewed_plan=reviewed_plan)
        schedule.active_window = {'reason': 'church livestream relay VM disk'}
        with self.assertRaisesRegex(ColdMoveWindowRefusedError, 'lane history restore on [A-Z]: is refused'):
            run_lane_history_restore(moved['pointer'])
        self.assertEqual((tree_bytes_and_times(self.lane_stores), Path(moved['pointer']).is_file()), (self.kept_tree(before), True))

    def test_a_move_stops_before_its_next_copy_when_a_window_starts_and_a_rerun_resumes_it(self):
        self.simulate_a_cold_volume()
        reviewed_plan = self.reviewed_plan()
        before = tree_bytes_and_times(self.lane_stores)
        window = window_after_the_first_cold_copy(self)
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'lane history move stopped before the window'):
            self.reviewed_move(reviewed_plan=reviewed_plan)
        unfinished = self.cold_root / 'autonomous-roadmap' / 'history-2026-11-30'
        self.assertEqual((len(window.calls_made), tree_bytes_and_times(self.lane_stores), (unfinished / 'cold-manifest.json').exists(),
                          (self.lane_checkout / 'artifacts' / 'cold-moves').exists()), (1, before, False, False))
        window.end()
        resumed = self.reviewed_move(reviewed_plan=reviewed_plan)
        self.assertEqual((resumed['coldFolder'], resumed['resumedColdFolder'], resumed['reusedColdCopies'], resumed['refusedGroups']),
                         (unfinished.as_posix(), True, 1, []))
        self.assertEqual(tree_bytes_and_times(self.lane_stores), self.kept_tree(before))

    def test_a_move_stopped_after_its_first_removed_group_is_finished_by_a_rerun_into_a_new_history_folder(self):
        self.simulate_a_cold_volume()
        reviewed_plan = self.reviewed_plan()
        before = tree_bytes_and_times(self.lane_stores)
        window = window_after_the_first_removed_group(self)
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'a re-run after the window moves the names still in place into a new cold folder'):
            self.reviewed_move(reviewed_plan=reviewed_plan)
        self.assertEqual(len(window.calls_made), 1)
        window.end()
        finished = self.reviewed_move(reviewed_plan=reviewed_plan)
        self.assertEqual((Path(finished['coldFolder']).name, finished['refusedGroups']), ('history-2026-11-30-1', []))
        self.assertEqual(tree_bytes_and_times(self.lane_stores), self.kept_tree(before))

    def test_a_restore_stopped_by_a_window_keeps_its_pointer_and_a_second_restore_finishes_and_reads_every_copy_back(self):
        self.simulate_a_cold_volume()
        before = tree_bytes_and_times(self.lane_stores)
        moved = self.reviewed_move()
        window = window_after_the_first_cold_copy(self)
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'lane history restore stopped before the window'):
            run_lane_history_restore(moved['pointer'])
        self.assertEqual((len(window.calls_made), Path(moved['pointer']).is_file()), (1, True))
        window.end()
        sha256_of_file_from_disk, read_back_names = durable_cold_copies.sha256_of_file_from_disk, []

        def record_reads(path):
            read_back_names.append(Path(path))
            return sha256_of_file_from_disk(path)

        with patch.object(durable_cold_copies, 'sha256_of_file_from_disk', side_effect=record_reads):
            run_lane_history_restore(moved['pointer'])
        rows = json.loads((self.cold_root / 'autonomous-roadmap' / 'history-2026-11-30' / 'cold-manifest.restored.json').read_bytes())['files']
        self.assertEqual({self.lane_stores / row[0] for row in rows if row[4] is None} - set(read_back_names), set())
        self.assertEqual((tree_bytes_and_times(self.lane_stores), Path(moved['pointer']).exists()), (before, False))

    def test_a_move_after_a_finished_restore_starts_a_new_history_folder_instead_of_resuming_the_restored_one(self):
        self.simulate_a_cold_volume()
        moved = self.reviewed_move()
        run_lane_history_restore(moved['pointer'])
        moved_again = self.reviewed_move()
        self.assertEqual((Path(moved_again['coldFolder']).name, moved_again['resumedColdFolder'], moved_again['reusedColdCopies']),
                         ('history-2026-11-30-1', False, 0))

    def test_a_restore_checks_the_window_before_its_first_pre_check_row(self):
        self.simulate_a_cold_volume()
        moved = self.reviewed_move()
        rows = json.loads(Path(moved['pointer']).read_bytes())['files']

        def stop_once_every_name_is_back():
            if all((self.lane_stores / row[0]).is_file() for row in rows):
                raise ColdMoveStoppedForWindowError('the window started')

        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'the window started'):
            run_cold_folder_restore(moved['pointer'], 'lane-history', stop_once_every_name_is_back)
        pre_check_hashes = []

        def window_already_started():
            raise ColdMoveStoppedForWindowError('the window started')

        with patch.object(cold_move_manifest, 'sha256_of_file', side_effect=pre_check_hashes.append):
            with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'the window started'):
                run_cold_folder_restore(moved['pointer'], 'lane-history', window_already_started)
        self.assertEqual(pre_check_hashes, [])

    def test_a_resumed_move_near_the_free_space_floor_counts_the_copies_already_on_the_cold_root(self):
        self.simulate_a_cold_volume()
        reviewed_plan = self.reviewed_plan()
        window = window_after_the_first_cold_copy(self)
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'lane history move stopped before the window'):
            self.reviewed_move(reviewed_plan=reviewed_plan)
        window.end()
        bytes_already_copied = Path(window.calls_made[0][1]).stat().st_size
        bytes_to_copy = plan_lane_history(self.lane_checkout)['bytesCopied']
        cold_root_with_free_bytes(self, self.cold_root, bytes_to_copy - bytes_already_copied + BATCH_MINIMUM_FREE_BYTES)
        free_space = plan_lane_history(self.lane_checkout, cold_root=self.cold_root)['freeSpace']
        self.assertEqual((free_space['bytesAlreadyOnColdRoot'], free_space['coldFloorRefusesTheMove']), (bytes_already_copied, False))
        resumed = self.reviewed_move(reviewed_plan=reviewed_plan)
        self.assertEqual((resumed['resumedColdFolder'], resumed['reusedColdCopies'], resumed['refusedGroups']), (True, 1, []))

    def test_a_move_onto_d_inside_a_window_is_refused_before_it_touches_d(self):
        reviewed_plan = self.reviewed_plan()
        schedule_inside_the_church_relay_disk_window(self)
        d_drive = d_drive_with_free_bytes(self, 1000 * GIBIBYTE)
        with self.assertRaisesRegex(ColdMoveWindowRefusedError, 'lane history move on D: is refused'):
            move_lane_history(self.lane_checkout, Path('D:/l2b-cold-test-root-never-written'), reviewed_plan, MOVE_DATE)
        self.assertEqual((d_drive.accesses, d_drive.writes), ([], []))

    def test_a_window_that_starts_while_the_move_surveys_stops_before_it_touches_d(self):
        reviewed_plan = self.reviewed_plan()
        d_drive = d_drive_with_free_bytes(self, 1000 * GIBIBYTE)
        window = WindowAfterTheFirstCall(self, lane_history_command, 'survey_lane_history')
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'lane history move stopped before the window'):
            move_lane_history(self.lane_checkout, Path('D:/l2b-cold-test-root-never-written'), reviewed_plan, MOVE_DATE)
        self.assertEqual((d_drive.accesses_from(window.window_start), d_drive.writes), ([], []))

    def test_a_window_that_starts_while_the_move_reports_its_survey_stops_before_it_looks_for_a_folder_to_resume_on_d(self):
        reviewed_plan = self.reviewed_plan()
        d_drive = d_drive_with_free_bytes(self, 1000 * GIBIBYTE)
        window = WindowAfterTheFirstCall(self, lane_history_command, 'history_report')
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'lane history move stopped before the window'):
            move_lane_history(self.lane_checkout, Path('D:/l2b-cold-test-root-never-written'), reviewed_plan, MOVE_DATE)
        self.assertEqual((len(window.calls_made), d_drive.accesses_from(window.window_start), d_drive.writes), (1, [], []))

    def test_d_is_a_cold_root_and_a_move_that_would_leave_it_under_its_free_space_floor_is_refused(self):
        d_cold_root = Path('D:/l2b-cold-test-root-never-written')
        reviewed_plan = self.reviewed_plan()
        needed_bytes = plan_lane_history(self.lane_checkout)['bytesCopied']
        d_drive = d_drive_with_free_bytes(self, needed_bytes + D_DRIVE_COLD_ROOT_FREE_BYTES_FLOOR - 1)
        free_space = plan_lane_history(self.lane_checkout, cold_root=d_cold_root)['freeSpace']
        self.assertEqual((free_space['coldFreeBytesFloor'], free_space['coldFloorRefusesTheMove']), (100 * GIBIBYTE, True))
        before = tree_bytes_and_times(self.lane_stores)
        with self.assertRaisesRegex(ColdArtifactsError, f'plus the floor of {100 * GIBIBYTE} exceed'):
            move_lane_history(self.lane_checkout, d_cold_root, reviewed_plan, MOVE_DATE)
        self.assertEqual((tree_bytes_and_times(self.lane_stores), d_drive.writes), (before, []))


class ConverterCacheHistoryTests(LaneHistoryTestCase):
    def setUp(self):
        super().setUp()
        self.world = self.lane_stores / 'world'
        self.converter = self.world / 'work' / 'static-mesh-converter'
        self.folders = {label: self.write_indexed_content_folder(label, identity) for label, identity in (
            ('current', {'converterSha256': implementation_hash(), 'umodelSha256': UMODEL_SHA256}), ('stale', STALE_IDENTITY_FIELDS), ('stale-in-a-receipt', STALE_IDENTITY_FIELDS),
            ('stale-linked-to-the-served-store', STALE_IDENTITY_FIELDS), ('unverified', STALE_IDENTITY_FIELDS))}
        self.write_sealed_receipt('tile__20_20', f'work/static-mesh-converter/{self.folders["stale-in-a-receipt"]}/model.glb', self.world)
        os.link(self.served_root / relative_resource(MODEL_VERSION_ONE_RECORD['archive']),
                self.converter / self.folders['stale-linked-to-the-served-store'] / 'archive-link.l2asset')
        write_file(self.world / 'l2' / 'catalog.json', WORLD_CATALOG_BYTES)
        os.link(self.converter / self.folders['stale'] / 'model.glb', self.world / 'l2' / 'old.glb')

    def write_indexed_content_folder(self, label, identity, identity_in_provenance=False):
        request = {'kind': 'model', 'object': label, 'package': 'fixture'}
        folder_name = sha256_hex(label.encode())
        model_payload = write_file(self.converter / folder_name / 'model.glb', payload_of('content of ' + label, CONTENT_FILE_BYTES)).read_bytes()
        provenance_identity = {'converterSha256': identity['converterSha256'], 'tool': {'sha256': identity['umodelSha256']}}
        write_file(self.converter / folder_name / 'provenance.json', json_bytes({'request': request, **(provenance_identity if identity_in_provenance else {})}))
        key = converter_index_key(request, identity['converterSha256'], identity['umodelSha256'], None)
        index_name = ('0' * 64 if label == 'unverified' else key) + '.json'
        write_file(self.converter / 'index' / index_name, json_bytes({'directory': folder_name, 'dependencies': {},
                                                                     'outputs': {'model.glb': sha256_hex(model_payload)},
                                                                     **({} if identity_in_provenance else identity)}))
        return folder_name

    def write_npcgrp_bound_content_folder(self, label):
        request = {'kind': 'model', 'object': label, 'package': 'fixture',
                   'sourceBinding': {'table': NPCGRP_TABLE_LAYOUT.name, 'sourceSha256': 'a' * 64, 'meshPath': ['npc', 0, 'mesh_name']}}
        bound_tables = {'decoderSha256': table_decoder_sources_sha256(), 'layouts': {NPCGRP_TABLE_LAYOUT.name: SYNTHETIC_NPCGRP_LAYOUT_IDENTITY}}
        folder_name = sha256_hex(label.encode())
        model_payload = write_file(self.converter / folder_name / 'model.glb', payload_of('content of ' + label, CONTENT_FILE_BYTES)).read_bytes()
        write_file(self.converter / folder_name / 'provenance.json', json_bytes({'request': request, 'boundTables': bound_tables}))
        key = converter_index_key(request, implementation_hash(), UMODEL_SHA256, bound_tables)
        write_file(self.converter / 'index' / (key + '.json'), json_bytes({'directory': folder_name, 'dependencies': {},
                                                                           'outputs': {'model.glb': sha256_hex(model_payload)},
                                                                           'converterSha256': implementation_hash(), 'umodelSha256': UMODEL_SHA256}))
        return folder_name

    def index_path_of(self, label):
        return next(path for path in (self.converter / 'index').iterdir() if json.loads(path.read_bytes())['directory'] == self.folders[label])

    def test_a_plan_counts_current_stale_and_unverified_folders_and_what_keeps_a_stale_folder(self):
        report = plan_lane_history(self.lane_checkout)
        self.assertEqual(report['converters']['world/work/static-mesh-converter'], {
            'indexRecords': 5, 'currentFolders': 1, 'staleFolders': 3, 'unverifiedFolders': 1, 'staleFoldersMoved': 1,
            'staleFoldersKeptByReceiptsOrCatalogs': 1, 'staleFoldersKeptByLinks': 1, 'staleFoldersKeptByPinMismatch': 0})
        self.assertEqual(report['converters']['actors/converter']['unverifiedFolders'], 1)
        self.assertEqual(report['converterIdentity']['converterSha256'], implementation_hash())
        provenance_bytes = (self.converter / self.folders['stale'] / 'provenance.json').stat().st_size
        index_bytes = self.index_path_of('stale').stat().st_size
        self.assertEqual(report['lanes']['world'], {
            'l2': {'files': 1, 'bytesFreed': CONTENT_FILE_BYTES, 'byFolder': {'.': CONTENT_FILE_BYTES}},
            'work/static-mesh-converter': {'files': 3, 'bytesFreed': provenance_bytes + index_bytes,
                                           'byFolder': {'<content folders>': provenance_bytes, 'index': index_bytes}}})

    def test_a_folder_whose_converter_identity_sits_in_its_provenance_is_stale_and_moves_even_when_that_identity_is_current(self):
        self.simulate_a_cold_volume()
        legacy = self.write_indexed_content_folder('identity in provenance', {'converterSha256': implementation_hash(), 'umodelSha256': UMODEL_SHA256},
                                                   identity_in_provenance=True)
        report = plan_lane_history(self.lane_checkout)['converters']['world/work/static-mesh-converter']
        self.assertEqual((report['currentFolders'], report['staleFolders'], report['staleFoldersMoved']), (1, 4, 2))
        self.reviewed_move()
        self.assertFalse((self.converter / legacy).exists())

    def test_a_move_takes_a_stale_folder_with_its_index_record_and_the_lane_names_linked_to_it_and_restores_them(self):
        self.simulate_a_cold_volume()
        stale_index_path = self.index_path_of('stale')
        before = tree_bytes_and_times(self.lane_stores)
        moved = self.reviewed_move()
        self.assertEqual({label: (self.converter / folder).exists() for label, folder in self.folders.items()},
                         {'current': True, 'stale': False, 'stale-in-a-receipt': True, 'stale-linked-to-the-served-store': True, 'unverified': True})
        self.assertEqual((stale_index_path.exists(), (self.world / 'l2' / 'old.glb').exists()), (False, False))
        run_lane_history_restore(moved['pointer'])
        self.assertEqual(tree_bytes_and_times(self.lane_stores), before)
        self.assertEqual(file_number(self.world / 'l2' / 'old.glb'), file_number(self.converter / self.folders['stale'] / 'model.glb'))

    def test_a_stale_folder_with_a_file_that_differs_from_its_index_pin_stays_whole_and_is_reported(self):
        self.simulate_a_cold_volume()
        flipped_model = self.converter / self.folders['stale'] / 'model.glb'
        flipped_bytes = bytearray(flipped_model.read_bytes())
        flipped_bytes[100] ^= 16
        flipped_model.write_bytes(bytes(flipped_bytes))
        stale_folder_before = tree_bytes_and_times(self.converter / self.folders['stale'])
        moved = self.reviewed_move()
        self.assertEqual((moved['filesRefusedForPinMismatch'], len(moved['pinMismatches']), moved['pinMismatches'][0]['sha256']),
                         (3, 1, sha256_hex(bytes(flipped_bytes))))
        self.assertEqual(moved['converters']['world/work/static-mesh-converter']['staleFoldersKeptByPinMismatch'], 1)
        self.assertEqual(tree_bytes_and_times(self.converter / self.folders['stale']), stale_folder_before)
        self.assertTrue(self.index_path_of('stale').is_file() and (self.world / 'l2' / 'old.glb').is_file())

    def test_a_content_folder_with_a_name_another_process_holds_open_stays_whole_and_the_move_reports_how_to_restore(self):
        self.simulate_a_cold_volume()
        stale_model = self.converter / self.folders['stale'] / 'model.glb'
        reviewed_plan = self.reviewed_plan()
        with open(stale_model, 'rb'):
            moved = self.reviewed_move(reviewed_plan=reviewed_plan)
        self.assertEqual([len(refusal['names']) for refusal in moved['refusedGroups']], [3])
        self.assertIn('model.glb cannot be opened for deletion', moved['refusedGroups'][0]['reason'])
        self.assertEqual(moved['restoreCommand'], f'python -B scripts/native_store/move_unreferenced_lane_history.py --restore {moved["pointer"]}')
        self.assertTrue(stale_model.is_file() and (self.converter / self.folders['stale'] / 'provenance.json').is_file()
                        and self.index_path_of('stale').is_file())
        self.assertFalse((self.world / 'l2' / 'old.glb').exists())
        restored = run_lane_history_restore(moved['pointer'])
        self.assertEqual((restored['relinkedToExistingNames'], file_number(self.world / 'l2' / 'old.glb')), (1, file_number(stale_model)))
        self.assertFalse(Path(moved['pointer']).exists())

    def test_moving_linked_stale_folders_takes_a_folder_whose_files_have_names_elsewhere_and_keeps_those_names(self):
        self.simulate_a_cold_volume()
        served_archive = self.served_root / relative_resource(MODEL_VERSION_ONE_RECORD['archive'])
        served_bytes = served_archive.read_bytes()
        plan = plan_lane_history(self.lane_checkout, move_linked_stale_folders=True)
        self.assertEqual(plan['converters']['world/work/static-mesh-converter']['staleFoldersMoved'], 2)
        self.assertEqual(plan['bytesCopied'] - plan['bytesFreed'], len(served_bytes))
        before = tree_bytes_and_times(self.lane_stores)
        moved = self.reviewed_move(move_linked_stale_folders=True)
        self.assertEqual({label: (self.converter / folder).exists() for label, folder in self.folders.items()},
                         {'current': True, 'stale': False, 'stale-in-a-receipt': True, 'stale-linked-to-the-served-store': False, 'unverified': True})
        self.assertEqual((served_archive.read_bytes(), link_count(served_archive), (self.actors / 'converter' / LINKED_CONTENT_FOLDER).is_dir()),
                         (served_bytes, 3, True))
        restored = run_lane_history_restore(moved['pointer'])
        self.assertEqual(tree_bytes_and_times(self.lane_stores), before)
        relinked = self.converter / self.folders['stale-linked-to-the-served-store'] / 'archive-link.l2asset'
        self.assertEqual((file_number(relinked), link_count(served_archive)), (file_number(served_archive), 4))

    def test_a_survey_without_a_bound_folder_reads_no_table_layout_schema(self):
        with (patch(TABLE_LAYOUT_IDENTITY_TARGET, side_effect=AssertionError('a layout identity was computed')),
              patch(SCHEMA_FILE_READ_TARGET, side_effect=AssertionError('a schema file was read'))):
            report = plan_lane_history(self.lane_checkout)
        self.assertEqual(report['converterIdentity']['tableLayoutSha256ByTable'], {})
        self.assertEqual(report['converters']['world/work/static-mesh-converter']['currentFolders'], 1)

    def test_a_plan_and_a_move_each_compute_the_layout_identity_of_a_bound_table_once_and_the_reviewed_plan_check_none(self):
        self.simulate_a_cold_volume()
        bound_folders = [self.write_npcgrp_bound_content_folder(label) for label in ('first npcgrp bound', 'second npcgrp bound')]
        with patch(TABLE_LAYOUT_IDENTITY_TARGET, return_value=SYNTHETIC_NPCGRP_LAYOUT_IDENTITY) as layout_identity:
            reviewed_plan = self.reviewed_plan()
            self.assertEqual([call.args[0] for call in layout_identity.call_args_list], [NPCGRP_TABLE_LAYOUT])
            layout_identity.reset_mock()
            moved = self.reviewed_move(reviewed_plan=reviewed_plan)
        self.assertEqual(layout_identity.call_count, 1)
        self.assertEqual(moved['converters']['world/work/static-mesh-converter']['currentFolders'], 3)
        self.assertTrue(all((self.converter / folder / 'model.glb').is_file() for folder in bound_folders))

    def test_the_reviewed_plan_check_computes_no_layout_identity(self):
        self.write_npcgrp_bound_content_folder('npcgrp bound')
        with patch(TABLE_LAYOUT_IDENTITY_TARGET, return_value=SYNTHETIC_NPCGRP_LAYOUT_IDENTITY):
            reviewed_plan = self.reviewed_plan()
            checkout, lane_stores_root = lane_history_command.require_history_checkout(self.lane_checkout)
            survey = lane_history_command.survey_lane_history(checkout, lane_stores_root, lane_history_command.lane_names_of(lane_stores_root))
        with (patch(TABLE_LAYOUT_IDENTITY_TARGET, side_effect=AssertionError('the reviewed plan check computed a layout identity')),
              patch(SCHEMA_FILE_READ_TARGET, side_effect=AssertionError('the reviewed plan check read a schema file'))):
            self.assertEqual(require_reviewed_plan(survey, reviewed_plan), 0)

    def test_a_plan_then_the_served_prune_counts_what_a_then_b_frees_and_a_lane_name_a_keeps_holds_its_served_twin(self):
        linked_served = write_file(self.served_root / 'models' / 'old-generation.bin', payload_of('old served generation', 3000))
        os.link(linked_served, self.world / 'l2' / 'old-served-name.bin')
        write_file(self.served_root / 'models' / 'lone-old-generation.bin', payload_of('lone old served generation', 2000))
        cold_roots_allowed_on_the_ssd_drive_of(self, self.cold_root)
        report = plan_lane_history(self.lane_checkout, with_served_prune=True, cold_root=self.cold_root)
        self.assertEqual((report['thenServedPrune']['bytesCopied'], report['thenServedPrune']['bytesFreed']),
                         (report['bytesCopied'] + 5000, report['bytesFreed'] + 2000))
        free_space = report['thenServedPrune']['freeSpace']
        self.assertEqual(free_space['hotFreeBytesAfter'] - free_space['hotFreeBytes'], report['thenServedPrune']['bytesFreed'])


if __name__ == '__main__':
    unittest.main()
