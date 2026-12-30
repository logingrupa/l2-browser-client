from __future__ import annotations

import copy
import math
import os
import re
from typing import NamedTuple

from native_animation_families import effective_records, section_records_when_present
from native_assets_lib.animation_audio_bundle import Inputs
from native_assets_lib.gltf import json_bytes
from native_assets_lib.placement_audio import index
from native_assets_lib.skill_audio_bundle import REFERENCE, corpus_dependency, reference_candidates
from native_catalog.lineage2_ver111_text import decode_lineage2_ver111_text
from native_store.store_paths import (StorePathError, confined_child_path, is_reparse_entry, refuse_reparse_points,
                                      require_portable_relative_path)
from native_assets_lib.guard_clauses import require_condition
from native_assets_lib.sha256_identity import SHA256_HEX_PATTERN, sha256_hex_digest
from native_assets_lib.strict_json import decode_strict_json
from actors.character_store_records import PLAYER_PROFILE_ID_PATTERN
from stage_native_runtime import verified_archive

KIND = 'native-combat-audio-dependencies'
RECIPE_KIND = 'native-combat-audio-bundle'
TABLES = {'chargrp': 'Char', 'npcgrp': 'npc', 'armorgrp': 'item', 'weapongrp': 'item', 'skillsoundgrp': 'skillsound'}
SELECTION_KINDS = {'actor': ('attackItem', 'attackVoice', 'defense', 'damage'), 'armor': ('defense',),
                   'weapon': ('attackItem',), 'skill': ('cast', 'shot', 'explosion'), 'config': ('critical', 'soulshot')}
ADMITTED = ('exact-identity', 'unique-package-leaf-candidate')
POLICY = {'exactIdentity': 'full-object-casefold', 'groupLessCandidates': 'unique-package-leaf-candidate-admitted-as-presentation',
          'nativeLookupVerified': False, 'slotSelection': 'runtime-appRand-modulo', 'roleMapping': 'native-q4-static-routes',
          'scope': 'Pinned corpus inventory only; admitted candidates are labelled presentation dependencies, not native lookup proof.'}
TABLE_LIMIT = 64 * 1024 * 1024
CONFIG_TABLE = 'alaudio'
CONFIG_IDENTIFIER = re.compile(r'[A-Za-z_][A-Za-z_0-9]*')
CONFIG_NUMBER = re.compile(r'[+-]?[0-9]+(?:\.[0-9]+)?')


def lookup(document, path):
    require_condition(isinstance(path, str) and path.startswith('/') and len(path) <= 256, 'Invalid row pointer')
    for part in path[1:].split('/'):
        key = part.replace('~1', '/').replace('~0', '~')
        if isinstance(document, dict) and key in document: document = document[key]
        elif isinstance(document, list) and key.isdigit() and int(key) < len(document): document = document[int(key)]
        else: return None, False
    return document, True


class RowSelector:
    def __init__(self, rows, name):
        self.rows, self.name, self.ordinals_by_value_by_pointer = rows, name, {}

    def ordinals_by_value(self, pointer):
        if pointer not in self.ordinals_by_value_by_pointer:
            ordinals_by_value = {}
            for ordinal, row in enumerate(self.rows):
                value, _ = lookup(row, pointer)
                if isinstance(value, (str, int, float)):
                    ordinals_by_value.setdefault(value, []).append(ordinal)
            self.ordinals_by_value_by_pointer[pointer] = ordinals_by_value
        return self.ordinals_by_value_by_pointer[pointer]

    def ordinal(self, match):
        first, *others = match
        found = [ordinal for ordinal in self.ordinals_by_value(first['pointer']).get(first['value'], ())
                 if all(lookup(self.rows[ordinal], item['pointer']) == (item['value'], True) for item in others)]
        require_condition(len(found) == 1, f'Selected {self.name} row is missing or ambiguous ({len(found)} matches)')
        return found[0]


class CombatAudioInputs(Inputs):
    def __init__(self, root):
        super().__init__(root)
        self.plain_folders = {}

    def confined_path(self, name):
        path = self.root / require_portable_relative_path(name)
        if path.parent not in self.plain_folders:
            self.plain_folders[path.parent] = refuse_reparse_points(path.parent)
        path = self.plain_folders[path.parent] / path.name
        if not path.is_relative_to(self.root):
            raise StorePathError(f'Path escapes its root: {name}')
        if os.path.lexists(path) and is_reparse_entry(path):
            raise StorePathError(f'Symlink/junction/reparse boundary refused: {path}')
        return path

    def read(self, record):
        name = require_portable_relative_path(record['path'])
        require_condition(SHA256_HEX_PATTERN.fullmatch(record['sha256']) is not None, 'Invalid input SHA256')
        path = self.confined_path(name)
        data = path.read_bytes()
        data_sha256 = sha256_hex_digest(data)
        require_condition(data_sha256 == record['sha256'], 'Input hash differs: ' + name)
        require_condition('bytes' not in record or len(data) == record['bytes'], 'Input size differs: ' + name)
        value = {'path': name, 'sha256': data_sha256, 'bytes': len(data), 'mtimeNs': path.stat().st_mtime_ns}
        require_condition(name not in self.records or self.records[name] == value, 'Input changed while reading: ' + name)
        self.records[name] = value
        return data

    def archive(self, record):
        self.read(record)
        result, data, asset, payloads = verified_archive(self.confined_path(record['path']), record['sha256'])
        require_condition(sha256_hex_digest(data) == record['sha256'], 'Archive changed while reading')
        return result, decode_strict_json(payloads['asset.json']), payloads

    def check_folders_again(self):
        self.plain_folders.clear()

    def require_folders_still_plain(self):
        for folder in self.plain_folders:
            refuse_reparse_points(folder)

    def unchanged(self):
        self.check_folders_again()
        super().unchanged()


def out_of_bundle_reader_provenance(value):
    if isinstance(value, list):
        return [out_of_bundle_reader_provenance(item) for item in value]
    if not isinstance(value, dict):
        return copy.deepcopy(value)
    names_out_of_bundle_file = 'file' in value and 'sha256' in value
    require_condition(not (names_out_of_bundle_file and 'path' in value), 'Reader provenance names a file twice')
    return {('path' if names_out_of_bundle_file and key == 'file' else key): out_of_bundle_reader_provenance(item) for key, item in value.items()}


class ParsedTable(NamedTuple):
    selector: RowSelector
    reader: dict


class ParsedTables:
    def __init__(self, decoder_sources_sha256=None):
        self.decoder_sources_sha256, self.tables_by_identity = decoder_sources_sha256, {}

    def table(self, name, original_sha256, decoded_sha256, decoded_bytes):
        identity = (name, original_sha256, decoded_sha256, self.decoder_sources_sha256)
        if identity not in self.tables_by_identity:
            self.tables_by_identity[identity] = parsed_table(name, original_sha256, decoded_bytes)
        return self.tables_by_identity[identity]


def parsed_table(name, original_sha256, decoded_bytes):
    table = decode_strict_json(decoded_bytes, max_bytes=TABLE_LIMIT)
    require_condition(table.get('schemaVersion') == 1 and table.get('edition') == 'interlude' and
            table.get('source') == 'system/' + name + '.dat' and table.get('sourceSha256') == original_sha256,
            'Decoded/original table identity differs: ' + name)
    require_condition(isinstance(table.get('decodedSha256'), str) and SHA256_HEX_PATTERN.fullmatch(table['decodedSha256']) and
            isinstance(table.get('schema'), dict), 'Missing decoded table/reader provenance: ' + name)
    data = table.get('data')
    rows = data.get(TABLES[name]) if isinstance(data, dict) else None
    require_condition(isinstance(rows, list) and 0 < len(rows) <= 100000 and all(isinstance(row, dict) for row in rows), 'Invalid decoded table rows: ' + name)
    require_condition('data' not in data or data['data'] == len(rows), 'Decoded table row count differs: ' + name)
    reader = out_of_bundle_reader_provenance({key: value for key, value in table.items() if key != 'data'})
    return ParsedTable(RowSelector(rows, name), reader)


def load_table(inputs, name, spec, parsed_tables):
    require_condition(name in TABLES and isinstance(spec, dict) and set(spec) == {'original', 'decoded'}, 'Unsupported table pin: ' + str(name))
    inputs.read(spec['original'])
    decoded_bytes = inputs.read(spec['decoded'])
    table = parsed_tables.table(name, spec['original']['sha256'], spec['decoded']['sha256'], decoded_bytes)
    return table.selector, {'original': copy.deepcopy(spec['original']), 'decoded': copy.deepcopy(spec['decoded']),
                            'reader': copy.deepcopy(table.reader), 'collection': TABLES[name], 'totalRows': len(table.selector.rows)}


def config_sections(decoded, wanted):
    require_condition(isinstance(wanted, dict) and 0 < len(wanted) <= 16, 'Invalid config section selection')
    result = {}
    for section, keys in wanted.items():
        require_condition(isinstance(section, str) and CONFIG_IDENTIFIER.fullmatch(section) is not None and isinstance(keys, list) and
                0 < len(keys) <= 32 and len(set(keys)) == len(keys) and
                all(isinstance(key, str) and CONFIG_IDENTIFIER.fullmatch(key) for key in keys),
                'Invalid config section selection: ' + str(section))
        records = section_records_when_present(decoded, section)
        require_condition(records is not None, 'Config section missing: ' + section)
        effective_by_key = {row['key'].casefold(): row for row in effective_records(records)}
        for key in keys:
            row = effective_by_key.get(key.casefold())
            require_condition(row is not None, f'Selected config key is missing: [{section}] {key}')
            entry = {'section': section, 'key': key, 'value': row['value'], 'payloadByteOffset': row['payloadByteOffset'], 'rawLine': row['rawLine']}
            if CONFIG_NUMBER.fullmatch(entry['value']):
                entry['number'] = float(entry['value']) if '.' in entry['value'] else int(entry['value'])
            result[section + '.' + key] = entry
    return result


def load_config(inputs, spec):
    require_condition(isinstance(spec, dict) and set(spec) == {'original', 'sections'}, 'Unsupported config pin')
    decoded, framing = decode_lineage2_ver111_text(inputs.read(spec['original']))
    values = config_sections(decoded, spec['sections'])
    row = {'source': 'ALAudio.int'}
    for name, entry in values.items(): row[name] = entry.get('number', entry['value'])
    return RowSelector([row], CONFIG_TABLE), {'original': copy.deepcopy(spec['original']), 'framing': framing, 'collection': 'config',
                                              'totalRows': 1, 'records': list(values.values())}


def conditions(value, label):
    require_condition(isinstance(value, list) and 0 < len(value) <= 4, 'Invalid ' + label + ' condition list')
    for item in value:
        require_condition(isinstance(item, dict) and set(item) == {'pointer', 'value'} and
                (isinstance(item['value'], str) or type(item['value']) is int), 'Invalid ' + label + ' condition')
    return value


def slots(row, field, pointer_prefix):
    if field not in row: return 'omitted', []
    value = row[field]
    if value is None or isinstance(value, str): return 'scalar', [(pointer_prefix + '/' + field, value)]
    require_condition(isinstance(value, list) and len(value) <= 64, 'Unsupported sound field shape: ' + field)
    result = []
    for slot, item in enumerate(value):
        if item is None or isinstance(item, str):
            result.append((f'{pointer_prefix}/{field}/{slot}', item)); continue
        require_condition(isinstance(item, dict) and len(item) == 1, 'Unsupported sound slot wrapper: ' + field)
        key, raw = next(iter(item.items()))
        require_condition(raw is None or isinstance(raw, str), 'Unsupported sound slot value: ' + field)
        result.append((f'{pointer_prefix}/{field}/{slot}/{key}', raw))
    return 'list', result


class Resolver:
    def __init__(self, inputs, corpus_root, source_index, covered):
        self.inputs, self.corpus_root, self.source_index, self.covered = inputs, corpus_root, source_index, covered
        self.sounds, self.payloads, self.statuses, self.products = {}, {}, {}, {}

    def slot(self, ordinal, source_pointer, raw):
        status, candidates = reference_candidates(raw, self.source_index.values())
        entry = {'index': ordinal, 'sourcePointer': source_pointer, 'reference': raw, 'status': status,
                 'nativeLookupVerified': False, 'candidates': [], 'dependencyId': None}
        for item in candidates:
            key, product = item['stableId'], self.covered.get(item['stableId'])
            product_status = 'source-not-ready' if item.get('status') != 'source-ready' else 'no-coverage-record' if product is None else \
                'not-verified-export' if product.get('status') != 'exported-and-verified' else 'verified-export'
            if product_status == 'verified-export' and key not in self.sounds:
                sound, wav = corpus_dependency(self.inputs, self.corpus_root, item, product)
                require_condition(sound['file'] not in self.payloads or self.payloads[sound['file']] == wav, 'Conflicting WAV content identity')
                self.sounds[key] = sound; self.payloads[sound['file']] = wav
            entry['candidates'].append({'stableId': key, 'object': item['export']['object'], 'productStatus': product_status,
                                        'sourcePackageSha256': item['sourcePackage']['sha256'], 'exportIndex': item['export']['exportIndex']})
            self.products[product_status] = self.products.get(product_status, 0) + 1
        if status in ADMITTED and len(entry['candidates']) == 1 and entry['candidates'][0]['productStatus'] == 'verified-export':
            entry['dependencyId'] = entry['candidates'][0]['stableId']
        self.statuses[status] = self.statuses.get(status, 0) + 1
        return entry


def numeric(row, fields):
    require_condition(isinstance(fields, list) and len(fields) <= 32 and len(set(fields)) == len(fields), 'Invalid numeric field list')
    result = {}
    for field in fields:
        require_condition(isinstance(field, str) and field in row, 'Selected numeric field is missing: ' + str(field))
        value = row[field]
        require_condition(type(value) in (int, float) and math.isfinite(value), 'Nonfinite/invalid numeric field: ' + field)
        result[field] = value
    return result


def native_numeric(row, mapping, pointer_prefix):
    require_condition(isinstance(mapping, dict) and 0 < len(mapping) <= 16, 'Invalid native numeric mapping')
    values, sources = {}, {}
    for name, field in mapping.items():
        require_condition(isinstance(name, str) and CONFIG_IDENTIFIER.fullmatch(name) is not None and isinstance(field, str) and field in row,
                'Native numeric field is missing: ' + str(field))
        value = row[field]
        require_condition(type(value) in (int, float) and math.isfinite(value), 'Nonfinite/invalid numeric field: ' + field)
        values[name] = value
        sources[name] = {'decodedField': field, 'sourcePointer': pointer_prefix + '/' + field}
    return values, sources


def selection_record(spec, selector, table_name, resolver):
    kind = spec.get('kind')
    require_condition(kind in SELECTION_KINDS and isinstance(spec.get('id'), str) and PLAYER_PROFILE_ID_PATTERN.fullmatch(spec['id']), 'Invalid combat selection')
    allowed = {'id', 'kind', 'table', 'match', 'join', 'roles', 'numericFields', 'nativeNumeric', 'catalogId', 'sourceObject',
               'itemId', 'skillId', 'level', 'label'}
    require_condition(set(spec) <= allowed and spec.get('table') == table_name, 'Unsupported combat selection fields: ' + spec['id'])
    require_condition((kind == 'config') == (table_name == CONFIG_TABLE), 'Config selections must name the pinned ALAudio.int config')
    ordinal = selector.ordinal(conditions(spec.get('match'), 'match'))
    row = selector.rows[ordinal]
    for item in conditions(spec['join'], 'join') if 'join' in spec else []:
        require_condition(lookup(row, item['pointer']) == (item['value'], True), 'Selected row does not join to its declared source: ' + spec['id'])
    roles = spec.get('roles')
    require_condition(isinstance(roles, dict) and set(roles) <= set(SELECTION_KINDS[kind]) and roles, 'Invalid role mapping: ' + spec['id'])
    pointer = f'/data/{TABLES[table_name]}/{ordinal}' if table_name in TABLES else '/config/' + table_name
    record = {'id': spec['id'], 'kind': kind, 'table': table_name, 'rowOrdinal': ordinal,
              'sourcePointer': pointer, 'rawFieldOrder': list(row), 'raw': copy.deepcopy(row),
              'match': copy.deepcopy(spec['match']), 'roles': {}}
    if 'join' in spec: record['join'] = copy.deepcopy(spec['join'])
    for key in ('label', 'catalogId', 'sourceObject', 'itemId', 'skillId', 'level'):
        if key in spec: record[key] = copy.deepcopy(spec[key])
    if kind == 'actor':
        require_condition(isinstance(spec.get('catalogId'), str) and spec['catalogId'] and isinstance(spec.get('sourceObject'), str) and
                REFERENCE.fullmatch(spec['sourceObject']), 'Actor selection needs catalogId/sourceObject: ' + spec['id'])
    if kind in ('armor', 'weapon'): require_condition(type(spec.get('itemId')) is int and spec['itemId'] >= 0, 'Item selection needs itemId')
    if kind == 'skill': require_condition(type(spec.get('skillId')) is int and type(spec.get('level')) is int, 'Skill selection needs skillId/level')
    for role, field in roles.items():
        require_condition(isinstance(field, str) and field, 'Invalid role field: ' + role)
        shape, values = slots(row, field, record['sourcePointer'])
        record['roles'][role] = {'field': field, 'shape': shape,
                                 'slots': [resolver.slot(position, pointer_value, raw) for position, (pointer_value, raw) in enumerate(values)]}
    if 'numericFields' in spec: record['numeric'] = numeric(row, spec['numericFields'])
    if 'nativeNumeric' in spec:
        values, sources = native_numeric(row, spec['nativeNumeric'], record['sourcePointer'])
        require_condition(not set(values) & set(record.get('numeric', {})), 'Native numeric names collide with decoded names')
        record['numeric'] = {**record.get('numeric', {}), **values}
        record['numericSource'] = sources
    return record


def prepare(root, recipe_path, parsed_tables=None):
    inputs = CombatAudioInputs(root); recipe_path = refuse_reparse_points(recipe_path)
    parsed_tables = ParsedTables() if parsed_tables is None else parsed_tables
    require_condition(recipe_path.is_relative_to(inputs.root), 'Recipe must stay within project root')
    raw = recipe_path.read_bytes()
    recipe = decode_strict_json(inputs.read({'path': recipe_path.relative_to(inputs.root).as_posix(), 'sha256': sha256_hex_digest(raw)}))
    require_condition(recipe.get('schemaVersion') == 1 and recipe.get('kind') == RECIPE_KIND, 'Unsupported combat audio recipe')
    require_condition(recipe.get('referencePolicy') == POLICY, 'Explicit supported combat reference policy required')
    selections, tables = recipe.get('selections'), recipe.get('tables')
    require_condition(isinstance(selections, list) and 0 < len(selections) <= 64, 'Invalid combat selection list')
    require_condition(isinstance(tables, dict) and set(tables) <= set(TABLES) and tables, 'Invalid table pin set')
    loaded = {name: load_table(inputs, name, spec, parsed_tables) for name, spec in sorted(tables.items())}
    config = recipe.get('config', {})
    require_condition(isinstance(config, dict) and set(config) <= {CONFIG_TABLE}, 'Invalid config pin set')
    if CONFIG_TABLE in config: loaded[CONFIG_TABLE] = load_config(inputs, config[CONFIG_TABLE])
    corpus = recipe['corpus']; corpus_root = require_portable_relative_path(corpus['root'])
    inventory_bytes = inputs.read(corpus['inventory']); inventory = decode_strict_json(inventory_bytes, max_bytes=32 * 1024 * 1024)
    coverage = decode_strict_json(inputs.read(corpus['coverage']), max_bytes=32 * 1024 * 1024)
    require_condition(inventory.get('kind') == 'native-staged-sound-inventory' and coverage.get('kind') == 'native-staged-sound-coverage' and
            coverage.get('inventorySha256') == sha256_hex_digest(inventory_bytes), 'Corpus inventory/coverage join differs')
    source_index = index(inventory['sounds'], 'stableId', 'source sound', 100000)
    covered = index(coverage['sounds'], 'stableId', 'sound coverage', 100000)
    for item in source_index.values():
        require_condition(isinstance(item.get('export'), dict) and isinstance(item['export'].get('object'), str) and
                REFERENCE.fullmatch(item['export']['object']) and item['export'].get('classObject') == 'Engine.Sound', 'Invalid corpus Sound identity')
    resolver, records, identities = Resolver(inputs, corpus_root, source_index, covered), [], set()
    for spec in selections:
        require_condition(isinstance(spec, dict) and spec.get('table') in loaded, 'Selection names an unpinned table')
        require_condition(spec.get('id') not in identities, 'Duplicate combat selection identity'); identities.add(spec.get('id'))
        records.append(selection_record(spec, loaded[spec['table']][0], spec['table'], resolver))
    actor_ids = [record['catalogId'] for record in records if record['kind'] == 'actor']
    require_condition(len(actor_ids) == len(set(actor_ids)), 'Duplicate actor catalog selection')
    for proof in recipe.get('supportingEvidence', []): inputs.read(proof)
    inputs.unchanged()
    slot_count = sum(len(role['slots']) for record in records for role in record['roles'].values())
    admitted = sum(1 for record in records for role in record['roles'].values() for slot in role['slots'] if slot['dependencyId'])
    counts = {'selections': len(records), 'slots': slot_count, 'admittedSlots': admitted,
              'slotStatuses': dict(sorted(resolver.statuses.items())), 'candidateProductStatuses': dict(sorted(resolver.products.items())),
              'dependencies': len(resolver.sounds), 'wavFiles': len(resolver.payloads)}
    if 'expectedCoverage' in recipe: require_condition(counts == recipe['expectedCoverage'], 'Selected coverage differs from recipe: ' + json_bytes(counts).decode())
    manifest = {'schemaVersion': 1, 'kind': KIND,
        'tables': {name: value[1] for name, value in loaded.items() if name != CONFIG_TABLE},
        **({'config': {CONFIG_TABLE: loaded[CONFIG_TABLE][1]}} if CONFIG_TABLE in loaded else {}),
        'inputs': [{k: v for k, v in record.items() if k != 'mtimeNs'} for record in inputs.records.values()],
        'referencePolicy': copy.deepcopy(POLICY), 'selections': records,
        'sounds': sorted(resolver.sounds.values(), key=lambda sound: sound['dependencyId']), 'coverage': counts,
        'runtime': {'nativeLookupVerified': False, 'nativeRoutes': 'static-disassembly (native-sound-answers-20261107 REPORT.md Q4)',
                    'nativeSlotSelectionVerified': False,
                    'timing': 'not-inferred; browser uses source AttackItem/AttackShot/AttackVoice notify times',
                    'gainRadiusRandomSpatialPolicy': 'native numbers carried (npcgrp floats by native offset, ALAudio.int sections); '
                                                     'output attenuation unproved'},
        'limits': ['Original table names, fields, global ordinals and full raw rows are retained; empty strings stay empty and are never defaulted.',
                   'Role names follow the statically proved Q4 routes.',
                   'Group-less table strings admit only a unique package-plus-leaf candidate; that is not native name resolution.',
                   'Existing original WAV bytes are copied unchanged. No re-export, resampling, downmixing or decode is performed.',
                   'No onset, slot choice, probability, gain, attenuation or gameplay hit rule is decided by this dependency package.']}
    payloads = dict(resolver.payloads)
    payloads['manifest.json'] = json_bytes(manifest)
    return manifest, payloads, inputs


def write_prepared_bundle(manifest, payloads, inputs, output, *, plan=False, verify_only=False):
    require_condition(not (plan and verify_only), 'Plan and verify-only are mutually exclusive')
    output = refuse_reparse_points(output)
    require_condition(any(output != inputs.root / name and output.is_relative_to(inputs.root / name)
                for name in ('artifacts', 'scratch', '.scratch')), 'Output must be a named artifacts/scratch subdirectory')
    inputs.check_folders_again()
    for name in inputs.records:
        source = inputs.confined_path(name)
        require_condition(not source.is_relative_to(output) and not output.is_relative_to(source.parent), 'Output overlaps an input or retained directory')
    exists = output.exists()
    if exists:
        require_condition(output.is_dir(), 'Output is not a directory'); actual = set()
        for path in output.rglob('*'):
            refuse_reparse_points(path)
            if path.is_file(): actual.add(path.relative_to(output).as_posix())
        require_condition(actual == set(payloads), 'Existing output file set differs; preserved')
        for name, data in payloads.items():
            require_condition(confined_child_path(output, name).read_bytes() == data, 'Existing immutable output differs; preserved: ' + name)
    require_condition(not verify_only or exists, 'Verify-only requires a complete existing output')
    status = 'planned' if plan else 'verified' if verify_only else 'preserved' if exists else 'produced'; written = 0
    if status == 'produced':
        output.mkdir(parents=True, exist_ok=False)
        for name in sorted(payloads, key=lambda name: name == 'manifest.json'):
            path = confined_child_path(output, name); path.parent.mkdir(parents=True, exist_ok=True); refuse_reparse_points(path.parent)
            with path.open('xb') as stream: stream.write(payloads[name])
            written += 1
    inputs.unchanged()
    inputs.require_folders_still_plain()
    return {'status': status, 'manifestSha256': sha256_hex_digest(payloads['manifest.json']), 'coverage': manifest['coverage'],
            'filesWritten': written, 'sourceInputsUnchanged': True,
            'files': [{'path': name, 'bytes': len(data), 'sha256': sha256_hex_digest(data)} for name, data in sorted(payloads.items())]}
