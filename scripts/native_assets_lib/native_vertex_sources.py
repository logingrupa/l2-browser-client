from collections import defaultdict
import math
import struct

from native_catalog.skeletal import require
from native_catalog.skinning_data import SKINNING_DATA_EVIDENCE, skinning_data_vertices

ARRAY_REPRESENTATION = 'FVertInfluence-with-Wedges-and-Points'
LINEAGE_WEDGES_REPRESENTATION = 'LineageWedges-with-SoftSections-bone-map'
VERTEX_STREAM_REPRESENTATION = 'VertexStream-with-explicit-RigidSections-bone'
SKINNING_DATA_REPRESENTATION = 'SkinningData-with-SkinPoints'
SKINNING_DATA_SOURCE_VERSIONS = ((123, 0), (123, 31))
EXPORTER_SELECTION_POLICY = ('Same serialized source representation selected by reviewed UEViewer ConvertMesh/RestoreLineageMesh; '
                             'native runtime selector semantics are not assumed.')
SKINNING_DATA_SELECTION_POLICY = {
    **SKINNING_DATA_EVIDENCE,
    'rule': 'A LOD without LineageWedges is drawn from SkinningData and SkinPoints under every GL2GPUSkinning setting; '
            'taken for package versions 123/0 and 123/31 only, whose meshes were not served before RW-17.',
    'drawSectionWedgeTest': '0x106e017c to 0x106e01c6',
    'unresolved': {
        'gap': 'rw17-lineagewedges-weight-differences',
        'claim': 'RW17-1 unresolved',
        'detail': 'In 18 of 329,984 LineageMonsters3 vertex uses LineageWedges weights differ from SkinningData, none in LOD0: antaras_ex_a_m00 '
                  'LOD3 v18 (bone 77 against 1), v352, v360; king_of_cat_m00 LOD3 v199, v202; solina_father_m00 LOD3 v229; zombie_laborer_m00 LOD1 '
                  'v1670; Kernon_Raid_m00 LOD2 v694; Ol_Mahum_Raid_m00 LOD1 v1559; steel_trapper_m00 LOD3 v305; knight_of_dawn_m00 LOD2 v319, v328; '
                  'valakas_f_m00 LOD3 v1150; Drake_Raid_m00 LOD2 v1104, LOD3 v302; apostle_grail_a_m00 LOD2 v932; antaras_ex_b_m00 LOD3 v318, v326; '
                  'the rest are 0.5000076 against 1.0.',
    },
}


def float32(value):
    return struct.unpack('<f', struct.pack('<f', value))[0]


def same_bone_weight_sums(influences):
    exact, rounded = defaultdict(float), {}
    for bone, weight in influences:
        require(math.isfinite(weight) and 0 <= weight <= 1, 'Native influence is negative, non-finite or above one')
        if weight == 0:
            continue
        exact[bone] += weight
        rounded[bone] = float32(rounded.get(bone, 0.0) + weight)
    require(rounded and len(rounded) <= 4, 'Native vertex has no positive weights or more than four unique bones')
    return dict(exact), rounded


def _section_of_each_vertex(lod, kind, count, bones):
    indices = [row[0] for row in lod[kind + 'Indices']['values']]
    sections = lod[kind + 'Sections']
    mapping = {}
    for section in sections:
        start, end = section['firstFace'] * 3, (section['firstFace'] + section['numFaces']) * 3
        require(0 <= start <= end <= len(indices), 'Native section triangle range exceeds index array')
        require(section['boneMap'] is None or all(0 <= bone < bones for bone in section['boneMap']), 'Native section bone map exceeds skeleton')
        for index in indices[start:end]:
            require(index < count, 'Native section index exceeds vertex stream')
            require(index not in mapping or mapping[index] == section, 'Native vertex belongs to conflicting sections')
            mapping[index] = section
    require(set(mapping) == set(range(count)), 'Native vertex stream contains unmapped section vertices')
    return mapping


def _vertex_stream_vertices(lod, bones):
    lineage = lod['lineageWedges']['values']
    rigid = lod['rigidVertices']['values']
    require(bool(lineage) != bool(rigid), 'Native restored LOD must have exactly one supported vertex stream')
    result = []
    if lineage:
        sections = _section_of_each_vertex(lod, 'soft', len(lineage), bones)
        for index, row in enumerate(lineage):
            mapped = []
            for bone, weight in zip(row[8:12], row[12:16]):
                if bone == 255:
                    require(weight == 0, 'Unassigned native bone has a nonzero weight')
                    mapped.append((0, weight))
                else:
                    require(bone < len(sections[index]['boneMap']), 'Native local bone exceeds section palette')
                    mapped.append((sections[index]['boneMap'][bone], weight))
            result.append({'wedge': index, 'point': None, 'position': row[:3], 'uv': row[6:8], 'influences': mapped})
        return result, LINEAGE_WEDGES_REPRESENTATION
    sections = _section_of_each_vertex(lod, 'rigid', len(rigid), bones)
    for index, row in enumerate(rigid):
        bone = sections[index]['bone']
        require(bone < bones, 'Native rigid section bone exceeds skeleton')
        result.append({'wedge': index, 'point': None, 'position': row[:3], 'uv': row[6:8], 'influences': [(bone, 1.0)]})
    return result, VERTEX_STREAM_REPRESENTATION


def _wedge_array_vertices(lod, bones):
    points, wedges = lod['points']['values'], lod['wedges']['values']
    by_point = defaultdict(list)
    for weight, point, bone in lod['influences']['values']:
        require(point < len(points) and bone < bones, 'Native influence exceeds point or bone array')
        by_point[point].append((bone, weight))
    require(all(max(face[:3]) < len(wedges) for face in lod['faces']['values']), 'Native face exceeds wedge array')
    result = []
    for index, (point, u, v) in enumerate(wedges):
        require(point < len(points) and point in by_point, 'Native wedge has no point or influences')
        result.append({'wedge': index, 'point': point, 'position': points[point], 'uv': (u, v), 'influences': by_point[point]})
    return result


def _skinning_data_source_vertices(lod, bones):
    require(not lod['rigidVertices']['values'], 'Native SkinningData source LOD also holds a rigid VertexStream')
    decoded = skinning_data_vertices([row[0] for row in lod['skinningData']['values']], lod['skinPoints']['values'], bones)
    require(len(decoded) == lod['numSoftWedges'], f'Native SkinningData decodes {len(decoded)} of {lod["numSoftWedges"]} soft wedges')
    return [{'wedge': index, 'point': None, 'position': vertex['position'], 'uv': vertex['uv'], 'influences': vertex['influences']}
            for index, vertex in enumerate(decoded)]


def takes_skinning_data_source(source, lod):
    return ((source['packageVersion'], source['licenseeVersion']) in SKINNING_DATA_SOURCE_VERSIONS and bool(source['lods'])
            and not lod['lineageWedges']['values'] and bool(lod['skinningData']['values']))


def _selected_vertices(source, lod, bones):
    if takes_skinning_data_source(source, lod):
        return _skinning_data_source_vertices(lod, bones), SKINNING_DATA_REPRESENTATION
    if lod['wedges']['values']:
        return _wedge_array_vertices(lod, bones), ARRAY_REPRESENTATION
    require(source['lods'], 'Native base mesh has no supported wedges')
    return _vertex_stream_vertices(lod, bones)


def _alternative_vertices(source, lod, bones, representation):
    if representation == SKINNING_DATA_REPRESENTATION and lod['wedges']['values']:
        return _wedge_array_vertices(lod, bones), ARRAY_REPRESENTATION
    if representation == ARRAY_REPRESENTATION and source['lods'] and (lod['lineageWedges']['values'] or lod['rigidVertices']['values']):
        return _vertex_stream_vertices(lod, bones)
    return None, None


def _weight_sum_range(vertices):
    sums = [sum(weight for _, weight in vertex['influences']) for vertex in vertices]
    return [min(sums), max(sums)]


def native_vertices(source):
    bones = len(source['bones'])
    lod = source['lods'][0] if source['lods'] else source['base']
    vertices, representation = _selected_vertices(source, lod, bones)
    require(vertices, 'Native source mesh has no vertices')
    for vertex in vertices:
        require(1 <= len(vertex['influences']) <= 4, 'Exact native custom attribute supports one to four source influence slots')
        same_bone_weight_sums(vertex['influences'])
    alternatives = {'selectionPolicy': SKINNING_DATA_SELECTION_POLICY if representation == SKINNING_DATA_REPRESENTATION else EXPORTER_SELECTION_POLICY,
                    'nativeUseNewWedges': lod.get('useNewWedges'), 'comparedVertices': 0,
                    'differentWeightVertices': 0, 'maxAbsolutePerBoneWeightDifference': 0.0}
    other, other_kind = _alternative_vertices(source, lod, bones, representation)
    if other is not None:
        alternatives['otherRepresentation'] = other_kind
        require(len(other) == len(vertices), 'Native skeletal representations disagree on wedge count')
        for selected, alternate in zip(vertices, other):
            require(tuple(selected['position']) == tuple(alternate['position']) and tuple(selected['uv']) == tuple(alternate['uv']),
                    'Native skeletal representations disagree on positions or UVs')
            left, _ = same_bone_weight_sums(selected['influences'])
            right, _ = same_bone_weight_sums(alternate['influences'])
            error = max(abs(left.get(bone, 0) - right.get(bone, 0)) for bone in left.keys() | right.keys())
            alternatives['comparedVertices'] += 1
            alternatives['differentWeightVertices'] += error > 0
            alternatives['maxAbsolutePerBoneWeightDifference'] = max(alternatives['maxAbsolutePerBoneWeightDifference'], error)
        alternatives['selectedWeightSumRange'] = _weight_sum_range(vertices)
        alternatives['otherWeightSumRange'] = _weight_sum_range(other)
    return vertices, representation, alternatives, lod
