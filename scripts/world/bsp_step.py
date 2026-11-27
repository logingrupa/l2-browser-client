import json
from pathlib import Path

from native_assets import implementation_hash
from native_assets_lib.class_defaults import ReferenceClientClassScripts
from native_assets_lib.gltf import json_bytes
from native_store.catalog_writer import StoreFileEntry, add_store_file_entry
from native_store.verified_file_writes import sha256_hex
from native_store.gap_rows import QUALIFIED_OBJECT_NAME_PATTERN
from native_store.store_file_publish import publish_store_files
from native_store.store_paths import lane_store_root, lane_work_root
from native_store.unit_ledger import RECEIPT_RECORD_NAME, UnitLedger, locked_input_records
from native_store.tile_manifest_validation import load_tile_manifest_vocabulary
from world.bsp_chunk_geometry import (BspPolygonError, build_chunk_sections, chunk_bsp_glb, chunk_bsp_record, drawn_node_indices,
                                      fan_triangle_indices, load_bsp_poly_flags, node_source_polygon, poly_flags_recipe_sha256,
                                      untraced_show_flag_route_exits, water_snap_plan)
from world.bsp_chunk_pieces import chunk_grid, clip_node_to_chunk_grid
from world.bsp_lightmaps import lightmap_texture_of_record, read_bsp_lightmaps
from world.bsp_material_mapping_size import surface_material_identities
from world.bsp_model_licensee_rules import read_bsp_model_licensee_rules
from world.bsp_surface_materials import convert_surface_material
from world.level_model import LevelModelLayoutError, read_level_model, reviewed_level_model_layout
from world.level_zones import outdoor_zone_indices, read_level_zones, sky_zone_indices
from world.light_actors import reference_client_class_chains
from world.locked_input_receipt import receipt_with_current_version_config_and_locked_inputs
from world.native_terrain_sectors import native_terrain
from world.raw_map_step import PRODUCTS_FOLDER_NAME, read_tile_map_lock_record, require_tile_id, tile_map_path, tile_step_row, tile_unit_key
from world.error_detail import conversion_failure_reason
from world.static_placement import ClassDefaults
from world.static_placement_plan import chunk_rectangles
from world.surface_material_programs import material_gap_row_status, world_material_sources
from world.world_lane_names import WORLD_LANE_NAME
from world.tile_census_validation import GAP_STATUS
from world.tile_step_gap_rows import FAILED_STATUS
from world.tile_chunk_plan import read_locked_map_package, sealed_chunk_plan

BSP_STEP_ALGORITHM_VERSION = 10
BSP_STEP_NAME = 'bsp'
BSP_CHUNKS_PRODUCT_NAME = 'bsp-chunks.json'
CHUNK_BSP_FOLDER = 'native-tile-chunk-bsp'
CHUNK_BSP_RESOURCE_NAME = 'bsp.glb'
BSP_NODE_OUTSIDE_CHUNK_GRID_REASON = 'bsp-node-outside-chunk-grid'
BSP_SHOW_FLAG_ROUTE_UNTRACED_REASON_PREFIX = 'bsp-show-flag-route-untraced:'
RAW_MANIFEST_PRODUCT_NAME = 'manifest.json'


def bsp_ledger(project_root):
    return UnitLedger(lane_work_root(project_root, WORLD_LANE_NAME), BSP_STEP_NAME, BSP_STEP_ALGORITHM_VERSION)


def chunk_bsp_store_path(glb_sha256):
    return f'maps/{glb_sha256}/{CHUNK_BSP_FOLDER}/{CHUNK_BSP_RESOURCE_NAME}'


def tile_level_model_layout(raw_products):
    native_package = json.loads((raw_products / RAW_MANIFEST_PRODUCT_NAME).read_text(encoding='utf-8'))['nativePackage']
    try:
        return reviewed_level_model_layout(native_package, RAW_MANIFEST_PRODUCT_NAME)
    except LevelModelLayoutError:
        return None


def bsp_unit_config(chunks_fingerprint, level_model_layout):
    return {'chunksFingerprint': chunks_fingerprint, 'converterSha256': implementation_hash(), 'polyFlagsSha256': poly_flags_recipe_sha256(),
            'levelModelLayout': level_model_layout, 'levelModelRulesSha256': read_bsp_model_licensee_rules()['sha256'],
            'tileManifestVocabularySha256': load_tile_manifest_vocabulary().sha256}


def bsp_product_path(ledger, unit_key):
    return ledger.unit_step_directory(unit_key) / PRODUCTS_FOLDER_NAME / BSP_CHUNKS_PRODUCT_NAME


def sealed_bsp_unit_config(project_root, tile_id, lock_record):
    chunks_fingerprint, raw_products, _ = sealed_chunk_plan(project_root, tile_id, lock_record)
    return bsp_unit_config(chunks_fingerprint, tile_level_model_layout(raw_products))


def sealed_bsp_chunks(project_root, tile_id, lock_record):
    ledger, unit_key = bsp_ledger(project_root), tile_unit_key(tile_id)
    receipt = receipt_with_current_version_config_and_locked_inputs(ledger, unit_key, tile_id, sealed_bsp_unit_config(project_root, tile_id, lock_record))
    if receipt is None:
        return None, None
    return receipt['fingerprint'], json.loads(bsp_product_path(ledger, unit_key).read_text(encoding='utf-8'))


def tile_bsp_row(tile_id, source_identity, gap_rows, evidence):
    if gap_rows:
        return tile_step_row(tile_id, BSP_STEP_NAME, GAP_STATUS, gap_rows[0]['reason'], source_identity, evidence)
    return tile_step_row(tile_id, BSP_STEP_NAME, 'pass', None, source_identity, evidence)


def object_gap_row(tile_id, source_identity, evidence, status, reason, object_name):
    identity = {**source_identity, 'object': object_name} if QUALIFIED_OBJECT_NAME_PATTERN.fullmatch(object_name or '') else source_identity
    return tile_step_row(tile_id, BSP_STEP_NAME, status, reason, identity, evidence)


class BspGapRows:
    def __init__(self, tile_id, source_identity, evidence):
        self.tile_id, self.source_identity, self.evidence = tile_id, source_identity, evidence
        self.rows_by_identity = {}

    def add(self, status, reason, object_name):
        row = object_gap_row(self.tile_id, self.source_identity, self.evidence, status, reason, object_name)
        self.rows_by_identity.setdefault((reason, object_name or ''), row)
        return self.rows_by_identity[(reason, object_name or '')]

    def rows(self):
        return [self.rows_by_identity[key] for key in sorted(self.rows_by_identity, key=lambda key: (key[1].casefold(), key[0]))]


def node_brush_actor_name(model, package, index):
    return package.object_name(model.surfs[model.nodes[index].i_surf].actor)


def has_drawable_winding(model, package, index, gaps):
    node = model.nodes[index]
    try:
        fan_triangle_indices(node_source_polygon(model, node), node.plane[:3], 0, index)
    except BspPolygonError as error:
        gaps.add(FAILED_STATUS, conversion_failure_reason(error), node_brush_actor_name(model, package, index))
        return False
    return True


def add_untraced_show_flag_route_gaps(model, package, node_indices, flags, gaps):
    for index in node_indices:
        for route_flag in untraced_show_flag_route_exits(model, model.nodes[index], flags):
            gaps.add(GAP_STATUS, f'{BSP_SHOW_FLAG_ROUTE_UNTRACED_REASON_PREFIX}{route_flag:#010x}', node_brush_actor_name(model, package, index))


def chunk_grid_pieces(model, package, node_indices, rectangles, gaps):
    grid, pieces_by_chunk = chunk_grid(rectangles), {rectangle.chunk_id: [] for rectangle in rectangles}
    for index in node_indices:
        clip = clip_node_to_chunk_grid(index, node_source_polygon(model, model.nodes[index]), grid)
        if clip.outside_grid:
            gaps.add(GAP_STATUS, BSP_NODE_OUTSIDE_CHUNK_GRID_REASON, node_brush_actor_name(model, package, index))
        if clip.pieces and has_drawable_winding(model, package, index, gaps):
            for chunk_id, piece in clip.pieces.items():
                pieces_by_chunk[chunk_id].append(piece)
    return pieces_by_chunk


def surface_materials(identities, sources):
    return {identity: convert_surface_material(identity, *sources)
            for identity in sorted(identities, key=lambda identity: (identity.casefold(), identity))}


def write_chunk_glbs(project_root, chunk_glbs):
    store_root = lane_store_root(project_root, WORLD_LANE_NAME)
    store_files = {}
    for glb in chunk_glbs.values():
        glb_sha256 = sha256_hex(glb)
        add_store_file_entry(store_files, StoreFileEntry(chunk_bsp_store_path(glb_sha256), glb, glb_sha256))
    publish_store_files(store_root, store_files)
    return [{'path': (store_root / entry.relative).relative_to(store_root.parent).as_posix(), 'sha256': entry.expected_sha256,
             'bytes': len(entry.payload)} for entry in sorted(store_files.values())]


def surface_material_files(outcomes):
    records = {record['path']: record for outcome in outcomes.values() for record in outcome.store_outputs}
    return [records[path] for path in sorted(records)]


def material_store_outputs(project_root, material_files):
    store_root = lane_store_root(project_root, WORLD_LANE_NAME)
    return [{**record, 'path': (store_root / record['path']).relative_to(store_root.parent).as_posix()} for record in material_files]


def chunk_records(level, chunk_plan, pieces_by_chunk, identities, outcomes, flags, lightmap_textures, gaps):
    records, glbs = {}, {}
    materials = {identity: outcome.material for identity, outcome in outcomes.items()}
    snap_plan = water_snap_plan(level.model, flags)
    for chunk in chunk_plan['chunks']:
        chunk_id, pieces = chunk['chunkId'], pieces_by_chunk.get(chunk['chunkId'], [])
        used = sorted({identities[level.model.nodes[piece.node].i_surf] for piece in pieces})
        material_gaps = [gaps.add(material_gap_row_status(reason), reason, identity)
                         for identity in used for reason in outcomes[identity].gap_reasons]
        if not pieces:
            records[chunk_id] = chunk_bsp_record(chunk_id, None, None, None, 0, [], [], 0, [])
            continue
        sections = build_chunk_sections(level.model, pieces, identities, flags, lightmap_textures)
        glb, section_records, node_ranges, triangle_count = chunk_bsp_glb(level.model, chunk_id, sections, materials, snap_plan)
        glbs[chunk_id] = glb
        records[chunk_id] = chunk_bsp_record(chunk_id, '/l2/' + chunk_bsp_store_path(sha256_hex(glb)), sha256_hex(glb), glb, len(pieces),
                                             section_records, node_ranges, triangle_count, material_gaps)
    return records, glbs


def run_bsp_step(project_root, client_root, tile_id):
    require_tile_id(tile_id)
    lock_record = read_tile_map_lock_record(tile_id)
    source_identity = {'path': tile_map_path(tile_id), 'sha256': lock_record['eSha256']}
    chunks_fingerprint, raw_products, chunk_plan = sealed_chunk_plan(project_root, tile_id, lock_record)
    config = bsp_unit_config(chunks_fingerprint, tile_level_model_layout(raw_products))
    ledger, unit_key = bsp_ledger(project_root), tile_unit_key(tile_id)
    step_directory = ledger.unit_step_directory(unit_key)
    receipt_evidence = (step_directory / RECEIPT_RECORD_NAME).relative_to(ledger.lane_folder).as_posix()
    step_evidence = step_directory.relative_to(ledger.lane_folder).as_posix()
    if receipt_with_current_version_config_and_locked_inputs(ledger, unit_key, tile_id, config) is not None:
        return tile_bsp_row(tile_id, source_identity, json.loads(bsp_product_path(ledger, unit_key).read_text(encoding='utf-8'))['gapRows'],
                            receipt_evidence)
    client = Path(client_root).resolve()
    package = read_locked_map_package(client, tile_id, lock_record)
    class_work_root, class_scripts = lane_work_root(project_root, WORLD_LANE_NAME), ReferenceClientClassScripts(client)
    try:
        level = read_level_model(package)
        rectangles = chunk_rectangles(chunk_plan, native_terrain(package))
        class_defaults = ClassDefaults(class_work_root, class_scripts)
        zones = read_level_zones(package, level, class_defaults, reference_client_class_chains(class_defaults))
        lightmap_textures = lightmap_texture_of_record(read_bsp_lightmaps(package, level.model), level.model)
        identities = surface_material_identities(package, level.model, class_work_root, class_scripts)
    except LevelModelLayoutError as error:
        return tile_step_row(tile_id, BSP_STEP_NAME, GAP_STATUS, error.reason, source_identity, step_evidence)
    except ValueError as error:
        return tile_step_row(tile_id, BSP_STEP_NAME, FAILED_STATUS, conversion_failure_reason(error), source_identity, step_evidence)
    gaps, flags, sky_zones = BspGapRows(tile_id, source_identity, receipt_evidence), load_bsp_poly_flags(), sky_zone_indices(zones)
    outdoor_zones = outdoor_zone_indices(zones)
    drawn = drawn_node_indices(level.model, flags, sky_zones)
    add_untraced_show_flag_route_gaps(level.model, package, drawn, flags, gaps)
    pieces_by_chunk = chunk_grid_pieces(level.model, package, drawn, rectangles, gaps)
    used_identities = {identities[level.model.nodes[piece.node].i_surf] for pieces in pieces_by_chunk.values() for piece in pieces}
    sources = world_material_sources(client, project_root)
    outcomes = surface_materials(used_identities, sources)
    inputs = locked_input_records(sorted({tile_map_path(tile_id), *sources.map_sources.dependencies}))
    fingerprint = ledger.unit_fingerprint([record['sha256'] for record in inputs], config)
    records, glbs = chunk_records(level, chunk_plan, pieces_by_chunk, identities, outcomes, flags, lightmap_textures, gaps)
    gap_rows, material_files = gaps.rows(), surface_material_files(outcomes)
    product = {'tileId': tile_id, 'levelModel': level.binding['model'], 'nodeCount': len(level.model.nodes), 'drawnNodeCount': len(drawn),
               'outdoorZones': sorted(outdoor_zones), 'skyZones': sorted(sky_zones), 'chunks': records,
               'materials': [{'identity': identity, 'program': outcome.material.program, 'textured': outcome.material.png is not None,
                              'mappingSize': None if outcome.material.mapping_size is None else list(outcome.material.mapping_size),
                              'translucent': outcome.material.translucent, 'gapReasons': outcome.gap_reasons}
                             for identity, outcome in sorted(outcomes.items())],
               'materialFiles': material_files, 'gapRows': gap_rows}
    products_directory = ledger.begin(unit_key, fingerprint) / PRODUCTS_FOLDER_NAME
    products_directory.mkdir()
    outputs = write_chunk_glbs(project_root, glbs) + material_store_outputs(project_root, material_files)
    product_payload = json_bytes(product)
    product_path = products_directory / BSP_CHUNKS_PRODUCT_NAME
    product_path.write_bytes(product_payload)
    outputs.append({'path': product_path.relative_to(ledger.lane_folder).as_posix(), 'sha256': sha256_hex(product_payload), 'bytes': len(product_payload)})
    ledger.seal(unit_key, fingerprint, {'config': config, 'inputs': inputs, 'outputs': outputs, 'gapRows': gap_rows})
    return tile_bsp_row(tile_id, source_identity, gap_rows, receipt_evidence)
