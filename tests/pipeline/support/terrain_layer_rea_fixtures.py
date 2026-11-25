import hashlib
import json
import math
from pathlib import Path

FIXTURES_ROOT = Path(__file__).resolve().parents[2] / 'fixtures'
REA_FIXTURE_SHA256 = {
    'terrain-layers-db13/alpha-fixtures.json': '77d89df08795f597a9be36a955d33d9466a65d7d67a6be20efa8df53f879616c',
    'terrain-layers-db13/group-fixtures.json': '6e8126d98210a48e5d641b1e828b8303ed4953cfeb3151cb0f6993e687e282a3',
    'terrain-layers-db13/native-alpha-fixtures.json': 'c24197338683e27bc4d37817c9a116bee866158e698a04e8caef02bbec2622c4',
    'terrain-layers-db13/uv-fixtures.json': '4296ab1ded37d0b3dbc14270f0ff3b65be31c8b29d188684f2a90f275110eaeb',
    'terrain-layers-db23/alpha-use.json': '683cf551e6d7d6e2b1ac042139fb71f252a46cc51ea79332076996c45b43fed7',
    'terrain-layers-db23/border-quads.json': '172e28be0dd6b5074d1d11b0ae96ad8561e4ee36fb829baa26ea529dbbb21f8c',
    'terrain-layers-db23/load-matrices.json': '247015cade4d1084fb0d1f38251bbbe0059e9fa65260230e107799799315728b',
    'terrain-layers-db23/matrix-inputs.json': '1647d6575be875246ab823a9a2f9d98a3f8ad7945680e2511dfa995be1309414',
    'terrain-layers-db23/seam-strip.json': '30d69ef76ad3553ec967fcf83e4050fb11e40b78ed1a9a6f426f132c50475b1b',
    'terrain-layers-db23/texture-writers.json': '2c8a645938a399350cb477d4b8e707c83a2d2f876b2c846e3eabacd439c2ccb3',
    'terrain-runtime-db24/alpha-formats.json': 'bd485a9e1ee2d9c4b78ecd3eb3de5f253a693b19028f2304fdd63c5914a2f50e',
    'terrain-layer-mapping-q11/uv-examples.json': '540c51301bc61fea267bcdf6caa9061822ea16b19b6c2101da9facf30221763b',
}
MEMORY_COLOUR_BYTE_OF_SERIALIZED_CHANNEL = (2, 1, 0, 3)


class ReaFixtureHashError(AssertionError):
    pass


def read_rea_fixture(relative_path):
    payload = (FIXTURES_ROOT / relative_path).read_bytes()
    actual = hashlib.sha256(payload).hexdigest()
    if actual != REA_FIXTURE_SHA256[relative_path]:
        raise ReaFixtureHashError(f'{relative_path} sha256 is {actual}, not the REA delivery {REA_FIXTURE_SHA256[relative_path]}')
    return json.loads(payload)


def read_db13_fixture(name):
    return read_rea_fixture(f'terrain-layers-db13/{name}')


def read_db23_fixture(name):
    return read_rea_fixture(f'terrain-layers-db23/{name}')


def read_db24_fixture(name):
    return read_rea_fixture(f'terrain-runtime-db24/{name}')


def serialized_palette_of_memory_palette(memory_palette):
    return bytes(memory_palette[entry + byte] for entry in range(0, len(memory_palette), 4) for byte in MEMORY_COLOUR_BYTE_OF_SERIALIZED_CHANNEL)


def layer_alpha_at_heightmap_vertex(coverage, x, y):
    return coverage.footprint_alpha((math.trunc(x * coverage.scale_x + column), math.trunc(y * coverage.scale_y + row))
                                    for row in range(coverage.footprint_y) for column in range(coverage.footprint_x))
