from __future__ import annotations

import hashlib
from pathlib import Path
import re

from native_animation_families import localization_lines, section_records_when_present
from native_catalog.ue2 import FormatError


SECTION = 'L2FootStepSound'
PREFIXES = ('DefWalkSound', 'DefRunSound', 'GrassWalkSound', 'GrassRunSound',
            'WaterWalkSound', 'WaterRunSound', 'DefActorWalkSound', 'DefActorRunSound')
KEYS = tuple(prefix + str(index) for prefix in PREFIXES for index in range(1, 4))
REFERENCE = re.compile(r'[A-Za-z_][A-Za-z_0-9]*(?:\.[A-Za-z_][A-Za-z_0-9]*)+')
MAX_SOUND_BYTES = 96 * 1024 * 1024
RUNTIME_FLAGS = {'nativePostLoadObserved': False, 'effectiveRuntimeMapping': None,
                 'worldConnected': False, 'audibleObserved': False, 'nativeParityVerified': False}
STATIC_LOOKUP_EVIDENCE = {
    'engineSha256': '4dd2f63c606df5671702911fa1f8ddcc4099bf2b98b81e8aa88eed47f5405b08',
    'postLoadEntry': '0x106af480', 'configFilenameLiteral': 'ALAudio.int', 'sectionLiteral': SECTION,
    'scope': 'Retained static attempted lookup keys only; execution and successful loads unobserved',
}


def require(condition, message):
    if not condition:
        raise FormatError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def selected_records(decoded):
    records = section_records_when_present(decoded, SECTION)
    if records is None:
        return [], None
    for record in records:
        record['encodedFileByteOffset'] = 28+record['payloadByteOffset']
    return records, {'slices': section_slices(decoded), 'lineDefinition': 'bytes.splitlines; CRCRLF counts as two boundaries'}


def section_slices(decoded):
    headers = [line for line in localization_lines(decoded) if line['header'] is not None]
    finishes = [line['payloadByteOffset'] for line in headers[1:]] + [len(decoded)]
    return [{'startByte': line['payloadByteOffset'], 'bytes': finish-line['payloadByteOffset'],
             'sha256': digest(decoded[line['payloadByteOffset']:finish]), 'firstLine': line['line']}
            for line, finish in zip(headers, finishes) if line['header'].lower() == SECTION.lower().encode('ascii')]


def strict_reference(value):
    return value if REFERENCE.fullmatch(value) is not None else None


def package_candidates(files, reference):
    package_name = reference.split('.')[0].casefold()
    return [row for row in files if Path(row['relativePath']).suffix.casefold() == '.uax'
            and Path(row['relativePath']).stem.casefold() == package_name]


def object_match(package, reference):
    matches = [row for row in package.exports if row['object'].casefold() == reference.casefold()]
    if len(matches) > 1:
        return 'ambiguous-object', None, []
    if matches:
        if matches[0]['className'] != 'Sound':
            return 'wrong-object-class', matches[0], []
        return 'resolved', matches[0], []
    leaf = reference.split('.')[-1].casefold()
    candidates = [{'object': row['object'], 'exportIndex': row['exportIndex'], 'className': row['className']}
                  for row in package.exports if row['object'].split('.')[-1].casefold() == leaf]
    return 'missing-exact-object', None, candidates


def sound_payload(package, export):
    require(export['className'] == 'Sound', 'Sound class required')
    properties, reader = package.properties(export)
    native_format = package.name(reader.compact())
    lazy_end = reader.number('i')
    size = reader.count(MAX_SOUND_BYTES)
    payload_offset = reader.position
    data = reader.take(size)
    require(reader.position == reader.end == lazy_end, 'Sound lazy-array/export boundary mismatch')
    return data, {'object': export['object'], 'exportIndex': export['exportIndex'],
        'serializedExportOffsetUnwrapped': export['offset'], 'serializedExportBytes': export['size'],
        'serializedExportSha256': digest(package.data[export['offset']:export['offset']+export['size']]),
        'properties': properties, 'nativeFormat': native_format,
        'embeddedPayloadOffsetUnwrapped': payload_offset, 'embeddedPayloadBytes': len(data),
        'embeddedPayloadSha256': digest(data)}
