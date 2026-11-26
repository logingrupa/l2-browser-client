from typing import NamedTuple

from native_catalog.ue2 import FormatError
from world.level_actors import is_deleted_export, serialized_delete_flags
from world.seamless_map_index import seamless_integer_coordinate, seamless_map_index
from world.static_placement import STATIC_MESH_ACTOR_CLASS, gltf_placement, resolved_static_values, static_matrix
from world.terrain_coordinates import coords_point
from world.tile_census_validation import GAP_STATUS
from world.tile_step_gap_rows import FAILED_STATUS

PLACEMENT_OUTSIDE_CHUNK_GRID_REASON = 'placement-outside-chunk-grid'
DELETED_EXPORT_REASON = 'deleted-export'
PLACEMENT_CLASS_UNSUPPORTED_REASON_PREFIX = 'placement-class-unsupported:'


class ChunkRectangle(NamedTuple):
    chunk_id: str
    minimum: tuple
    maximum: tuple


class UnplacedStaticActor(NamedTuple):
    placement: dict
    status: str
    reason: str


class StaticPlacementPlan(NamedTuple):
    placements_by_chunk: dict
    unplaced: list
    absent_exports: list
    author_slot_draw_rejected: list


def heightmap_point_xy(native, column, row):
    to_world = native['toWorld']
    world = coords_point(to_world, [column, row, to_world['origin'][2]])
    return world[0], world[1]


def ownership_end_sample(last_sample, heightmap_samples):
    return heightmap_samples if last_sample == heightmap_samples - 1 else last_sample


def chunk_rectangles(chunk_plan, native):
    sectors_by_offset = {tuple(sector['offset']): sector for sector in native['sectors']}
    rectangles = []
    for chunk in chunk_plan['chunks']:
        first_column, first_row = chunk['sectorRectangle']['minOffset']
        last_offset = tuple(chunk['sectorRectangle']['maxOffset'])
        last_sector = sectors_by_offset.get(last_offset)
        if last_sector is None or (first_column, first_row) not in sectors_by_offset:
            raise FormatError(f'Chunk {chunk["chunkId"]} sector rectangle names no native sector origin')
        minimum = heightmap_point_xy(native, first_column, first_row)
        maximum = heightmap_point_xy(native, ownership_end_sample(last_offset[0] + last_sector['quads'][0], native['width']),
                                     ownership_end_sample(last_offset[1] + last_sector['quads'][1], native['height']))
        if not (minimum[0] < maximum[0] and minimum[1] < maximum[1]):
            raise FormatError(f'Chunk {chunk["chunkId"]} native rectangle is empty or reversed: {minimum} {maximum}')
        rectangles.append(ChunkRectangle(chunk['chunkId'], minimum, maximum))
    return rectangles


def chunk_owning_origin(rectangles, tile_id, origin_x, origin_y):
    if seamless_map_index(origin_x, origin_y).tile_id() != tile_id:
        return None
    x, y = seamless_integer_coordinate(origin_x), seamless_integer_coordinate(origin_y)
    for rectangle in rectangles:
        if rectangle.minimum[0] <= x < rectangle.maximum[0] and rectangle.minimum[1] <= y < rectangle.maximum[1]:
            return rectangle.chunk_id
    return None


def has_static_mesh_reference(actor):
    reference = actor.get('staticMesh')
    return isinstance(reference, dict) and bool(reference.get('object'))


def static_mesh_actors(actors):
    return sorted((actor for actor in actors if actor['classObject'] == STATIC_MESH_ACTOR_CLASS and has_static_mesh_reference(actor)),
                  key=lambda actor: actor['exportIndex'])


def is_static_mesh_actor_subclass(class_chains, class_object):
    return (class_object != STATIC_MESH_ACTOR_CLASS and class_chains.chain(class_object) is not None
            and class_chains.is_subclass(class_object, STATIC_MESH_ACTOR_CLASS))


def static_mesh_actor_subclass_actors(actors, class_chains):
    return sorted((actor for actor in actors if is_static_mesh_actor_subclass(class_chains, actor['classObject'])),
                  key=lambda actor: actor['exportIndex'])


def unsupported_class_placement(actor):
    return {'id': actor['id'], 'sourceActor': actor['object'], 'exportIndex': actor['exportIndex']}


def placement_identity(actor):
    return {'id': actor['id'], 'sourceActor': actor['object'], 'exportIndex': actor['exportIndex'], 'sourceMesh': actor['staticMesh']['object'],
            'matrix': None, 'materialOverrides': actor['materialOverrides'], 'collision': actor['collision']}


def absent_export_record(actor):
    return {'object': actor['object'], 'exportIndex': actor['exportIndex'], 'reason': DELETED_EXPORT_REASON, 'flags': serialized_delete_flags(actor)}


def live_static_mesh_actors(actors, membership):
    live, absent = [], []
    for actor in static_mesh_actors(actors):
        (absent if is_deleted_export(actor, membership) else live).append(actor)
    return live, [absent_export_record(actor) for actor in absent]


def plan_static_placements(actors, rectangles, class_chains, tile_id, membership):
    placements_by_chunk = {rectangle.chunk_id: [] for rectangle in rectangles}
    unplaced = [UnplacedStaticActor(unsupported_class_placement(actor), GAP_STATUS, PLACEMENT_CLASS_UNSUPPORTED_REASON_PREFIX + actor['classObject'])
                for actor in static_mesh_actor_subclass_actors(actors, class_chains)]
    live, absent_exports = live_static_mesh_actors(actors, membership)
    author_slot_draw_rejected = []
    for actor in live:
        placement = placement_identity(actor)
        try:
            values = resolved_static_values(actor, class_chains.class_defaults)
            placement['matrix'] = gltf_placement(static_matrix(values))
        except FormatError as error:
            unplaced.append(UnplacedStaticActor(placement, FAILED_STATUS, f'decode-failed:{type(error).__name__}:{error}'))
            continue
        location = values['Location']['value']
        origin_tile_id = seamless_map_index(location['X'], location['Y']).tile_id()
        if origin_tile_id != tile_id:
            author_slot_draw_rejected.append({**placement, 'originTileId': origin_tile_id})
            continue
        chunk_id = chunk_owning_origin(rectangles, tile_id, location['X'], location['Y'])
        if chunk_id is None:
            unplaced.append(UnplacedStaticActor(placement, GAP_STATUS, PLACEMENT_OUTSIDE_CHUNK_GRID_REASON))
            continue
        placements_by_chunk[chunk_id].append(placement)
    return StaticPlacementPlan(placements_by_chunk, unplaced, absent_exports, author_slot_draw_rejected)
