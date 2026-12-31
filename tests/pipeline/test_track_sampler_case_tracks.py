import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPOSITORY_ROOT / 'scripts'))

from actors.pinned_answer_files import PinnedAnswerFileError
from actors.track_sampler_case_tracks import TRACK_SAMPLER_FIXTURE_FOLDER, pinned_fixture_documents, write_track_sampler_case_tracks
from reference_client_guard import require_reference_client

REFERENCE_CLIENT = Path('E:/Lineage2-client')


class TrackSamplerCaseTrackFixtureTests(unittest.TestCase):
    def test_pinned_fixture_documents_refuse_a_changed_sampler_case_file(self):
        with tempfile.TemporaryDirectory() as folder:
            copy = Path(folder) / 'fixture'
            shutil.copytree(REPOSITORY_ROOT / TRACK_SAMPLER_FIXTURE_FOLDER, copy)
            cases = json.loads((copy / 'sampler-cases.json').read_bytes())
            cases['cases'][0]['time'] = 0.125
            (copy / 'sampler-cases.json').write_text(json.dumps(cases), encoding='utf-8')
            with self.assertRaisesRegex(PinnedAnswerFileError, 'not the pinned'):
                pinned_fixture_documents(copy)

    def test_committed_case_tracks_hold_the_54_cases_over_6_tracks_with_glTF_rotation_order(self):
        document = json.loads((REPOSITORY_ROOT / TRACK_SAMPLER_FIXTURE_FOLDER / 'case-tracks.json').read_bytes())
        self.assertEqual(len(document['cases']), 54)
        self.assertEqual(len(document['tracks']), 6)
        sampler_cases = json.loads((REPOSITORY_ROOT / TRACK_SAMPLER_FIXTURE_FOLDER / 'sampler-cases.json').read_bytes())
        x, y, z, w = sampler_cases['cases'][0]['quatXYZW']
        self.assertEqual(document['cases'][0]['rotation'], [x, z, y, w])

    @unittest.skipUnless(REFERENCE_CLIENT.is_dir(), 'needs the reference client on E:')
    def test_committed_case_tracks_equal_the_tracks_decoded_from_the_reference_client(self):
        write_track_sampler_case_tracks(REPOSITORY_ROOT, require_reference_client(REFERENCE_CLIENT), check=True)


if __name__ == '__main__':
    unittest.main()
