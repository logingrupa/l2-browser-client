import math
import struct
from typing import NamedTuple

from native_assets_lib.texture_block_alpha import rgba8_alpha
from native_assets_lib.texture_source_reader import (BLOCK_BYTES_BY_FORMAT, DXT1_FORMAT_ID, P8_FORMAT_ID, PALETTE_COLOR_BYTES, PALETTE_COLOR_COUNT,
                                                     RGBA8_FORMAT_ID, expected_mip_bytes)
from native_catalog.ue2 import FormatError
from world.terrain_coordinates import f32

PAYLOAD_READ_FORMAT_IDS = (P8_FORMAT_ID, DXT1_FORMAT_ID, RGBA8_FORMAT_ID)
SERIALIZED_PALETTE_RED_OFFSET = 0
SERIALIZED_PALETTE_ALPHA_OFFSET = 3
DXT1_BLOCK_SIDE = 4
DXT1_SELECTOR_BITS = 2
DXT1_SELECTOR_MASK = (1 << DXT1_SELECTOR_BITS) - 1
DXT1_BLOCK_LAYOUT = '<HHI'
EMPTY_COVERAGE = 0
FULL_COVERAGE = 255
MIXED_EMPTY_AND_FULL_COVERAGE = 100
FOOTPRINT_ROUNDING = 0.5
FIRST_TRIANGLE = 0
SECOND_TRIANGLE = 1
CORNER_TRIANGLE_LATTICE_SPAN = 1


class LayerAlphaMap(NamedTuple):
    identity: str
    format_id: int
    width: int
    height: int
    mip0: bytes
    palette: bytes | None


class AlphaMapLayoutUnreviewed(NamedTuple):
    identity: str
    layout: str


def packed565_channel_mean(packed_colour):
    return (((packed_colour >> 8) & 0xf8) + ((packed_colour >> 3) & 0xfc) + ((packed_colour & 0x1f) * 8)) // 3


def dxt1_block_coverage_table(first_endpoint, second_endpoint):
    if first_endpoint > second_endpoint:
        return (packed565_channel_mean(first_endpoint), packed565_channel_mean(second_endpoint),
                packed565_channel_mean((2 * first_endpoint + second_endpoint + 1) // 3),
                packed565_channel_mean((first_endpoint + 2 * second_endpoint + 1) // 3))
    return (packed565_channel_mean(first_endpoint), packed565_channel_mean(second_endpoint),
            packed565_channel_mean((first_endpoint + second_endpoint) // 2), EMPTY_COVERAGE)


def require_alpha_map_payload(alpha_map):
    if alpha_map.width < 1 or alpha_map.height < 1:
        raise FormatError(f'alpha map {alpha_map.identity} has size {alpha_map.width} x {alpha_map.height}')
    if alpha_map.format_id not in PAYLOAD_READ_FORMAT_IDS:
        return
    if alpha_map.format_id == P8_FORMAT_ID and (alpha_map.palette is None or len(alpha_map.palette) != PALETTE_COLOR_COUNT * PALETTE_COLOR_BYTES):
        raise FormatError(f'P8 alpha map {alpha_map.identity} has no 256-entry palette')
    if alpha_map.format_id == DXT1_FORMAT_ID and (alpha_map.width % DXT1_BLOCK_SIDE or alpha_map.height % DXT1_BLOCK_SIDE):
        raise FormatError(f'DXT1 alpha map {alpha_map.identity} size {alpha_map.width} x {alpha_map.height} is not whole 4 x 4 blocks')
    expected_bytes = expected_mip_bytes(alpha_map.format_id, alpha_map.width, alpha_map.height)
    if len(alpha_map.mip0) != expected_bytes:
        raise FormatError(f'alpha map {alpha_map.identity} mip 0 holds {len(alpha_map.mip0)} bytes, its format and size need {expected_bytes}')


def require_palette_alpha_equal_to_red(alpha_map):
    if alpha_map.format_id != P8_FORMAT_ID:
        return
    require_alpha_map_payload(alpha_map)
    differing = [entry for entry in range(PALETTE_COLOR_COUNT)
                 if alpha_map.palette[entry * PALETTE_COLOR_BYTES + SERIALIZED_PALETTE_ALPHA_OFFSET]
                 != alpha_map.palette[entry * PALETTE_COLOR_BYTES + SERIALIZED_PALETTE_RED_OFFSET]]
    if differing:
        raise FormatError(f'P8 alpha map {alpha_map.identity} palette entries {differing[:8]} hold an alpha other than red; CalcLayerTexCoords '
                          '0x1071c920 sets A = R on all 256 entries, so the converted image alpha would differ from the native upload')


class Dxt1CoverageTexels:
    def __init__(self, alpha_map):
        self.mip0, self.blocks_across = alpha_map.mip0, alpha_map.width // DXT1_BLOCK_SIDE
        self.decoded_blocks = {}

    def decoded_block(self, block_index):
        decoded = self.decoded_blocks.get(block_index)
        if decoded is None:
            first_endpoint, second_endpoint, selectors = struct.unpack_from(DXT1_BLOCK_LAYOUT, self.mip0,
                                                                            block_index * BLOCK_BYTES_BY_FORMAT[DXT1_FORMAT_ID])
            decoded = self.decoded_blocks[block_index] = (dxt1_block_coverage_table(first_endpoint, second_endpoint), selectors)
        return decoded

    def coverage(self, x, y):
        table, selectors = self.decoded_block((y // DXT1_BLOCK_SIDE) * self.blocks_across + x // DXT1_BLOCK_SIDE)
        texel = (y % DXT1_BLOCK_SIDE) * DXT1_BLOCK_SIDE + x % DXT1_BLOCK_SIDE
        return table[(selectors >> (DXT1_SELECTOR_BITS * texel)) & DXT1_SELECTOR_MASK]


def plane_coverage_reader(plane, width):
    return lambda x, y: plane[y * width + x]


def texel_coverage_reader(alpha_map):
    require_alpha_map_payload(alpha_map)
    if alpha_map.format_id == P8_FORMAT_ID:
        palette_red = bytes(alpha_map.palette[entry * PALETTE_COLOR_BYTES + SERIALIZED_PALETTE_RED_OFFSET] for entry in range(PALETTE_COLOR_COUNT))
        return plane_coverage_reader(alpha_map.mip0.translate(palette_red), alpha_map.width)
    if alpha_map.format_id == RGBA8_FORMAT_ID:
        return plane_coverage_reader(rgba8_alpha(alpha_map.width, alpha_map.height, alpha_map.mip0), alpha_map.width)
    if alpha_map.format_id == DXT1_FORMAT_ID:
        return Dxt1CoverageTexels(alpha_map).coverage
    return lambda x, y: EMPTY_COVERAGE


def triangle_lattice_holds(column, row, span, triangle, edge_turned):
    if edge_turned:
        return column + row <= span if triangle == FIRST_TRIANGLE else column + row >= span
    return row >= column if triangle == FIRST_TRIANGLE else row <= column


class AlphaMapCoverage:
    def __init__(self, alpha_map, heightmap_width, heightmap_height):
        self.alpha_map, self.heightmap_width = alpha_map, heightmap_width
        self.coverage_at = texel_coverage_reader(alpha_map)
        self.scale_x = f32(alpha_map.width / heightmap_width)
        self.scale_y = f32(alpha_map.height / heightmap_height)
        self.footprint_x = math.trunc(self.scale_x + FOOTPRINT_ROUNDING)
        self.footprint_y = math.trunc(self.scale_y + FOOTPRINT_ROUNDING)

    def texel(self, x, y):
        return self.coverage_at(min(x, self.alpha_map.width - 1), min(y, self.alpha_map.height - 1))

    def footprint_alpha(self, texel_positions):
        seen_empty, seen_full, value = False, False, EMPTY_COVERAGE
        for x, y in texel_positions:
            value = self.texel(x, y)
            if value == EMPTY_COVERAGE:
                seen_empty = True
            elif value == FULL_COVERAGE:
                seen_full = True
            else:
                return value
            if seen_empty and seen_full:
                return MIXED_EMPTY_AND_FULL_COVERAGE
        return value

    def layer_alpha_at_alpha_map_texel(self, x, y):
        return self.footprint_alpha((x + column, y + row) for row in range(self.footprint_y) for column in range(self.footprint_x))

    def sector_is_all(self, offset, extent, value):
        first_x, last_x = sector_scan_bounds(offset[0], extent[0], self.scale_x)
        first_y, last_y = sector_scan_bounds(offset[1], extent[1], self.scale_y)
        return all(self.layer_alpha_at_alpha_map_texel(x, y) == value for x in range(first_x, last_x + 1) for y in range(first_y, last_y + 1))

    def triangle_lattice_origin_and_span(self, grid_x, grid_y):
        if self.alpha_map.width == self.heightmap_width:
            return grid_x, grid_y, CORNER_TRIANGLE_LATTICE_SPAN
        first_x, last_x = sector_scan_bounds(grid_x, 1, self.scale_x)
        return first_x, math.floor(f32(grid_y * self.scale_y)), last_x - first_x

    def triangle_is_all(self, grid_x, grid_y, triangle, edge_turned, value):
        first_x, first_y, span = self.triangle_lattice_origin_and_span(grid_x, grid_y)
        return all(self.layer_alpha_at_alpha_map_texel(first_x + column, first_y + row) == value
                   for column in range(span + 1) for row in range(span + 1) if triangle_lattice_holds(column, row, span, triangle, edge_turned))


def sector_scan_bounds(offset, extent, scale):
    return math.floor(f32(offset * scale)), math.ceil(f32((offset + extent) * scale))
