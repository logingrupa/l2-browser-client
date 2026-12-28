import json

from native_assets_lib.finite_vectors import VECTOR_AXES

PRE_PIVOT_ZERO_ANSWER = 'RW-2 q5'
PRE_PIVOT_ZERO_ANSWER_SHA256 = 'bc8a5196f773e22f0ad9562ac4de59659602529bfd8adac176fbd40e4b304738'
PRE_PIVOT_UNPORTED_WRITERS = (('APawn::Crouch', '0x10617f40'), ('undo crouch', '0x10618340'), ('FNMonsterRaceInfo::SetPrePivot', '0x104bb9f0'))
PRE_PIVOT_ZERO_LIMITATION = (
    'PrePivot is (0, 0, 0) where no class of the chain authors it: RW-2 q5 read Actor +0x28c live as zero on MFighter0 and 25 spawned pawns, '
    'and no UserInfo, CharInfo, NpcInfo or SetPawnResource code writes it. APawn::Crouch 0x10617f40, the undo crouch at 0x10618340 and '
    'FNMonsterRaceInfo::SetPrePivot 0x104bb9f0 write it and are not ported.')


class PawnPrePivotError(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise PawnPrePivotError(message)


def pre_pivot_zero_vector():
    return {axis: 0 for axis in VECTOR_AXES}


def pre_pivot_zero_axis_values():
    return [pre_pivot_zero_vector()[axis] for axis in VECTOR_AXES]


def pre_pivot_zero_source():
    return {'answer': PRE_PIVOT_ZERO_ANSWER, 'answerSha256': PRE_PIVOT_ZERO_ANSWER_SHA256,
            'unportedWriters': [{'writer': writer, 'address': address} for writer, address in PRE_PIVOT_UNPORTED_WRITERS]}


def pre_pivot_zero_answer_identity(answer_payload):
    writer_addresses = [address for _, address in PRE_PIVOT_UNPORTED_WRITERS]
    claims = [claim for claim in json.loads(answer_payload)['claims']
              if all(address in claim['addresses'] and address in claim['pseudocode'] for address in writer_addresses)]
    require(len(claims) == 1, f'{PRE_PIVOT_ZERO_ANSWER} states no PrePivot writers at {", ".join(writer_addresses)}')
    live = claims[0]['fixture']['outputs']['live']
    require(live and all(entry['prePivot'] == pre_pivot_zero_axis_values() for entry in live),
            f'{PRE_PIVOT_ZERO_ANSWER} reads a live PrePivot other than (0, 0, 0)')
    return pre_pivot_zero_source()
