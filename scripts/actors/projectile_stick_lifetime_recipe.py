import sys
from pathlib import Path

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

import argparse
import json

from actors.pinned_answer_files import sha256_hex
from actors.projectile_values_answer import (pinned_projectile_values_answer, projectile_values_answer_identity, projectile_values_claim,
                                             write_or_check_generated_recipe)
from native_load_site_values import engine_library_reader, fpu_literal_load_site_value, hex_address, replayed_byte_ranges
from native_store.canonical_json import canonical_json_bytes
from reference_client_guard import ENGINE_LIBRARY_RELATIVE_PATH, require_reference_client

REPOSITORY_ROOT = SCRIPTS_ROOT.parent
PROJECTILE_STICK_LIFETIMES_RELATIVE_PATH = 'recipes/actors/projectile-stick-lifetimes.json'
PROJECTILE_STICK_LIFETIMES_KIND = 'projectile-stick-lifetimes'
PROJECTILE_STICK_LIFETIMES_SCHEMA_VERSION = 1
ATTACKED_NOTIFY_FUNCTION = {'name': 'AttackedNotify', 'va': hex_address(0x10627690), 'kind': 1}
WRITTEN_PROJECTILE_FIELD = {'name': 'LifeSpan', 'offset': '0xe8'}
ATTACKER_FLAGS = {'offset': '0x634', 'miss': 1, 'critical': 2, 'shield': 4, 'soulshot': 8}
STICK_LIFETIME_CASES = (
    {'case': 'bow-hit', 'reaLiteral': 'arrow, 16 s', 'loadSiteVa': 0x10627b38, 'attachesToTarget': True,
     'condition': 'an attacker whose action (+0x62c) is not 7, so the bow'},
    {'case': 'throw-hit', 'reaLiteral': 'throw, 2 s', 'loadSiteVa': 0x10627b52, 'attachesToTarget': True,
     'condition': 'the attacker action is 7 (throw) or there is no attacker, and the projectile DrawType (+0x35) is 2 (mesh); '
                  'another DrawType destroys the projectile at the end of the call'},
    {'case': 'shield-block', 'reaLiteral': 'shield block, 0.1 s', 'loadSiteVa': 0x106280de, 'attachesToTarget': False,
     'condition': 'attacker flags hold shield and neither soulshot nor critical; replaces the 16 or 2 s'},
    {'case': 'shield-block-critical', 'reaLiteral': 'shield block with critical, 0.1 s', 'loadSiteVa': 0x10628100, 'attachesToTarget': False,
     'condition': 'attacker flags hold shield and critical without soulshot; replaces the 16 or 2 s, DamageEffect and p_u004_a play'},
    {'case': 'shield-block-soulshot', 'reaLiteral': 'shield block with soulshot, 0.01 s', 'loadSiteVa': 0x10627ead, 'attachesToTarget': True,
     'condition': 'attacker flags hold soulshot and shield; replaces the 16 or 2 s'},
)
PROJECTILE_STICK_LIFETIME_RECIPE_DESCRIPTION = (
    'Generate recipes/actors/projectile-stick-lifetimes.json: the LifeSpan literals AttackedNotify writes when a projectile hits, read from '
    'system/Engine.dll at their load sites and checked against the RW-10b q7 replay bytes and literals. --check compares and writes nothing.')


class ProjectileStickLifetimeError(ValueError):
    pass


def require_rea_literal(case, load_site, rea_literals):
    if case['reaLiteral'] not in rea_literals:
        raise ProjectileStickLifetimeError(f'the REA claim names no literal {case["reaLiteral"]!r}')
    if rea_literals[case['reaLiteral']] != load_site['value']:
        raise ProjectileStickLifetimeError(f'{case["case"]} loads {load_site["value"]} at {load_site["va"]}, the REA claim reads '
                                           f'{rea_literals[case["reaLiteral"]]}')
    return load_site


def stick_lifetime_case(case, read_virtual_address, replay_ranges, rea_literals):
    load_site = require_rea_literal(case, fpu_literal_load_site_value(read_virtual_address, replay_ranges, case['loadSiteVa']), rea_literals)
    return {'case': case['case'], 'reaLiteral': case['reaLiteral'], 'condition': case['condition'],
            'attachesToTarget': case['attachesToTarget'], 'seconds': load_site['value'],
            'loadSite': {key: value for key, value in load_site.items() if key != 'value'}}


def projectile_stick_lifetime_document(answer_payload, read_virtual_address, engine_sha256):
    claim = projectile_values_claim(json.loads(answer_payload))
    replay_ranges = replayed_byte_ranges(claim, engine_sha256)
    rea_literals = claim['fixture']['outputs']['literals']
    return {'schemaVersion': PROJECTILE_STICK_LIFETIMES_SCHEMA_VERSION, 'kind': PROJECTILE_STICK_LIFETIMES_KIND,
            'verification': {'answer': projectile_values_answer_identity(answer_payload)},
            'engine': {'path': ENGINE_LIBRARY_RELATIVE_PATH, 'sha256': engine_sha256}, 'function': ATTACKED_NOTIFY_FUNCTION,
            'writtenField': WRITTEN_PROJECTILE_FIELD, 'attackerFlags': ATTACKER_FLAGS,
            'cases': [stick_lifetime_case(case, read_virtual_address, replay_ranges, rea_literals) for case in STICK_LIFETIME_CASES]}


def projectile_stick_lifetime_payload(answer_path, client_access):
    read_virtual_address, engine_sha256 = engine_library_reader(client_access)
    return canonical_json_bytes(projectile_stick_lifetime_document(pinned_projectile_values_answer(answer_path), read_virtual_address,
                                                                   engine_sha256))


def main(argv=None):
    parser = argparse.ArgumentParser(description=PROJECTILE_STICK_LIFETIME_RECIPE_DESCRIPTION)
    parser.add_argument('--answer', type=Path, required=True)
    parser.add_argument('--client', type=Path, required=True)
    parser.add_argument('--check', action='store_true')
    arguments = parser.parse_args(argv)
    try:
        payload = projectile_stick_lifetime_payload(arguments.answer, require_reference_client(arguments.client))
        write_or_check_generated_recipe(REPOSITORY_ROOT, PROJECTILE_STICK_LIFETIMES_RELATIVE_PATH, payload, arguments.check)
    except (OSError, ValueError, KeyError) as error:
        print(f'Projectile stick lifetime recipe failed: {error}', file=sys.stderr)
        return 1
    document = json.loads(payload)
    print(json.dumps({'bytes': len(payload), 'sha256': sha256_hex(payload), 'cases': len(document['cases']),
                      'seconds': [case['seconds'] for case in document['cases']]}, sort_keys=True))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
