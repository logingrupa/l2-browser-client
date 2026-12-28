import json
import zipfile

from actors.item_requests import ADD_MATRIX, armor_column_mesh_type_and_matrix

NATIVE_WEIGHT_SOURCE_FILE_NAME = 'native-weights-source.json'
ARMOR_MESH_ONLY_SOURCE = ('REA EQ-3 q5 63557abb (delivery manifest ce005dc4): a worn armor part draws through a USubSkeletalMeshInstance with no '
                          'animation channels, so its own Animation is never read; only an _add mesh plays its own animation')
ARMOR_RAW_BONE_INDEX_SOURCE = ('REA EQ-3 q1 894886cc (delivery manifest ce005dc4): each armor influence selects the character skinning matrix by '
                               'its raw stored bone index; the armor bone names are never read')


class ArmorMeshOnlyConversionError(ValueError):
    pass


def armor_unit_matrix(unit):
    matrices = {armor_column_mesh_type_and_matrix(entry['raceColumnOrdinal'])[1] for entry in unit['entries']}
    if len(matrices) != 1:
        raise ArmorMeshOnlyConversionError(f'armor unit {unit["unitKey"]} spans the {sorted(matrices)} matrices; one column selection has one matrix')
    return matrices.pop()


def armor_unit_converts_mesh_only(unit):
    return armor_unit_matrix(unit) != ADD_MATRIX


def mesh_only_armor_request(request):
    return {**request, 'limitations': [*request['limitations'], ARMOR_MESH_ONLY_SOURCE, ARMOR_RAW_BONE_INDEX_SOURCE]}


def require_armor_skin_palette_in_native_bone_order(archive_path):
    with zipfile.ZipFile(archive_path) as archive:
        if NATIVE_WEIGHT_SOURCE_FILE_NAME not in archive.namelist():
            raise ArmorMeshOnlyConversionError(f'a mesh-only armor archive has no {NATIVE_WEIGHT_SOURCE_FILE_NAME}; worn armor binds as a skinned mesh')
        weight_source_parts = json.loads(archive.read(NATIVE_WEIGHT_SOURCE_FILE_NAME))['parts']
    if len(weight_source_parts) != 1:
        raise ArmorMeshOnlyConversionError(f'a mesh-only armor archive holds {len(weight_source_parts)} native weight source parts where it converts one mesh')
    weight_source = weight_source_parts[0]
    bone_count = len(weight_source['bones'])
    palette_indices = [row['paletteIndex'] for row in weight_source['boneMapping']]
    source_indices = [row['sourceBoneIndex'] for row in weight_source['boneMapping']]
    if source_indices != list(range(bone_count)) or palette_indices != source_indices or len(weight_source['exportedJointPalette']) != bone_count:
        raise ArmorMeshOnlyConversionError(f'{weight_source["sourceObject"]} exports its skin joints out of native bone order, so JOINTS_0 and '
                                           f'_L2_NATIVE_JOINTS would not hold the raw bone index the character skin binds by')
