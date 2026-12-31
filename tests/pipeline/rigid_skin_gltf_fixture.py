import json
import struct

from native_assets_lib.gltf import Document


RIGID_SKIN_REFERENCE_BONES = (
    {'name': 'root', 'parent': 0, 'orientation': (0.0, 0.0, 0.0, 1.0), 'position': (0.0, 0.0, 0.0)},
    {'name': 'head', 'parent': 0, 'orientation': (0.0, 0.0, 0.0, 1.0), 'position': (0.0, 0.0, 100.0)},
)


def rigid_skin_gltf_document(root):
    payload = struct.pack('<3f', 0, 2, 0) + bytes([0, 0, 0, 0, 255, 0, 0, 0])
    identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
    head_inverse = list(identity)
    head_inverse[13] = -1
    payload += struct.pack('<32f', *(identity + head_inverse))
    (root / 'rigid.bin').write_bytes(payload)
    data = {'asset': {'version': '2.0'}, 'buffers': [{'uri': 'rigid.bin', 'byteLength': len(payload)}],
        'bufferViews': [{'buffer': 0, 'byteOffset': 0, 'byteLength': 12}, {'buffer': 0, 'byteOffset': 12, 'byteLength': 4}, {'buffer': 0, 'byteOffset': 16, 'byteLength': 4}, {'buffer': 0, 'byteOffset': 20, 'byteLength': 128}],
        'accessors': [{'bufferView': 0, 'componentType': 5126, 'count': 1, 'type': 'VEC3'}, {'bufferView': 1, 'componentType': 5121, 'count': 1, 'type': 'VEC4'}, {'bufferView': 2, 'componentType': 5121, 'count': 1, 'type': 'VEC4', 'normalized': True}, {'bufferView': 3, 'componentType': 5126, 'count': 2, 'type': 'MAT4'}],
        'meshes': [{'primitives': [{'attributes': {'POSITION': 0, 'JOINTS_0': 1, 'WEIGHTS_0': 2}}]}],
        'nodes': [{'name': 'face', 'mesh': 0, 'skin': 0, 'children': [1]}, {'name': 'root', 'children': [2]}, {'name': 'head', 'translation': [0, 1, 0]}],
        'skins': [{'joints': [1, 2], 'inverseBindMatrices': 3}], 'scenes': [{'nodes': [0]}]}
    (root / 'rigid.gltf').write_text(json.dumps(data))
    return Document(root / 'rigid.gltf'), payload
