from pathlib import Path
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

import argparse
import hashlib
import json

from world.export_day_night_fixtures import DEFAULT_OUTPUT_DIRECTORY, read_pinned_bytes, read_pinned_json, require, require_output_directory_inside_fixtures

DELIVERY = 'rea-in/20261113-roadmap/bsp-cull-inheritance-rm39'
DELIVERY_COMMIT = '9b20efc31f85406486ccf404d33778ab5e22a5e7'
MANIFEST_NAME = 'bsp-cull-inheritance-rm39-9b20efc3-manifest.json'
MANIFEST_SHA256 = 'a5296961ee9504f7f651f942f2c928d67749bded667cb758bc6ed1d47055769d'
VERIFIER_NAME = 'verified-bsp-cull-inheritance-rm39.md'
VERIFIER_SHA256 = 'efd43e90c2f9d2a64dd1f9d3f215bcff8d8f31209422d6671ebdde4d5af58a13'
DELIVERY_FILES = ('cull-replay.json', 'live-archive.json', 'map-census.json', 'rm39.json')
FIXTURES_OUTPUT_NAME = 'bsp-cull-inheritance-rm39-fixtures.json'
CULL_MODE_RENDER_STATE = 22
CULL_NONE_NAME = 'D3DCULL_NONE'
EXPECTED_SCENARIO_COUNT = 8
EXPECTED_CENSUS_SECTION_COUNT = 95


def single(rows, label):
    require(len(rows) == 1, f'the RM-39 {label} holds {len(rows)} rows, not 1')
    return rows[0]


def replay_list(entry):
    events = entry['events']
    materials = [event for event in events if event['event'] == 'SetMaterial']
    draws = [event for event in events if event['event'] == 'DrawPrimitive']
    require(len(materials) == len(draws) and all(material['pass18'] == draw['pass18'] for material, draw in zip(materials, draws)),
            f'the RM-39 replay list of section {entry["section"]} does not pair each SetMaterial with its draw')
    require(events[0]['event'] == 'PushState' and events[-1]['event'] == 'PopState', f'the RM-39 replay list of section {entry["section"]} is not one push and pop')
    return {'model': entry['model'], 'section': entry['section'], 'sectionPolyFlags': int(entry['sectionPolyFlags'], 16), 'material': entry['material'],
            'submittedNodes': entry['submittedNodes'],
            'draws': [{'node': draw['node'], 'sunZone': material['transientColorModifier'], 'passTwoSided': draw['pass18'],
                       'direct3dCull': draw['atComDrawIndexedPrimitive']} for material, draw in zip(materials, draws)],
            'savedCullAfterPop': events[-1]['after']['current194']}


def replay_scenarios(cull_replay):
    scenarios = [{'name': scenario['name'], 'determinant': scenario['determinant'], 'sceneDirect3dCull': scenario['sceneSetup']['after']['current194'],
                  'lists': [replay_list(entry) for entry in scenario['lists']]} for scenario in cull_replay['scenarios']]
    require(len(scenarios) == EXPECTED_SCENARIO_COUNT, f'the RM-39 replay holds {len(scenarios)} scenarios, not {EXPECTED_SCENARIO_COUNT}')
    return scenarios


def sky_sample(observation):
    direct, submission, package = observation['rm37Direct'], observation['rm24GeometryJoin']['submission']['record'], observation['skyLevelPackage']
    render_state, interface_state = direct['getRenderState22'], direct['renderInterfaceState']
    require(render_state['stateId'] == CULL_MODE_RENDER_STATE and render_state['hresult'] == 0 and interface_state['numPasses'] == 1,
            f'the RM-39 sky sample {direct["role"]} is not one pass with a read of render state 22')
    require(observation['rm24GeometryJoin']['matchesAmongDrawRecords'] == 1, f'the RM-39 sky sample {direct["role"]} matches no single submission')
    return {'role': direct['role'], 'map': direct['map'], 'material': package['material'], 'model': submission['model'], 'section': submission['section'],
            'sectionPolyFlags': int(single(package['sectionFlagsMaskedHex'], f'sky sample {direct["role"]} section flags'), 16),
            'nodes': submission['nodeIndices'], 'passTwoSided': interface_state['pass0TwoSidedAt18'], 'savedCull': interface_state['savedCullModeAt194'],
            'direct3dCull': render_state['value'], 'lastSetCullModeDirect3dCull': direct['lastSetCullModeBeforeDraw']['mappedD3DCull']}


def census_section(census_map, section):
    return {'map': census_map['map'], 'model': census_map['activeModelObject'], 'section': section['sectionIndex'], 'sectionPolyFlags': section['sectionPolyFlags'],
            'material': section['material'], 'sunNodes': section['sunNodeCount'], 'shelteredNodes': section['nonSunNodeCount'],
            'requiresSorting': section['requiresSorting'], 'passTwoSidedUnwrapped': section['passTwoSidedUnwrapped'],
            'passTwoSidedWrapped': section['passTwoSidedWrapped'], 'withoutCullingUnwrapped': section['effectiveCullUnwrapped'] == CULL_NONE_NAME,
            'withoutCullingWrapped': section['effectiveCullWrapped'] == CULL_NONE_NAME}


def census(map_census):
    totals = map_census['census']['totals']
    sections = [census_section(census_map, section) for census_map in map_census['census']['maps'] for section in census_map['sections']]
    require(len(sections) == totals['totalSections'] == EXPECTED_CENSUS_SECTION_COUNT, f'the RM-39 census lists {len(sections)} sections, not {EXPECTED_CENSUS_SECTION_COUNT}')
    return {'status': map_census['status'], 'realMixedCullSingleSections': totals['realMixedCullSingleSections'], 'sections': sections}


def bsp_cull_inheritance_fixtures_document(reports, file_sha256s):
    return {'schemaVersion': 1, 'kind': 'bsp-cull-inheritance-rm39-fixtures',
            'source': {'delivery': DELIVERY, 'commit': DELIVERY_COMMIT, 'manifestSha256': MANIFEST_SHA256, 'verifier': VERIFIER_NAME, 'verifierSha256': VERIFIER_SHA256,
                       'files': file_sha256s},
            'portRule': reports['rm39.json']['portRule'],
            'replayScenarios': replay_scenarios(reports['cull-replay.json']),
            'skySamples': [sky_sample(observation) for observation in reports['live-archive.json']['observations']],
            'census': census(reports['map-census.json'])}


def read_pinned_delivery(delivery_directory):
    manifest = read_pinned_json(Path(delivery_directory) / MANIFEST_NAME, MANIFEST_SHA256, f'the RM-39 manifest {MANIFEST_NAME}')
    file_sha256s = {row['file']: row['sha256'] for row in manifest['files'] if row['file'] in DELIVERY_FILES}
    require(manifest['commit'] == DELIVERY_COMMIT and sorted(file_sha256s) == sorted(DELIVERY_FILES), f'the RM-39 manifest does not pin {", ".join(DELIVERY_FILES)}')
    reports = {name: read_pinned_json(Path(delivery_directory) / name, file_sha256s[name], f'the RM-39 {name}') for name in DELIVERY_FILES}
    return reports, file_sha256s


def export_bsp_cull_inheritance_fixtures(delivery_directory, verifier_path, output_directory=DEFAULT_OUTPUT_DIRECTORY):
    output = require_output_directory_inside_fixtures(output_directory)
    read_pinned_bytes(verifier_path, VERIFIER_SHA256, 'the RM-39 verifier note')
    reports, file_sha256s = read_pinned_delivery(delivery_directory)
    data = (json.dumps(bsp_cull_inheritance_fixtures_document(reports, file_sha256s), indent=2, ensure_ascii=True) + '\n').encode('utf-8')
    output.mkdir(parents=True, exist_ok=True)
    (output / FIXTURES_OUTPUT_NAME).write_bytes(data)
    return {FIXTURES_OUTPUT_NAME: hashlib.sha256(data).hexdigest()}


def main(arguments):
    parser = argparse.ArgumentParser(description='Write the RM-39 BSP draw list cull fixtures, sky samples and map census into tests/fixtures/environment.')
    parser.add_argument('--delivery-directory', required=True)
    parser.add_argument('--verifier', required=True)
    parser.add_argument('--output-directory', default=str(DEFAULT_OUTPUT_DIRECTORY))
    options = parser.parse_args(arguments)
    try:
        written = export_bsp_cull_inheritance_fixtures(options.delivery_directory, options.verifier, options.output_directory)
    except (OSError, ValueError, KeyError) as error:
        print(str(error), file=sys.stderr)
        return 1
    print(json.dumps(written, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
