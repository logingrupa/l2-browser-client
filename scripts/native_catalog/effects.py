import json
from pathlib import Path
import re
import subprocess

from .client_package_files import file_hash, json_bytes, safe_output, within, write_output
from .table_layouts.skillgrp_table_layout import SKILLGRP_TABLE_LAYOUT
from .table_layouts.skillsoundgrp_table_layout import SKILLSOUNDGRP_TABLE_LAYOUT
from .tables import decode_table
from .ue2 import FormatError
from .unreal_class_sources import (CLASS_DECOMPILE_HELPER, ENGINE_CLASSES, POWERSHELL, UELIB, UELIB_SHA256, SourcePackages, merge_properties,
                                   parse_uc, references, skill_actions, tagged_values, unparsed_values)
from reference_client_guard import require_reference_client


def select_skill_rows(skill_table, sound_table, skill_id, level):
    skill_rows = [row for row in skill_table['data']['skill'] if row['skill_id'] == skill_id and row['skill_level'] == level]
    sound_rows = [row for row in sound_table['data']['skillsound'] if row['skill_id'] == skill_id and row['skill_level'] == level]
    if len(skill_rows) != 1 or len(sound_rows) != 1:
        raise FormatError('Exact native skill/level presentation and sound rows must each be unique; no fallback is inferred')
    skill, sounds = skill_rows[0], sound_rows[0]
    if not skill['description'] or '.' not in skill['description']:
        raise FormatError('The selected skill has no explicit native visual-effect object reference')
    return skill, sounds


def verify(client, output):
    client, output = client.resolve(strict=True), output.resolve(strict=True)
    client_access = require_reference_client(client)
    if output.is_relative_to(client):
        raise FormatError('Effect output must be outside the native client')
    receipt = json.loads(output.with_suffix('.receipt.json').read_text())
    if file_hash(output) != receipt['outputSha256']:
        raise FormatError('Effect graph hash mismatch')
    graph = json.loads(output.read_text())
    if graph['schemaVersion'] != 1 or receipt['schemaVersion'] != 1:
        raise FormatError('Unsupported effect graph or receipt version')
    if graph['sourceRoot'] != str(client):
        raise FormatError('Verification client differs from source provenance')
    if graph['sourceFiles'] != receipt['sourceFiles'] or graph['tools'] != receipt['tools']:
        raise FormatError('Effect receipt provenance differs from graph')
    for record in receipt['sourceFiles']:
        path = client_access.require_equal_file(record['path'])
        if path.stat().st_size != record['bytes'] or file_hash(path) != record['sha256']:
            raise FormatError('Native effect source hash mismatch: ' + record['path'])
    for record in receipt['artifacts']:
        path = within(output.parent, record['file'])
        if path.stat().st_size != record['bytes'] or file_hash(path) != record['sha256']:
            raise FormatError('Native effect artifact hash mismatch: ' + record['file'])
    return graph


def extract(client, output, skill_id=1011, level=1, library=UELIB, powershell=POWERSHELL):
    client, output = client.resolve(strict=True), output.resolve()
    if output.is_relative_to(client):
        raise FormatError('Effect output must be outside the native client')
    if file_hash(library) != UELIB_SHA256:
        raise FormatError('UELib binary does not match its pinned parser hash')
    skill_table, sound_table = decode_table(client, SKILLGRP_TABLE_LAYOUT), decode_table(client, SKILLSOUNDGRP_TABLE_LAYOUT)
    skill, sounds = select_skill_rows(skill_table, sound_table, skill_id, level)
    reference = skill['description']
    packages = SourcePackages(client)
    root, package, item = packages.resolve(reference, 'SkillVisualEffect')
    stages, other = skill_actions(package, item)
    effect_records = []
    for stage in stages:
        value = stage['properties'].get('EffectClass')
        if not isinstance(value, dict) or not value.get('object'):
            raise FormatError('Unsupported skill action without an explicit effect-class reference')
        record, _, effect_item = packages.resolve(value['object'], 'Class')
        effect_records.append(record)
        stage['effectObject'] = record['object']
    effect_records = list({row['object']: row for row in effect_records}.values())
    work = safe_output(client, output.parent / (output.stem + '-source') / 'request.json').parent
    scripts = work / 'scripts'
    safe_output(client, scripts / 'placeholder')
    requests = []
    classes_by_package = {'engine': list(ENGINE_CLASSES[1:]), 'core': ['Object']}
    for row in effect_records:
        classes_by_package.setdefault(row['object'].split('.')[0].lower(), []).append(row['object'].rsplit('.', 1)[-1])
    source_records = []
    artifacts = []

    def save(path, data):
        receipt = write_output(client, path, data)
        receipt['file'] = path.relative_to(output.parent).as_posix()
        artifacts.append(receipt)
        return receipt['file']

    for name, classes in classes_by_package.items():
        path, native = packages.get(name)
        decoded_path = work / 'decoded' / path.name
        save(decoded_path, native.data)
        requests.append({'path': str(decoded_path), 'label': path.stem, 'classes': sorted(set(classes))})
    request = {'library': str(library.resolve()), 'output': str(scripts), 'packages': requests}
    request_path = work / 'request.json'
    save(request_path, json_bytes(request))
    helper = CLASS_DECOMPILE_HELPER
    result = subprocess.run([str(powershell), '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', str(helper), '-Request', str(request_path)],
        cwd=work, capture_output=True, timeout=120, stdin=subprocess.DEVNULL, check=False)
    save(work / 'decompile.log', result.stdout + result.stderr)
    if result.returncode:
        raise FormatError('Native class decompilation failed; see ' + str(work / 'decompile.log'))
    defaults = {}
    for request_package in requests:
        for name in request_package['classes']:
            path = scripts / (request_package['label'] + '.' + name + '.uc')
            text = path.read_text(encoding='utf-8-sig')
            if re.search(r'(failed to decompile|exception occurred|deserialization error)', text, re.IGNORECASE):
                raise FormatError('UELib reported incomplete class decompilation: ' + name)
            source_name = request_package['label'] + '.' + name
            value = parse_uc(text, source_name)
            value['sourceScript'] = save(path, path.read_bytes())
            value['sourceScriptSha256'] = file_hash(path)
            defaults[source_name.lower()] = value

    def inherited(name, trail=()):
        name = name.lower()
        if name in trail or len(trail) > 50:
            raise FormatError('Cyclic native class default inheritance')
        definition = defaults.get(name)
        if not definition:
            raise FormatError('Required class defaults were not recovered: ' + name)
        parent = definition['superClass']
        parent_name = parent if parent and '.' in parent else 'core.Object' if parent == 'Object' else 'engine.' + parent if parent else None
        base = inherited(parent_name, trail + (name,)) if parent_name else {}
        return merge_properties(base, definition['properties'])

    effects = []
    for record in effect_records:
        definition = defaults[record['object'].lower()]
        definition['effectiveProperties'] = inherited(record['object'])
        for child in definition['children']:
            child['effectiveProperties'] = merge_properties(inherited(child['class']), child['properties'])
        effects.append(definition)
    for stage in stages:
        stage['effectiveProperties'] = merge_properties(inherited(stage['class']), stage['properties'])
    dependency_rows, unresolved = [], []
    seen = set()
    for effect in effects:
        for field, expected, ref in references({'properties': effect['effectiveProperties'], 'children': effect['children']}):
            key = (effect['object'], field, ref)
            if key in seen:
                continue
            seen.add(key)
            try:
                record, _, _ = packages.resolve(ref, expected)
                dependency_rows.append({'from': effect['object'], 'field': field, **record})
            except FormatError as error:
                unresolved.append({'from': effect['object'], 'field': field, 'reference': ref, 'reason': str(error)})
    for field, reference in sounds.items():
        if not isinstance(reference, str) or '.' not in reference:
            continue
        try:
            record, _, _ = packages.resolve(reference, 'Sound')
            dependency_rows.append({'from': 'skillsoundgrp', 'field': field, **record})
        except FormatError as error:
            unresolved.append({'from': 'skillsoundgrp', 'field': field, 'reference': reference, 'reason': str(error)})
    for path, native in packages.loaded.values():
        if file_hash(path) != native.source_hash:
            raise FormatError('Source package changed during extraction')
        source_records.append({'path': path.relative_to(client).as_posix(), 'bytes': path.stat().st_size, 'sha256': native.source_hash})
    for table in (skill_table, sound_table):
        path = packages.client_access.require_equal_file(table['source'])
        if file_hash(path) != table['sourceSha256']:
            raise FormatError('Source table changed during extraction')
        source_records.append({'path': table['source'], 'bytes': path.stat().st_size, 'sha256': table['sourceSha256']})
    unsupported = [
        {'feature': 'native-skill-dispatch', 'reason': 'TriggerCasting/Shot and SkillAction Notify are native C++ declarations; implementations are absent.'},
        {'feature': 'native-attachment', 'reason': 'EAM_Trail, bRelativeToCylinder, offsets and target flags are recovered; native attachment formulas are not.'},
        {'feature': 'native-particle-integration', 'reason': 'ParticleEmitter integration is native; exact spin/polar/velocity-loss/forced-lifetime behavior is not implemented here.'},
        {'feature': 'native-blend-equations', 'reason': 'DrawStyle enum labels are recovered; original renderer equations are not inferred from labels.'},
        {'feature': 'native-audio-gain-and-randomness', 'reason': 'Original volume/radius/voice columns are preserved; Web Audio gain and native random dispatch are not inferred.'},
        {'feature': 'implicit-class-values', 'reason': 'All recovered authored class defaults are inherited; omitted zero/constructor values are not fabricated.'},
        {'feature': 'transitive-asset-conversion', 'reason': 'Referenced asset identities are resolved; geometry/material/audio conversion is a separate tool.'},
    ]
    other_values = tagged_values(package, other)
    unparsed = [{'object': value['object'], **entry} for value in defaults.values() for entry in value['unparsed']]
    unparsed.extend(unparsed_values({'stages': stages, 'rootOtherValues': other_values}))
    graph = {'schemaVersion': 1, 'edition': 'interlude', 'sourceRoot': str(client), 'skillId': skill_id, 'level': level,
        'skillRow': skill, 'soundRow': sounds, 'tableSchemas': [skill_table['schema'], sound_table['schema']],
        'visualRoot': root, 'stages': stages, 'rootOtherProperties': other, 'rootOtherValues': other_values, 'effects': effects,
        'classDefaults': [value for key, value in defaults.items() if key.startswith(('engine.', 'core.'))],
        'dependencies': dependency_rows, 'unresolvedDependencies': unresolved, 'sourceFiles': sorted(source_records, key=lambda row: row['path']),
        'unsupported': unsupported, 'unsupportedFeatureCount': len(unsupported), 'unparsedPropertyCount': len(unparsed),
        'unparsedProperties': unparsed, 'rendererImplemented': False,
        'previewFeasibility': {'castingMeshEmitters': sum(child['class'] == 'Engine.MeshEmitter' for effect in effects for child in effect['children']),
            'spriteEmitters': sum(child['class'] == 'Engine.SpriteEmitter' for effect in effects for child in effect['children']),
            'beamEmitters': sum(child['class'] == 'Engine.BeamEmitter' for effect in effects for child in effect['children']),
            'scope': 'A source-backed preview can display exported meshes/textures and author a documented supported subset of timing/colour/size fields; it cannot claim native equivalence from this graph.'},
        'tools': {'uelibSha256': UELIB_SHA256, 'helperSha256': file_hash(helper),
            'parserImplementation': {name: file_hash(Path(__file__).parent / name)
                for name in ('effects.py', 'unreal_class_sources.py', 'ue2.py', 'tables.py', 'table_format_pins.py', 'client_package_files.py',
                             'table_layouts/skillgrp_table_layout.py', 'table_layouts/skillsoundgrp_table_layout.py')}}}
    save(output, json_bytes(graph))
    receipt = {'schemaVersion': 1, 'outputSha256': file_hash(output), 'sourceFiles': graph['sourceFiles'],
        'artifacts': artifacts, 'tools': graph['tools']}
    write_output(client, output.with_suffix('.receipt.json'), json_bytes(receipt))
    return graph
