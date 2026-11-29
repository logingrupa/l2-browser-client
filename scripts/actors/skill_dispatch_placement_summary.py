from actors.skill_dispatch_placement import (SkillDispatchPlacementError, has_stage_placement, named_placement_gaps,
                                             validate_skill_dispatch_placement)
from native_catalog.ue2 import FormatError

UNPLACED_DISPATCH_VALIDATION_SCOPE = ('Pinned binary, reviewed switch selectors/targets, class literals and authored defaults only; observations are '
    'retained review metadata, not executed behavior.')
PLACED_DISPATCH_VALIDATION_SCOPE = ('Pinned binary, reviewed switch selectors/targets, class literals and authored defaults; each init and shot '
    'placement value is checked against the verified pc1 or pc1b value and claim key pinned in scripts/actors/skill_dispatch_placement.py, and '
    'each named gap stays null; other observations are retained review metadata, not executed behavior.')
UNPLACED_DISPATCH_GAP_REASON = ('Reviewed source dispatch and attachment observations are retained; live attachment, conditional placement and '
    'lifecycle behavior remain unverified.')
UNDISPATCHED_GAP_REASON = 'Native C++ skill dispatch, attachment and trail formulas are not recovered.'


def placed_dispatch_gap_reason(dispatch):
    return ('Reviewed init and shot placement (spawn location, bone attachment, LifeSpan, shot location and rotation) is ported from verified '
            f'pc1 and pc1b claims; the named placement gaps {", ".join(named_placement_gaps(dispatch))} and sequencing beyond the init and '
            'shot stages remain unverified.')


def validate_placement_when_present(dispatch):
    if not has_stage_placement(dispatch):
        return
    try:
        validate_skill_dispatch_placement(dispatch)
    except SkillDispatchPlacementError as error:
        raise FormatError('Dispatch placement refused: ' + str(error)) from error


def dispatch_validation_scope(dispatch):
    return PLACED_DISPATCH_VALIDATION_SCOPE if has_stage_placement(dispatch) else UNPLACED_DISPATCH_VALIDATION_SCOPE


def native_attachment_and_dispatch_gap_reason(dispatch):
    if dispatch is None:
        return UNDISPATCHED_GAP_REASON
    return placed_dispatch_gap_reason(dispatch) if has_stage_placement(dispatch) else UNPLACED_DISPATCH_GAP_REASON
