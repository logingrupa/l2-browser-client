from pathlib import Path
import hashlib
import json
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from native_assets_lib.animation import add_animations, stored_attack_eff_frames
from native_catalog.mesh_animation_evidence import (ATTACK_EFF_FRAME_EVIDENCE, ATTACK_EFF_FRAME_FIELDS,
                                                    TRACK_LAYOUT_RW14_LICENSEE_0_EVIDENCE, TRACK_LAYOUT_RW14_LICENSEE_31_EVIDENCE)
from native_catalog.skeletal import SkeletalReader
from native_catalog.table_layouts.all_table_layouts import ALL_TABLE_LAYOUTS
from native_catalog.tables import CRYPTO_SOURCE, SCHEMA_ROOT, decode_table
from native_catalog.ue2 import FormatError, Package, animation_layout
from rigid_skin_gltf_fixture import RIGID_SKIN_REFERENCE_BONES, rigid_skin_gltf_document
from ue2_package_fixture import compact, package_bytes

CONVERSION_CLIENT_ROOT = Path('E:/Lineage2-client')
REA_ATTACK_FRAMES_PATH = ROOT / 'tests/fixtures/attack-projectile-rw10b/attack-frames.json'
REA_DELIVERY_MANIFEST_PATH = ROOT / 'tests/fixtures/attack-projectile-rw10b/manifest.json'
REA_ATTACK_FRAMES_MANIFEST_SHA256 = '4f9a50ce83deaf148b297e2b90d50b4b759be2a2391579774bbf6f1d560cf10d'
LINEAGE_EXTENSION_LICENSEE_VERSION = 28
RATE_ENDED_LICENSEE_VERSION = 0
RW14_LICENSEE_EVIDENCE = {0: TRACK_LAYOUT_RW14_LICENSEE_0_EVIDENCE, 31: TRACK_LAYOUT_RW14_LICENSEE_31_EVIDENCE}
RW14_PACKAGE_SEQUENCES = {
    'improved_model_npc_01.ukx': {'licenseeVersion': 0, 'sets': 16, 'sequences': 230,
                                  'sequenceListSha256': 'a754fa7d7a03a750806e99c309182d3e2222895e5346ea8bd068389ee879bc39'},
    'LineageMonsters3.ukx': {'licenseeVersion': 31, 'sets': 78, 'sequences': 757,
                             'sequenceListSha256': '54a022570c03e9a7310a15cef26fb98a21d58a594faea53e4025fd349b67380e'},
}
SEQUENCE_COUNTS_BY_LICENSEE_VERSION = {0: 230, 28: 4099, 30: 1777, 31: 757}
SEQUENCES_TRACK_DECODABLE_BEFORE_RW14 = 5876
SYNTHETIC_BONE_NAMES = ('root', 'head')
SYNTHETIC_SEQUENCES = (('atk01', 12, 3.5, 9.25), ('atkwait', 8, 0.0, 0.0))
SEQUENCE_ITEM_SOUND_FRAME = 4.75
SEQUENCE_INTEGERS_AFTER_OBJECT = (11, 12)
SEQUENCE_TRAILING_INTEGERS = (21, 22)
MOTION_CHUNK_HEADER = struct.pack('<4fiI', 0, 0, 0, 1, 0, 0)
EMPTY_MOTION_CHUNK_BODY = compact(0) + compact(0) + struct.pack('<I', 0) + compact(0) * 3


def rate_ended_sequence_bytes(index, name, frames):
    return (struct.pack('<f', 0.0) + compact(index[name]) + compact(0) + struct.pack('<ii', 0, frames) + compact(0)
            + struct.pack('<f', 30.0))


def lineage_extension_bytes(attack_eff_frame_start, attack_eff_frame_end, item_sound_frame):
    return (struct.pack('<fff', attack_eff_frame_start, attack_eff_frame_end, item_sound_frame)
            + compact(0) + struct.pack('<ii', *SEQUENCE_INTEGERS_AFTER_OBJECT)
            + bytes([0]) + compact(0) + compact(0) + struct.pack('<ii', *SEQUENCE_TRAILING_INTEGERS) + compact(0))


def sequence_record_bytes(index, sequence, stores_lineage_extension, item_sound_frame):
    name, frames, attack_eff_frame_start, attack_eff_frame_end = sequence
    record = rate_ended_sequence_bytes(index, name, frames)
    if not stores_lineage_extension:
        return record
    return record + lineage_extension_bytes(attack_eff_frame_start, attack_eff_frame_end, item_sound_frame)


def skip_offset_motion_bytes(offset, move_count):
    first_move_start = offset + 4 + len(compact(move_count)) + 4
    move_ends = [first_move_start + len(MOTION_CHUNK_HEADER) + move * (4 + len(MOTION_CHUNK_HEADER)) for move in range(move_count)]
    return (struct.pack('<i', move_ends[-1]) + compact(move_count)
            + b''.join(struct.pack('<i', move_end) + MOTION_CHUNK_HEADER for move_end in move_ends))


def plain_motion_bytes(move_count):
    return compact(move_count) + (MOTION_CHUNK_HEADER + EMPTY_MOTION_CHUNK_BODY) * move_count


def mesh_animation_body(sequences, motion_has_skip_offsets, records_store_lineage_extension, item_sound_frame):
    def body(offset, index):
        header = compact(index['None']) + struct.pack('<i', 0) + compact(len(SYNTHETIC_BONE_NAMES))
        header += b''.join(compact(index[name]) + struct.pack('<Ii', 0, 0) for name in SYNTHETIC_BONE_NAMES)
        motion = (skip_offset_motion_bytes(offset + len(header), len(sequences)) if motion_has_skip_offsets
                  else plain_motion_bytes(len(sequences)))
        records = b''.join(sequence_record_bytes(index, sequence, records_store_lineage_extension, item_sound_frame)
                           for sequence in sequences)
        return header + motion + compact(len(sequences)) + records
    return body


def synthetic_animation_package(sequences, licensee_version=LINEAGE_EXTENSION_LICENSEE_VERSION,
                                records_store_lineage_extension=None, item_sound_frame=SEQUENCE_ITEM_SOUND_FRAME):
    stores_lineage_extension = licensee_version != RATE_ENDED_LICENSEE_VERSION
    records_store_lineage_extension = stores_lineage_extension if records_store_lineage_extension is None else records_store_lineage_extension
    body = mesh_animation_body(sequences, stores_lineage_extension, records_store_lineage_extension, item_sound_frame)
    data = package_bytes([*SYNTHETIC_BONE_NAMES, *(sequence[0] for sequence in sequences)], [('Core', 'Class', 0, 'MeshAnimation')],
                         [{'class': -1, 'name': 'synthetic_anim', 'body': body}], licensee_version)
    package = Package(data, 'Synthetic.ukx')
    return package, package.exports[0]


def decoded_sequences_by_name(package, item):
    return {sequence['name']: sequence for sequence in package.animation(item)['sequences']}


class SyntheticSequenceAttackEffFrameTests(unittest.TestCase):
    def test_the_two_floats_after_the_rate_decode_as_attack_eff_frames_and_the_other_fields_stay(self):
        package, item = synthetic_animation_package(SYNTHETIC_SEQUENCES)
        sequences = decoded_sequences_by_name(package, item)
        attack = sequences['atk01']
        self.assertEqual((attack['numFrames'], attack['rate'], attack['attackEffFrameStart'], attack['attackEffFrameEnd']), (12, 30.0, 3.5, 9.25))
        self.assertEqual((sequences['atkwait']['attackEffFrameStart'], sequences['atkwait']['attackEffFrameEnd']), (0.0, 0.0))
        self.assertEqual(attack['lineageFields']['itemSoundFrame'], SEQUENCE_ITEM_SOUND_FRAME)
        self.assertEqual(attack['lineageFields']['integers'], [*SEQUENCE_INTEGERS_AFTER_OBJECT, *SEQUENCE_TRAILING_INTEGERS])
        self.assertEqual(bytes.fromhex(attack['lineageFields']['rawHex'])[:12], struct.pack('<fff', 3.5, 9.25, SEQUENCE_ITEM_SOUND_FRAME))

    def test_licensee_version_0_records_end_at_the_rate_and_hold_no_attack_eff_frames(self):
        package, item = synthetic_animation_package(SYNTHETIC_SEQUENCES, RATE_ENDED_LICENSEE_VERSION)
        animation = package.animation(item)
        self.assertEqual([(sequence['name'], sequence['numFrames'], sequence['rate']) for sequence in animation['sequences']],
                         [('atk01', 12, 30.0), ('atkwait', 8, 30.0)])
        for sequence in animation['sequences']:
            self.assertFalse(set(ATTACK_EFF_FRAME_FIELDS) & set(sequence))
            self.assertEqual(sequence['lineageFields'], {'uninterpretedFloat': 0.0})
        self.assertEqual([move['bytes'] for move in animation['motionMetadata']],
                         [len(MOTION_CHUNK_HEADER + EMPTY_MOTION_CHUNK_BODY)] * 2)

    def test_each_licensee_version_refuses_records_laid_out_for_the_other(self):
        for licensee_version, records_store_lineage_extension in ((RATE_ENDED_LICENSEE_VERSION, True),
                                                                  (LINEAGE_EXTENSION_LICENSEE_VERSION, False)):
            with self.subTest(licensee_version=licensee_version):
                package, item = synthetic_animation_package(SYNTHETIC_SEQUENCES, licensee_version, records_store_lineage_extension)
                with self.assertRaises(FormatError):
                    package.animation(item)

    def test_a_licensee_version_without_a_reviewed_record_layout_is_refused_by_name(self):
        package, item = synthetic_animation_package(SYNTHETIC_SEQUENCES, 26)
        with self.assertRaisesRegex(FormatError, 'animation-licensee-unsupported:123/26'):
            package.animation(item)

    def test_licensee_versions_31_and_0_decode_and_their_sidecar_cites_its_own_rw14_claim(self):
        for licensee_version, evidence in RW14_LICENSEE_EVIDENCE.items():
            with self.subTest(licensee_version=licensee_version):
                package, item = synthetic_animation_package(SYNTHETIC_SEQUENCES, licensee_version)
                sidecar = package.notification_sidecar()
                self.assertEqual([sequence['name'] for sequence in sidecar['animations'][0]['sequences']], ['atk01', 'atkwait'])
                self.assertEqual(sidecar['unsupported'], [])
                self.assertEqual(sidecar['nativeAnimationLayout'],
                                 {'packageVersion': 123, 'licenseeVersion': licensee_version, 'evidence': evidence})

    def test_a_non_finite_attack_eff_frame_is_refused(self):
        package, item = synthetic_animation_package((('atk01', 12, float('nan'), 9.25),))
        with self.assertRaisesRegex(FormatError, 'Non-finite attack effect frame'):
            package.animation(item)

    def test_a_non_finite_item_sound_frame_is_refused(self):
        package, item = synthetic_animation_package(SYNTHETIC_SEQUENCES, item_sound_frame=float('inf'))
        with self.assertRaisesRegex(FormatError, 'Non-finite item sound frame'):
            package.animation(item)

    def test_every_converted_clip_serves_both_values_next_to_the_rate_and_records_their_source(self):
        package, item = synthetic_animation_package(SYNTHETIC_SEQUENCES)
        track = {'rotations': [(0, 0, 0, 1)], 'translations': [(0, 0, 0)], 'times': []}
        motion = {'tracks': [track, track], 'boneIndices': [0, 1], 'rootTrack': {}}
        with tempfile.TemporaryDirectory() as directory:
            document, _ = rigid_skin_gltf_document(Path(directory))
            with patch('native_assets_lib.animation.decode_tracks', return_value=[motion, motion]):
                report = add_animations(document, package, item, RIGID_SKIN_REFERENCE_BONES)
        extras = {clip['name']: clip['extras'] for clip in document.data['animations']}
        self.assertEqual(extras['atk01'], {'nativeFrames': 12, 'nativeRate': 30.0, 'nativeDurationSeconds': 12 / 30,
                                           'attackEffFrameStart': 3.5, 'attackEffFrameEnd': 9.25})
        self.assertEqual((extras['atkwait']['attackEffFrameStart'], extras['atkwait']['attackEffFrameEnd']), (0.0, 0.0))
        self.assertEqual([(clip['attackEffFrameStart'], clip['attackEffFrameEnd']) for clip in report['clips']], [(3.5, 9.25), (0.0, 0.0)])
        self.assertEqual(report['attackEffFrameSource'], ATTACK_EFF_FRAME_EVIDENCE)
        self.assertEqual(report['attackEffFrameSource']['licenseeVersionDeliverySha256'],
                         '54e82d2dc58c7e7c4492680216ae1f099c6069b8eeea813fd3688a0361a3805f')

    def test_the_licensee_version_answer_cites_the_rw10b_delivery_manifest_that_lists_it(self):
        manifest_bytes = REA_DELIVERY_MANIFEST_PATH.read_bytes()
        self.assertEqual(ATTACK_EFF_FRAME_EVIDENCE['licenseeVersionManifestSha256'], hashlib.sha256(manifest_bytes).hexdigest())
        self.assertEqual(json.loads(manifest_bytes)['files']['q0.json'], ATTACK_EFF_FRAME_EVIDENCE['licenseeVersionDeliverySha256'])

    def test_a_licensee_version_0_sequence_serves_the_values_absent_not_zero(self):
        package, item = synthetic_animation_package(SYNTHETIC_SEQUENCES, RATE_ENDED_LICENSEE_VERSION)
        self.assertEqual([stored_attack_eff_frames(sequence) for sequence in package.animation(item)['sequences']], [{}, {}])
        stored_package, stored_item = synthetic_animation_package(SYNTHETIC_SEQUENCES)
        self.assertEqual(stored_attack_eff_frames(stored_package.animation(stored_item)['sequences'][1]),
                         {'attackEffFrameStart': 0.0, 'attackEffFrameEnd': 0.0})


def npc_attack_sequence(npcgrp_rows_by_id, npc_id, clip_name):
    mesh_name = npcgrp_rows_by_id[npc_id]['mesh_name']
    package_stem = mesh_name.split('.', 1)[0].casefold()
    package_path = next(path for path in (CONVERSION_CLIENT_ROOT / 'animations').iterdir() if path.stem.casefold() == package_stem)
    package = Package(package_path.read_bytes(), package_path.name)
    mesh_export = next(item for item in package.exports if item['className'] == 'SkeletalMesh' and item['object'].casefold() == mesh_name.casefold())
    animation_name = SkeletalReader(package, mesh_export).decode()['animation']
    animation_export = next(item for item in package.exports if item['className'] == 'MeshAnimation' and item['object'] == animation_name)
    return animation_name, decoded_sequences_by_name(package, animation_export)[clip_name]


@unittest.skipUnless(CONVERSION_CLIENT_ROOT.is_dir() and SCHEMA_ROOT.is_dir() and CRYPTO_SOURCE.is_file(),
                     'needs the conversion client E:/Lineage2-client and the native table tools')
class ConversionClientAttackEffFrameTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        npcgrp = decode_table(CONVERSION_CLIENT_ROOT, ALL_TABLE_LAYOUTS['npcgrp'])
        cls.npcgrp_rows_by_id = {row['npc_id']: row for row in npcgrp['data']['npc']}

    def test_npc_20301_bow_attack_clip_holds_14_and_40_key_frames_as_rw10_q0_read_live(self):
        animation_name, sequence = npc_attack_sequence(self.npcgrp_rows_by_id, 20301, 'atk01')
        self.assertEqual(animation_name, 'LineageMonsters.zenta_lizardman_scout_anim')
        self.assertEqual((sequence['numFrames'], sequence['attackEffFrameStart'], sequence['attackEffFrameEnd']), (55, 14.0, 40.0))
        self.assertAlmostEqual(sequence['attackEffFrameStart'] / sequence['numFrames'], 0.2545454502105713, places=6)
        self.assertAlmostEqual(sequence['attackEffFrameEnd'] / sequence['numFrames'], 0.7272727489471436, places=6)

    def test_npc_20296_throw_attack_clip_holds_zero_so_the_notify_times_apply(self):
        animation_name, sequence = npc_attack_sequence(self.npcgrp_rows_by_id, 20296, 'atk01')
        self.assertEqual(animation_name, 'LineageMonsters.virud_lizardman_scout_anim')
        self.assertEqual((sequence['numFrames'], sequence['attackEffFrameStart'], sequence['attackEffFrameEnd']), (55, 0.0, 0.0))


def decoded_client_animation_packages():
    animation_packages = []
    for package_path in sorted((CONVERSION_CLIENT_ROOT / 'animations').glob('*.ukx')):
        package = Package(package_path.read_bytes(), package_path.name)
        animation_sets = [package.animation(item) for item in package.exports if item['className'] == 'MeshAnimation']
        if animation_sets:
            animation_packages.append({'filename': package_path.name, 'summary': package.summary, 'animationSets': animation_sets})
    return animation_packages


def sequence_list_sha256(animation_sets):
    rows = sorted(f"{animation['object']}|{sequence['name']}|{sequence['numFrames']}"
                  for animation in animation_sets for sequence in animation['sequences'])
    return hashlib.sha256('\n'.join(rows).encode('utf-8')).hexdigest()


@unittest.skipUnless(CONVERSION_CLIENT_ROOT.is_dir(), 'needs the conversion client E:/Lineage2-client')
class ConversionClientAttackEffFrameCensusTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        attack_frames_bytes = REA_ATTACK_FRAMES_PATH.read_bytes()
        if hashlib.sha256(attack_frames_bytes).hexdigest() != REA_ATTACK_FRAMES_MANIFEST_SHA256:
            raise AssertionError(f'{REA_ATTACK_FRAMES_PATH} differs from the RW-10b delivery manifest')
        cls.rea_attack_frames = json.loads(attack_frames_bytes)
        cls.animation_packages = decoded_client_animation_packages()
        cls.animation_sets = [animation for package in cls.animation_packages for animation in package['animationSets']]

    def test_every_client_animation_set_decodes_and_the_stored_sets_match_rea(self):
        stored_sets = [animation for animation in self.animation_sets
                       if all('attackEffFrameStart' in sequence for sequence in animation['sequences'])]
        self.assertEqual((len(self.animation_sets), len(stored_sets)), (563, self.rea_attack_frames['setsRead']))
        self.assertEqual(sum(len(animation['sequences']) for animation in stored_sets), self.rea_attack_frames['sequencesRead'])

    def test_exactly_the_19_rea_sequences_hold_non_zero_attack_eff_frames_with_the_same_values(self):
        decoded = sorted((animation['object'], sequence['name'], sequence['numFrames'], sequence['attackEffFrameStart'], sequence['attackEffFrameEnd'])
                         for animation in self.animation_sets for sequence in animation['sequences']
                         if sequence.get('attackEffFrameStart') or sequence.get('attackEffFrameEnd'))
        expected = sorted((row['animation'], row['sequence'], row['numFrames'], row['startEffectFrame2c'], row['endEffectFrame30'])
                          for row in self.rea_attack_frames['sequences'])
        self.assertEqual(len(expected), 19)
        self.assertEqual(decoded, expected)
        self.assertIn(('LineageMonsters.zenta_lizardman_scout_anim', 'atk01', 55, 14.0, 40.0), decoded)
        self.assertEqual(sum(1 for row in decoded if row[4]), 4)

    def test_the_item_sound_frame_at_0x34_decodes_as_the_float_rw10b_q0_reads(self):
        stored_frames = [(animation['object'], sequence['name'], sequence['numFrames'], sequence['attackEffFrameStart'],
                          sequence['attackEffFrameEnd'], sequence['lineageFields']['itemSoundFrame'])
                         for animation in self.animation_sets for sequence in animation['sequences']
                         if 'itemSoundFrame' in sequence['lineageFields']]
        self.assertEqual(len(stored_frames), self.rea_attack_frames['sequencesRead'])
        expected = sorted((row['animation'], row['sequence'], row['numFrames'], row['startEffectFrame2c'], row['endEffectFrame30'],
                           row['itemSoundFrame34']) for row in self.rea_attack_frames['sequences'])
        self.assertEqual(sorted(row for row in stored_frames if any(row[3:])), expected)
        self.assertTrue(all(isinstance(row[5], float) for row in stored_frames))

    def test_improved_model_npc_01_sets_decode_with_the_values_absent(self):
        absent_sets = [animation['object'] for animation in self.animation_sets
                       if not any(set(ATTACK_EFF_FRAME_FIELDS) & set(sequence) for sequence in animation['sequences'])]
        self.assertEqual(sorted(absent_sets), sorted(self.rea_attack_frames['setsWithoutTheseFields']))
        self.assertEqual(len(absent_sets), 16)
        for animation in self.animation_sets:
            if animation['object'] in absent_sets:
                self.assertEqual(len(animation['sequences']), len(animation['motionMetadata']))
                self.assertTrue(animation['sequences'])

    def test_every_client_package_has_a_reviewed_track_layout_and_its_sequences_stay_pinned(self):
        rw14_packages = {}
        sequence_counts = {}
        for package in self.animation_packages:
            licensee_version = package['summary']['licenseeVersion']
            animation_layout(package['summary'])
            sequence_count = sum(len(animation['sequences']) for animation in package['animationSets'])
            sequence_counts[licensee_version] = sequence_counts.get(licensee_version, 0) + sequence_count
            if licensee_version in RW14_LICENSEE_EVIDENCE:
                rw14_packages[package['filename']] = {'licenseeVersion': licensee_version, 'sets': len(package['animationSets']),
                                                      'sequences': sequence_count,
                                                      'sequenceListSha256': sequence_list_sha256(package['animationSets'])}
        self.assertEqual(rw14_packages, RW14_PACKAGE_SEQUENCES)
        self.assertEqual(sequence_counts, SEQUENCE_COUNTS_BY_LICENSEE_VERSION)
        self.assertEqual(sequence_counts[28] + sequence_counts[30], SEQUENCES_TRACK_DECODABLE_BEFORE_RW14)
        self.assertEqual(self.rea_attack_frames['sequencesRead'] - SEQUENCES_TRACK_DECODABLE_BEFORE_RW14,
                         rw14_packages['LineageMonsters3.ukx']['sequences'])
        self.assertEqual(len(self.rea_attack_frames['setsWithoutTheseFields']), rw14_packages['improved_model_npc_01.ukx']['sets'])


if __name__ == '__main__':
    unittest.main()
