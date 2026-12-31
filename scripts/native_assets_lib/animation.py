from native_catalog.mesh_animation_evidence import ATTACK_EFF_FRAME_EVIDENCE, ATTACK_EFF_FRAME_FIELDS, MOTION_CHUNK_HEADER_BYTES
from native_catalog.ue2 import Reader, FormatError, animation_layout, read_motion_chunk_body

GLTF_METRES_PER_NATIVE_UNIT = .01


def gltf_translation_from_native(translation):
    x, y, z = translation
    return (x * GLTF_METRES_PER_NATIVE_UNIT, z * GLTF_METRES_PER_NATIVE_UNIT, y * GLTF_METRES_PER_NATIVE_UNIT)


def gltf_rotation_from_native(quaternion, is_root_bone):
    x, y, z, w = quaternion
    return (-x, -z, -y, w) if is_root_bone else (x, z, y, w)


def stored_attack_eff_frames(sequence):
    return {field: sequence[field] for field in ATTACK_EFF_FRAME_FIELDS if field in sequence}


def decode_tracks(package, animation):
    animation_layout(package.summary)
    results = []
    for motion in animation['motionMetadata']:
        reader = Reader(package.data, motion['offset'] + MOTION_CHUNK_HEADER_BYTES, motion['offset'] + motion['bytes'])
        motion_chunk_body = read_motion_chunk_body(reader)
        if reader.position != reader.end or len(motion_chunk_body['tracks']) != len(animation['bones']):
            raise FormatError('Native motion is not fully consumed or has a different bone count')
        results.append(motion_chunk_body)
    return results


ANIMATION_LINKUP_RW21_SOURCE = ('ActualizeAnimLinkups 0x106ba1c0 through 0x106b9ea0 (rea-deliveries/20261231-anim-linkup-rw21, manifest e61cc2a7, '
                                'q1.json 69fa21a7, q2.json b81d6b75): each mesh bone links the first MeshAnimation bone whose FName equals its name '
                                'without regard to letter case, else -1; the animation bone parent and flags are never read; an unlinked bone takes '
                                'its RefSkeleton local pose every frame and follows its mesh parent')
ANIMATION_LINKUP_UNLINKED_JOINT_LIMITATION = ('Unlinked mesh joints hold the rest pose of their exported glTF node in every clip, standing for the '
                                              'RefSkeleton local pose the native client gives them.')


def gltf_skin_joint_names(document):
    return [document.data['nodes'][joint]['name'] for joint in document.data['skins'][0]['joints']]


def link_mesh_joints_to_animation_bones(mesh_joint_names, animation_bones):
    first_bone_of_name = {}
    for index, bone in enumerate(animation_bones):
        first_bone_of_name.setdefault(bone['name'].casefold(), index)
    return [first_bone_of_name.get(name.casefold()) for name in mesh_joint_names]


def unlinked_joint_rest_pose_channels(document, clip, node):
    rest = document.data['nodes'][node]
    for kind, width, value in [('translation', 3, rest.get('translation', [0.0, 0.0, 0.0])), ('rotation', 4, rest.get('rotation', [0.0, 0.0, 0.0, 1.0]))]:
        sampler = len(clip['samplers'])
        clip['samplers'].append({'input': document.accessor([(0.0,)], 1, True), 'output': document.accessor([tuple(value)], width), 'interpolation': 'LINEAR'})
        clip['channels'].append({'sampler': sampler, 'target': {'node': node, 'path': kind}})


def add_animations(document, package, item):
    animation = package.animation(item)
    motions = decode_tracks(package, animation)
    joints = document.data['skins'][0]['joints']
    links = link_mesh_joints_to_animation_bones(gltf_skin_joint_names(document), animation['bones'])
    mapping = [(index, joint, link) for index, (joint, link) in enumerate(zip(joints, links))]
    unlinked_joints = [joint for _, joint, link in mapping if link is None]
    output, report = [], []
    for sequence, metadata, motion in zip(animation['sequences'], animation['motionMetadata'], motions):
        clip = {'name': sequence['name'], 'channels': [], 'samplers': [], 'extras': {'nativeFrames': sequence['numFrames'], 'nativeRate': sequence['rate'], 'nativeDurationSeconds': sequence['sourceDurationSeconds'], **stored_attack_eff_frames(sequence)}}
        for node in unlinked_joints:
            unlinked_joint_rest_pose_channels(document, clip, node)
        for mesh_bone, node, animation_bone in mapping:
            if animation_bone is None:
                continue
            track = motion['tracks'][animation_bone]
            for kind, width, keys in [('translation', 3, track['translations']), ('rotation', 4, track['rotations'])]:
                if not keys:
                    continue
                time_scale = sequence['numFrames'] / metadata['trackTime'] if metadata['trackTime'] > 0 else 1
                times = [index * sequence['numFrames'] / len(keys) / sequence['rate'] for index in range(len(keys))] if len(keys) == 1 or not track['times'] else [value * time_scale / sequence['rate'] for value in track['times']]
                if times[0] < 0:
                    raise FormatError('Negative native animation key time')
                if kind == 'translation':
                    values = [gltf_translation_from_native(key) for key in keys]
                else:
                    values = [gltf_rotation_from_native(key, mesh_bone == 0) for key in keys]
                sampler = len(clip['samplers'])
                clip['samplers'].append({'input': document.accessor([(time,) for time in times], 1, True), 'output': document.accessor(values, width), 'interpolation': 'LINEAR'})
                clip['channels'].append({'sampler': sampler, 'target': {'node': node, 'path': kind}})
        if not clip['channels']:
            raise FormatError('Native animation has no channels')
        output.append(clip)
        report.append({'name': sequence['name'], 'frames': sequence['numFrames'], 'rate': sequence['rate'], **stored_attack_eff_frames(sequence), 'sourceDurationSeconds': sequence['sourceDurationSeconds'], 'sourceMotionSha256': metadata['sha256'], 'sourceTrackTime': metadata['trackTime'], 'boneIndices': motion['boneIndices'], 'rootSpeed3D': metadata['rootSpeed3D'], 'startBone': metadata['startBone'], 'flags': metadata['flags'], 'auxiliaryRootTrack': motion['rootTrack']})
    document.data['animations'] = output
    return {'animationSet': animation['object'], 'nativeAnimationLayout': animation_layout(package.summary), 'clips': report, 'attackEffFrameSource': dict(ATTACK_EFF_FRAME_EVIDENCE), 'boneCount': len(joints), 'boneMapping': [{'meshIndex': mesh, 'animationIndex': native} for mesh, _, native in mapping], 'linkRule': ANIMATION_LINKUP_RW21_SOURCE, 'unlinkedMeshJoints': [document.data['nodes'][joint]['name'] for joint in unlinked_joints], 'method': 'original-native-AnalogTrack-keys', 'coordinateTransform': '(x,y,z) -> (.01*x,.01*z,.01*y); quaternion (x,y,z,w) -> (x,z,y,w), root conjugated', 'limitations': ([ANIMATION_LINKUP_UNLINKED_JOINT_LIMITATION] if unlinked_joints else []) + ['Auxiliary cutscene RootTrack and RootSpeed3D are preserved as metadata; they are not automatically applied as actor movement.', 'Native source duration is retained in clip extras. No synthetic end or loop-seam keys are inserted. Runtime playback must account for native clip duration.']}
