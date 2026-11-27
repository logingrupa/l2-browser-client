import json
from pathlib import Path

from native_assets import implementation_hash
from native_assets_lib.gltf import json_bytes
from native_catalog.ue2 import FormatError
from native_store.verified_file_writes import sha256_hex
from native_store.store_paths import lane_store_root, lane_work_root
from native_store.unit_ledger import RECEIPT_RECORD_NAME, UnitLedger, locked_input_records
from native_store.tile_manifest_validation import load_tile_manifest_vocabulary
from world.locked_input_receipt import receipt_with_current_version_config_and_locked_inputs
from world.native_material_listings import (publish_native_material_listing, publish_terrain_quad_layer_bits, terrain_materials_listing,
                                            unique_native_material_files)
from world.raw_map_step import PRODUCTS_FOLDER_NAME, read_tile_map_lock_record, require_tile_id, tile_map_path, tile_step_row, tile_unit_key
from world.surface_material_programs import (material_outcome_gap_rows, material_package_paths, material_program_outcome, program_root_is_ported,
                                             world_material_sources)
from world.terrain_chunk_step import sealed_terrain_chunks
from world.terrain_sector_layer_groups import quad_layer_bits_little_endian_bytes
from world.terrain_tile_layer_selection import quads_with_layer_bit, select_tile_layer_groups, tile_layer_selection_gap_rows
from world.world_lane_names import WORLD_LANE_NAME
from world.tile_census_validation import GAP_STATUS

TERRAIN_MATERIAL_STEP_ALGORITHM_VERSION = 2
TERRAIN_MATERIAL_STEP_NAME = 'terrain-material'
TERRAIN_MATERIAL_PRODUCT_NAME = 'terrain-materials.json'


class TerrainMaterialStepError(ValueError):
    pass


def terrain_material_ledger(project_root):
    return UnitLedger(lane_work_root(project_root, WORLD_LANE_NAME), TERRAIN_MATERIAL_STEP_NAME, TERRAIN_MATERIAL_STEP_ALGORITHM_VERSION)


def terrain_material_unit_config(project_root, tile_id, lock_record):
    terrain_unit, _, _ = sealed_terrain_chunks(project_root, tile_id, lock_record)
    return {'terrainFingerprint': terrain_unit.fingerprint, 'converterSha256': implementation_hash(), 'tileManifestVocabularySha256': load_tile_manifest_vocabulary().sha256}


def terrain_material_product_path(ledger, unit_key):
    return ledger.unit_step_directory(unit_key) / PRODUCTS_FOLDER_NAME / TERRAIN_MATERIAL_PRODUCT_NAME


def sealed_terrain_material(project_root, tile_id, lock_record):
    ledger, unit_key = terrain_material_ledger(project_root), tile_unit_key(tile_id)
    config = terrain_material_unit_config(project_root, tile_id, lock_record)
    receipt = receipt_with_current_version_config_and_locked_inputs(ledger, unit_key, tile_id, config)
    if receipt is None:
        return None, None
    return receipt['fingerprint'], json.loads(terrain_material_product_path(ledger, unit_key).read_text(encoding='utf-8'))


def tile_terrain_material_row(tile_id, source_identity, gap_rows, evidence):
    if gap_rows:
        return tile_step_row(tile_id, TERRAIN_MATERIAL_STEP_NAME, GAP_STATUS, gap_rows[0]['reason'], source_identity, evidence)
    return tile_step_row(tile_id, TERRAIN_MATERIAL_STEP_NAME, 'pass', None, source_identity, evidence)


def valid_prefix_terrain_layers(terrain_chunks):
    layer_lists = [chunk['layers'] for chunk in terrain_chunks]
    if any(layers != layer_lists[0] for layers in layer_lists[1:]):
        raise TerrainMaterialStepError('terrain chunks of one tile list different layers')
    return layer_lists[0] if layer_lists else []


def terrain_layer_identities(layers):
    identities = {}
    for layer in layers:
        for identity in (layer['texture'], layer['alphaMap']):
            identities.setdefault(identity.casefold(), identity)
    return sorted(identities.values(), key=lambda identity: (identity.casefold(), identity))


def listed_terrain_layer(layer, outcomes_by_identity, groups):
    texture, alpha_map = (outcomes_by_identity[layer[field].casefold()] for field in ('texture', 'alphaMap'))
    ported = all(outcome.program is not None and program_root_is_ported(outcome.program) for outcome in (texture, alpha_map))
    return {'index': layer['index'], 'texture': layer['texture'], 'textureProgram': texture.program_record, 'alphaMap': layer['alphaMap'],
            'alphaMapProgram': alpha_map.program_record, 'useAlpha': layer['useAlpha'], 'rootsPorted': ported,
            'gapReasons': sorted({*texture.gap_reasons, *alpha_map.gap_reasons}),
            'drawnQuads': quads_with_layer_bit(groups.quad_layer_bits, layer['index']),
            'unresolvedQuads': quads_with_layer_bit(groups.unresolved_quad_layer_bits, layer['index'])}


def run_terrain_material_step(project_root, client_root, tile_id):
    require_tile_id(tile_id)
    lock_record = read_tile_map_lock_record(tile_id)
    source_identity = {'path': tile_map_path(tile_id), 'sha256': lock_record['eSha256']}
    ledger, unit_key = terrain_material_ledger(project_root), tile_unit_key(tile_id)
    receipt_evidence = (ledger.unit_step_directory(unit_key) / RECEIPT_RECORD_NAME).relative_to(ledger.lane_folder).as_posix()
    config = terrain_material_unit_config(project_root, tile_id, lock_record)
    if receipt_with_current_version_config_and_locked_inputs(ledger, unit_key, tile_id, config) is not None:
        product = json.loads(terrain_material_product_path(ledger, unit_key).read_text(encoding='utf-8'))
        return tile_terrain_material_row(tile_id, source_identity, product['gapRows'], receipt_evidence)
    terrain_unit, terrain_chunks, _ = sealed_terrain_chunks(project_root, tile_id, lock_record)
    prefix_layers = valid_prefix_terrain_layers(terrain_chunks)
    if not prefix_layers:
        raise FormatError(f'terrain-material of {unit_key} has no valid-prefix terrain layer')
    sources = world_material_sources(Path(client_root).resolve(), project_root)
    groups = select_tile_layer_groups(client_root, tile_id, lock_record, terrain_unit, prefix_layers, sources)
    drawn_layer_indices = set(groups.drawn_layers())
    layers = [layer for layer in prefix_layers if layer['index'] in drawn_layer_indices]
    if not layers:
        raise FormatError(f'terrain-material of {unit_key} has no drawn terrain layer')
    identities = terrain_layer_identities(layers)
    outcomes = {identity: material_program_outcome(identity, *sources) for identity in identities}
    outcomes_by_identity = {identity.casefold(): outcome for identity, outcome in outcomes.items()}
    inputs = locked_input_records(sorted({tile_map_path(tile_id), *material_package_paths(sources.map_sources, terrain_layer_identities(prefix_layers))}))
    fingerprint = ledger.unit_fingerprint([record['sha256'] for record in inputs], config)
    listed_layers = [listed_terrain_layer(layer, outcomes_by_identity, groups) for layer in layers]
    unconverted_layers = {layer['index'] for layer in listed_layers if not layer['rootsPorted']}
    gap_rows = [*material_outcome_gap_rows(tile_id, TERRAIN_MATERIAL_STEP_NAME, source_identity, receipt_evidence, outcomes),
                *tile_layer_selection_gap_rows(tile_id, TERRAIN_MATERIAL_STEP_NAME, source_identity, receipt_evidence, groups, unconverted_layers)]
    products_directory = ledger.begin(unit_key, fingerprint) / PRODUCTS_FOLDER_NAME
    products_directory.mkdir()
    store_root = lane_store_root(project_root, WORLD_LANE_NAME)
    (quad_layer_bits, unresolved_quad_layer_bits), bits_pins = publish_terrain_quad_layer_bits(
        store_root, quad_layer_bits_little_endian_bytes(groups.quad_layer_bits), quad_layer_bits_little_endian_bytes(groups.unresolved_quad_layer_bits),
        groups.width, groups.height)
    material_files = unique_native_material_files(f'tile {tile_id}', [*(outcome.store_outputs for outcome in outcomes.values()), bits_pins])
    relative_path, payload = terrain_materials_listing(tile_id, listed_layers, quad_layer_bits, unresolved_quad_layer_bits, groups.quads_without_layer,
                                                       material_files)
    listing, store_records = publish_native_material_listing(store_root, relative_path, payload, material_files)
    product = {'tileId': tile_id, 'listing': listing, 'layerCount': len(layers), 'convertedLayerCount': len(layers) - len(unconverted_layers),
               'gapRows': gap_rows}
    product_payload = json_bytes(product)
    product_path = products_directory / TERRAIN_MATERIAL_PRODUCT_NAME
    product_path.write_bytes(product_payload)
    outputs = [{**record, 'path': (store_root / record['path']).relative_to(store_root.parent).as_posix()} for record in store_records]
    outputs.append({'path': product_path.relative_to(ledger.lane_folder).as_posix(), 'sha256': sha256_hex(product_payload),
                    'bytes': len(product_payload)})
    ledger.seal(unit_key, fingerprint, {'config': config, 'inputs': inputs, 'outputs': outputs, 'gapRows': gap_rows})
    return tile_terrain_material_row(tile_id, source_identity, gap_rows, receipt_evidence)
