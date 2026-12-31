from collections import Counter
import hashlib
import math
import struct

from native_catalog.mesh_animation_evidence import (LINEAGE_EXTENSION_MINIMUM_LICENSEE_VERSION, MOTION_CHUNK_HEADER_BYTES,
                                                    MOTION_SKIP_POSITIONS_MINIMUM_LICENSEE_VERSION,
                                                    MOTION_SKIP_POSITIONS_MINIMUM_PACKAGE_VERSION,
                                                    PLAIN_MOTION_RATE_ENDED_SEQUENCE_LICENSEE_VERSION,
                                                    REVIEWED_MOTION_LAYOUT_EVIDENCE_BY_VERSION)


class FormatError(ValueError):
    pass


def animation_layout(package_summary):
    version = (package_summary['version'], package_summary['licenseeVersion'])
    if version not in REVIEWED_MOTION_LAYOUT_EVIDENCE_BY_VERSION:
        raise FormatError(f'animation-track-layout-unreviewed:{version[0]}/{version[1]}')
    return {'packageVersion': version[0], 'licenseeVersion': version[1],
            'evidence': dict(REVIEWED_MOTION_LAYOUT_EVIDENCE_BY_VERSION[version])}


def stores_lineage_animation_extension(package_summary):
    version, licensee = package_summary['version'], package_summary['licenseeVersion']
    if version == 123 and licensee == PLAIN_MOTION_RATE_ENDED_SEQUENCE_LICENSEE_VERSION:
        return False
    if version == 123 and licensee >= LINEAGE_EXTENSION_MINIMUM_LICENSEE_VERSION:
        return True
    raise FormatError(f'animation-licensee-unsupported:{version}/{licensee}')


def stores_motion_skip_positions(package_summary):
    return (package_summary['version'] >= MOTION_SKIP_POSITIONS_MINIMUM_PACKAGE_VERSION
            and package_summary['licenseeVersion'] >= MOTION_SKIP_POSITIONS_MINIMUM_LICENSEE_VERSION)


class Reader:
    def __init__(self, data, position=0, end=None):
        self.data = data
        self.position = position
        self.end = len(data) if end is None else end
        if not 0 <= self.position <= self.end <= len(data):
            raise FormatError('Reader bounds exceed input')

    def take(self, size):
        if size < 0 or self.position + size > self.end:
            raise FormatError(f'Truncated input at {self.position}, requested {size}, end {self.end}')
        data = self.data[self.position:self.position + size]
        self.position += size
        return data

    def number(self, fmt):
        return struct.unpack('<' + fmt, self.take(struct.calcsize('<' + fmt)))[0]

    def compact(self):
        first = self.number('B')
        value, shift = first & 63, 6
        if first & 64:
            for index in range(4):
                byte = self.number('B')
                if index == 3 and byte & 0xe0:
                    raise FormatError('Compact index exceeds 32 bits')
                value |= (byte & (31 if index == 3 else 127)) << shift
                shift += 7
                if not byte & 128:
                    break
        return -value if first & 128 else value

    def count(self, maximum=1_000_000):
        count = self.compact()
        if not 0 <= count <= maximum:
            raise FormatError(f'Invalid collection count: {count}')
        return count

    def string(self):
        length = self.compact()
        if not -65536 <= length <= 65536:
            raise FormatError('Oversized Unreal string')
        raw = self.take(abs(length) * (2 if length < 0 else 1))
        if raw and not raw.endswith(b'\0\0' if length < 0 else b'\0'):
            raise FormatError('Unterminated Unreal string')
        return raw.decode('utf-16le' if length < 0 else 'cp1252').rstrip('\0')


def read_analog_track(reader):
    flags = reader.number('I')
    def array(width):
        count = reader.count(1_000_000)
        rows = list(struct.iter_unpack('<' + 'f' * width, reader.take(count * width * 4)))
        if not all(math.isfinite(value) for row in rows for value in row):
            raise FormatError('Non-finite native animation key')
        return rows
    rotations, translations, times = array(4), array(3), array(1)
    times = [row[0] for row in times]
    if any(right <= left for left, right in zip(times, times[1:])):
        raise FormatError('Native key times are not strictly increasing')
    for keys in (rotations, translations):
        if times and len(keys) not in (0, 1, len(times)):
            raise FormatError('Native key/time counts do not match')
    return {'flags': flags, 'rotations': rotations, 'translations': translations, 'times': times}


def read_motion_chunk_body(reader):
    indices = [reader.number('i') for _ in range(reader.count(4096))]
    tracks = [read_analog_track(reader) for _ in range(reader.count(4096))]
    return {'boneIndices': indices, 'tracks': tracks, 'rootTrack': read_analog_track(reader)}


def unwrap(data, filename):
    wrapper = data[:28].decode('utf-16le', errors='replace')
    if wrapper in ('Lineage2Ver111', 'Lineage2Ver121'):
        key = 0xac if wrapper.endswith('111') else sum(filename.lower().encode('ascii')) & 255
        data = data[28:].translate(bytes(value ^ key for value in range(256)))
    elif data[:4] == b'\xc1\x83\x2a\x9e':
        wrapper = 'UnrealPackage'
    else:
        raise FormatError(f'Unsupported native wrapper: {wrapper!r}')
    if data[:4] != b'\xc1\x83\x2a\x9e':
        raise FormatError('Unwrapped bytes do not have the Unreal package signature')
    return wrapper, data


def summary(data, filename):
    wrapper, decoded = unwrap(data, filename)
    if len(decoded) < 36:
        raise FormatError('Truncated package summary')
    fields = struct.unpack_from('<IHHIIIIIII', decoded)
    return {'wrapper': wrapper, **dict(zip(('signature', 'version', 'licenseeVersion', 'flags',
        'nameCount', 'nameOffset', 'exportCount', 'exportOffset', 'importCount', 'importOffset'), fields))}


class Package:
    def __init__(self, data, filename):
        self.filename = filename
        self.package_name = filename.rsplit('.', 1)[0]
        self.source_hash = hashlib.sha256(data).hexdigest()
        self.summary = summary(data[:128], filename)
        if self.summary['version'] != 123 or not 0 <= self.summary['licenseeVersion'] <= 31:
            raise FormatError('Package table adapter supports UE2 123/licensee0..31; other original bytes remain preserved')
        _, self.data = unwrap(data, filename)
        for field in ('nameCount', 'exportCount', 'importCount'):
            if self.summary[field] > 1_000_000:
                raise FormatError('Oversized package table')
        reader = Reader(self.data, self.summary['nameOffset'])
        self.names = []
        for _ in range(self.summary['nameCount']):
            self.names.append(reader.string())
            reader.number('I')
        reader = Reader(self.data, self.summary['importOffset'])
        self.imports = []
        for _ in range(self.summary['importCount']):
            self.imports.append({'classPackage': self.name(reader.compact()), 'className': self.name(reader.compact()),
                'outerIndex': reader.number('i'), 'name': self.name(reader.compact())})
        reader = Reader(self.data, self.summary['exportOffset'])
        self.exports = []
        for index in range(self.summary['exportCount']):
            item = {'exportIndex': index + 1, 'classIndex': reader.compact(), 'superIndex': reader.compact(),
                'outerIndex': reader.number('i'), 'name': self.name(reader.compact()), 'flags': reader.number('I'),
                'size': reader.compact()}
            item['offset'] = reader.compact() if item['size'] else 0
            if item['size'] < 0 or item['offset'] < 0 or item['offset'] + item['size'] > len(self.data):
                raise FormatError('Export payload outside package')
            self.exports.append(item)
        for item in self.exports:
            item['object'] = self.object_name(item['exportIndex'])
            item['classObject'] = self.object_name(item['classIndex']) or 'Core.Class'
            item['className'] = item['classObject'].rsplit('.', 1)[-1]
        for index, item in enumerate(self.imports, 1):
            item['object'] = self.object_name(-index)

    def name(self, index):
        if not 0 <= index < len(self.names):
            raise FormatError(f'Name index outside table: {index}')
        return self.names[index]

    def object_name(self, index, visited=None):
        if index == 0:
            return None
        visited = set() if visited is None else visited
        if index in visited or len(visited) > 100:
            raise FormatError('Cyclic package object outer')
        visited.add(index)
        table, offset = (self.exports, index - 1) if index > 0 else (self.imports, -index - 1)
        if not 0 <= offset < len(table):
            raise FormatError(f'Object reference outside package: {index}')
        item = table[offset]
        parent = self.object_name(item['outerIndex'], visited) if item['outerIndex'] else (self.package_name if index > 0 else '')
        return f'{parent}.{item["name"]}' if parent else item['name']

    def properties(self, item):
        reader = Reader(self.data, item['offset'], item['offset'] + item['size'])
        properties = []
        while reader.position < reader.end:
            start = reader.position
            name = self.name(reader.compact())
            if name == 'None':
                return properties, reader
            info = reader.number('B')
            kind, size_code = info & 15, (info >> 4) & 7
            struct_name = self.name(reader.compact()) if kind == 10 else None
            size = (1, 2, 4, 12, 16)[size_code] if size_code < 5 else reader.number({5: 'B', 6: 'H', 7: 'i'}[size_code])
            array_index = None
            if kind != 3 and info & 128:
                first = reader.number('B')
                if not first & 128:
                    array_index = first
                elif first & 192 == 128:
                    array_index = ((first & 127) << 8) | reader.number('B')
                else:
                    array_index = ((first & 63) << 24) | int.from_bytes(reader.take(3), 'big')
            payload_offset = reader.position
            raw = reader.take(0 if kind == 3 else size)
            value_reader = Reader(raw)
            record = {'name': name, 'type': kind, 'arrayIndex': array_index, 'structName': struct_name,
                'offset': start, 'payloadOffset': payload_offset, 'payloadHex': raw.hex(), 'status': 'raw-preserved'}
            if kind in (5, 8):
                reference = value_reader.compact()
                record.update(value={'index': reference, 'object': self.object_name(reference)}, status='decoded')
            elif kind == 6:
                record.update(value=self.name(value_reader.compact()), status='decoded')
            elif kind in (1, 2, 4):
                value = value_reader.number({1: 'B', 2: 'i', 4: 'f'}[kind])
                if isinstance(value, float) and not math.isfinite(value):
                    raise FormatError('Non-finite property')
                record.update(value=value, status='decoded')
            elif kind == 3:
                record.update(value=bool(info & 128), status='decoded')
            elif kind in (7, 13):
                record.update(value=value_reader.string(), status='decoded')
            if record['status'] == 'decoded' and value_reader.position != value_reader.end:
                raise FormatError(f'Unconsumed typed property bytes: {name}')
            properties.append(record)
            if len(properties) > 100_000:
                raise FormatError('Too many property tags')
        raise FormatError('Missing property terminator')

    def animation(self, item):
        stores_lineage_extension = stores_lineage_animation_extension(self.summary)
        properties, reader = self.properties(item)
        version = reader.number('i')
        bones = [{'name': self.name(reader.compact()), 'flags': reader.number('I'), 'parentIndex': reader.number('i')}
                 for _ in range(reader.count(4096))]
        moves = (self.skip_offset_motion_metadata(reader) if stores_motion_skip_positions(self.summary)
                 else self.plain_motion_metadata(reader))
        sequences = [self.sequence_record(reader, stores_lineage_extension) for _ in range(reader.count(10000))]
        if len(sequences) != len(moves) or reader.position != reader.end:
            raise FormatError('Animation records do not fully consume the export or match motion count')
        return {'object': item['object'], 'version': version, 'properties': properties, 'bones': bones,
            'motionMetadata': moves, 'sequences': sequences, 'bytesConsumed': item['size'],
            'motionTracksDecoded': False, 'note': 'Original tracks remain in source; exporter owns geometry/track conversion.'}

    def motion_chunk_header(self, reader):
        root_speed = [reader.number('f') for _ in range(3)]
        track_time = reader.number('f')
        start_bone, flags = reader.number('i'), reader.number('I')
        if not all(math.isfinite(value) for value in root_speed + [track_time]):
            raise FormatError('Non-finite motion metadata')
        return {'rootSpeed3D': root_speed, 'trackTime': track_time, 'startBone': start_bone, 'flags': flags}

    def motion_metadata_entry(self, header, move_start, move_end):
        return {'offset': move_start, 'bytes': move_end - move_start, **header,
            'sha256': hashlib.sha256(self.data[move_start:move_end]).hexdigest()}

    def skip_offset_motion_metadata(self, reader):
        moves_end = reader.number('i')
        moves = []
        for _ in range(reader.count(10000)):
            move_end = reader.number('i')
            move_start = reader.position
            if not move_start + MOTION_CHUNK_HEADER_BYTES <= move_end <= moves_end <= reader.end:
                raise FormatError('Invalid Lineage motion skip offset')
            moves.append(self.motion_metadata_entry(self.motion_chunk_header(reader), move_start, move_end))
            reader.position = move_end
        if reader.position != moves_end:
            raise FormatError('Lineage motion records do not end at their declared boundary')
        return moves

    def plain_motion_metadata(self, reader):
        moves = []
        for _ in range(reader.count(10000)):
            move_start = reader.position
            header = self.motion_chunk_header(reader)
            read_motion_chunk_body(reader)
            moves.append(self.motion_metadata_entry(header, move_start, reader.position))
        return moves

    def sequence_record(self, reader, stores_lineage_extension):
        offset = reader.position
        uninterpreted_float = reader.number('f')
        name = self.name(reader.compact())
        groups = [self.name(reader.compact()) for _ in range(reader.count(1000))]
        start_frame, frames = reader.number('i'), reader.number('i')
        events = []
        for _ in range(reader.count(10000)):
            time = reader.number('f')
            function = self.name(reader.compact())
            reference = reader.compact()
            if not math.isfinite(time):
                raise FormatError('Non-finite notification time')
            events.append({'timeNormalized': time, 'function': function,
                'notifyObject': self.object_name(reference), 'notifyIndex': reference})
        rate = reader.number('f')
        if frames < 0 or not math.isfinite(rate) or rate <= 0:
            raise FormatError('Invalid animation frame count/rate')
        record_head = {'name': name, 'groups': groups, 'startFrame': start_frame, 'numFrames': frames, 'rate': rate}
        record_tail = {'sourceDurationSeconds': frames / rate, 'events': events, 'offset': offset}
        if not stores_lineage_extension:
            return {**record_head, **record_tail, 'lineageFields': {'uninterpretedFloat': uninterpreted_float}}
        extension_start = reader.position
        attack_eff_frame_start, attack_eff_frame_end = reader.number('f'), reader.number('f')
        if not (math.isfinite(attack_eff_frame_start) and math.isfinite(attack_eff_frame_end)):
            raise FormatError('Non-finite attack effect frame')
        item_sound_frame = reader.number('f')
        if not math.isfinite(item_sound_frame):
            raise FormatError('Non-finite item sound frame')
        uninterpreted_object = reader.compact()
        self.object_name(uninterpreted_object)
        uninterpreted_integers = [reader.number('i') for _ in range(2)]
        uninterpreted_byte = reader.number('B')
        first_pairs = [[reader.number('i'), reader.number('i')] for _ in range(reader.count(100000))]
        nested = []
        for _ in range(reader.count(100000)):
            nested.append({'value': reader.number('i'), 'pairs': [[reader.number('i'), reader.number('i')]
                for _ in range(reader.count(100000))]})
        uninterpreted_integers += [reader.number('i') for _ in range(2)]
        last_pairs = [[reader.number('i'), reader.number('i')] for _ in range(reader.count(100000))]
        return {**record_head, 'attackEffFrameStart': attack_eff_frame_start, 'attackEffFrameEnd': attack_eff_frame_end,
            **record_tail, 'lineageFields': {'uninterpretedFloat': uninterpreted_float, 'itemSoundFrame': item_sound_frame,
                'integers': uninterpreted_integers,
                'objectIndex': uninterpreted_object, 'byte': uninterpreted_byte, 'pairsA': first_pairs,
                'nested': nested, 'pairsB': last_pairs, 'rawHex': self.data[extension_start:reader.position].hex()}}

    def notification_sidecar(self):
        layout = animation_layout(self.summary)
        notifies, animations, unsupported = [], [], []
        for item in self.exports:
            if item['className'].startswith('AnimNotify_'):
                try:
                    properties, reader = self.properties(item)
                    if reader.position != reader.end:
                        raise FormatError('Notification has trailing undecoded bytes')
                    notifies.append({'object': item['object'], 'classObject': item['classObject'],
                        'exportIndex': item['exportIndex'], 'sourceOffset': item['offset'], 'sourceBytes': item['size'],
                        'properties': properties, 'authoredPropertiesOnly': True,
                        'rawPayloadHex': self.data[item['offset']:item['offset'] + item['size']].hex()})
                except FormatError as error:
                    unsupported.append({'object': item['object'], 'reason': str(error)})
            elif item['className'] == 'MeshAnimation':
                try:
                    animations.append(self.animation(item))
                except FormatError as error:
                    unsupported.append({'object': item['object'], 'reason': str(error)})
        notify_by_object = {item['object']: item for item in notifies}
        animation_events = []
        for animation in animations:
            for sequence in animation['sequences']:
                for event in sequence['events']:
                    notify = notify_by_object.get(event['notifyObject'])
                    values = {}
                    if notify:
                        counts = Counter(prop['name'] for prop in notify['properties'])
                        for prop in notify['properties']:
                            value = prop.get('value', {'unparsedHex': prop['payloadHex']})
                            if isinstance(value, dict) and 'object' in value:
                                value = value['object']
                            if counts[prop['name']] > 1 or prop['arrayIndex'] is not None:
                                array = values.setdefault(prop['name'], [])
                                index = prop['arrayIndex'] or 0
                                if index > 4096:
                                    raise FormatError('Oversized notify static array index')
                                while len(array) <= index:
                                    array.append(None)
                                array[index] = value
                            else:
                                values[prop['name']] = value
                    animation_events.append({'animationSet': animation['object'], 'clip': sequence['name'],
                        'timeSeconds': event['timeNormalized'] * sequence['sourceDurationSeconds'],
                        'normalizedTime': event['timeNormalized'], 'type': notify['classObject'].rsplit('.', 1)[-1] if notify else 'unresolved-native-notify',
                        'object': event['notifyObject'], 'properties': values, 'sound': values.get('Sound'),
                        'function': event['function'], 'sourceFrames': sequence['numFrames'], 'sourceRate': sequence['rate'],
                        'timingBasis': 'source normalized notification time * (NumFrames / Rate)'})
        return {'schemaVersion': 1, 'edition': 'interlude', 'sourceSha256': self.source_hash,
            'package': self.package_name, 'packageVersion': layout['packageVersion'], 'licenseeVersion': layout['licenseeVersion'],
            'nativeAnimationLayout': layout,
            'notifies': notifies, 'animations': animations, 'animationEvents': animation_events, 'unsupported': unsupported,
            'classCounts': dict(Counter(item['className'] for item in self.exports)),
            'limitations': ['Authored properties and source references only; omitted class defaults are not invented.',
                'Event functions are preserved as data, never executed.',
                'Audio export/dependency resolution and Babylon dispatch require separate adapters.',
                'Normalized times are source sequence values; runtime playback equivalence is not asserted.']}


def read_package_index(path):
    from pathlib import Path
    path = Path(path)
    package = Package(path.read_bytes(), path.name)
    return {'package': package.package_name, 'sourceSha256': package.source_hash, 'summary': package.summary,
        'exports': package.exports, 'imports': package.imports}


def read_animation_events(path):
    from pathlib import Path
    path = Path(path)
    return Package(path.read_bytes(), path.name).notification_sidecar()
