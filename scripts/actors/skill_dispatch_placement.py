import math

STAGE_PLACEMENT_FIELD = 'placement'
CLAIM_KEYS_FIELD = 'claimKeys'
NAMED_GAPS_FIELD = 'gaps'
PLACED_STAGES = ('init', 'shot')
VERIFIED_CLAIM_KEYS = frozenset({
    'pc1/Q3/a SpeedRate', 'pc1/Q3/b adjust setters', 'pc1/Q3/d AutoDestroy gate', 'pc1/Q4/spawn-location', 'pc1/Q4/attach-call-and-index2',
    'pc1/Q4/per-frame-transform', 'pc1/Q4/finalize-clear-cancel', 'pc1/Q5/drawscale-not-applied', 'pc1/Q5/setsizescale-gate',
    'pc1b/Q2/defaults-zero', 'pc1b/Q2/attachment-rotation-branch', 'pc1b/Q3/pc1b-3-lifespan', 'pc1b/Q3/emitter-time-scale',
    'pc1b/Q5/cylinder-checks', 'pc1b/Q7/shot-branch-select', 'pc1b/Q7/formula', 'pc1b/Q7/associated-aim'})
SHOT_BRANCHES = ('primary-target', 'associated-targets')
ATTACH_FIXTURE_FIELDS = ('mesh', 'boneName', 'boneIndex', 'noneFallbackBoneName')


class SkillDispatchPlacementError(ValueError):
    pass


def is_named_gap(value):
    return value is None


def is_verified_absence(value):
    return value is None


def is_boolean(value):
    return type(value) is bool


def is_false(value):
    return value is False


def is_finite_number(value):
    return type(value) in (int, float) and math.isfinite(value)


def is_non_negative_integer(value):
    return type(value) is int and value >= 0


def is_vector_of_three_numbers(value):
    return isinstance(value, list) and len(value) == 3 and all(is_finite_number(component) for component in value)


def is_non_empty_text(value):
    return isinstance(value, str) and bool(value.strip())


def is_one_of(*allowed_values):
    return lambda value: isinstance(value, str) and value in allowed_values


def is_attach_fixture(value):
    return (isinstance(value, dict) and set(value) == set(ATTACH_FIXTURE_FIELDS) and is_non_empty_text(value['mesh'])
            and is_non_empty_text(value['boneName']) and is_non_negative_integer(value['boneIndex'])
            and is_non_empty_text(value['noneFallbackBoneName']))


def is_list_of_unique_shot_branches(value):
    return isinstance(value, list) and bool(value) and len(set(value)) == len(value) and all(branch in SHOT_BRANCHES for branch in value)


BOTH_STAGES_FIELD_CHECKS = {
    'drawScaleAppliedToParticles': is_boolean,
    'sizeScaleGateRule': is_one_of('arg4-nonzero-and-radius-over-11'),
    'sizeScaleDivisor': is_finite_number,
    'sizeScaleExtraFactor': is_named_gap,
    'particleDtScaledBySpeedRate': is_boolean,
    'actorDtScaledBySpeedRate': is_boolean,
    'autoReplayAtRuntime': is_boolean,
}
INIT_FIELD_CHECKS = {
    'spawnLocationSource': is_one_of('caster.Location'),
    'authoredLocationApplied': is_false,
    'attachBone': is_one_of('caster.RightHandBone'),
    'attachMode': is_non_negative_integer,
    'attachNoneNameFallbackBoneIndex': is_non_negative_integer,
    'attachLookupFailureFallback': is_verified_absence,
    'attachFixture': is_attach_fixture,
    'attachTransformRule': is_one_of('bone-origin-plus-bone-rotation-times-relative'),
    'relativeLocation': is_vector_of_three_numbers,
    'relativeRotation': is_vector_of_three_numbers,
    'childDrawScaleApplied': is_boolean,
    'rotationSource': is_one_of('bone-ortho-rotation-per-frame'),
    'rotEmitter': is_boolean,
    'rotPerSecond': is_vector_of_three_numbers,
    'lifeSpanSource': is_one_of('shot-time'),
    'lifeSpanCountdownRule': is_one_of('f32-subtract-unscaled-dt'),
    'lifeSpanDestroyThreshold': is_finite_number,
    'particleLifetimeOffsetSeconds': is_finite_number,
    'particleLifetimeRule': is_one_of('f32-shot-time-plus-offset'),
    'adjustLifeGate': is_named_gap,
    'fadeOutStartRule': is_named_gap,
    'cleanupOnFinalize': is_one_of('destroy-bone-attached'),
    'normalCastEndCleanup': is_named_gap,
    'sizeScaleArg4': is_named_gap,
    **BOTH_STAGES_FIELD_CHECKS,
}
SHOT_FIELD_CHECKS = {
    'requiresPendingNotify': is_non_negative_integer,
    'branches': is_list_of_unique_shot_branches,
    'locationRule': is_one_of('target-minus-rotator-forward-times-half-radius'),
    'rotationRule': is_one_of('rotation-of-target-minus-caster'),
    'forwardFromIntegerRotator': is_boolean,
    'targetLocationIsCylinderCentre': is_boolean,
    'attach': is_named_gap,
    'sizeScaleApplied': is_boolean,
    **BOTH_STAGES_FIELD_CHECKS,
}
FIELD_CHECKS_BY_STAGE = {'init': INIT_FIELD_CHECKS, 'shot': SHOT_FIELD_CHECKS}


def named_gap_fields(field_checks):
    return {field for field, check in field_checks.items() if check is is_named_gap}


def require_text_map(placement, map_field, label):
    entries = placement[map_field]
    if not (isinstance(entries, dict) and all(is_non_empty_text(value) for value in entries.values())):
        raise SkillDispatchPlacementError(f'{label} {map_field} must map each field to non-empty text')
    return entries


def validate_stage_placement(stage, placement):
    label = f'placement {stage}'
    field_checks = FIELD_CHECKS_BY_STAGE[stage]
    expected_fields = set(field_checks) | {CLAIM_KEYS_FIELD, NAMED_GAPS_FIELD}
    if not isinstance(placement, dict):
        raise SkillDispatchPlacementError(f'{label} must be an object')
    if set(placement) != expected_fields:
        unknown, missing = sorted(set(placement) - expected_fields), sorted(expected_fields - set(placement))
        raise SkillDispatchPlacementError(f'{label} has unknown fields {unknown} and missing fields {missing}')
    for field, check in field_checks.items():
        if check is is_named_gap and placement[field] is not None:
            raise SkillDispatchPlacementError(f'{label} field {field} must stay null: it is a named gap until a verified claim covers it')
        if not check(placement[field]):
            raise SkillDispatchPlacementError(f'{label} field {field} holds a refused value: {placement[field]!r}')
    claim_keys = require_text_map(placement, CLAIM_KEYS_FIELD, label)
    named_gaps = require_text_map(placement, NAMED_GAPS_FIELD, label)
    gap_fields = named_gap_fields(field_checks)
    if set(named_gaps) != gap_fields:
        raise SkillDispatchPlacementError(f'{label} gaps must name exactly the null gap fields {sorted(gap_fields)}: {sorted(named_gaps)}')
    if set(claim_keys) != set(field_checks) - gap_fields:
        raise SkillDispatchPlacementError(f'{label} claimKeys must cite every field that is not a named gap: {sorted(claim_keys)}')
    unverified = sorted(key for key in claim_keys.values() if key not in VERIFIED_CLAIM_KEYS)
    if unverified:
        raise SkillDispatchPlacementError(f'{label} cites claims that are not verified: {unverified}')
    return placement


def validate_skill_dispatch_placement(source_dispatch):
    observations = source_dispatch['reviewedObservations']
    misplaced = sorted(stage for stage, observation in observations.items()
                       if stage not in PLACED_STAGES and isinstance(observation, dict) and STAGE_PLACEMENT_FIELD in observation)
    if misplaced:
        raise SkillDispatchPlacementError(f'placement is reviewed only for the stages {list(PLACED_STAGES)}, not {misplaced}')
    for stage in PLACED_STAGES:
        observation = observations.get(stage)
        if not (isinstance(observation, dict) and STAGE_PLACEMENT_FIELD in observation):
            raise SkillDispatchPlacementError(f'reviewed observation {stage} has no placement block')
        validate_stage_placement(stage, observation[STAGE_PLACEMENT_FIELD])
    return source_dispatch


def has_stage_placement(source_dispatch):
    return source_dispatch is not None and any(isinstance(observation, dict) and STAGE_PLACEMENT_FIELD in observation
                                               for observation in source_dispatch['reviewedObservations'].values())
