from native_store.store_paths import confined_child_path
from native_store.verified_file_writes import sha256_hex
from world.collision_trace_payload_groups import EMPTY_COLLISION_TREE_ASSET_SHA256
from world.collision_trace_sources import COLLISION_TREE_STORE_FOLDER
from world.typed_payload import TYPED_PAYLOAD_ASSET_NAME

COLLISION_TREE_RESOURCE_KIND = 'collision-tree'


class CollisionTreeResourceError(ValueError):
    pass


def referenced_collision_tree_asset_sha256s(collision):
    return sorted({decision['traceTree']['assetSha256'] for decision in collision['decisions']
                   if decision['chunkId'] is not None and decision['traceTree'] is not None
                   and decision['traceTree']['assetSha256'] != EMPTY_COLLISION_TREE_ASSET_SHA256})


def collision_tree_store_path(asset_sha256):
    return f'{COLLISION_TREE_STORE_FOLDER}/{asset_sha256}/{TYPED_PAYLOAD_ASSET_NAME}'


def pinned_collision_tree_resources(store_root, tile_id, collision):
    if collision is None:
        return []
    resources = []
    for asset_sha256 in referenced_collision_tree_asset_sha256s(collision):
        relative_path = collision_tree_store_path(asset_sha256)
        asset_path = confined_child_path(store_root, relative_path)
        if not asset_path.is_file():
            raise CollisionTreeResourceError(f'tile {tile_id} collision references tree {asset_sha256}, which the store lacks: {relative_path}')
        asset_bytes = asset_path.read_bytes()
        if sha256_hex(asset_bytes) != asset_sha256:
            raise CollisionTreeResourceError(f'tile {tile_id} collision tree {relative_path} hashes to {sha256_hex(asset_bytes)}, not {asset_sha256}')
        resources.append({'kind': COLLISION_TREE_RESOURCE_KIND, 'manifest': '/l2/' + relative_path, 'manifestSha256': asset_sha256,
                          'manifestBytes': len(asset_bytes)})
    return resources
