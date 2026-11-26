from world.collision_payload_groups import array

TRACE_FLAG_PAYLOAD_FIELDS = ('collideActors', 'blockZeroExtentTraces', 'worldGeometry')
TRACE_FLAG_CODE = {False: 0, True: 1, None: 2}
NO_COLLISION_TREE = -1
EMPTY_COLLISION_TREE_ASSET_SHA256 = '0' * 64


def trace_flag_arrays(group, records):
    return [array(f'{group}.{payload_field}', 'uint8', [TRACE_FLAG_CODE[record['traceFlags'][payload_field]] for record in records])
            for payload_field in TRACE_FLAG_PAYLOAD_FIELDS]


def plac_trace_arrays(placements):
    return [*trace_flag_arrays('PLAC', placements), array('PLAC.collisionTree', 'int32', [placement['collisionTree'] for placement in placements])]


def tree_arrays(trees):
    return [array('TREE.assetSha256', 'uint8', [byte for tree in trees for byte in bytes.fromhex(tree['assetSha256'])]),
            array('TREE.nodeCount', 'uint32', [tree['nodeCount'] for tree in trees])]


def collision_tree_asset_arrays(tree):
    return [array('CTRI.planes', 'float32', [word for triangle in tree.triangles for word in triangle.planes]),
            array('CTRI.materialIndex', 'uint8', [triangle.material_index for triangle in tree.triangles]),
            array('CNOD.triangle', 'int32', [node.triangle for node in tree.nodes]),
            array('CNOD.coplanar', 'int32', [node.coplanar for node in tree.nodes]),
            array('CNOD.children', 'int32', [child for node in tree.nodes for child in node.children]),
            array('CNOD.box', 'float32', [word for node in tree.nodes for word in node.box]),
            array('CNOD.boxValid', 'uint8', [node.box_valid for node in tree.nodes])]
