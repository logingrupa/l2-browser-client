from pathlib import Path
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

import argparse
import hashlib
import json

from world.export_day_night_fixtures import DEFAULT_OUTPUT_DIRECTORY, read_pinned_json, require, require_output_directory_inside_fixtures, rows_per_line_json

RM32_REPORT_SHA256 = '99e1a359c5247a0cdda40d5ac47949c1ce085d4981810c18fe1eb4bfd221288a'
RM32_MANIFEST_SHA256 = '0a61ca8eb5a816d0b4739595f19c500e9d0e18e24d8f709eb62df388b9f534bf'
RM32_REPORT_FILE = '20261113-roadmap/movable-sun-hardware-lighting.json'
RM32_MANIFEST_FILE = '20261113-roadmap/movable-sun-hardware-lighting-rm32/manifest.json'
FIXTURES_OUTPUT_NAME = 'movable-sun-rm32-fixtures.json'
EXPECTED_HOUR_COUNT = 9
EXPECTED_CLOCK_CASE_COUNT = 5
EXPECTED_GATE_CASE_COUNT = 6
LIVE_CAPTURES = ('live_wall5383_settled', 'live2_wall5383_settled')
RECEIVER_FLAG_PROPERTIES = (('unlitCheck', 'Actor.bUnlitCheck'), ('culledSunlight', 'Actor.bCulledSunlight'))
VELOCITY_PROPERTY = 'Actor.Velocity'
SETUP_FIELDS = (('isClock', 'IsClock'), ('startTimeHours', 'StartTime'), ('timeRatio', 'TimeRatio'), ('slopeSunAngle', 'SlopeSunAngle'),
                ('celestialPhiDegrees', 'PhiDegInitFromCtor'))


def manifest_lists_report(manifest):
    entries = [entry for entry in manifest['files'] if entry['archivePath'] == Path(RM32_REPORT_FILE).name]
    require(manifest.get('question') == 'RM-32' and manifest.get('reportSha256') == RM32_REPORT_SHA256 and len(entries) == 1
            and entries[0]['sha256'] == RM32_REPORT_SHA256, 'the RM-32 manifest does not list the pinned report')


def hour_row(row):
    require(row['tickHour'] == row['colorHour'] and row['slopeFlipGlobal'] == 0, f'RM-32 hour {row["tickHour"]} ticks and colours at different hours or flips the slope')
    return {'hour': row['tickHour'], 'dayPart': row['dayPart'], 'modifier': row['modifierUsed'], 'rotation': row['rotationPitchYawRoll'],
            'directionHex': row['directionHex'], 'dyn38Hex': row['dyn38Hex'], 'dyn48Hex': row['dyn48Hex'], 'getLightColorHex': row['getLightColorType1Hex'],
            'd3dDiffuseOverbrightHex': row['d3dDiffuseOverbrightHex'], 'd3dDiffuseNormalHex': row['d3dDiffuseNormalHex']}


def hour_rows(report):
    fixtures = report['partD_fixtures']
    require(fixtures['controlWord'] == '0x027f', f'RM-32 fixtures ran with control word {fixtures["controlWord"]}')
    rows = [hour_row(row) for row in fixtures['requestedHours20_20'] + fixtures['diagnosticInterpolationHours20_20']]
    require(len(rows) == EXPECTED_HOUR_COUNT, f'RM-32 holds {len(rows)} fixture hours')
    return rows


def clock_cases(report):
    cases = report['partA_movableSunAndEnvTime']['updateNTimeNativeTests']
    require(len(cases) == EXPECTED_CLOCK_CASE_COUNT, f'RM-32 holds {len(cases)} UpdateNTime cases')
    return [{'case': case['case'], 'baseHour': case['baseHour'], 'baseRealSeconds': case['baseQPC'], 'nowRealSeconds': case['nowQPC'], 'timeRatio': case['timeRatio'],
             'hour': case['envTimeDouble'], 'dayPart': case['dayPart']} for case in cases]


def gate_cases(report):
    cases = report['partC_actor0x1d4AndPawnTrace']['unicornGateVerification']
    require(len(cases) == EXPECTED_GATE_CASE_COUNT, f'RM-32 holds {len(cases)} sun gate cases')
    return [{'case': case['case'], 'flagsHex': case['inputs']['actorFlags2e4BeforeHex'], 'velocity': case['inputs']['velocity'],
             'zoneSunAffect': case['inputs']['zoneBSunAffect'], 'traceCalled': case['outputs']['singleLineCheck']['called'],
             'flagsAfterHex': case['outputs']['actorFlags2e4AfterHex'], 'target': case['outputs']['cacheEntryTarget']} for case in cases]


def receiver_layout(report):
    offsets = report['partC_actor0x1d4AndPawnTrace']['relatedOffsetsFromEngineU']
    return {'flagsOffsetHex': offsets['Actor.bUnlitCheck']['offsetHex'], 'velocityOffsetHex': offsets[VELOCITY_PROPERTY]['offsetHex'],
            **{name: offsets[property_name]['maskHex'] for name, property_name in RECEIVER_FLAG_PROPERTIES}}


def live_hours(report):
    comparison = report['partB_rm28TwoRunsDivergence']['canonicalComparison']
    rows = []
    for capture in LIVE_CAPTURES:
        row = comparison[capture]
        require(all(row['unicornBitExactMatch'].values()), f'RM-32 {capture} is not bit-exact in Unicorn')
        rows.append({'run': row['run'], 'token': row['token'], 'loggedHour': row['loggedEnvironment']['hour'], 'hour': row['exactNativeHourMid'],
                     'hourInterval': row['exactNativeHourInterval'], 'rotation': row['capturedRotation'], 'directionHex': row['capturedDirectionHex'],
                     'dyn38Hex': row['capturedDyn38Hex'], 'd3dDiffuseHex': row['capturedD3dDiffuseHex']})
    return rows


def setup_values(report):
    config = report['partA_movableSunAndEnvTime']['envIntConfig']
    return {name: config[key] for name, key in SETUP_FIELDS}


def movable_sun_fixtures_document(report):
    require(report.get('question') == 'RM-32', f'the report answers {report.get("question")}, not RM-32')
    return {'schemaVersion': 1, 'kind': 'movable-sun-rm32-fixtures',
            'source': {'report': {'file': RM32_REPORT_FILE, 'sha256': RM32_REPORT_SHA256}, 'manifest': {'file': RM32_MANIFEST_FILE, 'sha256': RM32_MANIFEST_SHA256}},
            'setup': setup_values(report), 'receiverLayout': receiver_layout(report), 'clockCases': clock_cases(report), 'gateCases': gate_cases(report),
            'liveHours': live_hours(report), 'hours': hour_rows(report)}


def export_movable_sun_fixtures(report_path, manifest_path, output_directory=DEFAULT_OUTPUT_DIRECTORY):
    output = require_output_directory_inside_fixtures(output_directory)
    manifest_lists_report(read_pinned_json(manifest_path, RM32_MANIFEST_SHA256, 'the RM-32 manifest'))
    data = rows_per_line_json(movable_sun_fixtures_document(read_pinned_json(report_path, RM32_REPORT_SHA256, 'the RM-32 report')), 'hours')
    output.mkdir(parents=True, exist_ok=True)
    (output / FIXTURES_OUTPUT_NAME).write_bytes(data)
    return {FIXTURES_OUTPUT_NAME: hashlib.sha256(data).hexdigest()}


def main(arguments):
    parser = argparse.ArgumentParser(description='Write the RM-32 movable sun fixtures into tests/fixtures/environment.')
    parser.add_argument('--report', required=True)
    parser.add_argument('--manifest', required=True)
    parser.add_argument('--output-directory', default=str(DEFAULT_OUTPUT_DIRECTORY))
    options = parser.parse_args(arguments)
    try:
        written = export_movable_sun_fixtures(options.report, options.manifest, options.output_directory)
    except (OSError, ValueError) as error:
        print(str(error), file=sys.stderr)
        return 1
    print(json.dumps(written, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
