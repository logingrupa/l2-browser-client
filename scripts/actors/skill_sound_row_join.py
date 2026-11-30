from native_assets_lib import combat_audio_bundle

ROW_ORDINAL_FIELD = 'rowOrdinal'
SKILL_SOUND_STAGE_FIELD = 'stage'
SKILL_SOUND_MEMBER_NUMERIC_NAMES = {'volume': 'soundVolume', 'radius': 'soundRadius'}
SKILL_SOUND_SELECTION_KIND = 'skill'
SKILL_SOUND_CATALOG_ROW_FIELDS = ('skillId', 'level', ROW_ORDINAL_FIELD)
SKILL_SOUND_IDENTITY_FIELDS = ('skill_id', 'skill_level')
SKILL_SOUND_ROW_IDENTICAL_PAIR_REASON_PREFIX = 'skillsound-row-identical-pair-ordinal-unrecorded:'


class SkillSoundRowJoinError(ValueError):
    pass


def skill_sound_member_native_numeric_fields(record):
    if SKILL_SOUND_STAGE_FIELD not in record:
        return {}
    return {'nativeNumeric': {numeric_name: record[member_name]['fieldName'] for member_name, numeric_name in SKILL_SOUND_MEMBER_NUMERIC_NAMES.items()}}


def skill_sound_stage_by_role(binding):
    return {role: route[0][SKILL_SOUND_STAGE_FIELD] for role, route in sorted(binding['routes'].items())
            if isinstance(route, list) and SKILL_SOUND_STAGE_FIELD in route[0]}


def skill_sound_catalog_fields(bundle_config):
    actor_rows = bundle_config['actorRows']
    if [actor_row['kind'] for actor_row in actor_rows] != [SKILL_SOUND_SELECTION_KIND]:
        return {}
    return {**{field: actor_rows[0][field] for field in SKILL_SOUND_CATALOG_ROW_FIELDS},
            'stageByRole': skill_sound_stage_by_role(bundle_config['routes'][actor_rows[0]['table']])}


def skill_sound_row_identity(sound_row):
    return tuple(sound_row[field] for field in SKILL_SOUND_IDENTITY_FIELDS)


def skill_sound_row_ordinals_by_identity(skill_sound_rows):
    ordinals_by_identity = {}
    for row_ordinal, sound_row in enumerate(skill_sound_rows):
        ordinals_by_identity.setdefault(skill_sound_row_identity(sound_row), []).append(row_ordinal)
    return ordinals_by_identity


def same_identity_skill_sound_rows(skill_sound_rows, ordinals_by_identity, row_ordinal):
    identity = skill_sound_row_identity(skill_sound_rows[row_ordinal])
    return [skill_sound_rows[ordinal] for ordinal in ordinals_by_identity[identity] if ordinal != row_ordinal]


def skill_sound_row_identity_match(sound_row):
    return [{'pointer': f'/{field}', 'value': sound_row[field]} for field in SKILL_SOUND_IDENTITY_FIELDS]


def skill_sound_row_identical_pair_reason(sound_row, same_identity_rows):
    identical_row_count = 1 + sum(other_row == sound_row for other_row in same_identity_rows)
    return f'{SKILL_SOUND_ROW_IDENTICAL_PAIR_REASON_PREFIX}{identical_row_count}' if identical_row_count > 1 else None


def skill_sound_row_match(sound_row, same_identity_rows):
    match, still_matching = skill_sound_row_identity_match(sound_row), list(same_identity_rows)
    for field, value in sound_row.items():
        if not still_matching:
            break
        narrowed = [other_row for other_row in still_matching if other_row.get(field) == value]
        if isinstance(value, str) and len(narrowed) < len(still_matching):
            match.append({'pointer': f'/{field}', 'value': value})
            still_matching = narrowed
    row_name = f'skillsoundgrp row of skill {sound_row["skill_id"]} level {sound_row["skill_level"]}'
    if still_matching:
        raise SkillSoundRowJoinError(f'{row_name} shares every sound name column with {len(still_matching)} other rows')
    try:
        return combat_audio_bundle.conditions(match, 'match')
    except ValueError as error:
        raise SkillSoundRowJoinError(f'{row_name} needs {len(match)} match conditions that the combat audio builder refuses: {error}') from error
