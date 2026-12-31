import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from actors.character_animation_family_recipe import (ATTACK_RATE_ANSWER, CHARACTER_ANIMATION_FAMILIES_RELATIVE_PATH, RUN_WALK_RATE_ANSWER,
                                                      SIT_DEATH_ANSWER, WAIT_SELECTION_ANSWER, WAIT_TYPE_CHANGE_ANSWER, CharacterAnimationFamilyRecipeError,
                                                      character_animation_family_document, read_character_animation_families,
                                                      write_character_animation_families)
from actors.pawn_pre_pivot import PawnPrePivotError, pre_pivot_zero_source
from actors.pinned_answer_files import PinnedAnswerFileError
from native_store.canonical_json import canonical_json_bytes
from support.lineage2_ver111_text_files import encoded_lineage2_ver111_text

WEAPON_TYPES = ['WT_HAND', 'WT_1HS', 'WT_THROW']
FAMILIES = ['RunAnimName', 'WaitAnimName']
WAIT_POSE_FAMILIES = ['ChairWaitAnimName', 'ChairStandAnimName', 'DeathStandAnimName', 'SitDeathAnimName', 'SitDeathWaitAnimName']
SIT_DEATH_FAMILIES = ['SitDeathAnimName', 'SitDeathWaitAnimName']
SIT_DEATH_REPLAY = [{'va': '0x10614bdb', 'disasm': 'movzx ecx, byte ptr [esi + 0x71d]; mov edx, dword ptr [esi + ecx*4 + 0xe6c]'},
                    {'va': '0x10614ccb', 'disasm': 'movzx ecx, byte ptr [esi + 0x71d]; mov edx, dword ptr [esi + ecx*4 + 0xe8c]'}]
SIT_DEATH_ANSWER_TEXT = 'With WaitType 0 it returns SitDeathAnimName, and the death wait is SitDeathWaitAnimName only for WaitType 0.'
SIT_DEATH_PSEUDOCODE = ('GetDeathAnimName 0x10614b70: w = CurWeaponType(+0x71d); WaitType 0 and SitDeathAnimName(+0xe6c)[w] != None: return it\n'
                        'GetDeathWaitAnimName 0x10614c60: the same with +0x110c, +0xe8c, +0xe4c')
WAIT_POSE_TEXT = '[MFighter]\r\nChairWaitAnimName[0]=ChairWait_MFighter\r\nDeathStandAnimName[1]=Rebirth_MFighter\r\nchairwaitanimname[0]=ChairWait_last\r\n'
ENGINE_SHA256 = '4' * 64
PLAYER_ANIMATION_FACTS = '# Verified player animation names, RM-7 (2026-11-16)\n\nReplay on E:.\n'.encode('utf-8')
CHARACTER_FACTS = ('# Verified character animation sources (2026-11-14)\n\nReplay on E: (wf_f33ef63c-301).\n'
                   "- The root mesh's animation is bound through 0x106b3990 -> SetSkelAnim 0x106b38f0.\n").encode('utf-8')
MANIFEST = json.dumps({'schemaVersion': 1, 'files': [{'file': 'a'}, {'file': 'b'}]}).encode('utf-8')
LOCALIZATION_TEXT = ('[MFighter]\r\nRunAnimName[0]=run_Hand_MFighter\r\nWaitAnimName[0]=wait_Hand_MFighter\r\nRunAnimName[1]=run_1HS_MFighter\r\n'
                     'WaitAnimName[1]=wait_1HS_MFighter\r\nSpAtk13AnimName[3]=atkWait_Dual_MFighter\r\nSpAtk13AnimName[3]=Atk02_Dual_MFighter\r\n'
                     '[FFighter]\r\nRunAnimName[0]=run_Hand_FFighter\r\nWaitAnimName[0]=wait_Hand_FFighter\r\nRunAnimName[1]=run_1HS_FFighter\r\n'
                     'WaitAnimName[1]=wait_1HS_FFighter\r\n')
RATE_TEXT = '[MFighter]\r\nAtk01AnimRate[0]=0.5\r\nAtk01AnimRate[1]=1.1111\r\natk01animrate[0]=0.8333\r\n'
RATE_ARRAYS = ['Atk01AnimRate', 'Atk02AnimRate', 'Atk03AnimRate', 'RunAnimRate', 'WalkAnimRate']
PRE_PIVOT_WRITER_ADDRESSES = ('0x10617f40', '0x10618340', '0x104bb9f0')
RATE_EXCEPTION = {'file': 'lineagewarrior.int', 'section': 'MFighter', 'key': 'Atk01AnimRate[1]', 'value': '1.1111', 'line': 15}
AUTHORED_LINES = {('MFighter', 'RunAnimName', 0): 2, ('MFighter', 'WaitAnimName', 0): 3, ('MFighter', 'RunAnimName', 1): 4,
                  ('MFighter', 'WaitAnimName', 1): 5, ('FFighter', 'RunAnimName', 0): 9, ('FFighter', 'WaitAnimName', 0): 10,
                  ('FFighter', 'RunAnimName', 1): 11, ('FFighter', 'WaitAnimName', 1): 12}
AUTHORED_VALUES = {('MFighter', 'RunAnimName', 0): 'run_Hand_MFighter', ('MFighter', 'WaitAnimName', 0): 'wait_Hand_MFighter',
                   ('MFighter', 'RunAnimName', 1): 'run_1HS_MFighter', ('MFighter', 'WaitAnimName', 1): 'wait_1HS_MFighter',
                   ('FFighter', 'RunAnimName', 0): 'run_Hand_FFighter', ('FFighter', 'WaitAnimName', 0): 'wait_Hand_FFighter',
                   ('FFighter', 'RunAnimName', 1): 'run_1HS_FFighter', ('FFighter', 'WaitAnimName', 1): 'wait_1HS_FFighter'}


def encoded_localization(text):
    return encoded_lineage2_ver111_text(text.encode('ascii'))


def wait_pose_answers(wait_selection_pseudocode='if pose==4: return ChairWaitAnimName[w]', sit_death_pseudocode=SIT_DEATH_PSEUDOCODE,
                      sit_death_answer_text=SIT_DEATH_ANSWER_TEXT, sit_death_replay=SIT_DEATH_REPLAY):
    return {WAIT_SELECTION_ANSWER: json.dumps({'claims': [{'addresses': ['0x10617200'],
                                                           'pseudocode': 'w=byte(pawn+0x71d); ' + wait_selection_pseudocode}]}).encode('utf-8'),
            WAIT_TYPE_CHANGE_ANSWER: json.dumps({'claims': [{'addresses': ['0x1049bbc0'],
                                                             'pseudocode': 'PlayAnim(0, ChairStandAnimName[w]); PlayAnim(0, DeathStandAnimName[w])',
                                                             'replay': [{'disasm': 'movzx edx, byte ptr [ecx + 0x71d]'}]}]}).encode('utf-8'),
            SIT_DEATH_ANSWER: json.dumps({'claims': [{'addresses': ['0x10614b70', '0x10614c60'], 'answer': sit_death_answer_text,
                                                      'pseudocode': sit_death_pseudocode, 'replay': sit_death_replay}]}).encode('utf-8')}


def rate_answers(player_rows=0, exceptions=(), common_value='0.8333', zero_rule='return x == 0 ? 1.0 : x', run_walk_rows=(), monster_rows=0):
    attack = {'addresses': ['0x103421c0', '0x10342200', '0x10342240'],
              'answer': f'These are the localized properties Atk01AnimRate, Atk02AnimRate and Atk03AnimRate of Engine.Pawn: {common_value} for every type.',
              'pseudocode': f'x = array[pawn.CurWeaponType(+0x71d)];  {zero_rule}  Atk01: +0x11a0   Atk02: +0x11c0   Atk03: +0x11e0',
              'fixture': {'outputs': {'playerRows': player_rows, 'exceptions': list(exceptions), 'monsterRows': monster_rows}}}
    run_walk = {'addresses': ['0x1061fd60', '0x1061fe20'], 'answer': '+0x1180 is Engine.Pawn.RunAnimRate; WalkAnimRate is at +0x1160.',
                'pseudocode': 'w = byte(pawn+0x71d); r = WalkAnimRate[w] (+0x1160);  if r == 0: r = 1  (GetRunAnimRate uses RunAnimRate, +0x1180)',
                'fixture': {'outputs': {'intRows': list(run_walk_rows)}}}
    return {ATTACK_RATE_ANSWER: json.dumps({'claims': [attack]}).encode('utf-8'), RUN_WALK_RATE_ANSWER: json.dumps({'claims': [run_walk]}).encode('utf-8')}


def pre_pivot_answer(addresses=PRE_PIVOT_WRITER_ADDRESSES, live_pre_pivot=(0, 0, 0)):
    return json.dumps({'claims': [{'addresses': list(addresses), 'pseudocode': '; '.join(f'PrePivot write at {address}' for address in addresses),
                                   'fixture': {'outputs': {'live': [{'pawn': 'MFighter 20_20.MFighter0', 'prePivot': list(live_pre_pivot)}]}}}]}).encode('utf-8')


def replay_file(sha256):
    return {'lockClass': 'equal', 'eSha256': sha256, 'eMatchesLockE': True, 'eMatchesLockImporta': True}


def root_mesh_replay():
    return {'engineImageBase': '0x10300000', 'files': {'system/engine.dll': replay_file(ENGINE_SHA256)},
            'instructions': {'checked': 339, 'matched': 339, 'mismatches': []}, 'data': {'checked': 194, 'matched': 194, 'mismatches': []},
            'pairs': [{'package': 'Fighter', 'rootAnimation': 'Fighter.FFighter_anim', 'rootBoneCount': 76, 'bodyBoneCount': 76,
                       'boneNamesEqualInOrder': True, 'fullExportConsumed': True, 'rootMatchesStatedOffset': True, 'bodyAnimation': None}]}


def answer_value(section, family, index):
    value = AUTHORED_VALUES.get((section, family, index))
    if value is None:
        return {'value': None, 'sourceRows': [], 'effectiveFName': 'None'}
    return {'value': value, 'sourceRows': [{'id': f'line-{AUTHORED_LINES[(section, family, index)]}'}], 'effectiveFName': value}


def getter(family, address):
    return {'name': f'APawn::Get{family}', 'bodyVa': address, 'status': 'proven',
            'selector': {'property': 'Engine.Pawn.CurWeaponType', 'offset': '0x71d'}}


def synthetic_answer(localization_sha256):
    sections = ['MFighter', 'FFighter']
    return {'verification': {'status': 'passed'},
            'source': {'file': 'C:\\Lineage2-client\\system\\lineagewarrior.int', 'fileSha256': localization_sha256},
            'sources': [{'file': 'C:\\Lineage2-client\\system\\Engine.dll', 'fileSha256': ENGINE_SHA256},
                        {'file': 'C:\\Lineage2-client\\system\\lineagewarrior.int', 'fileSha256': localization_sha256}],
            'weaponTypeDefinition': {'values': WEAPON_TYPES},
            'meshTypeMapping': [{'id': f'mesh-type-{index}', 'meshType': index, 'status': 'proven', 'answer': f'LineageWarrior.{section}'}
                                for index, section in enumerate(sections)],
            'perMeshTypeAndWeaponType': [{'meshType': mesh_type, 'class': f'LineageWarrior.{section}', 'section': section, 'weaponType': index,
                                          'weaponEnum': weapon_type, 'values': {family: answer_value(section, family, index) for family in FAMILIES}}
                                         for mesh_type, section in enumerate(sections) for index, weapon_type in enumerate(WEAPON_TYPES)],
            'getters': [getter('RunAnimName', '0x10341640'), getter('WaitAnimName', '0x103416e0')],
            'wtThrow': {'effectiveFName': 'None', 'effectiveFNameIndex': 0, 'fallbackWeaponIndex': None},
            'counts': {'meshTypes': 2, 'standardFamiliesPerProfile': 2, 'resolvedEmptyStandardValues': 4}}


class SyntheticLock:
    def __init__(self, records):
        self.records = records

    def record(self, relative_path):
        sha256 = self.records.get(relative_path)
        return {'class': 'equal', 'eSha256': sha256, 'importaSha256': sha256} if sha256 else None


def json_payload(value):
    return json.dumps(value).encode('utf-8')


class CharacterAnimationFamilyRecipeTests(unittest.TestCase):
    def setUp(self):
        self.localization = encoded_localization(LOCALIZATION_TEXT)
        self.localization_sha256 = hashlib.sha256(self.localization).hexdigest()
        self.lock = SyntheticLock({'system/lineagewarrior.int': self.localization_sha256, 'system/engine.dll': ENGINE_SHA256})

    def document(self, localization=None, lock=None, answer=None, wait_pose_answer_payloads=None, rate_answer_payloads=None, pre_pivot_answer_payload=None):
        return character_animation_family_document(PLAYER_ANIMATION_FACTS, json_payload(answer or synthetic_answer(self.localization_sha256)), MANIFEST,
                                                   CHARACTER_FACTS, json_payload(root_mesh_replay()), wait_pose_answer_payloads or wait_pose_answers(),
                                                   rate_answer_payloads or rate_answers(), pre_pivot_answer_payload or pre_pivot_answer(),
                                                   localization or self.localization, lock or self.lock)

    def rate_document(self, extra_text='', rate_answer_payloads=None):
        localization = encoded_localization(LOCALIZATION_TEXT + RATE_TEXT + extra_text)
        localization_sha256 = hashlib.sha256(localization).hexdigest()
        lock = SyntheticLock({'system/lineagewarrior.int': localization_sha256, 'system/engine.dll': ENGINE_SHA256})
        return self.document(localization, lock, synthetic_answer(localization_sha256),
                             rate_answer_payloads=rate_answer_payloads or rate_answers(2, [RATE_EXCEPTION]))

    def wait_pose_document(self):
        localization = encoded_localization(LOCALIZATION_TEXT + WAIT_POSE_TEXT)
        localization_sha256 = hashlib.sha256(localization).hexdigest()
        lock = SyntheticLock({'system/lineagewarrior.int': localization_sha256, 'system/engine.dll': ENGINE_SHA256})
        return self.document(localization, lock, synthetic_answer(localization_sha256))

    def test_each_mesh_type_takes_every_family_by_weapon_type_with_its_line_and_an_absent_slot_is_none(self):
        document = self.document()
        self.assertEqual([(row['meshType'], row['class'], row['section']) for row in document['meshTypes']],
                         [(0, 'LineageWarrior.MFighter', 'MFighter'), (1, 'LineageWarrior.FFighter', 'FFighter')])
        absent_wait_pose_values = {family: None for family in WAIT_POSE_FAMILIES}
        self.assertEqual(document['meshTypes'][0]['weaponTypes'], [
            {'weaponType': 'WT_HAND', 'index': 0, 'values': {'RunAnimName': 'run_Hand_MFighter', 'WaitAnimName': 'wait_Hand_MFighter',
                                                             **absent_wait_pose_values},
             'lines': {'RunAnimName': 2, 'WaitAnimName': 3}},
            {'weaponType': 'WT_1HS', 'index': 1, 'values': {'RunAnimName': 'run_1HS_MFighter', 'WaitAnimName': 'wait_1HS_MFighter',
                                                            **absent_wait_pose_values},
             'lines': {'RunAnimName': 4, 'WaitAnimName': 5}},
            {'weaponType': 'WT_THROW', 'index': 2, 'values': {'RunAnimName': None, 'WaitAnimName': None, **absent_wait_pose_values}, 'lines': {}}])
        self.assertEqual(document['absentValue'], {'effectiveFName': 'None', 'effectiveFNameIndex': 0, 'fallbackWeaponIndex': None})
        self.assertEqual(document['families'], [
            {'family': 'RunAnimName', 'getter': 'APawn::GetRunAnimName', 'address': '0x10341640', 'selectorOffset': '0x71d'},
            {'family': 'WaitAnimName', 'getter': 'APawn::GetWaitAnimName', 'address': '0x103416e0', 'selectorOffset': '0x71d'},
            {'family': 'ChairWaitAnimName', 'getter': 'APawn::GetCurWaitAnimName', 'address': '0x10617200', 'selectorOffset': '0x71d'},
            {'family': 'ChairStandAnimName', 'getter': 'UGameEngine::OnChangeWaitType', 'address': '0x1049bbc0', 'selectorOffset': '0x71d'},
            {'family': 'DeathStandAnimName', 'getter': 'UGameEngine::OnChangeWaitType', 'address': '0x1049bbc0', 'selectorOffset': '0x71d'},
            {'family': 'SitDeathAnimName', 'getter': 'APawn::GetDeathAnimName', 'address': '0x10614b70', 'selectorOffset': '0x71d'},
            {'family': 'SitDeathWaitAnimName', 'getter': 'APawn::GetDeathWaitAnimName', 'address': '0x10614c60', 'selectorOffset': '0x71d'}])

    def test_the_chair_and_death_stand_families_come_from_the_section_by_weapon_type_with_their_last_row_or_stay_none(self):
        weapon_types = self.wait_pose_document()['meshTypes'][0]['weaponTypes']
        self.assertEqual([{family: slot['values'][family] for family in WAIT_POSE_FAMILIES} for slot in weapon_types], [
            {'ChairWaitAnimName': 'ChairWait_last', 'ChairStandAnimName': None, 'DeathStandAnimName': None, 'SitDeathAnimName': None, 'SitDeathWaitAnimName': None},
            {'ChairWaitAnimName': None, 'ChairStandAnimName': None, 'DeathStandAnimName': 'Rebirth_MFighter', 'SitDeathAnimName': None, 'SitDeathWaitAnimName': None},
            {'ChairWaitAnimName': None, 'ChairStandAnimName': None, 'DeathStandAnimName': None, 'SitDeathAnimName': None, 'SitDeathWaitAnimName': None}])
        self.assertEqual((weapon_types[0]['lines']['ChairWaitAnimName'], weapon_types[1]['lines']['DeathStandAnimName']), (16, 15))

    def test_the_chair_and_death_stand_families_leave_the_standard_families_and_their_absent_count_unchanged(self):
        standard, wait_pose = self.document()['meshTypes'], self.wait_pose_document()['meshTypes']
        self.assertEqual([[{family: slot['values'][family] for family in FAMILIES} for slot in row['weaponTypes']] for row in standard],
                         [[{family: slot['values'][family] for family in FAMILIES} for slot in row['weaponTypes']] for row in wait_pose])

    def test_each_mesh_type_takes_every_rate_array_by_weapon_type_with_the_last_row_and_an_absent_slot_is_zero_with_its_reason(self):
        mesh_types = self.rate_document()['meshTypes']
        self.assertEqual(mesh_types[0]['animationRates']['Atk01AnimRate'], {
            'values': [0.8333, 1.1111, 0],
            'rows': [{'index': 0, 'key': 'atk01animrate[0]', 'text': '0.8333', 'line': 16}, {'index': 1, 'key': 'Atk01AnimRate[1]', 'text': '1.1111', 'line': 15}],
            'absent': {'indexes': [2], 'reason': 'animation-rate-row-absent'}})
        self.assertEqual(sorted(mesh_types[0]['animationRates']), sorted(RATE_ARRAYS))
        self.assertEqual({name: (array['values'], array['rows'], array['absent']['indexes']) for name, array in mesh_types[1]['animationRates'].items()},
                         {name: ([0, 0, 0], [], [0, 1, 2]) for name in RATE_ARRAYS})

    def test_rate_rows_outside_the_served_arrays_are_recorded_unread_per_section_with_their_text_and_line(self):
        mesh_types = self.rate_document('SitAnimRate=1.27451\r\nstandanimrate=1\r\nSitAnimName=sit\r\n')['meshTypes']
        self.assertEqual(mesh_types[0]['unreadRateRows'], [{'key': 'SitAnimRate', 'text': '1.27451', 'line': 17},
                                                           {'key': 'standanimrate', 'text': '1', 'line': 18}])
        self.assertEqual(mesh_types[1]['unreadRateRows'], [])

    def test_the_recipe_pins_the_pre_pivot_zero_answer_with_its_three_unported_writers(self):
        self.assertEqual(self.document()['verification']['prePivotZeroAnswer'], pre_pivot_zero_source())

    def test_a_pre_pivot_answer_without_a_writer_address_or_with_a_live_nonzero_pivot_is_refused(self):
        with self.assertRaisesRegex(PawnPrePivotError, 'RW-2 q5 states no PrePivot writers at 0x10617f40, 0x10618340, 0x104bb9f0'):
            self.document(pre_pivot_answer_payload=pre_pivot_answer(PRE_PIVOT_WRITER_ADDRESSES[:2]))
        with self.assertRaisesRegex(PawnPrePivotError, r'RW-2 q5 reads a live PrePivot other than \(0, 0, 0\)'):
            self.document(pre_pivot_answer_payload=pre_pivot_answer(live_pre_pivot=(0, 0, -4)))

    def test_the_recipe_pins_the_rate_arrays_their_getters_and_the_absent_rate_from_both_rate_answers(self):
        document, payloads = self.rate_document(), rate_answers(2, [RATE_EXCEPTION])
        self.assertEqual(document['rates'][0], {'array': 'Atk01AnimRate', 'getter': 'APawn::GetAtk01AnimRate', 'address': '0x103421c0', 'offset': '0x11a0',
                                                'selectorOffset': '0x71d', 'answer': ATTACK_RATE_ANSWER})
        self.assertEqual([(row['array'], row['address'], row['offset']) for row in document['rates'][3:]],
                         [('RunAnimRate', '0x1061fe20', '0x1180'), ('WalkAnimRate', '0x1061fd60', '0x1160')])
        self.assertEqual(document['absentRate'], {'value': 0, 'readAs': 1, 'reason': 'animation-rate-row-absent'})
        self.assertEqual(document['verification']['animationRateAnswers'], [
            {'answer': ATTACK_RATE_ANSWER, 'sha256': hashlib.sha256(payloads[ATTACK_RATE_ANSWER]).hexdigest(), 'arrays': RATE_ARRAYS[:3], 'npcClassRows': 0},
            {'answer': RUN_WALK_RATE_ANSWER, 'sha256': hashlib.sha256(payloads[RUN_WALK_RATE_ANSWER]).hexdigest(), 'arrays': RATE_ARRAYS[3:], 'npcClassRows': 0}])

    def test_the_recipe_records_the_npc_class_rate_row_count_each_rate_answer_states(self):
        payloads = rate_answers(2, [RATE_EXCEPTION], run_walk_rows=[{'file': 'LineageMonster.int'}] * 3, monster_rows=49)
        self.assertEqual([row['npcClassRows'] for row in self.rate_document(rate_answer_payloads=payloads)['verification']['animationRateAnswers']], [49, 3])

    def test_a_rate_answer_that_does_not_read_zero_as_one_is_refused(self):
        with self.assertRaisesRegex(CharacterAnimationFamilyRecipeError, r'AR-1 q1 states no Atk01AnimRate\[CurWeaponType 0x71d\] read at 0x103421c0'):
            self.rate_document(rate_answer_payloads=rate_answers(2, [RATE_EXCEPTION], zero_rule='return x'))

    def test_player_attack_rates_that_differ_from_the_attack_rate_answer_are_refused(self):
        for payloads in (rate_answers(3, [RATE_EXCEPTION]), rate_answers(2, [{**RATE_EXCEPTION, 'line': 14}]), rate_answers(2, [], '1.1111'),
                         rate_answers(2, [RATE_EXCEPTION], '0.83')):
            with self.subTest(payloads=payloads), self.assertRaisesRegex(CharacterAnimationFamilyRecipeError, 'player attack rate rows differ from AR-1 q1'):
                self.rate_document(rate_answer_payloads=payloads)

    def test_a_player_run_or_walk_rate_row_is_refused_because_the_run_walk_answer_states_none(self):
        with self.assertRaisesRegex(CharacterAnimationFamilyRecipeError, 'RW-2 q4 states no player run or walk rate row'):
            self.rate_document('RunAnimRate[0]=1.0\r\n')
        with self.assertRaisesRegex(CharacterAnimationFamilyRecipeError, 'RW-2 q4 states no player run or walk rate row'):
            self.rate_document(rate_answer_payloads=rate_answers(2, [RATE_EXCEPTION], run_walk_rows=[{'file': 'LineageWarrior.int'}]))

    def test_a_player_rate_row_that_is_not_read_is_refused(self):
        for row in ('Atk02AnimRate=0.8333', 'Atk02AnimRate[3]=0.8333', 'Atk02AnimRate[0]=0.8333 '):
            with self.subTest(row=row), self.assertRaisesRegex(CharacterAnimationFamilyRecipeError, 'holds an animation rate row that is not read'):
                self.rate_document(row + '\r\n')

    def test_the_recipe_pins_both_wait_pose_answers_by_the_families_they_name(self):
        payloads = wait_pose_answers()
        self.assertEqual(self.document()['verification']['waitPoseAnswers'], [
            {'answer': WAIT_SELECTION_ANSWER, 'sha256': hashlib.sha256(payloads[WAIT_SELECTION_ANSWER]).hexdigest(), 'families': ['ChairWaitAnimName']},
            {'answer': WAIT_TYPE_CHANGE_ANSWER, 'sha256': hashlib.sha256(payloads[WAIT_TYPE_CHANGE_ANSWER]).hexdigest(),
             'families': ['ChairStandAnimName', 'DeathStandAnimName']},
            {'answer': SIT_DEATH_ANSWER, 'sha256': hashlib.sha256(payloads[SIT_DEATH_ANSWER]).hexdigest(), 'families': SIT_DEATH_FAMILIES}])

    def test_a_wait_pose_answer_that_states_no_weapon_type_read_of_its_family_is_refused(self):
        with self.assertRaisesRegex(CharacterAnimationFamilyRecipeError,
                                    r'RW-1 q1 states no ChairWaitAnimName read ChairWaitAnimName\[w\] with CurWeaponType 0x71d at 0x10617200'):
            self.document(wait_pose_answer_payloads=wait_pose_answers('if pose==4: return ChairWaitAnimName'))

    def test_a_sit_death_answer_that_reads_no_sit_death_wait_field_names_no_family_or_replays_no_read_is_refused(self):
        refused_message = r'RW-3 q1 states no SitDeathWaitAnimName read \+0xe8c with CurWeaponType 0x71d at 0x10614c60'
        with self.assertRaisesRegex(CharacterAnimationFamilyRecipeError, refused_message):
            self.document(wait_pose_answer_payloads=wait_pose_answers(sit_death_pseudocode=SIT_DEATH_PSEUDOCODE.replace('+0xe8c', '+0xe4c')))
        with self.assertRaisesRegex(CharacterAnimationFamilyRecipeError, refused_message):
            self.document(wait_pose_answer_payloads=wait_pose_answers(sit_death_answer_text='With WaitType 0 it returns SitDeathAnimName.'))
        with self.assertRaisesRegex(CharacterAnimationFamilyRecipeError, refused_message):
            self.document(wait_pose_answer_payloads=wait_pose_answers(sit_death_replay=SIT_DEATH_REPLAY[:1]))

    def test_the_recipe_pins_the_verified_note_the_answer_the_manifest_and_the_root_mesh_facts(self):
        verification = self.document()['verification']
        self.assertEqual(verification['playerAnimations'], {'file': 'verified-player-animations.md', 'date': '2026-11-16', 'workflows': [],
                                                            'sha256': hashlib.sha256(PLAYER_ANIMATION_FACTS).hexdigest()})
        self.assertEqual(verification['answerManifest'], {'path': 'player-animations-rm7/manifest.json', 'sha256': hashlib.sha256(MANIFEST).hexdigest(),
                                                          'files': 2})
        self.assertEqual(verification['characters']['workflows'], ['wf_f33ef63c-301'])
        self.assertEqual(self.document()['engine'], {'path': 'system/engine.dll', 'sha256': ENGINE_SHA256, 'imageBase': '0x10300000'})

    def test_a_localization_pin_that_differs_from_the_lock_is_refused(self):
        with self.assertRaisesRegex(PinnedAnswerFileError, 'character-animation-families.json: system/lineagewarrior.int pin .* differs from the reference client lock'):
            self.document(lock=SyntheticLock({'system/lineagewarrior.int': 'f' * 64, 'system/engine.dll': ENGINE_SHA256}))

    def test_a_localization_other_than_the_answered_one_is_refused(self):
        with self.assertRaisesRegex(CharacterAnimationFamilyRecipeError, 'differs from the one the answer read'):
            self.document(localization=encoded_localization(LOCALIZATION_TEXT + 'RunAnimName[2]=x\r\n'))

    def test_a_value_that_differs_from_the_answer_is_refused(self):
        answer = synthetic_answer(self.localization_sha256)
        answer['perMeshTypeAndWeaponType'][0]['values']['RunAnimName']['value'] = 'Run_Hand_MFighter'
        with self.assertRaisesRegex(CharacterAnimationFamilyRecipeError, r'MFighter RunAnimName\[0\] differs from the answer'):
            self.document(answer=answer)

    def test_an_answer_that_remaps_the_absent_slot_is_refused(self):
        answer = synthetic_answer(self.localization_sha256)
        answer['wtThrow']['fallbackWeaponIndex'] = 0
        with self.assertRaisesRegex(CharacterAnimationFamilyRecipeError, 'remaps an absent weapon slot'):
            self.document(answer=answer)

    def test_a_family_key_repeated_with_another_value_takes_the_last_row_and_a_repeated_key_outside_the_families_is_not_read(self):
        self.assertEqual(len(self.document()['meshTypes']), 2)
        repeated = encoded_localization(LOCALIZATION_TEXT + 'waitanimname[1]=other_1HS_FFighter\r\n')
        repeated_sha256 = hashlib.sha256(repeated).hexdigest()
        lock = SyntheticLock({'system/lineagewarrior.int': repeated_sha256, 'system/engine.dll': ENGINE_SHA256})
        answer = synthetic_answer(repeated_sha256)
        answer['perMeshTypeAndWeaponType'][4]['values']['WaitAnimName'] = {'value': 'other_1HS_FFighter', 'sourceRows': [{'id': 'line-13'}],
                                                                          'effectiveFName': 'other_1HS_FFighter'}
        slot = self.document(repeated, lock, answer)['meshTypes'][1]['weaponTypes'][1]
        self.assertEqual((slot['values']['WaitAnimName'], slot['lines']['WaitAnimName']), ('other_1HS_FFighter', 13))
        with self.assertRaisesRegex(CharacterAnimationFamilyRecipeError, r'FFighter WaitAnimName\[1\] differs from the answer'):
            self.document(repeated, lock, synthetic_answer(repeated_sha256))

    def test_decoded_values_that_differ_from_the_answer_counts_are_refused(self):
        answer = synthetic_answer(self.localization_sha256)
        answer['counts']['resolvedEmptyStandardValues'] = 5
        with self.assertRaisesRegex(CharacterAnimationFamilyRecipeError, 'differ from the answer counts'):
            self.document(answer=answer)

    def test_check_passes_on_equal_bytes_and_fails_on_one_changed_byte(self):
        payload = canonical_json_bytes(self.document())
        with tempfile.TemporaryDirectory() as directory:
            write_character_animation_families(directory, payload, False)
            self.assertEqual(write_character_animation_families(directory, payload, True), payload)
            recipe_path = Path(directory) / CHARACTER_ANIMATION_FAMILIES_RELATIVE_PATH
            recipe_path.write_bytes(payload[:-2] + b' \n')
            with self.assertRaisesRegex(CharacterAnimationFamilyRecipeError, 'differs from its generated bytes'):
                write_character_animation_families(directory, payload, True)

    def test_the_reader_indexes_mesh_types_by_class_and_getters_by_family(self):
        payload = canonical_json_bytes(self.document())
        with tempfile.TemporaryDirectory() as directory:
            write_character_animation_families(directory, payload, False)
            families = read_character_animation_families(directory)
        self.assertEqual((families['path'], families['sha256']), (CHARACTER_ANIMATION_FAMILIES_RELATIVE_PATH, hashlib.sha256(payload).hexdigest()))
        self.assertEqual(sorted(families['byClass']), ['LineageWarrior.FFighter', 'LineageWarrior.MFighter'])
        self.assertEqual(families['getters']['RunAnimName']['address'], '0x10341640')
        self.assertEqual(families['source'], {'path': 'system/lineagewarrior.int', 'sha256': self.localization_sha256})
        self.assertEqual(families['weaponTypeSelectorClass'], 'Engine.Pawn')
        self.assertEqual((list(families['rates']), families['rates']['RunAnimRate']['address']), (RATE_ARRAYS, '0x1061fe20'))
        self.assertEqual(families['absentRate']['value'], 0)


class CommittedCharacterAnimationFamilyRecipeTests(unittest.TestCase):
    def setUp(self):
        self.document = json.loads((ROOT / CHARACTER_ANIMATION_FAMILIES_RELATIVE_PATH).read_bytes())

    def slot(self, section, weapon_type):
        mesh_type = next(row for row in self.document['meshTypes'] if row['section'] == section)
        return next(slot for slot in mesh_type['weaponTypes'] if slot['weaponType'] == weapon_type)

    def test_the_committed_recipe_holds_fourteen_classes_by_eight_weapon_slots_by_twenty_six_families(self):
        slots = [slot for row in self.document['meshTypes'] for slot in row['weaponTypes']]
        self.assertEqual((len(self.document['meshTypes']), len(slots), len(self.document['families'])), (14, 112, 26))
        self.assertEqual(sum(value is None for slot in slots for value in slot['values'].values()), 560)
        self.assertEqual({slot['weaponType'] for slot in slots
                          if None in [value for family, value in slot['values'].items() if family not in SIT_DEATH_FAMILIES]}, {'WT_THROW'})
        self.assertTrue(all(set(slot['values'].values()) == {None} for slot in slots if slot['weaponType'] == 'WT_THROW'))

    def test_male_fighter_one_handed_sword_names_come_from_the_answer(self):
        values = self.slot('MFighter', 'WT_1HS')['values']
        self.assertEqual((values['RunAnimName'], values['Atk01AnimName'], values['DeathAnimName'], values['WaitAnimName']),
                         ('run_1HS_MFighter', 'Atk01_1HS_MFighter', 'Death_MFighter', 'wait_1HS_MFighter'))

    def test_male_fighter_bare_hand_chair_and_death_stand_names_come_from_the_wait_pose_answers(self):
        values = self.slot('MFighter', 'WT_HAND')['values']
        self.assertEqual((values['ChairWaitAnimName'], values['ChairStandAnimName'], values['DeathStandAnimName']),
                         ('ChairWait_MFighter', 'ChairStand_MFighter', 'Rebirth_MFighter'))
        self.assertEqual([row['answer'] for row in self.document['verification']['waitPoseAnswers']], ['RW-1 q1', 'RW-2 q2', 'RW-3 q1'])

    def test_no_player_body_has_a_sit_death_row_so_every_slot_dies_sitting_on_the_normal_death_as_rw3_1_states(self):
        slots = [slot for row in self.document['meshTypes'] for slot in row['weaponTypes']]
        self.assertEqual({slot['values'][family] for slot in slots for family in SIT_DEATH_FAMILIES}, {None})

    def rates(self, section):
        return next(row for row in self.document['meshTypes'] if row['section'] == section)['animationRates']

    def test_male_fighter_one_handed_sword_attack_rates_are_0_8333_and_the_bow_rates_are_1_1111_from_lineagewarrior_int(self):
        rates = self.rates('MFighter')
        for array in ('Atk01AnimRate', 'Atk02AnimRate', 'Atk03AnimRate'):
            with self.subTest(array=array):
                self.assertEqual((rates[array]['values'][1], rates[array]['values'][5]), (0.8333, 1.1111))
        self.assertIn({'index': 1, 'key': 'Atk01AnimRate[1]', 'text': '0.8333', 'line': 94}, rates['Atk01AnimRate']['rows'])
        self.assertIn({'index': 5, 'key': 'Atk01AnimRate[5]', 'text': '1.1111', 'line': 295}, rates['Atk01AnimRate']['rows'])
        self.assertEqual(self.document['source']['sha256'], '8d951cbccd010a849f05df827d7065ec5f9372245953e71f3e88344cf8189485')

    def test_every_player_attack_rate_is_0_8333_except_the_male_fighter_bow_and_the_throw_slot_is_absent_zero(self):
        for row in self.document['meshTypes']:
            for array in ('Atk01AnimRate', 'Atk02AnimRate', 'Atk03AnimRate'):
                rates = row['animationRates'][array]
                bow = 1.1111 if row['section'] == 'MFighter' else 0.8333
                with self.subTest(section=row['section'], array=array):
                    self.assertEqual(rates['values'], [0.8333] * 5 + [bow, 0, 0.8333])
                    self.assertEqual(rates['absent'], {'indexes': [6], 'reason': 'animation-rate-row-absent'})

    def test_no_player_body_has_a_run_or_walk_rate_row_so_every_slot_is_absent_zero(self):
        for row in self.document['meshTypes']:
            for array in ('RunAnimRate', 'WalkAnimRate'):
                with self.subTest(section=row['section'], array=array):
                    self.assertEqual((row['animationRates'][array]['values'], row['animationRates'][array]['rows']), ([0] * 8, []))
        self.assertEqual([row['answer'] for row in self.document['verification']['animationRateAnswers']], ['AR-1 q1', 'RW-2 q4'])

    def test_every_player_body_leaves_its_unindexed_sit_and_stand_rate_rows_unread(self):
        for row in self.document['meshTypes']:
            with self.subTest(section=row['section']):
                self.assertEqual([unread['key'] for unread in row['unreadRateRows']], ['sitanimrate', 'standanimrate'])
        self.assertEqual(next(row for row in self.document['meshTypes'] if row['section'] == 'MFighter')['unreadRateRows'],
                         [{'key': 'sitanimrate', 'text': '1.27451', 'line': 359}, {'key': 'standanimrate', 'text': '1.01307', 'line': 360}])

    def test_the_committed_recipe_pins_the_rate_answer_npc_row_counts_and_the_pre_pivot_zero_answer(self):
        verification = self.document['verification']
        self.assertEqual([(row['answer'], row['npcClassRows']) for row in verification['animationRateAnswers']], [('AR-1 q1', 49), ('RW-2 q4', 22)])
        self.assertEqual(verification['prePivotZeroAnswer'], pre_pivot_zero_source())

    def test_no_class_has_a_damage_family_and_the_female_mystic_duplicate_lies_outside_the_families(self):
        families = [row['family'] for row in self.document['families']]
        self.assertNotIn('DamageAnimName', families)
        self.assertNotIn('SpAtk13AnimName', families)
        self.assertIn('DamageFlyAnimName', families)


if __name__ == '__main__':
    unittest.main()
