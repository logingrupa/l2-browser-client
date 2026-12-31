from pathlib import Path
import hashlib
import json
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from native_assets_lib.animation import decode_tracks
from native_catalog.mesh_animation_evidence import TRACK_LAYOUT_RW14_LICENSEE_0_EVIDENCE, TRACK_LAYOUT_RW14_LICENSEE_31_EVIDENCE
from native_catalog.ue2 import FormatError, Package, animation_layout, stores_motion_skip_positions
from ue2_package_fixture import package_bytes

CONVERSION_CLIENT_ROOT = Path('E:/Lineage2-client')
RW14_FIXTURE_ROOT = ROOT / 'tests/fixtures/track-layout-rw14'
RW14_MANIFEST_SHA256 = 'c80a8f8cbc834a7a594aff52a91334ff133a47047383197b8ffb161d5ef9499f'
LAYOUT_JSON_SHA256_BEFORE_ROUND_3 = {
    28: 'd0fcc0beeaa2e59392f819043b73c4de25d2f938cd0f536481726cb38142f5ad',
    30: '0b9c016853880f1998e495f443aad9569dc6a0d44d7a28483b6bb526bf645b95',
}
RW14_CLAIMS_BY_LICENSEE_VERSION = {
    31: (TRACK_LAYOUT_RW14_LICENSEE_31_EVIDENCE, 'RW14-1', 'q1.json'),
    0: (TRACK_LAYOUT_RW14_LICENSEE_0_EVIDENCE, 'RW14-2', 'q2.json'),
}
FIXTURE_KEYS_COMPARED = 3


def pinned_rw14_manifest():
    manifest_bytes = (RW14_FIXTURE_ROOT / 'manifest.json').read_bytes()
    if hashlib.sha256(manifest_bytes).hexdigest() != RW14_MANIFEST_SHA256:
        raise AssertionError(f'{RW14_FIXTURE_ROOT / "manifest.json"} differs from the RW-14 delivery manifest')
    return json.loads(manifest_bytes)


def pinned_rw14_fixture(filename):
    fixture_bytes = (RW14_FIXTURE_ROOT / filename).read_bytes()
    if hashlib.sha256(fixture_bytes).hexdigest() != pinned_rw14_manifest()['files'][filename]:
        raise AssertionError(f'{RW14_FIXTURE_ROOT / filename} differs from the RW-14 delivery manifest')
    return json.loads(fixture_bytes)


def layout_json_sha256(licensee_version):
    layout = animation_layout({'version': 123, 'licenseeVersion': licensee_version})
    return hashlib.sha256(json.dumps(layout, sort_keys=True).encode('utf-8')).hexdigest()


def client_package(filename):
    path = CONVERSION_CLIENT_ROOT / 'animations' / filename
    return Package(path.read_bytes(), path.name)


class TrackLayoutEvidenceTests(unittest.TestCase):
    def test_the_28_and_30_layouts_are_unchanged_from_the_base_before_round_3(self):
        for licensee_version, expected_sha256 in LAYOUT_JSON_SHA256_BEFORE_ROUND_3.items():
            with self.subTest(licensee_version=licensee_version):
                self.assertEqual(layout_json_sha256(licensee_version), expected_sha256)
                self.assertNotIn('claim', animation_layout({'version': 123, 'licenseeVersion': licensee_version})['evidence'])

    def test_licensee_versions_31_and_0_cite_their_own_rw14_claim_and_the_pinned_manifest(self):
        manifest = pinned_rw14_manifest()
        for licensee_version, (evidence, claim, claim_file) in RW14_CLAIMS_BY_LICENSEE_VERSION.items():
            with self.subTest(licensee_version=licensee_version):
                layout = animation_layout({'version': 123, 'licenseeVersion': licensee_version})
                self.assertEqual(layout['evidence'], evidence)
                self.assertEqual((layout['evidence']['claim'], layout['evidence']['claimSha256'], layout['evidence']['manifestSha256']),
                                 (claim, manifest['files'][claim_file], RW14_MANIFEST_SHA256))
                self.assertIn('0x103fbe80', layout['evidence']['serializers'])
                self.assertIn('0x103fbce0', layout['evidence']['serializers'])
                self.assertIn('0x106e65c0', layout['evidence']['serializers'])

    def test_skip_positions_follow_the_cited_version_123_and_licensee_25_rule(self):
        for version, licensee_version, expected in ((123, 0, False), (123, 24, False), (123, 25, True), (123, 26, True),
                                                    (123, 31, True), (122, 31, False)):
            with self.subTest(version=version, licensee_version=licensee_version):
                self.assertEqual(stores_motion_skip_positions({'version': version, 'licenseeVersion': licensee_version}), expected)

    def test_licensee_versions_25_and_26_stay_refused_by_name_because_no_claim_covers_their_sequence_records(self):
        for licensee_version in (25, 26):
            with self.subTest(licensee_version=licensee_version):
                data = package_bytes([], [('Core', 'Class', 0, 'MeshAnimation')],
                                     [{'class': -1, 'name': 'synthetic_anim', 'body': lambda offset, index: bytes(1)}], licensee_version)
                package = Package(data, 'Synthetic.ukx')
                with self.assertRaisesRegex(FormatError, f'^animation-licensee-unsupported:123/{licensee_version}$'):
                    package.animation(package.exports[0])
                with self.assertRaisesRegex(FormatError, f'^animation-track-layout-unreviewed:123/{licensee_version}$'):
                    animation_layout(package.summary)


@unittest.skipUnless(CONVERSION_CLIENT_ROOT.is_dir(), 'needs the conversion client E:/Lineage2-client')
class ConversionClientTrackLayoutRw14Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fixture_keys = pinned_rw14_fixture('fixture-keys.json')
        cls.package_scan = pinned_rw14_fixture('package-scan.json')

    def test_the_two_rea_fixture_tracks_decode_to_the_same_first_keys_and_chunk_sha256(self):
        self.assertEqual(len(self.fixture_keys), 2)
        for fixture_name, case in self.fixture_keys.items():
            with self.subTest(fixture=fixture_name):
                animation_name, sequence_name = (part.strip() for part in fixture_name.split('/'))
                package = client_package(animation_name.split('.', 1)[0] + '.ukx')
                self.assertEqual([package.summary['version'], package.summary['licenseeVersion']], case['package'])
                item = next(item for item in package.exports if item['className'] == 'MeshAnimation' and item['object'] == animation_name)
                animation = package.animation(item)
                sequence_index = [sequence['name'] for sequence in animation['sequences']].index(sequence_name)
                sequence, motion = animation['sequences'][sequence_index], animation['motionMetadata'][sequence_index]
                self.assertEqual((motion['offset'], motion['bytes'], motion['sha256'], motion['trackTime']),
                                 (case['decodedOffset'], case['sizeBytes'], case['sha256'], case['trackTime']))
                self.assertEqual((sequence['numFrames'], sequence['rate']), (case['numFrames'], case['rate']))
                motion_chunk = decode_tracks(package, animation)[sequence_index]
                track = motion_chunk['tracks'][case['track']]
                self.assertEqual((len(motion_chunk['tracks']), animation['bones'][case['track']]['name'], len(track['times'])),
                                 (case['tracks'], case['bone'], case['keyCount']))
                decoded_keys = [{'time': track['times'][key], 'quatXYZW': list(track['rotations'][key]),
                                 'pos': list(track['translations'][key if len(track['translations']) > 1 else 0])}
                                for key in range(FIXTURE_KEYS_COMPARED)]
                self.assertEqual(decoded_keys, case['keys'][:FIXTURE_KEYS_COMPARED])

    def test_every_set_of_both_packages_decodes_its_tracks_to_the_rea_package_scan_totals(self):
        for filename, scan in self.package_scan.items():
            with self.subTest(package=filename):
                package = client_package(filename)
                self.assertEqual((package.source_hash, package.summary['version'], package.summary['licenseeVersion']),
                                 (scan['sha256'], scan['version'], scan['licensee']))
                animations = [package.animation(item) for item in package.exports if item['className'] == 'MeshAnimation']
                motion_chunks = [chunk for animation in animations for chunk in decode_tracks(package, animation)]
                self.assertEqual((len(animations), sum(len(animation['sequences']) for animation in animations), len(motion_chunks),
                                  sum(len(chunk['tracks']) for chunk in motion_chunks),
                                  sum(len(track['rotations']) for chunk in motion_chunks for track in chunk['tracks'])),
                                 (scan['animationObjects'], scan['sequences'], scan['sequences'], scan['tracks'], scan['rotationKeys']))


if __name__ == '__main__':
    unittest.main()
