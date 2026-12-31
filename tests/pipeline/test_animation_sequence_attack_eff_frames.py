from pathlib import Path
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from native_assets_lib.animation import add_animations
from native_catalog.skeletal import SkeletalReader
from native_catalog.table_layouts.all_table_layouts import ALL_TABLE_LAYOUTS
from native_catalog.tables import CRYPTO_SOURCE, SCHEMA_ROOT, decode_table
from native_catalog.ue2 import ATTACK_EFF_FRAME_EVIDENCE, FormatError, Package
from rigid_skin_gltf_fixture import rigid_skin_gltf_document
from ue2_package_fixture import compact, package_bytes

CONVERSION_CLIENT_ROOT = Path('E:/Lineage2-client')
SYNTHETIC_BONE_NAMES = ('root', 'head')
SYNTHETIC_SEQUENCES = (('atk01', 12, 3.5, 9.25), ('atkwait', 8, 0.0, 0.0))
SEQUENCE_INTEGER_AFTER_END_FRAME = 7
SEQUENCE_INTEGERS_AFTER_OBJECT = (11, 12)
SEQUENCE_TRAILING_INTEGERS = (21, 22)


def sequence_record_bytes(index, name, frames, attack_eff_frame_start, attack_eff_frame_end):
    return (struct.pack('<f', 0.0) + compact(index[name]) + compact(0) + struct.pack('<ii', 0, frames) + compact(0)
            + struct.pack('<fff', 30.0, attack_eff_frame_start, attack_eff_frame_end)
            + struct.pack('<i', SEQUENCE_INTEGER_AFTER_END_FRAME) + compact(0) + struct.pack('<ii', *SEQUENCE_INTEGERS_AFTER_OBJECT)
            + bytes([0]) + compact(0) + compact(0) + struct.pack('<ii', *SEQUENCE_TRAILING_INTEGERS) + compact(0))


def mesh_animation_body(sequences):
    def body(offset, index):
        header = compact(index['None']) + struct.pack('<i', 0) + compact(len(SYNTHETIC_BONE_NAMES))
        header += b''.join(compact(index[name]) + struct.pack('<Ii', 0, 0) for name in SYNTHETIC_BONE_NAMES)
        first_move_start = offset + len(header) + 4 + len(compact(len(sequences))) + 4
        move_ends = [first_move_start + 24 + move * 28 for move in range(len(sequences))]
        moves = struct.pack('<i', move_ends[-1]) + compact(len(sequences))
        moves += b''.join(struct.pack('<i', move_end) + struct.pack('<4fiI', 0, 0, 0, 1, 0, 0) for move_end in move_ends)
        return header + moves + compact(len(sequences)) + b''.join(sequence_record_bytes(index, *sequence) for sequence in sequences)
    return body


def synthetic_animation_package(sequences):
    data = package_bytes([*SYNTHETIC_BONE_NAMES, *(sequence[0] for sequence in sequences)], [('Core', 'Class', 0, 'MeshAnimation')],
                         [{'class': -1, 'name': 'synthetic_anim', 'body': mesh_animation_body(sequences)}])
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
        self.assertEqual(report['attackEffFrameSource']['deliverySha256'], '925c3f07d08c8e8c500aa7d5fd73d5c8b8d7c306dc38a9ac2bf7f6add87a9ae2')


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


if __name__ == '__main__':
    unittest.main()
