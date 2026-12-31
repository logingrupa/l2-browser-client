import sys
from pathlib import Path

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

import argparse
import json
import struct

from actors.pinned_answer_files import PinnedAnswerFileError, pinned_bytes, sha256_hex
from native_assets_lib.portable_executable_image import PortableExecutableImage
from native_store.canonical_json import canonical_json_bytes
from native_store.verified_file_writes import replace_file
from reference_client_guard import require_reference_client

REPOSITORY_ROOT = SCRIPTS_ROOT.parent
NATIVE_ROTATION_BLEND_CONSTANTS_RECIPE_PATH = Path('recipes/animation/native-rotation-blend-constants.json')
RW17_ADDENDUM_FIXTURE_FOLDER = Path('tests/fixtures/rw17-addendum')
RW17_ADDENDUM_DELIVERY = 'rea-deliveries/20261231-skeletal-layout-rw17'
RW17_ADDENDUM_MANIFEST_SHA256 = '6566b809d519b844a79e7dab523a22d1cb6b1a90cda70322e4c955b247d36f48'
RW17_Q4_SHA256 = '0fd2bd9d44ad085d4485acce8f4e9033618fe74a080e0641dbb86c981e139ae0'
RW17_Q4_CLAIM = 'RW17-4'
ENGINE_LIBRARY_RELATIVE_PATH = 'system/Engine.dll'
ENGINE_LIBRARY_SHA256 = '4dd2f63c606df5671702911fa1f8ddcc4099bf2b98b81e8aa88eed47f5405b08'
BLEND_FUNCTION = 'Blend 0x106ae050'
BLEND_CONSTANTS = [
    {'name': 'heldDotThreshold', 'virtualAddress': 0x108e2140, 'type': 'float64',
     'use': 'fcom qword at 0x106ae086: out = A when the float32 dot c is above it'},
    {'name': 'linearDotThreshold', 'virtualAddress': 0x108e213c, 'type': 'float32',
     'use': 'fld dword at 0x106ae0b5: linear blend when c is above it, spherical otherwise'},
    {'name': 'normalizeLengthSquaredMinimum', 'virtualAddress': 0x108a7494, 'type': 'float32',
     'use': 'fld dword at 0x106ae1dc: normalize the result when its float32 squared length n is at least it'},
    {'name': 'degenerateResultNativeZ', 'virtualAddress': 0x1089df54, 'type': 'float32',
     'use': 'fld dword at 0x106ae245: when n is below the minimum or unordered (jne 0x106ae23b) out is native (0, 0, it, 0)'},
]
STRUCT_FORMAT_OF_TYPE = {'float64': '<d', 'float32': '<f'}
NATIVE_ROTATION_BLEND_CONSTANTS_DESCRIPTION = ('Write recipes/animation/native-rotation-blend-constants.json: the four constants of Blend 0x106ae050 read '
                                               'from the reference client Engine.dll at the virtual addresses RW-17 q4 names. --check compares and '
                                               'writes nothing.')


def require(condition, message):
    if not condition:
        raise PinnedAnswerFileError(f'{NATIVE_ROTATION_BLEND_CONSTANTS_RECIPE_PATH} {message}')


def require_pinned_rw17_q4(fixture_folder):
    manifest = json.loads(pinned_bytes(Path(fixture_folder) / 'manifest.json', RW17_ADDENDUM_MANIFEST_SHA256, 'RW-17 addendum manifest'))
    require(manifest['files'].get('q4.json') == RW17_Q4_SHA256, 'pins a q4.json that the RW-17 addendum manifest does not list')
    return json.loads(pinned_bytes(Path(fixture_folder) / 'q4.json', RW17_Q4_SHA256, 'RW-17 q4'))


def blend_constant_row(image, constant):
    width = struct.calcsize(STRUCT_FORMAT_OF_TYPE[constant['type']])
    read = image.initialized_bytes_at_virtual_address(constant['virtualAddress'], width)
    return {'name': constant['name'], 'virtualAddress': f"{constant['virtualAddress']:#010x}", 'type': constant['type'], 'section': read['section'],
            'fileOffset': read['fileOffset'], 'bytesHex': read['bytes'].hex(), 'value': struct.unpack(STRUCT_FORMAT_OF_TYPE[constant['type']], read['bytes'])[0],
            'use': constant['use']}


def native_rotation_blend_constants_document(engine_data, engine_sha256):
    require(engine_sha256 == ENGINE_LIBRARY_SHA256, f'reads Engine.dll {engine_sha256}, not the RW-17 q4 input {ENGINE_LIBRARY_SHA256}')
    image = PortableExecutableImage(engine_data)
    return {'schemaVersion': 1, 'kind': 'native-rotation-blend-constants',
            'source': {'engine': {'path': ENGINE_LIBRARY_RELATIVE_PATH, 'sha256': engine_sha256, 'imageBase': f'{image.image_base:#010x}'},
                       'function': BLEND_FUNCTION, 'delivery': RW17_ADDENDUM_DELIVERY, 'manifestSha256': RW17_ADDENDUM_MANIFEST_SHA256,
                       'answerSha256': RW17_Q4_SHA256, 'claim': RW17_Q4_CLAIM},
            'constants': [blend_constant_row(image, constant) for constant in BLEND_CONSTANTS]}


def write_native_rotation_blend_constants(project_root, client_access, check):
    require_pinned_rw17_q4(Path(project_root) / RW17_ADDENDUM_FIXTURE_FOLDER)
    engine_path, engine_sha256 = client_access.require_equal_file_with_sha256(ENGINE_LIBRARY_RELATIVE_PATH)
    engine_data = engine_path.read_bytes()
    require(sha256_hex(engine_data) == engine_sha256, 'reads an Engine.dll whose bytes differ from its lock sha256')
    payload = canonical_json_bytes(native_rotation_blend_constants_document(engine_data, engine_sha256))
    path = Path(project_root) / NATIVE_ROTATION_BLEND_CONSTANTS_RECIPE_PATH
    if check:
        require(path.is_file() and path.read_bytes() == payload, 'differs from its generated bytes; rerun without --check')
        return payload
    replace_file(path, payload)
    return payload


def main(argv=None):
    parser = argparse.ArgumentParser(description=NATIVE_ROTATION_BLEND_CONSTANTS_DESCRIPTION)
    parser.add_argument('--client', type=Path, required=True)
    parser.add_argument('--check', action='store_true')
    arguments = parser.parse_args(argv)
    try:
        payload = write_native_rotation_blend_constants(REPOSITORY_ROOT, require_reference_client(arguments.client), arguments.check)
    except (OSError, ValueError, KeyError) as error:
        print(f'Native rotation blend constants failed: {error}', file=sys.stderr)
        return 1
    print(json.dumps({'bytes': len(payload), 'sha256': sha256_hex(payload)}, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(main())
