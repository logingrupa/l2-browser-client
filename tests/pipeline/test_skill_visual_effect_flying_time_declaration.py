from __future__ import annotations

from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from native_assets_lib.class_defaults import ReferenceClientClassScripts, read_class_field_declarations
from native_catalog.unreal_class_sources import UELIB
from reference_client_guard import REFERENCE_CLIENT_LOCK_PATH
from synthetic_class_scripts import scratch_work_root

CONVERSION_CLIENT_ROOT = Path('E:/Lineage2-client')
SKILL_EFFECT_PACKAGE_NAME = 'Skill'
SKILL_VISUAL_EFFECT_CLASS_NAME = 'SkillVisualEffect'
SKILL_VISUAL_EFFECT_CLASS_OBJECT = 'Engine.SkillVisualEffect'
FLYING_TIME_FIELD = 'FlyingTime'


@unittest.skipUnless(CONVERSION_CLIENT_ROOT.is_dir() and REFERENCE_CLIENT_LOCK_PATH.is_file() and UELIB.is_file(),
                     'needs --client E:/Lineage2-client, the committed reference client lock and the pinned UELib')
class SkillVisualEffectFlyingTimeDeclarationTests(unittest.TestCase):
    def test_skill_effect_agents_use_the_engine_skill_visual_effect_class(self):
        class_scripts = ReferenceClientClassScripts(CONVERSION_CLIENT_ROOT)
        _, package = class_scripts.packages.get(SKILL_EFFECT_PACKAGE_NAME)
        agent_class_objects = {item['classObject'] for item in package.exports if item['className'] == SKILL_VISUAL_EFFECT_CLASS_NAME}
        self.assertEqual(agent_class_objects, {SKILL_VISUAL_EFFECT_CLASS_OBJECT})

    def test_engine_skill_visual_effect_declares_flying_time_as_float(self):
        declarations = read_class_field_declarations(SKILL_VISUAL_EFFECT_CLASS_OBJECT, scratch_work_root(self, 'skill-visual-effect-flying-time-'),
                                                     ReferenceClientClassScripts(CONVERSION_CLIENT_ROOT))
        flying_time_declarations = [declaration for declaration in declarations if declaration.field.casefold() == FLYING_TIME_FIELD.casefold()]
        self.assertEqual([(declaration.field, declaration.declared_type, declaration.declaring_class) for declaration in flying_time_declarations],
                         [(FLYING_TIME_FIELD, 'float', SKILL_VISUAL_EFFECT_CLASS_OBJECT)])


if __name__ == '__main__':
    unittest.main()
