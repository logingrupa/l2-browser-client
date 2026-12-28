import re

from native_animation_families import effective_records

ANIMATION_RATE_ABSENT_VALUE = 0
ANIMATION_RATE_ABSENT_VALUE_READ_AS = 1
ANIMATION_RATE_ROW_ABSENT_REASON = 'animation-rate-row-absent'
ANIMATION_RATE_ROW_WITHOUT_INDEX_REASON = 'animation-rate-row-without-index'
ANIMATION_RATE_ROW_PAST_WEAPON_TYPES_REASON = 'animation-rate-row-past-weapon-types'
ANIMATION_RATE_VALUE_UNPARSED_REASON = 'animation-rate-value-unparsed'
ANIMATION_RATE_DECIMAL_PATTERN = re.compile(r'[0-9]+(?:\.[0-9]+)?')
ANIMATION_RATE_KEY_SUFFIX = 'animrate'
ANIMATION_RATE_LIMITATION = (
    'Atk01AnimRate, Atk02AnimRate, Atk03AnimRate, RunAnimRate and WalkAnimRate are the localized Engine.Pawn float[8] arrays by weapon type '
    '(AR-1 q1, RW-2 q4), read from the class section, the last row of a repeated key winning (LOC-1). A slot without a row is 0, which the '
    'getters read as 1; a parent class value is not followed and a value that is not a plain decimal stays null. npc_speed, the water factor '
    'and NonAttackSpeedRate (RW-2 q4) apply at runtime.')


def animation_rate_value(text):
    return float(text) if ANIMATION_RATE_DECIMAL_PATTERN.fullmatch(text) else None


def animation_rate_row_reason(row, weapon_type_count):
    if row['index'] is None:
        return ANIMATION_RATE_ROW_WITHOUT_INDEX_REASON
    if row['index'] >= weapon_type_count:
        return ANIMATION_RATE_ROW_PAST_WEAPON_TYPES_REASON
    if animation_rate_value(row['value']) is None:
        return ANIMATION_RATE_VALUE_UNPARSED_REASON
    return None


def animation_rate_rows(records, rate_arrays):
    arrays_by_folded_name = {array.casefold(): array for array in rate_arrays}
    return [(arrays_by_folded_name[row['arrayName'].casefold()], row) for row in effective_records(records)
            if row['arrayName'].casefold() in arrays_by_folded_name]


def unread_animation_rate_rows(records, rate_arrays):
    folded_rate_arrays = {array.casefold() for array in rate_arrays}
    return [{'key': row['key'], 'text': row['value'], 'line': row['line']} for row in effective_records(records)
            if row['arrayName'].casefold().endswith(ANIMATION_RATE_KEY_SUFFIX) and row['arrayName'].casefold() not in folded_rate_arrays]


def unread_animation_rate_row_limitations(section, unread_rows):
    if not unread_rows:
        return []
    rows = ', '.join(f'{row["key"]}={row["text"]} (line {row["line"]})' for row in unread_rows)
    return [f'The {section} rate rows {rows} lie outside the served rate arrays and are not served: no answer names their reader.']


def animation_rate_array(rows, weapon_type_count):
    values, served_rows = [ANIMATION_RATE_ABSENT_VALUE] * weapon_type_count, []
    for row in sorted(rows, key=lambda row: row['index']):
        values[row['index']] = animation_rate_value(row['value'])
        reason = animation_rate_row_reason(row, weapon_type_count)
        served_rows.append({'index': row['index'], 'key': row['key'], 'text': row['value'], 'line': row['line'], **({'reason': reason} if reason else {})})
    authored_indexes = {row['index'] for row in rows}
    return {'values': values, 'rows': served_rows,
            'absent': {'indexes': [index for index in range(weapon_type_count) if index not in authored_indexes],
                       'reason': ANIMATION_RATE_ROW_ABSENT_REASON}}


def section_animation_rates(records, rate_arrays, weapon_type_count):
    rows_by_array = {array: [] for array in rate_arrays}
    for array, row in animation_rate_rows(records, rate_arrays):
        if row['index'] is not None and row['index'] < weapon_type_count:
            rows_by_array[array].append(row)
    return {array: animation_rate_array(rows, weapon_type_count) for array, rows in rows_by_array.items()}
