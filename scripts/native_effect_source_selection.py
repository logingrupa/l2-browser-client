import copy
from typing import NamedTuple

from actors.weapon_effect_classes import WEAPONGRP_EFFECT_FIELD
from native_catalog.table_layouts.skillgrp_table_layout import SKILLGRP_TABLE_LAYOUT
from native_catalog.table_layouts.skillsoundgrp_table_layout import SKILLSOUNDGRP_TABLE_LAYOUT
from native_catalog.table_layouts.weapongrp_table_layout import WEAPONGRP_TABLE_LAYOUT
from native_catalog.tables import decode_table
from native_catalog.ue2 import FormatError
from native_catalog.unreal_class_sources import skill_actions

EFFECT_SOURCE_TABLE_LAYOUTS = (SKILLGRP_TABLE_LAYOUT, SKILLSOUNDGRP_TABLE_LAYOUT, WEAPONGRP_TABLE_LAYOUT)
DESCRIPTION_ACTION_STATUS = 'verified-native-description-action'
REVIEWED_DISPATCH_STATUS = 'verified-reviewed-native-dispatch'
WEAPONGRP_EFFECT_COLUMN_STATUS = 'verified-weapongrp-effect-column'
CANDIDATE_STATUS = 'candidate-unverified'
VERIFIED_ASSOCIATION_STATUSES = (DESCRIPTION_ACTION_STATUS, REVIEWED_DISPATCH_STATUS, WEAPONGRP_EFFECT_COLUMN_STATUS)


class EffectSourceRows(NamedTuple):
    graph_rows: dict
    rows_file: str
    decoded_tables: tuple
    description_row: dict
    sound_row: dict
    manifest_binding: dict
    association_support_field: str

    def table_sources(self):
        return [{key: value for key, value in table.items() if key != 'data'} for table in self.decoded_tables]


def select_exact_skill_and_sound_rows(skill_table, sound_table, skill_id, level):
    result = []
    for table, key in ((skill_table, 'skill'), (sound_table, 'skillsound')):
        rows = [row for row in table['data'][key]
            if row['skill_id'] == skill_id and row['skill_level'] == level]
        if len(rows) != 1:
            raise FormatError('Exact native skill/level and sound rows must each be unique')
        result.append(copy.deepcopy(rows[0]))
    return tuple(result)


def select_weapon_rows_naming_the_effect_class(weapon_table, item_ids, effect_object):
    selected = []
    for item_id in item_ids:
        rows = [row for row in weapon_table['data']['item'] if row['object_id'] == item_id]
        if len(rows) != 1:
            raise FormatError(f'weapongrp must hold exactly one row for item {item_id}')
        if rows[0][WEAPONGRP_EFFECT_FIELD].casefold() != effect_object.casefold():
            raise FormatError(f'weapongrp row of item {item_id} does not name the effect class {effect_object}')
        selected.append(copy.deepcopy(rows[0]))
    return selected


def effect_source_rows(client, recipe):
    if 'weaponRows' in recipe:
        weapon_table = decode_table(client, WEAPONGRP_TABLE_LAYOUT)
        item_ids = recipe['weaponRows']['itemIds']
        weapon_rows = select_weapon_rows_naming_the_effect_class(weapon_table, item_ids, recipe['effectClasses'][0]['object'])
        return EffectSourceRows({'weaponRows': weapon_rows}, 'source/weapon-rows.json', (weapon_table,), {}, {}, {'itemIds': item_ids},
                                'weaponAssociationVerified')
    skill_table, sound_table = decode_table(client, SKILLGRP_TABLE_LAYOUT), decode_table(client, SKILLSOUNDGRP_TABLE_LAYOUT)
    skill, sounds = select_exact_skill_and_sound_rows(skill_table, sound_table, recipe['skillId'], recipe['level'])
    return EffectSourceRows({'skillRow': skill, 'soundRow': sounds}, 'source/skill-rows.json', (skill_table, sound_table), skill, sounds,
                            {'skillId': recipe['skillId'], 'level': recipe['level']}, 'skillAssociationVerified')


def unbound_association(recipe, verified_by_description):
    if verified_by_description:
        return DESCRIPTION_ACTION_STATUS, 'skillgrp.description -> SkillVisualEffect action -> EffectClass'
    if 'weaponRows' in recipe:
        return WEAPONGRP_EFFECT_COLUMN_STATUS, f'weapongrp.{WEAPONGRP_EFFECT_FIELD} -> Class'
    return CANDIDATE_STATUS, 'Explicit recipe class; native skill dispatch and visual equivalence are unverified'


def select_effect_roots(packages, recipe, skill, dispatch=None):
    root, stages, other, verified = None, [], [], {}
    description = skill.get('description')
    if description:
        if not isinstance(description, str) or '.' not in description:
            raise FormatError('Nonempty skill description is not a qualified visual-effect reference')
        root, package, item = packages.resolve(description, 'SkillVisualEffect')
        stages, other = skill_actions(package, item)
        for stage in stages:
            value = stage['properties'].get('EffectClass')
            if not isinstance(value, dict) or not value.get('object'):
                raise FormatError('Native skill action lacks an explicit effect-class reference')
            record, _, _ = packages.resolve(value['object'], 'Class')
            verified[record['object'].casefold()] = record
            stage['effectObject'] = record['object']
    records = dict(verified)
    for candidate in recipe.get('effectClasses', []):
        record, _, _ = packages.resolve(candidate['object'], 'Class')
        if record['packageSha256'] != candidate['packageSha256']:
            raise FormatError('Candidate source package differs from recipe pin: ' + candidate['object'])
        records[record['object'].casefold()] = record
    if not records:
        raise FormatError('No effect class: empty native description needs an explicit pinned candidate recipe')
    associations = []
    for key in sorted(records):
        bindings = [item for item in dispatch['bindings'] if item['effectObject'].casefold() == key] if dispatch else []
        status, evidence = unbound_association(recipe, key in verified)
        association = {'effectObject': records[key]['object'], 'status': status, 'evidence': evidence}
        if bindings:
            association.update(status=REVIEWED_DISPATCH_STATUS,
                dispatchStages=[item['stage'] for item in bindings],
                evidence='Pinned native binary and reviewed switch/class-literal checks; live behavior remains unverified')
        associations.append(association)
    return root, stages, other, [records[key] for key in sorted(records)], associations
