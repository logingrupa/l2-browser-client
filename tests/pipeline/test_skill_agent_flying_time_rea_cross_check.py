from __future__ import annotations

from collections import Counter
import hashlib
from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from actors.skill_agent_flying_time import (ABSENT_FLYING_TIME_STATUS, AGENT_ABSENT_FROM_SKILL_USK_REASON_PREFIX, AUTHORED_FLYING_TIME_STATUS,
                                            FLYING_TIME_UE_ZERO_REASON_PREFIX, SKILL_AGENT_CLASS_NAME, SKILL_AGENT_CLASS_OBJECT, SkillEffectAgents)
from actors.skill_binding_table import DecodedSkillTables, skill_bindings_by_visual_root
from native_assets_lib.class_defaults import ReferenceClientClassScripts
from native_catalog.unreal_class_sources import UELIB
from reference_client_guard import REFERENCE_CLIENT_LOCK_PATH
from support.synthetic_skill_agents import EXACT_QUALIFIED_RESOLUTION, LEAF_REFERENCE_RESOLUTION
from synthetic_class_scripts import scratch_work_root
from test_skill_visual_effect_flying_time_declaration import CONVERSION_CLIENT_ROOT, SKILL_EFFECT_PACKAGE_NAME

REA_SKILL_PACKAGE_SHA256 = '30b9a60d2a27c12d7fb9826a38772b3932c4ad66ab5f0638e8128813898463f5'
REA_SKILL_AGENT_COUNT = 244
REA_AUTHORED_AGENT_COUNT = 16
REA_AUTHORED_AGENT_FLYING_TIMES_SHA256 = '33a8bd0d73dbc19cee0e4d37041623b774153975274347059db009ace3a55bb0'
REA_EXACT_PATH_REFERENCE_COUNT = 231
REA_LAST_NAME_PART_REFERENCE_COUNT = 11
REA_ABSENT_REFERENCE_COUNT = 3
REA_LAST_NAME_PART_PAIRS_SHA256 = 'c1d9870b16a34f3109e783c6b05063ca98987bbc0b33c9f2d00ea0d070d06ec2'
REA_ABSENT_REFERENCES_SHA256 = 'c437214927a64e01ba67fc7ef3e1e9958aa3a21da9ef9991adf636ec5a05e369'
SKILLGRP_AUTHORED_REFERENCE_COUNT = 14
SKILLGRP_UE_ZERO_REFERENCE_COUNT = 228
UE_ZERO_FLYING_TIME = {'status': 'absent', 'reason': FLYING_TIME_UE_ZERO_REASON_PREFIX + SKILL_AGENT_CLASS_OBJECT}


def float32_bits(seconds):
    return struct.unpack('<I', struct.pack('<f', seconds))[0]


def sorted_lines_sha256(lines):
    return hashlib.sha256(''.join(sorted(f'{line}\n' for line in lines)).encode('utf-8')).hexdigest()


def flying_time_status_and_reason_prefix(flying_time):
    reason_head, separator, _ = flying_time.get('reason', '').partition(':')
    return flying_time['status'], reason_head + separator


def authored_agent_flying_times_sha256(seconds_by_agent):
    return sorted_lines_sha256(f'{agent.lower()}:{float32_bits(seconds):08x}' for agent, seconds in seconds_by_agent.items())


@unittest.skipUnless(CONVERSION_CLIENT_ROOT.is_dir() and REFERENCE_CLIENT_LOCK_PATH.is_file() and UELIB.is_file(),
                     'needs --client E:/Lineage2-client, the committed reference client lock and the pinned UELib')
class SkillAgentFlyingTimeReaCrossCheckTests(unittest.TestCase):
    def setUp(self):
        class_scripts = ReferenceClientClassScripts(CONVERSION_CLIENT_ROOT)
        _, self.package = class_scripts.packages.get(SKILL_EFFECT_PACKAGE_NAME)
        if self.package.source_hash != REA_SKILL_PACKAGE_SHA256:
            self.skipTest(f'the locked {SKILL_EFFECT_PACKAGE_NAME} package is not the one REA read: {self.package.source_hash}')
        self.agents = SkillEffectAgents(class_scripts.packages, class_scripts, scratch_work_root(self, 'skill-agent-flying-time-rea-'),
                                        (SKILL_AGENT_CLASS_OBJECT,))

    def test_every_skill_agent_of_the_locked_package_serves_the_authored_flying_times_rea_read(self):
        served = {item['object']: self.agents.effect_agent(item['object']) for item in self.package.exports
                  if item['className'] == SKILL_AGENT_CLASS_NAME}
        self.assertEqual(len(served), REA_SKILL_AGENT_COUNT)
        self.assertEqual({agent['resolution'] for agent in served.values()}, {EXACT_QUALIFIED_RESOLUTION})
        authored = {name: agent['flyingTime']['seconds'] for name, agent in served.items()
                    if agent['flyingTime']['status'] == AUTHORED_FLYING_TIME_STATUS}
        self.assertEqual(len(authored), REA_AUTHORED_AGENT_COUNT)
        self.assertEqual(authored_agent_flying_times_sha256(authored), REA_AUTHORED_AGENT_FLYING_TIMES_SHA256)
        unauthored = [agent['flyingTime'] for name, agent in served.items() if name not in authored]
        self.assertEqual(unauthored, [UE_ZERO_FLYING_TIME] * (REA_SKILL_AGENT_COUNT - REA_AUTHORED_AGENT_COUNT))

    def test_every_skillgrp_agent_reference_resolves_to_the_agent_the_client_loads_or_is_absent(self):
        references = skill_bindings_by_visual_root(DecodedSkillTables(ROOT, CONVERSION_CLIENT_ROOT).binding_rows)
        served = [self.agents.effect_agent(reference) for reference in references]
        self.assertEqual(Counter(agent['resolution'] for agent in served), {EXACT_QUALIFIED_RESOLUTION: REA_EXACT_PATH_REFERENCE_COUNT,
                                                                            LEAF_REFERENCE_RESOLUTION: REA_LAST_NAME_PART_REFERENCE_COUNT,
                                                                            None: REA_ABSENT_REFERENCE_COUNT})
        self.assertEqual(Counter(flying_time_status_and_reason_prefix(agent['flyingTime']) for agent in served),
                         {(AUTHORED_FLYING_TIME_STATUS, ''): SKILLGRP_AUTHORED_REFERENCE_COUNT,
                          (ABSENT_FLYING_TIME_STATUS, FLYING_TIME_UE_ZERO_REASON_PREFIX): SKILLGRP_UE_ZERO_REFERENCE_COUNT,
                          (ABSENT_FLYING_TIME_STATUS, AGENT_ABSENT_FROM_SKILL_USK_REASON_PREFIX): REA_ABSENT_REFERENCE_COUNT})
        last_name_part_agents = [agent for agent in served if agent['resolution'] == LEAF_REFERENCE_RESOLUTION]
        self.assertEqual(sorted_lines_sha256(f'{agent["reference"].lower()}:{agent["object"].lower()}' for agent in last_name_part_agents),
                         REA_LAST_NAME_PART_PAIRS_SHA256)
        self.assertEqual([agent['flyingTime'] for agent in last_name_part_agents], [UE_ZERO_FLYING_TIME] * REA_LAST_NAME_PART_REFERENCE_COUNT)
        absent_agents = [agent for agent in served if agent['resolution'] is None]
        self.assertEqual(sorted_lines_sha256(agent['reference'].lower() for agent in absent_agents), REA_ABSENT_REFERENCES_SHA256)
        self.assertEqual([agent['flyingTime'] for agent in absent_agents],
                         [{'status': 'absent', 'reason': AGENT_ABSENT_FROM_SKILL_USK_REASON_PREFIX + agent['reference']} for agent in absent_agents])


if __name__ == '__main__':
    unittest.main()
