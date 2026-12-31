import sys
from pathlib import Path

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

import argparse
import hashlib
import json
import struct

from actors.pinned_answer_files import pinned_bytes, sha256_hex
from native_assets_lib.animation import gltf_rotation_from_native, read_track
from native_catalog.ue2 import FormatError, Reader, unwrap
from native_store.canonical_json import canonical_json_bytes
from native_store.verified_file_writes import replace_file
from reference_client_guard import require_reference_client

REPOSITORY_ROOT = SCRIPTS_ROOT.parent
TRACK_SAMPLER_FIXTURE_FOLDER = Path('tests/fixtures/track-sampler-rw14')
TRACK_SAMPLER_CASE_TRACKS_FILE_NAME = 'case-tracks.json'
TRACK_LAYOUT_MANIFEST_SHA256 = 'c80a8f8cbc834a7a594aff52a91334ff133a47047383197b8ffb161d5ef9499f'
SAMPLER_CASES_SHA256 = '022726360416665b3ca742e4b3ecae07166846947d40cc776cd9308aad0bcf3b'
FIXTURE_KEYS_SHA256 = '10e3170b0250901b2f9ac5571387433698720e8e08f256fc0bf2cb8acd020412'
TRACK_LAYOUT_DELIVERY = 'rea-deliveries/20261231-track-layout-rw14'
MOTION_CHUNK_TRACK_TIME_OFFSET = 12
MOTION_CHUNK_HEADER_BYTES = 24
ANIMATION_PACKAGE_PATHS = {'LineageMonsters3': 'animations/LineageMonsters3.ukx', 'improved_model_npc_01': 'animations/improved_model_npc_01.ukx'}
TRACK_SAMPLER_CASE_TRACKS_DESCRIPTION = ('Write tests/fixtures/track-sampler-rw14/case-tracks.json: the keys of every track the RW-14 sampler cases '
                                         'sample, decoded from the reference client motion chunks REA pinned in fixture-keys.json, with each '
                                         'rotation in glTF component order so the runtime sampler replays the client results. --check '
                                         'compares and writes nothing.')


def require(condition, message):
    if not condition:
        raise FormatError(f'{TRACK_SAMPLER_FIXTURE_FOLDER / TRACK_SAMPLER_CASE_TRACKS_FILE_NAME} {message}')


def pinned_fixture_documents(fixture_folder):
    pinned_bytes(fixture_folder / 'manifest.json', TRACK_LAYOUT_MANIFEST_SHA256, 'RW-14 manifest')
    manifest = json.loads((fixture_folder / 'manifest.json').read_bytes())
    require(manifest['files'].get('sampler-cases.json') == SAMPLER_CASES_SHA256 and manifest['files'].get('fixture-keys.json') == FIXTURE_KEYS_SHA256,
            'pins sampler-cases.json and fixture-keys.json that the RW-14 manifest does not list')
    return (json.loads(pinned_bytes(fixture_folder / 'sampler-cases.json', SAMPLER_CASES_SHA256, 'RW-14 sampler cases')),
            json.loads(pinned_bytes(fixture_folder / 'fixture-keys.json', FIXTURE_KEYS_SHA256, 'RW-14 fixture keys')))


def motion_chunk_tracks(client_access, chunk_name, chunk_record):
    package_name = chunk_name.split('.', 1)[0]
    package_path = client_access.require_equal_file(ANIMATION_PACKAGE_PATHS[package_name])
    _, package_data = unwrap(package_path.read_bytes(), package_path.name)
    start, size = chunk_record['decodedOffset'], chunk_record['sizeBytes']
    chunk = package_data[start:start + size]
    require(len(chunk) == size and hashlib.sha256(chunk).hexdigest() == chunk_record['sha256'], f'{chunk_name} chunk differs from the RW-14 pinned sha256')
    track_time = struct.unpack_from('<f', chunk, MOTION_CHUNK_TRACK_TIME_OFFSET)[0]
    require(track_time == chunk_record['trackTime'], f'{chunk_name} TrackTime differs from the RW-14 fixture')
    reader = Reader(chunk, MOTION_CHUNK_HEADER_BYTES)
    for _ in range(reader.count(4096)):
        reader.number('i')
    tracks = [read_track(reader) for _ in range(reader.count(4096))]
    read_track(reader)
    require(reader.position == reader.end and len(tracks) == chunk_record['tracks'], f'{chunk_name} chunk is not consumed into {chunk_record["tracks"]} tracks')
    return track_time, tracks


def case_track_document(sampler_cases, fixture_keys, client_access):
    chunk_names = {f"{case['object']} / {case['sequence']}" for case in sampler_cases['cases']}
    require(chunk_names <= set(fixture_keys), 'needs a sampler case chunk that fixture-keys.json does not pin')
    decoded = {name: motion_chunk_tracks(client_access, name, fixture_keys[name]) for name in sorted(chunk_names)}
    track_rows, case_rows = {}, []
    for case in sampler_cases['cases']:
        name = f"{case['object']} / {case['sequence']}"
        track_time, tracks = decoded[name]
        track = tracks[case['track']]
        require(len(track['rotations']) == case['keyCount'] or len(track['times']) == case['keyCount'], f'{name} track {case["track"]} key count differs')
        key = f"{name} / {case['track']}"
        track_rows.setdefault(key, {'chunk': name, 'track': case['track'], 'trackTime': track_time, 'numFrames': fixture_keys[name]['numFrames'],
                                    'rate': fixture_keys[name]['rate'], 'keyTimes': track['times'],
                                    'rotations': [list(gltf_rotation_from_native(rotation, False)) for rotation in track['rotations']],
                                    'translations': [list(translation) for translation in track['translations']]})
        case_rows.append({'track': key, 'time': case['time'], 'rotation': list(gltf_rotation_from_native(case['quatXYZW'], False)),
                          'translation': case['pos']})
    return {'schemaVersion': 1, 'source': {'delivery': TRACK_LAYOUT_DELIVERY, 'manifestSha256': TRACK_LAYOUT_MANIFEST_SHA256,
                                           'samplerCasesSha256': SAMPLER_CASES_SHA256, 'fixtureKeysSha256': FIXTURE_KEYS_SHA256,
                                           'sampler': sampler_cases['function'], 'tolerance': sampler_cases['tolerance']},
            'rotationOrder': 'glTF (x, z, y, w) of the native (x, y, z, w); translations stay in native units',
            'tracks': [track_rows[key] | {'key': key} for key in sorted(track_rows)], 'cases': case_rows}


def write_track_sampler_case_tracks(project_root, client_access, check):
    fixture_folder = Path(project_root) / TRACK_SAMPLER_FIXTURE_FOLDER
    payload = canonical_json_bytes(case_track_document(*pinned_fixture_documents(fixture_folder), client_access))
    path = fixture_folder / TRACK_SAMPLER_CASE_TRACKS_FILE_NAME
    if check:
        require(path.is_file() and path.read_bytes() == payload, 'differs from its generated bytes; rerun without --check')
        return payload
    replace_file(path, payload)
    return payload


def main(argv=None):
    parser = argparse.ArgumentParser(description=TRACK_SAMPLER_CASE_TRACKS_DESCRIPTION)
    parser.add_argument('--client', type=Path, required=True)
    parser.add_argument('--check', action='store_true')
    arguments = parser.parse_args(argv)
    try:
        payload = write_track_sampler_case_tracks(REPOSITORY_ROOT, require_reference_client(arguments.client), arguments.check)
    except (OSError, ValueError, KeyError) as error:
        print(f'Track sampler case tracks failed: {error}', file=sys.stderr)
        return 1
    print(json.dumps({'bytes': len(payload), 'sha256': sha256_hex(payload)}, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(main())
