from pathlib import Path
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

import argparse
import hashlib
import json

from reference_client_guard import require_reference_client
from world.bsp_leaf_membership import FRONT_SIDE, INDEX_NONE
from world.export_day_night_fixtures import FIXTURES_ROOT, read_pinned_bytes, read_pinned_json, require, require_output_directory_inside_fixtures
from world.level_model import read_level_model
from world.raw_map_step import read_tile_map_lock_record
from world.tile_chunk_plan import read_locked_map_package

DELIVERY = 'rea-in/20261113-roadmap/zone-binding-db8'
DELIVERY_MANIFEST_NAME = 'manifest.json'
DELIVERY_MANIFEST_SHA256 = '60c0633fb8fce34147c5c9b03e3d2ffdf31b79fd078083d0a717d67f104d5eaa'
DELIVERY_ZIP_SHA256 = '45d54c0947bd8ede82db2b88f512de412cd91bef25d76a2dc57d8b9c5f9f151d'
DELIVERY_MANIFEST_FILE_PREFIX = 'zone-binding-db8/'
POINT_REGION_FILE = 'data/point-region-fixtures.json'
POINT_REGION_FUNCTION = 'UModel::PointRegion'
POINT_REGION_FUNCTION_ADDRESS = '0x10746910'
MAP_PACKAGE_SUFFIX = '.unr'
POINT_REGION_GROUPS = {'allActorTests': 129, 'fixtures': 4}
DEFAULT_OUTPUT_DIRECTORY = FIXTURES_ROOT / 'world'
FIXTURES_OUTPUT_NAME = 'point-region-db8-fixtures.json'


def delivery_file_sha256s(delivery_directory):
    manifest = read_pinned_json(Path(delivery_directory) / DELIVERY_MANIFEST_NAME, DELIVERY_MANIFEST_SHA256, 'the DB-8 delivery manifest')
    return {row['file'].removeprefix(DELIVERY_MANIFEST_FILE_PREFIX): row['sha256'] for row in manifest['files']}


def read_pinned_delivery_json(delivery_directory, file_name):
    pins = delivery_file_sha256s(delivery_directory)
    require(file_name in pins, f'the DB-8 delivery manifest pins no {file_name}')
    return read_pinned_json(Path(delivery_directory) / file_name, pins[file_name], f'the DB-8 {file_name}'), pins[file_name]


def delivery_source(file_name, file_sha256):
    return {'delivery': DELIVERY, 'manifestSha256': DELIVERY_MANIFEST_SHA256, 'zipSha256': DELIVERY_ZIP_SHA256, 'file': file_name, 'fileSha256': file_sha256}


def single_value(values, label):
    distinct = set(values)
    require(len(distinct) == 1, f'the DB-8 point region rows hold {len(distinct)} {label} values, not 1')
    return distinct.pop()


def node_record(node_index, node):
    return {'node': node_index, 'plane': list(node.plane), 'front': node.i_front, 'back': node.i_back, 'leaf': list(node.i_leaf), 'zone': list(node.i_zone)}


def require_native_path(model, row, label):
    path = row['path']
    require(path and path[0]['nodeIndex'] == 0, f'{label} does not start its path at node 0')
    for step, following in zip(path, [*path[1:], None]):
        node = model.nodes[step['nodeIndex']]
        child = node.i_front if step['side'] == FRONT_SIDE else node.i_back
        require(child == (INDEX_NONE if following is None else following['nodeIndex']),
                f'{label} steps from node {step["nodeIndex"]} side {step["side"]} to {following and following["nodeIndex"]}, but the package child is {child}')
    last = path[-1]
    last_node = model.nodes[last['nodeIndex']]
    require((last_node.i_leaf[last['side']], last_node.i_zone[last['side']]) == (row['leafIndex'], row['zoneIndex']),
            f'{label} ends at leaf {row["leafIndex"]} zone {row["zoneIndex"]}, which the package node {last["nodeIndex"]} does not hold')


def point_region_rows(point_region, model):
    require(point_region['functionVa'] == POINT_REGION_FUNCTION_ADDRESS and point_region['passed'] is True,
            f'the DB-8 point region file is not a passed {POINT_REGION_FUNCTION_ADDRESS} replay')
    rows = []
    for group, expected_count in POINT_REGION_GROUPS.items():
        group_rows = point_region[group]
        require(len(group_rows) == expected_count, f'the DB-8 {group} holds {len(group_rows)} rows, not {expected_count}')
        for position, row in enumerate(group_rows):
            label = f'the DB-8 {group}[{position}] {row["object"]}'
            require(row['passed'] is True, f'{label} did not pass its replay')
            require_native_path(model, row, label)
            rows.append({'group': group, 'object': row['object'], 'controlWord': row['controlWord'], 'point': row['point'],
                         'leaf': row['leafIndex'], 'zone': row['zoneIndex'], 'path': [step['nodeIndex'] for step in row['path']]})
    return rows


def replayed_map_package(point_region):
    files = [(Path(replay['file'].replace('\\', '/')), replay['fileSha256']) for row in point_region['fixtures'] for replay in row['replay']]
    return single_value(((path.stem, sha256) for path, sha256 in files if path.suffix == MAP_PACKAGE_SUFFIX), 'map package')


def point_region_fixtures_document(point_region, model, tile_id, package_sha256, source):
    rows = point_region_rows(point_region, model)
    node_indices = sorted({node for row in rows for node in row['path']})
    return {'schemaVersion': 1, 'kind': 'point-region-db8-fixtures',
            'source': {**source, 'function': POINT_REGION_FUNCTION, 'functionAddress': POINT_REGION_FUNCTION_ADDRESS,
                       'engineSha256': single_value((row['fileSha256'] for row in point_region['codeReplay']), 'Engine.dll sha256')},
            'package': {'map': tile_id, 'sha256': package_sha256, 'nodeCount': len(model.nodes), 'zoneCount': len(model.zones)},
            'points': [{key: value for key, value in row.items() if key != 'path'} for row in rows],
            'nodes': [node_record(node_index, model.nodes[node_index]) for node_index in node_indices]}


def read_point_region_model(client_root, tile_id, package_sha256):
    lock_record = read_tile_map_lock_record(tile_id)
    require(lock_record['eSha256'] == package_sha256, f'the locked {tile_id} package differs from the one the DB-8 replay read')
    return read_level_model(read_locked_map_package(client_root, tile_id, lock_record)).model


def json_document_bytes(document):
    return (json.dumps(document, indent=1, ensure_ascii=True) + '\n').encode('utf-8')


def export_point_region_fixtures(delivery_directory, delivery_zip, client_root, output_directory=DEFAULT_OUTPUT_DIRECTORY):
    output = require_output_directory_inside_fixtures(output_directory)
    read_pinned_bytes(delivery_zip, DELIVERY_ZIP_SHA256, 'the DB-8 delivery zip')
    point_region, point_region_sha256 = read_pinned_delivery_json(delivery_directory, POINT_REGION_FILE)
    tile_id, package_sha256 = replayed_map_package(point_region)
    model = read_point_region_model(client_root, tile_id, package_sha256)
    source = delivery_source(POINT_REGION_FILE, point_region_sha256)
    data = json_document_bytes(point_region_fixtures_document(point_region, model, tile_id, package_sha256, source))
    output.mkdir(parents=True, exist_ok=True)
    (output / FIXTURES_OUTPUT_NAME).write_bytes(data)
    return {FIXTURES_OUTPUT_NAME: hashlib.sha256(data).hexdigest()}


def main(arguments):
    parser = argparse.ArgumentParser(description='Write the DB-8 UModel::PointRegion fixtures of the replayed map, with the package nodes on every native path, '
                                                 'into tests/fixtures/world.')
    parser.add_argument('--delivery-directory', required=True)
    parser.add_argument('--delivery-zip', required=True)
    parser.add_argument('--client', required=True)
    parser.add_argument('--output-directory', default=str(DEFAULT_OUTPUT_DIRECTORY))
    options = parser.parse_args(arguments)
    try:
        require_reference_client(options.client)
        written = export_point_region_fixtures(options.delivery_directory, options.delivery_zip, options.client, options.output_directory)
    except (OSError, ValueError, KeyError) as error:
        print(f'{type(error).__name__}: {error}', file=sys.stderr)
        return 1
    print(json.dumps(written, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
