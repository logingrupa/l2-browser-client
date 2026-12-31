from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
import native_effect_recipe as effect_recipe
import native_effect_source_selection as source_selection
from native_catalog.ue2 import FormatError


def skill_recipe():
    return {'schemaVersion': 1, 'id': 'interlude:skill:3:raw-candidate', 'skillId': 3, 'level': 1,
        'effectClasses': [{'object': 'Effects.Power', 'packageSha256': 'a' * 64}]}


def weapon_recipe():
    return {'schemaVersion': 1, 'id': 'interlude:weapon-effect-class:LineageEffect.e_u034_p',
        'weaponRows': {'table': 'weapongrp', 'field': 'effect', 'itemIds': [4028]},
        'effectClasses': [{'object': 'LineageEffect.e_u034_p', 'packageSha256': 'a' * 64}]}


def weapon_row(item_id, effect):
    return {'object_id': item_id, 'effect': effect}


class WeaponRowRecipeTests(unittest.TestCase):
    def test_a_weapon_row_recipe_without_a_skill_validates_and_selects_its_class_through_the_weapongrp_effect_column(self):
        recipe = effect_recipe.validated_effect_recipe(weapon_recipe())
        class Packages:
            def resolve(self, reference, expected):
                return {'object': reference, 'packageSha256': 'a' * 64}, None, None
        root, stages, _, records, associations = source_selection.select_effect_roots(Packages(), recipe, {})
        self.assertEqual((root, stages, [record['object'] for record in records]), (None, [], ['LineageEffect.e_u034_p']))
        self.assertEqual(associations, [{'effectObject': 'LineageEffect.e_u034_p', 'status': 'verified-weapongrp-effect-column',
            'evidence': 'weapongrp.effect -> Class'}])

    def test_a_weapon_row_recipe_naming_a_skill_or_a_source_dispatch_is_refused(self):
        for extra in ({'skillId': 3}, {'level': 1}, {'skillId': 3, 'level': 1}, {'sourceDispatch': {}}):
            with self.subTest(extra=extra), self.assertRaisesRegex(FormatError, 'names no skill row and no source dispatch'):
                effect_recipe.validated_effect_recipe({**weapon_recipe(), **extra})

    def test_a_weapon_row_recipe_pins_exactly_one_class_and_one_weapongrp_effect_column(self):
        two_classes = weapon_recipe()
        two_classes['effectClasses'].append({'object': 'LineageEffect.NSpear', 'packageSha256': 'a' * 64})
        with self.assertRaisesRegex(FormatError, 'pins exactly one effect class'):
            effect_recipe.validated_effect_recipe(two_classes)
        for weapon_rows in ({'table': 'armorgrp', 'field': 'effect', 'itemIds': [4028]}, {'table': 'weapongrp', 'field': 'mesh', 'itemIds': [4028]},
                            {'table': 'weapongrp', 'field': 'effect'}):
            with self.subTest(weapon_rows=weapon_rows), self.assertRaisesRegex(FormatError, 'weaponRows requires table weapongrp'):
                effect_recipe.validated_effect_recipe({**weapon_recipe(), 'weaponRows': weapon_rows})
        for item_ids in ([], [0], [5127, 4028], [4028, 4028], ['4028']):
            with self.subTest(item_ids=item_ids), self.assertRaisesRegex(FormatError, 'sorted unique positive integers'):
                effect_recipe.validated_effect_recipe({**weapon_recipe(), 'weaponRows': {'table': 'weapongrp', 'field': 'effect', 'itemIds': item_ids}})

    def test_a_skill_recipe_still_needs_its_skill_and_level(self):
        for missing in ('skillId', 'level'):
            with self.subTest(missing=missing), self.assertRaisesRegex(FormatError, 'positive integer ' + missing):
                effect_recipe.validated_effect_recipe({key: value for key, value in skill_recipe().items() if key != missing})

    def test_the_weapon_branch_refuses_an_absent_or_repeated_item_row_and_a_row_naming_another_class(self):
        for rows, message in (([weapon_row(5127, 'LineageEffect.NSpear')], 'exactly one row for item 4028'),
                              ([weapon_row(4028, 'LineageEffect.e_u034_p')] * 2, 'exactly one row for item 4028'),
                              ([weapon_row(4028, 'LineageEffect.NSpear')], 'does not name the effect class LineageEffect.e_u034_p')):
            with self.subTest(message=message, rows=len(rows)), self.assertRaisesRegex(FormatError, message):
                source_selection.select_weapon_rows_naming_the_effect_class({'data': {'item': rows}}, [4028], 'LineageEffect.e_u034_p')
        selected = source_selection.select_weapon_rows_naming_the_effect_class({'data': {'item': [weapon_row(4028, 'lineageeffect.E_U034_P')]}},
                                                                                [4028], 'LineageEffect.e_u034_p')
        self.assertEqual(selected, [weapon_row(4028, 'lineageeffect.E_U034_P')])


if __name__ == '__main__':
    unittest.main()
