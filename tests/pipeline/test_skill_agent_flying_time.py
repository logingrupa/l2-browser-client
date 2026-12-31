from __future__ import annotations

from collections import Counter
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from actors import skill_agent_flying_time
from actors.skill_agent_flying_time import SkillAgentFlyingTimeError, SkillEffectAgents
from native_assets_lib.class_default_float32 import Float32ValueError
from native_assets_lib.class_defaults import ClassDefaultError
from native_catalog.ue2 import FormatError
from support.synthetic_skill_agents import (EXACT_QUALIFIED_RESOLUTION, INT_PROPERTY_TYPE, LEAF_REFERENCE_RESOLUTION,
                                            SYNTHETIC_AGENT_CLASS_OBJECT, SyntheticSkillAgent, SyntheticSkillAgentPackages,
                                            expected_effect_agent, exported_object_name, float_tag, property_tag)
from synthetic_class_scripts import SyntheticClassScripts, scratch_work_root

AGENT_REFERENCE = 'skill.syn.1'
SECOND_AGENT_REFERENCE = 'skill.syn.2'
OTHER_GROUP_AGENT_OBJECT = 'Skill.other.1'
DECLARED_BASE_CLASS = 'Synthetic.SkillAgentBase'
SETTING_BASE_CLASS = 'Synthetic.SkillAgentSettingBase'
SETTING_LEAF_CLASS = 'Synthetic.SkillAgentSettingLeaf'
UNDECLARED_CLASS = 'Synthetic.SkillAgentUndeclared'
INTEGRAL_CLASS = 'Synthetic.SkillAgentIntegral'
MISMATCHED_CLASS = 'Synthetic.SkillAgentMismatched'
OUTSIDE_FLOAT32_CLASS = 'Synthetic.SkillAgentOutsideFloat32'
SYNTHETIC_CLASS_SCRIPTS = {
    DECLARED_BASE_CLASS: (None, 'class SkillAgentBase;\nvar float FlyingTime;\nvar int OtherField;\n'),
    SYNTHETIC_AGENT_CLASS_OBJECT: (DECLARED_BASE_CLASS, 'class SkillAgent extends SkillAgentBase;\n'),
    SETTING_BASE_CLASS: (None, 'class SkillAgentSettingBase;\nvar float FlyingTime;\ndefaultproperties\n{\n    FlyingTime=0.1\n}\n'),
    'Synthetic.SkillAgentInheriting': (SETTING_BASE_CLASS, 'class SkillAgentInheriting extends SkillAgentSettingBase;\n'),
    SETTING_LEAF_CLASS: (DECLARED_BASE_CLASS, 'class SkillAgentSettingLeaf extends SkillAgentBase;\ndefaultproperties\n{\n    FlyingTime=0.5\n}\n'),
    UNDECLARED_CLASS: (None, 'class SkillAgentUndeclared;\nvar int OtherField;\n'),
    INTEGRAL_CLASS: (None, 'class SkillAgentIntegral;\nvar int FlyingTime;\n'),
    MISMATCHED_CLASS: (DECLARED_BASE_CLASS, 'class SkillAgentMismatched extends SomeOtherBase;\n'),
    OUTSIDE_FLOAT32_CLASS: (DECLARED_BASE_CLASS, 'class SkillAgentOutsideFloat32 extends SkillAgentBase;\ndefaultproperties\n{\n'
                                                 '    FlyingTime=1000000000000000000000000000000000000000.0\n}\n'),
}


class CountingClassScripts(SyntheticClassScripts):
    def __init__(self, scripts_by_class):
        super().__init__(scripts_by_class)
        self.identity_reads = Counter()

    def class_identity(self, class_object):
        self.identity_reads[class_object] += 1
        return super().class_identity(class_object)


def untagged_agent(reference, class_object):
    return SyntheticSkillAgent(exported_object_name(reference), (), class_object)


def tagged_agent(reference, *tags):
    return SyntheticSkillAgent(exported_object_name(reference), tags)


class SkillAgentFlyingTimeTests(unittest.TestCase):
    def setUp(self):
        self.class_scripts = CountingClassScripts(SYNTHETIC_CLASS_SCRIPTS)
        self.work_root = scratch_work_root(self, 'skill-agent-flying-time-')

    def effect_agents(self, agents, agent_class_objects, names_without_exports=()):
        return SkillEffectAgents(SyntheticSkillAgentPackages(agents, names_without_exports), self.class_scripts, self.work_root,
                                 agent_class_objects)

    def flying_time_of(self, agent):
        return self.effect_agents([agent], (agent.class_object,)).effect_agent(AGENT_REFERENCE)['flyingTime']

    def test_an_authored_float_tag_serves_its_seconds_without_reading_the_class(self):
        agents = self.effect_agents([tagged_agent(AGENT_REFERENCE, float_tag('FlyingTime', 0.25))], ())
        self.assertEqual(agents.effect_agent(AGENT_REFERENCE),
                         expected_effect_agent(AGENT_REFERENCE, EXACT_QUALIFIED_RESOLUTION, {'status': 'authored', 'seconds': 0.25}))
        self.assertEqual(self.class_scripts.decompiled_classes, [])

    def test_the_tag_name_is_read_without_case_and_two_spellings_or_a_repeated_tag_are_refused(self):
        self.assertEqual(self.flying_time_of(tagged_agent(AGENT_REFERENCE, float_tag('flyingtime', 0.25))), {'status': 'authored', 'seconds': 0.25})
        with self.assertRaisesRegex(SkillAgentFlyingTimeError, 'sets FlyingTime under two spellings'):
            self.flying_time_of(tagged_agent(AGENT_REFERENCE, float_tag('FlyingTime', 0.25), float_tag('flyingTime', 0.5)))
        with self.assertRaisesRegex(FormatError, 'Duplicate native property path'):
            self.flying_time_of(tagged_agent(AGENT_REFERENCE, float_tag('FlyingTime', 0.25), float_tag('FlyingTime', 0.5)))

    def test_an_array_index_on_the_tag_is_refused(self):
        with self.assertRaisesRegex(SkillAgentFlyingTimeError, 'sets FlyingTime with an array index'):
            self.flying_time_of(tagged_agent(AGENT_REFERENCE, float_tag('FlyingTime', 0.25, 1)))

    def test_a_tag_that_is_not_a_float_is_refused(self):
        with self.assertRaisesRegex(SkillAgentFlyingTimeError, 'as property type 2, not a float'):
            self.flying_time_of(tagged_agent(AGENT_REFERENCE, property_tag('FlyingTime', INT_PROPERTY_TYPE, 3)))

    def test_an_inherited_class_default_serves_its_float32_seconds_and_the_class_that_sets_it(self):
        self.assertEqual(self.flying_time_of(untagged_agent(AGENT_REFERENCE, 'Synthetic.SkillAgentInheriting')),
                         {'status': 'class-default', 'seconds': 0.10000000149011612, 'declaringClass': SETTING_BASE_CLASS})

    def test_a_default_set_by_the_agent_class_itself_is_a_class_default_of_that_class(self):
        self.assertEqual(self.flying_time_of(untagged_agent(AGENT_REFERENCE, SETTING_LEAF_CLASS)),
                         {'status': 'class-default', 'seconds': 0.5, 'declaringClass': SETTING_LEAF_CLASS})

    def test_a_declared_field_no_class_sets_is_absent_as_ue_zero_of_its_declaring_class(self):
        self.assertEqual(self.flying_time_of(untagged_agent(AGENT_REFERENCE, SYNTHETIC_AGENT_CLASS_OBJECT)),
                         {'status': 'absent', 'reason': f'skill-effect-agent-flying-time-ue-zero:{DECLARED_BASE_CLASS}'})

    def test_an_undeclared_field_and_a_declared_type_other_than_float_are_absent_with_their_reasons(self):
        self.assertEqual(self.flying_time_of(untagged_agent(AGENT_REFERENCE, UNDECLARED_CLASS)),
                         {'status': 'absent', 'reason': f'skill-effect-agent-flying-time-undeclared:{UNDECLARED_CLASS}'})
        self.assertEqual(self.flying_time_of(untagged_agent(AGENT_REFERENCE, INTEGRAL_CLASS)),
                         {'status': 'absent', 'reason': 'skill-effect-agent-flying-time-declared-type:int'})

    def test_any_other_class_default_error_stops_the_read(self):
        with self.assertRaisesRegex(ClassDefaultError, 'decompiled superclass SomeOtherBase'):
            self.flying_time_of(untagged_agent(AGENT_REFERENCE, MISMATCHED_CLASS))

    def test_a_class_default_outside_float32_is_refused_by_the_shared_float32_guard(self):
        with self.assertRaisesRegex(Float32ValueError, '^FlyingTime value 1e\\+39 lies outside float32$'):
            self.flying_time_of(untagged_agent(AGENT_REFERENCE, OUTSIDE_FLOAT32_CLASS))

    def test_the_class_chain_is_read_once_per_class_when_the_agents_are_set_up(self):
        agents = self.effect_agents([untagged_agent(AGENT_REFERENCE, SYNTHETIC_AGENT_CLASS_OBJECT),
                                     untagged_agent(SECOND_AGENT_REFERENCE, SYNTHETIC_AGENT_CLASS_OBJECT)], (SYNTHETIC_AGENT_CLASS_OBJECT,))
        reads_after_setup = dict(self.class_scripts.identity_reads)
        self.assertEqual(set(reads_after_setup), {SYNTHETIC_AGENT_CLASS_OBJECT, DECLARED_BASE_CLASS})
        first, second = agents.effect_agent(AGENT_REFERENCE), agents.effect_agent(SECOND_AGENT_REFERENCE)
        self.assertEqual(first['flyingTime'], second['flyingTime'])
        self.assertEqual(dict(self.class_scripts.identity_reads), reads_after_setup)
        self.assertEqual(self.class_scripts.decompiled_classes, [SYNTHETIC_AGENT_CLASS_OBJECT, DECLARED_BASE_CLASS])

    def test_an_agent_class_not_read_when_the_agents_are_set_up_is_refused_without_reading_it(self):
        agents = self.effect_agents([untagged_agent(AGENT_REFERENCE, SYNTHETIC_AGENT_CLASS_OBJECT)], ())
        with self.assertRaisesRegex(SkillAgentFlyingTimeError, f'^{SYNTHETIC_AGENT_CLASS_OBJECT} was not read before the skill workers started$'):
            agents.effect_agent(AGENT_REFERENCE)
        self.assertEqual(self.class_scripts.decompiled_classes, [])

    def test_an_agent_found_by_its_last_name_part_in_another_group_serves_its_flying_time(self):
        other_group_agent = SyntheticSkillAgent(OTHER_GROUP_AGENT_OBJECT, (float_tag('FlyingTime', 0.25),))
        self.assertEqual(self.effect_agents([other_group_agent], ()).effect_agent(AGENT_REFERENCE), expected_effect_agent(
            AGENT_REFERENCE, LEAF_REFERENCE_RESOLUTION, {'status': 'authored', 'seconds': 0.25}, OTHER_GROUP_AGENT_OBJECT))

    def test_a_reference_whose_last_name_part_is_missing_from_the_package_name_table_is_absent_from_skill_usk(self):
        agents = self.effect_agents([tagged_agent(AGENT_REFERENCE, float_tag('FlyingTime', 0.25))], ())
        self.assertEqual(agents.effect_agent(SECOND_AGENT_REFERENCE), expected_effect_agent(
            SECOND_AGENT_REFERENCE, None, {'status': 'absent', 'reason': f'skill-effect-agent-absent-from-skill-usk:{SECOND_AGENT_REFERENCE}'}))

    def test_a_last_name_part_the_name_table_holds_in_any_case_without_an_export_re_raises_the_resolver_refusal(self):
        agents = self.effect_agents([], (), ('Flame',))
        with self.assertRaisesRegex(FormatError, '^Native object missing/ambiguous: skill.syn.FLAME$'):
            agents.effect_agent('skill.syn.FLAME')

    def test_two_exports_sharing_the_last_name_part_re_raise_the_resolver_refusal_and_an_exact_match_beside_them_resolves(self):
        agents = self.effect_agents([tagged_agent(AGENT_REFERENCE, float_tag('FlyingTime', 0.25)),
                                     SyntheticSkillAgent(OTHER_GROUP_AGENT_OBJECT, (float_tag('FlyingTime', 0.5),))], ())
        with self.assertRaisesRegex(FormatError, '^Native object missing/ambiguous: skill.third.1$'):
            agents.effect_agent('skill.third.1')
        self.assertEqual(agents.effect_agent(AGENT_REFERENCE),
                         expected_effect_agent(AGENT_REFERENCE, EXACT_QUALIFIED_RESOLUTION, {'status': 'authored', 'seconds': 0.25}))

    def test_a_matching_export_of_another_class_re_raises_the_resolver_refusal(self):
        other_class_export = SyntheticSkillAgent(exported_object_name(AGENT_REFERENCE), (float_tag('FlyingTime', 0.25),), class_name='Texture')
        with self.assertRaisesRegex(FormatError, f'^Native object class mismatch: {AGENT_REFERENCE}: Texture, expected SkillVisualEffect$'):
            self.effect_agents([other_class_export], ()).effect_agent(AGENT_REFERENCE)

    def test_a_reference_to_a_package_the_client_lacks_is_refused(self):
        with self.assertRaisesRegex(FormatError, '^Native package missing/ambiguous: other$'):
            self.effect_agents([], ()).effect_agent('other.syn.1')

    def test_the_served_reasons_and_statuses_are_pinned(self):
        self.assertEqual((skill_agent_flying_time.AGENT_ABSENT_FROM_SKILL_USK_REASON_PREFIX, skill_agent_flying_time.FLYING_TIME_UNDECLARED_REASON_PREFIX,
                          skill_agent_flying_time.FLYING_TIME_DECLARED_TYPE_REASON_PREFIX, skill_agent_flying_time.FLYING_TIME_UE_ZERO_REASON_PREFIX),
                         ('skill-effect-agent-absent-from-skill-usk:', 'skill-effect-agent-flying-time-undeclared:',
                          'skill-effect-agent-flying-time-declared-type:', 'skill-effect-agent-flying-time-ue-zero:'))
        self.assertEqual((skill_agent_flying_time.AUTHORED_FLYING_TIME_STATUS, skill_agent_flying_time.CLASS_DEFAULT_FLYING_TIME_STATUS,
                          skill_agent_flying_time.ABSENT_FLYING_TIME_STATUS), ('authored', 'class-default', 'absent'))
        self.assertEqual((skill_agent_flying_time.SKILL_AGENT_CLASS_OBJECT, skill_agent_flying_time.FLYING_TIME_FIELD),
                         ('Engine.SkillVisualEffect', 'FlyingTime'))


if __name__ == '__main__':
    unittest.main()
