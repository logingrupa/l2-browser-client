from pathlib import Path
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

import argparse
import hashlib
import json
import re

from world.export_day_night_fixtures import (DEFAULT_OUTPUT_DIRECTORY, read_pinned_bytes, read_pinned_json, require, require_output_directory_inside_fixtures,
                                             rows_per_line_json)

BSP_SUN_PASS_REPORT_SHA256 = 'd3e13f097bc73a8304d2a5b79a57b66b6e0d1218a095cbecd7e021f8f032cab7'
BSP_SUN_PASS_MANIFEST_SHA256 = 'a681879aa914d767bd07227d7aeafe9fb753d693394511441787990e5afec26b'
BSP_SUN_PASS_VERIFIER_SHA256 = '8ab2d3b6a52eb99cd01f07381132b941f42e576585e98b30a8bd1a88d6aceff1'
FIXTURES_OUTPUT_NAME = 'bsp-sun-pass-rm33-fixtures.json'
WRAPPER_MATERIAL_NAME = 'Transient.ColorModifier0'
WRAPPER_ALPHA_INSTRUCTION = {'va': '0x1066aa9d', 'bytesPrefixHex': 'c6455f', 'mnemonic': 'mov byte ptr [ebp + 0x5f], '}
ENVIRONMENT_TYPE_FILES = ('TimeEnv0', 'TimeEnv1', 'TimeEnv2', 'TimeEnv3')
EXPECTED_CLAMP_EXAMPLE_COUNT = 3
EXPECTED_SHADER_FLAG_COUNT = 7
TRIANGLE_FAN_SHARED_VERTICES = 2
INDICES_PER_TRIANGLE = 3
MIXED_SECTIONS_SENTENCE = re.compile(r'The mixed sections are (\d+), (\d+) and (\d+)\.')


def wrapper_alpha(report):
    rows = [row for function in report['functions']['Engine.dll'].values() for row in function['instructions'] if row['va'] == WRAPPER_ALPHA_INSTRUCTION['va']]
    require(len(rows) == 1, f'the RM-33 report lists {len(rows)} instructions at {WRAPPER_ALPHA_INSTRUCTION["va"]}, not 1')
    code = bytes.fromhex(rows[0]['bytesHex'])
    prefix = bytes.fromhex(WRAPPER_ALPHA_INSTRUCTION['bytesPrefixHex'])
    require(code.startswith(prefix) and len(code) == len(prefix) + 1, f'the instruction at {WRAPPER_ALPHA_INSTRUCTION["va"]} is not a byte store to +0x5f')
    value = code[-1]
    require(rows[0]['disasm'] == f'{WRAPPER_ALPHA_INSTRUCTION["mnemonic"]}{value:#x}', f'the instruction at {WRAPPER_ALPHA_INSTRUCTION["va"]} disassembles as {rows[0]["disasm"]}')
    return {'va': WRAPPER_ALPHA_INSTRUCTION['va'], 'bytesHex': rows[0]['bytesHex'], 'value': value}


def clamp_examples(report):
    rows = report['partA_worldBspPassStages']['nativeUnicornResults']['clampingAndOrderExamples']
    require(len(rows) == EXPECTED_CLAMP_EXAMPLE_COUNT, f'the RM-33 report lists {len(rows)} clamp examples, not {EXPECTED_CLAMP_EXAMPLE_COUNT}')
    return [{'case': row['case'], 'baseRgb': row['baseRgb'], 'lightmapRgb': row['lightmapRgb'], 'bspAmbientRgb': row['bspAmbientRgb255'],
             'afterLightmapStage': row['stage1AfterLightmapClamped'], 'afterColourModifierStage': row['stage2TrueD3D9Clamped']} for row in rows]


def shader_flag_bits(report):
    rows = report['partD_shaderBit0x10']['allFieldsAtOffset0x59c']
    require(len(rows) == EXPECTED_SHADER_FLAG_COUNT and len({row['offsetHex'] for row in rows}) == 1,
            f'the RM-33 report must list {EXPECTED_SHADER_FLAG_COUNT} Shader flags at one offset')
    bits = [{'field': row['leafName'], 'mask': int(row['bitmaskHex'], 16), 'bitIndex': row['bitIndex'], 'exportIndex': row['exportIndex1Based']} for row in rows]
    require(all(bit['mask'] == 1 << bit['bitIndex'] for bit in bits), 'an RM-33 Shader flag mask disagrees with its bit index')
    return bits


def bsp_ambient_row(row, scenario):
    rgb = [row['R'], row['G'], row['B']]
    require(row['tfactorHex'] == '0xff{:02x}{:02x}{:02x}'.format(*rgb), f'the RM-33 {scenario} TFACTOR {row["tfactorHex"]} disagrees with its colour')
    return {'scenario': scenario, 'hour': row['hourInput'], 'oldType': row['oldEnvType'], 'targetType': row['targetEnvType'],
            'oldEndHour': row['oldEnvEndTime_0x1d0'], 'oldWeight': row['oldDelta_0x1d8'], 'targetWeight': row['targetDelta_0x1e0'], 'rgb': rgb,
            'textureFactorHex': row['tfactorHex']}


def bsp_ambient_rows(report):
    fixtures = report['partC_getBSPAmbientColor']['fixtures']
    by_type = fixtures['requestedHoursAllEnvTypes']
    require(list(by_type) == list(ENVIRONMENT_TYPE_FILES), 'the RM-33 report lists other environment types than TimeEnv0..3')
    require(fixtures['requestedHoursTimeEnv0'] == by_type['TimeEnv0'], 'the RM-33 TimeEnv0 requested hours differ between their two lists')
    steady = [bsp_ambient_row(row, f'requested-hour-{name}') for name in ENVIRONMENT_TYPE_FILES for row in by_type[name]]
    interpolating = [bsp_ambient_row(row, 'interpolating-hour-TimeEnv0') for row in fixtures['interpolatingHoursTimeEnv0']]
    transitions = [bsp_ambient_row(row['result'], row['scenario']) for row in fixtures['envTypeTransitions']]
    return [*steady, *interpolating, *transitions]


def installed_sub_light_count(report):
    count = report['partC_getBSPAmbientColor']['installedEnvConfig']['SubLightNum']
    replayed = [row for row in report['partC_getBSPAmbientColor']['installedEnvConfig']['envSetupReplay'] if row['key'] == 'SubLightNum']
    require(len(replayed) == 1 and replayed[0]['value'] == str(count), 'the RM-33 installed SubLightNum is not replayed from Env.int once')
    return count


def section_nodes(section):
    members = sorted((row['decodedValues'] for row in section['membersReplay']), key=lambda member: member['sectionVertexOffset'])
    nodes, first_index = [], 0
    for member in members:
        require(member['nativeRenderSection'] == section['sectionIndex'], f'RM-33 node {member["nodeIndex"]} is outside section {section["sectionIndex"]}')
        triangles = member['numVertices'] - TRIANGLE_FAN_SHARED_VERTICES
        nodes.append({'node': member['nodeIndex'], 'sectionVertexOffset': member['sectionVertexOffset'], 'vertexCount': member['numVertices'],
                      'sunAffect': member['bSunAffect'], 'firstIndex': first_index, 'triangleCount': triangles})
        first_index += triangles * INDICES_PER_TRIANGLE
    require([node['node'] for node in nodes if node['sunAffect']] == section['sunNodeIndices'], 'the RM-33 section 34 sun nodes disagree with their members')
    require([node['node'] for node in nodes if not node['sunAffect']] == section['nonSunNodeIndices'], 'the RM-33 section 34 non-sun nodes disagree with their members')
    return nodes


def native_run(run, nodes_by_first_index):
    draws = []
    for draw in run['drawCalls']:
        wrapped = draw['boundMaterial'] == WRAPPER_MATERIAL_NAME
        require(wrapped == draw['boundColorModifier'], f'the RM-33 {run["scenario"]} draw at {draw["firstIndex"]} names its wrapper twice differently')
        if 'nodeIndex' in draw:
            node = nodes_by_first_index.get(draw['firstIndex'])
            require(node is not None and node['node'] == draw['nodeIndex'] and node['triangleCount'] == draw['numPrimitives'] and node['sunAffect'] == wrapped,
                    f'the RM-33 {run["scenario"]} draw of node {draw["nodeIndex"]} disagrees with the section vertex offsets')
        draws.append({'firstIndex': draw['firstIndex'], 'triangleCount': draw['numPrimitives'], 'wrapped': wrapped, 'slot': draw['boundLightmapSlot'],
                      'node': draw.get('nodeIndex'), 'textureFactorHex': draw['boundColorModifierTFactorHex']})
    require(all(draw['slot'] == run['enableLighting']['selectedSlot'] for draw in draws), f'the RM-33 {run["scenario"]} draws rebind the lightmap')
    return {'scenario': run['scenario'], 'hour': run['hour'], 'nodeCount': run['nodeCount'], 'seenMask': run['scanResult']['seenMask'],
            'perNodePath': run['enteredPerNodePath'], 'slot': run['enableLighting']['selectedSlot'], 'draws': draws}


def section34_document(report):
    results = report['partB_mixedSectionPerNodePath']['nativeUnicornResults']
    section = results['section34']
    nodes = section_nodes(section)
    nodes_by_first_index = {node['firstIndex']: node for node in nodes}
    return {'map': section['map'], 'section': section['sectionIndex'], 'material': section['material']['object'], 'lightmapTexture': section['atlasIndex'],
            'childCount': section['atlasChildCount'], 'nodes': nodes,
            'nativeRuns': [native_run(run, nodes_by_first_index) for run in results['nativeRuns']]}


def mixed_sections(verifier_text):
    matches = MIXED_SECTIONS_SENTENCE.findall(verifier_text)
    require(len(matches) == 1, f'the RM-33 verifier names the mixed sections {len(matches)} times, not once')
    return [int(section) for section in matches[0]]


def bsp_sun_pass_fixtures_document(report, verifier_text):
    return {'schemaVersion': 1, 'kind': 'bsp-sun-pass-rm33-fixtures',
            'source': {'report': 'bsp-sun-pass-stages.json', 'reportSha256': BSP_SUN_PASS_REPORT_SHA256, 'manifestSha256': BSP_SUN_PASS_MANIFEST_SHA256,
                       'verifier': 'verified-bsp-sun-pass-stages.md', 'verifierSha256': BSP_SUN_PASS_VERIFIER_SHA256},
            'wrapperAlpha': wrapper_alpha(report),
            'clampExamples': clamp_examples(report),
            'shaderFlagBits': shader_flag_bits(report),
            'installedSubLightCount': installed_sub_light_count(report),
            'section34': section34_document(report),
            'mixedSections': mixed_sections(verifier_text),
            'bspAmbientRows': bsp_ambient_rows(report)}


def export_bsp_sun_pass_fixtures(report_path, manifest_path, verifier_path, output_directory=DEFAULT_OUTPUT_DIRECTORY):
    output = require_output_directory_inside_fixtures(output_directory)
    report = read_pinned_json(report_path, BSP_SUN_PASS_REPORT_SHA256, 'the RM-33 report')
    read_pinned_json(manifest_path, BSP_SUN_PASS_MANIFEST_SHA256, 'the RM-33 manifest')
    verifier_text = read_pinned_bytes(verifier_path, BSP_SUN_PASS_VERIFIER_SHA256, 'the RM-33 verifier').decode('utf-8')
    data = rows_per_line_json(bsp_sun_pass_fixtures_document(report, verifier_text), 'bspAmbientRows')
    output.mkdir(parents=True, exist_ok=True)
    (output / FIXTURES_OUTPUT_NAME).write_bytes(data)
    return {FIXTURES_OUTPUT_NAME: hashlib.sha256(data).hexdigest()}


def main(arguments):
    parser = argparse.ArgumentParser(description='Write the RM-33 BSP sun pass stage fixtures into tests/fixtures/environment.')
    parser.add_argument('--report', required=True)
    parser.add_argument('--manifest', required=True)
    parser.add_argument('--verifier', required=True)
    parser.add_argument('--output-directory', default=str(DEFAULT_OUTPUT_DIRECTORY))
    options = parser.parse_args(arguments)
    try:
        written = export_bsp_sun_pass_fixtures(options.report, options.manifest, options.verifier, options.output_directory)
    except (OSError, ValueError, KeyError) as error:
        print(str(error), file=sys.stderr)
        return 1
    print(json.dumps(written, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
