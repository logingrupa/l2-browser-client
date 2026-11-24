from pathlib import Path
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

import argparse
import hashlib
import json

from world.export_day_night_fixtures import (DAY_NIGHT_REPORT_SHA256, DEFAULT_OUTPUT_DIRECTORY, read_pinned_bytes, read_pinned_json, require,
                                             require_output_directory_inside_fixtures, rows_per_line_json)

BSP_CULL_REPORT_SHA256 = '7dbad8c76576e0c5a7bbfd3e24e0da56f6c6ec21b8e3bc13221ad5c4a57cd2d6'
BSP_CULL_MANIFEST_SHA256 = '104479159c4d7ccce8f1ef0696f737e1635b466b8816745e9096a9d386dd2f88'
RM21_LIVE_PASSES_SHA256 = '2bf7bb4dc1475493219451cef5e36f071a373ad8768958c7d3654427c8dda274'
DB18_WALL_SHOT_STATE_SHA256 = '5cc251381dafcaaf23ccbb050ef88c26e6a845651525f3183b31cae89080dc1d'
FIXTURES_OUTPUT_NAME = 'bsp-cull-rm31-fixtures.json'
WRAPPER_MATERIAL_NAME = 'Transient.ColorModifier0'
WRAPPER_DRAW_KIND = 'draw'
BYTE_MAXIMUM = 255
EXPECTED_FIXTURE_SET_NAMES = ('engine-determinant-cull-branch', 'd3d-setcullmode', 'd3d-applymaterialpass-cull', 'd3d-0x1000f210-colormod-stage')
EXPECTED_SKY_DRAW_COUNT = 679
SECTION_POLY_FLAGS_MASK_INSTRUCTION = {'va': '0x105ee914', 'opcodeHex': '81e1', 'mnemonic': 'and ecx, '}
DRAW_CULL_NONE_FLAGS_INSTRUCTION = {'va': '0x1066acb6', 'opcodeHex': 'f74024', 'mnemonic': 'test dword ptr [eax + 0x24], '}
BSP_AMBIENT_CONSUMER = 'BSPAmbient'
BSP_AMBIENT_ENVIRONMENT_TYPE = 0
SKY_DRAW_FIELDS = ('drawIndex', 'material', 'section', 'surfaceIndices', 'sectionPolyFlagsMaskedHex', 'sectionTriggersCMNone', 'passTwoSided',
                   'passTFactorHex', 'derivedD3DCullMode', 'derivedColorModStageColorOp')


def function_instruction(report, va):
    rows = [row for function in report.get('functions', []) for row in function.get('instructions', []) if row.get('va') == va]
    require(len(rows) == 1, f'the RM-31 report lists {len(rows)} instructions at {va}, not 1')
    return rows[0]


def immediate_operand(report, instruction):
    row = function_instruction(report, instruction['va'])
    code = bytes.fromhex(row['bytesHex'])
    opcode = bytes.fromhex(instruction['opcodeHex'])
    require(code.startswith(opcode) and len(code) == len(opcode) + 4, f'the instruction at {instruction["va"]} is not {instruction["mnemonic"]}imm32')
    value = int.from_bytes(code[len(opcode):], 'little')
    require(row['disasm'] == f'{instruction["mnemonic"]}{value:#x}', f'the instruction at {instruction["va"]} disassembles as {row["disasm"]}')
    return {'va': instruction['va'], 'bytesHex': row['bytesHex'], 'value': value}


def modulate2x_image_default(report):
    constant = report['colorModifierStage']['summary']['globalModulate2XConstant']
    value = int.from_bytes(bytes.fromhex(constant['bytesHex']), 'little')
    require(value == constant['decodedValues']['u32'], 'the RM-31 DAT_1011c578 bytes disagree with their decoded value')
    return {'va': constant['va'], 'fileSha256': constant['fileSha256'], 'byteOffset': constant['byteOffset'], 'value': value}


def fixture_sets(report):
    sets = report.get('fixtures')
    require([fixture_set.get('name') for fixture_set in sets] == list(EXPECTED_FIXTURE_SET_NAMES), 'the RM-31 report fixture sets differ from the four expected')
    require(all(case.get('referenceMatches') is True for fixture_set in sets for case in fixture_set['cases']), 'an RM-31 fixture case does not match its reference')
    return [{'name': fixture_set['name'], 'cases': fixture_set['cases']} for fixture_set in sets]


def sky_draw_rows(report):
    rows = report['cullMode']['skyDraws20_21']
    require(len(rows) == EXPECTED_SKY_DRAW_COUNT and [row['drawIndex'] for row in rows] == list(range(EXPECTED_SKY_DRAW_COUNT)),
            f'the RM-31 report must list the {EXPECTED_SKY_DRAW_COUNT} sky draws in order')
    return [{field: row[field] for field in SKY_DRAW_FIELDS} for row in rows]


def material_rows(draws):
    materials = {}
    for draw in draws:
        pair = (draw['passTwoSided'], draw['passTFactorHex'])
        require(materials.setdefault(draw['material'], pair) == pair, f'{draw["material"]} draws with two pass TwoSided or TFACTOR values')
    return [{'material': material, 'passTwoSided': two_sided, 'passTFactorHex': factor} for material, (two_sided, factor) in materials.items()]


def bsp_ambient_rows(day_night_report):
    rows = [row for row in day_night_report.get('fixtures', [])
            if row.get('consumer') == BSP_AMBIENT_CONSUMER and row.get('environmentType') == BSP_AMBIENT_ENVIRONMENT_TYPE]
    require(rows, 'the DB-4 report holds no timeenv0 BSPAmbient rows')
    return [{'hour': row['hour'], 'value': row['value'], 'nativeFunction': row['nativeFunction']} for row in rows]


def wrapper_live_colour(live_passes_bytes):
    rows = [json.loads(line) for line in live_passes_bytes.decode('utf-8').splitlines() if line.strip()]
    colours = [row['material']['chain'][0]['colorBGRA'] for row in rows
               if row.get('kind') == WRAPPER_DRAW_KIND and row.get('material', {}).get('name') == WRAPPER_MATERIAL_NAME]
    require(colours, f'the RM-21 live passes hold no {WRAPPER_MATERIAL_NAME} draw')
    first = colours[0]
    require(len(first) == 4 and all(isinstance(channel, int) and 0 <= channel <= BYTE_MAXIMUM for channel in first),
            f'the RM-21 {WRAPPER_MATERIAL_NAME} colour {first} is not four BGRA bytes')
    require(all(colour == first for colour in colours), f'the RM-21 {WRAPPER_MATERIAL_NAME} draws carry more than one colour')
    return {'material': WRAPPER_MATERIAL_NAME, 'draws': len(colours), 'colourBgra': first, 'liveCapture': 'RM-21 live/passes-r6.jsonl',
            'liveCaptureSha256': RM21_LIVE_PASSES_SHA256}


def db18_wall_shot(shot_state):
    camera = shot_state['camera']
    require(len(camera['eye']) == 3 and len(camera['rotation']) == 3 and camera['controlled'] is True,
            'the DB-18 wall shot state holds no controlled camera eye and rotation')
    return {'eye': camera['eye'], 'rotation': camera['rotation'], 'fovDegrees': camera['fov'], 'hour': shot_state['environment']['hour'],
            'zoneIndex': shot_state['zoneIndex'], 'state': 'DB-18 attempt2/wall-capture-state-nearest.json', 'stateSha256': DB18_WALL_SHOT_STATE_SHA256}


def bsp_cull_fixtures_document(report, day_night_report, live_passes_bytes, shot_state):
    summary = report['cullMode']['summary']
    draws = sky_draw_rows(report)
    return {'schemaVersion': 1, 'kind': 'bsp-cull-rm31-fixtures',
            'source': {'report': 'bsp-cull-and-colormod.json', 'reportSha256': BSP_CULL_REPORT_SHA256, 'manifestSha256': BSP_CULL_MANIFEST_SHA256,
                       'dayNightReportSha256': DAY_NIGHT_REPORT_SHA256, 'rm21LivePassesSha256': RM21_LIVE_PASSES_SHA256,
                       'db18WallShotStateSha256': DB18_WALL_SHOT_STATE_SHA256},
            'sectionPolyFlagsMask': immediate_operand(report, SECTION_POLY_FLAGS_MASK_INSTRUCTION),
            'drawCullNoneFlags': immediate_operand(report, DRAW_CULL_NONE_FLAGS_INSTRUCTION),
            'modulate2xImageDefault': modulate2x_image_default(report),
            'colourModifierStageStates': report['colorModifierStage']['summary']['stageStates'],
            'skySceneDeterminant': summary['sky20_21NorthBreakdown']['skySceneDeterminantLiveRM24'],
            'skyCullCounts': {'none': summary['sky20_21NorthBreakdown']['d3dCullNoneCount'], 'clockwise': summary['sky20_21NorthBreakdown']['d3dCullCwCount'],
                              'clockwiseDrawIndices': summary['sky20_21NorthBreakdown']['d3dCullCwDrawIndices']},
            'worldFlagDistribution': {'map': summary['worldBsp20_21Summary']['map'], 'surfaceCount': summary['worldBsp20_21Summary']['surfaceCount'],
                                      'rows': summary['worldBsp20_21Summary']['flagDistribution']},
            'materials': material_rows(draws),
            'bspAmbientTimeenv0': bsp_ambient_rows(day_night_report),
            'wrapperLiveColour': wrapper_live_colour(live_passes_bytes),
            'db18WallShot': db18_wall_shot(shot_state),
            'fixtureSets': fixture_sets(report),
            'draws': draws}


def export_bsp_cull_fixtures(report_path, manifest_path, day_night_report_path, live_passes_path, wall_shot_state_path, output_directory=DEFAULT_OUTPUT_DIRECTORY):
    output = require_output_directory_inside_fixtures(output_directory)
    report = read_pinned_json(report_path, BSP_CULL_REPORT_SHA256, 'the RM-31 report')
    read_pinned_json(manifest_path, BSP_CULL_MANIFEST_SHA256, 'the RM-31 manifest')
    day_night_report = read_pinned_json(day_night_report_path, DAY_NIGHT_REPORT_SHA256, 'the DB-4 report')
    live_passes_bytes = read_pinned_bytes(live_passes_path, RM21_LIVE_PASSES_SHA256, 'the RM-21 live passes r6')
    shot_state = read_pinned_json(wall_shot_state_path, DB18_WALL_SHOT_STATE_SHA256, 'the DB-18 wall shot state')
    data = rows_per_line_json(bsp_cull_fixtures_document(report, day_night_report, live_passes_bytes, shot_state), 'draws')
    output.mkdir(parents=True, exist_ok=True)
    (output / FIXTURES_OUTPUT_NAME).write_bytes(data)
    return {FIXTURES_OUTPUT_NAME: hashlib.sha256(data).hexdigest()}


def main(arguments):
    parser = argparse.ArgumentParser(description='Write the RM-31 BSP cull and ColorModifier stage fixtures into tests/fixtures/environment.')
    parser.add_argument('--report', required=True)
    parser.add_argument('--manifest', required=True)
    parser.add_argument('--day-night-report', required=True)
    parser.add_argument('--rm21-live-passes', required=True)
    parser.add_argument('--db18-wall-shot-state', required=True)
    parser.add_argument('--output-directory', default=str(DEFAULT_OUTPUT_DIRECTORY))
    options = parser.parse_args(arguments)
    try:
        written = export_bsp_cull_fixtures(options.report, options.manifest, options.day_night_report, options.rm21_live_passes, options.db18_wall_shot_state,
                                           options.output_directory)
    except (OSError, ValueError, KeyError) as error:
        print(str(error), file=sys.stderr)
        return 1
    print(json.dumps(written, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
