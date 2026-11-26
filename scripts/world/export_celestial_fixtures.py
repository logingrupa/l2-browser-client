from pathlib import Path, PureWindowsPath
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

import argparse
import hashlib
import json
import re
import struct

from world.export_day_night_fixtures import DEFAULT_OUTPUT_DIRECTORY, read_pinned_json, require, require_output_directory_inside_fixtures

DB10_CELESTIAL_FIXTURES = ('environment-transition-db10/celestial/native-fixtures.json', 'c98ba97a31deefd3035a20b894518fae397a4af609ebcc96f035010d1eb4a4d0')
DB10_CELESTIAL_PART = ('environment-transition-db10/celestial/celestial-part.json', 'd867642f94cf9ba9fda209dba529aca5c8c3e6bb55dbbd68acff1946c7d5102d')
DB10_CELESTIAL_MANIFEST = ('environment-transition-db10/celestial/manifest.json', '0e105e4f79b83c62cb5fc83486fa78d321326305f727af797cbc7d1cc3553a58')
DB30_REPORT = ('celestial-billboards-db30/db30.json', '69f6e03afea48ffe4f7afacd7ab67611b6b859c3449d75537c68eff6c4d9329c')
DB30_MANIFEST = ('celestial-billboards-db30/manifest.json', '04049f05a4d6cb6344f2d5b63ad29439f75ca0b4f01717d51aacf6a7b3317fea')
DB32_REPORT = ('shared-sky-selection-db32/db32.json', 'b950cb43f8970c2e0c9ce111b231b00e97ae8e360f3807fe32cb9728a321d51e')
DB32_MANIFEST = ('shared-sky-selection-db32/manifest.json', 'afac15d74c2d936f05e009293ba866fd67dd7146b650b231d1db2edce8161089')
DB31_REPORT = ('env-color-getters-db31/db31.json', '5eaa51fdd149a08a319eac5b758565f1e8e2f39f70671166935974f39b1c68d7')
DB31_MANIFEST = ('env-color-getters-db31/manifest.json', 'bf46f6d1ee3cf2990bcf3f27acd54da7e354f3cad3685e46f88f34db088ec091')
DB33_REPORT = ('sun-lens-flare-db33/db33.json', '0b5ab93d426674beccc42013afe3c6fc030e4d424ad81703fc980d7d3c2d6b1a')
DB33_MANIFEST = ('sun-lens-flare-db33/manifest.json', 'c2b25f94b23fdb9e4da73473ba04e8f096ba4c6c0fed53f733cbec8489165885')
REA_FILE_PREFIX = 'rea-in/20261113-roadmap/'
TRANSITION_FIXTURES_NAME = 'environment-transition-db10-fixtures.json'
TRANSITION_FIXTURES_KIND = 'environment-transition-db10-fixtures'
BILLBOARD_FIXTURES_NAME = 'celestial-billboards-db30-fixtures.json'
COLOUR_GETTER_FIXTURES_NAME = 'env-color-getters-db31-fixtures.json'
COLOUR_GETTER_SECTIONS = {'UL2NEnvManager::GetSunColor': 'SunColor', 'UL2NEnvManager::GetMoonColor': 'MoonColor',
                          'UL2NEnvManager::GetTerrainAmbientColor': 'TerrainAmbient'}
EXPECTED_COLOUR_GETTER_FIXTURE_COUNT = 9
EXPECTED_BILLBOARD_CHECK_COUNT = 4
LENS_FLARE_FIXTURES_NAME = 'sun-lens-flare-db33-fixtures.json'
EXPECTED_LENS_FLARE_COUNTS = {'elements': 12, 'fixtures': 4, 'controls': 5}
LENS_FLARE_SLOT_FIELDS = ('slot', 'texture', 'offset', 'scale')
EXPECTED_CELESTIAL_CONSUMER_COUNTS = {'NSun': 8, 'NMoon': 8, 'GetSunLightDirection': 8, 'NMovableSunLight': 8, 'GetMoonModifierInfo': 5}
EXPECTED_BILLBOARD_COUNTS = {'fixtures': 8, 'gateReplays': 11, 'stageReplays': 3}
CELESTIAL_INPUTS_CLAIM = 'C-20-20-inputs'
CELESTIAL_INPUTS_PATTERN = re.compile(r'manager uses phi (\d+) degrees and configured slope (\d+) degrees')
BILLBOARD_INPUTS_PATTERN = re.compile(r'Azimuth=(\d+) degrees, inclination=(\d+) degrees, slope inversion off')
SHARED_SKY_ZONE_NAME = 'skylevel.SkyZoneInfo0'
SIZING_TEXTURE = 'Engine.S_Actor'
SUN_CLASS = 'Engine.NSun'
MOON_CLASS = 'Engine.NMoon'
ACTOR_CLASS = 'Engine.Actor'
NUMBER_LIST = re.compile(r'\[\s*(-?[0-9][0-9.eE+-]*(?:,\s*-?[0-9][0-9.eE+-]*)*)\s*\]')


def pinned_source(pin):
    return {'file': REA_FILE_PREFIX + pin[0], 'sha256': pin[1]}


def read_pinned_rea_json(rea_directory, pin):
    return read_pinned_json(Path(rea_directory) / pin[0], pin[1], pin[0])


def require_manifest_lists(manifest, pin):
    name = Path(pin[0]).name
    entries = [entry for entry in manifest['files'] if PureWindowsPath(entry['file']).name == name]
    require(len(entries) == 1 and entries[0]['sha256'] == pin[1], f'the manifest does not list the pinned {pin[0]}')


def float32_word(value):
    return f'0x{struct.unpack("<I", struct.pack("<f", value))[0]:08x}'


def compact_number_lists_json(document):
    text = json.dumps(document, indent=1)
    return (NUMBER_LIST.sub(lambda match: '[' + re.sub(r',\s*', ', ', match.group(1)) + ']', text) + '\n').encode('utf-8')


def celestial_inputs(celestial_part):
    claims = [claim for claim in celestial_part['claims'] if claim['id'] == CELESTIAL_INPUTS_CLAIM]
    require(len(claims) == 1, f'the DB-10 celestial part holds {len(claims)} {CELESTIAL_INPUTS_CLAIM} claims')
    match = CELESTIAL_INPUTS_PATTERN.search(claims[0]['statement'])
    require(match is not None, f'the {CELESTIAL_INPUTS_CLAIM} claim no longer states the phi and slope inputs')
    return {'source': {**pinned_source(DB10_CELESTIAL_PART), 'claim': CELESTIAL_INPUTS_CLAIM},
            'phiDegrees': int(match.group(1)), 'slopeDegrees': int(match.group(2))}


def celestial_section(native_fixtures, celestial_part):
    require(native_fixtures.get('passed') is True, 'the DB-10 celestial fixtures did not pass')
    fixtures = native_fixtures['fixtures']
    counts = {consumer: sum(1 for row in fixtures if row['consumer'] == consumer) for consumer in EXPECTED_CELESTIAL_CONSUMER_COUNTS}
    require(counts == EXPECTED_CELESTIAL_CONSUMER_COUNTS and len(fixtures) == sum(counts.values()), f'the DB-10 celestial fixtures count {counts}')
    require(all(row.get('controlWord', '0x027f') == '0x027f' for row in fixtures), 'a DB-10 celestial fixture ran with another control word')
    return {'source': pinned_source(DB10_CELESTIAL_FIXTURES), 'method': native_fixtures['method'], 'inputs': celestial_inputs(celestial_part),
            'fixtures': fixtures}


def transition_document_with_celestial(transition_document, section):
    require(transition_document.get('kind') == TRANSITION_FIXTURES_KIND, f'the transition fixture file is a {transition_document.get("kind")} document')
    return {**{key: value for key, value in transition_document.items() if key != 'celestial'}, 'celestial': section}


def asset_properties(report, name):
    assets = [asset for asset in report['assets'] if asset['name'] == name]
    require(len(assets) == 1, f'DB-30 lists {len(assets)} {name} assets')
    return {key: value['value'] if isinstance(value, dict) and 'value' in value else value for key, value in assets[0]['properties'].items()}


def billboard_actor_inputs(report):
    match = BILLBOARD_INPUTS_PATTERN.search(report['replayMethod']['inputs'])
    require(match is not None, 'the DB-30 replay inputs no longer state the azimuth and inclination')
    actor = asset_properties(report, ACTOR_CLASS)
    return {'phiDegrees': int(match.group(1)), 'slopeDegrees': int(match.group(2)), 'slopeSignFlipped': False,
            'sunScale': asset_properties(report, SUN_CLASS)['SunScale'], 'moonScale': asset_properties(report, MOON_CLASS)['MoonScale'],
            'drawScale': actor['DrawScale'], 'drawScale3D': actor['DrawScale3D'], 'sizingTexture': actor['Texture'],
            'sizingTextureUSize': asset_properties(report, SIZING_TEXTURE)['USize']}


def shared_sky_zone(selection_report):
    zone = selection_report['zone']
    require(zone['zoneName'] == SHARED_SKY_ZONE_NAME, f'DB-32 anchors the celestial actors to {zone["zoneName"]}')
    words = zone['zoneLocationWords']
    require(words == [float32_word(value) for value in zone['zoneLocation']], 'the DB-32 sky zone words differ from its location')
    return {'source': pinned_source(DB32_REPORT), 'manifest': pinned_source(DB32_MANIFEST), 'zoneName': zone['zoneName'],
            'tickOrder': zone['actor'], 'locationWords': words, 'location': zone['zoneLocation'], 'hourSource': selection_report['tick']['hourSource']}


def billboard_document(report, selection_report):
    counts = {field: len(report[field]) for field in EXPECTED_BILLBOARD_COUNTS}
    require(counts == EXPECTED_BILLBOARD_COUNTS, f'DB-30 holds {counts}')
    zone = shared_sky_zone(selection_report)
    require(all(fixture['camera']['origin'] == zone['location'] for fixture in report['fixtures']), 'a DB-30 fixture is not centred on the DB-32 sky zone')
    return {'schemaVersion': 1, 'kind': 'celestial-billboards-db30-fixtures',
            'source': {'report': pinned_source(DB30_REPORT), 'manifest': pinned_source(DB30_MANIFEST)},
            'actorInputs': billboard_actor_inputs(report), 'sharedSkyZone': zone,
            'fixtures': report['fixtures'], 'gateReplays': report['gateReplays'], 'stageReplays': report['stageReplays']}


def colour_getter_fixtures(report):
    require([getter['name'] for getter in report['getters']] == list(COLOUR_GETTER_SECTIONS), 'DB-31 lists other colour getters')
    fixtures = [{'section': COLOUR_GETTER_SECTIONS[getter['name']], 'getter': getter['va'], **fixture} for getter in report['getters'] for fixture in getter['fixtures']]
    require(len(fixtures) == EXPECTED_COLOUR_GETTER_FIXTURE_COUNT, f'DB-31 holds {len(fixtures)} colour getter fixtures')
    return fixtures


def colour_getter_document(report):
    require(len(report['billboardCheck']) == EXPECTED_BILLBOARD_CHECK_COUNT, f'DB-31 holds {len(report["billboardCheck"])} sun billboard checks')
    return {'schemaVersion': 1, 'kind': 'env-color-getters-db31-fixtures',
            'source': {'report': pinned_source(DB31_REPORT), 'manifest': pinned_source(DB31_MANIFEST)},
            'sampleRule': report['sampleRule'], 'transition': report['transition'], 'sunBillboard': report['sunBillboard'],
            'fixtures': colour_getter_fixtures(report), 'billboardCheck': report['billboardCheck']}


def lens_flare_document(report):
    counts = {field: len(report[field]) for field in EXPECTED_LENS_FLARE_COUNTS}
    require(counts == EXPECTED_LENS_FLARE_COUNTS, f'DB-33 holds {counts}')
    return {'schemaVersion': 1, 'kind': 'sun-lens-flare-db33-fixtures',
            'source': {'report': pinned_source(DB33_REPORT), 'manifest': pinned_source(DB33_MANIFEST)},
            'formula': report['fade']['formula'], 'projection': report['fade']['projection'],
            'skyZoneSlots': [{field: element[field] for field in LENS_FLARE_SLOT_FIELDS} for element in report['elements']],
            'fixtures': report['fixtures'], 'controls': report['controls']}


def export_celestial_fixtures(rea_directory, output_directory=DEFAULT_OUTPUT_DIRECTORY):
    output = require_output_directory_inside_fixtures(output_directory)
    require_manifest_lists(read_pinned_rea_json(rea_directory, DB10_CELESTIAL_MANIFEST), DB10_CELESTIAL_FIXTURES)
    require_manifest_lists(read_pinned_rea_json(rea_directory, DB30_MANIFEST), DB30_REPORT)
    require_manifest_lists(read_pinned_rea_json(rea_directory, DB32_MANIFEST), DB32_REPORT)
    require_manifest_lists(read_pinned_rea_json(rea_directory, DB31_MANIFEST), DB31_REPORT)
    require_manifest_lists(read_pinned_rea_json(rea_directory, DB33_MANIFEST), DB33_REPORT)
    section = celestial_section(read_pinned_rea_json(rea_directory, DB10_CELESTIAL_FIXTURES), read_pinned_rea_json(rea_directory, DB10_CELESTIAL_PART))
    transition_path = output / TRANSITION_FIXTURES_NAME
    products = {
        TRANSITION_FIXTURES_NAME: compact_number_lists_json(transition_document_with_celestial(json.loads(transition_path.read_text(encoding='utf-8')), section)),
        BILLBOARD_FIXTURES_NAME: compact_number_lists_json(billboard_document(read_pinned_rea_json(rea_directory, DB30_REPORT),
                                                                              read_pinned_rea_json(rea_directory, DB32_REPORT))),
        COLOUR_GETTER_FIXTURES_NAME: compact_number_lists_json(colour_getter_document(read_pinned_rea_json(rea_directory, DB31_REPORT))),
        LENS_FLARE_FIXTURES_NAME: compact_number_lists_json(lens_flare_document(read_pinned_rea_json(rea_directory, DB33_REPORT))),
    }
    for name, data in products.items():
        (output / name).write_bytes(data)
    return {name: hashlib.sha256(data).hexdigest() for name, data in products.items()}


def main(arguments):
    parser = argparse.ArgumentParser(description='Write the DB-10 celestial, DB-30 billboard, DB-31 colour getter, DB-32 sky zone and DB-33 sun lens flare fixtures into tests/fixtures/environment.')
    parser.add_argument('--rea-directory', required=True)
    parser.add_argument('--output-directory', default=str(DEFAULT_OUTPUT_DIRECTORY))
    options = parser.parse_args(arguments)
    try:
        written = export_celestial_fixtures(options.rea_directory, options.output_directory)
    except (OSError, ValueError) as error:
        print(str(error), file=sys.stderr)
        return 1
    print(json.dumps(written, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
