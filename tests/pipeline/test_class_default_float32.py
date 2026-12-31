from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from actors import projectile_class_default_recipe, skill_agent_flying_time
from native_assets_lib import class_default_float32
from native_assets_lib.class_default_float32 import UE_ZERO_PROVENANCE, Float32ValueError, float32_value
from native_assets_lib.class_defaults import CLASS_DEFAULT_PROVENANCES


class ClassDefaultFloat32Tests(unittest.TestCase):
    def test_a_round_trip_through_float32_widens_the_class_default_text_and_keeps_integral_values(self):
        self.assertEqual(float32_value(0.1, 'Synthetic.Field'), 0.10000000149011612)
        self.assertEqual(float32_value(2, 'Synthetic.Field'), 2.0)

    def test_a_value_outside_float32_a_non_finite_value_and_a_value_that_is_not_a_number_are_refused_with_the_label(self):
        with self.assertRaisesRegex(Float32ValueError, '^Synthetic.Field 1e\\+39 lies outside float32$'):
            float32_value(1e39, 'Synthetic.Field')
        with self.assertRaisesRegex(Float32ValueError, '^Synthetic.Field inf is not finite$'):
            float32_value(float('inf'), 'Synthetic.Field')
        for value in (True, '1.5', None):
            with self.assertRaisesRegex(Float32ValueError, f'^Synthetic.Field is not a number: {value!r}$'):
                float32_value(value, 'Synthetic.Field')

    def test_the_ue_zero_provenance_is_the_one_the_class_default_reader_serves(self):
        self.assertIn(UE_ZERO_PROVENANCE, CLASS_DEFAULT_PROVENANCES)

    def test_the_projectile_recipe_and_the_skill_agent_reader_share_the_one_guard_and_the_one_provenance(self):
        for module in (projectile_class_default_recipe, skill_agent_flying_time):
            self.assertIs(module.float32_value, class_default_float32.float32_value)
            self.assertIs(module.UE_ZERO_PROVENANCE, class_default_float32.UE_ZERO_PROVENANCE)


if __name__ == '__main__':
    unittest.main()
