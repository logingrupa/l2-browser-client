from collections import Counter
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


def gltf_skin_joints(document):
    joints = document.data['skins'][0]['joints']
    joint_indices = {node: index for index, node in enumerate(joints)}
    parents = {child: parent for parent, node in enumerate(document.data['nodes']) for child in node.get('children', [])}
    return [{'name': document.data['nodes'][joint]['name'], 'parent': joint_indices.get(parents.get(joint), 0)} for joint in joints]


def link_mesh_joints_to_animation_bones(mesh_joints, animation_bones):
    bone_map = {}
    for index, bone in enumerate(animation_bones):
        bone_map.setdefault(bone['name'].casefold(), []).append(index)
    source_counts = Counter(bone['name'].casefold() for bone in animation_bones)
    corrections, links, used = [], [], set()
    for index, joint in enumerate(mesh_joints):
        key = joint['name'].casefold()
        expected_parent = links[joint['parent']] if index else 0
        candidates = [candidate for candidate in bone_map.get(key, []) if candidate not in used and animation_bones[candidate]['parentIndex'] == expected_parent]
        if not candidates and len(mesh_joints) == len(animation_bones) and index not in used:
            source_bone = animation_bones[index]
            if source_counts[source_bone['name'].casefold()] > 1 and source_bone['parentIndex'] == expected_parent:
                candidates = [index]
                corrections.append({'index': index, 'sourceName': source_bone['name'], 'meshName': joint['name'], 'parentIndex': joint['parent']})
        if len(candidates) != 1:
            raise FormatError(f'Mesh bone has no unique native parent/name mapping: {key}')
        used.add(candidates[0])
        links.append(candidates[0])
    return links, corrections


def add_animations(document, package, item):
    animation = package.animation(item)
    motions = decode_tracks(package, animation)
    joints = document.data['skins'][0]['joints']
    links, corrections = link_mesh_joints_to_animation_bones(gltf_skin_joints(document), animation['bones'])
    mapping = [(index, joint, link) for index, (joint, link) in enumerate(zip(joints, links))]
    output, report = [], []
    for sequence, metadata, motion in zip(animation['sequences'], animation['motionMetadata'], motions):
        clip = {'name': sequence['name'], 'channels': [], 'samplers': [], 'extras': {'nativeFrames': sequence['numFrames'], 'nativeRate': sequence['rate'], 'nativeDurationSeconds': sequence['sourceDurationSeconds'], **stored_attack_eff_frames(sequence)}}
        for mesh_bone, node, animation_bone in mapping:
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
            raise FormatError('Native animation has no mapped channels')
        output.append(clip)
        report.append({'name': sequence['name'], 'frames': sequence['numFrames'], 'rate': sequence['rate'], **stored_attack_eff_frames(sequence), 'sourceDurationSeconds': sequence['sourceDurationSeconds'], 'sourceMotionSha256': metadata['sha256'], 'sourceTrackTime': metadata['trackTime'], 'boneIndices': motion['boneIndices'], 'rootSpeed3D': metadata['rootSpeed3D'], 'startBone': metadata['startBone'], 'flags': metadata['flags'], 'auxiliaryRootTrack': motion['rootTrack']})
    document.data['animations'] = output
    return {'animationSet': animation['object'], 'nativeAnimationLayout': animation_layout(package.summary), 'clips': report, 'attackEffFrameSource': dict(ATTACK_EFF_FRAME_EVIDENCE), 'boneCount': len(joints), 'boneMapping': [{'meshIndex': mesh, 'animationIndex': native} for mesh, _, native in mapping], 'sourceDuplicateNameCorrections': corrections, 'method': 'original-native-AnalogTrack-keys', 'coordinateTransform': '(x,y,z) -> (.01*x,.01*z,.01*y); quaternion (x,y,z,w) -> (x,z,y,w), root conjugated', 'limitations': ['Auxiliary cutscene RootTrack and RootSpeed3D are preserved as metadata; they are not automatically applied as actor movement.', 'Native source duration is retained in clip extras. No synthetic end or loop-seam keys are inserted. Runtime playback must account for native clip duration.']}
