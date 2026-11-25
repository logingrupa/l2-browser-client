from pathlib import Path
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

import argparse
import hashlib
import json
import struct
from pathlib import PureWindowsPath

from world.actor_field_values import resolved_actor_field, serialized_actor_values
from world.export_day_night_fixtures import DEFAULT_OUTPUT_DIRECTORY, read_pinned_json, require, require_output_directory_inside_fixtures
from world.export_static_mesh_light_gate_fixtures import (RM26_REPORT_SHA256, RM27_REPORT_SHA256, WALL5383_ADDENDUM_SHA256, pinned_source, read_rm26_map_package,
                                                          reference_class_defaults, rm26_map_source)
from world.level_actors import level_info_export
from world.level_model import read_level_model
from world.light_actors import read_lighting_actors, reference_client_class_chains
from world.raw_map_step import tile_map_path
from world.static_mesh_hardware_receivers import HardwareReceiverFlags

RM28_REPORT_SHA256 = '4aa6411935e336f1ad087583a56ed4cdcf1b14bbee5d457c688809d5c508fc0d'
RM28_MANIFEST_SHA256 = 'bb06b99371b4f8b3534155328acbc532c07146cdb1475d709d656002e729028a'
RM30_REPORT_SHA256 = 'e9d13e28d1fc4a3f20f7c05ab3d1efad76867232fcd08fc6ef6d54bba93d2b3d'
RM30_MANIFEST_SHA256 = '0a945de824b1ec22adc1334da298c56e4ea6796108d2d170830c3281632ec989'
RM28_CAPTURE_FILE = 'static-mesh-hardware-lighting-rm28/live/capture.jsonl'
RM30_STATIC_LEAF_FILE = 'receiver-light-lists-rm30/leaf-lights/static-leaf-membership.json'
FIXTURES_OUTPUT_NAME = 'static-mesh-hardware-lighting-rm28-fixtures.json'
EXPECTED_FILL_FIXTURE_COUNT = 28
EXPECTED_IMPORTANCE_FIXTURE_COUNT = 8
EXPECTED_SORT_FIXTURE_COUNT = 4
EXPECTED_PARTITION_FIXTURE_COUNT = 8
EXPECTED_RECEIVER_COUNT = 3
DYNAMIC_LIGHT_POSITION_OFFSET = 0x08
DYNAMIC_LIGHT_DIRECTION_OFFSET = 0x14
DYNAMIC_LIGHT_RADIUS_OFFSET = 0x20
DYNAMIC_LIGHT_DYNAMIC_FLAG_OFFSET = 0x24
DYNAMIC_LIGHT_CHANGED_FLAG_OFFSET = 0x28
DYNAMIC_LIGHT_SCORE_OFFSET = 0x2c
DYNAMIC_LIGHT_COLOUR_OFFSET = 0x38
LIGHT_ACTOR_EFFECT_OFFSET = 0x3bd
STATE_LIGHTING_2X_OFFSET = 8
LIGHT_RECORD_FIELDS = ('Location', 'Rotation', 'LightType', 'LightEffect', 'LightBrightness', 'LightHue', 'LightSaturation', 'LightRadius', 'LightCone', 'LightPeriod',
                       'LightPhase', 'bTimeLight', 'bSunlightColor', 'bSpecialLit', 'bStatic', 'bDynamicLight', 'bLightChanged', 'bDeleteMe')
LIGHT_CLASS_MARKER = 'light'
RECEIVER_FLAG_PROPERTIES = (('static', 'bStatic'), ('special_lit', 'bSpecialLit'), ('static_lighting', 'bStaticLighting'), ('use_dynamic_lights', 'bUseDynamicLights'),
                            ('unlit_check', 'bUnlitCheck'), ('light_changed', 'bLightChanged'), ('culled_sunlight', 'bCulledSunlight'))
MAX_LIGHTS_PROPERTY = 'MaxLights'


def read_manifest_file(delivery_root, manifest_path, manifest_sha256, listed_file):
    manifest = read_pinned_json(manifest_path, manifest_sha256, f'the manifest {manifest_path}')
    entries = [entry for entry in manifest['files'] if entry['file'] == listed_file]
    require(len(entries) == 1, f'{manifest_path} lists {listed_file} {len(entries)} times')
    data = (Path(delivery_root) / listed_file).read_bytes()
    require(hashlib.sha256(data).hexdigest() == entries[0]['sha256'], f'{listed_file} differs from its manifest sha256 {entries[0]["sha256"]}')
    return data, entries[0]['sha256']


def floats_at(raw, offset, count):
    return list(struct.unpack_from(f'<{count}f', raw, offset))


def int_at(raw, offset):
    return struct.unpack_from('<i', raw, offset)[0]


def capture_samples(capture_bytes):
    return [row for row in (json.loads(line) for line in capture_bytes.decode('utf-8').splitlines() if line.strip()) if row.get('kind') == 'sample']


def dynamic_light_record(source):
    raw, actor = bytes.fromhex(source['bytesHex']), bytes.fromhex(source['actorBytesHex'])
    return {'object': source['actor']['name'], 'effect': actor[LIGHT_ACTOR_EFFECT_OFFSET], 'position': floats_at(raw, DYNAMIC_LIGHT_POSITION_OFFSET, 3),
            'direction': floats_at(raw, DYNAMIC_LIGHT_DIRECTION_OFFSET, 3), 'radius': floats_at(raw, DYNAMIC_LIGHT_RADIUS_OFFSET, 1)[0],
            'dynamicFlag': int_at(raw, DYNAMIC_LIGHT_DYNAMIC_FLAG_OFFSET), 'changedFlag': int_at(raw, DYNAMIC_LIGHT_CHANGED_FLAG_OFFSET),
            'score': int_at(raw, DYNAMIC_LIGHT_SCORE_OFFSET), 'colour': floats_at(raw, DYNAMIC_LIGHT_COLOUR_OFFSET, 4)}


def fill_fixtures(report, samples):
    fixtures = report['d3dFill']['nativeFixtures']
    calls = [(sample, call) for sample in samples for call in sample['lightCalls']]
    require(len(fixtures) == EXPECTED_FILL_FIXTURE_COUNT == len(calls), f'RM-28 holds {len(fixtures)} fill fixtures for {len(calls)} captured light calls')
    rows = []
    for fixture, (sample, call) in zip(fixtures, calls):
        require((fixture['token'], fixture['actor'], fixture['slot'], fixture['source']) == (sample['token'], sample['actor']['name'], call['slot'], call['source']['actor']['name']),
                f'RM-28 fill fixture {len(rows)} names another light call than the capture')
        rows.append({'token': fixture['token'], 'actor': fixture['actor'], 'slot': fixture['slot'], 'colorType': call['colorType'],
                     'lighting2X': int_at(bytes.fromhex(call['stateLightingBytesHex']), STATE_LIGHTING_2X_OFFSET),
                     'receiverSphere': floats_at(bytes.fromhex(call['receiverSphereBytesHex']), 0, 4), 'light': dynamic_light_record(call['source']),
                     'nativeFreshBytesHex': fixture['nativeFreshBytesHex'], 'boundBytesHex': fixture['boundD3DBytesHex'], 'differingOffsets': fixture['differingOffsets']})
    return rows


def live_slot_samples(samples):
    return [{'token': sample['token'], 'actor': sample['actor']['name'], 'slots': [{'slot': call['slot'], **dynamic_light_record(call['source'])} for call in sample['lightCalls']]}
            for sample in samples]


def data_row(row, name):
    return {'name': name, 'file': PureWindowsPath(row['file']).name, 'fileSha256': row['fileSha256'], 'va': row['va'], 'byteOffset': row['byteOffset'], 'bytesHex': row['bytesHex'],
            'value': row['decodedValues']['value']}


def engine_constant_rows(report):
    selection = [data_row(row, row['decodedValues']['name']) for row in report['selection']['constants']]
    fill = [data_row(row, f'{row["decodedValues"]["type"]} {row["decodedValues"]["value"]}') for row in report['d3dFill']['constants']]
    return selection + fill


def vertex_reference(report):
    reference = report['reference']
    inputs = reference['inputs']
    return {'captureToken': inputs['captureToken'], 'world': inputs['world'], 'view': inputs['view'], 'globalAmbient': inputs['globalAmbient'],
            'material': inputs['material'], 'materialSources': inputs['materialSources'], 'lights': inputs['lights'], 'vertices': inputs['vertices'],
            'materialStage': reference['materialStage'],
            'expected': [{'vertexIndex': fixture['vertexIndex'], 'postLightingDiffuseRGBA': fixture['postLightingDiffuseRGBA'],
                          'lightAttenuation': [{'sourceActor': light['sourceActor'], 'attenuation': light['attenuation']} for light in fixture['lights']]}
                         for fixture in reference['fixtures']]}


def actor_property_value(raw, layout_field):
    offset = int(layout_field['offset'], 16)
    value = int.from_bytes(raw[offset:offset + layout_field['size']], 'little')
    return value if layout_field['boolMask'] is None else (value & int(layout_field['boolMask'], 16)) != 0


def live_receiver_flags(rm28_report, samples, actor):
    layout = {field['name']: field for field in rm28_report['selection']['properties']['fields']}
    flags = set()
    for sample in samples:
        if sample['actor']['name'] != actor:
            continue
        raw = bytes.fromhex(sample['actorBytesHex'])
        flags.add(HardwareReceiverFlags(max_lights=actor_property_value(raw, layout[MAX_LIGHTS_PROPERTY]),
                                        **{field: actor_property_value(raw, layout[name]) for field, name in RECEIVER_FLAG_PROPERTIES}))
    require(len(flags) == 1, f'the RM-28 capture holds {len(flags)} receiver flag sets for {actor}')
    return flags.pop()


def receiver_fixtures(rm30_report, rm28_report, samples):
    fixtures = rm30_report['receiver']['actorFixtures']
    require(len(fixtures) == EXPECTED_RECEIVER_COUNT, f'RM-30 holds {len(fixtures)} receiver fixtures')
    rows = []
    for fixture in fixtures:
        flags = live_receiver_flags(rm28_report, samples, fixture['actor'])
        rows.append({'actorExportIndex': fixture['actorExport'], 'actor': fixture['actor'], 'mesh': fixture['mesh'], 'localSphereBytesHex': fixture['localSphereBytesHex'],
                     'localToWorld': fixture['localToWorld'], 'receiverSphereBytesHex': fixture['receiverSphereBytesHex'], 'worldBox': fixture['worldBox'],
                     'boxExtents': fixture['nativeBoxLeaves']['extents'], 'actorLeaves': fixture['actorLeaves'], 'liveReceiverFlags': flags._asdict(),
                     'stagedFlagBits': flags.flag_bits()})
    return rows


def partition_fixtures(report):
    fixtures = report['leafLists']['partitionFixtures']
    require(len(fixtures) == EXPECTED_PARTITION_FIXTURE_COUNT and all(fixture['referenceMatches'] for fixture in fixtures), 'RM-30 partition fixtures are not 8 matching cases')
    return [{'scenario': fixture['scenario'], 'plane': fixture['plane'], 'lights': fixture['lights'], 'distances': fixture['distances'], 'output': fixture['output']}
            for fixture in fixtures]


def static_leaf_lists(membership, package):
    require(membership['source']['fileSha256'] == package.source_hash, f'the RM-30 static leaf membership decodes another {package.filename}')
    leaves = membership['leaves']
    require([leaf['leafIndex'] for leaf in leaves] == list(range(membership['leafCount'])), 'the RM-30 static leaf membership skips a leaf')
    return [{'zone': leaf['zoneIndex'], 'lights': leaf['staticLightExports']} for leaf in leaves]


def unculled_bounds(report):
    return [{'exportIndex': walk['exportIndex'], 'object': walk['actor'], 'leaves': walk['offlineUnculledRadiusTouchedLeaves']}
            for walk in report['leafLists']['offlineUnculledRadiusWalk']]


def light_record(light):
    return {'exportIndex': light.export_index, 'object': light.object, 'actorClass': light.actor_class,
            'fields': [[field.field, field.value, field.provenance] for field in light.fields if field.field in LIGHT_RECORD_FIELDS]}


def map_lights(package, level, class_defaults):
    actors = [{key: export[key] for key in ('exportIndex', 'object', 'classObject')} for export in package.exports
              if LIGHT_CLASS_MARKER in export['classObject'].casefold()]
    class_chains = reference_client_class_chains(class_defaults)
    lighting_actors = read_lighting_actors(package, level.model, actors, class_chains)
    level_info = level_info_export(package, level, class_chains)
    brightness = resolved_actor_field('Brightness', serialized_actor_values(package, level_info), level_info['classObject'], class_defaults)
    return ([light_record(light) for light in lighting_actors.lights],
            [{'exportIndex': level_info['exportIndex'], 'fields': [[brightness.field, brightness.value, brightness.provenance]]}])


def model_nodes(model):
    nodes = model.nodes
    return {'nodePlane': [value for node in nodes for value in node.plane], 'nodeFront': [node.i_front for node in nodes], 'nodeBack': [node.i_back for node in nodes],
            'nodeLeaf': [leaf for node in nodes for leaf in node.i_leaf], 'leafZone': [leaf[0] for leaf in model.leaves]}


def actor_export_index(package, object_name):
    matches = [export['exportIndex'] for export in package.exports if export['object'] == object_name]
    require(len(matches) == 1, f'{package.filename} holds {len(matches)} exports named {object_name}')
    return matches[0]


def with_export_indices(package, slot_samples):
    return [{**sample, 'actorExportIndex': actor_export_index(package, sample['actor']),
             'slots': [{**slot, 'exportIndex': actor_export_index(package, slot['object'])} for slot in sample['slots']]} for sample in slot_samples]


def hardware_lighting_fixtures_document(inputs, package, class_defaults):
    rm28, rm30 = inputs['rm28Report'], inputs['rm30Report']
    map_tile, map_sha256 = rm26_map_source(inputs['rm26Report'])
    require(package.source_hash == map_sha256, f'{tile_map_path(map_tile)} sha256 {package.source_hash} differs from the RM-26 pin {map_sha256}')
    native = rm28['selection']['nativeFixtures']
    require(len(native['importance']) == EXPECTED_IMPORTANCE_FIXTURE_COUNT and len(native['sorts']) == EXPECTED_SORT_FIXTURE_COUNT, 'RM-28 selection fixtures are not 8 and 4')
    samples = capture_samples(inputs['rm28Capture'])
    level = read_level_model(package)
    model = level.model
    lights, level_infos = map_lights(package, level, class_defaults)
    wall_frames = inputs['wall5383Addendum']['fixtures']
    return {'schemaVersion': 1, 'kind': 'static-mesh-hardware-lighting-rm28-fixtures',
            'source': {'rm26Report': pinned_source('20261113-roadmap/static-mesh-lod.json', RM26_REPORT_SHA256),
                       'rm26Map': pinned_source(tile_map_path(map_tile), map_sha256),
                       'wall5383Addendum': pinned_source('20261113-roadmap/static-mesh-lod-wall5383.json', WALL5383_ADDENDUM_SHA256),
                       'rm27Report': pinned_source('20261113-roadmap/static-mesh-normal-transform.json', RM27_REPORT_SHA256),
                       'rm28Report': pinned_source('20261113-roadmap/static-mesh-hardware-lighting.json', RM28_REPORT_SHA256),
                       'rm28Manifest': pinned_source('20261113-roadmap/static-mesh-hardware-lighting-rm28/manifest.json', RM28_MANIFEST_SHA256),
                       'rm28Capture': pinned_source(f'20261113-roadmap/{RM28_CAPTURE_FILE}', inputs['rm28CaptureSha256']),
                       'rm30Report': pinned_source('20261113-roadmap/receiver-light-lists.json', RM30_REPORT_SHA256),
                       'rm30Manifest': pinned_source('20261113-roadmap/receiver-light-lists-rm30/manifest.json', RM30_MANIFEST_SHA256),
                       'rm30StaticLeafMembership': pinned_source(f'20261113-roadmap/{RM30_STATIC_LEAF_FILE}', inputs['rm30StaticLeafSha256'])},
            'engineConstants': engine_constant_rows(rm28),
            'importance': native['importance'], 'sorts': native['sorts'],
            'fill': fill_fixtures(rm28, samples), 'liveSlots': with_export_indices(package, live_slot_samples(samples)),
            'vertexReference': vertex_reference(rm28),
            'wall5383': {'actorExportIndex': wall_frames[0]['exportIndex'], 'ambientBGRA': wall_frames[0]['ambientBGRA'],
                         'color0BGRA': [vertex['color0BGRA'] for vertex in wall_frames[0]['vertices']]},
            'rm27Receiver': {'actorExportIndex': inputs['rm27Report']['actor']['exportIndex'], 'localToWorld': inputs['rm27Report']['localToWorld']['f32']},
            'receivers': receiver_fixtures(rm30, rm28, samples), 'partition': partition_fixtures(rm30), 'unculledBounds': unculled_bounds(rm30),
            'staticLeaves': static_leaf_lists(inputs['rm30StaticLeafMembership'], package),
            'lights': lights, 'levelInfos': level_infos, 'model': model_nodes(model)}


def export_static_mesh_hardware_lighting_fixtures(paths, client, class_default_work_root, output_directory=DEFAULT_OUTPUT_DIRECTORY):
    output = require_output_directory_inside_fixtures(output_directory)
    delivery_root = Path(paths['deliveryRoot'])
    rm26_report = read_pinned_json(paths['rm26Report'], RM26_REPORT_SHA256, 'the RM-26 report')
    capture, capture_sha256 = read_manifest_file(delivery_root, paths['rm28Manifest'], RM28_MANIFEST_SHA256, RM28_CAPTURE_FILE)
    membership, membership_sha256 = read_manifest_file(delivery_root, paths['rm30Manifest'], RM30_MANIFEST_SHA256, RM30_STATIC_LEAF_FILE)
    inputs = {'rm26Report': rm26_report, 'wall5383Addendum': read_pinned_json(paths['wall5383Addendum'], WALL5383_ADDENDUM_SHA256, 'the wall5383 addendum'),
              'rm27Report': read_pinned_json(paths['rm27Report'], RM27_REPORT_SHA256, 'the RM-27 report'),
              'rm28Report': read_pinned_json(paths['rm28Report'], RM28_REPORT_SHA256, 'the RM-28 report'), 'rm28Capture': capture, 'rm28CaptureSha256': capture_sha256,
              'rm30Report': read_pinned_json(paths['rm30Report'], RM30_REPORT_SHA256, 'the RM-30 report'),
              'rm30StaticLeafMembership': json.loads(membership), 'rm30StaticLeafSha256': membership_sha256}
    document = hardware_lighting_fixtures_document(inputs, read_rm26_map_package(client, rm26_report), reference_class_defaults(client, class_default_work_root))
    data = (json.dumps(document, separators=(',', ':'), ensure_ascii=True) + '\n').encode('utf-8')
    output.mkdir(parents=True, exist_ok=True)
    (output / FIXTURES_OUTPUT_NAME).write_bytes(data)
    return {FIXTURES_OUTPUT_NAME: hashlib.sha256(data).hexdigest()}


def main(arguments):
    parser = argparse.ArgumentParser(description='Write the static mesh hardware lighting fixtures (RM-26, RM-27, RM-28, RM-30) into tests/fixtures/environment.')
    for name in ('delivery-root', 'rm26-report', 'wall5383-addendum', 'rm27-report', 'rm28-report', 'rm28-manifest', 'rm30-report', 'rm30-manifest', 'client',
                 'class-default-work-root'):
        parser.add_argument(f'--{name}', required=True)
    parser.add_argument('--output-directory', default=str(DEFAULT_OUTPUT_DIRECTORY))
    options = parser.parse_args(arguments)
    paths = {'deliveryRoot': options.delivery_root, 'rm26Report': options.rm26_report, 'wall5383Addendum': options.wall5383_addendum, 'rm27Report': options.rm27_report,
             'rm28Report': options.rm28_report, 'rm28Manifest': options.rm28_manifest, 'rm30Report': options.rm30_report, 'rm30Manifest': options.rm30_manifest}
    try:
        written = export_static_mesh_hardware_lighting_fixtures(paths, options.client, options.class_default_work_root, options.output_directory)
    except (OSError, ValueError) as error:
        print(str(error), file=sys.stderr)
        return 1
    print(json.dumps(written, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
