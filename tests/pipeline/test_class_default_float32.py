from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from actors import projectile_class_default_recipe, skill_agent_flying_time
from native_assets_lib import class_default_float32, class_defaults
from native_assets_lib.class_default_float32 import Float32ValueError, float32_value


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

    def test_the_float32_module_only_validates_numbers_and_leaves_the_provenance_names_to_the_class_default_reader(self):
        self.assertFalse(hasattr(class_default_float32, 'UE_ZERO_PROVENANCE'))
        self.assertEqual(class_defaults.CLASS_DEFAULT_PROVENANCES,
                         (class_defaults.AUTHORED_PROVENANCE, class_defaults.CLASS_DEFAULT_PROVENANCE, class_defaults.UE_ZERO_PROVENANCE))

    def test_the_projectile_recipe_and_the_skill_agent_reader_share_the_one_guard_and_the_class_default_reader_provenance(self):
        for module in (projectile_class_default_recipe, skill_agent_flying_time):
            self.assertIs(module.float32_value, class_default_float32.float32_value)
            self.assertIs(module.UE_ZERO_PROVENANCE, class_defaults.UE_ZERO_PROVENANCE)


if __name__ == '__main__':
    unittest.main()
