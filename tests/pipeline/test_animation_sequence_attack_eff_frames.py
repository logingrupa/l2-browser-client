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
from native_catalog.mesh_animation_evidence import ATTACK_EFF_FRAME_EVIDENCE, ATTACK_EFF_FRAME_FIELDS
from native_catalog.skeletal import SkeletalReader
from native_catalog.table_layouts.all_table_layouts import ALL_TABLE_LAYOUTS
from native_catalog.tables import CRYPTO_SOURCE, SCHEMA_ROOT, decode_table
from native_catalog.ue2 import FormatError, Package
from rigid_skin_gltf_fixture import rigid_skin_gltf_document
from ue2_package_fixture import compact, package_bytes

CONVERSION_CLIENT_ROOT = Path('E:/Lineage2-client')
REA_ATTACK_FRAMES_PATH = ROOT / 'tests/fixtures/attack-projectile-rw10b/attack-frames.json'
REA_ATTACK_FRAMES_MANIFEST_SHA256 = '4f9a50ce83deaf148b297e2b90d50b4b759be2a2391579774bbf6f1d560cf10d'
LINEAGE_EXTENSION_LICENSEE_VERSION = 28
RATE_ENDED_LICENSEE_VERSION = 0
SYNTHETIC_BONE_NAMES = ('root', 'head')
SYNTHETIC_SEQUENCES = (('atk01', 12, 3.5, 9.25), ('atkwait', 8, 0.0, 0.0))
SEQUENCE_INTEGER_AFTER_END_FRAME = 7
SEQUENCE_INTEGERS_AFTER_OBJECT = (11, 12)
SEQUENCE_TRAILING_INTEGERS = (21, 22)
MOTION_CHUNK_HEADER = struct.pack('<4fiI', 0, 0, 0, 1, 0, 0)
EMPTY_MOTION_CHUNK_BODY = compact(0) + compact(0) + struct.pack('<I', 0) + compact(0) * 3


def rate_ended_sequence_bytes(index, name, frames):
    return (struct.pack('<f', 0.0) + compact(index[name]) + compact(0) + struct.pack('<ii', 0, frames) + compact(0)
            + struct.pack('<f', 30.0))


def lineage_extension_bytes(attack_eff_frame_start, attack_eff_frame_end):
    return (struct.pack('<ff', attack_eff_frame_start, attack_eff_frame_end)
            + struct.pack('<i', SEQUENCE_INTEGER_AFTER_END_FRAME) + compact(0) + struct.pack('<ii', *SEQUENCE_INTEGERS_AFTER_OBJECT)
            + bytes([0]) + compact(0) + compact(0) + struct.pack('<ii', *SEQUENCE_TRAILING_INTEGERS) + compact(0))


def sequence_record_bytes(index, sequence, stores_lineage_extension):
    name, frames, attack_eff_frame_start, attack_eff_frame_end = sequence
    record = rate_ended_sequence_bytes(index, name, frames)
    return record + lineage_extension_bytes(attack_eff_frame_start, attack_eff_frame_end) if stores_lineage_extension else record


def skip_offset_motion_bytes(offset, move_count):
    first_move_start = offset + 4 + len(compact(move_count)) + 4
    move_ends = [first_move_start + len(MOTION_CHUNK_HEADER) + move * (4 + len(MOTION_CHUNK_HEADER)) for move in range(move_count)]
    return (struct.pack('<i', move_ends[-1]) + compact(move_count)
            + b''.join(struct.pack('<i', move_end) + MOTION_CHUNK_HEADER for move_end in move_ends))


def plain_motion_bytes(move_count):
    return compact(move_count) + (MOTION_CHUNK_HEADER + EMPTY_MOTION_CHUNK_BODY) * move_count


def mesh_animation_body(sequences, motion_has_skip_offsets, records_store_lineage_extension):
    def body(offset, index):
        header = compact(index['None']) + struct.pack('<i', 0) + compact(len(SYNTHETIC_BONE_NAMES))
        header += b''.join(compact(index[name]) + struct.pack('<Ii', 0, 0) for name in SYNTHETIC_BONE_NAMES)
        motion = (skip_offset_motion_bytes(offset + len(header), len(sequences)) if motion_has_skip_offsets
                  else plain_motion_bytes(len(sequences)))
        records = b''.join(sequence_record_bytes(index, sequence, records_store_lineage_extension) for sequence in sequences)
        return header + motion + compact(len(sequences)) + records
    return body


def synthetic_animation_package(sequences, licensee_version=LINEAGE_EXTENSION_LICENSEE_VERSION,
                                records_store_lineage_extension=None):
    stores_lineage_extension = licensee_version != RATE_ENDED_LICENSEE_VERSION
    records_store_lineage_extension = stores_lineage_extension if records_store_lineage_extension is None else records_store_lineage_extension
    body = mesh_animation_body(sequences, stores_lineage_extension, records_store_lineage_extension)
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
        self.assertEqual(attack['lineageFields']['integers'],
                         [SEQUENCE_INTEGER_AFTER_END_FRAME, *SEQUENCE_INTEGERS_AFTER_OBJECT, *SEQUENCE_TRAILING_INTEGERS])
        self.assertEqual(bytes.fromhex(attack['lineageFields']['rawHex'])[:8], struct.pack('<ff', 3.5, 9.25))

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

    def test_a_non_finite_attack_eff_frame_is_refused(self):
        package, item = synthetic_animation_package((('atk01', 12, float('nan'), 9.25),))
        with self.assertRaisesRegex(FormatError, 'Non-finite attack effect frame'):
            package.animation(item)

    def test_every_converted_clip_serves_both_values_next_to_the_rate_and_records_their_source(self):
        package, item = synthetic_animation_package(SYNTHETIC_SEQUENCES)
        track = {'rotations': [(0, 0, 0, 1)], 'translations': [(0, 0, 0)], 'times': []}
        motion = {'tracks': [track, track], 'boneIndices': [0, 1], 'rootTrack': {}}
        with tempfile.TemporaryDirectory() as directory:
            document, _ = rigid_skin_gltf_document(Path(directory))
            with patch('native_assets_lib.animation.decode_tracks', return_value=[motion, motion]):
                report = add_animations(document, package, item)
        extras = {clip['name']: clip['extras'] for clip in document.data['animations']}
        self.assertEqual(extras['atk01'], {'nativeFrames': 12, 'nativeRate': 30.0, 'nativeDurationSeconds': 12 / 30,
                                           'attackEffFrameStart': 3.5, 'attackEffFrameEnd': 9.25})
        self.assertEqual((extras['atkwait']['attackEffFrameStart'], extras['atkwait']['attackEffFrameEnd']), (0.0, 0.0))
        self.assertEqual([(clip['attackEffFrameStart'], clip['attackEffFrameEnd']) for clip in report['clips']], [(3.5, 9.25), (0.0, 0.0)])
        self.assertEqual(report['attackEffFrameSource'], ATTACK_EFF_FRAME_EVIDENCE)
        self.assertEqual(report['attackEffFrameSource']['licenseeVersionDeliverySha256'],
                         '54e82d2dc58c7e7c4492680216ae1f099c6069b8eeea813fd3688a0361a3805f')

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


def decoded_client_animation_sets():
    animation_sets = []
    for package_path in sorted((CONVERSION_CLIENT_ROOT / 'animations').glob('*.ukx')):
        package = Package(package_path.read_bytes(), package_path.name)
        animation_sets += [package.animation(item) for item in package.exports if item['className'] == 'MeshAnimation']
    return animation_sets


@unittest.skipUnless(CONVERSION_CLIENT_ROOT.is_dir(), 'needs the conversion client E:/Lineage2-client')
class ConversionClientAttackEffFrameCensusTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        attack_frames_bytes = REA_ATTACK_FRAMES_PATH.read_bytes()
        if hashlib.sha256(attack_frames_bytes).hexdigest() != REA_ATTACK_FRAMES_MANIFEST_SHA256:
            raise AssertionError(f'{REA_ATTACK_FRAMES_PATH} differs from the RW-10b delivery manifest')
        cls.rea_attack_frames = json.loads(attack_frames_bytes)
        cls.animation_sets = decoded_client_animation_sets()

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

    def test_improved_model_npc_01_sets_decode_with_the_values_absent(self):
        absent_sets = [animation['object'] for animation in self.animation_sets
                       if not any(set(ATTACK_EFF_FRAME_FIELDS) & set(sequence) for sequence in animation['sequences'])]
        self.assertEqual(sorted(absent_sets), sorted(self.rea_attack_frames['setsWithoutTheseFields']))
        self.assertEqual(len(absent_sets), 16)
        for animation in self.animation_sets:
            if animation['object'] in absent_sets:
                self.assertEqual(len(animation['sequences']), len(animation['motionMetadata']))
                self.assertTrue(animation['sequences'])


if __name__ == '__main__':
    unittest.main()
