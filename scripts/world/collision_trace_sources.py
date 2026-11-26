import json
from pathlib import Path
from typing import NamedTuple

from native_catalog.ue2 import FormatError, Reader
from native_store.verified_file_writes import sha256_hex
from world.collision_trace_payload_groups import (EMPTY_COLLISION_TREE_ASSET_SHA256, NO_COLLISION_TREE, TRACE_FLAG_PAYLOAD_FIELDS,
                                                  collision_tree_asset_arrays)
from world.error_detail import first_line_of_error
from world.level_actors import serialized_delete_flags
from world.static_collision_sources import CONSTANTS_ROW_FIELDS, CONSTANTS_ROW_STATUSES, require_string_records, resolve_actor_flags
from world.static_mesh_collision_tree import (MINIMUM_COOKED_TREE_INTERNAL_VERSION, StaticMeshCollisionTree, read_static_mesh_collision_tree,
                                              require_collision_tree_indices)
from world.static_mesh_vertex_streams import REVIEWED_COLOUR_STREAM_LAYOUTS, static_mesh_export
from world.static_placement_plan import PLACEMENT_OUTSIDE_CHUNK_GRID_REASON
from world.typed_payload import TYPED_PAYLOAD_ASSET_NAME, TYPED_PAYLOAD_PAYLOAD_NAME, typed_payload_asset, write_typed_payload_asset

COLLISION_TRACE_RULES_PATH = Path(__file__).resolve().parents[2] / 'recipes' / 'world' / 'collision-trace-rules.json'
COLLISION_TRACE_RULES_SCHEMA_VERSION = 1
COLLISION_TRACE_RULES_DOCUMENT_FIELDS = frozenset({'schemaVersion', 'traceFlagFields', 'traceCylinderRouteField', 'rules'})
TRACE_FLAG_FIELD_RECORD_FIELDS = frozenset({'payloadField', 'field'})
TRACE_FLAG_UNRESOLVED_REASON_PREFIX = 'collision-trace-flag-unresolved:'
TRACE_ROUTE_UNPORTED_REASON_PREFIX = 'collision-trace-route-unported:'
TRACE_TREE_UNSTAGED_REASON_PREFIX = 'collision-trace-tree-unstaged:'
TRACE_TRANSFORM_UNREADABLE_REASON = 'collision-trace-transform-unreadable'
TREE_LAYOUT_UNREVIEWED_DETAIL_PREFIX = 'static-mesh-collision-tree-layout-unreviewed:'
TREE_UNREAD_DETAIL_PREFIX = 'static-mesh-collision-tree-unread:'
TREE_REBUILT_AT_LOAD_DETAIL_PREFIX = 'static-mesh-collision-tree-rebuilt-at-load:'
STATIC_MESH_REQUEST_MISSING_DETAIL = 'static-mesh-request-missing'
CYLINDER_ROUTE = 'cylinder'
COLLISION_MODEL_ROUTE = 'CollisionModel'
DELETE_FLAG_EXCLUSION = 'delete-flag'
FLAG_FALSE_EXCLUSION = 'flag-false'
MATERIALS_PROPERTY = 'Materials'
SIMPLE_LINE_COLLISION_PROPERTY = 'UseSimpleLineCollision'
SIMPLE_LINE_COLLISION_DEFAULT = False
COLLISION_TREE_STORE_FOLDER = 'static-mesh-collision-trees'
NO_COLLISION_MODEL = 0


class TraceFlagField(NamedTuple):
    payload_field: str
    field: str


class CollisionTraceRules(NamedTuple):
    trace_flag_fields: tuple
    trace_cylinder_route_field: str


class CollisionTreeOutcome(NamedTuple):
    tree: StaticMeshCollisionTree | None
    gap_detail: str | None
    source_sha256: str | None
    simple_line_collision: bool | None


class StagedCollisionTree(NamedTuple):
    asset_sha256: str
    node_count: int
    arrays: tuple
    metadata: dict | None


class PlacementTrace(NamedTuple):
    flags: dict
    record: dict
    staged_tree: StagedCollisionTree | None


def load_trace_flag_fields(path, records):
    fields = tuple(TraceFlagField(record['payloadField'], record['field'])
                   for record in require_string_records(path, 'traceFlagFields', records, TRACE_FLAG_FIELD_RECORD_FIELDS))
    if tuple(field.payload_field for field in fields) != TRACE_FLAG_PAYLOAD_FIELDS:
        raise FormatError(f'collision trace rules traceFlagFields {[field.payload_field for field in fields]} differ from the PLAC and VOLS '
                          f'trace flag arrays {list(TRACE_FLAG_PAYLOAD_FIELDS)}: {path}')
    return fields


def require_field_name(path, name, value):
    if not (isinstance(value, str) and value):
        raise FormatError(f'collision trace rules {name} must be a non-empty field name: {path}')
    return value


def require_trace_rule_rows(path, rows):
    for row in rows:
        if not (isinstance(row, dict) and set(row) == CONSTANTS_ROW_FIELDS and isinstance(row['provenance'], str) and row['provenance']
                and row['status'] in CONSTANTS_ROW_STATUSES):
            raise FormatError(f'collision trace rule row is invalid: {row!r} in {path}')


def load_collision_trace_rules(path=COLLISION_TRACE_RULES_PATH):
    document = json.loads(Path(path).read_text(encoding='utf-8'))
    if document.get('schemaVersion') != COLLISION_TRACE_RULES_SCHEMA_VERSION:
        raise FormatError(f'collision trace rules must be schemaVersion {COLLISION_TRACE_RULES_SCHEMA_VERSION}: {path}')
    if set(document) != COLLISION_TRACE_RULES_DOCUMENT_FIELDS:
        raise FormatError(f'collision trace rules fields {sorted(document)} differ from the fields the collision step reads '
                          f'{sorted(COLLISION_TRACE_RULES_DOCUMENT_FIELDS)}: {path}')
    require_trace_rule_rows(path, document['rules'])
    return CollisionTraceRules(load_trace_flag_fields(path, document['traceFlagFields']),
                               require_field_name(path, 'traceCylinderRouteField', document['traceCylinderRouteField']))


def serialized_material_count(tags, label):
    materials = [tag for tag in tags if tag['name'] == MATERIALS_PROPERTY]
    if not materials:
        return 0
    if 'payloadHex' not in materials[-1]:
        raise FormatError(f'{label} {MATERIALS_PROPERTY} keeps no payload bytes to count')
    return Reader(bytes.fromhex(materials[-1]['payloadHex'])).compact()


def serialized_simple_line_collision(tags, label):
    matches = [tag for tag in tags if tag['name'] == SIMPLE_LINE_COLLISION_PROPERTY]
    if not matches:
        return SIMPLE_LINE_COLLISION_DEFAULT
    if type(matches[-1].get('value')) is not bool:
        raise FormatError(f'{label} {SIMPLE_LINE_COLLISION_PROPERTY} is not a decoded bool')
    return matches[-1]['value']


def static_mesh_collision_tree_outcome(map_sources, request):
    if request is None:
        return CollisionTreeOutcome(None, STATIC_MESH_REQUEST_MISSING_DETAIL, None, None)
    package = map_sources.get(request['package'])
    layout = (package.summary['version'], package.summary['licenseeVersion'])
    if layout not in REVIEWED_COLOUR_STREAM_LAYOUTS:
        return CollisionTreeOutcome(None, f'{TREE_LAYOUT_UNREVIEWED_DETAIL_PREFIX}{layout[0]}/{layout[1]}', None, None)
    try:
        export = static_mesh_export(package, request['object'])
        label = f'static mesh {export["object"]}'
        tree = read_static_mesh_collision_tree(package, export)
        if tree.internal_version < MINIMUM_COOKED_TREE_INTERNAL_VERSION:
            return CollisionTreeOutcome(None, f'{TREE_REBUILT_AT_LOAD_DETAIL_PREFIX}{tree.internal_version}', None, None)
        tags, _ = package.properties(export)
        require_collision_tree_indices(tree, serialized_material_count(tags, label), label)
        simple_line_collision = serialized_simple_line_collision(tags, label)
    except FormatError as error:
        return CollisionTreeOutcome(None, TREE_UNREAD_DETAIL_PREFIX + first_line_of_error(error), None, None)
    return CollisionTreeOutcome(tree, None, package.source_hash, simple_line_collision)


def staged_collision_tree(outcome, converter_version):
    if not outcome.tree.nodes:
        return StagedCollisionTree(EMPTY_COLLISION_TREE_ASSET_SHA256, 0, (), None)
    arrays, metadata = tuple(collision_tree_asset_arrays(outcome.tree)), {'sourceSha256': outcome.source_sha256, 'converterVersion': converter_version}
    return StagedCollisionTree(typed_payload_asset(arrays, metadata).asset_sha256, len(outcome.tree.nodes), arrays, metadata)


def collision_tree_directory(store_root, asset_sha256):
    return store_root / COLLISION_TREE_STORE_FOLDER / asset_sha256


def write_collision_tree_asset(store_root, staged_tree):
    directory = collision_tree_directory(store_root, staged_tree.asset_sha256)
    asset = write_typed_payload_asset(directory, staged_tree.arrays, staged_tree.metadata)
    return [{'path': (directory / name).relative_to(store_root.parent).as_posix(), 'sha256': sha256_hex(payload), 'bytes': len(payload)}
            for name, payload in ((TYPED_PAYLOAD_ASSET_NAME, asset.asset_bytes), (TYPED_PAYLOAD_PAYLOAD_NAME, asset.payload_bytes))]


def placement_trace_blocker(flags, cylinder, cylinder_field, flag_fields, delete_flags, transform_evidence, owned_by_chunk):
    if any(value is True for value in delete_flags.values()):
        return DELETE_FLAG_EXCLUSION, None
    if any(value is False for value in flags.values()):
        return FLAG_FALSE_EXCLUSION, None
    unresolved = [field.field for field in flag_fields if flags[field.payload_field] is None]
    if unresolved:
        return None, TRACE_FLAG_UNRESOLVED_REASON_PREFIX + unresolved[0]
    if cylinder is None:
        return None, TRACE_FLAG_UNRESOLVED_REASON_PREFIX + cylinder_field
    if cylinder:
        return None, TRACE_ROUTE_UNPORTED_REASON_PREFIX + CYLINDER_ROUTE
    if not owned_by_chunk:
        return None, PLACEMENT_OUTSIDE_CHUNK_GRID_REASON
    if transform_evidence:
        return None, TRACE_TRANSFORM_UNREADABLE_REASON
    return None, None


def placement_trace(actor, context, request, transform_evidence, owned_by_chunk):
    rules = context['traceRules']
    cylinder_field = rules.trace_cylinder_route_field
    values, provenance = resolve_actor_flags(actor, context['classEvidence'], (*(field.field for field in rules.trace_flag_fields), cylinder_field))
    flags = {field.payload_field: values[field.field] for field in rules.trace_flag_fields}
    exclusion, gap_reason = placement_trace_blocker(flags, values[cylinder_field], cylinder_field, rules.trace_flag_fields, serialized_delete_flags(actor),
                                                    transform_evidence, owned_by_chunk)
    staged_tree = None
    if exclusion is None and gap_reason is None:
        outcome = cached_collision_tree_outcome(context, request)
        if outcome.gap_detail is not None:
            gap_reason = TRACE_TREE_UNSTAGED_REASON_PREFIX + outcome.gap_detail
        elif outcome.tree.collision_model != NO_COLLISION_MODEL and outcome.simple_line_collision:
            gap_reason = TRACE_ROUTE_UNPORTED_REASON_PREFIX + COLLISION_MODEL_ROUTE
        else:
            staged_tree = cached_staged_collision_tree(context, request, outcome)
    record = {'traceFlags': flags, 'traceFlagProvenance': provenance, 'traceExclusion': exclusion, 'traceGapReason': gap_reason,
              'traceTree': None if staged_tree is None else {'assetSha256': staged_tree.asset_sha256, 'nodeCount': staged_tree.node_count}}
    return PlacementTrace(flags, record, staged_tree)


def request_key(request):
    return None if request is None else (request['package'], request['object'].casefold())


def cached_collision_tree_outcome(context, request):
    outcomes = context['collisionTreeOutcomes']
    key = request_key(request)
    if key not in outcomes:
        outcomes[key] = static_mesh_collision_tree_outcome(context['mapSources'], request)
    return outcomes[key]


def cached_staged_collision_tree(context, request, outcome):
    staged_trees = context['stagedCollisionTrees']
    key = request_key(request)
    if key not in staged_trees:
        staged_trees[key] = staged_collision_tree(outcome, context['metadata']['converterVersion'])
    return staged_trees[key]


def collision_tree_index(trees, staged_tree):
    if staged_tree is None:
        return NO_COLLISION_TREE
    key = (staged_tree.asset_sha256, staged_tree.node_count)
    if key not in trees:
        trees[key] = {'index': len(trees), 'assetSha256': staged_tree.asset_sha256, 'nodeCount': staged_tree.node_count}
    return trees[key]['index']


def reachable_collision_tree_outputs(context, staged_trees):
    outputs = []
    for staged_tree in sorted({tree.asset_sha256: tree for tree in staged_trees if tree.metadata is not None}.values(), key=lambda tree: tree.asset_sha256):
        outputs.extend(write_collision_tree_asset(context['storeRoot'], staged_tree))
    return outputs
