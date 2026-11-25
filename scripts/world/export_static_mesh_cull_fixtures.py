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
LIVE_DELIVERY_COMMIT = '6216deadd69f1aea3a836a5b1f367c7b10d29366'
LIVE_MANIFEST_NAME = 'shader-two-sided-rm37-6216dead-manifest.json'
LIVE_MANIFEST_SHA256 = '52a9fb26ca08cbe7d4eaf7144183230a1c869f764b04953875674dfa4c11c1e9'
LIVE_DELIVERY_FILES = ('live-capture.json', 'material-fixture.json')
CULL_MODE_RENDER_STATE = 22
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


def live_draw(draw):
    render_state, interface_state, section = draw['d3dGetRenderState22'], draw['renderInterfaceState'], draw['sectionContext']
    require(render_state['stateId'] == CULL_MODE_RENDER_STATE and render_state['hresult'] == 0, f'the RM-37 live draw {draw["drawIndex"]} has no read of render state 22')
    require(interface_state['numPasses'] == 1 and len(draw['material']['chain']) == 1, f'the RM-37 live draw {draw["drawIndex"]} is not one bare Shader pass')
    require(section['actorName'] == draw['actorContext']['actorName'] and section['submittedMaterialName'] == draw['material']['name'],
            f'the RM-37 live draw {draw["drawIndex"]} names another actor or material in its section')
    return {'drawIndex': draw['drawIndex'], 'actor': section['actorName'], 'target': draw['matchesTargetActor'],
            'actorDeterminant': draw['actorContext']['localToWorldDet3x3'], 'mesh': section['renderedMeshName'], 'section': section['sectionIndex'],
            'direct3dCull': render_state['value'], 'savedCull': interface_state['savedCullModeAt194'], 'passTwoSided': interface_state['pass0TwoSidedAt18']}


def live_material(draws, material_fixture):
    shaders = {draw['material']['name']: draw['material']['chain'][0] for draw in draws}
    bare_shader = material_fixture['bareShader']
    require(len(shaders) == 1 and bare_shader['name'] in shaders and bare_shader['class'] == 'Engine.Shader',
            'the RM-37 live draws do not all submit the bare Shader of the material fixture')
    shader = shaders[bare_shader['name']]
    require(shader['treatAsTwoSided'] == bare_shader['treatAsTwoSided'], 'the RM-37 live Shader flags disagree with its authored TreatAsTwoSided')
    return {'materialExport': bare_shader['export'], 'material': bare_shader['name'], 'class': bare_shader['class'], 'twoSided': shader['twoSided'],
            'treatAsTwoSided': shader['treatAsTwoSided'], 'outputBlending': shader['outputBlending'], 'hasOpacity': shader['opacity'] is not None}


def live_capture(capture, material_fixture, file_sha256s):
    require(capture['status'] == 'captured' and capture['errors'] == [] and len(capture['attempts']) == 1, 'the RM-37 live capture is not one clean attempt')
    attempt = capture['attempts'][0]
    require(len(capture['targetDraws']) == attempt['targetDrawsInFrame'], 'the RM-37 live capture does not hold every target draw of its frame')
    draws = [live_draw(draw) for draw in capture['targetDraws']]
    targets = [draw for draw in draws if draw['target']]
    require(len(targets) == 1, f'the RM-37 live capture marks {len(targets)} target actor draws, not 1')
    require((targets[0]['actor'], targets[0]['mesh'], targets[0]['section'])
            == (material_fixture['placement']['name'], material_fixture['lodMesh']['name'], material_fixture['lodMesh']['sectionIndex']),
            'the RM-37 live target draw is not the material fixture placement, LOD mesh and section')
    return {'source': {'delivery': DELIVERY, 'commit': LIVE_DELIVERY_COMMIT, 'manifestSha256': LIVE_MANIFEST_SHA256, 'files': file_sha256s},
            'level': attempt['scene']['level'], 'sceneDeterminant': attempt['scene']['determinantAt1b8'],
            'material': live_material(capture['targetDraws'], material_fixture), 'draws': draws}


def static_mesh_cull_fixtures_document(reports, file_sha256s, live_reports, live_file_sha256s):
    return {'schemaVersion': 1, 'kind': 'static-mesh-cull-rm37-fixtures',
            'source': {'delivery': DELIVERY, 'commit': DELIVERY_COMMIT, 'manifestSha256': MANIFEST_SHA256, 'verifier': VERIFIER_NAME, 'verifierSha256': VERIFIER_SHA256,
                       'files': file_sha256s},
            'determinantCases': determinant_cases(reports['base-cull.json']),
            'distanceThreshold': distance_threshold(reports['base-cull.json']),
            'sectionOrderCases': section_order_cases(reports['base-cull.json']),
            'actualMesh': actual_mesh(reports['mixed-mesh.json'], reports['mixed-replay.json']),
            'controlledSequences': controlled_sequences(reports['replay.json']),
            'liveCapture': live_capture(live_reports['live-capture.json'], live_reports['material-fixture.json'], live_file_sha256s)}


def read_pinned_delivery(delivery_directory, manifest_name, manifest_sha256, commit, file_names):
    manifest = read_pinned_json(Path(delivery_directory) / manifest_name, manifest_sha256, f'the RM-37 manifest {manifest_name}')
    file_sha256s = {row['file']: row['sha256'] for row in manifest['files'] if row['file'] in file_names}
    require(manifest['commit'] == commit and sorted(file_sha256s) == sorted(file_names), f'the RM-37 manifest {manifest_name} does not pin {", ".join(file_names)}')
    reports = {name: read_pinned_json(Path(delivery_directory) / name, file_sha256s[name], f'the RM-37 {name}') for name in file_names}
    return reports, file_sha256s


def export_static_mesh_cull_fixtures(delivery_directory, verifier_path, output_directory=DEFAULT_OUTPUT_DIRECTORY):
    output = require_output_directory_inside_fixtures(output_directory)
    read_pinned_bytes(verifier_path, VERIFIER_SHA256, 'the RM-37 verifier note')
    reports, file_sha256s = read_pinned_delivery(delivery_directory, MANIFEST_NAME, MANIFEST_SHA256, DELIVERY_COMMIT, DELIVERY_FILES)
    live_reports, live_file_sha256s = read_pinned_delivery(delivery_directory, LIVE_MANIFEST_NAME, LIVE_MANIFEST_SHA256, LIVE_DELIVERY_COMMIT, LIVE_DELIVERY_FILES)
    document = static_mesh_cull_fixtures_document(reports, file_sha256s, live_reports, live_file_sha256s)
    data = (json.dumps(document, indent=2, ensure_ascii=True) + '\n').encode('utf-8')
    output.mkdir(parents=True, exist_ok=True)
    (output / FIXTURES_OUTPUT_NAME).write_bytes(data)
    return {FIXTURES_OUTPUT_NAME: hashlib.sha256(data).hexdigest()}


def main(arguments):
    parser = argparse.ArgumentParser(description='Write the RM-37 static mesh actor and section cull fixtures and their live capture into tests/fixtures/environment.')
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
