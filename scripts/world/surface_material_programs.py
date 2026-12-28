from pathlib import Path
import subprocess
from typing import NamedTuple

from native_assets import UMODEL, Converter
from native_assets_lib.class_defaults import ReferenceClientClassScripts
from native_assets_lib.material_graph import read_material_graph
from native_assets_lib.material_program import derive_material_program
from native_assets_lib.material_resources import write_material_program_record
from native_assets_lib.texture_png_alpha import texture_source_or_unsupported
from native_catalog.ue2 import FormatError
from native_store.catalog_writer import MATERIAL_EXPORT_INDEX_SEPARATOR
from native_store.gap_rows import QUALIFIED_OBJECT_NAME_PATTERN
from native_store.store_paths import StorePathError, lane_store_root, lane_work_root
from world.class_default_reads import kept_material_class_defaults
from world.map_sources import MapSources
from world.raw_map_step import tile_step_row
from world.material_texture_images import (material_texture_image_pins, material_texture_png_with_native_levels, reviewed_texture_nodes,
                                           write_material_texture_images)
from world.material_texture_png_cache import cached_material_texture_png
from world.error_detail import conversion_failure_reason
from world.static_mesh_converter_folder import STATIC_MESH_CONVERTER_FOLDER
from world.world_lane_names import WORLD_LANE_NAME
from world.tile_census_validation import GAP_STATUS
from world.tile_step_gap_rows import FAILED_STATUS

UNPORTED_NODE_STATUS = 'unported'
MATERIAL_GAP_REASON_PREFIX = 'material-'
MATERIAL_CONVERSION_ERRORS = (ValueError, subprocess.TimeoutExpired)


class WorldMaterialSources(NamedTuple):
    map_sources: object
    converter: object
    class_work_root: Path
    class_scripts: object
    store_root: Path


class MaterialProgramOutcome(NamedTuple):
    program: dict | None
    program_record: dict | None
    gap_reasons: list
    store_outputs: list
    texture_pngs_by_object: dict


def world_material_sources(client, project_root):
    converter = Converter(client, lane_work_root(project_root, WORLD_LANE_NAME) / STATIC_MESH_CONVERTER_FOLDER, UMODEL, project_root=project_root)
    return WorldMaterialSources(MapSources(client), converter, lane_work_root(project_root, WORLD_LANE_NAME), ReferenceClientClassScripts(client),
                                lane_store_root(project_root, WORLD_LANE_NAME))


def material_package_paths(map_sources, identities):
    return sorted({paths[0] for identity in identities if len(paths := map_sources.paths.get(identity.split('.')[0].casefold(), [])) == 1})


def material_package_and_exports_at_path(map_sources, path):
    candidates = map_sources.paths.get(path.split('.')[0].casefold(), [])
    if len(candidates) != 1:
        raise FormatError(f'material package missing or ambiguous: {path}')
    package = map_sources.get(candidates[0])
    return package, [item for item in package.exports if item['object'].casefold() == path.casefold()]


def material_source_identity(map_sources, path, export_index):
    if export_index is None:
        return path
    try:
        _, matches = material_package_and_exports_at_path(map_sources, path)
    except FormatError:
        return path
    if [item['exportIndex'] for item in matches] == [export_index]:
        return path
    return f'{path}{MATERIAL_EXPORT_INDEX_SEPARATOR}{export_index}'


def resolve_material_export(map_sources, identity):
    path, separator, export_index_text = identity.partition(MATERIAL_EXPORT_INDEX_SEPARATOR)
    package, matches = material_package_and_exports_at_path(map_sources, path)
    if separator:
        matches = [item for item in matches if str(item['exportIndex']) == export_index_text]
    if len(matches) != 1:
        raise FormatError(f'material export missing or ambiguous: {identity}')
    return package, matches[0]


def material_gap_row_status(reason):
    return GAP_STATUS if reason.startswith(MATERIAL_GAP_REASON_PREFIX) else FAILED_STATUS


def root_program_node(program):
    return next(node for node in program['nodes'] if node['id'] == program['root'])


def program_root_is_ported(program):
    return root_program_node(program)['status'] != UNPORTED_NODE_STATUS


def material_texture_pngs(package, graph, converter):
    pngs_by_node, gap_reasons = {}, []
    for node in reviewed_texture_nodes(graph):
        texture_export = package.exports[node['exportIndex'] - 1]
        try:
            png = cached_material_texture_png(converter, node['object'], package.source_hash)
        except MATERIAL_CONVERSION_ERRORS as error:
            gap_reasons.append(conversion_failure_reason(error))
            continue
        pngs_by_node[node['object']], level_gap_reason = material_texture_png_with_native_levels(
            png, lambda: texture_source_or_unsupported(package, texture_export))
        if level_gap_reason is not None:
            gap_reasons.append(level_gap_reason)
    return pngs_by_node, gap_reasons


def material_program_outcome(identity, map_sources, converter, class_work_root, class_scripts, store_root):
    try:
        package, item = resolve_material_export(map_sources, identity)
        graph = read_material_graph(package, item)
        pngs_by_node, texture_gap_reasons = material_texture_pngs(package, graph, converter)
        program = derive_material_program(graph, kept_material_class_defaults(graph, class_work_root, class_scripts),
                                          texture_images=material_texture_image_pins(pngs_by_node))
        program_record, program_files = write_material_program_record(store_root, graph, program)
        store_outputs = [*program_files, *write_material_texture_images(store_root, pngs_by_node)]
    except StorePathError:
        raise
    except MATERIAL_CONVERSION_ERRORS as error:
        return MaterialProgramOutcome(None, None, [conversion_failure_reason(error)], [], {})
    return MaterialProgramOutcome(program, program_record, sorted({*program['gapReasons'], *texture_gap_reasons}), store_outputs, pngs_by_node)


def material_outcome_gap_rows(tile_id, step_name, source_identity, evidence, outcomes):
    rows = []
    for identity, outcome in outcomes.items():
        object_identity = {**source_identity, 'object': identity} if QUALIFIED_OBJECT_NAME_PATTERN.fullmatch(identity) else source_identity
        rows.extend(tile_step_row(tile_id, step_name, GAP_STATUS if reason.startswith(MATERIAL_GAP_REASON_PREFIX) else FAILED_STATUS, reason,
                                  object_identity, evidence)
                    for reason in outcome.gap_reasons)
    return rows
