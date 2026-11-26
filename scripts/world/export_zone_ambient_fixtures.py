from pathlib import Path
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

import argparse
import hashlib
import json

from world.export_day_night_fixtures import is_number, read_pinned_bytes, require, require_output_directory_inside_fixtures
from world.export_point_region_fixtures import (DEFAULT_OUTPUT_DIRECTORY, DELIVERY_ZIP_SHA256, delivery_source, json_document_bytes,
                                                read_pinned_delivery_json)

ZONE_AMBIENT_FILE = 'fields/ambient-native-fixtures.json'
LIGHTMAP_AMBIENT_FUNCTION_ADDRESS = '0x10675390'
ZONE_ACTOR_FUNCTION = 'ULevel::GetZoneActor'
ZONE_ACTOR_FUNCTION_ADDRESS = '0x10377910'
EXPECTED_ZONE_AMBIENT_ROW_COUNT = 6
FIXTURES_OUTPUT_NAME = 'zone-ambient-db8-fixtures.json'


def zone_ambient_row(row, position):
    label = f'the DB-8 ambient fixture {position}'
    require(all(type(row[field]) is int for field in ('hue', 'saturation', 'brightness')) and isinstance(row['controlWord'], str),
            f'{label} needs integer hue, saturation and brightness and a control word')
    require(len(row['AmbientVector']) == 3 and all(is_number(component) for component in row['AmbientVector']), f'{label} needs a three-component AmbientVector')
    require(len(row['bspBaseBGRA']) == 4 and all(type(byte) is int and 0 <= byte <= 255 for byte in row['bspBaseBGRA']), f'{label} needs four BSP base bytes')
    return {'hue': row['hue'], 'saturation': row['saturation'], 'brightness': row['brightness'], 'controlWord': row['controlWord'],
            'ambientVector': row['AmbientVector'], 'bspBaseBgra': row['bspBaseBGRA']}


def zone_ambient_fixtures_document(zone_ambient, source):
    rows = [zone_ambient_row(row, position) for position, row in enumerate(zone_ambient['fixtures'])]
    require(len(rows) == EXPECTED_ZONE_AMBIENT_ROW_COUNT, f'the DB-8 ambient file holds {len(rows)} fixtures, not {EXPECTED_ZONE_AMBIENT_ROW_COUNT}')
    return {'schemaVersion': 1, 'kind': 'zone-ambient-db8-fixtures',
            'source': {**source, 'lightmapAmbientFunctionAddress': LIGHTMAP_AMBIENT_FUNCTION_ADDRESS, 'zoneActorFunction': ZONE_ACTOR_FUNCTION,
                       'zoneActorFunctionAddress': ZONE_ACTOR_FUNCTION_ADDRESS},
            'fixtures': rows}


def export_zone_ambient_fixtures(delivery_directory, delivery_zip, output_directory=DEFAULT_OUTPUT_DIRECTORY):
    output = require_output_directory_inside_fixtures(output_directory)
    read_pinned_bytes(delivery_zip, DELIVERY_ZIP_SHA256, 'the DB-8 delivery zip')
    zone_ambient, zone_ambient_sha256 = read_pinned_delivery_json(delivery_directory, ZONE_AMBIENT_FILE)
    data = json_document_bytes(zone_ambient_fixtures_document(zone_ambient, delivery_source(ZONE_AMBIENT_FILE, zone_ambient_sha256)))
    output.mkdir(parents=True, exist_ok=True)
    (output / FIXTURES_OUTPUT_NAME).write_bytes(data)
    return {FIXTURES_OUTPUT_NAME: hashlib.sha256(data).hexdigest()}


def main(arguments):
    parser = argparse.ArgumentParser(description='Write the DB-8 zone ambient FGetHSV and BSP lightmap base fixtures into tests/fixtures/world.')
    parser.add_argument('--delivery-directory', required=True)
    parser.add_argument('--delivery-zip', required=True)
    parser.add_argument('--output-directory', default=str(DEFAULT_OUTPUT_DIRECTORY))
    options = parser.parse_args(arguments)
    try:
        written = export_zone_ambient_fixtures(options.delivery_directory, options.delivery_zip, options.output_directory)
    except (OSError, ValueError, KeyError) as error:
        print(f'{type(error).__name__}: {error}', file=sys.stderr)
        return 1
    print(json.dumps(written, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
