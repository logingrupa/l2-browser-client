import contextlib
import hashlib
import io
import json
import os
import re
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from native_store import hard_link_name_limit, relink_shared_store_copies as relinking_command
from native_store.examined_file_record import write_examined_file_record
from native_store.file_identity import file_identity
from native_store.hard_link_name_limit import file_id_text
from native_store.identical_file_sharing import IdenticalFileSharingError
from native_store.relink_shared_store_copies import relink_shared_store_copies
from support.shared_lane_fixture import SHARED_FILE_BYTES, file_number, hold_file_open_without_sharing, link_count, payload_of, write_file

ARCHIVE = payload_of('archive')
OTHER = payload_of('other')
ARCHIVE_RELATIVE = 'a' * 64 + '/model.glb'


class SharedStoreCopyRelinkingTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.project = Path(temporary_directory.name).resolve() / 'project'
        self.shared_root = self.project / 'public' / 'l2'
        self.lane_stores_root = self.project / 'artifacts' / 'lane-store'
        self.shared_root.mkdir(parents=True)

    def write_lane_store_file(self, lane_name, relative, payload):
        return write_file(self.lane_stores_root / lane_name / 'l2' / relative, payload)

    def write_shared_store_file(self, relative, payload):
        return write_file(self.shared_root / relative, payload)

    def relink(self, plan_only=False):
        lane_names = sorted(entry.name for entry in os.scandir(self.lane_stores_root) if entry.is_dir())
        return relink_shared_store_copies(self.shared_root, self.lane_stores_root, lane_names, plan_only)

    def test_a_shared_copy_becomes_a_name_of_its_lane_file_after_a_plan_that_changes_nothing_and_a_second_run_hashes_nothing(self):
        lane_file = self.write_lane_store_file('actors', ARCHIVE_RELATIVE, ARCHIVE)
        shared_file = self.write_shared_store_file(ARCHIVE_RELATIVE, ARCHIVE)
        identities_before = (file_identity(lane_file), file_identity(shared_file))
        plan = self.relink(plan_only=True)
        self.assertEqual((file_identity(lane_file), file_identity(shared_file)), identities_before)
        run = self.relink()
        self.assertEqual({key: value for key, value in plan.items() if key != 'planOnly'}, {key: value for key, value in run.items() if key != 'planOnly'})
        self.assertEqual((run['relinkedNames'], run['freedBytes'], run['relinkedBytesByLane'], run['freedBytesByFileType'], run['filesHashed']),
                         (1, SHARED_FILE_BYTES, {'actors': SHARED_FILE_BYTES}, {'.glb': SHARED_FILE_BYTES}, 2))
        self.assertEqual((file_number(shared_file), link_count(lane_file), shared_file.read_bytes()), (file_number(lane_file), 2, ARCHIVE))
        second_run = self.relink()
        self.assertEqual((second_run['namesAlreadyOneFile'], second_run['filesHashed'], second_run['relinkedNames']), (1, 0, 0))

    def test_a_plan_and_a_run_list_the_lane_files_near_the_name_limit_with_the_names_they_hold_after_the_run(self):
        lane_file = self.write_lane_store_file('actors', ARCHIVE_RELATIVE, ARCHIVE)
        self.write_shared_store_file(ARCHIVE_RELATIVE, ARCHIVE)
        with patch.object(hard_link_name_limit, 'NAMES_NEAR_THE_NAME_LIMIT', 2):
            plan = self.relink(plan_only=True)
            run = self.relink()
        lane_status = os.stat(lane_file)
        expected = [{'fileId': file_id_text(lane_status.st_dev, lane_status.st_ino), 'names': 2, 'firstName': 'actors/l2/' + ARCHIVE_RELATIVE}]
        self.assertEqual((plan['filesNearTheNameLimit'], run['filesNearTheNameLimit']), (expected, expected))

    def test_copies_with_other_bytes_or_another_size_stay_apart_and_unpaired_or_small_files_are_not_examined(self):
        for relative, lane_payload, shared_payload in (('models/other-bytes.bin', ARCHIVE, OTHER), ('models/other-size.bin', ARCHIVE, ARCHIVE + b'x'),
                                                       ('models/small.bin', ARCHIVE[:-1], ARCHIVE[:-1])):
            self.write_lane_store_file('actors', relative, lane_payload)
            self.write_shared_store_file(relative, shared_payload)
        self.write_lane_store_file('actors', 'models/lane-only.bin', ARCHIVE)
        self.write_shared_store_file('models/shared-only.bin', ARCHIVE)
        report = self.relink()
        self.assertEqual((report['pairedNames'], report['filesSkippedByRule'], report['relinkedNames'], report['freedBytes']),
                         (2, {'differs-in-bytes': 1, 'differs-in-size': 1}, 0, 0))
        self.assertEqual({path.name: link_count(path) for path in self.shared_root.rglob('*') if path.is_file()},
                         {'other-bytes.bin': 1, 'other-size.bin': 1, 'small.bin': 1, 'shared-only.bin': 1})

    def test_a_store_path_held_by_two_lanes_links_to_the_first_lane_in_name_order(self):
        actors_file = self.write_lane_store_file('actors', ARCHIVE_RELATIVE, ARCHIVE)
        self.write_lane_store_file('world', ARCHIVE_RELATIVE, ARCHIVE)
        shared_file = self.write_shared_store_file(ARCHIVE_RELATIVE, ARCHIVE)
        report = self.relink()
        self.assertEqual((report['pairedNames'], report['relinkedBytesByLane']), (1, {'actors': SHARED_FILE_BYTES}))
        self.assertEqual(file_number(shared_file), file_number(actors_file))

    def test_a_lane_file_recorded_by_the_lane_sharing_run_is_not_hashed_again(self):
        lane_file = self.write_lane_store_file('actors', ARCHIVE_RELATIVE, ARCHIVE)
        self.write_shared_store_file(ARCHIVE_RELATIVE, ARCHIVE)
        write_examined_file_record(self.lane_stores_root / 'actors', {file_identity(lane_file): hashlib.sha256(ARCHIVE).hexdigest()})
        self.assertEqual((self.relink()['filesHashed'], link_count(lane_file)), (1, 2))

    def test_a_lane_file_with_the_most_names_a_shared_file_may_hold_is_not_given_another(self):
        lane_file = self.write_lane_store_file('actors', ARCHIVE_RELATIVE, ARCHIVE)
        shared_file = self.write_shared_store_file(ARCHIVE_RELATIVE, ARCHIVE)
        with patch.object(relinking_command, 'MAXIMUM_NAMES_PER_SHARED_FILE', 1):
            report = self.relink()
        self.assertEqual((report['filesSkippedByRule'], link_count(lane_file), link_count(shared_file)), ({'at-the-name-limit': 1}, 1, 1))

    def test_shared_copies_whose_lane_file_holds_the_most_names_become_names_of_one_shared_file(self):
        relatives = [f'combat-audio/{index}{"b" * 63}/audio/hit.wav' for index in range(3)]
        lane_files = [self.write_lane_store_file('actors', relative, ARCHIVE) for relative in relatives]
        for lane_file in lane_files:
            for extra_name_index in range(2):
                os.link(lane_file, lane_file.with_name(f'extra-{extra_name_index}.wav'))
        shared_files = [self.write_shared_store_file(relative, ARCHIVE) for relative in relatives]
        with patch.object(relinking_command, 'MAXIMUM_NAMES_PER_SHARED_FILE', 3):
            plan = self.relink(plan_only=True)
            self.assertEqual([link_count(path) for path in shared_files], [1, 1, 1])
            report = self.relink()
        self.assertEqual({key: value for key, value in plan.items() if key != 'planOnly'}, {key: value for key, value in report.items() if key != 'planOnly'})
        self.assertEqual((report['namesLinkedWithinTheSharedStore'], report['relinkedNames'], report['freedBytes'], report['filesSkippedByRule']),
                         (2, 2, 2 * SHARED_FILE_BYTES, {'at-the-name-limit': 1}))
        self.assertEqual(({file_number(path) for path in shared_files} & {file_number(path) for path in lane_files}, len({file_number(path) for path in shared_files})),
                         (set(), 1))
        self.assertEqual({path.read_bytes() for path in shared_files}, {ARCHIVE})

    def test_the_second_pass_counts_the_names_the_kept_file_holds_now_and_never_passes_the_limit(self):
        relatives = [f'combat-audio/{index}{"c" * 63}/audio/hit.wav' for index in range(3)]
        for relative in relatives:
            lane_file = self.write_lane_store_file('actors', relative, ARCHIVE)
            for extra_name_index in range(2):
                os.link(lane_file, lane_file.with_name(f'extra-{extra_name_index}.wav'))
        shared_files = [self.write_shared_store_file(relative, ARCHIVE) for relative in relatives]
        replace_name_by_hard_link = relinking_command.replace_name_by_hard_link
        later_names = []

        def link_after_a_later_name_joins_the_kept_file(planned_link, temporary_links_folder):
            if not later_names:
                later_names.append(write_file(self.project / 'later' / 'name.wav', b''))
                later_names[0].unlink()
                os.link(planned_link.kept.path, later_names[0])
            return replace_name_by_hard_link(planned_link, temporary_links_folder)

        with (patch.object(relinking_command, 'MAXIMUM_NAMES_PER_SHARED_FILE', 3),
              patch.object(relinking_command, 'replace_name_by_hard_link', link_after_a_later_name_joins_the_kept_file)):
            plan = self.relink(plan_only=True)
            report = self.relink()
        self.assertEqual((plan['namesLinkedWithinTheSharedStore'], report['namesLinkedWithinTheSharedStore']), (2, 1))
        self.assertEqual(report['filesSkippedByRule'], {'at-the-name-limit': 2})
        self.assertLessEqual(max(link_count(path) for path in shared_files), 3)

    def test_the_first_pass_counts_a_name_the_lane_file_gained_after_the_survey(self):
        lane_file = self.write_lane_store_file('actors', ARCHIVE_RELATIVE, ARCHIVE)
        shared_file = self.write_shared_store_file(ARCHIVE_RELATIVE, ARCHIVE)
        copy_hasher = relinking_command.CopyHasher

        def hash_then_link_another_name_to_the_lane_file(*arguments):
            hasher = copy_hasher(*arguments)
            os.link(lane_file, lane_file.with_name('linked-by-a-union.glb'))
            return hasher

        with (patch.object(relinking_command, 'MAXIMUM_NAMES_PER_SHARED_FILE', 2),
              patch.object(relinking_command, 'CopyHasher', hash_then_link_another_name_to_the_lane_file)):
            report = self.relink()
        self.assertEqual((report['relinkedNames'], report['filesSkippedByRule'], link_count(lane_file), link_count(shared_file)),
                         (0, {'at-the-name-limit': 1}, 2, 1))

    def test_a_plan_counts_a_lane_file_removed_after_the_survey_as_changed_during_the_run(self):
        lane_file = self.write_lane_store_file('actors', ARCHIVE_RELATIVE, ARCHIVE)
        shared_file = self.write_shared_store_file(ARCHIVE_RELATIVE, ARCHIVE)
        copy_hasher = relinking_command.CopyHasher

        def hash_then_remove_the_lane_file(*arguments):
            hasher = copy_hasher(*arguments)
            lane_file.unlink()
            return hasher

        with patch.object(relinking_command, 'CopyHasher', hash_then_remove_the_lane_file):
            report = self.relink(plan_only=True)
        self.assertEqual((report['relinkedNames'], report['filesSkippedByRule'], shared_file.read_bytes()),
                         (0, {'changed-during-the-run': 1}, ARCHIVE))

    def test_a_shared_copy_open_in_another_process_is_skipped_and_kept(self):
        self.write_lane_store_file('actors', ARCHIVE_RELATIVE, ARCHIVE)
        shared_file = self.write_shared_store_file(ARCHIVE_RELATIVE, ARCHIVE)
        hold_file_open_without_sharing(self, shared_file)
        report = self.relink()
        self.assertEqual((report['filesSkippedByRule'], report['relinkedNames'], link_count(shared_file)),
                         ({'in-use-by-another-process': 1}, 0, 1))

    def test_a_junction_below_the_shared_store_root_is_refused_and_its_target_keeps_its_bytes(self):
        try:
            import _winapi
        except ImportError as error:
            self.skipTest(f'NTFS junctions unavailable: {error}')
        self.write_lane_store_file('actors', ARCHIVE_RELATIVE, ARCHIVE)
        outside_folder = self.project / 'outside'
        outside_file = write_file(outside_folder / 'model.glb', ARCHIVE)
        _winapi.CreateJunction(str(outside_folder), str(self.shared_root / ARCHIVE_RELATIVE.split('/')[0]))
        self.addCleanup(os.rmdir, self.shared_root / ARCHIVE_RELATIVE.split('/')[0])
        with self.assertRaisesRegex(IdenticalFileSharingError, '^a junction or symlink below the shared store root is refused: '):
            self.relink()
        self.assertEqual((link_count(outside_file), outside_file.read_bytes()), (1, ARCHIVE))

    def test_a_link_that_fails_with_an_unexpected_error_names_the_shared_file(self):
        self.write_lane_store_file('actors', ARCHIVE_RELATIVE, ARCHIVE)
        shared_file = self.write_shared_store_file(ARCHIVE_RELATIVE, ARCHIVE)
        with patch.object(relinking_command, 'replace_name_by_hard_link', side_effect=OSError(28, 'No space left on device')):
            with self.assertRaisesRegex(IdenticalFileSharingError, f'^{re.escape(str(shared_file))} was not replaced by a hard link of '):
                self.relink()
        self.assertEqual((link_count(shared_file), shared_file.read_bytes()), (1, ARCHIVE))

    def test_a_shared_store_root_that_is_not_public_l2_is_refused(self):
        with self.assertRaisesRegex(IdenticalFileSharingError, '^shared store root must be <project>/public/l2: '):
            relink_shared_store_copies(self.project / 'public' / 'other', self.lane_stores_root, [], True)

    def test_the_command_plans_at_below_normal_priority_and_prints_the_report(self):
        self.write_lane_store_file('actors', ARCHIVE_RELATIVE, ARCHIVE)
        shared_file = self.write_shared_store_file(ARCHIVE_RELATIVE, ARCHIVE)
        standard_output = io.StringIO()
        with (patch.object(relinking_command, 'run_at_below_normal_priority') as below_normal_priority,
              contextlib.redirect_stdout(standard_output)):
            exit_code = relinking_command.main([str(self.shared_root), str(self.lane_stores_root), '--plan'])
        report = json.loads(standard_output.getvalue())
        self.assertEqual((exit_code, below_normal_priority.call_count, report['planOnly'], report['relinkedNames'], link_count(shared_file)),
                         (0, 1, True, 1, 1))


if __name__ == '__main__':
    unittest.main()
