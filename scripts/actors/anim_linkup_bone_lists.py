import argparse
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from native_assets_lib.animation import decode_tracks, link_mesh_joints_to_animation_bones
from native_catalog.skeletal import decode_skeletal_source
from native_catalog.ue2 import Package

ANIM_LINKUP_RW21_SOURCE = ('RW-21 skeletal animation linkup question (rea-out/20261231-anim-linkup-rw21): the mesh RefSkeleton and MeshAnimation '
                           'bone lists of the fixture meshes REA replays, decoded from the conversion source by native_catalog.skeletal and '
                           'native_catalog.ue2 Package.animation, with the local pose of every mesh bone at position 0 of the sequence REA '
                           'posed: track key 0 of its linked bone, else its RefSkeleton orientation and position')
ANIM_LINKUP_RW21_FIXTURE_PATH = ROOT / 'tests/fixtures/anim-linkup-rw21/bone-lists.json'
ANIM_LINKUP_RW21_CASES = (
    ('flat-parents-reordered', 'animations/improved_model_npc_01.ukx', 'a_traderB_MHuman_m00', 'death'),
    ('mesh-bones-without-track', 'animations/improved_model_npc_01.ukx', 'a_mageguild_teacher_FElf_m00', 'atk01'),
    ('same-index-rename', 'animations/LineageMonsters3.ukx', 'crokian_officer_m00', 'atk01'),
    ('nothing-links', 'animations/LineageMonsters3.ukx', 'Evilate_m00', 'Wait'),
    ('empty-texture-slot-follower', 'animations/LineageMonsters3.ukx', 'Follower_Dummy_m00', 'atkwait'),
    ('empty-texture-slot-organ', 'animations/LineageMonsters3.ukx', 'Organ_Dummy_m00', 'social10'),
    ('mesh-bone-missing', 'animations/LineageMonsters.ukx', 'troll_m00', 'atk01'),
    ('parent-differs', 'animations/LineageMonsters.ukx', 'iron_golem_m00', 'atk01'),
    ('renamed-shield-bone', 'animations/LineageMonsters.ukx', 'archangel_m00', 'atk01'),
    ('duplicate-name', 'animations/LineageNpcs.ukx', 'a_trader_MDarkElf_m00', 'Death_Hand'),
)


def export_of_object(package, object_suffix):
    matches = [item for item in package.exports if item['className'] == 'SkeletalMesh'
               and item['object'].casefold().split('.', 1)[-1] == object_suffix.casefold()]
    if len(matches) != 1:
        raise ValueError(f'{package.name}: {len(matches)} SkeletalMesh exports named {object_suffix}')
    return matches[0]


def frame_zero_local_pose(mesh_bones, links, track_of_animation_bone):
    pose = []
    for bone, link in zip(mesh_bones, links):
        if link is None:
            pose.append({'quatXYZW': list(bone['orientation']), 'pos': list(bone['position'])})
        else:
            track = track_of_animation_bone[link]
            pose.append({'quatXYZW': list(track['rotations'][0]), 'pos': list(track['translations'][0])})
    return pose


def bone_lists_of_case(package, case, package_file, mesh_suffix, sequence_name):
    mesh_item = export_of_object(package, mesh_suffix)
    mesh = decode_skeletal_source(package, mesh_item)
    animation_items = [item for item in package.exports if item['object'] == mesh['animation']]
    if len(animation_items) != 1:
        raise ValueError(f'{mesh_item["object"]}: animation {mesh["animation"]} is not one export of {package_file}')
    animation = package.animation(animation_items[0])
    sequence_indices = [index for index, sequence in enumerate(animation['sequences']) if sequence['name'] == sequence_name]
    if len(sequence_indices) != 1:
        raise ValueError(f'{mesh["animation"]}: {len(sequence_indices)} sequences named {sequence_name}')
    tracks = decode_tracks(package, animation)[sequence_indices[0]]['tracks']
    links = link_mesh_joints_to_animation_bones([bone['name'] for bone in mesh['bones']], animation['bones'])
    return {'case': case, 'packageFile': package_file, 'meshObject': mesh_item['object'], 'animationObject': mesh['animation'],
            'meshBones': [{'name': bone['name'], 'parent': bone['parent']} for bone in mesh['bones']],
            'animationBones': [{'name': bone['name'], 'parentIndex': bone['parentIndex'], 'flags': bone['flags']} for bone in animation['bones']],
            'frameZeroSequence': sequence_name, 'frameZeroLocalPose': frame_zero_local_pose(mesh['bones'], links, tracks)}


def anim_linkup_rw21_bone_lists(client_root):
    packages, cases = {}, []
    for case, package_file, mesh_suffix, sequence_name in ANIM_LINKUP_RW21_CASES:
        if package_file not in packages:
            data = (client_root / package_file).read_bytes()
            package = Package(data, Path(package_file).name)
            packages[package_file] = {'package': package, 'record': {'packageFile': package_file, 'sha256': hashlib.sha256(data).hexdigest(),
                                      'version': package.summary['version'], 'licenseeVersion': package.summary['licenseeVersion']}}
        cases.append(bone_lists_of_case(packages[package_file]['package'], case, package_file, mesh_suffix, sequence_name))
    return {'source': ANIM_LINKUP_RW21_SOURCE, 'packages': [entry['record'] for entry in packages.values()], 'cases': cases}


def anim_linkup_rw21_fixture_bytes(document):
    return (json.dumps(document, indent=1, ensure_ascii=False) + '\n').encode('utf-8')


def main():
    parser = argparse.ArgumentParser(description='Write the RW-21 animation linkup bone lists test fixture from the conversion source.')
    parser.add_argument('--client', type=Path, required=True)
    arguments = parser.parse_args()
    ANIM_LINKUP_RW21_FIXTURE_PATH.parent.mkdir(parents=True, exist_ok=True)
    ANIM_LINKUP_RW21_FIXTURE_PATH.write_bytes(anim_linkup_rw21_fixture_bytes(anim_linkup_rw21_bone_lists(arguments.client)))


if __name__ == '__main__':
    main()
