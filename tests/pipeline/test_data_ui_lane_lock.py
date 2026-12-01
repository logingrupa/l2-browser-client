import contextlib
import io
from pathlib import Path
import sys
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'scripts' / 'data'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

import convert_tables
import convert_ui
import table_name_indexes
from actors import character_hair_recipe
from native_store.interprocess_lock import lane_batch_lock
from native_store.store_paths import lane_work_root
from test_lane_batch_lock import ANOTHER_RUN_HOLDER, LaneLockTestCase, lane_refusal_text


class UnlockedWriterLaneLockTests(LaneLockTestCase):
    def setUp(self):
        super().setUp()
        self.data_ui_work_root = lane_work_root(self.project_root, 'data-ui')
        self.no_work = mock.Mock(side_effect=AssertionError('work was done beside a held lane'))

    def run_main_beside_a_held_lane(self, work_root, main, arguments):
        standard_output, standard_error = io.StringIO(), io.StringIO()
        with lane_batch_lock(work_root), contextlib.redirect_stdout(standard_output), contextlib.redirect_stderr(standard_error):
            exit_code = main(arguments)
        return exit_code, standard_output.getvalue(), standard_error.getvalue()

    def data_ui_refusal(self, label):
        return (1, '', f'{label}: ' + lane_refusal_text('data-ui', ANOTHER_RUN_HOLDER, self.data_ui_work_root) + '\n')

    def test_the_ui_conversion_refuses_a_held_data_ui_lane_and_does_no_work(self):
        with mock.patch.multiple(convert_ui, REPOSITORY_ROOT=self.project_root, require_reference_client=mock.DEFAULT,
                                 require_batch_preflight=mock.DEFAULT, run_at_below_normal_priority=mock.DEFAULT,
                                 lane_coverage_refreshed_at_exit=self.no_work, convert_layout_step_from_client=self.no_work):
            outcome = self.run_main_beside_a_held_lane(self.data_ui_work_root, convert_ui.main,
                                                       ['--step', convert_ui.LAYOUT_STEP, '--client', 'client', '--window', 'StatusWnd'])
        self.assertEqual(outcome, self.data_ui_refusal('UI conversion failed'))

    def test_the_table_conversion_refuses_a_held_data_ui_lane_and_does_no_work(self):
        with mock.patch.multiple(convert_tables, REPOSITORY_ROOT=self.project_root, require_reference_client=mock.DEFAULT,
                                 require_batch_preflight=mock.DEFAULT, run_at_below_normal_priority=mock.DEFAULT, UnitLedger=mock.DEFAULT,
                                 interlude_descriptor_links=mock.DEFAULT, lane_coverage_refreshed_at_exit=self.no_work,
                                 convert_table_unit=self.no_work):
            outcome = self.run_main_beside_a_held_lane(self.data_ui_work_root, convert_tables.main, ['--client', 'client', '--table', 'armorgrp'])
        self.assertEqual(outcome, self.data_ui_refusal('Table conversion failed'))

    def test_the_table_name_indexes_refuse_a_held_data_ui_lane_and_do_no_work(self):
        with mock.patch.multiple(table_name_indexes, REPOSITORY_ROOT=self.project_root, UnitLedger=mock.DEFAULT,
                                 lane_coverage_refreshed_at_exit=self.no_work, write_table_name_index=self.no_work):
            outcome = self.run_main_beside_a_held_lane(self.data_ui_work_root, table_name_indexes.main,
                                                       ['--table', sorted(table_name_indexes.NAME_INDEX_SOURCES)[0]])
        self.assertEqual(outcome, self.data_ui_refusal('Table name index failed'))

    def test_the_character_hair_recipe_refuses_a_held_actors_lane_and_does_no_work(self):
        with mock.patch.multiple(character_hair_recipe, REPOSITORY_ROOT=self.project_root, require_reference_client=mock.DEFAULT,
                                 character_hair_parts_payload=self.no_work, write_character_hair_parts=self.no_work):
            outcome = self.run_main_beside_a_held_lane(self.actors_work_root, character_hair_recipe.main,
                                                       ['--verification-folder', 'verification', '--answer-folder', 'answers', '--client', 'client'])
        self.assertEqual(outcome, (1, '', 'Character hair recipe failed: '
                                   + lane_refusal_text('actors', ANOTHER_RUN_HOLDER, self.actors_work_root) + '\n'))


if __name__ == '__main__':
    unittest.main()
