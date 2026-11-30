import json

STAGE_PLACEMENT_FIELD = 'placement'
CLAIM_KEYS_FIELD = 'claimKeys'
NAMED_GAPS_FIELD = 'gaps'
PLACED_STAGES = ('init', 'shot')
SHOT_AIM_CLAIM_KEYS = ['pc1b/Q7/associated-aim', 'pc1b/Q7/single-branch-correction']
INIT_LIFESPAN_END_CLAIM_KEYS = ['pc4/Q1/init-ended-by-lifespan-not-finalize', 'pc4/Q1/finalize-loops-walk-0x370']
BOTH_STAGES_VERIFIED_VALUES = {
    'drawScaleAppliedToParticles': (False, 'pc1/Q5/drawscale-not-applied'),
    'sizeScaleGateRule': ('arg4-nonzero-and-radius-over-11', 'pc1/Q5/setsizescale-gate'),
    'sizeScaleDivisor': (9, 'pc1/Q5/setsizescale-gate'),
    'particleDtScaledBySpeedRate': (True, 'pc1b/Q3/emitter-time-scale'),
    'actorDtScaledBySpeedRate': (False, 'pc1/Q3/a SpeedRate'),
    'autoReplayAtRuntime': (False, 'pc1/Q3/d AutoDestroy gate'),
}
INIT_VERIFIED_VALUES = {
    'spawnLocationSource': ('caster.Location', 'pc1/Q4/spawn-location'),
    'authoredLocationApplied': (False, 'pc1/Q4/spawn-location'),
    'attachBone': ('caster.RightHandBone', 'pc1/Q4/attach-call-and-index2'),
    'attachMode': (0, 'pc1/Q4/attach-call-and-index2'),
    'attachNoneNameFallbackBoneIndex': (2, 'pc1/Q4/attach-call-and-index2'),
    'attachLookupFailureFallback': (None, 'pc1/Q4/attach-call-and-index2'),
    'attachFixture': ({'mesh': 'MFighter_m000_f', 'boneName': 'Weapon_R_Bone', 'boneIndex': 33, 'noneFallbackBoneName': 'bip01_spine'},
                      'pc1/Q4/attach-call-and-index2'),
    'attachTransformRule': ('bone-origin-plus-bone-rotation-times-relative', 'pc1/Q4/per-frame-transform'),
    'relativeLocation': ([0, 0, 0], 'pc1/Q4/per-frame-transform'),
    'relativeRotation': ([0, 0, 0], 'pc1/Q4/per-frame-transform'),
    'childDrawScaleApplied': (False, 'pc1/Q4/per-frame-transform'),
    'rotationSource': ('bone-ortho-rotation-per-frame', 'pc1b/Q2/attachment-rotation-branch'),
    'rotEmitter': (False, 'pc1b/Q2/defaults-zero'),
    'rotPerSecond': ([0, 0, 0], 'pc1b/Q2/defaults-zero'),
    'lifeSpanSource': ('shot-time', 'pc1/Q3/c init LifeSpan destroy'),
    'lifeSpanCountdownRule': ('f32-subtract-unscaled-dt', 'pc1b/Q3/pc1b-3-lifespan'),
    'lifeSpanDestroyThreshold': (9.999999747378752e-05, 'pc1b/Q3/pc1b-3-lifespan'),
    'particleLifetimeOffsetSeconds': (1.0, 'pc1/Q3/b adjust setters'),
    'particleLifetimeRule': ('f32-shot-time-plus-offset', 'pc1/Q3/b adjust setters'),
    'adjustLifeGate': ({'emitterNonNull': True, 'actorIsPawn': True, 'spawnSecondActorArgumentNonNull': True, 'casterMagicAniStatus': 0,
                        'lifetimeFixture': {'shotTimeSeconds': 1.0800000429153442, 'particleLifetimeSeconds': 2.0799999237060547}},
                       'pc2/Q2/adjust-gate'),
    'cleanupOnFinalize': ('drop-reference-init-ends-by-own-lifespan', INIT_LIFESPAN_END_CLAIM_KEYS),
    'normalCastEndCleanup': ('clear-references-without-destroy-emitters-end-by-lifespan-or-auto-destroy', 'pc2/Q3/normal-end'),
    'effectActorEnrollmentWords': ({'word13': 0, 'word14': 1}, 'pc5/Q5/init-call-literals'),
    **BOTH_STAGES_VERIFIED_VALUES,
}
SHOT_VERIFIED_VALUES = {
    'requiresPendingNotify': (2, 'pc1b/Q7/shot-branch-select'),
    'branches': (['primary-target', 'associated-targets'], 'pc1b/Q7/shot-branch-select'),
    'locationRule': ('target-minus-rotator-forward-times-half-radius', 'pc1b/Q7/formula'),
    'rotationRule': ('rotation-of-target-minus-caster', SHOT_AIM_CLAIM_KEYS),
    'forwardFromIntegerRotator': (True, 'pc1b/Q7/fixture'),
    'targetLocationIsCylinderCentre': (True, 'pc1b/Q5/cylinder-checks'),
    'sizeScaleApplied': (False, 'pc1/Q5/setsizescale-gate'),
    **BOTH_STAGES_VERIFIED_VALUES,
}
INIT_NAMED_GAP_FIELDS = ('fadeOutStartRule', 'sizeScaleArg4', 'sizeScaleExtraFactor')
SHOT_NAMED_GAP_FIELDS = ('attach', 'sizeScaleExtraFactor')
VERIFIED_VALUES_BY_STAGE = {'init': INIT_VERIFIED_VALUES, 'shot': SHOT_VERIFIED_VALUES}
NAMED_GAP_FIELDS_BY_STAGE = {'init': INIT_NAMED_GAP_FIELDS, 'shot': SHOT_NAMED_GAP_FIELDS}


class SkillDispatchPlacementError(ValueError):
    pass


def canonical_placement_value(value):
    return json.dumps(value, sort_keys=True)


def is_non_empty_text(value):
    return isinstance(value, str) and bool(value.strip())


def require_named_gaps(label, placement, gap_fields):
    named_gaps = placement[NAMED_GAPS_FIELD]
    if not (isinstance(named_gaps, dict) and all(is_non_empty_text(reason) for reason in named_gaps.values())):
        raise SkillDispatchPlacementError(f'{label} gaps must map each field to non-empty text')
    if set(named_gaps) != set(gap_fields):
        raise SkillDispatchPlacementError(f'{label} gaps must name exactly the null gap fields {sorted(gap_fields)}: {sorted(named_gaps)}')


def require_verified_claim_keys(label, placement, verified_values):
    claim_keys = placement[CLAIM_KEYS_FIELD]
    if not isinstance(claim_keys, dict) or set(claim_keys) != set(verified_values):
        cited = sorted(claim_keys) if isinstance(claim_keys, dict) else claim_keys
        raise SkillDispatchPlacementError(f'{label} claimKeys must cite every field that is not a named gap: {cited}')
    for field, (_, claim_key) in verified_values.items():
        if canonical_placement_value(claim_keys[field]) != canonical_placement_value(claim_key):
            raise SkillDispatchPlacementError(f'{label} field {field} cites {claim_keys[field]!r}, not its verified claim {claim_key!r}')


def validate_stage_placement(stage, placement):
    label = f'placement {stage}'
    verified_values, gap_fields = VERIFIED_VALUES_BY_STAGE[stage], NAMED_GAP_FIELDS_BY_STAGE[stage]
    expected_fields = set(verified_values) | set(gap_fields) | {CLAIM_KEYS_FIELD, NAMED_GAPS_FIELD}
    if not isinstance(placement, dict):
        raise SkillDispatchPlacementError(f'{label} must be an object')
    if set(placement) != expected_fields:
        unknown, missing = sorted(set(placement) - expected_fields), sorted(expected_fields - set(placement))
        raise SkillDispatchPlacementError(f'{label} has unknown fields {unknown} and missing fields {missing}')
    for field in gap_fields:
        if placement[field] is not None:
            raise SkillDispatchPlacementError(f'{label} field {field} must stay null: it is a named gap until a verified claim covers it')
    for field, (verified_value, claim_key) in verified_values.items():
        if canonical_placement_value(placement[field]) != canonical_placement_value(verified_value):
            raise SkillDispatchPlacementError(f'{label} field {field} contradicts its verified claim {claim_key!r}: '
                                              f'{placement[field]!r}, verified {verified_value!r}')
    require_verified_claim_keys(label, placement, verified_values)
    require_named_gaps(label, placement, gap_fields)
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


def named_placement_gaps(source_dispatch):
    return [f'{stage}.{field}' for stage in PLACED_STAGES
            for field in source_dispatch['reviewedObservations'][stage][STAGE_PLACEMENT_FIELD][NAMED_GAPS_FIELD]]
