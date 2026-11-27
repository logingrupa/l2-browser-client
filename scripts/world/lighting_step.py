from functools import partial
import json
from pathlib import Path
import struct
from typing import NamedTuple

from native_assets import MAX_PAYLOAD
from native_assets_lib.class_defaults import ReferenceClientClassScripts
from native_assets_lib.gltf import json_bytes
from native_catalog.ue2 import FormatError
from native_store.canonical_json import canonical_json_bytes
from native_store.verified_file_writes import sha256_hex
from native_store.store_paths import lane_store_root, lane_work_root
from native_store.unit_ledger import RECEIPT_RECORD_NAME, UnitLedger, locked_input_records
from native_store.tile_manifest_validation import load_tile_manifest_vocabulary
from reference_client_guard import require_reference_client
from world.bsp_lightmaps import read_bsp_lightmaps
from world.bsp_step import sealed_bsp_chunks
from world.bsp_visibility_step import tile_node_ranges
from world.collision_step import sealed_collision
from world.level_model import LevelModelLayoutError, read_level_model, read_model_body
from world.actor_field_values import UNRESOLVED_PROVENANCE
from world.level_actors import level_actor_membership, level_actor_references
from world.level_zones import read_level_zones, zone_tags
from world.light_actors import (LEVEL_PHYSICS_VOLUME_FIELD, read_lighting_actors, read_static_mesh_light_lists, reference_client_class_chains,
                                spawned_default_physics_volume_fields)
from world.lightmap_rebuild_inputs import lightmap_rebuild_input_arrays
from world.lighting_payload import (bsp_lightmap_arrays, lighting_records_array, static_mesh_ambient_zone_arrays, static_mesh_hardware_receiver_arrays,
                                    static_mesh_light_list_arrays, terrain_intensity_map_arrays, terrain_lighting_arrays, terrain_sector_lit_vertex_arrays,
                                    typed_payload_byte_count)
from world.native_terrain_sectors import native_terrain, read_height_samples, read_topology_words, terrain_points
from world.terrain_coordinates import f32
from world.static_mesh_ambient_zones import static_mesh_ambient_zones, static_mesh_ambient_zones_unresolved_reasons
from world.static_mesh_hardware_receivers import leaf_light_class_reasons, static_leaf_light_lists
from world.static_mesh_step import StaticMeshPackages, static_mesh_requests_by_reference
from world.static_mesh_light_list_fields import static_mesh_light_list_fields, static_mesh_ordinary_inputs_unresolved_reasons
from world.raw_map_step import PRODUCTS_FOLDER_NAME, read_tile_map_lock_record, require_tile_id, tile_map_path, tile_step_row, tile_unit_key
from world.static_placement import ClassDefaults, require_terrain_not_inverted, static_matrix
from world.struct_property_tag_rules import read_struct_property_tag_rules
from world.terrain_intensity_maps import read_terrain_intensity_maps
from world.terrain_lighting import contributing_terrain_lighting, read_terrain_lighting
from world.terrain_seam_facts import sealed_tile_seam_frame
from world.terrain_seam_rim import SeamRimReaders, seam_rim_intensity_maps, stitched_rim_heights
from world.terrain_seam_strip import seam_neighbour_inputs, seam_neighbours
from world.terrain_sector_lit_vertices import terrain_sector_lit_vertices
from world.world_lane_names import WORLD_LANE_NAME
from world.tile_census_validation import GAP_STATUS
from world.tile_step_gap_rows import FAILED_STATUS
from world.tile_chunk_plan import read_locked_map_package, read_raw_terrain_record, raw_unit_fingerprint, sealed_chunk_plan, serialized_location
from world.typed_payload import write_tile_typed_payload_resource
from world.error_detail import conversion_failure_reason, first_line_of_error

LIGHTING_STEP_ALGORITHM_VERSION = 22
LIGHTING_STEP_NAME = 'lighting'
LIGHTING_PRODUCT_NAME = 'lighting.json'
TILE_LIGHTING_FOLDER = 'native-tile-lighting'
LIGHTING_RECORDS_KIND = 'native-tile-lighting-records'
LIGHTING_RECORDS_SCHEMA_VERSION = 4
LIGHTING_RULES_PATH = Path(__file__).resolve().parents[2] / 'recipes' / 'world' / 'lighting-rules.json'
APPLIED_LIGHTING_RULES = ('lightmap-render-section-texture', 'lightmap-record-layout', 'lightmap-page-layout', 'lightmap-render-vertex-uv',
                          'bsp-lightmap-slot', 'bsp-section-sun-affect', 'static-mesh-instance-layout', 'static-mesh-touched-zone-ambient', 'static-mesh-hardware-receivers',
                          'terrain-sector-lighting-layout', 'terrain-sector-light-not-light-skip',
                          'terrain-intensity-map-layout', 'terrain-light-mask-serialized-suffix', 'terrain-sector-lit-vertex-layout', 'terrain-sector-world-box',
                          'time-slot-center', 'terrain-seam-rim-intensity', 'zone-clear-to-fog-colour', 'physics-volume-fog-records',
                          'spawned-default-physics-volume-priority', 'fog-info-level-actor-slot', 'physics-volume-level-actor-slot',
                          'physics-volume-octree-box')
SPAWNED_DEFAULT_PHYSICS_VOLUME_PRIORITY_RULE = 'spawned-default-physics-volume-priority'
PHYSICS_VOLUME_OCTREE_BOX_RULE = 'physics-volume-octree-box'
LIGHTING_PAYLOAD_TOO_LARGE_REASON = 'lighting-payload-too-large'
PHYSICS_VOLUME_UNLINKED_REASON_PREFIX = 'lighting-physics-volume-unlinked:'
LEVEL_PHYSICS_VOLUME_UNRESOLVED_REASON_PREFIX = 'lighting-level-physics-volume-unresolved:'
CLASS_CHAIN_UNRESOLVED_REASON_PREFIX = 'lighting-class-chain-unresolved:'
TERRAIN_INTENSITY_MAP_LAYOUT_UNREAD_REASON_PREFIX = 'terrain-intensity-map-layout-unread:'
TERRAIN_SECTOR_LIT_VERTICES_UNREAD_REASON_PREFIX = 'terrain-sector-lit-vertices-unread:'


class LightingUnit(NamedTuple):
    tile_id: str
    ledger: object
    unit_key: str
    fingerprint: str
    config: dict
    inputs: list
    raw_products: Path
    terrain: dict
    chunk_plan: dict
    bsp: dict
    collision: dict
    requests_by_reference: dict


def load_lighting_rules():
    document = json.loads(LIGHTING_RULES_PATH.read_text(encoding='utf-8'))
    rules = {row['id']: row for row in document['rows']}
    missing = [rule for rule in APPLIED_LIGHTING_RULES if rule not in rules]
    if missing:
        raise FormatError(f'recipes/world/lighting-rules.json has no row for the applied rules {missing}')
    return document


def lighting_ledger(project_root):
    return UnitLedger(lane_work_root(project_root, WORLD_LANE_NAME), LIGHTING_STEP_NAME, LIGHTING_STEP_ALGORITHM_VERSION)


def lighting_converter_version():
    return f'{Path(__file__).name}:{LIGHTING_STEP_ALGORITHM_VERSION}'


def lighting_unit(project_root, tile_id, lock_record):
    raw_fingerprint, _ = raw_unit_fingerprint(project_root, tile_id, lock_record)
    chunks_fingerprint, raw_products, chunk_plan = sealed_chunk_plan(project_root, tile_id, lock_record)
    terrain = read_raw_terrain_record(raw_products)
    if terrain is None:
        raise FormatError(f'lighting of {tile_unit_key(tile_id)} needs the raw terrain height samples for its terrain sector vertices')
    bsp_fingerprint, bsp = sealed_bsp_chunks(project_root, tile_id, lock_record)
    collision_fingerprint, collision = sealed_collision(project_root, tile_id, lock_record)
    config = {'rawFingerprint': raw_fingerprint, 'chunksFingerprint': chunks_fingerprint, 'bspFingerprint': bsp_fingerprint,
              'collisionFingerprint': collision_fingerprint, 'rulesSha256': sha256_hex(canonical_json_bytes(load_lighting_rules())),
              'structPropertyRulesSha256': read_struct_property_tag_rules().sha256,
              'seamNeighbours': seam_neighbour_inputs(project_root, tile_id), 'tileManifestVocabularySha256': load_tile_manifest_vocabulary().sha256}
    requests_by_reference = static_mesh_requests_by_reference(raw_products)
    neighbour_maps = [tile_map_path(neighbour['tileId']) for neighbour in config['seamNeighbours'] if neighbour['mapSha256'] is not None]
    inputs = locked_input_records(sorted({tile_map_path(tile_id), terrain['height']['source']['package'], *neighbour_maps,
                                          *(request['package'] for request in requests_by_reference.values())}))
    ledger = lighting_ledger(project_root)
    fingerprint = ledger.unit_fingerprint([record['sha256'] for record in inputs], config)
    return LightingUnit(tile_id, ledger, tile_unit_key(tile_id), fingerprint, config, inputs, raw_products, terrain, chunk_plan, bsp, collision,
                        requests_by_reference)


def lighting_product_path(ledger, unit_key):
    return ledger.unit_step_directory(unit_key) / PRODUCTS_FOLDER_NAME / LIGHTING_PRODUCT_NAME


def sealed_lighting(project_root, tile_id, lock_record):
    unit = lighting_unit(project_root, tile_id, lock_record)
    if not unit.ledger.is_sealed(unit.unit_key, unit.fingerprint):
        return None, None
    return unit.fingerprint, json.loads(lighting_product_path(unit.ledger, unit.unit_key).read_text(encoding='utf-8'))


def tile_lighting_row(tile_id, source_identity, gap_rows, evidence):
    if gap_rows:
        return tile_step_row(tile_id, LIGHTING_STEP_NAME, GAP_STATUS, gap_rows[0]['reason'], source_identity, evidence)
    return tile_step_row(tile_id, LIGHTING_STEP_NAME, 'pass', None, source_identity, evidence)


def lighting_gap_rows(tile_id, source_identity, evidence, reasons, seam_statuses):
    statuses = [*((GAP_STATUS, reason) for reason in reasons), *seam_statuses]
    return [tile_step_row(tile_id, LIGHTING_STEP_NAME, status, reason, source_identity, evidence) for status, reason in statuses]


def physics_volume_join_reason(physics_volume, volume):
    return f'{PHYSICS_VOLUME_UNLINKED_REASON_PREFIX}{physics_volume.actor_class}' if volume is None else None


def class_chain_unresolved_reasons(unresolved_classes):
    return [f'{CLASS_CHAIN_UNRESOLVED_REASON_PREFIX}{class_object}' for class_object in unresolved_classes]


def octree_box_padding(rules):
    padding_word = next(row['value'] for row in rules['rows'] if row['id'] == PHYSICS_VOLUME_OCTREE_BOX_RULE)['paddingFloat32']
    return struct.unpack('<f', int(padding_word, 16).to_bytes(4, 'little'))[0]


def padded_octree_box(level, volume, padding):
    if volume['brush'] is None:
        return None
    minimum, maximum, valid = read_model_body(level.adapter, level.reader, level.adapter.exports[volume['brush']['exportIndex'] - 1]).bounds
    if not valid:
        return None
    rows = static_matrix(volume['transform'])
    translation = [f32(rows[3][axis]) for axis in range(3)]
    corners = [[f32(sum(corner[row] * f32(rows[row][axis]) for row in range(3)) + translation[axis]) for axis in range(3)]
               for corner in ((x, y, z) for x in (minimum[0], maximum[0]) for y in (minimum[1], maximum[1]) for z in (minimum[2], maximum[2]))]
    return ([f32(min(corner[axis] for corner in corners) - padding) for axis in range(3)]
            + [f32(max(corner[axis] for corner in corners) + padding) for axis in range(3)])


def physics_volume_records(physics_volumes, level_actor_slots, collision, octree_box_of_volume):
    volumes_by_export = {volume['exportIndex']: volume for volume in collision['volumes']}
    records, reasons = [], set()
    for physics_volume in physics_volumes:
        volume = volumes_by_export.get(physics_volume.export_index)
        records.append({**physics_volume.to_record(), 'levelActorSlot': level_actor_slots.get(physics_volume.export_index),
                        'vols': None if volume is None else {'decision': volume['decision'], 'nodeCount': volume['nodeCount'],
                                                             'octreeBox': octree_box_of_volume(volume)}})
        reasons.add(physics_volume_join_reason(physics_volume, volume))
    return records, sorted(reasons - {None})


def referenced_object_name(field):
    return field.value.get('object') if isinstance(field.value, dict) else None


def level_physics_volume_reasons(level_infos, physics_volumes):
    physics_volume_objects = {physics_volume.object for physics_volume in physics_volumes}
    reasons = []
    for level_info in level_infos:
        field = next(field for field in level_info.fields if field.field == LEVEL_PHYSICS_VOLUME_FIELD)
        object_name = referenced_object_name(field)
        if field.provenance == UNRESOLVED_PROVENANCE or (object_name is not None and object_name not in physics_volume_objects):
            reasons.append(f'{LEVEL_PHYSICS_VOLUME_UNRESOLVED_REASON_PREFIX}{level_info.object}')
    return reasons


def terrain_intensity_map_outcome(package, terrain, neighbours_by_role, read_neighbour_intensity_maps):
    try:
        intensity_maps, seam_statuses = seam_rim_intensity_maps(read_terrain_intensity_maps(package, terrain), neighbours_by_role,
                                                                read_neighbour_intensity_maps)
    except FormatError as error:
        return [], 0, [f'{TERRAIN_INTENSITY_MAP_LAYOUT_UNREAD_REASON_PREFIX}{first_line_of_error(error)}'], []
    return terrain_intensity_map_arrays(intensity_maps), len(intensity_maps.times), [], seam_statuses


def neighbour_terrain_intensity_maps(client, neighbour_id):
    package = read_locked_map_package(client, neighbour_id, read_tile_map_lock_record(neighbour_id))
    return read_terrain_intensity_maps(package, native_terrain(package))


def lighting_seam_neighbours(read_neighbour_frame, unit, terrain, actors):
    terrain_actor = next(actor for actor in actors if actor['id'] == unit.terrain['id'])
    neighbours = seam_neighbours(read_neighbour_frame, unit.tile_id, terrain, serialized_location(terrain_actor), unit.config['seamNeighbours'])
    return {neighbour.role: neighbour for neighbour in neighbours}


def terrain_sector_lit_vertices_of_tile(native, unit, actors, class_defaults, sectors, rim_heights):
    require_terrain_not_inverted(next(actor for actor in actors if actor['id'] == unit.terrain['id']), class_defaults)
    points = terrain_points(native, read_height_samples(unit.raw_products, unit.terrain))
    edge_turn_words = read_topology_words(unit.raw_products, unit.terrain, native)['EdgeTurnBitmap']
    return terrain_sector_lit_vertices(native, points, edge_turn_words, sectors, rim_heights)


def terrain_sector_lit_vertex_outcome(native, unit, actors, class_defaults, sectors, rim_heights):
    try:
        sector_lit_vertices = terrain_sector_lit_vertices_of_tile(native, unit, actors, class_defaults, sectors, rim_heights)
    except FormatError as error:
        return [], 0, [f'{TERRAIN_SECTOR_LIT_VERTICES_UNREAD_REASON_PREFIX}{first_line_of_error(error)}']
    return terrain_sector_lit_vertex_arrays(sector_lit_vertices), sum(len(sector.rows) for sector in sector_lit_vertices), []


def spawned_default_physics_volume_record(class_defaults, rules):
    priority = next(row['value'] for row in rules['rows'] if row['id'] == SPAWNED_DEFAULT_PHYSICS_VOLUME_PRIORITY_RULE)
    if type(priority) is not int:
        raise FormatError(f'lighting rule {SPAWNED_DEFAULT_PHYSICS_VOLUME_PRIORITY_RULE} value must be an int32, not {priority!r}')
    return {'fields': [field.to_record() for field in spawned_default_physics_volume_fields(class_defaults)],
            'priority': {'value': priority, 'rule': SPAWNED_DEFAULT_PHYSICS_VOLUME_PRIORITY_RULE}}


def level_actor_slots_by_export_index(level):
    slots = {}
    for slot, reference in enumerate(level_actor_references(level)):
        if reference > 0:
            slots.setdefault(reference, slot)
    return slots


def fog_info_records(fog_infos, level_actor_slots):
    return [{**fog_info.to_record(), 'levelActorSlot': level_actor_slots.get(fog_info.export_index)} for fog_info in fog_infos]


def lighting_records(actors, level_actor_slots, zones, physics_volumes, spawned_default_physics_volume, rules):
    return {'schemaVersion': LIGHTING_RECORDS_SCHEMA_VERSION, 'kind': LIGHTING_RECORDS_KIND, 'lights': [light.to_record() for light in actors.lights],
            'fogInfos': fog_info_records(actors.fog_infos, level_actor_slots),
            'levelInfos': [level_info.to_record() for level_info in actors.level_infos], 'zones': [zone.to_record() for zone in zones],
            'physicsVolumes': physics_volumes, 'spawnedDefaultPhysicsVolume': spawned_default_physics_volume, 'rules': rules['rows']}


def terrain_lighting_counts(terrain_lighting, intensity_map_count, lit_vertex_count):
    sectors = terrain_lighting.sectors
    return {'terrainSectors': len(sectors), 'terrainSectorLights': sum(len(sector.lights) for sector in sectors),
            'terrainSectorLightsSkippedNotLight': terrain_lighting.skipped_not_light_entries,
            'terrainShadowMaps': sum(len(sector.shadow_maps) for sector in sectors), 'terrainIntensityMaps': intensity_map_count,
            'terrainSectorLitVertices': lit_vertex_count}


def tile_lighting_payload(package, unit, class_defaults, load_mesh_package, seam_rim_readers):
    level = read_level_model(package)
    model = level.model
    class_chains = reference_client_class_chains(class_defaults)
    zones = read_level_zones(package, level, class_defaults, class_chains)
    lightmaps = read_bsp_lightmaps(package, model)
    bsp_arrays, reasons, bsp_counts = bsp_lightmap_arrays(package, lightmaps, model, tile_node_ranges(unit.bsp, unit.chunk_plan), zones)
    actors = json.loads((unit.raw_products / 'actors.json').read_text(encoding='utf-8'))
    lighting_actors = read_lighting_actors(package, model, actors, class_chains)
    rebuild_arrays, rebuild_counts, rebuild_reasons = lightmap_rebuild_input_arrays(lightmaps, model, lighting_actors.lights)
    light_lists = read_static_mesh_light_lists(package, actors)
    terrain = native_terrain(package)
    terrain_lighting = contributing_terrain_lighting(package, class_chains, read_terrain_lighting(package, terrain))
    sectors = terrain_lighting.sectors
    neighbours_by_role = lighting_seam_neighbours(seam_rim_readers.read_neighbour_frame, unit, terrain, actors)
    lit_vertex_arrays, lit_vertex_count, lit_vertex_reasons = terrain_sector_lit_vertex_outcome(terrain, unit, actors, class_defaults, sectors,
                                                                                                stitched_rim_heights(neighbours_by_role))
    intensity_map_arrays, intensity_map_count, intensity_map_reasons, seam_statuses = terrain_intensity_map_outcome(
        package, terrain, neighbours_by_role, seam_rim_readers.read_neighbour_intensity_maps)
    rules = load_lighting_rules()
    level_actor_slots = level_actor_slots_by_export_index(level)
    physics_volumes, physics_volume_reasons = physics_volume_records(lighting_actors.physics_volumes, level_actor_slots, unit.collision,
                                                                     partial(padded_octree_box, level, padding=octree_box_padding(rules)))
    records = lighting_records(lighting_actors, level_actor_slots, zones, physics_volumes, spawned_default_physics_volume_record(class_defaults, rules), rules)
    light_list_fields = static_mesh_light_list_fields(package, actors, light_lists, class_defaults)
    ambient_zones = static_mesh_ambient_zones(package, model, zone_tags(zones), actors, level_actor_membership(level), class_defaults, unit.requests_by_reference,
                                              load_mesh_package)
    light_exports = {light.export_index for light in lighting_actors.lights}
    leaf_light_lists = static_leaf_light_lists(model)
    arrays = [*bsp_arrays, *rebuild_arrays, *static_mesh_light_list_arrays(light_lists, light_list_fields), *static_mesh_ambient_zone_arrays(ambient_zones),
              *static_mesh_hardware_receiver_arrays(ambient_zones, leaf_light_lists),
              *terrain_lighting_arrays(sectors), *lit_vertex_arrays, *intensity_map_arrays, lighting_records_array(records)]
    counts = {'bspLightmaps': {**bsp_counts, **rebuild_counts}, 'lights': len(lighting_actors.lights), 'fogInfos': len(lighting_actors.fog_infos),
              'levelInfos': len(lighting_actors.level_infos), 'zones': len(records['zones']),
              'physicsVolumes': len(records['physicsVolumes']), 'staticMeshLightLists': len(light_lists),
              'staticMeshSceneLights': sum(len(light_list.scene_lights) for light_list in light_lists),
              'staticMeshEnvironmentLights': sum(len(light_list.environment_lights) for light_list in light_lists),
              'staticMeshLightListsOrdinaryInputsUnresolved': sum(not fields.ordinary_inputs_resolved() for fields in light_list_fields),
              'staticMeshAmbientZoneActors': len(ambient_zones), 'staticMeshAmbientZonesUnresolved': sum(not row.resolved() for row in ambient_zones),
              'staticLeafLightLeaves': sum(1 for segment in leaf_light_lists if segment),
              **terrain_lighting_counts(terrain_lighting, intensity_map_count, lit_vertex_count)}
    chain_reasons = class_chain_unresolved_reasons(lighting_actors.unresolved_classes)
    ordinary_input_reasons = static_mesh_ordinary_inputs_unresolved_reasons(light_list_fields)
    ambient_zone_reasons = static_mesh_ambient_zones_unresolved_reasons(ambient_zones)
    leaf_light_reasons = leaf_light_class_reasons(package, leaf_light_lists, light_exports)
    volume_reasons = [*physics_volume_reasons, *level_physics_volume_reasons(lighting_actors.level_infos, lighting_actors.physics_volumes)]
    return arrays, sorted({*reasons, *rebuild_reasons, *volume_reasons, *chain_reasons, *intensity_map_reasons, *lit_vertex_reasons, *ordinary_input_reasons,
                           *ambient_zone_reasons, *leaf_light_reasons}), seam_statuses, counts


def run_lighting_step(project_root, client_root, tile_id):
    require_tile_id(tile_id)
    lock_record = read_tile_map_lock_record(tile_id)
    source_identity = {'path': tile_map_path(tile_id), 'sha256': lock_record['eSha256']}
    unit = lighting_unit(project_root, tile_id, lock_record)
    step_directory = unit.ledger.unit_step_directory(unit.unit_key)
    receipt_evidence = (step_directory / RECEIPT_RECORD_NAME).relative_to(unit.ledger.lane_folder).as_posix()
    step_evidence = step_directory.relative_to(unit.ledger.lane_folder).as_posix()
    if unit.ledger.is_sealed(unit.unit_key, unit.fingerprint):
        product = json.loads(lighting_product_path(unit.ledger, unit.unit_key).read_text(encoding='utf-8'))
        return tile_lighting_row(tile_id, source_identity, product['gapRows'], receipt_evidence)
    if unit.bsp is None or unit.collision is None:
        raise FormatError(f'lighting of {unit.unit_key} needs sealed bsp and collision units; run --step bsp and --step collision first')
    client = Path(client_root).resolve()
    package = read_locked_map_package(client, tile_id, lock_record)
    class_defaults = ClassDefaults(lane_work_root(project_root, WORLD_LANE_NAME), ReferenceClientClassScripts(client))
    try:
        arrays, reasons, seam_statuses, counts = tile_lighting_payload(
            package, unit, class_defaults, StaticMeshPackages(require_reference_client(client)),
            SeamRimReaders(partial(sealed_tile_seam_frame, project_root, client), partial(neighbour_terrain_intensity_maps, client)))
    except LevelModelLayoutError as error:
        return tile_step_row(tile_id, LIGHTING_STEP_NAME, GAP_STATUS, error.reason, source_identity, step_evidence)
    except FormatError as error:
        return tile_step_row(tile_id, LIGHTING_STEP_NAME, FAILED_STATUS, conversion_failure_reason(error), source_identity, step_evidence)
    payload_bytes = typed_payload_byte_count(arrays)
    if payload_bytes > MAX_PAYLOAD:
        return tile_step_row(tile_id, LIGHTING_STEP_NAME, FAILED_STATUS, LIGHTING_PAYLOAD_TOO_LARGE_REASON, source_identity, step_evidence)
    metadata = {'sourceSha256': lock_record['eSha256'], 'converterVersion': lighting_converter_version()}
    products_directory = unit.ledger.begin(unit.unit_key, unit.fingerprint) / PRODUCTS_FOLDER_NAME
    products_directory.mkdir()
    resource, outputs = write_tile_typed_payload_resource(lane_store_root(project_root, WORLD_LANE_NAME), TILE_LIGHTING_FOLDER, arrays, metadata)
    gap_rows = lighting_gap_rows(tile_id, source_identity, receipt_evidence, reasons, seam_statuses)
    product = {'tileId': tile_id, 'resource': resource, 'payloadBytes': payload_bytes, 'counts': counts, 'gapRows': gap_rows}
    product_payload = json_bytes(product)
    product_path = products_directory / LIGHTING_PRODUCT_NAME
    product_path.write_bytes(product_payload)
    outputs.append({'path': product_path.relative_to(unit.ledger.lane_folder).as_posix(), 'sha256': sha256_hex(product_payload),
                    'bytes': len(product_payload)})
    unit.ledger.seal(unit.unit_key, unit.fingerprint, {'config': unit.config, 'inputs': unit.inputs, 'outputs': outputs, 'gapRows': gap_rows})
    return tile_lighting_row(tile_id, source_identity, gap_rows, receipt_evidence)
