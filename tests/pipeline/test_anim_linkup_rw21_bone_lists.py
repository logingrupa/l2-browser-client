from pathlib import Path
import json
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from actors.anim_linkup_bone_lists import (ANIM_LINKUP_RW21_CASES, ANIM_LINKUP_RW21_FIXTURE_PATH, anim_linkup_rw21_bone_lists,
                                           anim_linkup_rw21_fixture_bytes)
from native_assets_lib.animation import link_mesh_joints_to_animation_bones
from native_catalog.ue2 import FormatError

CONVERSION_CLIENT_ROOT = Path('E:/Lineage2-client')
PACKAGE_SHA256 = {
    'animations/improved_model_npc_01.ukx': 'b967bd5159cc459db1eeebdf36bb435d76aa6d1cdf252b92911d03cd62ddb87b',
    'animations/LineageMonsters3.ukx': 'e360687718cbb2b18568e3a1be4b2bbfe988a2acfbacd9adf224bc3557b373c0',
    'animations/LineageMonsters.ukx': '157715304bfb1f289ce6bf202e5651f3809f57d5b061239db0c6a2a817c9a9c9',
    'animations/LineageNpcs.ukx': '15d7457ad77a8ac88b60827632b820ef73ee0e8bd945f3028658131c17bf5ab2',
}
JOINT_REFUSED_BY_THE_RULE_IN_FORCE = {
    'flat-parents-reordered': 'mommy',
    'mesh-bones-without-track': 'mommy',
    'same-index-rename': 'battle_axe_m00_wp02',
    'nothing-links': 'evilate_dummy',
    'mesh-bone-missing': 'dummy01',
    'parent-differs': 'bip01 neck',
    'renamed-shield-bone': 'shield bone',
}
DUPLICATE_NAME_JOINTS = (13, 27)
LICENSEE_ZERO_ROOT_PARENT_INDEX = -1


def pinned_bone_lists():
    return json.loads(ANIM_LINKUP_RW21_FIXTURE_PATH.read_text(encoding='utf-8'))


def cases_by_name():
    return {case['case']: case for case in pinned_bone_lists()['cases']}


class AnimLinkupRw21BoneListsTest(unittest.TestCase):
    def test_holds_every_case_the_rw21_question_replays_from_the_pinned_packages(self):
        document = pinned_bone_lists()
        self.assertEqual([case['case'] for case in document['cases']], [case for case, _, _ in ANIM_LINKUP_RW21_CASES])
        self.assertEqual({package['packageFile']: package['sha256'] for package in document['packages']}, PACKAGE_SHA256)

    @unittest.skipUnless(all((CONVERSION_CLIENT_ROOT / package_file).is_file() for package_file in PACKAGE_SHA256),
                         'the conversion source packages are not on this machine')
    def test_regenerates_byte_for_byte_from_the_conversion_source(self):
        self.assertEqual(anim_linkup_rw21_fixture_bytes(anim_linkup_rw21_bone_lists(CONVERSION_CLIENT_ROOT)), ANIM_LINKUP_RW21_FIXTURE_PATH.read_bytes())

    def test_licensee_zero_animations_store_a_flat_parent_table_and_licensee_28_ones_a_hierarchy(self):
        cases, licensee_of_package = cases_by_name(), {package['packageFile']: package['licenseeVersion'] for package in pinned_bone_lists()['packages']}
        for case in cases.values():
            parents = [bone['parentIndex'] for bone in case['animationBones']]
            if licensee_of_package[case['packageFile']] == 0:
                self.assertEqual(parents, [LICENSEE_ZERO_ROOT_PARENT_INDEX] + [0] * (len(parents) - 1), case['case'])
            elif len(parents) > 1:
                self.assertEqual(parents[0], 0, case['case'])
                self.assertTrue(any(parent > 0 for parent in parents[1:]), case['case'])

    def test_the_rule_in_force_refuses_every_case_but_the_duplicate_names_until_rw21_gives_the_native_linkup(self):
        for name, case in cases_by_name().items():
            refused_joint = JOINT_REFUSED_BY_THE_RULE_IN_FORCE.get(name)
            if refused_joint is None:
                continue
            with self.subTest(case=name), self.assertRaisesRegex(FormatError, f'parent/name mapping: {refused_joint}$'):
                link_mesh_joints_to_animation_bones(case['meshBones'], case['animationBones'])

    def test_the_rule_in_force_links_each_duplicate_name_to_its_own_same_index_animation_bone(self):
        case = cases_by_name()['duplicate-name']
        links, corrections = link_mesh_joints_to_animation_bones(case['meshBones'], case['animationBones'])
        self.assertEqual(links, list(range(len(case['meshBones']))))
        self.assertEqual(corrections, [])
        self.assertEqual({case['meshBones'][joint]['name'] for joint in DUPLICATE_NAME_JOINTS}, {'Bip01 L Finger01'})


if __name__ == '__main__':
    unittest.main()
