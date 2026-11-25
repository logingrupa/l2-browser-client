from pathlib import Path
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

import argparse
import csv
import hashlib
import io
import json
import re

from world.export_day_night_fixtures import DEFAULT_OUTPUT_DIRECTORY, read_pinned_bytes, read_pinned_json, require, require_output_directory_inside_fixtures

DELIVERY = 'rea-in/20261113-roadmap/bsp-player-view-rm42'
DELIVERY_COMMIT = '841e417b956aea840f59fe954cb5f1cc3c079787'
MANIFEST_NAME = 'bsp-player-view-rm42-841e417b-manifest.json'
MANIFEST_SHA256 = '62b9c660e3fb0dba104ecdf7c28247260a8b9126524ec00641448115f40518c7'
REPORT_NAME = 'rm42.json'
REPORT_SHA256 = '3dad3a9fae1973b8fdfb60457526a6c12a4af327f028c619e9baf6342f81b210'
FRAME_NAME = 'wall-frame.json'
FRAME_SHA256 = '706e40fee313f49c8334f9e2b1015116dcb90a4929501fa55bda795acae90297'
SURFACES_NAME = 'wall-surfaces.csv'
FIXTURES_OUTPUT_NAME = 'bsp-player-view-rm42-fixtures.json'
SURFACE_COLUMNS = ['surface', 'rawPolyFlags', 'brush', 'authoredMaterial', 'liveMaterial', 'submittedNodes', 'showGateSkippedNodes', 'otherUnsubmittedNodes']
NODE_OUTCOME_COLUMNS = ('submittedNodes', 'showGateSkippedNodes', 'otherUnsubmittedNodes')


def node_list(text):
    return [int(node) for node in text.split()]


def surface_rows(surfaces_text):
    reader = csv.DictReader(io.StringIO(surfaces_text, newline=''))
    require(reader.fieldnames == SURFACE_COLUMNS, f'the RM-42 {SURFACES_NAME} columns are {reader.fieldnames}, not {SURFACE_COLUMNS}')
    rows = [{'surface': int(row['surface']), 'rawPolyFlags': int(row['rawPolyFlags'], 16), 'brush': row['brush'],
             **{column: node_list(row[column]) for column in NODE_OUTCOME_COLUMNS}} for row in reader]
    nodes = [node for row in rows for column in NODE_OUTCOME_COLUMNS for node in row[column]]
    require(len(nodes) == len(set(nodes)), f'the RM-42 {SURFACES_NAME} lists a node under more than one outcome or surface')
    return rows


def outcome_nodes(rows, column):
    return {node for row in rows for node in row[column]}


def outcome_surfaces(rows, column):
    return {row['surface'] for row in rows if row[column]}


def frame_event_nodes(frame, kind):
    keys = [key for event in frame['events'] if event['kind'] == kind for key in (event['keys'] if kind == 'drawList' else [event['key']])]
    return {frame['nodes'][key]['node'] for key in keys}


def require_frame_matches_surface_rows(frame, rows):
    require(frame['completed'] and frame['errors'] == [] and frame['exit'] == frame['entry'], f'the RM-42 {FRAME_NAME} is not one complete clean frame')
    require(frame_event_nodes(frame, 'drawList') == outcome_nodes(rows, 'submittedNodes'),
            f'the RM-42 {SURFACES_NAME} submitted nodes differ from the {FRAME_NAME} draw lists')
    require(frame_event_nodes(frame, 'showGate') == outcome_nodes(rows, 'showGateSkippedNodes'),
            f'the RM-42 {SURFACES_NAME} show gate nodes differ from the {FRAME_NAME} show gate events')
    require({live['node'] for live in frame['nodes'].values()} == outcome_nodes(rows, 'submittedNodes') | outcome_nodes(rows, 'showGateSkippedNodes')
            | outcome_nodes(rows, 'otherUnsubmittedNodes'), f'the RM-42 {SURFACES_NAME} does not list every node the {FRAME_NAME} visited')


def node_and_surface_counts(rows, column):
    return {'nodes': len(outcome_nodes(rows, column)), 'distinctSurfaces': len(outcome_surfaces(rows, column))}


def require_report_counts_match_surface_rows(frame_report, rows):
    flagged_raw_values = {int(value, 16) for value in frame_report['rawValues']}
    flagged_rows = [row for row in rows if row['rawPolyFlags'] in flagged_raw_values]
    unflagged_rows = [row for row in rows if row['rawPolyFlags'] not in flagged_raw_values]
    expected_counts = (('submitted', rows, 'submittedNodes'), ('flaggedSkipped', flagged_rows, 'showGateSkippedNodes'),
                       ('flaggedSubmitted', flagged_rows, 'submittedNodes'), ('otherShowGateSkips', unflagged_rows, 'showGateSkippedNodes'),
                       ('otherUnsubmitted', rows, 'otherUnsubmittedNodes'))
    for field, counted_rows, column in expected_counts:
        counts = node_and_surface_counts(counted_rows, column)
        require(counts == frame_report[field], f'the RM-42 {SURFACES_NAME} {field} counts {counts} differ from the report {frame_report[field]}')
    require(sum(frame_report['rawValues'].values()) == frame_report['flaggedVisited']['nodes'], 'the RM-42 report raw values do not sum to its flagged nodes')
    require(sum(len(row[column]) for row in rows for column in NODE_OUTCOME_COLUMNS) == frame_report['visited']['nodes'],
            f'the RM-42 {SURFACES_NAME} node total differs from the report visited count')


def surface_of_node(rows):
    surface_by_node = {node: row['surface'] for row in rows for column in NODE_OUTCOME_COLUMNS for node in row[column]}
    require(sorted(surface_by_node) == list(range(len(surface_by_node))), f'the RM-42 {SURFACES_NAME} nodes are not every node index from 0')
    return [surface_by_node[node] for node in range(len(surface_by_node))]


def surfaces_by_raw_poly_flags(rows):
    surfaces = {}
    for row in sorted(rows, key=lambda row: (row['rawPolyFlags'], row['surface'])):
        surfaces.setdefault(f'0x{row["rawPolyFlags"]:08x}', []).append(row['surface'])
    return surfaces


def named_brush_surfaces(frame_report, rows):
    names = sorted(set(re.findall(r'\bBrush\d+\b', ' '.join(frame_report['namedCases']))))
    surfaces = {}
    for name in names:
        brushes = {row['brush'] for row in rows if row['brush'].endswith(f'.{name}')}
        require(len(brushes) == 1, f'the RM-42 {SURFACES_NAME} names {len(brushes)} brushes for the named case {name}, not 1')
        surfaces[brushes.pop()] = sorted(row['surface'] for row in rows if row['brush'].endswith(f'.{name}'))
    return surfaces


def bsp_player_view_fixtures_document(report, frame, rows, file_sha256s):
    require_frame_matches_surface_rows(frame, rows)
    frame_report = report['q2']
    require_report_counts_match_surface_rows(frame_report, rows)
    entry = report['q1']['entry']
    require(entry == frame['entry'] and frame_report['model'] == entry['model'], f'the RM-42 report entry differs from the {FRAME_NAME} entry')
    return {'schemaVersion': 1, 'kind': 'bsp-player-view-rm42-fixtures',
            'source': {'delivery': DELIVERY, 'commit': DELIVERY_COMMIT, 'manifestSha256': MANIFEST_SHA256, 'files': file_sha256s},
            'frame': {'level': entry['level'], 'model': entry['model'], 'eye': entry['eye'], 'rotation': entry['rotation'], 'fov': entry['fov'],
                      'showFlags': int(entry['showFlags'], 16), 'gIsL2NetLogin': entry['gIsL2NetLogin'], 'gIsL2Seamless': entry['gIsL2Seamless']},
            'counts': {field: frame_report[field] for field in ('visited', 'submitted', 'flaggedSkipped', 'otherShowGateSkips', 'otherUnsubmitted')},
            'outcomeNodes': {column: sorted(outcome_nodes(rows, column)) for column in NODE_OUTCOME_COLUMNS},
            'surfaceOfNode': surface_of_node(rows),
            'surfacesByRawPolyFlags': surfaces_by_raw_poly_flags(rows),
            'namedBrushSurfaces': named_brush_surfaces(frame_report, rows)}


def inline_number_lists_json(document):
    text = json.dumps(document, indent=2, ensure_ascii=True)
    return (re.sub(r'\[[-0-9.,\s]+\]', lambda match: json.dumps(json.loads(match.group(0))), text) + '\n').encode('utf-8')


def read_pinned_delivery(delivery_directory):
    directory = Path(delivery_directory)
    manifest = read_pinned_json(directory / MANIFEST_NAME, MANIFEST_SHA256, f'the RM-42 manifest {MANIFEST_NAME}')
    file_sha256s = {row['file']: row['sha256'] for row in manifest['files'] if row['file'] in (REPORT_NAME, FRAME_NAME, SURFACES_NAME)}
    require(manifest['commit'] == DELIVERY_COMMIT and len(file_sha256s) == 3, f'the RM-42 manifest does not pin {REPORT_NAME}, {FRAME_NAME} and {SURFACES_NAME}')
    require((file_sha256s[REPORT_NAME], file_sha256s[FRAME_NAME]) == (REPORT_SHA256, FRAME_SHA256), 'the RM-42 manifest pins another report or frame')
    report = read_pinned_json(directory / REPORT_NAME, REPORT_SHA256, f'the RM-42 {REPORT_NAME}')
    require(report['q2']['inputs']['sha256'] == FRAME_SHA256 and report['sha256'][SURFACES_NAME] == file_sha256s[SURFACES_NAME],
            f'the RM-42 report pins another {FRAME_NAME} or {SURFACES_NAME}')
    frame = read_pinned_json(directory / FRAME_NAME, FRAME_SHA256, f'the RM-42 {FRAME_NAME}')
    surfaces_text = read_pinned_bytes(directory / SURFACES_NAME, file_sha256s[SURFACES_NAME], f'the RM-42 {SURFACES_NAME}').decode('utf-8')
    return report, frame, surface_rows(surfaces_text), dict(sorted(file_sha256s.items()))


def export_bsp_player_view_fixtures(delivery_directory, output_directory=DEFAULT_OUTPUT_DIRECTORY):
    output = require_output_directory_inside_fixtures(output_directory)
    report, frame, rows, file_sha256s = read_pinned_delivery(delivery_directory)
    data = inline_number_lists_json(bsp_player_view_fixtures_document(report, frame, rows, file_sha256s))
    output.mkdir(parents=True, exist_ok=True)
    (output / FIXTURES_OUTPUT_NAME).write_bytes(data)
    return {FIXTURES_OUTPUT_NAME: hashlib.sha256(data).hexdigest()}


def main(arguments):
    parser = argparse.ArgumentParser(description='Write the RM-42 BSP player-view frame outcome of every surface of the captured map into tests/fixtures/environment.')
    parser.add_argument('--delivery-directory', required=True)
    parser.add_argument('--output-directory', default=str(DEFAULT_OUTPUT_DIRECTORY))
    options = parser.parse_args(arguments)
    try:
        written = export_bsp_player_view_fixtures(options.delivery_directory, options.output_directory)
    except (OSError, ValueError, KeyError) as error:
        print(str(error), file=sys.stderr)
        return 1
    print(json.dumps(written, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
