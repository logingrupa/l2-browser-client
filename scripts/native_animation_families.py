import hashlib
import re
import struct
import zlib

from native_catalog.ue2 import FormatError


IDENTIFIER_PATTERN = r'[A-Za-z_][A-Za-z_0-9]*'
SECTION_NAME_PATTERN = re.compile(r'[^\[\]\r\n]+')
SECTION_HEADER_PATTERN = re.compile(rb'\[([^\[\]\r\n]+)\]')
ASSIGNMENT_PATTERN = re.compile(r'(' + IDENTIFIER_PATTERN + r')(?:\[(0|[1-9][0-9]*)\])?=([^\r\n]*)')
NAME_TOKEN_SEPARATOR_PATTERN = re.compile(r'[ \t]')
MAX_SOURCE_BYTES = 8 * 1024 * 1024
MAX_SECTION_ASSIGNMENTS = 4096
MAX_ARRAY_INDEX = 4096


def require(condition, message):
    if not condition:
        raise FormatError(message)


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def decode_localization111_with_framing(data):
    require(48 < len(data) <= MAX_SOURCE_BYTES, 'Native localization size outside bounds')
    require(data[:28] == 'Lineage2Ver111'.encode('utf-16le'), 'Unsupported localization wrapper; expected Lineage2Ver111')
    footer_offset = len(data) - 20
    footer = data[footer_offset:]
    words = struct.unpack('<5I', footer)
    require((words[0], words[1], words[2], words[4]) == (0, 8, 71, 0),
            'Unsupported localization111 footer framing')
    crc = zlib.crc32(data[:footer_offset])
    require(words[3] == crc, 'Localization111 footer CRC32 mismatch')
    encrypted = data[28:footer_offset]
    payload = encrypted.translate(bytes(value ^ 0xac for value in range(256)))
    require(b'\0' not in payload, 'Unsupported localization text encoding or NUL bytes')
    require(not payload.startswith((b'\xef\xbb\xbf', b'\xff\xfe', b'\xfe\xff')), 'Unreviewed localization BOM')
    framing = {'schemaVersion': 1, 'offsetSpace': 'original-encrypted-file',
               'layout': 'reviewed111 header28/XOR0xAC-text/footer20 with fixed words0,8,71,CRC32,0',
               'header': {'offset': 0, 'bytes': 28, 'sha256': sha256(data[:28]), 'hex': data[:28].hex()},
               'encryptedPayload': {'offset': 28, 'bytes': len(encrypted), 'sha256': sha256(encrypted)},
               'footer': {'offset': footer_offset, 'bytes': 20, 'sha256': sha256(footer),
                          'hex': footer.hex(), 'littleEndianUint32': list(words)},
               'crc32': {'coveredOffset': 0, 'coveredBytes': footer_offset, 'valueHex': f'{crc:08x}', 'matches': True},
               'limitation': 'Only this reviewed footer form is supported; other versions/forms are rejected, not silently truncated.'}
    return payload, framing


def decode_localization111(data):
    return decode_localization111_with_framing(data)[0]


def unquoted_localization_value(value, line_number):
    if len(value) >= 2 and value[0] == value[-1] == '"':
        return value[1:-1]
    require(not value.startswith('"') and not value.endswith('"'),
            'Unpaired localization value quote on line ' + str(line_number) + ' is unresolved')
    return value


def localization_assignment(raw, line_number, payload_byte_offset):
    try:
        text = raw.rstrip(b'\r\n').decode('ascii')
    except UnicodeDecodeError as error:
        raise FormatError('Non-ASCII selected animation section; encoding unreviewed') from error
    match = ASSIGNMENT_PATTERN.fullmatch(text)
    require(match is not None, 'Unsupported localization assignment on line ' + str(line_number))
    name, digits, value = match.groups()
    index = int(digits) if digits is not None else None
    require(index is None or index < MAX_ARRAY_INDEX, 'Localization array index outside bounds')
    return {'key': name + ('[' + digits + ']' if digits is not None else ''),
            'arrayName': name, 'index': index, 'value': unquoted_localization_value(value, line_number),
            'line': line_number, 'payloadByteOffset': payload_byte_offset, 'rawLine': text}


def mark_superseded_records(records):
    effective_by_key = {row['key'].casefold(): row for row in records}
    for row in records:
        effective = effective_by_key[row['key'].casefold()]
        if effective is not row:
            row['supersededBy'] = {'line': effective['line'], 'payloadByteOffset': effective['payloadByteOffset']}


def require_section_name(section):
    require(isinstance(section, str) and section.isascii() and SECTION_NAME_PATTERN.fullmatch(section) is not None,
            'Invalid localization section')


def localization_lines(payload):
    offset = 0
    for line_number, raw in enumerate(payload.splitlines(keepends=True), 1):
        line = raw.rstrip(b'\r\n').strip()
        header = None
        if line.startswith(b'['):
            match = SECTION_HEADER_PATTERN.fullmatch(line)
            require(match is not None, 'Unsupported localization section header')
            header = match[1]
        yield {'line': line_number, 'payloadByteOffset': offset, 'raw': raw, 'text': line, 'header': header}
        offset += len(raw)


def section_records_when_present(payload, section):
    require_section_name(section)
    selected_header = section.lower().encode('ascii')
    records, active, found = [], False, False
    for line in localization_lines(payload):
        if line['header'] is not None:
            active = line['header'].lower() == selected_header
            found = found or active
        elif active and line['text'] and not line['text'].startswith(b';'):
            records.append(localization_assignment(line['raw'], line['line'], line['payloadByteOffset']))
            require(len(records) <= MAX_SECTION_ASSIGNMENTS, 'Too many localization assignments')
    if not found:
        return None
    mark_superseded_records(records)
    return records


def section_records(payload, section):
    records = section_records_when_present(payload, section)
    require(records, 'Missing or empty localization section: ' + section)
    return records


def localization_section_names(payload):
    names = {}
    for line in localization_lines(payload):
        if line['header'] is not None:
            require(line['header'].isascii(), 'Unsupported localization section header')
            names.setdefault(line['header'].lower(), line['header'].decode('ascii'))
    return list(names.values())


def effective_records(records):
    return [row for row in records if 'supersededBy' not in row]


def imported_localized_name(value):
    if not value:
        return None
    require(value[0] not in ' \t', 'Localized name with leading whitespace is unresolved: ' + repr(value))
    return NAME_TOKEN_SEPARATOR_PATTERN.split(value, maxsplit=1)[0]


def imported_localized_value(row):
    if row['declaration']['type'] == 'name':
        return imported_localized_name(row['value'])
    return row['value'] or None


def class_getters(class_defaults, class_script_bytes):
    require(class_defaults.get('object') == 'Engine.Pawn', 'Only reviewed Engine.Pawn getter evidence is supported')
    require(sha256(class_script_bytes) == class_defaults.get('sourceScriptSha256'), 'Class script hash mismatch')
    source = class_defaults.get('source', {})
    require(source.get('object') == 'Engine.Pawn' and re.fullmatch(r'[0-9a-f]{64}', source.get('packageSha256', '')),
            'Missing pinned class source evidence')
    require(len(class_script_bytes) <= MAX_SOURCE_BYTES, 'Class script size outside bounds')
    try:
        script = class_script_bytes.decode('utf-8-sig')
    except UnicodeDecodeError as error:
        raise FormatError('Class script must use the existing extractor UTF-8 encoding') from error
    require(not re.search(r'failed to decompile|exception occurred|deserialization error', script, re.I),
            'Incomplete decompiled class evidence')
    enum_blocks = re.findall(r'\benum\s+WeaponType\s*\{([^{}]*)\}', script)
    require(len(enum_blocks) == 1, 'Missing or ambiguous WeaponType enum')
    enum_text = re.sub(r'//[^\r\n]*', '', enum_blocks[0])
    enum_names = [value.strip() for value in enum_text.split(',') if value.strip()]
    require(0 < len(enum_names) <= 256 and all(re.fullmatch(IDENTIFIER_PATTERN, value) for value in enum_names), 'Unsupported WeaponType enum')
    require(len({name.casefold() for name in enum_names}) == len(enum_names), 'Duplicate WeaponType enum entry')
    enum = {name: index for index, name in enumerate(enum_names)}
    require(enum == class_defaults.get('enums', {}).get('WeaponType'), 'Class enum evidence mismatch')
    require(len(re.findall(r'(?m)^[ \t]*var\s+Pawn\.WeaponType\s+CurWeaponType\s*;', script)) == 1,
            'Missing or ambiguous CurWeaponType declaration')
    declarations = {}
    pattern = r'(?m)^[ \t]*var\s+localized\s+(name|float|int|bool)\s+(' + IDENTIFIER_PATTERN + r')(?:\[([0-9]+)\])?\s*;'
    for match in re.finditer(pattern, script):
        kind, name, length = match.groups()
        require(name.casefold() not in declarations, 'Duplicate localized class declaration')
        declarations[name.casefold()] = {'name': name, 'type': kind, 'length': int(length) if length else None}
    pattern = (r'(?m)^[ \t]*function\s+(name|float)\s+(' + IDENTIFIER_PATTERN + r')\s*\(\s*\)\s*\{\s*'
               r'return\s+(' + IDENTIFIER_PATTERN + r')\[int\(CurWeaponType\)\];\s*(?:return;\s*)?\}')
    getters = {}
    for match in re.finditer(pattern, script):
        kind, function, field = match.groups()
        declaration = declarations.get(field.casefold())
        require(declaration is not None and declaration['type'] == kind and declaration['length'] == len(enum),
                'Getter/declaration mismatch for ' + field)
        require(field.casefold() not in getters, 'Ambiguous getter for ' + field)
        names = re.findall(r'\bfunction\s+(?:' + IDENTIFIER_PATTERN + r'\s+)?(' + IDENTIFIER_PATTERN + r')\s*\(', script)
        require(sum(name.casefold() == function.casefold() for name in names) == 1, 'Duplicate getter declaration')
        getters[field.casefold()] = {'function': function, 'field': field, 'selector': 'int(CurWeaponType)',
                                     'line': script[:match.start()].count('\n') + 1,
                                     'script': match.group(0).strip(), 'scope': 'Engine.Pawn base-class script'}
    require(getters, 'No reviewed direct weapon-family getters found')
    return enum, declarations, getters


def build_animation_families(source_bytes, *, source, section, class_defaults, class_script_bytes):
    require(isinstance(source, dict) and all(isinstance(source.get(key), str) and source[key] for key in ('host', 'path', 'sha256')),
            'Missing localization source provenance')
    require(sha256(source_bytes) == source['sha256'], 'Localization source hash mismatch')
    payload, framing = decode_localization111_with_framing(source_bytes)
    records = section_records(payload, section)
    enum, declarations, getters = class_getters(class_defaults, class_script_bytes)
    families = [{'index': index, 'enum': name, 'fields': {}} for name, index in enum.items()]
    for row in records:
        declaration = declarations.get(row['arrayName'].casefold())
        getter = getters.get(row['arrayName'].casefold())
        if declaration is not None:
            length = declaration['length']
            require((length is None and row['index'] is None) or
                    (length is not None and row['index'] is not None and row['index'] < length),
                    'Localization index conflicts with class declaration: ' + row['key'])
            row['declaration'] = dict(declaration)
        if getter is not None:
            require(row['index'] is not None and row['index'] < len(families), 'Weapon-family index outside enum')
            row['selectionPath'] = 'base-class-direct-getter'
            row['getter'] = getter['function']
        else:
            row['selectionPath'] = 'unverified'
    unresolved = []
    for row in effective_records(records):
        if row['selectionPath'] == 'unverified':
            unresolved.append(row['key'])
            continue
        value = imported_localized_value(row)
        if value is not None:
            families[row['index']]['fields'][row['arrayName']] = {
                'key': row['key'], 'value': value, 'line': row['line'], 'getter': row['getter']}
    result = {'schemaVersion': 1, 'source': dict(source), 'section': section,
            'wrapper': 'Lineage2Ver111', 'sourceBytes': len(source_bytes), 'sourceFraming': framing,
            'decodedPayloadBytes': len(payload), 'decodedPayloadSha256': sha256(payload),
            'textPolicy': 'Selected animation assignments must be ASCII; other section bytes are not decoded or recoded.',
            'classEvidence': {'object': class_defaults['object'], 'source': dict(class_defaults['source']),
                              'sourceScriptSha256': class_defaults['sourceScriptSha256'],
                              'uelibSha256': class_defaults.get('uelibSha256'),
                              'helperSha256': class_defaults.get('helperSha256')},
            'weaponTypes': enum, 'baseClassGetters': list(getters.values()),
            'records': records, 'families': families, 'unverifiedSelectionKeys': unresolved,
            'limitations': [
                'Exact localizations and base Engine.Pawn getters only; derived overrides and native runtime dispatch remain unverified.',
                'Missing indexed values are not filled from defaults, adjacent families or clip-name patterns.',
                'Equipment table weapon_type to CurWeaponType assignment is not established by this data.',
                'Authored rate strings remain unchanged; native playback-rate formulas are not established.',
                'Unqualified clip references still require resolution against the exact animation source; no alias or clip existence is inferred.',
                'Death, swimming, riding, social and other indirect selection paths remain unverified when no direct getter is recorded.'
            ]}
    if len(effective_records(records)) != len(records):
        result['limitations'].append(
            'A key repeated under its case-insensitive section keeps every physical row; the last row is the one the native lookup '
            'returns, and each earlier row names it in supersededBy.')
    return result


def resolve_animation_references(family_metadata, clip_names):
    require(isinstance(family_metadata, dict) and isinstance(family_metadata.get('records'), list),
            'Missing animation-family records')
    require(not isinstance(clip_names, (str, bytes)), 'Expected a collection of exported clip names')
    names = list(clip_names)
    require(len(names) <= 65536 and all(isinstance(name, str) and name for name in names),
            'Invalid or excessive exported clip names')
    by_fold = {}
    for index, name in enumerate(names):
        by_fold.setdefault(name.casefold(), []).append({'index': index, 'name': name})
    counts = {status: 0 for status in ('exact', 'case-only', 'missing', 'ambiguous', 'unsupported-syntax')}
    references = []
    for row in effective_records(family_metadata['records']):
        if row.get('declaration', {}).get('type') != 'name':
            continue
        reference = imported_localized_name(row['value'])
        if reference is None:
            continue
        if re.fullmatch(IDENTIFIER_PATTERN, reference) is None:
            matches, status = [], 'unsupported-syntax'
        else:
            matches = by_fold.get(reference.casefold(), [])
            status = ('missing' if not matches else 'ambiguous' if len(matches) != 1 else
                      'exact' if matches[0]['name'] == reference else 'case-only')
        counts[status] += 1
        references.append({'key': row.get('key'), 'reference': reference, 'line': row.get('line'),
                           'selectionPath': row.get('selectionPath', 'unverified'),
                           'status': status, 'matchingExportedClips': [dict(match) for match in matches]})
    return {'schemaVersion': 1, 'clipCount': len(names), 'referenceCount': len(references),
            'counts': counts, 'references': references,
            'policy': 'Exact or unique casefold match only; authored reference and exported case remain unchanged. No naming aliases.',
            'limitations': ['Missing clips may be outside this bounded export and are not replaced.',
                            'Only fields declared as native name are examined; rate/flag values are excluded.',
                            'Only plain ASCII unqualified name references are reviewed; other syntax remains unsupported.',
                            'Reference resolution does not establish native dispatch, timing, attachment or visual equivalence.']}
