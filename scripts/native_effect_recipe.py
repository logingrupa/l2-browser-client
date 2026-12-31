import copy
import hashlib
import json
import re
import struct

from actors.actor_unit_inventory import WEAPONGRP_TABLE_NAME
from actors.skill_dispatch_placement_summary import dispatch_validation_scope, validate_placement_when_present
from actors.weapon_effect_classes import WEAPONGRP_EFFECT_FIELD
from native_assets_lib.gltf import safe_name
from native_catalog.client_package_files import file_hash, json_bytes
from native_catalog.ue2 import FormatError
from reference_client_guard import require_reference_client

SCHEMA_VERSION = 1
QUALIFIED_NATIVE_CLASS_PATTERN = r'\w+(?:\.\w+)+'
SKILL_RECIPE_FIELDS = ('skillId', 'level')
WEAPON_ROWS_RECIPE_FIELDS = {'table', 'field', 'itemIds'}


def digest(value):
    return hashlib.sha256(json_bytes(value)).hexdigest()


def validated_effect_recipe(value):
    if not isinstance(value, dict) or value.get('schemaVersion') != SCHEMA_VERSION:
        raise FormatError('Effect recipe requires schemaVersion 1')
    allowed = {'schemaVersion', 'id', 'skillId', 'level', 'weaponRows', 'effectClasses', 'source', 'notes', 'sourceDispatch'}
    if set(value) - allowed:
        raise FormatError('Unknown effect recipe fields: ' + ', '.join(sorted(set(value) - allowed)))
    if not isinstance(value.get('id'), str) or not value['id']:
        raise FormatError('Effect recipe requires a stable id')
    if 'weaponRows' in value:
        _require_weapon_rows_recipe(value)
    else:
        for key in SKILL_RECIPE_FIELDS:
            if type(value.get(key)) is not int or value[key] < 1:
                raise FormatError('Effect recipe requires a positive integer ' + key)
    candidates = value.get('effectClasses', [])
    if not isinstance(candidates, list) or len(candidates) > 32:
        raise FormatError('effectClasses must be an array of at most 32 pinned candidates')
    seen = set()
    for item in candidates:
        if not isinstance(item, dict) or set(item) != {'object', 'packageSha256'}:
            raise FormatError('Each candidate requires only object and packageSha256')
        if not isinstance(item['object'], str) or not re.fullmatch(QUALIFIED_NATIVE_CLASS_PATTERN, item['object']):
            raise FormatError('Candidate must be a qualified native class identity')
        if not isinstance(item['packageSha256'], str) or not re.fullmatch(r'[0-9a-f]{64}', item['packageSha256']):
            raise FormatError('Candidate requires a lowercase SHA-256 source package pin')
        if item['object'].casefold() in seen:
            raise FormatError('Duplicate effect-class candidate')
        seen.add(item['object'].casefold())
    if 'sourceDispatch' in value:
        _dispatch_recipe(value['sourceDispatch'], seen)
    return json.loads(json_bytes(value))


def _require_weapon_rows_recipe(value):
    if any(key in value for key in (*SKILL_RECIPE_FIELDS, 'sourceDispatch')):
        raise FormatError('A weapon-row effect recipe names no skill row and no source dispatch')
    weapon_rows = value['weaponRows']
    if (not isinstance(weapon_rows, dict) or set(weapon_rows) != WEAPON_ROWS_RECIPE_FIELDS
            or weapon_rows['table'] != WEAPONGRP_TABLE_NAME or weapon_rows['field'] != WEAPONGRP_EFFECT_FIELD):
        raise FormatError(f'weaponRows requires table {WEAPONGRP_TABLE_NAME}, field {WEAPONGRP_EFFECT_FIELD} and itemIds')
    item_ids = weapon_rows['itemIds']
    if (not isinstance(item_ids, list) or not item_ids or any(type(item_id) is not int or item_id < 1 for item_id in item_ids)
            or item_ids != sorted(set(item_ids))):
        raise FormatError('weaponRows itemIds must be sorted unique positive integers')
    if not isinstance(value.get('effectClasses'), list) or len(value['effectClasses']) != 1:
        raise FormatError('A weapon-row effect recipe pins exactly one effect class')


def _dispatch_recipe(dispatch, effects):
    fields = {'binary', 'bindings', 'reviewedObservations', 'evidence', 'limitations'}
    if not isinstance(dispatch, dict) or set(dispatch) != fields:
        raise FormatError('sourceDispatch requires binary, bindings, reviewedObservations, evidence and limitations')
    binary = dispatch['binary']
    if (not isinstance(binary, dict) or set(binary) != {'path', 'bytes', 'sha256'}
            or not isinstance(binary['path'], str) or not binary['path'].lower().endswith('.dll')
            or type(binary['bytes']) is not int or binary['bytes'] < 1
            or not isinstance(binary['sha256'], str) or not re.fullmatch('[0-9a-f]{64}', binary['sha256'])):
        raise FormatError('Dispatch binary requires a source-relative DLL path, size and SHA-256')
    safe_name(binary['path'])
    if (not isinstance(dispatch['reviewedObservations'], dict)
            or any(not isinstance(dispatch[key], list) or not dispatch[key]
                or any(not isinstance(item, str) or not item for item in dispatch[key])
                for key in ('evidence', 'limitations'))):
        raise FormatError('Dispatch observations require explicit evidence and limitations')
    bindings = dispatch['bindings']
    if not isinstance(bindings, list) or not 1 <= len(bindings) <= 32:
        raise FormatError('Dispatch requires 1 to 32 reviewed bindings')
    addresses = {'switchVA', 'selectorBase', 'targetTable', 'caseVA', 'classPushVA', 'classLiteralVA'}
    fields = addresses | {'stage', 'effectObject', 'caseIndex', 'nativeSuperClass',
        'authoredPropertiesSha256', 'emittersSha256'}
    stages = set()
    for binding in bindings:
        if not isinstance(binding, dict) or set(binding) != fields:
            raise FormatError('Dispatch binding has missing or unknown fields')
        if (not isinstance(binding['stage'], str) or binding['stage'] not in ('init', 'preshot', 'shot', 'explosion')
                or binding['stage'] in stages):
            raise FormatError('Dispatch stage must be known and unique')
        stages.add(binding['stage'])
        if not isinstance(binding['effectObject'], str) or binding['effectObject'].casefold() not in effects:
            raise FormatError('Dispatch binding must name an explicitly pinned effect class')
        if type(binding['caseIndex']) is not int or not 0 <= binding['caseIndex'] <= 255:
            raise FormatError('Dispatch caseIndex must fit the native byte selector')
        if any(not isinstance(binding[key], str) or not re.fullmatch('0x[0-9a-f]{8}', binding[key]) for key in addresses):
            raise FormatError('Dispatch addresses must be lowercase 32-bit hexadecimal VAs')
        if (not isinstance(binding['nativeSuperClass'], str)
                or not re.fullmatch(QUALIFIED_NATIVE_CLASS_PATTERN, binding['nativeSuperClass'])
                or any(not isinstance(binding[key], str) or not re.fullmatch('[0-9a-f]{64}', binding[key])
                    for key in ('authoredPropertiesSha256', 'emittersSha256'))):
            raise FormatError('Dispatch binding requires superclass and authored-default pins')


def pe32_file_section_reader(data):
    try:
        pe = struct.unpack_from('<I', data, 0x3c)[0]
        machine, sections = struct.unpack_from('<HH', data, pe + 4)
        optional_size = struct.unpack_from('<H', data, pe + 20)[0]
        optional = pe + 24
        if (data[:2] != b'MZ' or data[pe:pe + 4] != b'PE\0\0' or machine != 0x14c
                or struct.unpack_from('<H', data, optional)[0] != 0x10b
                or optional_size < 96 or not 1 <= sections <= 96):
            raise FormatError('Dispatch binary must be an x86 PE32 image')
        base = struct.unpack_from('<I', data, optional + 28)[0]
        ranges = []
        for index in range(sections):
            _, rva, size, offset = struct.unpack_from('<IIII', data, optional + optional_size + index * 40 + 8)
            if offset + size > len(data):
                raise FormatError('Dispatch PE section exceeds source file')
            ranges.append((base + rva, offset, size))
    except struct.error as error:
        raise FormatError('Truncated dispatch PE32 image') from error

    def read(va, size):
        matches = [(offset + va - address) for address, offset, length in ranges
            if address <= va and va + size <= address + length]
        if len(matches) != 1:
            raise FormatError('Dispatch address is not uniquely file-backed: ' + hex(va))
        return data[matches[0]:matches[0] + size]
    return read


def validate_source_dispatch(client, recipe):
    dispatch = recipe.get('sourceDispatch')
    if dispatch is None:
        return None
    _dispatch_recipe(dispatch, {item['object'].casefold() for item in recipe['effectClasses']})
    validate_placement_when_present(dispatch)
    check_effect_source_files(client, [dispatch['binary']])
    data = require_reference_client(client).require_equal_file(safe_name(dispatch['binary']['path'])).read_bytes()
    if hashlib.sha256(data).hexdigest() != dispatch['binary']['sha256']:
        raise FormatError('Dispatch binary changed while reading')
    read, checks = pe32_file_section_reader(data), []
    for binding in dispatch['bindings']:
        addresses = {key: int(binding[key], 16) for key in
            ('switchVA', 'selectorBase', 'targetTable', 'caseVA', 'classPushVA', 'classLiteralVA')}
        expected = [
            ('switch', addresses['switchVA'], b'\x0f\xb6\x80' + struct.pack('<I', addresses['selectorBase'])
                + b'\xff\x24\x85' + struct.pack('<I', addresses['targetTable'])),
            ('skill-selector', addresses['selectorBase'] + recipe['skillId'] - 1, bytes([binding['caseIndex']])),
            ('case-target', addresses['targetTable'] + binding['caseIndex'] * 4, struct.pack('<I', addresses['caseVA'])),
            ('class-push', addresses['classPushVA'], b'\x68' + struct.pack('<I', addresses['classLiteralVA'])),
            ('class-literal', addresses['classLiteralVA'], (binding['effectObject'] + '\0').encode('utf-16-le')),
        ]
        for label, address, wanted in expected:
            actual = read(address, len(wanted))
            if actual != wanted:
                raise FormatError('Reviewed native dispatch check failed: ' + binding['stage'] + '/' + label)
            checks.append({'stage': binding['stage'], 'check': label, 'va': hex(address), 'hex': actual.hex()})
    return {**copy.deepcopy(dispatch), 'checks': checks,
        'validationScope': dispatch_validation_scope(dispatch)}


def validate_dispatch_defaults(dispatch, effects):
    if dispatch is None:
        return
    indexed = {effect['object'].casefold(): effect for effect in effects}
    for binding in dispatch['bindings']:
        effect = indexed[binding['effectObject'].casefold()]
        emitters = [{key: child[key] for key in ('name', 'class', 'properties')} for child in effect['children']]
        if (effect['nativeSuperClass'].casefold() != binding['nativeSuperClass'].casefold()
                or digest(effect['properties']) != binding['authoredPropertiesSha256']
                or digest(emitters) != binding['emittersSha256']):
            raise FormatError('Dispatch class authored defaults differ from reviewed source: ' + effect['object'])


def check_effect_source_files(client, records):
    seen = set()
    for record in records:
        name = safe_name(record['path'])
        if name.casefold() in seen:
            raise FormatError('Duplicate source file in effect receipt')
        seen.add(name.casefold())
        path = require_reference_client(client).require_equal_file(name)
        if not path.is_file() or path.stat().st_size != record['bytes'] or file_hash(path) != record['sha256']:
            raise FormatError('Effect source hash/size mismatch: ' + name)
