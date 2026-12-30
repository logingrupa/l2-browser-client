from __future__ import annotations

from collections import Counter
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from actors import skill_agent_flying_time
from actors.skill_agent_flying_time import SkillAgentFlyingTimeError, SkillEffectAgents, float32_seconds
from native_assets_lib.class_defaults import ClassDefaultError
from native_catalog.ue2 import FormatError
from support.synthetic_skill_agents import (EXACT_QUALIFIED_RESOLUTION, INT_PROPERTY_TYPE, LEAF_REFERENCE_RESOLUTION,
                                            SYNTHETIC_AGENT_CLASS_OBJECT, SyntheticSkillAgent, SyntheticSkillAgentPackages,
                                            expected_effect_agent, exported_object_name, float_tag, property_tag)
from synthetic_class_scripts import SyntheticClassScripts, scratch_work_root

AGENT_REFERENCE = 'skill.syn.1'
SECOND_AGENT_REFERENCE = 'skill.syn.2'
DECLARED_BASE_CLASS = 'Synthetic.SkillAgentBase'
SETTING_BASE_CLASS = 'Synthetic.SkillAgentSettingBase'
SETTING_LEAF_CLASS = 'Synthetic.SkillAgentSettingLeaf'
UNDECLARED_CLASS = 'Synthetic.SkillAgentUndeclared'
INTEGRAL_CLASS = 'Synthetic.SkillAgentIntegral'
MISMATCHED_CLASS = 'Synthetic.SkillAgentMismatched'
SYNTHETIC_CLASS_SCRIPTS = {
    DECLARED_BASE_CLASS: (None, 'class SkillAgentBase;\nvar float FlyingTime;\nvar int OtherField;\n'),
    SYNTHETIC_AGENT_CLASS_OBJECT: (DECLARED_BASE_CLASS, 'class SkillAgent extends SkillAgentBase;\n'),
    SETTING_BASE_CLASS: (None, 'class SkillAgentSettingBase;\nvar float FlyingTime;\ndefaultproperties\n{\n    FlyingTime=0.1\n}\n'),
    'Synthetic.SkillAgentInheriting': (SETTING_BASE_CLASS, 'class SkillAgentInheriting extends SkillAgentSettingBase;\n'),
    SETTING_LEAF_CLASS: (DECLARED_BASE_CLASS, 'class SkillAgentSettingLeaf extends SkillAgentBase;\ndefaultproperties\n{\n    FlyingTime=0.5\n}\n'),
    UNDECLARED_CLASS: (None, 'class SkillAgentUndeclared;\nvar int OtherField;\n'),
    INTEGRAL_CLASS: (None, 'class SkillAgentIntegral;\nvar int FlyingTime;\n'),
    MISMATCHED_CLASS: (DECLARED_BASE_CLASS, 'class SkillAgentMismatched extends SomeOtherBase;\n'),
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

    def effect_agents(self, agents_by_reference, agent_class_objects):
        return SkillEffectAgents(SyntheticSkillAgentPackages(agents_by_reference), self.class_scripts, self.work_root, agent_class_objects)

    def flying_time_of(self, agent):
        return self.effect_agents({AGENT_REFERENCE: agent}, (agent.class_object,)).effect_agent(AGENT_REFERENCE)['flyingTime']

    def test_an_authored_float_tag_serves_its_seconds_without_reading_the_class(self):
        agents = self.effect_agents({AGENT_REFERENCE: tagged_agent(AGENT_REFERENCE, float_tag('FlyingTime', 0.25))}, ())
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

    def test_a_float32_round_trip_widens_the_class_default_text_and_refuses_values_outside_float32(self):
        self.assertEqual(float32_seconds(0.1), 0.10000000149011612)
        self.assertEqual(float32_seconds(2), 2.0)
        with self.assertRaisesRegex(SkillAgentFlyingTimeError, 'outside float32'):
            float32_seconds(1e39)
        with self.assertRaisesRegex(SkillAgentFlyingTimeError, 'not a number'):
            float32_seconds(True)

    def test_the_class_chain_is_read_once_per_class_when_the_agents_are_set_up(self):
        agents = self.effect_agents({AGENT_REFERENCE: untagged_agent(AGENT_REFERENCE, SYNTHETIC_AGENT_CLASS_OBJECT),
                                     SECOND_AGENT_REFERENCE: untagged_agent(SECOND_AGENT_REFERENCE, SYNTHETIC_AGENT_CLASS_OBJECT)},
                                    (SYNTHETIC_AGENT_CLASS_OBJECT,))
        reads_after_setup = dict(self.class_scripts.identity_reads)
        self.assertEqual(set(reads_after_setup), {SYNTHETIC_AGENT_CLASS_OBJECT, DECLARED_BASE_CLASS})
        first, second = agents.effect_agent(AGENT_REFERENCE), agents.effect_agent(SECOND_AGENT_REFERENCE)
        self.assertEqual(first['flyingTime'], second['flyingTime'])
        self.assertEqual(dict(self.class_scripts.identity_reads), reads_after_setup)
        self.assertEqual(self.class_scripts.decompiled_classes, [SYNTHETIC_AGENT_CLASS_OBJECT, DECLARED_BASE_CLASS])

    def test_an_agent_class_not_read_when_the_agents_are_set_up_is_refused_without_reading_it(self):
        agents = self.effect_agents({AGENT_REFERENCE: untagged_agent(AGENT_REFERENCE, SYNTHETIC_AGENT_CLASS_OBJECT)}, ())
        with self.assertRaisesRegex(SkillAgentFlyingTimeError, f'^{SYNTHETIC_AGENT_CLASS_OBJECT} was not read before the skill workers started$'):
            agents.effect_agent(AGENT_REFERENCE)
        self.assertEqual(self.class_scripts.decompiled_classes, [])

    def test_a_leaf_only_resolution_is_not_exact_qualified_and_a_refused_resolution_is_unresolved(self):
        leaf_agent = SyntheticSkillAgent(exported_object_name(AGENT_REFERENCE), (float_tag('FlyingTime', 0.25),), resolution=LEAF_REFERENCE_RESOLUTION)
        agents = self.effect_agents({AGENT_REFERENCE: leaf_agent}, ())
        self.assertEqual(agents.effect_agent(AGENT_REFERENCE), expected_effect_agent(
            AGENT_REFERENCE, LEAF_REFERENCE_RESOLUTION, {'status': 'absent', 'reason': f'skill-effect-agent-not-exact-qualified:{AGENT_REFERENCE}'}))
        self.assertEqual(agents.effect_agent(SECOND_AGENT_REFERENCE), expected_effect_agent(
            SECOND_AGENT_REFERENCE, None, {'status': 'absent', 'reason': f'skill-effect-agent-unresolved:{SECOND_AGENT_REFERENCE}'}))

    def test_the_served_reasons_and_statuses_are_pinned(self):
        self.assertEqual((skill_agent_flying_time.AGENT_UNRESOLVED_REASON_PREFIX, skill_agent_flying_time.AGENT_NOT_EXACT_QUALIFIED_REASON_PREFIX,
                          skill_agent_flying_time.FLYING_TIME_UNDECLARED_REASON_PREFIX,
                          skill_agent_flying_time.FLYING_TIME_DECLARED_TYPE_REASON_PREFIX, skill_agent_flying_time.FLYING_TIME_UE_ZERO_REASON_PREFIX),
                         ('skill-effect-agent-unresolved:', 'skill-effect-agent-not-exact-qualified:', 'skill-effect-agent-flying-time-undeclared:',
                          'skill-effect-agent-flying-time-declared-type:', 'skill-effect-agent-flying-time-ue-zero:'))
        self.assertEqual((skill_agent_flying_time.AUTHORED_FLYING_TIME_STATUS, skill_agent_flying_time.CLASS_DEFAULT_FLYING_TIME_STATUS,
                          skill_agent_flying_time.ABSENT_FLYING_TIME_STATUS), ('authored', 'class-default', 'absent'))
        self.assertEqual((skill_agent_flying_time.SKILL_AGENT_CLASS_OBJECT, skill_agent_flying_time.FLYING_TIME_FIELD),
                         ('Engine.SkillVisualEffect', 'FlyingTime'))


if __name__ == '__main__':
    unittest.main()
