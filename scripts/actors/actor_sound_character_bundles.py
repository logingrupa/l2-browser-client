from collections import Counter
import json
from pathlib import Path
from typing import NamedTuple

from actors.actor_sound_bindings import (ATTACK_VOICE_GROUP_FIELD, ATTACK_VOICE_ROLE, attack_voice_group_bundle_key, character_sound_bundle_key,
                                         field_names_a_sound)
from actors.character_census_identity import CHARACTER_CENSUS_RELATIVE_PATH, CHARACTER_CENSUS_SCHEMA_VERSION, GAP_STATUS, PENDING_STATUS
from actors.character_store_records import CHARACTER_PLAYER_PROFILES_RECORD_ID, PLAYER_PROFILES_SLICE
from native_assets_lib.combat_audio_bundle import lookup
from native_store.catalog_writer import read_pinned_file, require_file_pin

CHARACTER_SOUND_TABLE_NAME = 'chargrp'
CHARACTER_BODY_MESH_POINTER = '/body_mesh/body_mesh1'
CHARACTER_CENSUS_ABSENT_REASON = 'character-census-absent'
CHARACTER_PROFILE_PENDING_REASON = 'character-profile-pending'
CHARACTER_PROFILE_NOT_SERVED_REASON = 'character-profile-not-served'
ATTACK_VOICE_GROUP_NAMES_NO_SOUND_REASON = 'character-attack-voice-group-names-no-sound'


class CharacterSoundBundlePlanError(ValueError):
    pass


class CharacterSoundBundlePlan(NamedTuple):
    actor_rows_by_key: dict
    report: dict


def pinned_manifest_profiles(store_root, record, label):
    payload = read_pinned_file(store_root, require_file_pin(record, 'manifest', 'manifestSha256', 'manifestBytes',
                                                            f'{label} manifest of {record["id"]}'))
    return json.loads(payload)['profiles']


def served_character_profiles(store_root, catalog):
    profiles = {}
    for record in catalog.get(PLAYER_PROFILES_SLICE, []):
        if record['id'] != CHARACTER_PLAYER_PROFILES_RECORD_ID:
            continue
        for profile in pinned_manifest_profiles(store_root, record, 'player profile'):
            if not (type(profile.get('chargrpIndex')) is int and profile['chargrpIndex'] >= 0):
                raise CharacterSoundBundlePlanError(f'served player profile {profile.get("id")!r} names no chargrpIndex')
            profiles[profile['chargrpIndex']] = profile
    return profiles


def character_actor_row(profile, chargrp_rows):
    chargrp_index = profile['chargrpIndex']
    if chargrp_index >= len(chargrp_rows):
        raise CharacterSoundBundlePlanError(f'served player profile {profile["id"]} names chargrp row {chargrp_index} outside the '
                                            f'{len(chargrp_rows)} decoded rows')
    body_mesh, found = lookup(chargrp_rows[chargrp_index], CHARACTER_BODY_MESH_POINTER)
    if not (found and isinstance(body_mesh, str) and body_mesh):
        raise CharacterSoundBundlePlanError(f'chargrp row {chargrp_index} of served player profile {profile["id"]} names no '
                                            f'{CHARACTER_BODY_MESH_POINTER}')
    return {'table': CHARACTER_SOUND_TABLE_NAME, 'kind': 'actor', 'label': f'{profile["name"]} (chargrp row {chargrp_index})',
            'catalogId': profile['catalogId'], 'sourceObject': profile['sourceObject'],
            'match': [{'pointer': CHARACTER_BODY_MESH_POINTER, 'value': body_mesh}]}


def attack_voice_group_actor_rows(character_bundle_key, actor_row, chargrp_row, binding):
    route = binding['routes'].get(ATTACK_VOICE_ROLE)
    if not isinstance(route, list):
        return {}, Counter()
    actor_rows_by_key, dropped = {}, Counter()
    for record in route:
        if field_names_a_sound(chargrp_row, record['fieldName']):
            actor_rows_by_key[attack_voice_group_bundle_key(character_bundle_key, record['member'])] = {**actor_row,
                                                                                                        ATTACK_VOICE_GROUP_FIELD: record['member']}
        else:
            dropped[ATTACK_VOICE_GROUP_NAMES_NO_SOUND_REASON] += 1
    return actor_rows_by_key, dropped


def character_census_skipped_reason(census_row):
    if census_row['profile'] == GAP_STATUS:
        return next(gap['reason'] for gap in census_row['gaps'] if gap['field'] == 'profile')
    if census_row['profile'] == PENDING_STATUS:
        return CHARACTER_PROFILE_PENDING_REASON
    return CHARACTER_PROFILE_NOT_SERVED_REASON


def skipped_character_bundles(project_root, served_chargrp_indexes, attack_voice_group_count, dropped_attack_voice_groups):
    report = {'count': len(served_chargrp_indexes), 'attackVoiceGroupCount': attack_voice_group_count,
              'droppedAttackVoiceGroupsByReason': dict(sorted(dropped_attack_voice_groups.items()))}
    census_path = Path(project_root) / CHARACTER_CENSUS_RELATIVE_PATH
    if not census_path.is_file():
        return {**report, 'skippedReason': CHARACTER_CENSUS_ABSENT_REASON, 'skippedByReason': {}}
    census = json.loads(census_path.read_bytes())
    if not (isinstance(census, dict) and census.get('schemaVersion') == CHARACTER_CENSUS_SCHEMA_VERSION and isinstance(census.get('rows'), list)
            and all(isinstance(row, dict) and type(row.get('chargrpIndex')) is int for row in census['rows'])):
        raise ValueError(f'{CHARACTER_CENSUS_RELATIVE_PATH} is not a character census v{CHARACTER_CENSUS_SCHEMA_VERSION} with indexed rows')
    skipped = Counter(character_census_skipped_reason(row) for row in census['rows']
                      if not row['padding'] and row['chargrpIndex'] not in served_chargrp_indexes)
    return {**report, 'skippedReason': None, 'skippedByReason': dict(sorted(skipped.items()))}


def planned_character_sound_bundles(run, catalog):
    profiles = served_character_profiles(run.store_root, catalog)
    actor_rows_by_key, group_actor_rows_by_key, dropped = {}, {}, Counter()
    if profiles:
        chargrp_rows = run.table(CHARACTER_SOUND_TABLE_NAME)['rows']
        binding = run.routes(CHARACTER_SOUND_TABLE_NAME)
        for chargrp_index, profile in sorted(profiles.items()):
            bundle_key = character_sound_bundle_key(chargrp_index)
            actor_rows_by_key[bundle_key] = character_actor_row(profile, chargrp_rows)
            group_rows, group_dropped = attack_voice_group_actor_rows(bundle_key, actor_rows_by_key[bundle_key], chargrp_rows[chargrp_index], binding)
            group_actor_rows_by_key.update(group_rows)
            dropped.update(group_dropped)
    report = skipped_character_bundles(run.project_root, set(profiles), len(group_actor_rows_by_key), dropped)
    return CharacterSoundBundlePlan({**actor_rows_by_key, **group_actor_rows_by_key}, report)
