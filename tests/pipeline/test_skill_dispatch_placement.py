import copy
import json
from pathlib import Path
import re
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from actors.skill_dispatch_placement import (SkillDispatchPlacementError, has_stage_placement, named_placement_gaps,
                                             validate_skill_dispatch_placement, validate_stage_placement)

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
                         dict.fromkeys(('fadeOutStartRule', 'sizeScaleArg4', 'sizeScaleExtraFactor')))
        self.assertEqual({field: shot[field] for field in shot['gaps']}, dict.fromkeys(('attach', 'sizeScaleExtraFactor')))

    def test_the_init_placement_ports_the_verified_attachment_lifespan_and_lifetime_values(self):
        init = POWER_STRIKE_DISPATCH['reviewedObservations']['init']['placement']
        self.assertEqual((init['spawnLocationSource'], init['authoredLocationApplied'], init['attachBone'], init['attachMode'],
                          init['attachNoneNameFallbackBoneIndex']), ('caster.Location', False, 'caster.RightHandBone', 0, 2))
        self.assertEqual(init['attachFixture'], {'mesh': 'MFighter_m000_f', 'boneName': 'Weapon_R_Bone', 'boneIndex': 33,
                                                 'noneFallbackBoneName': 'bip01_spine'})
        self.assertEqual((init['rotEmitter'], init['rotPerSecond'], init['lifeSpanDestroyThreshold'], init['particleLifetimeOffsetSeconds']),
                         (False, [0, 0, 0], 9.999999747378752e-05, 1.0))

    def test_the_init_placement_ports_the_pc2_adjust_life_gate_and_normal_cast_end(self):
        init = POWER_STRIKE_DISPATCH['reviewedObservations']['init']['placement']
        self.assertEqual(init['adjustLifeGate'], {'emitterNonNull': True, 'actorIsPawn': True, 'spawnSecondActorArgumentNonNull': True,
                                                  'casterMagicAniStatus': 0, 'lifetimeFixture': {'shotTimeSeconds': 1.0800000429153442,
                                                                                                'particleLifetimeSeconds': 2.0799999237060547}})
        self.assertEqual(init['normalCastEndCleanup'], 'clear-references-without-destroy-emitters-end-by-lifespan-or-auto-destroy')
        self.assertEqual((init['claimKeys']['adjustLifeGate'], init['claimKeys']['normalCastEndCleanup']), ('pc2/Q2/adjust-gate', 'pc2/Q3/normal-end'))

    def test_the_init_placement_ends_the_init_emitter_by_its_own_lifespan_and_finalize_only_drops_the_reference(self):
        init = POWER_STRIKE_DISPATCH['reviewedObservations']['init']['placement']
        self.assertEqual(init['cleanupOnFinalize'], 'drop-reference-init-ends-by-own-lifespan')
        self.assertEqual(init['claimKeys']['cleanupOnFinalize'],
                         ['pc4/Q1/init-ended-by-lifespan-not-finalize', 'pc4/Q1/finalize-loops-walk-0x370'])

    def test_the_init_placement_records_the_pc5_enrollment_words_of_the_power_strike_init_call(self):
        init = POWER_STRIKE_DISPATCH['reviewedObservations']['init']['placement']
        self.assertEqual(init['effectActorEnrollmentWords'], {'word13': 0, 'word14': 1})
        self.assertEqual(init['claimKeys']['effectActorEnrollmentWords'], 'pc5/Q5/init-call-literals')
        self.assertEqual(POWER_STRIKE_DISPATCH['reviewedObservations']['init']['caseVA'], '0x104f5e83')
        self.assertNotIn('effectActorEnrollmentWords', POWER_STRIKE_DISPATCH['reviewedObservations']['shot']['placement'])

    def test_the_shot_placement_aims_from_the_caster_on_both_branches(self):
        shot = POWER_STRIKE_DISPATCH['reviewedObservations']['shot']['placement']
        self.assertEqual((shot['requiresPendingNotify'], shot['branches'], shot['locationRule'], shot['rotationRule']),
                         (2, ['primary-target', 'associated-targets'], 'target-minus-rotator-forward-times-half-radius',
                          'rotation-of-target-minus-caster'))
        self.assertNotIn('unitDirection', POWER_STRIKE_DISPATCH['reviewedObservations']['shot']['spawnArgs'][4])

    def test_the_placed_values_cite_the_claims_that_state_them(self):
        init, shot = (POWER_STRIKE_DISPATCH['reviewedObservations'][stage]['placement']['claimKeys'] for stage in ('init', 'shot'))
        self.assertEqual((init['lifeSpanSource'], init['lifeSpanCountdownRule']), ('pc1/Q3/c init LifeSpan destroy', 'pc1b/Q3/pc1b-3-lifespan'))
        self.assertEqual((shot['rotationRule'], shot['forwardFromIntegerRotator']),
                         (['pc1b/Q7/associated-aim', 'pc1b/Q7/single-branch-correction'], 'pc1b/Q7/fixture'))

    def test_the_named_placement_gaps_are_listed_by_stage(self):
        self.assertEqual(named_placement_gaps(POWER_STRIKE_DISPATCH),
                         ['init.fadeOutStartRule', 'init.sizeScaleArg4', 'init.sizeScaleExtraFactor', 'shot.attach', 'shot.sizeScaleExtraFactor'])

    def test_no_placed_value_carries_the_fade_start_fixture_without_a_verified_rule(self):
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
                self.assert_stage_refused('init', placement, f'field {field} contradicts its verified claim')
        placement = power_strike_placement('shot')
        placement['branches'] = ['primary-target', 'primary-target']
        self.assert_stage_refused('shot', placement, 'field branches contradicts its verified claim')

    def test_a_boolean_or_a_number_that_contradicts_its_verified_claim_is_refused(self):
        for stage, field, value, claim_key in (('init', 'authoredLocationApplied', True, 'pc1/Q4/spawn-location'),
                                               ('init', 'drawScaleAppliedToParticles', True, 'pc1/Q5/drawscale-not-applied'),
                                               ('init', 'childDrawScaleApplied', True, 'pc1/Q4/per-frame-transform'),
                                               ('init', 'rotEmitter', True, 'pc1b/Q2/defaults-zero'),
                                               ('init', 'rotPerSecond', [0, 100, 0], 'pc1b/Q2/defaults-zero'),
                                               ('init', 'relativeLocation', [0, 0, 1], 'pc1/Q4/per-frame-transform'),
                                               ('init', 'attachMode', 1, 'pc1/Q4/attach-call-and-index2'),
                                               ('init', 'lifeSpanDestroyThreshold', 1e-3, 'pc1b/Q3/pc1b-3-lifespan'),
                                               ('shot', 'sizeScaleDivisor', 11, 'pc1/Q5/setsizescale-gate'),
                                               ('shot', 'requiresPendingNotify', 1, 'pc1b/Q7/shot-branch-select'),
                                               ('shot', 'actorDtScaledBySpeedRate', True, 'pc1/Q3/a SpeedRate'),
                                               ('shot', 'forwardFromIntegerRotator', False, 'pc1b/Q7/fixture')):
            with self.subTest(stage=stage, field=field):
                placement = power_strike_placement(stage)
                placement[field] = value
                self.assert_stage_refused(stage, placement, f"field {field} contradicts its verified claim '{claim_key}'")

    def test_an_adjust_life_gate_or_a_normal_cast_end_that_contradicts_pc2_is_refused(self):
        adjust_gate = POWER_STRIKE_DISPATCH['reviewedObservations']['init']['placement']['adjustLifeGate']
        lifetime_fixture = adjust_gate['lifetimeFixture']
        for field, value, claim_key in (('adjustLifeGate', None, 'pc2/Q2/adjust-gate'),
                                        ('adjustLifeGate', 'onCasterMagicAniStatusZero', 'pc2/Q2/adjust-gate'),
                                        ('adjustLifeGate', {**adjust_gate, 'emitterNonNull': False}, 'pc2/Q2/adjust-gate'),
                                        ('adjustLifeGate', {**adjust_gate, 'casterMagicAniStatus': 5}, 'pc2/Q2/adjust-gate'),
                                        ('adjustLifeGate', {**adjust_gate, 'lifetimeFixture': {**lifetime_fixture, 'particleLifetimeSeconds': 2.08}},
                                         'pc2/Q2/adjust-gate'),
                                        ('normalCastEndCleanup', None, 'pc2/Q3/normal-end'),
                                        ('normalCastEndCleanup', 'magic-cancel-destroys-last-to-first', 'pc2/Q3/normal-end')):
            with self.subTest(field=field, value=value):
                placement = power_strike_placement('init')
                placement[field] = value
                self.assert_stage_refused('init', placement, f"field {field} contradicts its verified claim '{claim_key}'")
        for field in ('adjustLifeGate', 'normalCastEndCleanup'):
            with self.subTest(claim=field):
                miscited = power_strike_placement('init')
                miscited['claimKeys'][field] = 'pc1b/Q6/cleanup'
                self.assert_stage_refused('init', miscited, f"field {field} cites 'pc1b/Q6/cleanup', not its verified claim")
                renamed_gap = power_strike_placement('init')
                renamed_gap['gaps'][field] = 'unverified'
                self.assert_stage_refused('init', renamed_gap, 'gaps must name exactly the null gap fields')

    def test_enrollment_words_that_contradict_the_pc5_init_call_literals_are_refused(self):
        for value in ({'word13': 1, 'word14': 1}, {'word13': 0, 'word14': 0}, {'word13': 0, 'word14': True}, {'word14': 1}, None):
            with self.subTest(value=value):
                placement = power_strike_placement('init')
                placement['effectActorEnrollmentWords'] = value
                self.assert_stage_refused('init', placement, "field effectActorEnrollmentWords contradicts its verified claim 'pc5/Q5/init-call-literals'")
        miscited = power_strike_placement('init')
        miscited['claimKeys']['effectActorEnrollmentWords'] = 'pc4/Q2/final-spawn-flag'
        self.assert_stage_refused('init', miscited, "field effectActorEnrollmentWords cites 'pc4/Q2/final-spawn-flag', not its verified claim")
        absent = power_strike_placement('init')
        del absent['effectActorEnrollmentWords']
        self.assert_stage_refused('init', absent, "missing fields \\['effectActorEnrollmentWords'\\]")
        on_shot = power_strike_placement('shot')
        on_shot['effectActorEnrollmentWords'] = {'word13': 0, 'word14': 0}
        self.assert_stage_refused('shot', on_shot, "unknown fields \\['effectActorEnrollmentWords'\\]")

    def test_an_init_cleanup_that_destroys_the_init_emitter_at_finalize_is_refused(self):
        lifespan_end_claims = ['pc4/Q1/init-ended-by-lifespan-not-finalize', 'pc4/Q1/finalize-loops-walk-0x370']
        for value in ('destroy-bone-attached', None):
            with self.subTest(value=value):
                placement = power_strike_placement('init')
                placement['cleanupOnFinalize'] = value
                self.assert_stage_refused('init', placement, re.escape(f'field cleanupOnFinalize contradicts its verified claim {lifespan_end_claims!r}'))
        miscited = power_strike_placement('init')
        miscited['claimKeys']['cleanupOnFinalize'] = 'pc1/Q4/finalize-clear-cancel'
        self.assert_stage_refused('init', miscited, "field cleanupOnFinalize cites 'pc1/Q4/finalize-clear-cancel', not its verified claim")

    def test_a_named_gap_given_a_value_is_refused(self):
        for stage, field, value in (('init', 'fadeOutStartRule', 'shot-time-plus-0.7'),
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
        self.assert_stage_refused('init', unverified, "field attachBone cites 'pc1/Q4/emitter-rotation-branch-for-s_u002_a', not its verified claim")
        uncited_aim = power_strike_placement('shot')
        uncited_aim['claimKeys']['rotationRule'] = 'pc1b/Q7/associated-aim'
        self.assert_stage_refused('shot', uncited_aim, 'field rotationRule cites')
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
