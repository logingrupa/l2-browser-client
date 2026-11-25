from pathlib import Path
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

import argparse
import hashlib
import json
import struct

from world.export_day_night_fixtures import DEFAULT_OUTPUT_DIRECTORY, read_pinned_bytes, read_pinned_json, require, require_output_directory_inside_fixtures

DELIVERY = 'rea-in/20261113-roadmap/shader-two-sided-rm37'
DELIVERY_COMMIT = 'f0901863dc87a8a3ddff26795b23f0bbff8c663e'
MANIFEST_NAME = 'shader-two-sided-rm37-f0901863-manifest.json'
MANIFEST_SHA256 = '4b37d380b5fb36d4782aaa485f4133531c4bdb76433a009cf19e8550ef16fbf2'
VERIFIER_NAME = 'verified-shader-two-sided-rm37.md'
VERIFIER_SHA256 = '6ea4cbeb54fb8e906db319ac0ecff23fa6660e719b2f3c24846c307b7ab6073a'
DELIVERY_FILES = ('base-cull.json', 'mixed-mesh.json', 'mixed-replay.json', 'replay.json')
FIXTURES_OUTPUT_NAME = 'static-mesh-cull-rm37-fixtures.json'
DISTANCE_THRESHOLD_ROLE = 'Distance squared threshold in read-only data'
EXPECTED_CONTROLLED_DRAW_COUNT = 38
EXPECTED_ACTUAL_MESH_DRAW_COUNT = 10


def determinant_cases(base_cull):
    rows = base_cull['sceneActorState']['determinantReplay']['cases']
    return [{'sceneDeterminant': row['sceneDeterminant'], 'actorDeterminant': row['actorDeterminant'], 'direct3dCull': row['mappedD3DCULL']} for row in rows]


def distance_threshold(base_cull):
    rows = [row for row in base_cull['nativeRanges'] if row['role'] == DISTANCE_THRESHOLD_ROLE]
    require(len(rows) == 1, f'the RM-37 engine evidence lists {len(rows)} distance thresholds, not 1')
    return {'va': rows[0]['va'], 'bytesHex': rows[0]['hex'], 'value': struct.unpack('<f', bytes.fromhex(rows[0]['hex']))[0]}


def section_order_cases(base_cull):
    return [{'case': row['case'], 'materialExportBySection': row['materialExportBySection'], 'center': row['center'], 'camera': row['camera'],
             'dispatchOrder': row['dispatchOrder']} for row in base_cull['sections']['cases']]


def section_material(section):
    material, effective = section['material'], section['material']['effective']
    row = {'slot': section['index'], 'materialExport': material['export'], 'material': material['name'], 'class': material['class'],
           'triangleCount': section['nativeRow']['triangleCount'], 'requiresSorting': effective['requiresSorting']}
    if material['class'] == 'Engine.Shader':
        return {**row, 'twoSided': effective['TwoSided']['value'], 'treatAsTwoSided': effective['TreatAsTwoSided'], 'outputBlending': effective['OutputBlending'],
                'hasOpacity': material['opacity'] is not None}
    return {**row, 'twoSided': effective['bTwoSided']['value'], 'alphaTexture': effective['bAlphaTexture']['value']}


def actual_mesh(mixed_mesh, mixed_replay):
    fixture = mixed_replay['fixtures'][0]
    require(len(mixed_replay['fixtures']) == 1 and fixture['actorExport'] == mixed_mesh['actor']['export'], 'the RM-37 mixed replay names another actor')
    replays = [{'actorDirect3dCull': replay['rows'][0]['savedCullAtDrawEntry'],
                'draws': [{'slot': row['slot'], 'direct3dCull': row['atComDrawIndexedPrimitive']} for row in replay['rows']]} for replay in fixture['replays']]
    require(sum(len(replay['draws']) for replay in replays) == EXPECTED_ACTUAL_MESH_DRAW_COUNT, 'the RM-37 mixed replay does not hold ten draws')
    return {'actor': fixture['actor'], 'actorExport': fixture['actorExport'], 'mesh': fixture['mesh'], 'meshExport': fixture['meshExport'],
            'sections': [section_material(section) for section in mixed_mesh['sections']], 'replays': replays}


def controlled_sequences(replay):
    sequences = [{'sequence': case['sequence'], 'draws': [{'flags': draw['flags']['u32'], 'actorDirect3dCull': draw['actorBaselineD3DCull'],
                                                           'startsActor': draw['setActorBaseline'], 'direct3dCull': draw['atComDrawIndexedPrimitive']}
                                                          for draw in case['draws']]} for case in replay['cases']]
    require(sum(len(sequence['draws']) for sequence in sequences) == EXPECTED_CONTROLLED_DRAW_COUNT, 'the RM-37 controlled replay does not hold 38 draws')
    return sequences


def static_mesh_cull_fixtures_document(reports, file_sha256s):
    return {'schemaVersion': 1, 'kind': 'static-mesh-cull-rm37-fixtures',
            'source': {'delivery': DELIVERY, 'commit': DELIVERY_COMMIT, 'manifestSha256': MANIFEST_SHA256, 'verifier': VERIFIER_NAME, 'verifierSha256': VERIFIER_SHA256,
                       'files': file_sha256s},
            'determinantCases': determinant_cases(reports['base-cull.json']),
            'distanceThreshold': distance_threshold(reports['base-cull.json']),
            'sectionOrderCases': section_order_cases(reports['base-cull.json']),
            'actualMesh': actual_mesh(reports['mixed-mesh.json'], reports['mixed-replay.json']),
            'controlledSequences': controlled_sequences(reports['replay.json'])}


def export_static_mesh_cull_fixtures(delivery_directory, verifier_path, output_directory=DEFAULT_OUTPUT_DIRECTORY):
    output = require_output_directory_inside_fixtures(output_directory)
    manifest = read_pinned_json(Path(delivery_directory) / MANIFEST_NAME, MANIFEST_SHA256, 'the RM-37 manifest')
    read_pinned_bytes(verifier_path, VERIFIER_SHA256, 'the RM-37 verifier note')
    file_sha256s = {row['file']: row['sha256'] for row in manifest['files'] if row['file'] in DELIVERY_FILES}
    require(manifest['commit'] == DELIVERY_COMMIT and sorted(file_sha256s) == sorted(DELIVERY_FILES), 'the RM-37 manifest does not pin the four evidence files')
    reports = {name: read_pinned_json(Path(delivery_directory) / name, file_sha256s[name], f'the RM-37 {name}') for name in DELIVERY_FILES}
    data = (json.dumps(static_mesh_cull_fixtures_document(reports, file_sha256s), indent=2, ensure_ascii=True) + '\n').encode('utf-8')
    output.mkdir(parents=True, exist_ok=True)
    (output / FIXTURES_OUTPUT_NAME).write_bytes(data)
    return {FIXTURES_OUTPUT_NAME: hashlib.sha256(data).hexdigest()}


def main(arguments):
    parser = argparse.ArgumentParser(description='Write the RM-37 static mesh actor and section cull fixtures into tests/fixtures/environment.')
    parser.add_argument('--delivery-directory', required=True)
    parser.add_argument('--verifier', required=True)
    parser.add_argument('--output-directory', default=str(DEFAULT_OUTPUT_DIRECTORY))
    options = parser.parse_args(arguments)
    try:
        written = export_static_mesh_cull_fixtures(options.delivery_directory, options.verifier, options.output_directory)
    except (OSError, ValueError, KeyError) as error:
        print(str(error), file=sys.stderr)
        return 1
    print(json.dumps(written, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
