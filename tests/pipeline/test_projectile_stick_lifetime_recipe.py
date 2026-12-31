import json
from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from unittest import mock

from actors import projectile_stick_lifetime_cases, projectile_stick_lifetime_recipe
from actors.projectile_stick_lifetime_recipe import (PROJECTILE_STICK_LIFETIMES_RELATIVE_PATH, ProjectileStickLifetimeError,
                                                     projectile_stick_lifetime_document, projectile_stick_lifetime_payload)
from actors.projectile_values_answer import PROJECTILE_VALUES_ANSWER_SHA256, PROJECTILE_VALUES_MANIFEST_SHA256, projectile_values_claim
from native_load_site_values import LoadSiteValueError, replayed_byte_ranges, replayed_bytes
from projectile_values_delivery_fixture import DELIVERY_FIXTURE_FOLDER, answer_payload, delivery_of, pinned_fixture_delivery
from reference_client_guard import REFERENCE_CLIENT_LOCK_PATH, ReferenceClientLockError, require_reference_client

CLIENT_ROOT = Path('E:/Lineage2-client')
REA_ENGINE_SHA256 = '4dd2f63c606df5671702911fa1f8ddcc4099bf2b98b81e8aa88eed47f5405b08'
SOULSHOT_SHIELD_LITERAL_ADDRESS = 0x1085ad9c
SOULSHOT_TEST_IMMEDIATE_ADDRESS = 0x10627ea1
SHIELD_SOULSHOT_STORE_DISPLACEMENT_ADDRESS = 0x10627eb5
FLOAT32_TEN_MILLISECONDS = struct.unpack('<f', struct.pack('<f', 0.01))[0]
FLOAT32_TENTH = struct.unpack('<f', struct.pack('<f', 0.1))[0]
STICK_SECONDS_BY_CASE = {'bow-hit': 16.0, 'throw-hit': 2.0, 'shield-block': FLOAT32_TENTH, 'shield-block-critical': FLOAT32_TENTH,
                         'shield-block-soulshot': FLOAT32_TEN_MILLISECONDS}
LOAD_AND_STORE_SITES_BY_CASE = {'bow-hit': ('0x10627b38', '0x10627b41'), 'throw-hit': ('0x10627b52', '0x10627b58'),
                                'shield-block': ('0x106280de', '0x106280e4'), 'shield-block-critical': ('0x10628100', '0x10628106'),
                                'shield-block-soulshot': ('0x10627ead', '0x10627eb3')}
FLAGS = 'dword [dword [ebp+0x6c]+0x634]'
KIND_IS_ONE = ('eax-set-before-replay-is-one', 'eax-set-before-replay == 1', True)
ATTACKER_PRESENT = ('attacker-equals-edi-set-before-replay', 'dword [ebp+0x6c] == edi-set-before-replay', False)
ATTACKER_EQUALS_EDI = ('attacker-equals-edi-set-before-replay', 'dword [ebp+0x6c] == edi-set-before-replay', True)
ATTACKER_ACTION_PREDICATE = 'dword [dword [ebp+0x6c]+0x62c] == 7'
DRAW_TYPE_IS_MESH = ('projectile-draw-type-is-mesh', 'byte [dword [ebp+0x70]+0x35] == 2', True)
ATTACKER_NOT_ABSENT = ('attacker-absent', 'dword [ebp+0x6c] == 0', False)
CONDITION_ROUTES_BY_CASE = {
    'bow-hit': [('For every attacker whose action is not 7, so for the bow.',
                 [KIND_IS_ONE, ATTACKER_PRESENT, ('attacker-action-is-throw', ATTACKER_ACTION_PREDICATE, False)])],
    'throw-hit': [("If the attacker's action is 7 (throw)",
                   [KIND_IS_ONE, ATTACKER_PRESENT, ('attacker-action-is-throw', ATTACKER_ACTION_PREDICATE, True), DRAW_TYPE_IS_MESH]),
                  ('or there is no attacker', [KIND_IS_ONE, ATTACKER_EQUALS_EDI, DRAW_TYPE_IS_MESH])],
    'shield-block': [('if f & 4 and not f & 2: projectile.LifeSpan = 0.1',
                      [ATTACKER_NOT_ABSENT, ('soulshot', f'{FLAGS} & 0x8', False), ('shield', f'{FLAGS} & 0x4', True),
                       ('critical', f'{FLAGS} & 0x2', False)])],
    'shield-block-critical': [('if f & 4 and f & 2: projectile.LifeSpan = 0.1',
                               [ATTACKER_NOT_ABSENT, ('soulshot', f'{FLAGS} & 0x8', False), ('shield', f'{FLAGS} & 0x4', True),
                                ('critical', f'{FLAGS} & 0x2', True)])],
    'shield-block-soulshot': [('if f & 8: if f & 4: projectile.LifeSpan = 0.01',
                               [ATTACKER_NOT_ABSENT, ('soulshot', f'{FLAGS} & 0x8', True), ('shield', f'{FLAGS} & 0x4', True)])],
}
ATTACKER_COMPARE_REGISTER_ADDRESS = 0x10627b2c
COMPARE_EAX_WITH_ECX_OPERAND_BYTE = 0xc1


def replay_read(payload):
    ranges = replayed_byte_ranges(projectile_values_claim(json.loads(payload)), REA_ENGINE_SHA256)
    return lambda virtual_address, size: replayed_bytes(ranges, virtual_address, size)


def answer_with_replay_byte(virtual_address, value):
    answer = json.loads(answer_payload())
    for entry in projectile_values_claim(answer)['replay']:
        located = entry.get('decodedValues', entry)
        start, payload = int(located.get('va', '0x0'), 16), bytearray.fromhex(located.get('bytesHex', ''))
        if start <= virtual_address < start + len(payload):
            payload[virtual_address - start] = value
            located['bytesHex'] = payload.hex()
    return json.dumps(answer).encode('utf-8')


def answer_without_sentence(sentence):
    answer = json.loads(answer_payload())
    claim = projectile_values_claim(answer)
    claim['answer'], claim['pseudocode'] = claim['answer'].replace(sentence, ''), claim['pseudocode'].replace(sentence, '')
    return json.dumps(answer).encode('utf-8')


def document_of(payload, read=None):
    return projectile_stick_lifetime_document(delivery_of(payload), read or replay_read(payload), REA_ENGINE_SHA256)


def served_routes(case):
    return [(route['reaSentence'], [(condition['name'], condition['predicate'], condition['holds']) for condition in route['conditions']])
            for route in case['conditionRoutes']]


def cases_without_route(case_name, route_sentence):
    return tuple({**case, 'conditionRoutes': tuple(route for route in case['conditionRoutes'] if route['reaSentence'] != route_sentence)}
                 if case['case'] == case_name else case for case in projectile_stick_lifetime_cases.STICK_LIFETIME_CASES)


class StickLifetimeDocumentTests(unittest.TestCase):
    def test_each_case_serves_the_literal_its_load_site_reads_and_the_fstp_that_stores_it_into_one_field(self):
        document = projectile_stick_lifetime_document(pinned_fixture_delivery(), replay_read(answer_payload()), REA_ENGINE_SHA256)
        cases = {case['case']: case for case in document['cases']}
        self.assertEqual({name: case['seconds'] for name, case in cases.items()}, STICK_SECONDS_BY_CASE)
        self.assertEqual({name: (case['loadSite']['va'], case['storeSite']['va']) for name, case in cases.items()}, LOAD_AND_STORE_SITES_BY_CASE)
        self.assertEqual({(case['storeSite']['instructionBytes'], case['storeSite']['operand']) for case in cases.values()},
                         {('d99fe8000000', 'dword [edi+0xe8]')})
        self.assertEqual(document['writtenField'], {'displacement': '0xe8'})
        self.assertEqual(document['engine'], {'path': 'system/Engine.dll', 'sha256': REA_ENGINE_SHA256})

    def test_each_case_serves_every_decoded_route_from_the_start_of_the_replay_with_its_rea_sentence(self):
        document = document_of(answer_payload())
        self.assertEqual({case['case']: served_routes(case) for case in document['cases']}, CONDITION_ROUTES_BY_CASE)
        self.assertEqual({case['case']: case['conditionWalkStart'] for case in document['cases']},
                         {'bow-hit': '0x10627b18', 'throw-hit': '0x10627b18', 'shield-block': '0x10627e8c', 'shield-block-critical': '0x10627e8c',
                          'shield-block-soulshot': '0x10627e8c'})
        critical = next(case for case in document['cases'] if case['case'] == 'shield-block-critical')
        self.assertEqual([condition['jumpSites'] for condition in critical['conditionRoutes'][0]['conditions']],
                         [['0x10627e90'], ['0x10627ea2'], ['0x106280d7', '0x106280f1'], ['0x106280dc', '0x106280fa']])
        throw = next(case for case in document['cases'] if case['case'] == 'throw-hit')
        self.assertEqual([[condition['jumpSites'] for condition in route['conditions']] for route in throw['conditionRoutes']],
                         [[['0x10627b1f'], ['0x10627b2d'], ['0x10627b36'], ['0x10627b50']], [['0x10627b1f'], ['0x10627b2d'], ['0x10627b50']]])
        self.assertNotIn('miss', json.dumps({key: value for key, value in document.items() if key != 'verification'}))

    def test_a_decoded_route_the_case_does_not_name_and_a_route_sentence_the_claim_lacks_are_refused(self):
        with mock.patch.object(projectile_stick_lifetime_recipe, 'STICK_LIFETIME_CASES', cases_without_route('throw-hit', 'or there is no attacker')):
            with self.assertRaisesRegex(ProjectileStickLifetimeError, "^throw-hit is reached when .*'dword \\[ebp\\+0x6c\\] == "
                                                                      "edi-set-before-replay': True"):
                document_of(answer_payload())
        with self.assertRaisesRegex(ProjectileStickLifetimeError, "holds no sentence 'or there is no attacker'"):
            document_of(answer_without_sentence('or there is no attacker'))

    def test_a_compare_of_the_attacker_with_the_register_the_replay_loads_with_one_is_refused_as_another_route(self):
        with self.assertRaisesRegex(ProjectileStickLifetimeError, "^bow-hit is reached when .*'dword \\[ebp\\+0x6c\\] == 1': False"):
            document_of(answer_with_replay_byte(ATTACKER_COMPARE_REGISTER_ADDRESS, COMPARE_EAX_WITH_ECX_OPERAND_BYTE))

    def test_names_without_replay_bytes_are_served_only_as_code_read_only_with_their_rea_sentence(self):
        document = document_of(answer_payload())
        self.assertEqual(document['codeReadOnly'], {'function': projectile_stick_lifetime_cases.ATTACKED_NOTIFY_FUNCTION,
                                                    'writtenFieldName': projectile_stick_lifetime_cases.WRITTEN_FIELD_NAME})
        self.assertEqual({case['case']: case['codeReadOnly']['attachesToTarget']['value'] for case in document['cases']},
                         {'bow-hit': True, 'throw-hit': True, 'shield-block': False, 'shield-block-critical': False,
                          'shield-block-soulshot': True})
        with self.assertRaisesRegex(ProjectileStickLifetimeError, "holds no sentence 'That branch does attach the projectile to the target.'"):
            document_of(answer_without_sentence('That branch does attach the projectile to the target.'))

    def test_the_verification_pins_the_answer_and_the_delivery_manifest_that_lists_it(self):
        identity = projectile_stick_lifetime_document(pinned_fixture_delivery(), replay_read(answer_payload()),
                                                      REA_ENGINE_SHA256)['verification']['answer']
        self.assertEqual((identity['sha256'], identity['manifest']['sha256'], identity['manifest']['files']),
                         (PROJECTILE_VALUES_ANSWER_SHA256, PROJECTILE_VALUES_MANIFEST_SHA256, 48))
        self.assertEqual(identity['manifest']['path'], 'rea-deliveries/20261231-attack-projectile-rw10b/manifest.json')

    def test_a_literal_byte_that_differs_from_the_replay_is_refused(self):
        replayed = replay_read(answer_payload())
        changed = {SOULSHOT_SHIELD_LITERAL_ADDRESS: struct.pack('<f', 0.1)}
        with self.assertRaisesRegex(LoadSiteValueError, 'at 0x1085ad9c differ from the REA replay bytes 0ad7233c'):
            document_of(answer_payload(), lambda virtual_address, size: changed.get(virtual_address, replayed(virtual_address, size)))

    def test_a_flag_test_of_another_bit_and_a_store_to_another_field_are_refused(self):
        with self.assertRaisesRegex(ProjectileStickLifetimeError, '^shield-block is reached when .*& 0x1'):
            document_of(answer_with_replay_byte(SOULSHOT_TEST_IMMEDIATE_ADDRESS, 0x01))
        with self.assertRaisesRegex(ProjectileStickLifetimeError, r"displacements \['0xe8', '0xec'\], not one field"):
            document_of(answer_with_replay_byte(SHIELD_SOULSHOT_STORE_DISPLACEMENT_ADDRESS, 0xec))

    def test_a_value_the_rea_literals_do_not_hold_or_name_is_refused(self):
        answer = json.loads(answer_payload())
        projectile_values_claim(answer)['fixture']['outputs']['literals']['throw, 2 s'] = 2.5
        with self.assertRaisesRegex(ProjectileStickLifetimeError, 'throw-hit loads 2.0 at 0x10627b52, the REA claim reads 2.5'):
            document_of(json.dumps(answer).encode('utf-8'))
        del projectile_values_claim(answer)['fixture']['outputs']['literals']['arrow, 16 s']
        with self.assertRaisesRegex(ProjectileStickLifetimeError, "names no literal 'arrow, 16 s'"):
            document_of(json.dumps(answer).encode('utf-8'))


class StickLifetimeClientTests(unittest.TestCase):
    def setUp(self):
        if not (CLIENT_ROOT.is_dir() and REFERENCE_CLIENT_LOCK_PATH.is_file()):
            self.skipTest(f'the lock-equal client {CLIENT_ROOT.as_posix()} or the reference client lock is absent')
        try:
            require_reference_client(CLIENT_ROOT)
        except ReferenceClientLockError as error:
            self.skipTest(f'the client {CLIENT_ROOT.as_posix()} is not lock-equal: {error}')

    def test_the_client_engine_library_serves_the_five_lifetimes_and_the_committed_recipe_bytes(self):
        payload = projectile_stick_lifetime_payload(DELIVERY_FIXTURE_FOLDER, require_reference_client(CLIENT_ROOT))
        self.assertEqual({case['case']: case['seconds'] for case in json.loads(payload)['cases']}, STICK_SECONDS_BY_CASE)
        self.assertEqual(payload, (ROOT / PROJECTILE_STICK_LIFETIMES_RELATIVE_PATH).read_bytes())


if __name__ == '__main__':
    unittest.main()
