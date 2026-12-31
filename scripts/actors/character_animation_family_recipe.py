import sys
from pathlib import Path

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

import argparse
import json
import re

from actors.animation_rate_rows import (ANIMATION_RATE_ABSENT_VALUE, ANIMATION_RATE_ABSENT_VALUE_READ_AS, ANIMATION_RATE_ROW_ABSENT_REASON,
                                        animation_rate_row_reason, animation_rate_rows, section_animation_rates, unread_animation_rate_rows)
from actors.pawn_pre_pivot import PRE_PIVOT_ZERO_ANSWER_SHA256, pre_pivot_zero_answer_identity
from actors.pinned_answer_files import pinned_bytes, require_lock_equal, sha256_hex
from native_animation_families import effective_records, imported_localized_name, section_records
from native_catalog.lineage2_ver111_text import decode_lineage2_ver111_text
from native_store.canonical_json import canonical_json_bytes
from native_store.verified_file_writes import replace_file
from reference_client_guard import require_reference_client

REPOSITORY_ROOT = SCRIPTS_ROOT.parent
CHARACTER_ANIMATION_FAMILIES_RELATIVE_PATH = 'recipes/actors/character-animation-families.json'
CHARACTER_ANIMATION_FAMILIES_KIND = 'character-animation-families'
CHARACTER_ANIMATION_FAMILIES_SCHEMA_VERSION = 1
VERIFIED_PLAYER_ANIMATIONS_FILE_NAME = 'verified-player-animations.md'
VERIFIED_PLAYER_ANIMATIONS_SHA256 = '65b02ba3295e5df3cca5d23d464acd7137470bc03e83e7409bdd06bfcb1d437d'
PLAYER_ANIMATION_ANSWER_FILE_NAME = 'player-animation-name-sources.json'
PLAYER_ANIMATION_ANSWER_SHA256 = 'fca99308fd6c0f3a6815bd02270fadc835e0f0fcd914952df715ad0f372d0bab'
PLAYER_ANIMATION_MANIFEST_RELATIVE_PATH = 'player-animations-rm7/manifest.json'
PLAYER_ANIMATION_MANIFEST_SHA256 = '5e2e5ac1102f3520a723f3dc5a96368ff9bbbea0701275bcefeea705b40e9098'
VERIFIED_CHARACTERS_FACTS_FILE_NAME = 'verified-characters.md'
VERIFIED_CHARACTERS_FACTS_SHA256 = '19fc5ff025305d19e9628fcb211b206fb26d928d7c4f05cf256fdc72cf530fb6'
ROOT_MESH_ANIMATION_REPLAY_RESULT_RELATIVE_PATH = 'q3-phase3-replay/replay-result.json'
ROOT_MESH_ANIMATION_REPLAY_RESULT_SHA256 = 'b8c23d0eb81b966baa017aea369c69a8b5a1964c382713890a2baf76c61c7e3a'
WAIT_SELECTION_ANSWER = 'RW-1 q1'
WAIT_TYPE_CHANGE_ANSWER = 'RW-2 q2'
SIT_DEATH_ANSWER = 'RW-3 q1'
WAIT_POSE_ANSWER_SHA256_BY_ANSWER = {WAIT_SELECTION_ANSWER: '0bbdaec379d0dce73c99ea005efa35a37afef372e36e6cee9432adf775c7aea2',
                                     WAIT_TYPE_CHANGE_ANSWER: 'ebae235e4e544eac2e7914b133eebd2bf67a44537c64c341e6de6fe69f8aa6c5',
                                     SIT_DEATH_ANSWER: 'f388d0c2753d1f87bd396f08e95c09c6604b5c953f0bd43a0192e9076172d1c7'}
WAIT_POSE_FAMILY_READERS = (
    {'family': 'ChairWaitAnimName', 'getter': 'APawn::GetCurWaitAnimName', 'address': '0x10617200', 'answer': WAIT_SELECTION_ANSWER,
     'pseudocodeRead': 'ChairWaitAnimName[w]'},
    {'family': 'ChairStandAnimName', 'getter': 'UGameEngine::OnChangeWaitType', 'address': '0x1049bbc0', 'answer': WAIT_TYPE_CHANGE_ANSWER,
     'pseudocodeRead': 'ChairStandAnimName[w]'},
    {'family': 'DeathStandAnimName', 'getter': 'UGameEngine::OnChangeWaitType', 'address': '0x1049bbc0', 'answer': WAIT_TYPE_CHANGE_ANSWER,
     'pseudocodeRead': 'DeathStandAnimName[w]'},
    {'family': 'SitDeathAnimName', 'getter': 'APawn::GetDeathAnimName', 'address': '0x10614b70', 'answer': SIT_DEATH_ANSWER,
     'pseudocodeRead': 'SitDeathAnimName(+0xe6c)[w]', 'replayRead': 'mov edx, dword ptr [esi + ecx*4 + 0xe6c]'},
    {'family': 'SitDeathWaitAnimName', 'getter': 'APawn::GetDeathWaitAnimName', 'address': '0x10614c60', 'answer': SIT_DEATH_ANSWER,
     'pseudocodeRead': '+0xe8c', 'replayRead': 'mov edx, dword ptr [esi + ecx*4 + 0xe8c]'})
ATTACK_RATE_ANSWER = 'AR-1 q1'
RUN_WALK_RATE_ANSWER = 'RW-2 q4'
ANIMATION_RATE_ANSWER_SHA256_BY_ANSWER = {ATTACK_RATE_ANSWER: 'cd2a0f9f00cf47b4d9c7d44591358242136aba9d8631b9c444440b88d522907e',
                                          RUN_WALK_RATE_ANSWER: '55c00668df1a50b19ca96f9f8a71c43b511f39aaeeae5edfebe80cf51bb63a18'}
ZERO_RATE_READ_AS_ONE_PSEUDOCODE_BY_ANSWER = {ATTACK_RATE_ANSWER: 'return x == 0 ? 1.0 : x', RUN_WALK_RATE_ANSWER: 'if r == 0: r = 1'}
NPC_CLASS_RATE_ROW_COUNT_BY_ANSWER = {ATTACK_RATE_ANSWER: lambda outputs: outputs['monsterRows'], RUN_WALK_RATE_ANSWER: lambda outputs: len(outputs['intRows'])}
ANIMATION_RATE_ARRAY_READERS = (
    {'array': 'Atk01AnimRate', 'getter': 'APawn::GetAtk01AnimRate', 'address': '0x103421c0', 'offset': '0x11a0', 'answer': ATTACK_RATE_ANSWER},
    {'array': 'Atk02AnimRate', 'getter': 'APawn::GetAtk02AnimRate', 'address': '0x10342200', 'offset': '0x11c0', 'answer': ATTACK_RATE_ANSWER},
    {'array': 'Atk03AnimRate', 'getter': 'APawn::GetAtk03AnimRate', 'address': '0x10342240', 'offset': '0x11e0', 'answer': ATTACK_RATE_ANSWER},
    {'array': 'RunAnimRate', 'getter': 'APawn::GetRunAnimRate', 'address': '0x1061fe20', 'offset': '0x1180', 'answer': RUN_WALK_RATE_ANSWER},
    {'array': 'WalkAnimRate', 'getter': 'APawn::GetWalkAnimRate', 'address': '0x1061fd60', 'offset': '0x1160', 'answer': RUN_WALK_RATE_ANSWER})
LOCALIZATION_RELATIVE_PATH = 'system/lineagewarrior.int'
LOCALIZATION_FILE_NAME = LOCALIZATION_RELATIVE_PATH.rsplit('/', 1)[1]
CLASS_LOCALIZATION_FILE_TEMPLATE = 'system/{}.int'
ENGINE_RELATIVE_PATH = 'system/engine.dll'
WEAPON_TYPE_SELECTOR_PROPERTY = 'Engine.Pawn.CurWeaponType'
GETTER_NAME_PREFIX = 'APawn::Get'
PASSED_VERIFICATION_STATUS = 'passed'
PROVEN_STATUS = 'proven'
ROOT_MESH_ANIMATION_FACT_PREFIX = "- The root mesh's animation is bound through "
FACTS_DATE = re.compile(r'^# .*\((\d{4}-\d{2}-\d{2})\)$', re.MULTILINE)
FACTS_WORKFLOW = re.compile(r'\bwf_[0-9a-f]{8}-[0-9a-f]{3}\b')
SOURCE_ROW_IDENTITY = 'line-{}'
CHARACTER_ANIMATION_FAMILY_RECIPE_DESCRIPTION = (
    'Generate recipes/actors/character-animation-families.json from the verified RM-7 player animation answer, the verified character '
    'facts with their root mesh replay, the RW-1 q1 and RW-2 q2 wait pose answers, the AR-1 q1 and RW-2 q4 animation rate answers, the '
    'RW-2 q5 PrePivot answer and the lock-equal system/lineagewarrior.int. '
    '--check compares and writes nothing.')


class CharacterAnimationFamilyRecipeError(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise CharacterAnimationFamilyRecipeError(f'{CHARACTER_ANIMATION_FAMILIES_RELATIVE_PATH}: {message}')


def replay_counts(replay, label):
    instructions, data = replay['instructions'], replay['data']
    require(instructions['checked'] == instructions['matched'] and not instructions['mismatches']
            and data['checked'] == data['matched'] and not data['mismatches'], f'the {label} replay records a mismatch')
    return {'instructions': {'checked': instructions['checked'], 'matched': instructions['matched']},
            'data': {'checked': data['checked'], 'matched': data['matched']}}


def replayed_file_sha256(replay, relative_path):
    entry = replay['files'].get(relative_path)
    require(entry is not None and entry['lockClass'] == 'equal' and entry['eMatchesLockE'] and entry['eMatchesLockImporta'],
            f'the replay read {relative_path} outside the lock')
    return entry['eSha256']


def facts_identity(file_name, facts_payload):
    text = facts_payload.decode('utf-8')
    dates = FACTS_DATE.findall(text)
    require(len(dates) == 1, f'{file_name} must name one date heading')
    return {'file': file_name, 'date': dates[0], 'workflows': sorted(set(FACTS_WORKFLOW.findall(text))), 'sha256': sha256_hex(facts_payload)}


def root_mesh_animation_fact(facts_payload):
    lines = [line for line in facts_payload.decode('utf-8').splitlines() if line.startswith(ROOT_MESH_ANIMATION_FACT_PREFIX)]
    require(len(lines) == 1, f'{VERIFIED_CHARACTERS_FACTS_FILE_NAME} must state the root mesh animation binding once')
    return lines[0][2:]


def root_mesh_animation_pairs(root_mesh_replay):
    pairs = root_mesh_replay['pairs']
    require(pairs and all(pair['boneNamesEqualInOrder'] and pair['fullExportConsumed'] and pair['rootMatchesStatedOffset']
                          and pair['bodyAnimation'] is None and pair['rootBoneCount'] == pair['bodyBoneCount'] for pair in pairs),
            'the root mesh replay holds a pair without equal bones or with a body animation')
    return [{'package': pair['package'], 'rootAnimation': pair['rootAnimation'], 'boneCount': pair['rootBoneCount']} for pair in pairs]


def answer_file_sha256(answer, file_name):
    matches = {entry['fileSha256'] for entry in answer['sources'] if entry['file'].replace('\\', '/').rsplit('/', 1)[-1].casefold() == file_name}
    require(len(matches) == 1, f'the answer names {len(matches)} hashes of {file_name}')
    return matches.pop()


def answer_mesh_types(answer):
    mesh_types = []
    for position, entry in enumerate(sorted(answer['meshTypeMapping'], key=lambda entry: entry['meshType'])):
        class_reference = entry['answer']
        require(entry['meshType'] == position and entry['status'] == PROVEN_STATUS and class_reference.count('.') == 1,
                f'mesh type entry {entry["id"]} is not a proven class in order')
        mesh_types.append({'meshType': position, 'class': class_reference, 'section': class_reference.split('.', 1)[1]})
    return mesh_types


def answer_profiles_by_slot(answer, mesh_types, weapon_types):
    profiles = {(profile['meshType'], profile['weaponType']): profile for profile in answer['perMeshTypeAndWeaponType']}
    require(len(profiles) == len(answer['perMeshTypeAndWeaponType']) == len(mesh_types) * len(weapon_types),
            'the answer profiles do not cover every mesh type and weapon type once')
    for (mesh_type, weapon_index), profile in profiles.items():
        require(profile['class'] == mesh_types[mesh_type]['class'] and profile['section'] == mesh_types[mesh_type]['section']
                and profile['weaponEnum'] == weapon_types[weapon_index], f'answer profile {mesh_type}/{weapon_index} names another class or weapon')
    return profiles


def answer_families(answer, profiles):
    family_sets = {tuple(profile['values']) for profile in profiles.values()}
    require(len(family_sets) == 1, 'the answer profiles hold different family sets')
    families = list(family_sets.pop())
    require(len(families) == answer['counts']['standardFamiliesPerProfile'], 'the answer family count differs from its stated count')
    return families


def family_getter_rows(answer, families):
    getters = {getter['name']: getter for getter in answer['getters']}
    rows = []
    for family in families:
        getter = getters.get(GETTER_NAME_PREFIX + family)
        require(getter is not None and getter['status'] == PROVEN_STATUS and getter['selector']['property'] == WEAPON_TYPE_SELECTOR_PROPERTY,
                f'the answer has no proven weapon-type getter of {family}')
        rows.append({'family': family, 'getter': getter['name'], 'address': getter['bodyVa'], 'selectorOffset': getter['selector']['offset']})
    require(len({row['selectorOffset'] for row in rows}) == 1, 'the family getters index different weapon-type offsets')
    return rows


def wait_pose_family_rows(wait_pose_answer_payloads, selector_offset):
    rows = []
    for reader in WAIT_POSE_FAMILY_READERS:
        claims = [claim for claim in json.loads(wait_pose_answer_payloads[reader['answer']])['claims']
                  if reader['address'] in claim['addresses'] and reader['pseudocodeRead'] in claim['pseudocode']
                  and reader['family'] in claim.get('answer', '') + claim['pseudocode']
                  and ('replayRead' not in reader or any(reader['replayRead'] in step.get('disasm', '') for step in claim.get('replay', [])))]
        require(claims and all(selector_offset in json.dumps(claim) for claim in claims),
                f'{reader["answer"]} states no {reader["family"]} read {reader["pseudocodeRead"]} with CurWeaponType {selector_offset} at {reader["address"]}')
        rows.append({'family': reader['family'], 'getter': reader['getter'], 'address': reader['address'], 'selectorOffset': selector_offset})
    return rows


def wait_pose_answer_identities(wait_pose_answer_payloads):
    return [{'answer': answer, 'sha256': sha256_hex(payload),
             'families': [reader['family'] for reader in WAIT_POSE_FAMILY_READERS if reader['answer'] == answer]}
            for answer, payload in wait_pose_answer_payloads.items()]


def animation_rate_answer_claim(rate_answer_payloads, reader, selector_offset):
    claims = [claim for claim in json.loads(rate_answer_payloads[reader['answer']])['claims']
              if reader['address'] in claim['addresses'] and reader['array'] in claim['answer'] and '+' + reader['offset'] in claim['pseudocode']
              and ZERO_RATE_READ_AS_ONE_PSEUDOCODE_BY_ANSWER[reader['answer']] in claim['pseudocode'] and selector_offset in json.dumps(claim)]
    require(len(claims) == 1, f'{reader["answer"]} states no {reader["array"]}[CurWeaponType {selector_offset}] read at {reader["address"]} '
                              f'+{reader["offset"]} with 0 read as 1')
    return claims[0]


def animation_rate_array_rows(rate_answer_payloads, selector_offset):
    for reader in ANIMATION_RATE_ARRAY_READERS:
        animation_rate_answer_claim(rate_answer_payloads, reader, selector_offset)
    return [{**reader, 'selectorOffset': selector_offset} for reader in ANIMATION_RATE_ARRAY_READERS]


def animation_rate_answer_identities(rate_answer_payloads, selector_offset):
    identities = []
    for answer, payload in rate_answer_payloads.items():
        readers = [reader for reader in ANIMATION_RATE_ARRAY_READERS if reader['answer'] == answer]
        outputs = animation_rate_answer_claim(rate_answer_payloads, readers[0], selector_offset)['fixture']['outputs']
        identities.append({'answer': answer, 'sha256': sha256_hex(payload), 'arrays': [reader['array'] for reader in readers],
                           'npcClassRows': NPC_CLASS_RATE_ROW_COUNT_BY_ANSWER[answer](outputs)})
    return identities


def require_player_rates_match_answers(rate_rows_by_section, rate_answer_payloads, selector_offset):
    attack_reader, run_walk_reader = (next(reader for reader in ANIMATION_RATE_ARRAY_READERS if reader['answer'] == answer)
                                      for answer in (ATTACK_RATE_ANSWER, RUN_WALK_RATE_ANSWER))
    attack_claim = animation_rate_answer_claim(rate_answer_payloads, attack_reader, selector_offset)
    run_walk_claim = animation_rate_answer_claim(rate_answer_payloads, run_walk_reader, selector_offset)
    attack_arrays = {reader['array'] for reader in ANIMATION_RATE_ARRAY_READERS if reader['answer'] == ATTACK_RATE_ANSWER}
    attack_rows = {(section, row['key'], row['value'], row['line']) for section, rows in rate_rows_by_section.items()
                   for array, row in rows if array in attack_arrays}
    outputs = attack_claim['fixture']['outputs']
    exceptions = {(row['section'], row['key'], row['value'], row['line']) for row in outputs['exceptions']
                  if row['file'].casefold() == LOCALIZATION_FILE_NAME}
    common_values = {value for _, _, value, _ in attack_rows - exceptions}
    require(len(attack_rows) == outputs['playerRows'] and exceptions <= attack_rows and len(common_values) <= 1
            and common_values <= set(attack_claim['answer'].split()), f'the player attack rate rows differ from {ATTACK_RATE_ANSWER}')
    run_walk_rows = [row for rows in rate_rows_by_section.values() for array, row in rows if array not in attack_arrays]
    require(not run_walk_rows and all(row['file'].casefold() != LOCALIZATION_FILE_NAME for row in run_walk_claim['fixture']['outputs']['intRows']),
            f'{RUN_WALK_RATE_ANSWER} states no player run or walk rate row')


def absent_value_rule(answer):
    throw = answer['wtThrow']
    require(throw['fallbackWeaponIndex'] is None and throw['effectiveFName'] == 'None',
            'the answer remaps an absent weapon slot; this recipe only writes the no-remap None rule')
    return {'effectiveFName': throw['effectiveFName'], 'effectiveFNameIndex': throw['effectiveFNameIndex'], 'fallbackWeaponIndex': None}


def section_family_assignments(records, families):
    canonical_families = {family.casefold(): family for family in families}
    assignments = {}
    for row in effective_records(records):
        family = canonical_families.get(row['arrayName'].casefold())
        name = imported_localized_name(row['value']) if family is not None and row['index'] is not None else None
        if name is not None:
            assignments[(family, row['index'])] = (name, row['line'])
    return assignments


def weapon_slot_families(assignments, families, wait_pose_families, weapon_index, weapon_type, answer_profile, absent_rule):
    values, lines = {}, {}
    for family in families:
        decoded, stated = assignments.get((family, weapon_index)), answer_profile['values'][family]
        values[family] = decoded[0] if decoded else None
        require(values[family] == stated['value'], f'{answer_profile["section"]} {family}[{weapon_index}] differs from the answer')
        if decoded:
            lines[family] = decoded[1]
            require([row['id'] for row in stated['sourceRows']] == [SOURCE_ROW_IDENTITY.format(decoded[1])],
                    f'{answer_profile["section"]} {family}[{weapon_index}] is on another line than the answer row')
        else:
            require(stated['effectiveFName'] == absent_rule['effectiveFName'], f'the answer gives absent {family}[{weapon_index}] a name')
    for family in wait_pose_families:
        decoded = assignments.get((family, weapon_index))
        values[family] = decoded[0] if decoded else None
        if decoded:
            lines[family] = decoded[1]
    return {'weaponType': weapon_type, 'index': weapon_index, 'values': values, 'lines': lines}


def mesh_type_animation_families(localization_payload, answer, mesh_types, weapon_types, families, wait_pose_families, absent_rule, rate_arrays):
    decoded_localization, _ = decode_lineage2_ver111_text(localization_payload)
    profiles = answer_profiles_by_slot(answer, mesh_types, weapon_types)
    rows, rate_rows_by_section = [], {}
    for mesh_type in mesh_types:
        records = section_records(decoded_localization, mesh_type['section'])
        assignments = section_family_assignments(records, families + wait_pose_families)
        require(all(index < len(weapon_types) for _, index in assignments), f'section {mesh_type["section"]} holds a family key outside the weapon types')
        rate_rows_by_section[mesh_type['section']] = animation_rate_rows(records, rate_arrays)
        require(all(animation_rate_row_reason(row, len(weapon_types)) is None for _, row in rate_rows_by_section[mesh_type['section']]),
                f'section {mesh_type["section"]} holds an animation rate row that is not read')
        rows.append({**mesh_type, 'weaponTypes': [weapon_slot_families(assignments, families, wait_pose_families, index, weapon_type,
                                                                       profiles[(mesh_type['meshType'], index)], absent_rule)
                                                  for index, weapon_type in enumerate(weapon_types)],
                     'animationRates': section_animation_rates(records, rate_arrays, len(weapon_types)),
                     'unreadRateRows': unread_animation_rate_rows(records, rate_arrays)})
    absent = sum(slot['values'][family] is None for row in rows for slot in row['weaponTypes'] for family in families)
    require(absent == answer['counts']['resolvedEmptyStandardValues'] and len(rows) == answer['counts']['meshTypes'],
            'the decoded family values differ from the answer counts')
    return rows, rate_rows_by_section


def character_animation_family_document(player_animation_facts_payload, answer_payload, manifest_payload, character_facts_payload,
                                        root_mesh_replay_payload, wait_pose_answer_payloads, rate_answer_payloads, pre_pivot_answer_payload,
                                        localization_payload, lock):
    answer, root_mesh_replay = json.loads(answer_payload), json.loads(root_mesh_replay_payload)
    require(answer['verification']['status'] == PASSED_VERIFICATION_STATUS, 'the answer verification did not pass')
    localization_sha256 = sha256_hex(localization_payload)
    require(answer['source']['fileSha256'] == localization_sha256, f'{LOCALIZATION_RELATIVE_PATH} differs from the one the answer read')
    engine_sha256 = answer_file_sha256(answer, 'engine.dll')
    require(replayed_file_sha256(root_mesh_replay, ENGINE_RELATIVE_PATH) == engine_sha256, 'the answer and the root mesh replay read different engines')
    weapon_types, mesh_types = answer['weaponTypeDefinition']['values'], answer_mesh_types(answer)
    families = answer_families(answer, answer_profiles_by_slot(answer, mesh_types, weapon_types))
    absent_rule = absent_value_rule(answer)
    getter_rows = family_getter_rows(answer, families)
    family_rows = getter_rows + wait_pose_family_rows(wait_pose_answer_payloads, getter_rows[0]['selectorOffset'])
    wait_pose_families = [row['family'] for row in family_rows[len(getter_rows):]]
    rate_rows = animation_rate_array_rows(rate_answer_payloads, getter_rows[0]['selectorOffset'])
    mesh_type_rows, rate_rows_by_section = mesh_type_animation_families(localization_payload, answer, mesh_types, weapon_types, families,
                                                                        wait_pose_families, absent_rule, [row['array'] for row in rate_rows])
    require_player_rates_match_answers(rate_rows_by_section, rate_answer_payloads, getter_rows[0]['selectorOffset'])
    return {'schemaVersion': CHARACTER_ANIMATION_FAMILIES_SCHEMA_VERSION, 'kind': CHARACTER_ANIMATION_FAMILIES_KIND,
            'verification': {'playerAnimations': facts_identity(VERIFIED_PLAYER_ANIMATIONS_FILE_NAME, player_animation_facts_payload),
                             'answer': {'file': PLAYER_ANIMATION_ANSWER_FILE_NAME, 'sha256': sha256_hex(answer_payload)},
                             'answerManifest': {'path': PLAYER_ANIMATION_MANIFEST_RELATIVE_PATH, 'sha256': sha256_hex(manifest_payload),
                                                'files': len(json.loads(manifest_payload)['files'])},
                             'characters': facts_identity(VERIFIED_CHARACTERS_FACTS_FILE_NAME, character_facts_payload),
                             'rootMeshAnimationReplay': {'path': ROOT_MESH_ANIMATION_REPLAY_RESULT_RELATIVE_PATH,
                                                         'sha256': sha256_hex(root_mesh_replay_payload),
                                                         **replay_counts(root_mesh_replay, 'root mesh animation')},
                             'waitPoseAnswers': wait_pose_answer_identities(wait_pose_answer_payloads),
                             'animationRateAnswers': animation_rate_answer_identities(rate_answer_payloads, getter_rows[0]['selectorOffset']),
                             'prePivotZeroAnswer': pre_pivot_zero_answer_identity(pre_pivot_answer_payload)},
            'engine': {**require_lock_equal(lock, ENGINE_RELATIVE_PATH, engine_sha256, CHARACTER_ANIMATION_FAMILIES_RELATIVE_PATH), 'imageBase': root_mesh_replay['engineImageBase']},
            'source': require_lock_equal(lock, LOCALIZATION_RELATIVE_PATH, localization_sha256, CHARACTER_ANIMATION_FAMILIES_RELATIVE_PATH),
            'weaponTypeSelector': WEAPON_TYPE_SELECTOR_PROPERTY, 'weaponTypes': weapon_types,
            'families': family_rows, 'absentValue': absent_rule, 'rates': rate_rows,
            'absentRate': {'value': ANIMATION_RATE_ABSENT_VALUE, 'readAs': ANIMATION_RATE_ABSENT_VALUE_READ_AS, 'reason': ANIMATION_RATE_ROW_ABSENT_REASON},
            'meshTypes': mesh_type_rows,
            'rootMeshAnimation': {'fact': root_mesh_animation_fact(character_facts_payload),
                                  'replayedPairs': root_mesh_animation_pairs(root_mesh_replay)}}


def character_animation_family_payload(verification_folder, answer_folder, wait_pose_answer_paths, rate_answer_paths, pre_pivot_answer_path,
                                       client_access):
    verification, answers = Path(verification_folder), Path(answer_folder)
    return canonical_json_bytes(character_animation_family_document(
        pinned_bytes(verification / VERIFIED_PLAYER_ANIMATIONS_FILE_NAME, VERIFIED_PLAYER_ANIMATIONS_SHA256, 'verified facts'),
        pinned_bytes(answers / PLAYER_ANIMATION_ANSWER_FILE_NAME, PLAYER_ANIMATION_ANSWER_SHA256, 'answer'),
        pinned_bytes(answers / PLAYER_ANIMATION_MANIFEST_RELATIVE_PATH, PLAYER_ANIMATION_MANIFEST_SHA256, 'answer manifest'),
        pinned_bytes(verification / VERIFIED_CHARACTERS_FACTS_FILE_NAME, VERIFIED_CHARACTERS_FACTS_SHA256, 'verified facts'),
        pinned_bytes(verification / ROOT_MESH_ANIMATION_REPLAY_RESULT_RELATIVE_PATH, ROOT_MESH_ANIMATION_REPLAY_RESULT_SHA256, 'root mesh replay result'),
        {answer: pinned_bytes(wait_pose_answer_paths[answer], sha256, answer + ' answer') for answer, sha256 in WAIT_POSE_ANSWER_SHA256_BY_ANSWER.items()},
        {answer: pinned_bytes(rate_answer_paths[answer], sha256, answer + ' answer') for answer, sha256 in ANIMATION_RATE_ANSWER_SHA256_BY_ANSWER.items()},
        pinned_bytes(pre_pivot_answer_path, PRE_PIVOT_ZERO_ANSWER_SHA256, 'PrePivot answer'),
        client_access.require_equal_file(LOCALIZATION_RELATIVE_PATH).read_bytes(), client_access.lock))


def write_character_animation_families(project_root, payload, check):
    recipe_path = Path(project_root) / CHARACTER_ANIMATION_FAMILIES_RELATIVE_PATH
    if check:
        require(recipe_path.is_file() and recipe_path.read_bytes() == payload, 'differs from its generated bytes; rerun without --check')
        return payload
    replace_file(recipe_path, payload)
    return payload


def read_character_animation_families(project_root):
    path = Path(project_root) / CHARACTER_ANIMATION_FAMILIES_RELATIVE_PATH
    require(path.is_file(), 'is missing; run scripts/actors/character_animation_family_recipe.py')
    payload = path.read_bytes()
    document = json.loads(payload)
    require(document.get('schemaVersion') == CHARACTER_ANIMATION_FAMILIES_SCHEMA_VERSION and document.get('kind') == CHARACTER_ANIMATION_FAMILIES_KIND,
            'is not a character-animation-families v1 recipe')
    return {'path': CHARACTER_ANIMATION_FAMILIES_RELATIVE_PATH, 'sha256': sha256_hex(payload), 'source': document['source'],
            'weaponTypeSelectorClass': document['weaponTypeSelector'].rsplit('.', 1)[0], 'weaponTypes': document['weaponTypes'],
            'getters': {row['family']: row for row in document['families']},
            'rates': {row['array']: row for row in document['rates']}, 'absentRate': document['absentRate'],
            'byClass': {mesh_type['class']: mesh_type for mesh_type in document['meshTypes']}}


def main(argv=None):
    parser = argparse.ArgumentParser(description=CHARACTER_ANIMATION_FAMILY_RECIPE_DESCRIPTION)
    parser.add_argument('--verification-folder', type=Path, required=True)
    parser.add_argument('--answer-folder', type=Path, required=True)
    parser.add_argument('--wait-selection-answer', type=Path, required=True)
    parser.add_argument('--wait-type-change-answer', type=Path, required=True)
    parser.add_argument('--sit-death-answer', type=Path, required=True)
    parser.add_argument('--attack-rate-answer', type=Path, required=True)
    parser.add_argument('--run-walk-rate-answer', type=Path, required=True)
    parser.add_argument('--pre-pivot-answer', type=Path, required=True)
    parser.add_argument('--client', type=Path, required=True)
    parser.add_argument('--check', action='store_true')
    arguments = parser.parse_args(argv)
    try:
        payload = character_animation_family_payload(arguments.verification_folder, arguments.answer_folder,
                                                     {WAIT_SELECTION_ANSWER: arguments.wait_selection_answer,
                                                      WAIT_TYPE_CHANGE_ANSWER: arguments.wait_type_change_answer,
                                                      SIT_DEATH_ANSWER: arguments.sit_death_answer},
                                                     {ATTACK_RATE_ANSWER: arguments.attack_rate_answer,
                                                      RUN_WALK_RATE_ANSWER: arguments.run_walk_rate_answer},
                                                     arguments.pre_pivot_answer,
                                                     require_reference_client(arguments.client))
        write_character_animation_families(REPOSITORY_ROOT, payload, arguments.check)
    except (OSError, ValueError, KeyError) as error:
        print(f'Character animation family recipe failed: {error}', file=sys.stderr)
        return 1
    document = json.loads(payload)
    slots = [slot for mesh_type in document['meshTypes'] for slot in mesh_type['weaponTypes']]
    print(json.dumps({'bytes': len(payload), 'sha256': sha256_hex(payload), 'meshTypes': len(document['meshTypes']), 'weaponProfiles': len(slots),
                      'families': len(document['families']), 'rates': len(document['rates']),
                      'noneValues': sum(value is None for slot in slots for value in slot['values'].values())}, sort_keys=True))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
