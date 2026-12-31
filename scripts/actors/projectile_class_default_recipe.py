import sys
from pathlib import Path

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

import argparse
import json
import math
import struct

from actors.pinned_answer_files import sha256_hex
from actors.projectile_values_answer import (pinned_projectile_values_answer, projectile_values_answer_identity, projectile_values_claim,
                                             write_or_check_generated_recipe)
from native_assets_lib.class_defaults import ReferenceClientClassScripts, cached_class_chain, class_default_value
from native_store.canonical_json import canonical_json_bytes
from reference_client_guard import require_reference_client

REPOSITORY_ROOT = SCRIPTS_ROOT.parent
PROJECTILE_CLASS_DEFAULTS_RELATIVE_PATH = 'recipes/actors/projectile-class-defaults.json'
PROJECTILE_CLASS_DEFAULTS_KIND = 'projectile-class-defaults'
PROJECTILE_CLASS_DEFAULTS_SCHEMA_VERSION = 1
PROJECTILE_CLASS_OBJECTS = ('LineageEffect.NArrow', 'LineageEffect.NSpear')
PROJECTILE_FIELDS = ('Speed', 'AccSpeed', 'LifeSpan')
UE_ZERO_PROVENANCE = 'ue-zero'
UNSET_CLASS_DEFAULT_REASON_PREFIX = 'projectile-class-default-unset:'
FLOAT32_FORMAT = '<f'
PROJECTILE_CLASS_DEFAULT_RECIPE_DESCRIPTION = (
    'Generate recipes/actors/projectile-class-defaults.json: Speed, AccSpeed and LifeSpan of LineageEffect.NArrow and LineageEffect.NSpear, '
    'read from the client packages through the class-default chain with the subclass value over the parent value, each checked against '
    'the RW-10b q7 claim. --check compares and writes nothing.')


class ProjectileClassDefaultError(ValueError):
    pass


def float32_value(value, label):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ProjectileClassDefaultError(f'{label} is not a number: {value!r}')
    try:
        rounded = struct.unpack(FLOAT32_FORMAT, struct.pack(FLOAT32_FORMAT, value))[0]
    except OverflowError as error:
        raise ProjectileClassDefaultError(f'{label} {value!r} lies outside float32') from error
    if not math.isfinite(rounded):
        raise ProjectileClassDefaultError(f'{label} {value!r} is not finite')
    return rounded


def chain_identity(chain, class_object):
    identities = [definition['identity'] for definition in chain if definition['identity']['object'] == class_object]
    if len(identities) != 1:
        raise ProjectileClassDefaultError(f'{class_object} is not one class of the chain of {chain[0]["identity"]["object"]}')
    return identities[0]


def projectile_class_default_record(field, chain):
    class_default = class_default_value(field, chain)
    label = f'{chain[0]["identity"]["object"]}.{field}'
    if class_default.provenance == UE_ZERO_PROVENANCE:
        raise ProjectileClassDefaultError(f'{UNSET_CLASS_DEFAULT_REASON_PREFIX}{label} is set by no class of its chain, declared by '
                                          f'{class_default.declaring_class}')
    setter = chain_identity(chain, class_default.declaring_class)
    return {'field': field, 'value': float32_value(class_default.value, label), 'provenance': class_default.provenance,
            'class': setter['object'], 'package': setter['package'], 'packageSha256': setter['packageSha256']}


def rea_class_defaults_by_class(claim):
    return {entry['cls'].casefold(): entry for entry in claim['fixture']['outputs']['classDefaults'].values()}


def rea_package_sha256(answer, package):
    hashes = [sha256 for path, sha256 in answer['inputHashes'].items()
              if path.replace('\\', '/').casefold().endswith('/' + package.casefold())]
    if len(hashes) != 1:
        raise ProjectileClassDefaultError(f'the REA answer names no single input hash for {package}')
    return hashes[0]


def rea_setter(record, chain, rea_by_class):
    for definition in chain:
        class_object = definition['identity']['object']
        entry = rea_by_class.get(class_object.casefold())
        if entry is None:
            raise ProjectileClassDefaultError(f'the REA claim reads no defaults of {class_object} before it names a setter of {record["field"]}')
        authored = {name.casefold(): value for name, value in entry['authored'].items()}
        if record['field'].casefold() in authored:
            return entry, authored[record['field'].casefold()]
    raise ProjectileClassDefaultError(f'the REA claim names no setter of {record["field"]}')


def require_rea_class_default(record, chain, answer, rea_by_class):
    entry, rea_value = rea_setter(record, chain, rea_by_class)
    label = f'{chain[0]["identity"]["object"]}.{record["field"]}'
    if entry['cls'].casefold() != record['class'].casefold() or entry['package'].casefold() != record['package'].casefold():
        raise ProjectileClassDefaultError(f'{label} is set by {record["class"]} in {record["package"]}, the REA claim reads {entry["cls"]} '
                                          f'in {entry["package"]}')
    if float32_value(rea_value, label) != record['value']:
        raise ProjectileClassDefaultError(f'{label} is {record["value"]}, the REA claim reads {rea_value}')
    if rea_package_sha256(answer, record['package']) != record['packageSha256']:
        raise ProjectileClassDefaultError(f'{record["package"]} is not the package the REA claim read')
    return record


def projectile_class_entry(class_object, answer, rea_by_class, work_root, class_scripts):
    chain = cached_class_chain(class_object, work_root, class_scripts)
    identity = chain[0]['identity']
    return {'class': identity['object'], 'superClass': identity['superClass'], 'package': identity['package'],
            'packageSha256': identity['packageSha256'],
            'values': [require_rea_class_default(projectile_class_default_record(field, chain), chain, answer, rea_by_class)
                       for field in PROJECTILE_FIELDS]}


def projectile_class_default_document(answer_payload, work_root, class_scripts):
    answer = json.loads(answer_payload)
    rea_by_class = rea_class_defaults_by_class(projectile_values_claim(answer))
    return {'schemaVersion': PROJECTILE_CLASS_DEFAULTS_SCHEMA_VERSION, 'kind': PROJECTILE_CLASS_DEFAULTS_KIND,
            'verification': {'answer': projectile_values_answer_identity(answer_payload)}, 'fields': list(PROJECTILE_FIELDS),
            'classes': [projectile_class_entry(class_object, answer, rea_by_class, work_root, class_scripts)
                        for class_object in PROJECTILE_CLASS_OBJECTS]}


def projectile_class_default_payload(answer_path, work_root, client_access):
    return canonical_json_bytes(projectile_class_default_document(pinned_projectile_values_answer(answer_path), work_root,
                                                                  ReferenceClientClassScripts(client_access.root)))


def main(argv=None):
    parser = argparse.ArgumentParser(description=PROJECTILE_CLASS_DEFAULT_RECIPE_DESCRIPTION)
    parser.add_argument('--answer', type=Path, required=True)
    parser.add_argument('--client', type=Path, required=True)
    parser.add_argument('--work-root', type=Path, required=True)
    parser.add_argument('--check', action='store_true')
    arguments = parser.parse_args(argv)
    try:
        payload = projectile_class_default_payload(arguments.answer, arguments.work_root, require_reference_client(arguments.client))
        write_or_check_generated_recipe(REPOSITORY_ROOT, PROJECTILE_CLASS_DEFAULTS_RELATIVE_PATH, payload, arguments.check)
    except (OSError, ValueError, KeyError) as error:
        print(f'Projectile class default recipe failed: {error}', file=sys.stderr)
        return 1
    document = json.loads(payload)
    print(json.dumps({'bytes': len(payload), 'sha256': sha256_hex(payload), 'classes': len(document['classes']),
                      'values': sum(len(entry['values']) for entry in document['classes'])}, sort_keys=True))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
