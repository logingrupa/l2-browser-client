import copy
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from actors.skill_dispatch_placement import (SkillDispatchPlacementError, has_stage_placement, validate_skill_dispatch_placement,
                                             validate_stage_placement)

POWER_STRIKE_RECIPE = json.loads((ROOT / 'recipes/native-power-strike.json').read_text(encoding='utf-8'))
POWER_STRIKE_DISPATCH = POWER_STRIKE_RECIPE['sourceDispatch']


def power_strike_dispatch():
    return copy.deepcopy(POWER_STRIKE_DISPATCH)


def power_strike_placement(stage):
    return power_strike_dispatch()['reviewedObservations'][stage]['placement']


class PowerStrikePlacementTests(unittest.TestCase):
    def test_the_committed_power_strike_placement_is_accepted_and_keeps_every_named_gap_null(self):
        self.assertIs(validate_skill_dispatch_placement(POWER_STRIKE_DISPATCH), POWER_STRIKE_DISPATCH)
        init, shot = (POWER_STRIKE_DISPATCH['reviewedObservations'][stage]['placement'] for stage in ('init', 'shot'))
        self.assertEqual({field: init[field] for field in init['gaps']},
                         dict.fromkeys(('adjustLifeGate', 'fadeOutStartRule', 'normalCastEndCleanup', 'sizeScaleArg4', 'sizeScaleExtraFactor')))
        self.assertEqual({field: shot[field] for field in shot['gaps']}, dict.fromkeys(('attach', 'sizeScaleExtraFactor')))

    def test_the_init_placement_ports_the_verified_attachment_lifespan_and_lifetime_values(self):
        init = POWER_STRIKE_DISPATCH['reviewedObservations']['init']['placement']
        self.assertEqual((init['spawnLocationSource'], init['authoredLocationApplied'], init['attachBone'], init['attachMode'],
                          init['attachNoneNameFallbackBoneIndex']), ('caster.Location', False, 'caster.RightHandBone', 0, 2))
        self.assertEqual(init['attachFixture'], {'mesh': 'MFighter_m000_f', 'boneName': 'Weapon_R_Bone', 'boneIndex': 33,
                                                 'noneFallbackBoneName': 'bip01_spine'})
        self.assertEqual((init['rotEmitter'], init['rotPerSecond'], init['lifeSpanDestroyThreshold'], init['particleLifetimeOffsetSeconds']),
                         (False, [0, 0, 0], 9.999999747378752e-05, 1.0))

    def test_the_shot_placement_aims_from_the_caster_on_both_branches(self):
        shot = POWER_STRIKE_DISPATCH['reviewedObservations']['shot']['placement']
        self.assertEqual((shot['requiresPendingNotify'], shot['branches'], shot['locationRule'], shot['rotationRule']),
                         (2, ['primary-target', 'associated-targets'], 'target-minus-rotator-forward-times-half-radius',
                          'rotation-of-target-minus-caster'))
        self.assertNotIn('unitDirection', POWER_STRIKE_DISPATCH['reviewedObservations']['shot']['spawnArgs'][4])

    def test_no_placed_value_carries_the_unverified_fade_start_fixture(self):
        placed_values = [{field: value for field, value in POWER_STRIKE_DISPATCH['reviewedObservations'][stage]['placement'].items()
                          if field not in ('claimKeys', 'gaps')} for stage in ('init', 'shot')]
        self.assertNotIn('1.78', json.dumps(placed_values))


class RefusedPlacementTests(unittest.TestCase):
    def assert_stage_refused(self, stage, placement, message):
        with self.assertRaisesRegex(SkillDispatchPlacementError, message):
            validate_stage_placement(stage, placement)

    def test_an_unknown_or_a_missing_field_is_refused(self):
        unknown = power_strike_placement('init')
        unknown['fadeOutStartSeconds'] = None
        self.assert_stage_refused('init', unknown, "unknown fields \\['fadeOutStartSeconds'\\]")
        missing = power_strike_placement('shot')
        del missing['locationRule']
        self.assert_stage_refused('shot', missing, "missing fields \\['locationRule'\\]")

    def test_a_value_of_the_wrong_type_or_an_unlisted_rule_is_refused(self):
        for field, value in (('attachMode', '0'), ('attachMode', True), ('rotPerSecond', [0, 0]), ('lifeSpanDestroyThreshold', float('nan')),
                             ('attachTransformRule', 'bone-origin'), ('attachFixture', {'mesh': 'MFighter_m000_f'})):
            with self.subTest(field=field, value=value):
                placement = power_strike_placement('init')
                placement[field] = value
                self.assert_stage_refused('init', placement, f'field {field} holds a refused value')
        placement = power_strike_placement('shot')
        placement['branches'] = ['primary-target', 'primary-target']
        self.assert_stage_refused('shot', placement, 'field branches holds a refused value')

    def test_an_applied_authored_location_is_refused(self):
        placement = power_strike_placement('init')
        placement['authoredLocationApplied'] = True
        self.assert_stage_refused('init', placement, 'field authoredLocationApplied holds a refused value')

    def test_a_named_gap_given_a_value_is_refused(self):
        for stage, field, value in (('init', 'adjustLifeGate', 'onCasterMagicAniStatusZero'), ('init', 'fadeOutStartRule', 'shot-time-plus-0.7'),
                                    ('init', 'sizeScaleExtraFactor', 1.0), ('shot', 'sizeScaleExtraFactor', 1.0), ('shot', 'attach', 'none')):
            with self.subTest(stage=stage, field=field):
                placement = power_strike_placement(stage)
                placement[field] = value
                self.assert_stage_refused(stage, placement, f'field {field} must stay null')

    def test_a_placed_value_must_cite_a_verified_claim_and_each_gap_must_be_named(self):
        uncited = power_strike_placement('init')
        del uncited['claimKeys']['attachBone']
        self.assert_stage_refused('init', uncited, 'claimKeys must cite every field')
        unverified = power_strike_placement('init')
        unverified['claimKeys']['attachBone'] = 'pc1/Q4/emitter-rotation-branch-for-s_u002_a'
        self.assert_stage_refused('init', unverified, 'cites claims that are not verified')
        unnamed = power_strike_placement('shot')
        del unnamed['gaps']['attach']
        self.assert_stage_refused('shot', unnamed, 'gaps must name exactly the null gap fields')

    def test_a_dispatch_without_both_stage_placements_or_with_another_stage_placement_is_refused(self):
        without_shot = power_strike_dispatch()
        del without_shot['reviewedObservations']['shot']['placement']
        with self.assertRaisesRegex(SkillDispatchPlacementError, 'reviewed observation shot has no placement block'):
            validate_skill_dispatch_placement(without_shot)
        preshot = power_strike_dispatch()
        preshot['reviewedObservations']['preshot']['placement'] = {}
        with self.assertRaisesRegex(SkillDispatchPlacementError, "not \\['preshot'\\]"):
            validate_skill_dispatch_placement(preshot)

    def test_only_a_dispatch_with_a_placement_block_counts_as_placed(self):
        self.assertTrue(has_stage_placement(POWER_STRIKE_DISPATCH))
        unplaced = power_strike_dispatch()
        for observation in unplaced['reviewedObservations'].values():
            observation.pop('placement', None)
        self.assertFalse(has_stage_placement(unplaced))
        self.assertFalse(has_stage_placement(None))


if __name__ == '__main__':
    unittest.main()
