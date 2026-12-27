import json
from pathlib import Path
import shutil
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from native_store import cold_root_relocation_survey as relocation_survey, durable_cold_copies, relocate_cold_root as relocation_command
from native_store.cold_file_moves import ColdArtifactsError
from native_store.cold_move_manifest import RELOCATED_FILES_LISTING_NAME
from native_store.cold_move_schedule import ColdMoveStoppedForWindowError
from native_store.relocate_cold_root import planned_relocation, relocate_cold_root
from support.cold_move_windows import FakeColdMoveSchedule, WindowAfterTheFirstCall
from support.cold_root_relocation_fixture import HISTORY_FOLDER, LISTED_FOLDER, ColdRootRelocationFixture, interrupted_removal_of
from support.shared_lane_fixture import write_file

EMPTY_FOLDER = 'native-parity/Empty/inner'


class RelocateUnlistedFolderTests(ColdRootRelocationFixture):
    def test_a_folder_that_could_be_an_unfinished_cold_move_is_refused_by_the_plan_and_the_run_until_it_is_named(self):
        for relocation in (planned_relocation, relocate_cold_root):
            with self.subTest(relocation=relocation.__name__):
                with self.assertRaisesRegex(ColdArtifactsError, f'An unfinished cold move looks like this: .*--folder-without-manifest {LISTED_FOLDER} only when'):
                    relocation(self.source_root, self.target_root, [self.pointer])
        self.assertEqual((self.target_root.exists(), self.pointer.read_bytes()), (False, self.pointer_bytes))
        report = relocate_cold_root(self.source_root, self.target_root, [self.pointer], [LISTED_FOLDER.upper().replace('/', '\\')])
        self.assertEqual([result['state'] for result in report['results']], ['relocated', 'relocated'])

    def test_a_folder_an_earlier_relocation_listed_needs_no_naming(self):
        self.relocate()
        moved_again = planned_relocation(self.target_root, self.root / 'second-ssd-cold', [self.pointer])
        self.assertEqual([(folder['folder'], folder['state'], folder['problemCount']) for folder in moved_again['folders']],
                         [(HISTORY_FOLDER, 'to copy', 0), (LISTED_FOLDER, 'to copy', 0)])

    def test_a_named_folder_that_is_no_folder_level_path_that_a_pointer_names_or_that_never_existed_is_refused(self):
        for name, message in (('main-checkout', 'is not a <checkout>/<folder>'), ('C:/main-checkout', 'is not a <checkout>/<folder>'),
                              ('main-checkout/..', 'is not a <checkout>/<folder>'),
                              (HISTORY_FOLDER, 'is named by --folder-without-manifest and by the pointer'),
                              ('main-checkout/never-there', 'never-there is missing and .*relocated-files.json does not name a finished relocation')):
            with self.subTest(name=name):
                with self.assertRaisesRegex(ColdArtifactsError, message):
                    relocate_cold_root(self.source_root, self.target_root, [self.pointer], [LISTED_FOLDER, name])
        self.assertFalse(self.target_root.exists())

    def test_the_same_command_reports_a_finished_named_folder_and_refuses_one_that_lost_a_copy(self):
        self.relocate()
        self.assertEqual([result['state'] for result in self.relocate()['results']], ['relocated', 'relocated'])
        (self.target_root / LISTED_FOLDER / 'native-parity/run.log').unlink()
        with self.assertRaisesRegex(ColdArtifactsError, 'run.log is missing or has another size'):
            self.relocate()

    def test_a_pending_removal_recreates_an_empty_folder_the_target_lost_before_it_removes_the_source_one(self):
        (self.source_root / LISTED_FOLDER / EMPTY_FOLDER).mkdir(parents=True)
        with interrupted_removal_of(self.source_root / LISTED_FOLDER):
            with self.assertRaises(OSError):
                self.relocate()
        shutil.rmtree(self.target_root / LISTED_FOLDER / 'native-parity/Empty')
        self.assertEqual([result['state'] for result in self.relocate()['results']], ['relocated', 'relocated'])
        self.assertEqual(((self.target_root / LISTED_FOLDER / EMPTY_FOLDER).is_dir(), self.source_root.exists()), (True, False))

    def test_a_listing_whose_empty_directories_are_missing_or_no_list_of_names_is_refused(self):
        with interrupted_removal_of(self.source_root / LISTED_FOLDER):
            with self.assertRaises(OSError):
                self.relocate()
        listing_path = self.target_root / LISTED_FOLDER / RELOCATED_FILES_LISTING_NAME
        listing = json.loads(listing_path.read_bytes())
        for empty_directories in (None, 'native-parity', [1]):
            with self.subTest(empty_directories=empty_directories):
                listing_path.write_bytes(json.dumps({**listing, 'emptyDirectories': empty_directories}).encode())
                with self.assertRaisesRegex(ColdArtifactsError, 'is not a relocated files listing'):
                    self.relocate()
        self.assertTrue((self.source_root / LISTED_FOLDER / 'native-parity/run.log').is_file())

    def test_a_target_file_in_place_of_an_empty_folder_or_its_parent_is_a_problem_of_the_plan(self):
        (self.source_root / LISTED_FOLDER / EMPTY_FOLDER).mkdir(parents=True)
        window = WindowAfterTheFirstCall(self, relocation_command, 'recreated_empty_directories')
        with self.assertRaises(ColdMoveStoppedForWindowError):
            relocate_cold_root(self.source_root, self.target_root, [self.pointer], [LISTED_FOLDER])
        window.end()
        FakeColdMoveSchedule(self)
        write_file(self.target_root / LISTED_FOLDER / 'relocation-in-progress.json',
                   json.dumps({'sourceFolder': (self.source_root / LISTED_FOLDER).as_posix()}).encode())
        for relative in (EMPTY_FOLDER, 'native-parity/EMPTY'):
            with self.subTest(relative=relative):
                stray = write_file(self.target_root / LISTED_FOLDER / relative, b'stray')
                problems = self.plan()['folders'][1]['problems']
                self.assertEqual((len(problems), 'is a file where the relocation recreates an empty folder' in problems[0]), (1, True))
                stray.unlink()
                shutil.rmtree(self.target_root / LISTED_FOLDER / 'native-parity/Empty', ignore_errors=True)

    def test_empty_folders_count_against_the_floor_and_every_new_level_is_flushed(self):
        bytes_without_empty_folders = self.plan()['bytesToCopy']
        (self.source_root / LISTED_FOLDER / EMPTY_FOLDER).mkdir(parents=True)
        self.assertEqual(self.plan()['bytesToCopy'] - bytes_without_empty_folders,
                         len(EMPTY_FOLDER) + relocation_survey.LISTING_BYTES_PER_NAME_BEYOND_ITS_TEXT)
        flushed, flush_directory = [], durable_cold_copies.flush_directory

        def record_flush(folder):
            flushed.append(Path(folder))
            flush_directory(folder)

        folder = relocation_survey.RelocatedFolder(LISTED_FOLDER, self.source_root / LISTED_FOLDER, self.target_root / LISTED_FOLDER)
        folder.empty_directories = [EMPTY_FOLDER]
        with patch.object(durable_cold_copies, 'flush_directory', side_effect=record_flush):
            relocation_command.recreated_empty_directories(folder, lambda: None)
        self.assertEqual(flushed, [folder.target_folder / 'native-parity/Empty', folder.target_folder / 'native-parity', folder.target_folder])


if __name__ == '__main__':
    unittest.main()
