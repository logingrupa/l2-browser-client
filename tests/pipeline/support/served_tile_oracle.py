import json

from world.committed_world_data import REPOSITORY_ROOT
from world.freeze_world_oracle import (DEFAULT_STORE_ROOT, ORACLE_TILE_ID, WORLD_ORACLE_RELATIVE_PATH, WorldOracleError, read_from_oracle_tile,
                                       read_tile_chunk_contents, read_tile_movers, tile_chunk_oracles)


def committed_world_oracle():
    return json.loads((REPOSITORY_ROOT / WORLD_ORACLE_RELATIVE_PATH).read_text(encoding='utf-8'))


def served_tile_part(test_case, read_tile_part):
    try:
        return read_from_oracle_tile(DEFAULT_STORE_ROOT, read_tile_part)
    except WorldOracleError as error:
        test_case.skipTest(f'the served store holds no readable {ORACLE_TILE_ID} tile: {error}')


def served_tile_chunks_frozen_in_the_oracle(test_case):
    contents = served_tile_part(test_case, read_tile_chunk_contents)
    if tile_chunk_oracles(contents) != committed_world_oracle()['tile']['chunks']:
        raise AssertionError(f'served {ORACLE_TILE_ID} tile chunks differ from the frozen world oracle; re-freeze it with scripts/world/freeze_world_oracle.py')
    return contents


def served_tile_movers_frozen_in_the_oracle(test_case):
    oracle = committed_world_oracle()['movers']
    manifest_sha256, manifest = served_tile_part(test_case, read_tile_movers)
    if manifest_sha256 != oracle['manifestSha256']:
        raise AssertionError(f'served {ORACLE_TILE_ID} tile movers manifest {manifest_sha256} differs from the frozen oracle {oracle["manifestSha256"]}')
    return oracle, manifest
