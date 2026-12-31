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
from actors.anim_linkup_bone_lists import (ANIM_LINKUP_RW21_CASES, ANIM_LINKUP_RW21_FIXTURE_PATH, anim_linkup_rw21_bone_lists,
                                           anim_linkup_rw21_fixture_bytes)
from native_assets_lib.animation import add_animations, gltf_rotation_from_native, gltf_translation_from_native, link_mesh_joints_to_animation_bones
from rigid_skin_gltf_fixture import RIGID_SKIN_REFERENCE_BONES, rigid_skin_gltf_document
from test_animation_sequence_attack_eff_frames import SYNTHETIC_SEQUENCES, synthetic_animation_package

CONVERSION_CLIENT_ROOT = Path('E:/Lineage2-client')
REA_DELIVERY_PATH = ROOT / 'tests/fixtures/anim-linkup-rw21/rea'
REA_MANIFEST_SHA256_PREFIX = 'e61cc2a7'
PACKAGE_SHA256 = {
    'animations/improved_model_npc_01.ukx': 'b967bd5159cc459db1eeebdf36bb435d76aa6d1cdf252b92911d03cd62ddb87b',
    'animations/LineageMonsters3.ukx': 'e360687718cbb2b18568e3a1be4b2bbfe988a2acfbacd9adf224bc3557b373c0',
    'animations/LineageMonsters.ukx': '157715304bfb1f289ce6bf202e5651f3809f57d5b061239db0c6a2a817c9a9c9',
    'animations/LineageNpcs.ukx': '15d7457ad77a8ac88b60827632b820ef73ee0e8bd945f3028658131c17bf5ab2',
}
REA_NO_TRACK_LINK = -1
DUPLICATE_NAME_JOINTS = (13, 27)
HEAD_REFERENCE_POSE = {'orientation': (0.5, 0.5, 0.5, 0.5), 'position': (3.0, 5.0, 7.0)}
LICENSEE_ZERO_ROOT_PARENT_INDEX = -1


def rea_document(file_name):
    manifest_bytes = (REA_DELIVERY_PATH / 'manifest.json').read_bytes()
    if not hashlib.sha256(manifest_bytes).hexdigest().startswith(REA_MANIFEST_SHA256_PREFIX):
        raise AssertionError('the RW-21 manifest is not the pinned e61cc2a7 delivery')
    data = (REA_DELIVERY_PATH / file_name).read_bytes()
    if hashlib.sha256(data).hexdigest() != json.loads(manifest_bytes)['files'][file_name]:
        raise AssertionError(f'{file_name} differs from the RW-21 manifest')
    return json.loads(data)


def pinned_bone_lists():
    return json.loads(ANIM_LINKUP_RW21_FIXTURE_PATH.read_text(encoding='utf-8'))


def mesh_name_of_case(case):
    return case['meshObject'].split('.', 1)[1]


def float32_bits(value):
    return struct.unpack('<I', struct.pack('<f', value))[0]


class AnimLinkupRw21BoneListsTest(unittest.TestCase):
    def test_holds_every_mesh_the_rw21_delivery_replays_from_the_pinned_packages(self):
        document = pinned_bone_lists()
        self.assertEqual([case['case'] for case in document['cases']], [case for case, _, _, _ in ANIM_LINKUP_RW21_CASES])
        self.assertEqual({package['packageFile']: package['sha256'] for package in document['packages']}, PACKAGE_SHA256)
        self.assertEqual(sorted(mesh_name_of_case(case) for case in document['cases']),
                         sorted(path.name[len('linkups-'):-len('.json')] for path in REA_DELIVERY_PATH.glob('linkups-*.json')))

    @unittest.skipUnless(all((CONVERSION_CLIENT_ROOT / package_file).is_file() for package_file in PACKAGE_SHA256),
                         'the conversion source packages are not on this machine')
    def test_regenerates_byte_for_byte_from_the_conversion_source(self):
        self.assertEqual(anim_linkup_rw21_fixture_bytes(anim_linkup_rw21_bone_lists(CONVERSION_CLIENT_ROOT)), ANIM_LINKUP_RW21_FIXTURE_PATH.read_bytes())

    def test_links_every_mesh_bone_as_actualize_anim_linkups_does_in_all_ten_rea_meshes(self):
        for case in pinned_bone_lists()['cases']:
            rea = rea_document(f'linkups-{mesh_name_of_case(case)}.json')
            links = link_mesh_joints_to_animation_bones([bone['name'] for bone in case['meshBones']], case['animationBones'])
            with self.subTest(mesh=rea['mesh']):
                self.assertEqual(rea['mesh'], case['meshObject'])
                self.assertEqual([REA_NO_TRACK_LINK if link is None else link for link in links], rea['links'])
                self.assertEqual([index for index, link in enumerate(links) if link is None], rea['unlinkedMeshBones'])

    def test_poses_every_mesh_bone_at_frame_zero_bit_equal_to_the_client(self):
        for case in pinned_bone_lists()['cases']:
            rea = rea_document(f'frame0-local-pose-{mesh_name_of_case(case)}.json')
            self.assertEqual((rea['sequence'], rea['position']), (case['frameZeroSequence'], 0))
            for pose, rea_bone in zip(case['frameZeroLocalPose'], rea['bones'], strict=True):
                with self.subTest(mesh=rea['mesh'], bone=rea_bone['name']):
                    self.assertEqual([float32_bits(value) for value in pose['quatXYZW'] + pose['pos']],
                                     [float32_bits(value) for value in rea_bone['quatXYZW'] + rea_bone['pos']])
                    self.assertEqual(rea_bone['source'] == 'RefSkeleton', rea_bone['written'] == 0)

    def test_gives_every_mesh_bone_of_a_duplicated_name_the_first_animation_bone_of_that_name(self):
        case = next(case for case in pinned_bone_lists()['cases'] if case['case'] == 'duplicate-name')
        links = link_mesh_joints_to_animation_bones([bone['name'] for bone in case['meshBones']], case['animationBones'])
        self.assertEqual({case['meshBones'][joint]['name'] for joint in DUPLICATE_NAME_JOINTS}, {'Bip01 L Finger01'})
        self.assertEqual([links[joint] for joint in DUPLICATE_NAME_JOINTS], [DUPLICATE_NAME_JOINTS[0]] * len(DUPLICATE_NAME_JOINTS))
        self.assertNotIn(DUPLICATE_NAME_JOINTS[1], links)

    def test_links_without_reading_the_animation_parent_table_that_licensee_zero_leaves_flat(self):
        licensee_of_package = {package['packageFile']: package['licenseeVersion'] for package in pinned_bone_lists()['packages']}
        for case in pinned_bone_lists()['cases']:
            names = [bone['name'] for bone in case['meshBones']]
            reparented = [{**bone, 'parentIndex': 7, 'flags': -1} for bone in case['animationBones']]
            self.assertEqual(link_mesh_joints_to_animation_bones(names, reparented), link_mesh_joints_to_animation_bones(names, case['animationBones']))
            if licensee_of_package[case['packageFile']] == 0:
                parents = [bone['parentIndex'] for bone in case['animationBones']]
                self.assertEqual(parents, [LICENSEE_ZERO_ROOT_PARENT_INDEX] + [0] * (len(parents) - 1), case['case'])

    def test_matches_names_without_regard_to_letter_case(self):
        self.assertEqual(link_mesh_joints_to_animation_bones(['BIP01 Spine', 'Dummy01'], [{'name': 'bip01 spine'}, {'name': 'Bip01 Spine'}]), [0, None])


class UnlinkedJointRestPoseTest(unittest.TestCase):
    def test_a_joint_without_an_animation_bone_holds_its_refskeleton_local_pose_in_every_clip_and_the_report_names_it(self):
        package, item = synthetic_animation_package(SYNTHETIC_SEQUENCES)
        root_only = {**package.animation(item), 'bones': [{'name': 'root', 'flags': 0, 'parentIndex': 0}]}
        track = {'rotations': [(0, 0, 0, 1)], 'translations': [(0, 0, 0)], 'times': []}
        motion = {'tracks': [track], 'boneIndices': [0], 'rootTrack': {}}
        with tempfile.TemporaryDirectory() as directory:
            document, _ = rigid_skin_gltf_document(Path(directory))
            with patch.object(package, 'animation', return_value=root_only), \
                    patch('native_assets_lib.animation.decode_tracks', return_value=[motion, motion]):
                report = add_animations(document, package, item, [RIGID_SKIN_REFERENCE_BONES[0], {**RIGID_SKIN_REFERENCE_BONES[1], **HEAD_REFERENCE_POSE}])
            head_node = document.data['skins'][0]['joints'][1]
            for clip in document.data['animations']:
                head_channels = [channel for channel in clip['channels'] if channel['target']['node'] == head_node]
                self.assertEqual(sorted(channel['target']['path'] for channel in head_channels), ['rotation', 'translation'])
                expected = {'translation': gltf_translation_from_native(HEAD_REFERENCE_POSE['position']),
                            'rotation': gltf_rotation_from_native(HEAD_REFERENCE_POSE['orientation'], False)}
                for channel in head_channels:
                    sampler = clip['samplers'][channel['sampler']]
                    output = document.data['accessors'][sampler['output']]
                    self.assertEqual((sampler['interpolation'], document.data['accessors'][sampler['input']]['count'], output['count']), ('LINEAR', 1, 1))
                    view = document.data['bufferViews'][output['bufferView']]
                    width = len(expected[channel['target']['path']])
                    written = struct.unpack_from('<' + 'f' * width, document.binary, view.get('byteOffset', 0) + output.get('byteOffset', 0))
                    self.assertEqual(written, tuple(struct.unpack('<' + 'f' * width, struct.pack('<' + 'f' * width, *expected[channel['target']['path']]))))
        self.assertEqual(report['boneMapping'], [{'meshIndex': 0, 'animationIndex': 0}, {'meshIndex': 1, 'animationIndex': None}])
        self.assertEqual(report['unlinkedMeshJoints'], ['head'])


if __name__ == '__main__':
    unittest.main()
