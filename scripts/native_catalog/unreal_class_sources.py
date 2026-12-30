import copy
import functools
import hashlib
import os
import json
from pathlib import Path
import re
import subprocess

from .client_package_files import file_hash, json_bytes, safe_output, within, write_output
from .ue2 import FormatError, Package, Reader
from native_store.interprocess_lock import INTERPROCESS_LOCK_FOLDER_NAME, exclusive_lock_file
from reference_client_guard import require_reference_client

UELIB = Path('C:/laragon/www/l2-browser-client/.assets/native-tools/ue-explorer/Eliot.UELib.dll')
UELIB_SHA256 = '64ebfa8b290429b9d5b5e81f5018734c03ded27bb814c69b904cc269268f7bbc'
POWERSHELL = Path('C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe')
CLASS_DECOMPILE_HELPER = Path(__file__).with_name('extract_ue_defaults.ps1')
CLASS_DECOMPILE_CACHE_FOLDER_NAME = 'class-decompiles'
ENGINE_CLASSES = ['Object', 'Actor', 'SkillAction', 'SkillVisualEffect', 'SkillAction_LocateEffect',
    'ParticleEmitter', 'SpriteEmitter', 'MeshEmitter', 'BeamEmitter', 'Emitter']
ACTION_ARRAYS = {'CastingActions', 'ChannelingActions', 'PreshotActions', 'ShotActions', 'ExplosionActions'}
REFERENCE_IDENTITY_KEYS_SKIPPED_WHILE_DESCENDING_INTO_EMITTER_PROPERTIES = ('class', 'object')


class DecodedSourceHashMismatchError(OSError):
    def __init__(self, relative_path, trusted_sha256, read_sha256):
        super().__init__(f'source {relative_path} gave bytes with SHA-256 {read_sha256} where the trusted reference client read gives '
                         f'{trusted_sha256}; the read is not trusted')


def split_fields(text):
    fields, start, depth, quote, escaped = [], 0, 0, None, False
    for index, char in enumerate(text):
        if escaped:
            escaped = False
            continue
        if char == '\\' and quote:
            escaped = True
            continue
        if char in ('"', "'"):
            quote = None if quote == char else char if quote is None else quote
        if quote:
            continue
        if char == '(':
            depth += 1
        elif char == ')':
            depth -= 1
        elif char == ',' and depth == 0:
            fields.append(text[start:index].strip())
            start = index + 1
        if depth < 0:
            raise FormatError('Unbalanced default-property tuple')
    if depth or quote:
        raise FormatError('Unterminated default-property expression')
    fields.append(text[start:].strip())
    return fields


def parse_value(text):
    text = text.strip()
    if text.startswith('(') and text.endswith(')'):
        value = {}
        for item in split_fields(text[1:-1]):
            key, separator, content = item.partition('=')
            if not separator or key.strip() in value:
                raise FormatError('Malformed default-property tuple')
            value[key.strip()] = parse_value(content)
        return value
    if text.lower() in ('true', 'false'):
        return text.lower() == 'true'
    if text.lower() == 'none':
        return None
    if text.startswith('"') and text.endswith('"'):
        return text[1:-1]
    match = re.fullmatch(r"([\w.]+)'([^']+)'", text)
    if match:
        return {'class': match[1], 'object': match[2]}
    if re.fullmatch(r'[-+]?\d+', text):
        return int(text)
    if re.fullmatch(r'[-+]?(?:\d+\.\d*|\.\d+)(?:[eE][-+]?\d+)?', text):
        return float(text)
    if re.fullmatch(r'[A-Za-z_]\w*(?:\.\w+)*', text):
        return {'symbol': text}
    raise FormatError('Uninterpreted default-property syntax: ' + text[:120])


def assign(properties, key, value):
    match = re.fullmatch(r'(\w+)\[(\d+)\]', key)
    if match:
        name, index = match[1], int(match[2])
        if index > 100_000:
            raise FormatError('Oversized property array')
        target = properties.setdefault(name, [])
        while len(target) <= index:
            target.append(None)
        target[index] = value
    elif re.fullmatch(r'\w+', key):
        properties[key] = value
    else:
        raise FormatError('Unsupported property assignment: ' + key)


def parse_uc(text, object_name):
    declaration = re.search(r'\bclass\s+(\w+)(?:\s+extends\s+([\w.]+))?', text)
    if not declaration:
        raise FormatError('Missing decompiled class declaration')
    enums = {}
    for match in re.finditer(r'enum\s+(\w+)\s*\{(.*?)\}', text, re.DOTALL):
        body = re.sub(r'//[^\n]*', '', match[2])
        enums[match[1]] = {name.strip(): index for index, name in enumerate(body.split(',')) if name.strip()}
    result = {'object': object_name, 'className': declaration[1], 'superClass': declaration[2],
        'properties': {}, 'children': [], 'enums': enums, 'unparsed': [],
        'nativeDeclarations': [line.strip() for line in text.splitlines() if re.search(r'\bnative\b.*\bfunction\b', line)]}
    active, current = False, result['properties']
    for number, line in enumerate(text.splitlines(), 1):
        value = line.strip()
        if value == 'defaultproperties':
            active = True
            continue
        if not active or value in ('', '{', '}') or value.startswith('//'):
            continue
        match = re.fullmatch(r'begin object name="([^"]+)" class=([\w.]+)', value, re.IGNORECASE)
        if match:
            if current is not result['properties']:
                raise FormatError('Nested emitter subobjects are not supported')
            child = {'name': match[1], 'class': match[2], 'object': object_name + '.' + match[1], 'properties': {}}
            result['children'].append(child)
            current = child['properties']
        elif value.lower() == 'end object':
            current = result['properties']
        else:
            key, separator, content = value.partition('=')
            try:
                if not separator:
                    raise FormatError('Non-assignment default-property line')
                assign(current, key, parse_value(content))
            except FormatError as error:
                result['unparsed'].append({'line': number, 'text': value, 'reason': str(error)})
    if current is not result['properties']:
        raise FormatError('Unclosed native subobject')
    return result


def merge_properties(base, override):
    result = copy.deepcopy(base)
    for key, value in override.items():
        if isinstance(value, dict) and isinstance(result.get(key), dict) and 'object' not in value:
            result[key] = merge_properties(result[key], value)
        else:
            result[key] = copy.deepcopy(value)
    return result


def references(value, path=''):
    if isinstance(value, dict):
        if isinstance(value.get('object'), str) and isinstance(value.get('class'), str):
            yield path, value['class'], value['object']
        for key, child in value.items():
            if key not in REFERENCE_IDENTITY_KEYS_SKIPPED_WHILE_DESCENDING_INTO_EMITTER_PROPERTIES:
                yield from references(child, path + '.' + key if path else key)
    elif isinstance(value, list):
        for index, child in enumerate(value):
            yield from references(child, f'{path}[{index}]')


def unparsed_values(value, path=''):
    if isinstance(value, dict):
        if 'unparsedHex' in value:
            yield {'field': path, 'reason': 'Native tagged property preserved without a typed decoder', **value}
        else:
            for key, child in value.items():
                yield from unparsed_values(child, path + '.' + key if path else key)
    elif isinstance(value, list):
        for index, child in enumerate(value):
            yield from unparsed_values(child, f'{path}[{index}]')


def reference_package_name(reference):
    return reference.split('.')[0]


def exports_named_by_last_name_part(package, reference):
    last_name_part = reference.rsplit('.', 1)[-1].lower()
    return [item for item in package.exports if item['name'].lower() == last_name_part]


class SourcePackages:
    def __init__(self, client):
        self.client, self.loaded = client, {}
        self.client_access = require_reference_client(client)
        self.paths = {}
        for folder in ('animations', 'system', 'systextures', 'textures', 'sounds', 'staticmeshes'):
            directory = client / folder
            if not directory.is_dir():
                continue
            for path in directory.iterdir():
                if path.suffix.lower() in {'.u', '.usk', '.ukx', '.utx', '.uax', '.usx'} and path.is_file():
                    if not path.resolve().is_relative_to(client):
                        raise FormatError('Package link escapes selected source')
                    self.paths.setdefault(path.stem.lower(), []).append(path)

    def get(self, name):
        key = name.lower()
        if key not in self.loaded:
            paths = self.paths.get(key, [])
            if len(paths) != 1:
                raise FormatError('Native package missing/ambiguous: ' + name)
            path = paths[0]
            relative_path = path.relative_to(self.client).as_posix()
            _, reference_sha256 = self.client_access.require_equal_file_with_sha256(relative_path)
            package = Package(path.read_bytes(), path.name)
            if package.source_hash != reference_sha256:
                raise DecodedSourceHashMismatchError(relative_path, reference_sha256, package.source_hash)
            self.loaded[key] = (path, package)
        return self.loaded[key]

    def resolve(self, reference, expected=None):
        path, package = self.get(reference_package_name(reference))
        exact = [item for item in package.exports if item['object'].lower() == reference.lower()]
        resolution = 'exact-qualified-object'
        if not exact:
            exact = exports_named_by_last_name_part(package, reference)
            resolution = 'unique-package-leaf-reference'
        if len(exact) != 1:
            raise FormatError('Native object missing/ambiguous: ' + reference)
        item = exact[0]
        actual_class = item['classObject'] if expected and '.' in expected else item['className']
        if expected and actual_class.lower() != expected.lower():
            raise FormatError(f'Native object class mismatch: {reference}: {item["className"]}, expected {expected}')
        return {'reference': reference, 'object': item['object'], 'class': item['className'], 'classObject': item['classObject'], 'resolution': resolution,
            'package': path.relative_to(self.client).as_posix(), 'packageSha256': package.source_hash,
            'exportIndex': item['exportIndex'], 'sourceOffset': item['offset'], 'sourceBytes': item['size']}, package, item


@functools.cache
def shared_source_packages(client):
    return SourcePackages(Path(client).resolve(strict=True))


def class_decompile_identity(source_path, item, source, package, helper, powershell):
    return {'label': source_path.stem, 'className': item['name'], 'package': source['package'], 'packageSha256': source['packageSha256'],
            'packageDataSha256': hashlib.sha256(package.data).hexdigest(), 'uelibSha256': UELIB_SHA256, 'helperSha256': file_hash(helper),
            'powershellSha256': file_hash(powershell)}


def matching_cached_class_script(script_path, record_path, identity):
    if not (script_path.is_file() and record_path.is_file()):
        return None
    try:
        record = json.loads(record_path.read_text(encoding='utf-8'))
    except ValueError:
        return None
    script = script_path.read_bytes()
    if not (isinstance(record, dict) and record.get('identity') == identity and record.get('scriptSha256') == hashlib.sha256(script).hexdigest()):
        return None
    return script


def write_cache_file(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f'{path.name}.{os.getpid()}.tmp')
    temporary.write_bytes(payload)
    os.replace(temporary, path)


def cached_or_decompiled_class_script(decompile_cache, identity, decompile):
    key = hashlib.sha256(json_bytes(identity)).hexdigest()
    script_path, record_path = Path(decompile_cache) / (key + '.uc'), Path(decompile_cache) / (key + '.json')
    with exclusive_lock_file(Path(decompile_cache) / INTERPROCESS_LOCK_FOLDER_NAME / (key + '.lock')):
        cached_script = matching_cached_class_script(script_path, record_path, identity)
        if cached_script is not None:
            return cached_script, True
        script = decompile()
        write_cache_file(script_path, script)
        write_cache_file(record_path, json_bytes({'identity': identity, 'scriptSha256': hashlib.sha256(script).hexdigest()}))
        return script, False


def decompile_class_script(client, package, source_path, item, work, script_dir, library, powershell, helper):
    decoded = work / 'decoded' / source_path.name
    write_output(client, decoded, package.data)
    request_path = work / 'request.json'
    write_output(client, request_path, json_bytes({'library': str(library.resolve()), 'output': str(script_dir),
        'packages': [{'path': str(decoded), 'label': source_path.stem, 'classes': [item['name']]}]}))
    run = subprocess.run([str(powershell), '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', str(helper), '-Request', str(request_path)],
        cwd=work, capture_output=True, timeout=120, stdin=subprocess.DEVNULL, check=False)
    write_output(client, work / 'decompile.log', run.stdout + run.stderr)
    if run.returncode:
        raise FormatError('Native class decompilation failed; see ' + str(work / 'decompile.log'))


def tagged_values(package, properties):
    values = {}
    for prop in properties:
        value = prop.get('value')
        if prop['type'] in (5, 8):
            value = {'class': 'Object', 'object': value['object']} if value['object'] else None
        elif prop['type'] == 10 and prop['structName'] == 'Vector':
            reader = Reader(bytes.fromhex(prop['payloadHex']))
            value = {axis: reader.number('f') for axis in 'XYZ'}
            if reader.position != reader.end:
                raise FormatError('Unexpected Vector size')
        elif prop['status'] != 'decoded':
            value = {'unparsedHex': prop['payloadHex'], 'type': prop['type'], 'struct': prop['structName']}
        assign(values, prop['name'] + (f'[{prop["arrayIndex"]}]' if prop['arrayIndex'] is not None else ''), value)
    return values


def skill_actions(package, item):
    properties, reader = package.properties(item)
    if reader.position != reader.end:
        raise FormatError('SkillVisualEffect has trailing native data')
    stages, other = [], []
    for prop in properties:
        if prop['name'] not in ACTION_ARRAYS:
            other.append(prop)
            continue
        if prop['type'] != 9:
            raise FormatError('Skill action list is not an array')
        reader = Reader(package.data, prop['payloadOffset'], prop['payloadOffset'] + len(bytes.fromhex(prop['payloadHex'])))
        for index in range(reader.count(10000)):
            fields, after = package.properties({'offset': reader.position, 'size': reader.end - reader.position})
            reader.position = after.position
            values = tagged_values(package, fields)
            action_ref = next((field['value']['index'] for field in fields if field['name'] == 'Action' and field['type'] == 5), None)
            if not action_ref or action_ref < 0:
                raise FormatError('Skill action is not a local authored object')
            action = package.exports[action_ref - 1]
            action_properties, action_reader = package.properties(action)
            if action_reader.position != action_reader.end:
                raise FormatError('Skill action has trailing native data')
            stages.append({'stage': prop['name'], 'index': index, 'info': values, 'infoTags': fields,
                'object': action['object'], 'class': action['classObject'], 'properties': tagged_values(package, action_properties),
                'propertyTags': action_properties, 'sourceOffset': action['offset'], 'sourceBytes': action['size']})
        if reader.position != reader.end:
            raise FormatError('Skill action array was not fully consumed')
    return stages, other


def read_class_defaults(client, reference, work_directory, decompile_cache, library=UELIB, powershell=POWERSHELL):
    client, work = Path(client).resolve(strict=True), Path(work_directory).resolve()
    if work.is_relative_to(client):
        raise FormatError('Class-default output must be outside the native client')
    if file_hash(library) != UELIB_SHA256:
        raise FormatError('UELib binary does not match its pinned parser hash')
    source, package, item = shared_source_packages(client).resolve(reference, 'Class')
    if not re.fullmatch(r'\w+', item['name']):
        raise FormatError('Unsupported native class export name')
    source_path = within(client, source['package'])
    script_dir = safe_output(client, work / 'scripts' / 'placeholder').parent
    script = script_dir / (source_path.stem + '.' + item['name'] + '.uc')
    helper = CLASS_DECOMPILE_HELPER

    def decompiled_script():
        decompile_class_script(client, package, source_path, item, work, script_dir, library, powershell, helper)
        return script.read_bytes()

    if decompile_cache is None:
        decompiled_script()
    else:
        script_bytes, was_cached = cached_or_decompiled_class_script(decompile_cache, class_decompile_identity(source_path, item, source, package,
                                                                                                            helper, powershell), decompiled_script)
        if was_cached:
            write_output(client, script, script_bytes)
    text = script.read_text(encoding='utf-8-sig')
    if re.search(r'(failed to decompile|exception occurred|deserialization error)', text, re.IGNORECASE):
        raise FormatError('UELib reported incomplete class decompilation: ' + reference)
    result = parse_uc(text, source['object'])
    if result['unparsed']:
        raise FormatError('Native class contains unsupported default-property syntax: ' + reference)
    result.update({'schemaVersion': 1, 'source': source,
        'sourceScript': script.relative_to(work).as_posix(), 'sourceScriptSha256': file_hash(script),
        'uelibSha256': UELIB_SHA256, 'helperSha256': file_hash(helper),
        'limitations': ['Authored class defaults only; omitted and inherited values are not fabricated.',
            'Class export bounds are known; individual serialized default-property offsets are not exposed by this adapter.',
            'Bone names and mesh bindings do not establish native C++ attachment formulas.']})
    write_output(client, work / 'defaults.json', json_bytes(result))
    return result
