from __future__ import annotations

import hashlib
from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from actors.skill_agent_flying_time import (AUTHORED_FLYING_TIME_STATUS, EXACT_QUALIFIED_RESOLUTION, FLYING_TIME_UE_ZERO_REASON_PREFIX,
                                            SKILL_AGENT_CLASS_NAME, SKILL_AGENT_CLASS_OBJECT, SkillEffectAgents)
from native_assets_lib.class_defaults import ReferenceClientClassScripts
from native_catalog.unreal_class_sources import UELIB
from reference_client_guard import REFERENCE_CLIENT_LOCK_PATH
from synthetic_class_scripts import scratch_work_root
from test_skill_visual_effect_flying_time_declaration import CONVERSION_CLIENT_ROOT, SKILL_EFFECT_PACKAGE_NAME

REA_SKILL_PACKAGE_SHA256 = '30b9a60d2a27c12d7fb9826a38772b3932c4ad66ab5f0638e8128813898463f5'
REA_SKILL_AGENT_COUNT = 244
REA_AUTHORED_AGENT_COUNT = 16
REA_AUTHORED_AGENT_FLYING_TIMES_SHA256 = '33a8bd0d73dbc19cee0e4d37041623b774153975274347059db009ace3a55bb0'


def float32_bits(seconds):
    return struct.unpack('<I', struct.pack('<f', seconds))[0]


def authored_agent_flying_times_sha256(seconds_by_agent):
    lines = sorted(f'{agent.lower()}:{float32_bits(seconds):08x}\n' for agent, seconds in seconds_by_agent.items())
    return hashlib.sha256(''.join(lines).encode('utf-8')).hexdigest()


@unittest.skipUnless(CONVERSION_CLIENT_ROOT.is_dir() and REFERENCE_CLIENT_LOCK_PATH.is_file() and UELIB.is_file(),
                     'needs --client E:/Lineage2-client, the committed reference client lock and the pinned UELib')
class SkillAgentFlyingTimeReaCrossCheckTests(unittest.TestCase):
    def test_every_skill_agent_of_the_locked_package_serves_the_authored_flying_times_rea_read(self):
        class_scripts = ReferenceClientClassScripts(CONVERSION_CLIENT_ROOT)
        _, package = class_scripts.packages.get(SKILL_EFFECT_PACKAGE_NAME)
        if package.source_hash != REA_SKILL_PACKAGE_SHA256:
            self.skipTest(f'the locked {SKILL_EFFECT_PACKAGE_NAME} package is not the one REA read: {package.source_hash}')
        agents = SkillEffectAgents(class_scripts.packages, class_scripts, scratch_work_root(self, 'skill-agent-flying-time-rea-'),
                                   (SKILL_AGENT_CLASS_OBJECT,))
        served = {item['object']: agents.effect_agent(item['object']) for item in package.exports if item['className'] == SKILL_AGENT_CLASS_NAME}
        self.assertEqual(len(served), REA_SKILL_AGENT_COUNT)
        self.assertEqual({agent['resolution'] for agent in served.values()}, {EXACT_QUALIFIED_RESOLUTION})
        authored = {name: agent['flyingTime']['seconds'] for name, agent in served.items()
                    if agent['flyingTime']['status'] == AUTHORED_FLYING_TIME_STATUS}
        self.assertEqual(len(authored), REA_AUTHORED_AGENT_COUNT)
        self.assertEqual(authored_agent_flying_times_sha256(authored), REA_AUTHORED_AGENT_FLYING_TIMES_SHA256)
        unauthored = [agent['flyingTime'] for name, agent in served.items() if name not in authored]
        self.assertEqual(unauthored, [{'status': 'absent', 'reason': FLYING_TIME_UE_ZERO_REASON_PREFIX + SKILL_AGENT_CLASS_OBJECT}]
                         * (REA_SKILL_AGENT_COUNT - REA_AUTHORED_AGENT_COUNT))


if __name__ == '__main__':
    unittest.main()
