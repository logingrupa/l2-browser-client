#!/usr/bin/env python3
import argparse
import hashlib
import json
import math
from pathlib import Path
import re
import sys

from actors.animation_rate_rows import ANIMATION_RATE_LIMITATION
from actors.character_animation_family_recipe import CHARACTER_ANIMATION_FAMILIES_RELATIVE_PATH, read_character_animation_families
from actors.npc_animation_families import NPC_ANIMATION_FAMILY_LIMITATION, NpcAnimationFamilyReader
from actors.npc_family_clip_resolution import clip_names_of_file_bytes, npc_family_clip_resolution
from actors.pawn_pre_pivot import PRE_PIVOT_ZERO_LIMITATION, pre_pivot_zero_axis_values, pre_pivot_zero_source
from native_assets_lib.class_default_inheritance import DefaultReader, class_default_tool_paths
from native_assets_lib.gltf import safe_name
from native_assets_lib.npc_table_row_audit import audited_npc_table_row, npc_table_row_spans
from native_assets_lib.sha256_identity import SHA256_HEX_PATTERN, sha256_hex_digest
from native_assets_lib.qualified_export_names import (UNMATCHED_ACTOR_CLASS_MESSAGE, UNMATCHED_NPC_MESH_MESSAGE, is_actor_class_chain,
                                                      package_export_objects, unique_qualified_export_match)
from native_catalog.client_package_files import file_hash, json_bytes, safe_output, within, write_output
from native_catalog.unreal_class_sources import DecodedSourceHashMismatchError, SourcePackages, UELIB_SHA256
from native_catalog.table_layouts.npcgrp_table_layout import NPCGRP_TABLE_LAYOUT
from native_catalog.table_layouts.npcname_table_layout import NPCNAME_TABLE_LAYOUT
from native_catalog.tables import decode413, decode_table, table_definition_pins
from native_catalog.ue2 import FormatError
from reference_client_guard import require_reference_client

REPOSITORY_ROOT = Path(__file__).resolve().parents[1]
OWNER_FILE = '.native-npc-profiles-owner.json'
KIND = 'native-npc-profiles'
SUPPORT = 'source-profile-fields-ready'
NPC_PROFILES_DESCRIPTION = ('Build source-backed NPC presentation profiles that join one exact localized name id to npcgrp, resolve the '
                            'actor class inheritance and keep unresolved actor defaults as explicit gaps; no native process or source writes.')
MAXIMUM_PROFILES_PER_BUNDLE = 256
MAXIMUM_NPC_PROFILE_BUNDLES = 64
PROFILE_SELECTION_FIELDS = frozenset({'npcId', 'expectedName', 'expectedMesh', 'expectedActorClass'})
MODEL_CATALOG_ID_FIELD = 'modelCatalogId'
MODEL_CATALOG_ID_PATTERN = re.compile(r'^npc-model:[a-f0-9]{64}$')
MODEL_CLIP_NAMES_FIELD = 'modelClipNames'
MAXIMUM_NPC_PROFILE_MANIFEST_BYTES = 8_000_000
NATIVE_SKELETAL_MESH_EXPORT_KIND = 'SkeletalMesh'
PAWN_CAN_JUMP_FIELD = 'bCanJump'
ACTOR_CLASS_INHERITANCE_MESSAGE = 'NPC actor class inheritance must resolve through Engine.Actor to Core.Object'
NPC_PROFILE_TABLE_LAYOUTS = {pin.name: pin for pin in (NPCNAME_TABLE_LAYOUT, NPCGRP_TABLE_LAYOUT)}


class UnresolvedActorDefaultError(FormatError):
    def __init__(self, field, message):
        super().__init__(message)
        self.field = field


def digest(value):
    return hashlib.sha256(json_bytes(value)).hexdigest()


def _recipe(value):
    required = {'schemaVersion', 'id', 'nameTable', 'sourceUnitsPerMetre', 'profiles'}
    if not isinstance(value, dict) or set(value) not in (required, required | {MODEL_CLIP_NAMES_FIELD}) or value.get('schemaVersion') != 1:
        raise FormatError('NPC profile recipe requires exactly schemaVersion, id, nameTable, sourceUnitsPerMetre and profiles, and optionally modelClipNames')
    if not isinstance(value['id'], str) or not re.fullmatch(r'[a-z0-9][a-z0-9:.-]{0,119}', value['id']):
        raise FormatError('NPC profile bundle requires a stable id')
    if not isinstance(value['nameTable'], str) or not re.fullmatch(r'npcname-\w+\.dat', value['nameTable']):
        raise FormatError('NPC profile recipe requires an explicit native npcname locale filename')
    if type(value['sourceUnitsPerMetre']) is not int or value['sourceUnitsPerMetre'] != 100:
        raise FormatError('Only the existing 100 native units per metre conversion policy is supported')
    if not isinstance(value['profiles'], list) or not 1 <= len(value['profiles']) <= MAXIMUM_PROFILES_PER_BUNDLE:
        raise FormatError(f'NPC profile recipe requires 1 to {MAXIMUM_PROFILES_PER_BUNDLE} explicit profiles')
    seen = set()
    for row in value['profiles']:
        if not isinstance(row, dict) or set(row) not in (PROFILE_SELECTION_FIELDS, PROFILE_SELECTION_FIELDS | {MODEL_CATALOG_ID_FIELD}):
            raise FormatError('NPC selection requires id and exact expected name, mesh and actor class, and optionally modelCatalogId')
        if MODEL_CATALOG_ID_FIELD in row and not (isinstance(row[MODEL_CATALOG_ID_FIELD], str)
                                                  and MODEL_CATALOG_ID_PATTERN.fullmatch(row[MODEL_CATALOG_ID_FIELD])):
            raise FormatError('NPC profile modelCatalogId must match ' + MODEL_CATALOG_ID_PATTERN.pattern)
        if type(row['npcId']) is not int or row['npcId'] < 1 or row['npcId'] in seen:
            raise FormatError('NPC profile id is invalid or duplicated')
        seen.add(row['npcId'])
        if not isinstance(row['expectedName'], str) or not row['expectedName']:
            raise FormatError('NPC expected name must be nonempty')
        for key in ('expectedMesh', 'expectedActorClass'):
            if not isinstance(row[key], str) or not re.fullmatch(r'\w+(?:\.\w+)+', row[key]):
                raise FormatError('NPC expected mesh/class must be qualified native identities')
    model_clip_names = value.get(MODEL_CLIP_NAMES_FIELD, {})
    model_catalog_ids = {row[MODEL_CATALOG_ID_FIELD] for row in value['profiles'] if MODEL_CATALOG_ID_FIELD in row}
    if not isinstance(model_clip_names, dict) or set(model_clip_names) != model_catalog_ids:
        raise FormatError('NPC profile recipe modelClipNames must name exactly the modelCatalogId of its profiles')
    if not all(isinstance(sha256, str) and SHA256_HEX_PATTERN.fullmatch(sha256) for sha256 in model_clip_names.values()):
        raise FormatError('NPC profile recipe modelClipNames must map each modelCatalogId to a clip-names.json sha256')
    return json.loads(json_bytes(value))


def recipe_with_model_clip_names(recipe, clip_names_files_by_model_catalog_id):
    model_catalog_ids = sorted({profile[MODEL_CATALOG_ID_FIELD] for profile in recipe['profiles']})
    return {**recipe, MODEL_CLIP_NAMES_FIELD: {model_catalog_id: sha256_hex_digest(clip_names_files_by_model_catalog_id[model_catalog_id])
                                               for model_catalog_id in model_catalog_ids}}


def model_clip_names_of_files(recipe, clip_names_files_by_model_catalog_id):
    pinned_sha256s = recipe.get(MODEL_CLIP_NAMES_FIELD, {})
    if set(clip_names_files_by_model_catalog_id) != set(pinned_sha256s):
        raise FormatError('NPC profile clip-names files must cover exactly the recipe modelClipNames')
    for model_catalog_id, payload in clip_names_files_by_model_catalog_id.items():
        if sha256_hex_digest(payload) != pinned_sha256s[model_catalog_id]:
            raise FormatError(f'{model_catalog_id} clip-names.json differs from the recipe modelClipNames sha256')
    return {model_catalog_id: clip_names_of_file_bytes(payload) for model_catalog_id, payload in clip_names_files_by_model_catalog_id.items()}


def npc_profile_tool_pins():
    library, powershell = class_default_tool_paths()
    if file_hash(library) != UELIB_SHA256:
        raise FormatError('NPC defaults require the pinned UELib build')
    here = Path(__file__).parent
    implementation = {name: file_hash(here / name) for name in (
        'native_actor_profiles.py', 'native_assets_lib/class_default_inheritance.py', 'native_catalog/unreal_class_sources.py',
        'native_catalog/extract_ue_defaults.ps1', 'native_catalog/tables.py', 'native_catalog/table_format_pins.py',
        'native_catalog/table_layouts/npcgrp_table_layout.py', 'native_catalog/table_layouts/npcname_table_layout.py',
        'native_catalog/ue2.py', 'native_catalog/client_package_files.py', 'native_assets_lib/gltf.py', 'native_assets_lib/qualified_export_names.py',
        'native_assets_lib/npc_table_row_audit.py', 'native_animation_families.py', 'native_catalog/lineage2_ver111_text.py',
        'actors/npc_animation_families.py', 'actors/character_animation_family_recipe.py', 'actors/animation_rate_rows.py',
        'actors/pawn_pre_pivot.py', 'native_assets_lib/finite_vectors.py', 'actors/npc_family_clip_resolution.py',
        'actors/animation_clip_name_matching.py')}
    return {'implementation': implementation, 'uelibSha256': UELIB_SHA256,
        'animationFamilyRecipeSha256': file_hash(REPOSITORY_ROOT / CHARACTER_ANIMATION_FAMILIES_RELATIVE_PATH),
        'powershellSha256': file_hash(powershell), 'pythonVersion': '.'.join(map(str, sys.version_info[:3])),
        'formatDefinitions': {name: table_definition_pins(pin) for name, pin in NPC_PROFILE_TABLE_LAYOUTS.items()}}


def select_exact_npc_rows_without_mesh_substitution(names, groups, selection):
    selected = []
    for table, key in ((names, 'id'), (groups, 'npc_id')):
        rows = table['data']['npc']
        identifiers = [row[key] for row in rows]
        if len(set(identifiers)) != len(identifiers):
            raise FormatError('Duplicate native NPC table identifiers')
        matches = [(index, row) for index, row in enumerate(rows) if row[key] == selection['npcId']]
        if len(matches) != 1:
            raise FormatError('Exact requested NPC id must exist uniquely in both tables')
        selected.append(matches[0])
    if selected[0][1]['name'] != selection['expectedName']:
        raise FormatError('NPC name differs from exact recipe selection')
    for key, expected in (('mesh_name', 'expectedMesh'), ('class_name', 'expectedActorClass')):
        if selected[1][1][key] != selection[expected]:
            raise FormatError('NPC presentation ' + key + ' differs from exact recipe selection')
    return selected


def trusted_decoded_table(client, table):
    _, decoded = decode413(require_reference_client(client).require_equal_file(table['source']).read_bytes())
    decoded_sha256 = hashlib.sha256(decoded).hexdigest()
    if decoded_sha256 != table['decodedSha256']:
        raise DecodedSourceHashMismatchError(table['source'] + ' decoded payload', table['decodedSha256'], decoded_sha256)
    return decoded


def resolved_profile(selection, definition, units, mesh_export, class_animation):
    properties = definition['effectiveProperties']
    profile = {'id': 'npc:' + str(selection['npcId']), 'npcId': selection['npcId'],
        'name': selection['expectedName'], 'mesh': mesh_export,
        'actorClass': selection['expectedActorClass'], 'sourceUnitsPerMetre': units, **class_animation}
    if MODEL_CATALOG_ID_FIELD in selection:
        profile[MODEL_CATALOG_ID_FIELD] = selection[MODEL_CATALOG_ID_FIELD]
    for native, field in (('DrawScale', 'drawScale'), ('CollisionRadius', 'collisionRadius'), ('CollisionHeight', 'collisionHeight')):
        value = properties.get(native)
        if type(value) not in (int, float) or not math.isfinite(value) or value <= 0:
            raise UnresolvedActorDefaultError(native, 'Unsupported or unresolved positive native actor field: ' + native)
        profile[field] = value
    for native, field in (('DrawScale3D', 'drawScale3D'), ('PrePivot', 'prePivot')):
        if native not in properties and native == 'PrePivot':
            profile[field] = pre_pivot_zero_axis_values()
            profile['prePivotSource'] = pre_pivot_zero_source()
            continue
        vector = properties.get(native)
        if (not isinstance(vector, dict) or set(vector) != set('XYZ')
                or any(type(vector[key]) not in (int, float) or not math.isfinite(vector[key]) for key in 'XYZ')):
            raise UnresolvedActorDefaultError(native, 'Unsupported or unresolved complete native vector: ' + native)
        if native == 'DrawScale3D' and any(vector[key] <= 0 for key in 'XYZ'):
            raise UnresolvedActorDefaultError(native, 'Nonpositive actor scale components are unsupported')
        profile[field] = [vector[key] for key in 'XYZ']
    if PAWN_CAN_JUMP_FIELD not in properties:
        profile.setdefault('unsupportedFields', []).append({'field': 'canJump',
            'reason': 'No authored or inherited bCanJump default; the class chain reaches no Engine.Pawn default and no pawn flag is synthesized.'})
    elif type(properties[PAWN_CAN_JUMP_FIELD]) is not bool:
        raise UnresolvedActorDefaultError(PAWN_CAN_JUMP_FIELD, 'Unsupported native pawn flag value: ' + PAWN_CAN_JUMP_FIELD)
    else:
        profile['canJump'] = properties[PAWN_CAN_JUMP_FIELD]
    return profile


def _extract_bundle(client, recipe, output, save, clip_names_by_model_catalog_id):
    tables = {NPCNAME_TABLE_LAYOUT.name: decode_table(client, NPCNAME_TABLE_LAYOUT, source_filename=recipe['nameTable']),
        NPCGRP_TABLE_LAYOUT.name: decode_table(client, NPCGRP_TABLE_LAYOUT)}
    row_spans = {name: npc_table_row_spans(NPC_PROFILE_TABLE_LAYOUTS[name], table, trusted_decoded_table(client, table))
                 for name, table in tables.items()}
    packages = SourcePackages(client)
    defaults = DefaultReader(client, packages, output / '.work', save, None)
    families_recipe = read_character_animation_families(REPOSITORY_ROOT)
    animation_family_reader = NpcAnimationFamilyReader(require_reference_client(client), families_recipe)
    profiles, selections, mesh_sources, excluded_profiles = [], [], [], []
    for selection in recipe['profiles']:
        rows = select_exact_npc_rows_without_mesh_substitution(tables['npcname'], tables['npcgrp'], selection)
        class_match = unique_qualified_export_match(package_export_objects(packages, selection['expectedActorClass']),
                                                    selection['expectedActorClass'], UNMATCHED_ACTOR_CLASS_MESSAGE)
        definition = defaults.get(selection['expectedActorClass'])
        chain, current = [], definition
        while current:
            chain.append(current['object'])
            parent = current['nativeSuperClass']
            current = defaults.definitions[parent.casefold()] if parent else None
        if not is_actor_class_chain(chain):
            raise FormatError(ACTOR_CLASS_INHERITANCE_MESSAGE)
        mesh_match = unique_qualified_export_match(package_export_objects(packages, selection['expectedMesh']), selection['expectedMesh'],
                                                   UNMATCHED_NPC_MESH_MESSAGE)
        mesh, _, _ = packages.resolve(selection['expectedMesh'], NATIVE_SKELETAL_MESH_EXPORT_KIND)
        try:
            profile = resolved_profile(selection, definition, recipe['sourceUnitsPerMetre'], mesh_match.export,
                                       animation_family_reader.class_animation(class_match.export))
        except UnresolvedActorDefaultError as error:
            excluded_profiles.append({'npcId': selection['npcId'], 'field': error.field})
            continue
        if MODEL_CATALOG_ID_FIELD in profile:
            profile['animationFamilyClips'] = npc_family_clip_resolution(profile['animationFamilies'], families_recipe,
                                                                         clip_names_by_model_catalog_id[profile[MODEL_CATALOG_ID_FIELD]])
        mesh_sources.append(mesh)
        profiles.append(profile)
        selections.append({'id': profiles[-1]['id'], 'classChain': chain, 'meshSource': mesh,
            'qualifiedNameMatches': {'actorClass': class_match._asdict(), 'mesh': mesh_match._asdict()},
            'nameRow': audited_npc_table_row(row_spans['npcname'], rows[0][0]),
            'groupRow': audited_npc_table_row(row_spans['npcgrp'], rows[1][0])})
    source_files = {}

    def source(name, decoded_sha256):
        if name not in source_files:
            path, reference_sha256 = require_reference_client(client).require_equal_file_with_sha256(name)
            source_files[name] = {'path': name, 'bytes': path.stat().st_size, 'sha256': reference_sha256}
        if source_files[name]['sha256'] != decoded_sha256:
            raise DecodedSourceHashMismatchError(name, source_files[name]['sha256'], decoded_sha256)

    for table in tables.values():
        source(table['source'], table['sourceSha256'])
    for mesh in mesh_sources:
        source(mesh['package'], mesh['packageSha256'])
    classes = sorted(defaults.definitions.values(), key=lambda row: row['object'])
    for definition in classes:
        source(definition['source']['package'], definition['source']['packageSha256'])
        save('source/classes/' + definition['object'] + '.json', json_bytes(definition))
    for localization in animation_family_reader.read_localization_sources():
        source_files.setdefault(localization['path'], localization)
    save('source/npc-selections.json', json_bytes({'tables': {name: {key: value for key, value in table.items() if key != 'data'}
        for name, table in tables.items()}, 'selections': selections}))
    return {'profiles': profiles, 'sourceFiles': [source_files[key] for key in sorted(source_files)],
        'sourceSelections': 'source/npc-selections.json', 'classDefinitions': [row['object'] for row in classes],
        'excludedProfiles': sorted(excluded_profiles, key=lambda excluded: excluded['npcId']),
        'animationFamilies': animation_family_reader.recipe_identity, 'support': SUPPORT, 'coverage': {'requestedProfiles': len(recipe['profiles']), 'resolvedProfiles': len(profiles),
            'nativeNameRows': len(tables['npcname']['data']['npc']), 'nativePresentationRows': len(tables['npcgrp']['data']['npc'])},
        'gaps': ['Source profile fields only; complete native actor placement, collision sweeps and runtime resource overrides are not certified.',
            'No NPC gameplay/server statistics or full NPC coverage is claimed.',
            'Unproven native fields remain in each profile unsupportedFields list; mesh origin and skeletal import offsets remain in the unchanged model asset.',
            NPC_ANIMATION_FAMILY_LIMITATION, ANIMATION_RATE_LIMITATION, PRE_PIVOT_ZERO_LIMITATION],
        'unsupported': [], 'visualAcceptance': 'unverified'}


def _check_sources(client, records):
    seen = set()
    for record in records:
        name = safe_name(record['path'])
        if name.casefold() in seen:
            raise FormatError('Duplicate source file in NPC profile receipt')
        seen.add(name.casefold())
        path, reference_sha256 = require_reference_client(client).require_equal_file_with_sha256(name)
        if path.stat().st_size != record['bytes'] or reference_sha256 != record['sha256']:
            raise DecodedSourceHashMismatchError(name, record['sha256'], reference_sha256)


def _verify(client, output, pins):
    receipt = json.loads((output / 'receipt.json').read_text(encoding='utf-8'))
    manifest = json.loads((output / 'manifest.json').read_text(encoding='utf-8'))
    if receipt.get('schemaVersion') != 1 or manifest.get('schemaVersion') != 1 or manifest.get('kind') != KIND:
        raise FormatError('Unsupported NPC profile bundle version/kind')
    if receipt.get('tools') != pins or manifest.get('tools') != pins:
        raise FormatError('NPC profile tool/implementation pins changed')
    if file_hash(output / 'manifest.json') != receipt.get('manifestSha256'):
        raise FormatError('NPC profile manifest hash mismatch')
    if receipt.get('recipeSha256') != digest(_recipe(manifest['recipe'])):
        raise FormatError('NPC profile recipe hash mismatch')
    if manifest.get('sourceFiles') != receipt.get('sourceFiles'):
        raise FormatError('NPC profile source provenance differs between manifest and receipt')
    _check_sources(client, receipt['sourceFiles'])
    seen = set()
    for record in receipt['files']:
        name = safe_name(record['file'])
        if name.casefold() in seen or name in ('manifest.json', 'receipt.json', OWNER_FILE):
            raise FormatError('Duplicate/reserved NPC profile artifact path')
        seen.add(name.casefold())
        path = within(output, name)
        if not path.is_file() or path.stat().st_size != record['bytes'] or file_hash(path) != record['sha256']:
            raise FormatError('NPC profile artifact hash/size mismatch: ' + name)
    if manifest.get('files') != receipt['files']:
        raise FormatError('NPC profile file allowlist differs from receipt')
    return manifest


def _summary(manifest, output, cache_hit):
    return {'id': manifest['id'], 'manifest': str(output / 'manifest.json'),
        'sha256': file_hash(output / 'manifest.json'), 'cacheHit': cache_hit,
        'support': manifest['support'], 'coverage': manifest['coverage'], 'gaps': manifest['gaps']}


def verify_npc_profiles(client, output):
    client, output = Path(client).resolve(strict=True), Path(output).resolve(strict=True)
    if output.is_relative_to(client) or client.is_relative_to(output):
        raise FormatError('NPC profile output must be outside the read-only client')
    return _summary(_verify(client, output, npc_profile_tool_pins()), output, True)


def migrate_npc_profiles(client, recipe, output, clip_names_files_by_model_catalog_id=None):
    client, output = Path(client).resolve(strict=True), Path(output).resolve()
    if not client.is_dir() or output.is_relative_to(client) or client.is_relative_to(output):
        raise FormatError('NPC profile output must be outside an existing read-only client directory')
    recipe, pins = _recipe(recipe), npc_profile_tool_pins()
    clip_names_by_model_catalog_id = model_clip_names_of_files(recipe, clip_names_files_by_model_catalog_id or {})
    owner_path = output / OWNER_FILE
    if owner_path.exists():
        owner = json.loads(owner_path.read_text(encoding='utf-8'))
        if owner.get('owner') != KIND or owner.get('schemaVersion') != 1 or owner.get('id') != recipe['id']:
            raise FormatError('Existing output is not owned by this NPC profile recipe')
        for name in owner.get('files', {}):
            safe_name(name)
    else:
        if output.exists() and (not output.is_dir() or any(output.iterdir())):
            raise FormatError('Refusing nonempty unowned NPC profile output')
        owner = {'schemaVersion': 1, 'owner': KIND, 'id': recipe['id'], 'files': {}}
        write_output(client, owner_path, json_bytes(owner))
    receipt_path = output / 'receipt.json'
    if receipt_path.exists():
        receipt = json.loads(receipt_path.read_text(encoding='utf-8'))
        if receipt.get('tools') == pins and receipt.get('recipeSha256') == digest(recipe):
            try:
                _check_sources(client, receipt['sourceFiles'])
            except (FormatError, DecodedSourceHashMismatchError):
                pass
            else:
                return _summary(_verify(client, output, pins), output, True)
    artifacts = {}
    safe_output(client, output / 'manifest.json')

    def write_owned(name, data):
        name = safe_name(name)
        path = within(output, name)
        previous = owner['files'].get(name)
        if path.exists() and (not previous or file_hash(path) != previous['sha256']):
            raise FormatError('Refusing to overwrite unowned or modified NPC profile artifact: ' + name)
        result = write_output(client, path, data)
        owner['files'][name] = {'bytes': result['bytes'], 'sha256': result['sha256']}
        owner['files'] = dict(sorted(owner['files'].items()))
        write_output(client, owner_path, json_bytes(owner))
        return result

    def save(name, data):
        if name in ('manifest.json', 'receipt.json', OWNER_FILE):
            raise FormatError('Reserved NPC profile artifact path')
        result = write_owned(name, data)
        artifacts[name] = {**result, 'file': name}
        return name

    data = _extract_bundle(client, recipe, output, save, clip_names_by_model_catalog_id)
    _check_sources(client, data['sourceFiles'])
    if npc_profile_tool_pins() != pins:
        raise FormatError('NPC profile implementation/tool changed during extraction; rerun')
    files = [artifacts[name] for name in sorted(artifacts)]
    manifest_bytes = json_bytes({'schemaVersion': 1, 'id': recipe['id'], 'kind': KIND, 'recipe': recipe, 'tools': pins, **data, 'files': files})
    if len(manifest_bytes) > MAXIMUM_NPC_PROFILE_MANIFEST_BYTES:
        raise FormatError(f'NPC profile manifest of {len(manifest_bytes)} bytes exceeds the {MAXIMUM_NPC_PROFILE_MANIFEST_BYTES} byte browser limit')
    write_owned('manifest.json', manifest_bytes)
    write_owned('receipt.json', json_bytes({'schemaVersion': 1, 'recipeSha256': digest(recipe),
        'tools': pins, 'manifestSha256': file_hash(output / 'manifest.json'),
        'sourceFiles': data['sourceFiles'], 'files': files}))
    return _summary(_verify(client, output, pins), output, False)


def main():
    parser = argparse.ArgumentParser(description=NPC_PROFILES_DESCRIPTION)
    parser.add_argument('--client', type=Path, required=True)
    parser.add_argument('--recipe', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--verify', action='store_true')
    args = parser.parse_args()
    require_reference_client(args.client)
    if args.verify:
        result = verify_npc_profiles(args.client, args.output)
    else:
        if not args.recipe:
            parser.error('--recipe is required unless --verify is supplied')
        result = migrate_npc_profiles(args.client, json.loads(args.recipe.read_text(encoding='utf-8-sig')), args.output)
    print(json.dumps(result, indent=2))
    return 0


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except (ValueError, OSError, KeyError) as error:
        print('Native NPC profiles failed: ' + str(error), file=sys.stderr)
        raise SystemExit(1)
