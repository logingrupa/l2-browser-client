import contextlib
from datetime import date
import io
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

from native_store import cold_move_manifest, hard_link_name_limit, move_unreferenced_served_files as served_prune_command
from native_store.cold_file_moves import D_DRIVE_COLD_ROOT_FREE_BYTES_FLOOR, ColdArtifactsError
from native_store.cold_move_schedule import ColdMoveStoppedForWindowError, ColdMoveWindowRefusedError
from native_store.hard_link_name_limit import TOO_MANY_LINKS_WINDOWS_ERROR
from support.cold_move_windows import WindowAfterTheFirstCall, cold_root_with_free_bytes
from native_store.move_unreferenced_served_files import move_unreferenced_served_files, plan_served_prune, run_served_prune_restore
from native_store.unit_ledger import BATCH_MINIMUM_FREE_BYTES
from native_store.verified_file_writes import sha256_hex
from support.cold_move_windows import (GIBIBYTE, FakeColdMoveSchedule, d_drive_with_free_bytes, schedule_inside_the_church_relay_disk_window,
                                       window_after_the_first_cold_copy, window_after_the_first_removed_group)
from support.cold_move_windows import cold_roots_allowed_on_the_ssd_drive_of
from support.second_volume_simulation import simulate_a_second_volume
from support.shared_lane_fixture import link_count, payload_of, write_file
from test_merge_lane_store import LaneStoreFixture

OLD_MODEL_PAYLOAD = payload_of('old served model generation', 4000)
OLD_TEXTURE_PAYLOAD = payload_of('old served texture generation', 2500)
PINNED_SOUND_PAYLOAD = payload_of('step sound a script names', 1500)
PAST_MODIFICATION_TIME_NS = 1_700_000_000 * 10 ** 9
PRUNE_DATE = date(2026, 12, 1)


def git(*arguments):
    subprocess.run(['git', '-c', 'user.name=prune-fixture', '-c', 'user.email=prune-fixture@example.invalid', *arguments],
                   check=True, capture_output=True)


def tree_bytes_and_times(folder):
    return {path.relative_to(folder).as_posix(): (path.read_bytes(), path.stat().st_mtime_ns)
            for path in sorted(folder.rglob('*')) if path.is_file() and 'interprocess-locks' not in path.relative_to(folder).parts}


class ServedStorePruneTests(unittest.TestCase):
    def setUp(self):
        self.fixture = LaneStoreFixture(self)
        self.temporary_root = self.fixture.temporary_root
        self.main_checkout = self.temporary_root / 'main-checkout'
        git('init', '--quiet', str(self.main_checkout))
        self.served_root = self.main_checkout / 'public' / 'l2'
        shutil.copytree(self.fixture.target_root, self.served_root)
        self.referenced_tree = tree_bytes_and_times(self.served_root)
        self.catalog_sha256 = sha256_hex((self.served_root / 'catalog.json').read_bytes())
        self.old_model = write_file(self.served_root / 'models' / 'old' / 'old-model.glb', OLD_MODEL_PAYLOAD)
        self.old_texture = write_file(self.served_root / 'textures-old.bin', OLD_TEXTURE_PAYLOAD)
        os.link(self.old_texture, write_file(self.temporary_root / 'lane-name' / 'placeholder.bin', b'x').parent / 'old-texture.bin')
        write_file(self.served_root / 'step-sounds' / 'step.wav', PINNED_SOUND_PAYLOAD)
        for path in (self.old_model, self.old_texture, self.served_root / 'step-sounds' / 'step.wav'):
            os.utime(path, ns=(PAST_MODIFICATION_TIME_NS, PAST_MODIFICATION_TIME_NS))
        self.script_checkout = self.temporary_root / 'script-checkout'
        write_file(self.script_checkout / 'scripts' / 'step_sounds.py', b"STEP_SOUNDS = 'public/l2/step-sounds'\nSTORE = 'public/l2'\n")
        self.cold_root = self.temporary_root / 'cold'
        FakeColdMoveSchedule(self)
        self.approved_names = self.temporary_root / 'approved' / 'served-names.tsv'

    def simulate_a_cold_volume(self):
        simulate_a_second_volume(self)
        cold_roots_allowed_on_the_ssd_drive_of(self, self.cold_root)

    def approved_names_sha256(self):
        return plan_served_prune(self.served_root, self.catalog_sha256, self.script_checkout, names_out=self.approved_names)['namesSha256']

    def move(self, expected_catalog_sha256=None, approved_names_sha256=None):
        return move_unreferenced_served_files(self.served_root, expected_catalog_sha256 or self.catalog_sha256, self.approved_names,
                                              approved_names_sha256 or self.approved_names_sha256(), self.cold_root, self.script_checkout,
                                              PRUNE_DATE)

    def test_a_plan_counts_the_unreferenced_files_keeps_script_pinned_ones_and_writes_nothing(self):
        before = tree_bytes_and_times(self.served_root)
        cold_roots_allowed_on_the_ssd_drive_of(self, self.cold_root)
        report = plan_served_prune(self.served_root, self.catalog_sha256, self.script_checkout, self.cold_root)
        self.assertEqual(tree_bytes_and_times(self.served_root), before)
        self.assertEqual((report['filesToMove'], report['bytesCopied'], report['bytesFreed'], report['keptForRepositoryPins']),
                         (2, len(OLD_MODEL_PAYLOAD) + len(OLD_TEXTURE_PAYLOAD), len(OLD_MODEL_PAYLOAD), 1))
        self.assertEqual(report['byFolder'], {'models': {'files': 1, 'bytesCopied': len(OLD_MODEL_PAYLOAD)},
                                              '.': {'files': 1, 'bytesCopied': len(OLD_TEXTURE_PAYLOAD)}})
        self.assertEqual(report['freeSpace']['hotFreeBytesAfter'] - report['freeSpace']['hotFreeBytes'], len(OLD_MODEL_PAYLOAD))

    def test_a_plan_refuses_a_movable_name_that_cold_folders_keep_for_themselves_and_writes_no_names_list(self):
        reserved = write_file(self.served_root / 'models' / 'old' / 'cold-manifest.json', b'an old served file')
        with self.assertRaisesRegex(ColdArtifactsError, 'carries the name cold-manifest.json that cold folders keep for their own files .1 such files.'):
            plan_served_prune(self.served_root, self.catalog_sha256, self.script_checkout, names_out=self.approved_names)
        self.assertEqual((self.approved_names.exists(), reserved.read_bytes()), (False, b'an old served file'))

    def test_another_catalog_or_a_store_that_is_not_the_main_checkout_public_l2_is_refused(self):
        with self.assertRaisesRegex(ColdArtifactsError, 'not the expected ' + '0' * 64 + '; nothing moves$'):
            plan_served_prune(self.served_root, '0' * 64, self.script_checkout)
        copied_store = self.main_checkout / 'public' / 'l2-copy'
        shutil.copytree(self.served_root, copied_store)
        with self.assertRaisesRegex(ColdArtifactsError, '^the served store is public/l2 of the main checkout'):
            plan_served_prune(copied_store, None, self.script_checkout)

    def test_a_prune_then_a_restore_gives_back_every_file_with_its_bytes_and_time_and_records_link_counts(self):
        self.simulate_a_cold_volume()
        before = tree_bytes_and_times(self.served_root)
        moved = self.move()
        self.assertEqual(tree_bytes_and_times(self.served_root), {**self.referenced_tree, 'step-sounds/step.wav': before['step-sounds/step.wav']})
        self.assertFalse((self.served_root / 'models' / 'old').exists())
        self.assertEqual(Path(moved['pointer']).parent, self.main_checkout / 'artifacts' / 'cold-moves')
        manifest = json.loads(Path(moved['pointer']).read_bytes())
        self.assertEqual((manifest['moveKind'], manifest['schemaVersion']), ('served-prune', 3))
        rows = manifest['files']
        self.assertEqual(sorted((row[0], row[1], row[2], row[5]) for row in rows),
                         [('models/old/old-model.glb', len(OLD_MODEL_PAYLOAD), sha256_hex(OLD_MODEL_PAYLOAD), 1),
                          ('textures-old.bin', len(OLD_TEXTURE_PAYLOAD), sha256_hex(OLD_TEXTURE_PAYLOAD), 2)])
        self.assertEqual(link_count(self.temporary_root / 'lane-name' / 'old-texture.bin'), 1)
        restored = run_served_prune_restore(moved['pointer'])
        self.assertEqual(tree_bytes_and_times(self.served_root), before)
        self.assertEqual((restored['relinkedToExistingNames'], link_count(self.old_texture)), (1, 2))

    def test_a_restore_whose_relink_is_refused_with_windows_error_1142_copies_that_name_with_its_bytes_and_time(self):
        def refuse_the_link_as_too_many_names(source_path, destination_path):
            raise OSError(None, 'too many names', str(destination_path), TOO_MANY_LINKS_WINDOWS_ERROR)

        self.simulate_a_cold_volume()
        before = tree_bytes_and_times(self.served_root)
        moved = self.move()
        with patch.object(hard_link_name_limit.os, 'link', refuse_the_link_as_too_many_names):
            restored = run_served_prune_restore(moved['pointer'])
        self.assertEqual(tree_bytes_and_times(self.served_root), before)
        self.assertEqual((restored['relinkedToExistingNames'], restored['copiedAtTheNameLimit'], link_count(self.old_texture)), (0, 1, 1))

    def test_a_catalog_that_changes_before_the_move_or_during_the_copy_removes_nothing(self):
        self.simulate_a_cold_volume()
        before = tree_bytes_and_times(self.served_root)
        with self.assertRaisesRegex(ColdArtifactsError, 'not the expected'):
            self.move('0' * 64)
        cold_copies_of = cold_move_manifest.cold_copies_of
        approved_names_sha256 = self.approved_names_sha256()

        def copy_then_publish_a_new_catalog(cold_folder, files, pinned_sha256_by_source_file, require_before_next_window):
            copies = cold_copies_of(cold_folder, files, pinned_sha256_by_source_file, require_before_next_window)
            catalog_path = self.served_root / 'catalog.json'
            catalog_path.write_bytes(catalog_path.read_bytes() + b'\n')
            return copies

        with patch.object(cold_move_manifest, 'cold_copies_of', copy_then_publish_a_new_catalog):
            with self.assertRaisesRegex(ColdArtifactsError, 'the served catalog changed during the prune; nothing was removed'):
                self.move(approved_names_sha256=approved_names_sha256)
        after = tree_bytes_and_times(self.served_root)
        self.assertEqual({relative: after[relative] for relative in before if relative != 'catalog.json'},
                         {relative: before[relative] for relative in before if relative != 'catalog.json'})
        self.assertFalse((self.main_checkout / 'artifacts' / 'cold-moves').exists())

    def test_a_recipe_pin_a_hash_named_file_that_differs_from_its_name_and_a_bundle_without_its_named_file_stay(self):
        material_payload = payload_of('material program', 900)
        write_file(self.served_root / 'native-materials' / f'material-program-{sha256_hex(material_payload)}.json', material_payload[:-1] + b'X')
        bundle_manifest = payload_of('bundle manifest', 700)
        bundle = self.served_root / 'maps' / sha256_hex(bundle_manifest)
        write_file(bundle / 'kind' / 'manifest.json', bundle_manifest[:-1] + b'Y')
        write_file(bundle / 'kind' / 'data.bin', b'bundle data')
        pinned_manifest = payload_of('recipe-pinned section manifest', 800)
        pinned_bundle = self.served_root / 'maps' / sha256_hex(pinned_manifest)
        write_file(pinned_bundle / 'map-section-runtime' / 'manifest.json', pinned_manifest)
        write_file(self.script_checkout / 'recipes' / 'section.json',
                   ('{"path": "public/l2/maps/' + sha256_hex(pinned_manifest) + '/map-section-runtime/manifest.json"}').encode())
        write_file(self.served_root / 'maps' / ('d' * 64) / 'native-tile-chunk-collision' / 'payload.bin', b'bundle without its named file')
        report = plan_served_prune(self.served_root, self.catalog_sha256, self.script_checkout)
        self.assertEqual((report['filesToMove'], report['keptForRepositoryPins'], report['filesRefusedForPinMismatch']), (3, 2, 3))
        self.assertEqual(sorted(mismatch['pinSha256'] for mismatch in report['pinMismatches']),
                         sorted([sha256_hex(material_payload), sha256_hex(bundle_manifest)]))

    def test_a_prune_whose_names_differ_from_the_approved_list_moves_nothing(self):
        self.simulate_a_cold_volume()
        approved_names_sha256 = self.approved_names_sha256()
        write_file(self.served_root / 'models' / 'old' / 'written-after-the-review.glb', b'not reviewed')
        before = tree_bytes_and_times(self.served_root)
        with self.assertRaisesRegex(ColdArtifactsError, '^1 names this move would take are not in the approved list'):
            self.move(approved_names_sha256=approved_names_sha256)
        self.assertEqual((tree_bytes_and_times(self.served_root), self.cold_root.exists()), (before, False))

    def test_a_prune_and_a_restore_inside_the_church_relay_disk_window_are_refused_and_a_plan_runs(self):
        self.simulate_a_cold_volume()
        schedule = schedule_inside_the_church_relay_disk_window(self)
        approved_names_sha256 = self.approved_names_sha256()
        before = tree_bytes_and_times(self.served_root)
        with self.assertRaisesRegex(ColdMoveWindowRefusedError, 'served store prune on [A-Z]: is refused on DATABASE-PC: inside church livestream'):
            self.move(approved_names_sha256=approved_names_sha256)
        self.assertEqual((tree_bytes_and_times(self.served_root), self.cold_root.exists()), (before, False))
        self.assertEqual(plan_served_prune(self.served_root, self.catalog_sha256, self.script_checkout)['filesToMove'], 2)
        schedule.active_window = None
        moved = self.move(approved_names_sha256=approved_names_sha256)
        schedule.active_window = {'reason': 'church livestream relay VM disk'}
        with self.assertRaisesRegex(ColdMoveWindowRefusedError, 'served store prune restore on [A-Z]: is refused'):
            run_served_prune_restore(moved['pointer'])
        self.assertEqual((self.old_model.exists(), Path(moved['pointer']).is_file()), (False, True))

    def test_a_prune_stops_before_its_next_copy_when_a_window_starts_and_a_rerun_resumes_it(self):
        self.simulate_a_cold_volume()
        approved_names_sha256 = self.approved_names_sha256()
        before = tree_bytes_and_times(self.served_root)
        window = window_after_the_first_cold_copy(self)
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'served store prune stopped before the window'):
            self.move(approved_names_sha256=approved_names_sha256)
        unfinished = self.cold_root / 'main-checkout' / 'served-2026-12-01'
        self.assertEqual((len(window.calls_made), tree_bytes_and_times(self.served_root), (unfinished / 'cold-manifest.json').exists()),
                         (1, before, False))
        window.end()
        resumed = self.move(approved_names_sha256=approved_names_sha256)
        self.assertEqual((resumed['coldFolder'], resumed['resumedColdFolder'], resumed['reusedColdCopies'], resumed['refusedGroups']),
                         (unfinished.as_posix(), True, 1, []))
        self.assertEqual((self.old_model.exists(), self.old_texture.exists()), (False, False))

    def test_a_prune_stopped_after_its_first_removed_group_is_finished_by_a_rerun_into_a_new_folder(self):
        self.simulate_a_cold_volume()
        approved_names_sha256 = self.approved_names_sha256()
        window = window_after_the_first_removed_group(self)
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'a re-run after the window moves the names still in place into a new cold folder'):
            self.move(approved_names_sha256=approved_names_sha256)
        self.assertEqual((len(window.calls_made), self.old_model.exists() != self.old_texture.exists()), (1, True))
        window.end()
        finished = self.move(approved_names_sha256=approved_names_sha256)
        self.assertEqual((Path(finished['coldFolder']).name, finished['refusedGroups']), ('served-2026-12-01-1', []))
        self.assertEqual((self.old_model.exists(), self.old_texture.exists()), (False, False))

    def test_a_restore_stopped_by_a_window_keeps_its_pointer_and_finishes_when_run_again(self):
        self.simulate_a_cold_volume()
        before = tree_bytes_and_times(self.served_root)
        moved = self.move()
        window = window_after_the_first_cold_copy(self)
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'served store prune restore stopped before the window'):
            run_served_prune_restore(moved['pointer'])
        self.assertEqual((len(window.calls_made), Path(moved['pointer']).is_file()), (1, True))
        window.end()
        run_served_prune_restore(moved['pointer'])
        self.assertEqual((tree_bytes_and_times(self.served_root), Path(moved['pointer']).exists()), (before, False))

    def test_a_prune_onto_d_inside_a_window_is_refused_before_it_touches_d(self):
        approved_names_sha256 = self.approved_names_sha256()
        schedule_inside_the_church_relay_disk_window(self)
        d_drive = d_drive_with_free_bytes(self, 1000 * GIBIBYTE)
        with self.assertRaisesRegex(ColdMoveWindowRefusedError, 'served store prune on D: is refused'):
            move_unreferenced_served_files(self.served_root, self.catalog_sha256, self.approved_names, approved_names_sha256, Path('D:/l2b-cold-test-root-never-written'),
                                           self.script_checkout, PRUNE_DATE)
        self.assertEqual((d_drive.accesses, d_drive.writes), ([], []))

    def test_a_window_that_starts_while_the_prune_surveys_stops_before_it_touches_d(self):
        approved_names_sha256 = self.approved_names_sha256()
        d_drive = d_drive_with_free_bytes(self, 1000 * GIBIBYTE)
        window = WindowAfterTheFirstCall(self, served_prune_command, 'survey_served_prune')
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'served store prune stopped before the window'):
            move_unreferenced_served_files(self.served_root, self.catalog_sha256, self.approved_names, approved_names_sha256, Path('D:/l2b-cold-test-root-never-written'),
                                           self.script_checkout, PRUNE_DATE)
        self.assertEqual((d_drive.accesses_from(window.window_start), d_drive.writes), ([], []))

    def test_a_resumed_prune_near_the_free_space_floor_counts_the_copies_already_on_the_cold_root(self):
        self.simulate_a_cold_volume()
        approved_names_sha256 = self.approved_names_sha256()
        window = window_after_the_first_cold_copy(self)
        with self.assertRaisesRegex(ColdMoveStoppedForWindowError, 'served store prune stopped before the window'):
            self.move(approved_names_sha256=approved_names_sha256)
        window.end()
        bytes_already_copied = Path(window.calls_made[0][1]).stat().st_size
        cold_root_with_free_bytes(self, self.cold_root, len(OLD_MODEL_PAYLOAD) + len(OLD_TEXTURE_PAYLOAD) - bytes_already_copied + BATCH_MINIMUM_FREE_BYTES)
        plan = plan_served_prune(self.served_root, self.catalog_sha256, self.script_checkout, self.cold_root)
        self.assertEqual((plan['freeSpace']['bytesAlreadyOnColdRoot'], plan['freeSpace']['coldFloorRefusesTheMove']), (bytes_already_copied, False))
        resumed = self.move(approved_names_sha256=approved_names_sha256)
        self.assertEqual((resumed['resumedColdFolder'], resumed['reusedColdCopies'], resumed['refusedGroups']), (True, 1, []))

    def test_d_is_a_cold_root_and_a_prune_that_would_leave_it_under_its_free_space_floor_is_refused(self):
        d_cold_root = Path('D:/l2b-cold-test-root-never-written')
        approved_names_sha256 = self.approved_names_sha256()
        needed_bytes = len(OLD_MODEL_PAYLOAD) + len(OLD_TEXTURE_PAYLOAD)
        d_drive = d_drive_with_free_bytes(self, needed_bytes + D_DRIVE_COLD_ROOT_FREE_BYTES_FLOOR - 1)
        free_space = plan_served_prune(self.served_root, self.catalog_sha256, self.script_checkout, d_cold_root)['freeSpace']
        self.assertEqual((free_space['coldFreeBytesFloor'], free_space['coldFloorRefusesTheMove']), (100 * GIBIBYTE, True))
        before = tree_bytes_and_times(self.served_root)
        with self.assertRaisesRegex(ColdArtifactsError, f'plus the floor of {100 * GIBIBYTE} exceed'):
            move_unreferenced_served_files(self.served_root, self.catalog_sha256, self.approved_names, approved_names_sha256, d_cold_root,
                                           self.script_checkout, PRUNE_DATE)
        self.assertEqual((tree_bytes_and_times(self.served_root), d_drive.writes), (before, []))

    def test_the_command_line_refuses_a_move_outside_the_main_checkout_before_any_store_is_opened(self):
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(ROOT)
        output, errors = io.StringIO(), io.StringIO()
        with (patch.object(served_prune_command, 'run_at_below_normal_priority'),
              patch.object(served_prune_command, 'move_unreferenced_served_files', side_effect=AssertionError('the prune must not run')),
              contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors)):
            exit_code = served_prune_command.main(['--target', str(self.temporary_root / 'missing-store'), '--cold-root', str(self.cold_root),
                                                   '--expected-catalog-sha256', self.catalog_sha256, '--approved-names', str(self.approved_names),
                                                   '--approved-names-sha256', '0' * 64])
        self.assertEqual((exit_code, output.getvalue()), (1, ''))
        self.assertIn('Served store prune refused: ', errors.getvalue())
        self.assertFalse((self.temporary_root / 'missing-store').exists() or self.cold_root.exists())


if __name__ == '__main__':
    unittest.main()
