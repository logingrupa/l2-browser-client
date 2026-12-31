import json
from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from actors.projectile_stick_lifetime_recipe import (PROJECTILE_STICK_LIFETIMES_RELATIVE_PATH, ProjectileStickLifetimeError,
                                                     projectile_stick_lifetime_document, projectile_stick_lifetime_payload)
from actors.projectile_values_answer import PROJECTILE_VALUES_ANSWER_SHA256, projectile_values_claim
from native_load_site_values import LoadSiteValueError, replayed_byte_ranges, replayed_bytes
from reference_client_guard import REFERENCE_CLIENT_LOCK_PATH, ReferenceClientLockError, require_reference_client

CLIENT_ROOT = Path('E:/Lineage2-client')
ANSWER_FIXTURE_PATH = ROOT / 'tests' / 'fixtures' / 'projectile-values-rw10b-q7.json'
REA_ENGINE_SHA256 = '4dd2f63c606df5671702911fa1f8ddcc4099bf2b98b81e8aa88eed47f5405b08'
SOULSHOT_SHIELD_LITERAL_ADDRESS = 0x1085ad9c
FLOAT32_TEN_MILLISECONDS = struct.unpack('<f', struct.pack('<f', 0.01))[0]
FLOAT32_TENTH = struct.unpack('<f', struct.pack('<f', 0.1))[0]
STICK_SECONDS_BY_CASE = {'bow-hit': 16.0, 'throw-hit': 2.0, 'shield-block': FLOAT32_TENTH, 'shield-block-critical': FLOAT32_TENTH,
                         'shield-block-soulshot': FLOAT32_TEN_MILLISECONDS}
LOAD_SITE_BY_CASE = {'bow-hit': '0x10627b38', 'throw-hit': '0x10627b52', 'shield-block': '0x106280de',
                     'shield-block-critical': '0x10628100', 'shield-block-soulshot': '0x10627ead'}


def answer_payload():
    return ANSWER_FIXTURE_PATH.read_bytes()


def replay_read(payload, changed_bytes_by_address=None):
    ranges = replayed_byte_ranges(projectile_values_claim(json.loads(payload)), REA_ENGINE_SHA256)
    changed = changed_bytes_by_address or {}
    return lambda virtual_address, size: changed.get(virtual_address, replayed_bytes(ranges, virtual_address, size))


def answer_with_literal(label, value):
    answer = json.loads(answer_payload())
    projectile_values_claim(answer)['fixture']['outputs']['literals'][label] = value
    return json.dumps(answer).encode('utf-8')


class StickLifetimeDocumentTests(unittest.TestCase):
    def test_each_case_serves_the_literal_its_load_site_reads_with_its_condition_and_cite(self):
        document = projectile_stick_lifetime_document(answer_payload(), replay_read(answer_payload()), REA_ENGINE_SHA256)
        self.assertEqual({case['case']: case['seconds'] for case in document['cases']}, STICK_SECONDS_BY_CASE)
        self.assertEqual({case['case']: case['loadSite']['va'] for case in document['cases']}, LOAD_SITE_BY_CASE)
        self.assertEqual([case['case'] for case in document['cases'] if not case['attachesToTarget']], ['shield-block', 'shield-block-critical'])
        self.assertEqual(document['verification']['answer']['sha256'], PROJECTILE_VALUES_ANSWER_SHA256)
        self.assertEqual(document['engine'], {'path': 'system/Engine.dll', 'sha256': REA_ENGINE_SHA256})

    def test_a_literal_byte_that_differs_from_the_replay_is_refused(self):
        read = replay_read(answer_payload(), {SOULSHOT_SHIELD_LITERAL_ADDRESS: struct.pack('<f', 0.1)})
        with self.assertRaisesRegex(LoadSiteValueError, 'at 0x1085ad9c differ from the REA replay bytes 0ad7233c'):
            projectile_stick_lifetime_document(answer_payload(), read, REA_ENGINE_SHA256)

    def test_a_value_the_rea_literals_do_not_hold_or_name_is_refused(self):
        changed = answer_with_literal('throw, 2 s', 2.5)
        with self.assertRaisesRegex(ProjectileStickLifetimeError, 'throw-hit loads 2.0 at 0x10627b52, the REA claim reads 2.5'):
            projectile_stick_lifetime_document(changed, replay_read(changed), REA_ENGINE_SHA256)
        answer = json.loads(answer_payload())
        del projectile_values_claim(answer)['fixture']['outputs']['literals']['arrow, 16 s']
        unnamed = json.dumps(answer).encode('utf-8')
        with self.assertRaisesRegex(ProjectileStickLifetimeError, "names no literal 'arrow, 16 s'"):
            projectile_stick_lifetime_document(unnamed, replay_read(unnamed), REA_ENGINE_SHA256)


class StickLifetimeClientTests(unittest.TestCase):
    def setUp(self):
        if not (CLIENT_ROOT.is_dir() and REFERENCE_CLIENT_LOCK_PATH.is_file()):
            self.skipTest(f'the lock-equal client {CLIENT_ROOT.as_posix()} or the reference client lock is absent')
        try:
            require_reference_client(CLIENT_ROOT)
        except ReferenceClientLockError as error:
            self.skipTest(f'the client {CLIENT_ROOT.as_posix()} is not lock-equal: {error}')

    def test_the_client_engine_library_serves_the_five_lifetimes_and_the_committed_recipe_bytes(self):
        payload = projectile_stick_lifetime_payload(ANSWER_FIXTURE_PATH, require_reference_client(CLIENT_ROOT))
        self.assertEqual({case['case']: case['seconds'] for case in json.loads(payload)['cases']}, STICK_SECONDS_BY_CASE)
        self.assertEqual(payload, (ROOT / PROJECTILE_STICK_LIFETIMES_RELATIVE_PATH).read_bytes())


if __name__ == '__main__':
    unittest.main()
