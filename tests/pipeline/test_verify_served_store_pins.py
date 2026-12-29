import contextlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from native_store import verify_served_store_pins as pin_check_command
from native_store.verify_served_store_pins import served_store_pin_outcomes
from test_lane_catalog_writer import (MODEL_VERSION_ONE_ARCHIVE, MODEL_VERSION_ONE_BYTES, MODEL_VERSION_ONE_RECORD, MODEL_VERSION_THREE_ARCHIVE,
                                      MODEL_VERSION_THREE_BYTES, MODEL_VERSION_THREE_RECORD)
from test_publish_changed_units import stage_model


class ServedStorePinCheckTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.store_root = Path(temporary_directory.name).resolve() / 'public' / 'l2'
        stage_model(self.store_root, MODEL_VERSION_ONE_RECORD, MODEL_VERSION_ONE_ARCHIVE, MODEL_VERSION_ONE_BYTES)
        stage_model(self.store_root, MODEL_VERSION_THREE_RECORD, MODEL_VERSION_THREE_ARCHIVE, MODEL_VERSION_THREE_BYTES)

    def run_main(self):
        output = io.StringIO()
        with patch.object(pin_check_command, 'run_at_below_normal_priority'), contextlib.redirect_stdout(output):
            exit_code = pin_check_command.main([str(self.store_root)])
        return exit_code, [json.loads(line) for line in output.getvalue().splitlines()]

    def test_a_store_whose_pins_all_hold_reports_each_slice_verified_and_exits_zero(self):
        exit_code, outcomes = self.run_main()
        self.assertEqual((exit_code, [(outcome['slice'], outcome['records'], outcome['verifiedPinnedFiles'], outcome['refusedRecords'])
                                      for outcome in outcomes]), (0, [('models', 2, 2, [])]))

    def test_a_missing_pinned_file_lists_only_the_records_that_pin_it_and_exits_one(self):
        (self.store_root / MODEL_VERSION_THREE_ARCHIVE).unlink()
        (outcome,) = served_store_pin_outcomes(self.store_root)
        self.assertEqual([refused['id'] for refused in outcome['refusedRecords']], [MODEL_VERSION_THREE_RECORD['id']])
        self.assertRegex(outcome['refusedRecords'][0]['refusal'], f'pinned store file is missing from .*: {MODEL_VERSION_THREE_ARCHIVE}$')
        self.assertNotIn('verifiedPinnedFiles', outcome)
        self.assertEqual(self.run_main()[0], 1)


if __name__ == '__main__':
    unittest.main()
