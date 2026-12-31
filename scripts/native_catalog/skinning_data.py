import struct

from .skeletal import require

SKINNING_DATA_EVIDENCE = {
    'delivery': 'rea-deliveries/20261231-skeletal-layout-rw17',
    'claim': 'RW17-2',
    'answerSha256': 'ae84181957f6271c3325a0b6875406151286543330cf586e39fbcfc0ca6c98f3',
    'skinFunction': '0x106c5070',
    'drawSection': '0x106e0070',
}
SKINNING_DATA_END_WORD = 0xffffffff
SAVED_VERTEX_COPY_MINIMUM_WORD = 0xf0000000
SAVE_VERTEX_FLAG = 0x80000000
INFLUENCE_COUNT_SHIFT = 28
INFLUENCE_COUNT_MASK = 7
BONE_OFFSET_MASK = 0xfff
WEIGHT_MASK = 0x0fffffff
MATRIX_STRIDE_IN_WORDS = 6
WEIGHT_SCALE = 3.725347141880775e-09
NORMAL_COMPONENT_BITS = 10
NORMAL_COMPONENT_MASK = 0x3ff
NORMAL_COMPONENT_BIAS = 511


def float32_of_word(word):
    return struct.unpack('<f', struct.pack('<I', word))[0]


def packed_normal_components(word):
    return tuple(((word >> (component * NORMAL_COMPONENT_BITS)) & NORMAL_COMPONENT_MASK) - NORMAL_COMPONENT_BIAS
                 for component in range(3))


def index_of_matrix_stride_offset(offset, label):
    require(offset % MATRIX_STRIDE_IN_WORDS == 0, f'Native SkinningData {label} offset {offset} is not a multiple of {MATRIX_STRIDE_IN_WORDS}')
    return offset // MATRIX_STRIDE_IN_WORDS


def influence_of_word(word, influence_count, bone_count):
    bone = index_of_matrix_stride_offset(word & BONE_OFFSET_MASK, 'bone')
    require(bone < bone_count, f'Native SkinningData bone {bone} exceeds the {bone_count} mesh bones')
    weight = 1.0 if influence_count == 1 else (word & WEIGHT_MASK) * WEIGHT_SCALE
    return bone, weight


def skinning_data_vertices(skinning_data_words, skin_points, bone_count):
    vertices, saved_vertices, word_index, point_index = [], [], 0, 0
    while True:
        require(word_index < len(skinning_data_words), 'Native SkinningData ends before its end word')
        word = skinning_data_words[word_index]
        if word == SKINNING_DATA_END_WORD:
            break
        if word >= SAVED_VERTEX_COPY_MINIMUM_WORD:
            require(word_index + 3 <= len(skinning_data_words), 'Native SkinningData copy entry is truncated')
            saved_index = index_of_matrix_stride_offset(word & WEIGHT_MASK, 'saved vertex')
            require(saved_index < len(saved_vertices), f'Native SkinningData copies saved vertex {saved_index} of {len(saved_vertices)}')
            saved = saved_vertices[saved_index]
            uv = tuple(float32_of_word(value) for value in skinning_data_words[word_index + 1:word_index + 3])
            vertices.append({**saved, 'uv': uv, 'copiedFromSavedVertex': saved_index})
            word_index += 3
            continue
        influence_count = ((word >> INFLUENCE_COUNT_SHIFT) & INFLUENCE_COUNT_MASK) + 1
        require(word_index + influence_count + 2 <= len(skinning_data_words), 'Native SkinningData vertex entry is truncated')
        require(point_index < len(skin_points), 'Native SkinningData uses more SkinPoints than the LOD holds')
        x, y, z, normal_word = skin_points[point_index]
        influences = [influence_of_word(value, influence_count, bone_count)
                      for value in skinning_data_words[word_index:word_index + influence_count]]
        vertex = {'skinPoint': point_index, 'position': (x, y, z), 'packedNormal': packed_normal_components(normal_word),
                  'influences': influences}
        if word & SAVE_VERTEX_FLAG:
            saved_vertices.append(vertex)
        uv_start = word_index + influence_count
        uv = tuple(float32_of_word(value) for value in skinning_data_words[uv_start:uv_start + 2])
        vertices.append({**vertex, 'uv': uv, 'copiedFromSavedVertex': None})
        word_index += influence_count + 2
        point_index += 1
    require(word_index == len(skinning_data_words) - 1, 'Native SkinningData holds words after its end word')
    require(point_index == len(skin_points), f'Native SkinningData uses {point_index} of {len(skin_points)} SkinPoints')
    return vertices
