#!/usr/bin/env python3
import argparse
import copy
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import zipfile

from actors.skill_dispatch_placement_summary import native_attachment_and_dispatch_gap_reason
from native_assets import Converter, UMODEL, UMODEL_SHA256, implementation_hash, verify_archive
from native_store.converter_request_lock import convert_under_request_lock
from native_store.partial_converter_targets import raise_when_the_converter_target_is_partial
from native_assets_lib.class_default_inheritance import (DefaultReader, class_default_tool_paths,
                                                        merge_typed_defaults_replacing_raw_values_whole)
from native_assets_lib.emitter_classes import CONVERTED_EMITTER_CLASSES
from native_assets_lib.gltf import safe_name
from native_assets_lib.object_property_values import object_values
from native_catalog.client_package_files import file_hash, json_bytes, safe_output, within, write_output
from native_catalog.unreal_class_sources import CLASS_DECOMPILE_CACHE_FOLDER_NAME, SourcePackages, UELIB_SHA256, references
from native_catalog.table_format_pins import CRYPTO_HASH, DESCRIPTOR_FILE, DESCRIPTOR_SHA256
from native_catalog.tables import CRYPTO_SOURCE, SCHEMA_ROOT, checked_bytes, layout_pin_path
from native_catalog.ue2 import FormatError
from native_effect_recipe import (SCHEMA_VERSION, check_effect_source_files, digest, validate_dispatch_defaults, validate_source_dispatch,
                                  validated_effect_recipe)
from native_effect_source_selection import (CANDIDATE_STATUS, EFFECT_SOURCE_TABLE_LAYOUTS, VERIFIED_ASSOCIATION_STATUSES, effect_source_rows,
                                            select_effect_roots)
from reference_client_guard import require_reference_client

EFFECT_BUNDLE_SOURCE_FILES = tuple(Path(__file__).with_name(name) for name in
                                   ('native_effect_bundle.py', 'native_effect_recipe.py', 'native_effect_source_selection.py'))
MAX_DEPENDENCIES = 1024
OWNER_FILE = '.native-effect-bundle-owner.json'
MATERIAL_CLASSES = {'Texture', 'Shader', 'FinalBlend', 'TexPanner', 'TexRotator',
    'TexOscillator', 'TexScaler', 'TexEnvMap', 'Combiner', 'ColorModifier',
    'ConstantColor', 'FadeColor', 'MaterialSwitch', 'MaterialSequence', 'TexCoordSource'}
ASSET_KINDS = {'StaticMesh': 'model', 'SkeletalMesh': 'model', 'Texture': 'texture', 'Sound': 'audio'}
UNCONVERTED_EMITTER_REASON = 'Emitter record retained; its class has no converter route, so its references are not converted.'
NATIVE_EFFECT_BUNDLE_DESCRIPTION = ('Repeatable raw native effects with table or reviewed binary dispatch evidence. Pinned switch and '
    'class-literal checks establish bounded source associations; they do not execute native dispatch or certify timing, attachment or playback.')


def _tool_paths():
    return (Path(os.environ.get('L2_UMODEL', str(UMODEL))), *class_default_tool_paths())


def _tool_pins():
    umodel, library, powershell = _tool_paths()
    if file_hash(umodel) != UMODEL_SHA256 or file_hash(library) != UELIB_SHA256:
        raise FormatError('Effect migration requires the pinned UModel and UELib builds')
    definitions = {'crypto': hashlib.sha256(checked_bytes(CRYPTO_SOURCE, CRYPTO_HASH)).hexdigest()}
    definitions[DESCRIPTOR_FILE] = hashlib.sha256(checked_bytes(SCHEMA_ROOT / DESCRIPTOR_FILE, DESCRIPTOR_SHA256)).hexdigest()
    for pin in EFFECT_SOURCE_TABLE_LAYOUTS:
        definitions[pin.layout_file] = hashlib.sha256(checked_bytes(layout_pin_path(pin), pin.layout_sha256)).hexdigest()
    return {'effectBundleSha256': digest({path.name: file_hash(path) for path in EFFECT_BUNDLE_SOURCE_FILES}), 'converterSha256': implementation_hash(),
        'umodelSha256': UMODEL_SHA256, 'uelibSha256': UELIB_SHA256,
        'powershellSha256': file_hash(powershell), 'formatDefinitions': definitions,
        'pythonVersion': '.'.join(map(str, sys.version_info[:3]))}


def _object_references(tags):
    for tag in tags:
        if tag['type'] in (5, 8) and isinstance(tag.get('value'), dict) and tag['value'].get('object'):
            yield tag['name'] + (f'[{tag["arrayIndex"]}]' if tag.get('arrayIndex') is not None else ''), tag['value']['object']


def _path_free_gap_reason(error, client, output, converter_output):
    value = str(error)
    for root, placeholder in ((client, '<source>'), (output, '<output>'), (converter_output, '<converter>')):
        value = value.replace(str(root), placeholder).replace(str(root).replace('\\', '/'), placeholder)
    return re.sub(r'([/\\]\.work[/\\])[^/\\\s]+', r'\1<job>', value)


def _extract_bundle(client, recipe, output, save, converter_output):
    dispatch = validate_source_dispatch(client, recipe)
    source_rows = effect_source_rows(client, recipe)
    tables = source_rows.table_sources()
    save(source_rows.rows_file, json_bytes({**source_rows.graph_rows, 'tables': tables}))
    packages = SourcePackages(client)
    root, stages, other, records, associations = select_effect_roots(packages, recipe, source_rows.description_row, dispatch)
    defaults = DefaultReader(client, packages, output / '.work', save, Path(converter_output) / CLASS_DECOMPILE_CACHE_FOLDER_NAME)
    effects = []
    pending, edges, objects, unresolved, converted, extra_sources = [], [], {}, [], [], {}
    gaps = [
        {'feature': 'native-particle-runtime', 'reason': 'Raw authored emitter data is migrated; Babylon particle integration is not implemented.'},
        {'feature': 'native-blend-equations', 'reason': 'DrawStyle/material values and enums are retained; native render equations are not inferred from names.'},
        {'feature': 'native-attachment-and-dispatch', 'reason': native_attachment_and_dispatch_gap_reason(dispatch)},
        {'feature': 'full-character-attack-motion', 'reason': 'Full native attack and coordinated skill motion remain visually unverified; no clip is guessed.'},
        {'feature': 'implicit-native-constructor-values', 'reason': 'Only recovered authored/inherited defaults are represented; absent constructor/zero values are not synthesized.'},
    ]
    if any(row['status'] == CANDIDATE_STATUS for row in associations):
        gaps.append({'feature': 'skill-effect-association', 'reason': 'Candidate class is independently source-verified; its association with the selected skill is not established.'})
    for record in records:
        definition = copy.deepcopy(defaults.get(record['object']))
        for child in definition['children']:
            child['effectiveProperties'] = merge_typed_defaults_replacing_raw_values_whole(defaults.get(child['class'])['effectiveProperties'], child['properties'])
            if child['class'] not in CONVERTED_EMITTER_CLASSES:
                gaps.append({'feature': 'emitter-class-unconverted', 'object': child['object'], 'class': child['class'],
                    'reason': UNCONVERTED_EMITTER_REASON})
                continue
            pending.extend((child['object'], field, expected, ref)
                for field, expected, ref in references(child['effectiveProperties']))
        pending.extend((definition['object'], field, expected, ref)
            for field, expected, ref in references(definition['effectiveProperties']))
        effects.append(definition)
    validate_dispatch_defaults(dispatch, effects)
    for stage in stages:
        stage['effectiveProperties'] = merge_typed_defaults_replacing_raw_values_whole(defaults.get(stage['class'])['effectiveProperties'], stage['properties'])
        pending.extend((stage['object'], field, expected, ref)
            for field, expected, ref in references(stage['effectiveProperties']))
    for field, reference in source_rows.sound_row.items():
        if isinstance(reference, str) and '.' in reference:
            pending.append(('skillsoundgrp', field, 'Sound', reference))
    if root:
        pending.append(('skillgrp', 'description', 'SkillVisualEffect', root['object']))
    converter = Converter(client, converter_output, _tool_paths()[0])
    seen_edges = set()
    while pending:
        from_object, field, expected, reference = pending.pop(0)
        edge_key = (from_object, field, expected, reference)
        if edge_key in seen_edges:
            continue
        seen_edges.add(edge_key)
        if len(seen_edges) > MAX_DEPENDENCIES * 16 or len(objects) >= MAX_DEPENDENCIES:
            raise FormatError('Native effect dependency limit exceeded')
        try:
            record, package, item = packages.resolve(reference, None if expected in ('Object', 'Material') else expected)
        except FormatError as error:
            unresolved.append({'from': from_object, 'field': field, 'reference': reference,
                'expectedClass': expected, 'reason': _path_free_gap_reason(error, client, output, converter_output)})
            continue
        edges.append({'from': from_object, 'field': field, **record})
        key = record['object'].casefold()
        if key in objects:
            continue
        name = hashlib.sha256(key.encode()).hexdigest()[:24]
        node = {'source': record, 'rawExport': save('source/objects/' + name + '.bin',
            package.data[item['offset']:item['offset'] + item['size']])}
        objects[key] = node
        if item['className'] == 'Class':
            node['status'] = 'class-reference-preserved'
            continue
        try:
            tags, reader = package.properties(item)
            node.update(propertyTags=tags, trailingNativeBytes=reader.end - reader.position)
            node['properties'] = object_values(package, tags)
            node['propertyValuePolicy'] = 'Omitted fixed-array index is zero only when indexed sibling tags establish the array; original tags remain exact.'
            pending.extend((record['object'], prop, 'Object', ref) for prop, ref in _object_references(tags))
            if item['className'] in MATERIAL_CLASSES:
                try:
                    inherited = defaults.get(item['classObject'])
                    node['effectiveProperties'] = merge_typed_defaults_replacing_raw_values_whole(inherited['effectiveProperties'], node['properties'])
                    pending.extend((record['object'], 'inherited.' + prop, 'Object', ref)
                        for prop, _, ref in references(node['effectiveProperties']))
                except FormatError as error:
                    gaps.append({'feature': 'material-class-defaults', 'object': record['object'],
                        'reason': _path_free_gap_reason(error, client, output, converter_output)})
        except FormatError as error:
            node['propertyDecodeGap'] = _path_free_gap_reason(error, client, output, converter_output)
        kind = ASSET_KINDS.get(item['className'])
        if not kind:
            node['status'] = 'raw-native-data-only'
            if item['className'] not in MATERIAL_CLASSES | {'SkillVisualEffect'}:
                gaps.append({'feature': 'asset-adapter', 'object': record['object'], 'class': item['className'],
                    'reason': 'Raw export and tagged properties retained; no browser payload adapter for this class.'})
            continue
        request = {'kind': kind, 'package': record['package'], 'object': record['object']}
        try:
            result = convert_under_request_lock(converter, request)
            verify_archive(Path(result['file']))
        except (ValueError, FormatError) as error:
            raise_when_the_converter_target_is_partial(error)
            node['status'] = 'conversion-unsupported'
            node['conversionGap'] = _path_free_gap_reason(error, client, output, converter_output)
            gaps.append({'feature': 'asset-conversion', 'object': record['object'], 'reason': node['conversionGap']})
            continue
        archive_path = Path(result['file'])
        prefix = 'assets/' + result['sha256'] + '/'
        archive_file = save(prefix + 'asset.l2asset', archive_path.read_bytes())
        with zipfile.ZipFile(archive_path) as archive:
            asset = json.loads(archive.read('asset.json'))
            provenance = json.loads(archive.read('provenance.json'))
            for entry in archive.infolist():
                save(prefix + safe_name(entry.filename), archive.read(entry.filename))
        extra_sources.update(provenance['dependencies'])
        primary = asset.get('model', asset.get('image', asset.get('audio')))['file']
        product = {'object': record['object'], 'id': asset['id'], 'kind': kind,
            'archive': archive_file, 'archiveSha256': result['sha256'], 'manifest': prefix + 'asset.json',
            'primary': prefix + primary, 'limitations': asset['limitations']}
        converted.append(product)
        node.update(status='converted-with-native-metadata', product=product)
        for slot in provenance.get('metadata', {}).get('materialSlots', []):
            for property_name in ('sourceReference', 'texture'):
                if slot.get(property_name):
                    pending.append((record['object'], f'materialSlots[{slot["slot"]}].{property_name}', 'Object', slot[property_name]))
            for material in slot.get('nativeMaterialGraph', []):
                pending.append((record['object'], f'materialSlots[{slot["slot"]}].material', 'Object', material['object']))
    source_files = {}
    if dispatch:
        source_files[dispatch['binary']['path']] = dispatch['binary']['sha256']
    for path, package in packages.loaded.values():
        source_files[path.relative_to(client).as_posix()] = package.source_hash
    source_files.update(extra_sources)
    for table in source_rows.decoded_tables:
        source_files[table['source']] = table['sourceSha256']
    checked_sources = []
    for name, expected_hash in sorted(source_files.items()):
        path = require_reference_client(client).require_equal_file(safe_name(name))
        if file_hash(path) != expected_hash:
            raise FormatError('Source changed during effect migration: ' + name)
        checked_sources.append({'path': name, 'bytes': path.stat().st_size, 'sha256': expected_hash})
    class_definitions = [defaults.definitions[key] for key in sorted(defaults.definitions)]
    for definition in class_definitions:
        save('source/classes/' + definition['object'] + '.json', json_bytes(definition))
    graph = {**source_rows.graph_rows, 'tableSources': tables, 'visualRoot': root,
        'stages': stages, 'rootOtherProperties': other, 'effects': effects,
        'classDefaults': class_definitions, 'associations': associations, 'sourceDispatch': dispatch,
        'dependencies': sorted(edges, key=lambda row: (row['from'], row['field'], row['object'])),
        'nativeObjects': [objects[key] for key in sorted(objects)],
        'unresolvedDependencies': sorted(unresolved, key=lambda row: (row['from'], row['field'], row['reference']))}
    save('effect-source.json', json_bytes(graph))
    gaps = [json.loads(value) for value in sorted({json.dumps(row, sort_keys=True) for row in gaps})]
    return {**source_rows.manifest_binding, 'sourceFiles': checked_sources,
        'sourceGraph': 'effect-source.json', 'associations': associations,
        'assets': sorted(converted, key=lambda row: row['object']), 'gaps': gaps,
        'support': {'authoredEffectClasses': len(effects), 'inheritedClassDefinitions': len(class_definitions),
            'emitters': sum(len(effect['children']) for effect in effects),
            'convertedAssets': len(converted), 'unresolvedDependencies': len(unresolved),
            'rawNativeObjects': len(objects), 'runtimeImplemented': False, 'fullCharacterMotionVerified': False,
            'sourceDispatchVerified': dispatch is not None,
            source_rows.association_support_field: all(row['status'] in VERIFIED_ASSOCIATION_STATUSES for row in associations)}}


def _verify(client, output, pins):
    receipt = json.loads((output / 'receipt.json').read_text(encoding='utf-8'))
    manifest_path = output / 'manifest.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    if receipt.get('schemaVersion') != SCHEMA_VERSION or manifest.get('schemaVersion') != SCHEMA_VERSION:
        raise FormatError('Unsupported native effect bundle version')
    if receipt.get('tools') != pins:
        raise FormatError('Effect bundle tool/implementation pins changed')
    if 'tools' in manifest:
        raise FormatError('Effect bundle manifest holds tool pins; only its receipt holds them')
    if file_hash(manifest_path) != receipt.get('manifestSha256'):
        raise FormatError('Effect manifest hash mismatch')
    if receipt.get('recipeSha256') != digest(validated_effect_recipe(manifest['recipe'])):
        raise FormatError('Effect recipe hash mismatch')
    if manifest.get('sourceFiles') != receipt.get('sourceFiles'):
        raise FormatError('Effect source provenance differs between manifest and receipt')
    check_effect_source_files(client, receipt['sourceFiles'])
    seen = set()
    for record in receipt['files']:
        name = safe_name(record['file'])
        if name.casefold() in seen or name in ('manifest.json', 'receipt.json'):
            raise FormatError('Duplicate/reserved effect artifact path')
        seen.add(name.casefold())
        path = within(output, name)
        if not path.is_file() or path.stat().st_size != record['bytes'] or file_hash(path) != record['sha256']:
            raise FormatError('Effect artifact hash/size mismatch: ' + name)
    if manifest.get('files') != receipt['files']:
        raise FormatError('Effect file allowlist differs between manifest and receipt')
    return manifest


def _summary(manifest, output, cache_hit):
    return {'id': manifest['id'], 'manifest': str(output / 'manifest.json'),
        'sha256': file_hash(output / 'manifest.json'), 'cacheHit': cache_hit,
        'support': manifest['support'], 'gaps': manifest['gaps']}


def verify_effect_bundle(client: Path, output: Path):
    client, output = Path(client).resolve(strict=True), Path(output).resolve(strict=True)
    if output.is_relative_to(client) or client.is_relative_to(output):
        raise FormatError('Effect output must be outside the read-only client')
    return _summary(_verify(client, output, _tool_pins()), output, True)


def migrate_effect_bundle(client: Path, recipe: dict, output: Path, converter_output: Path | None = None):
    client, output = Path(client).resolve(strict=True), Path(output).resolve()
    if not client.is_dir() or output.is_relative_to(client) or client.is_relative_to(output):
        raise FormatError('Effect output must be outside an existing read-only client directory')
    recipe, pins = validated_effect_recipe(recipe), _tool_pins()
    owner_path = output / OWNER_FILE
    if owner_path.exists():
        owner = json.loads(owner_path.read_text(encoding='utf-8'))
        if owner.get('owner') != 'native-effect-bundle' or owner.get('schemaVersion') != 1 or owner.get('id') != recipe['id']:
            raise FormatError('Existing output is not owned by this effect recipe')
        for name in owner.get('files', {}):
            safe_name(name)
    else:
        if output.exists() and (not output.is_dir() or any(output.iterdir())):
            raise FormatError('Refusing nonempty unowned effect output; choose a new directory')
        owner = {'schemaVersion': 1, 'owner': 'native-effect-bundle', 'id': recipe['id'], 'files': {}}
        write_output(client, owner_path, json_bytes(owner))
    receipt_path = output / 'receipt.json'
    if receipt_path.exists():
        receipt = json.loads(receipt_path.read_text(encoding='utf-8'))
        if receipt.get('tools') == pins and receipt.get('recipeSha256') == digest(recipe):
            try:
                check_effect_source_files(client, receipt['sourceFiles'])
            except FormatError:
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
            raise FormatError('Refusing to overwrite an unowned or modified effect artifact: ' + name)
        result = write_output(client, path, data)
        owner['files'][name] = {'bytes': result['bytes'], 'sha256': result['sha256']}
        owner['files'] = dict(sorted(owner['files'].items()))
        write_output(client, owner_path, json_bytes(owner))
        return result

    def save(name, data):
        if name in ('manifest.json', 'receipt.json', OWNER_FILE):
            raise FormatError('Reserved effect artifact path')
        result = write_owned(name, data)
        artifacts[name] = {**result, 'file': name}
        return name

    data = _extract_bundle(client, recipe, output, save, converter_output or output / '.work' / 'converted')
    check_effect_source_files(client, data['sourceFiles'])
    if _tool_pins() != pins:
        raise FormatError('Effect migration implementation/tool changed while the job ran; rerun the job')
    files = [artifacts[name] for name in sorted(artifacts)]
    manifest = {'schemaVersion': SCHEMA_VERSION, 'id': recipe['id'], 'kind': 'native-effect-bundle',
        'recipe': recipe, **data, 'files': files}
    write_owned('manifest.json', json_bytes(manifest))
    receipt = {'schemaVersion': SCHEMA_VERSION, 'recipeSha256': digest(recipe), 'tools': pins,
        'manifestSha256': file_hash(output / 'manifest.json'), 'sourceFiles': data['sourceFiles'], 'files': files}
    write_owned('receipt.json', json_bytes(receipt))
    return _summary(_verify(client, output, pins), output, False)


def main():
    parser = argparse.ArgumentParser(description=NATIVE_EFFECT_BUNDLE_DESCRIPTION)
    parser.add_argument('--client', type=Path, required=True)
    parser.add_argument('--recipe', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--verify', action='store_true')
    args = parser.parse_args()
    try:
        require_reference_client(args.client)
        if args.verify:
            result = verify_effect_bundle(args.client, args.output)
        else:
            if not args.recipe:
                parser.error('--recipe is required unless --verify is supplied')
            result = migrate_effect_bundle(args.client, json.loads(args.recipe.read_text(encoding='utf-8-sig')), args.output)
        print(json.dumps(result, indent=2))
        return 0
    except (OSError, ValueError, KeyError, FormatError, zipfile.BadZipFile) as error:
        print('Native effect bundle failed: ' + str(error), file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
