import base64
import hashlib
import math
import struct

from .ue2 import FormatError

LAYOUT_EVIDENCE = {
    'revision': 'a0bfb468d42be831b126632fd8a0ae6b3614f981',
    'files': {
        'Unreal/UnrealMesh/UnMesh2.h': '8557058200be31a6bd133e0a9bbd912b06360475dd10f7fcf085f311eb38dfcb',
        'Unreal/UnrealMesh/UnMesh2.cpp': 'c1c2778392b39aad168fe7a31893ea9f64b90e34945868d00b7bd948b373df46',
        'Unreal/UnrealMesh/UnMesh.h': 'c990ef8e15b3551090de7dd93c52aa727bf17d7c61ea0fa531849ecdfe3d95be',
        'Unreal/UnCore.h': 'da065ecf22c9f7c9d894111217fb42169691c610b6ce00a2fe62f6af0100d34f',
    },
}
LICENSEE_FIELD_TESTS = {
    'sectionBoneMap': {'minimumLicensee': 28, 'compares': ('0x106d8c6d',)},
    'lodLineageWedges': {'minimumLicensee': 28, 'compares': ('0x106e55a2', '0x106b0d2d')},
    'meshMode': {'minimumLicensee': 3, 'compares': ('0x106e6345',)},
    'meshModeParameters': {'minimumLicensee': 18, 'compares': ('0x106e636f',)},
}
SKELETAL_LAYOUT_DELIVERY = {
    'delivery': 'rea-deliveries/20261231-skeletal-layout-rw17',
    'manifestSha256': '6566b809d519b844a79e7dab523a22d1cb6b1a90cda70322e4c955b247d36f48',
    'engineSha256': '4dd2f63c606df5671702911fa1f8ddcc4099bf2b98b81e8aa88eed47f5405b08',
    'serializers': {'USkeletalMesh::Serialize': '0x106e6180', 'ULodMesh::Serialize': '0x105ddea0',
                    'FStaticLODModel<<': '0x106e5480', 'FSkelMeshSection<<': '0x106d8be0'},
    'licenseeFieldTests': LICENSEE_FIELD_TESTS,
    'lodMeshVersionCompares': ('0x105ddf0a', '0x105de03e', '0x105de060', '0x105de075'),
}
REVIEWED_SKELETAL_VERSIONS = {
    (123, 0): {**SKELETAL_LAYOUT_DELIVERY, 'claim': 'RW17-2', 'answerSha256': 'ae84181957f6271c3325a0b6875406151286543330cf586e39fbcfc0ca6c98f3'},
    (123, 28): LAYOUT_EVIDENCE,
    (123, 30): LAYOUT_EVIDENCE,
    (123, 31): {**SKELETAL_LAYOUT_DELIVERY, 'claim': 'RW17-1', 'answerSha256': '5f5c17955659996be33ff2987c0b79082f51257c4e4b7cfb96756ce69a26fb81'},
}
MAXIMUM_LOD_MESH_VERSION_BY_SKELETAL_VERSION = {(123, 0): 5, (123, 28): 6, (123, 30): 6, (123, 31): 5}


def require(condition, message):
    if not condition:
        raise FormatError(message)


def reviewed_skeletal_version_names():
    return ', '.join(f'{version}/{licensee}' for version, licensee in sorted(REVIEWED_SKELETAL_VERSIONS))


def licensee_fields_present(licensee):
    return {field: licensee >= test['minimumLicensee'] for field, test in LICENSEE_FIELD_TESTS.items()}


class SkeletalReader:
    def __init__(self, package, item):
        version = (package.summary['version'], package.summary['licenseeVersion'])
        require(version in REVIEWED_SKELETAL_VERSIONS,
                f'Skeletal source reader supports reviewed UE2 {reviewed_skeletal_version_names()} only, not {version[0]}/{version[1]}')
        require(item['className'] == 'SkeletalMesh', 'Native weight source must be a SkeletalMesh')
        self.package, self.item = package, item
        self.fields_present = licensee_fields_present(version[1])
        self.layout_evidence = REVIEWED_SKELETAL_VERSIONS[version]
        self.maximum_lod_mesh_version = MAXIMUM_LOD_MESH_VERSION_BY_SKELETAL_VERSION[version]
        self.properties, self.reader = package.properties(item)
        self.records = []

    def record(self, name, start, data_start, end, count=None, fmt=None):
        data = self.package.data[data_start:end]
        result = {'name': name, 'offset': start, 'dataOffset': data_start, 'end': end,
                  'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()}
        if count is not None:
            result.update(count=count, format=fmt)
        self.records.append(result)
        return result

    def array(self, name, fmt, lazy=False, retain=False, maximum=1_000_000):
        reader = self.reader
        start = reader.position
        limit = reader.number('i') if lazy else None
        count = reader.count(maximum)
        data_start = reader.position
        raw = reader.take(count * struct.calcsize('<' + fmt))
        if lazy:
            require(reader.position == limit, 'Native lazy-array boundary differs: ' + name)
        record = self.record(name, start, data_start, reader.position, count, '<' + fmt)
        values = list(struct.iter_unpack('<' + fmt, raw)) if retain else None
        if values is not None and 'f' in fmt:
            require(all(math.isfinite(value) for row in values for value in row), 'Non-finite native array: ' + name)
        return {'record': record, 'values': values}

    def references(self, name, names=False):
        reader = self.reader
        start = reader.position
        result = []
        for _ in range(reader.count(4096)):
            index = reader.compact()
            result.append(self.package.name(index) if names else self.package.object_name(index))
        self.record(name, start, start, reader.position)
        return result

    def attachments(self, bones):
        first_record = len(self.records)
        aliases = self.references('AttachAliases', names=True)
        names = self.references('AttachBoneNames', names=True)
        coords = self.array('AttachCoords', '12f', retain=True, maximum=4096)
        require(len(aliases) == len(names) == coords['record']['count'], 'Native attachment array counts differ')
        entries = []
        for index, (alias, name, values) in enumerate(zip(aliases, names, coords['values'])):
            matches = [i for i, bone in enumerate(bones) if bone['name'].casefold() == name.casefold()]
            entries.append({'index': index, 'alias': alias, 'bone': name, 'boneIndices': matches,
                            'boneResolution': 'unique' if len(matches) == 1 else 'missing' if not matches else 'ambiguous',
                            'nativeCoords': {'origin': list(values[:3]),
                                             'axes': [list(values[start:start+3]) for start in (3, 6, 9)]}})
        arrays = {}
        for record in self.records[first_record:]:
            raw = bytes(self.package.data[record['offset']:record['end']])
            arrays[record['name']] = {'offset': record['offset'], 'bytes': len(raw),
                                     'payloadOffsetWithinRecord': record['dataOffset']-record['offset'],
                                     'sha256': hashlib.sha256(raw).hexdigest(), 'hex': raw.hex()}
        return {'schemaVersion': 1, 'sourceObject': self.item['object'],
                'sourceSha256': self.package.source_hash, 'offsetSpace': 'unwrapped-native-package',
                'entries': entries, 'arrays': arrays,
                'coordinateLayout': 'FCoords: Origin, XAxis, YAxis, ZAxis; native float32 components',
                'runtimeInterpretation': 'unverified; source socket data does not establish hand-mesh, effect or actor attachment formulas'}

    def sections(self, label):
        reader = self.reader
        sections = []
        for index in range(reader.count(4096)):
            start = reader.position
            values = struct.unpack('<9H', reader.take(18))
            bones = ([row[0] for row in self.array(label + '.boneMap', 'i', retain=True, maximum=4096)['values']]
                     if self.fields_present['sectionBoneMap'] else None)
            sections.append({'material': values[0], 'minStreamIndex': values[1], 'minWedgeIndex': values[2],
                             'maxWedgeIndex': values[3], 'numStreamIndices': values[4], 'bone': values[5],
                             'unused': values[6], 'firstFace': values[7], 'numFaces': values[8], 'boneMap': bones,
                             'offset': start, 'end': reader.position})
        return sections

    def lod(self, index):
        reader = self.reader
        prefix = f'lods[{index}]'
        start = reader.position
        skinning_data = self.array(prefix + '.SkinningData', 'I', retain=True, maximum=16_000_000)
        skin_points = self.array(prefix + '.SkinPoints', '3fI', retain=True)
        soft_wedges = reader.number('i')
        soft, rigid = self.sections(prefix + '.SoftSections'), self.sections(prefix + '.RigidSections')
        soft_indices = self.array(prefix + '.SoftIndices', 'H', retain=True)
        soft_revision = reader.number('i')
        rigid_indices = self.array(prefix + '.RigidIndices', 'H', retain=True)
        rigid_revision = reader.number('i')
        vertex_stream_header = struct.unpack('<3i', reader.take(12))
        rigid_vertices = self.array(prefix + '.VertexStream', '8f', retain=True)
        influences = self.array(prefix + '.VertInfluences', 'fHH', lazy=True, retain=True)
        wedges = self.array(prefix + '.Wedges', 'Hff', lazy=True, retain=True)
        faces = self.array(prefix + '.Faces', '4H', lazy=True, retain=True)
        points = self.array(prefix + '.Points', '3f', lazy=True, retain=True)
        lod_parameters = struct.unpack('<2f4i', reader.take(24))
        use_new, lineage = None, {'record': None, 'values': []}
        if self.fields_present['lodLineageWedges']:
            use_new = reader.number('i')
            lineage = self.array(prefix + '.LineageWedges', '8f4B4f', retain=True)
        return {'offset': start, 'end': reader.position, 'influences': influences, 'wedges': wedges,
                'faces': faces, 'points': points, 'lineageWedges': lineage,
                'skinningData': skinning_data, 'skinPoints': skin_points,
                'softSections': soft, 'rigidSections': rigid,
                'softIndices': soft_indices, 'rigidIndices': rigid_indices,
                'rigidVertices': rigid_vertices, 'vertexStreamHeader': vertex_stream_header,
                'softRevision': soft_revision, 'rigidRevision': rigid_revision,
                'numSoftWedges': soft_wedges, 'parameters': lod_parameters, 'useNewWedges': use_new}

    def decode(self):
        reader = self.reader
        bounds = struct.unpack('<6fB4f', reader.take(41))
        require(all(math.isfinite(value) for value in bounds), 'Non-finite native mesh bounds')
        version, vertex_count = reader.number('i'), reader.number('i')
        require(2 <= version <= self.maximum_lod_mesh_version, 'Unreviewed native ULodMesh version: ' + str(version))
        self.array('ULodMesh.Verts', 'I')
        textures = self.references('ULodMesh.Textures')
        scale = struct.unpack('<3f', reader.take(12))
        origin = struct.unpack('<3f', reader.take(12))
        rotation = struct.unpack('<3i', reader.take(12))
        self.array('ULodMesh.FaceLevel', 'H')
        self.array('ULodMesh.Faces', '4H')
        self.array('ULodMesh.CollapseWedgeThus', 'H')
        self.array('ULodMesh.Wedges', 'Hff')
        materials = self.array('ULodMesh.Materials', 'Ii', retain=True)
        lod_settings = struct.unpack('<3fiff', reader.take(24))
        if version >= 3:
            reader.number('i')
            self.package.object_name(reader.compact())
            reader.take(52)
        if version >= 4:
            reader.number('f')
        if version >= 5:
            reader.number('i')
        if version >= 6:
            reader.number('B')
        self.array('Points2', '3f')
        bone_start = reader.position
        bones = []
        for _ in range(reader.count(4096)):
            name = self.package.name(reader.compact())
            flags = reader.number('I')
            pose = struct.unpack('<11f', reader.take(44))
            children, parent = reader.number('i'), reader.number('i')
            require(all(math.isfinite(value) for value in pose), 'Non-finite native bind pose')
            bones.append({'name': name, 'flags': flags, 'orientation': pose[:4], 'position': pose[4:7],
                          'length': pose[7], 'size': pose[8:], 'children': children, 'parent': parent})
        bone_record = self.record('RefSkeleton', bone_start, bone_start, reader.position)
        require(bones and all(0 <= bone['parent'] < len(bones) and 0 <= bone['children'] < len(bones) for bone in bones), 'Native bone hierarchy exceeds bounds')
        animation = self.package.object_name(reader.compact())
        depth = reader.number('i')
        for index in range(reader.count(4096)):
            self.array(f'WeightIndices[{index}]', 'H')
            reader.number('i')
        self.array('BoneInfluences', '2H')
        attachments = self.attachments(bones)
        lods = [self.lod(index) for index in range(reader.count(16))]
        self.package.object_name(reader.compact())
        base_points = self.array('Points', '3f', lazy=True, retain=True)
        base_wedges = self.array('Wedges', 'Hff', lazy=True, retain=True)
        base_faces = self.array('Triangles', '3H2BI', lazy=True, retain=True)
        base_influences = self.array('VertInfluences', 'fHH', lazy=True, retain=True)
        self.array('CollapseWedge', 'H', lazy=True)
        self.array('f1C8', 'H', lazy=True)
        mesh_mode = reader.number('i') if self.fields_present['meshMode'] else None
        mesh_mode_parameters = (self.array('MeshModeParameters', 'f', retain=True)['values']
                                if self.fields_present['meshModeParameters'] else None)
        reader.number('i')
        require(reader.position == reader.end, 'Native skeletal export has trailing or unconsumed bytes')
        return {'object': self.item['object'], 'packageSha256': self.package.source_hash,
                'packageVersion': self.package.summary['version'], 'licenseeVersion': self.package.summary['licenseeVersion'],
                'meshVersion': version, 'vertexCount': vertex_count, 'bounds': bounds,
                'meshScale': scale, 'meshOrigin': origin, 'rotOrigin': rotation, 'lodSettings': lod_settings,
                'materials': materials, 'textures': textures, 'bones': bones, 'boneRecord': bone_record,
                'animation': animation, 'skeletalDepth': depth, 'attachments': attachments, 'lods': lods,
                'attachmentAliases': [{'alias': entry['alias'], 'bone': entry['bone']} for entry in attachments['entries']],
                'meshMode': mesh_mode,
                'meshModeParameters': None if mesh_mode_parameters is None else [row[0] for row in mesh_mode_parameters],
                'base': {'points': base_points, 'wedges': base_wedges, 'faces': base_faces, 'influences': base_influences},
                'records': self.records, 'bytesConsumed': self.item['size'], 'layoutEvidence': self.layout_evidence}


def decode_skeletal_source(package, item):
    return SkeletalReader(package, item).decode()


def raw_record(package, record):
    data = package.data[record['dataOffset']:record['end']]
    require(hashlib.sha256(data).hexdigest() == record['sha256'], 'Source array changed while retaining weight evidence')
    return {**record, 'base64': base64.b64encode(data).decode('ascii')}
