from typing import Callable, NamedTuple

from native_catalog.ue2 import FormatError
from world.terrain_seam_strip import (ABSENT_STATE, COLUMN_NEIGHBOUR_ROLE, CONVERTED_STATE, CORNER_NEIGHBOUR_ROLE, ROW_NEIGHBOUR_ROLE,
                                      SEAM_NEIGHBOUR_UNAVAILABLE_REASON_PREFIX, neighbour_facing_heights, seam_neighbour_status)
from world.tile_census_validation import GAP_STATUS

SEAMLESS_INTENSITY_MAP_WIDTH = 257
SEAMLESS_RIM_INDEX = SEAMLESS_INTENSITY_MAP_WIDTH - 1
SET_HORI_EDGE_RIM_ROW_START = 0x10100
SET_VERTI_EDGE_RIM_COLUMN_START = 0x100
RIM_CORNER_SAMPLE = SET_HORI_EDGE_RIM_ROW_START + SET_VERTI_EDGE_RIM_COLUMN_START
NEIGHBOUR_ROW_RIM_CORNER_SAMPLE = SEAMLESS_RIM_INDEX
NEIGHBOUR_COLUMN_RIM_CORNER_SAMPLE = SET_HORI_EDGE_RIM_ROW_START
FAR_NEIGHBOUR_FIRST_SAMPLE = 0
SEAM_RIM_CORNER_CALL_ORDER_UNTRACED_REASON = 'terrain-seam-rim-corner-intensity-call-order-untraced'
SEAM_RIM_MAP_SIZE_UNSUPPORTED_REASON_PREFIX = 'terrain-seam-rim-intensity-map-size-unsupported:'
UNSTITCHED_RIM_HEIGHTS = {ROW_NEIGHBOUR_ROLE: None, COLUMN_NEIGHBOUR_ROLE: None}


class SeamRimReaders(NamedTuple):
    read_neighbour_frame: Callable
    read_neighbour_intensity_maps: Callable


class RimNeighbourMaps(NamedTuple):
    known: bool
    maps: object
    status: tuple | None


def stitched_rim_heights(neighbours_by_role):
    return {role: neighbour_facing_heights(neighbours_by_role[role]) if neighbours_by_role[role].state == CONVERTED_STATE else None
            for role in UNSTITCHED_RIM_HEIGHTS}


def rim_neighbour_maps(neighbour, read_neighbour_intensity_maps):
    if neighbour.state == ABSENT_STATE:
        return RimNeighbourMaps(True, None, None)
    if neighbour.state != CONVERTED_STATE:
        return RimNeighbourMaps(False, None, seam_neighbour_status(neighbour))
    try:
        return RimNeighbourMaps(True, read_neighbour_intensity_maps(neighbour.tile_id), None)
    except FormatError:
        return RimNeighbourMaps(False, None, (GAP_STATUS, f'{SEAM_NEIGHBOUR_UNAVAILABLE_REASON_PREFIX}{neighbour.tile_id}'))


def edge_copy_applies(receiving_maps, giving_maps):
    return giving_maps is not None and len(receiving_maps.intensities) == len(giving_maps.intensities)


def unsupported_map_size(maps_in_copy):
    for maps in maps_in_copy:
        if maps.intensities and (maps.width, maps.height) != (SEAMLESS_INTENSITY_MAP_WIDTH, SEAMLESS_INTENSITY_MAP_WIDTH):
            return f'{maps.width}x{maps.height}'
    return None


def copy_row_rim(intensity, row_neighbour_intensity):
    for x in range(SEAMLESS_RIM_INDEX):
        intensity[SET_HORI_EDGE_RIM_ROW_START + x] = row_neighbour_intensity[x]


def copy_column_rim(intensity, column_neighbour_intensity):
    for y in range(SEAMLESS_RIM_INDEX):
        intensity[y * SEAMLESS_INTENSITY_MAP_WIDTH + SET_VERTI_EDGE_RIM_COLUMN_START] = column_neighbour_intensity[y * SEAMLESS_INTENSITY_MAP_WIDTH]


def corner_candidates(map_index, owner_maps, row, column, corner):
    candidates = set()
    for edge, edge_corner_sample in ((row, NEIGHBOUR_ROW_RIM_CORNER_SAMPLE), (column, NEIGHBOUR_COLUMN_RIM_CORNER_SAMPLE)):
        if edge_copy_applies(owner_maps, edge.maps):
            candidates.add(edge.maps.intensities[map_index][edge_corner_sample])
            if edge_copy_applies(edge.maps, corner.maps):
                candidates.add(corner.maps.intensities[map_index][FAR_NEIGHBOUR_FIRST_SAMPLE])
    return candidates


def resolved_rim_corner(owner_maps, row, column, corner):
    if not (row.known and column.known and corner.known):
        return None
    candidate_sets = [corner_candidates(map_index, owner_maps, row, column, corner) for map_index in range(len(owner_maps.intensities))]
    if any(len(candidates) > 1 for candidates in candidate_sets):
        return None
    return [next(iter(candidates)) for candidates in candidate_sets]


def stitched_intensities(owner_maps, row, column, corner_values):
    intensities = []
    for map_index, owner_intensity in enumerate(owner_maps.intensities):
        intensity = bytearray(owner_intensity)
        if edge_copy_applies(owner_maps, row.maps):
            copy_row_rim(intensity, row.maps.intensities[map_index])
        if edge_copy_applies(owner_maps, column.maps):
            copy_column_rim(intensity, column.maps.intensities[map_index])
        if corner_values is not None:
            intensity[RIM_CORNER_SAMPLE] = corner_values[map_index]
        intensities.append(bytes(intensity))
    return tuple(intensities)


def seam_rim_intensity_maps(owner_maps, neighbours_by_role, read_neighbour_intensity_maps):
    row, column, corner = (rim_neighbour_maps(neighbours_by_role[role], read_neighbour_intensity_maps)
                           for role in (ROW_NEIGHBOUR_ROLE, COLUMN_NEIGHBOUR_ROLE, CORNER_NEIGHBOUR_ROLE))
    copying_neighbour_maps = [edge.maps for edge in (row, column) if edge_copy_applies(owner_maps, edge.maps)]
    statuses = [edge.status for edge in (row, column) if edge.status is not None]
    if (copying_neighbour_maps or not row.known or not column.known) and corner.status is not None:
        statuses.append(corner.status)
    if not copying_neighbour_maps:
        return owner_maps, list(dict.fromkeys(statuses))
    unsupported_size = unsupported_map_size([owner_maps, *copying_neighbour_maps])
    if unsupported_size is not None:
        return owner_maps, list(dict.fromkeys([*statuses, (GAP_STATUS, f'{SEAM_RIM_MAP_SIZE_UNSUPPORTED_REASON_PREFIX}{unsupported_size}')]))
    corner_values = resolved_rim_corner(owner_maps, row, column, corner)
    if corner_values is None and row.known and column.known and corner.known:
        statuses.append((GAP_STATUS, SEAM_RIM_CORNER_CALL_ORDER_UNTRACED_REASON))
    return owner_maps._replace(intensities=stitched_intensities(owner_maps, row, column, corner_values)), list(dict.fromkeys(statuses))
