import sys
from pathlib import Path

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

import argparse
import json

from actors.pinned_answer_files import sha256_hex
from actors.projectile_stick_lifetime_cases import (ATTACKED_NOTIFY_FUNCTION, CONDITION_PREDICATES, STICK_LIFETIME_CASES,
                                                    WRITTEN_FIELD_NAME)
from actors.projectile_values_answer import (pinned_projectile_values_delivery, projectile_values_answer_identity, projectile_values_claim,
                                             write_or_check_generated_recipe)
from native_load_site_values import (engine_library_reader, fpu_literal_load_site_value, fpu_store_after_literal_load, replayed_byte_ranges,
                                     replayed_condition_routes_reaching)
from native_store.canonical_json import canonical_json_bytes
from native_x86_instructions import hex_address
from reference_client_guard import ENGINE_LIBRARY_RELATIVE_PATH, require_reference_client

REPOSITORY_ROOT = SCRIPTS_ROOT.parent
PROJECTILE_STICK_LIFETIMES_RELATIVE_PATH = 'recipes/actors/projectile-stick-lifetimes.json'
PROJECTILE_STICK_LIFETIMES_KIND = 'projectile-stick-lifetimes'
PROJECTILE_STICK_LIFETIMES_SCHEMA_VERSION = 3
PROJECTILE_STICK_LIFETIME_RECIPE_DESCRIPTION = (
    'Generate recipes/actors/projectile-stick-lifetimes.json: the LifeSpan literals AttackedNotify writes when a projectile hits, read from '
    'system/Engine.dll at their load sites with the fstp that stores each one and every route of branch conditions that reaches it, all '
    'checked against '
    'the RW-10b q7 replay bytes and claim. Names that only the REA code read gives are served as code-read-only with their REA sentence. '
    '--check compares and writes nothing.')


class ProjectileStickLifetimeError(ValueError):
    pass


def require_rea_sentence(claim, sentence):
    if sentence not in claim['answer'] and sentence not in claim['pseudocode']:
        raise ProjectileStickLifetimeError(f'the REA claim {claim["id"]} holds no sentence {sentence!r}')
    return sentence


def code_read_only(claim, entry):
    require_rea_sentence(claim, entry['reaSentence'])
    return dict(entry)


def require_rea_literal(case, load_site, rea_literals):
    if case['reaLiteral'] not in rea_literals:
        raise ProjectileStickLifetimeError(f'the REA claim names no literal {case["reaLiteral"]!r}')
    if rea_literals[case['reaLiteral']] != load_site['value']:
        raise ProjectileStickLifetimeError(f'{case["case"]} loads {load_site["value"]} at {load_site["va"]}, the REA claim reads '
                                           f'{rea_literals[case["reaLiteral"]]}')
    return load_site


def require_rea_store_site(case, store_site):
    if case['reaStoreSiteVa'] is not None and store_site['va'] != hex_address(case['reaStoreSiteVa']):
        raise ProjectileStickLifetimeError(f'{case["case"]} stores at {store_site["va"]}, the REA claim reads '
                                           f'{hex_address(case["reaStoreSiteVa"])}')
    return store_site


def predicate_holds_of_route(route):
    return {CONDITION_PREDICATES[name]['predicate']: holds for name, holds in route['conditions'].items()}


def named_condition(condition, name_by_predicate, claim):
    name = name_by_predicate[condition['predicate']]
    return {'name': name, **condition, 'reaSentence': require_rea_sentence(claim, CONDITION_PREDICATES[name]['reaSentence'])}


def named_route(route, decoded_conditions, claim):
    name_by_predicate = {CONDITION_PREDICATES[name]['predicate']: name for name in route['conditions']}
    return {'reaSentence': require_rea_sentence(claim, route['reaSentence']),
            'conditions': [named_condition(condition, name_by_predicate, claim) for condition in decoded_conditions]}


def named_condition_routes(case, decoded_routes, claim):
    decoded_by_holds = {}
    for decoded_conditions in decoded_routes:
        holds = tuple(sorted((condition['predicate'], condition['holds']) for condition in decoded_conditions))
        if holds in decoded_by_holds:
            raise ProjectileStickLifetimeError(f'{case["case"]} is reached twice when {dict(holds)}')
        decoded_by_holds[holds] = decoded_conditions
    expected_holds = [tuple(sorted(predicate_holds_of_route(route).items())) for route in case['conditionRoutes']]
    if set(decoded_by_holds) != set(expected_holds):
        raise ProjectileStickLifetimeError(f'{case["case"]} is reached when {[dict(holds) for holds in decoded_by_holds]}, the case names '
                                           f'{[dict(holds) for holds in expected_holds]}')
    return [named_route(route, decoded_by_holds[holds], claim) for route, holds in zip(case['conditionRoutes'], expected_holds)]


def stick_lifetime_case(case, read_virtual_address, replay_ranges, claim):
    load_site = require_rea_literal(case, fpu_literal_load_site_value(read_virtual_address, replay_ranges, case['loadSiteVa']),
                                    claim['fixture']['outputs']['literals'])
    store_site = require_rea_store_site(case, fpu_store_after_literal_load(read_virtual_address, replay_ranges, case['loadSiteVa']))
    routes = replayed_condition_routes_reaching(read_virtual_address, replay_ranges, case['walkStartVa'], case['loadSiteVa'])
    return {'case': case['case'], 'reaLiteral': case['reaLiteral'], 'seconds': load_site['value'],
            'loadSite': {key: value for key, value in load_site.items() if key != 'value'}, 'storeSite': store_site,
            'conditionWalkStart': hex_address(case['walkStartVa']), 'conditionRoutes': named_condition_routes(case, routes, claim),
            'codeReadOnly': {'attachesToTarget': code_read_only(claim, case['attachesToTarget'])}}


def written_field(cases, claim):
    displacements = {case['storeSite']['displacement'] for case in cases}
    if len(displacements) != 1:
        raise ProjectileStickLifetimeError(f'the stick lifetimes are stored at the displacements {sorted(displacements)}, not one field')
    [displacement] = displacements
    if f'(+{displacement})' not in require_rea_sentence(claim, WRITTEN_FIELD_NAME['reaSentence']):
        raise ProjectileStickLifetimeError(f'the stores write +{displacement}, the REA claim names another LifeSpan offset')
    return {'displacement': displacement}


def projectile_stick_lifetime_document(delivery, read_virtual_address, engine_sha256):
    claim = projectile_values_claim(delivery.answer())
    replay_ranges = replayed_byte_ranges(claim, engine_sha256)
    cases = [stick_lifetime_case(case, read_virtual_address, replay_ranges, claim) for case in STICK_LIFETIME_CASES]
    return {'schemaVersion': PROJECTILE_STICK_LIFETIMES_SCHEMA_VERSION, 'kind': PROJECTILE_STICK_LIFETIMES_KIND,
            'verification': {'answer': projectile_values_answer_identity(delivery)},
            'engine': {'path': ENGINE_LIBRARY_RELATIVE_PATH, 'sha256': engine_sha256}, 'writtenField': written_field(cases, claim),
            'codeReadOnly': {'function': code_read_only(claim, ATTACKED_NOTIFY_FUNCTION),
                             'writtenFieldName': code_read_only(claim, WRITTEN_FIELD_NAME)},
            'cases': cases}


def projectile_stick_lifetime_payload(delivery_folder, client_access):
    read_virtual_address, engine_sha256 = engine_library_reader(client_access)
    return canonical_json_bytes(projectile_stick_lifetime_document(pinned_projectile_values_delivery(delivery_folder), read_virtual_address,
                                                                   engine_sha256))


def main(argv=None):
    parser = argparse.ArgumentParser(description=PROJECTILE_STICK_LIFETIME_RECIPE_DESCRIPTION)
    parser.add_argument('--delivery', type=Path, required=True)
    parser.add_argument('--client', type=Path, required=True)
    parser.add_argument('--check', action='store_true')
    arguments = parser.parse_args(argv)
    try:
        payload = projectile_stick_lifetime_payload(arguments.delivery, require_reference_client(arguments.client))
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
