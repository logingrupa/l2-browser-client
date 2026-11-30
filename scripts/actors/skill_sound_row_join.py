SKILL_SOUND_STAGE_FIELD = 'stage'
SKILL_SOUND_MEMBER_NUMERIC_NAMES = {'volume': 'soundVolume', 'radius': 'soundRadius'}
SKILL_SOUND_SELECTION_KIND = 'skill'
SKILL_SOUND_LOOKUP_FIELDS = ('skillId', 'level')
SKILL_SOUND_ROW_ORDINAL_FIELD = 'rowOrdinal'


def actor_row_table_rows(rows, actor_row):
    candidates = [rows[actor_row[SKILL_SOUND_ROW_ORDINAL_FIELD]]] if SKILL_SOUND_ROW_ORDINAL_FIELD in actor_row else rows
    return [row for row in candidates if all(row.get(item['pointer'].lstrip('/')) == item['value'] for item in actor_row['match'])]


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
    return {**{field: actor_rows[0][field] for field in SKILL_SOUND_LOOKUP_FIELDS},
            'stageByRole': skill_sound_stage_by_role(bundle_config['routes'][actor_rows[0]['table']])}
