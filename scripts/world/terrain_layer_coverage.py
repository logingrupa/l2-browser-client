import math
import struct
from typing import NamedTuple

from native_catalog.ue2 import FormatError

P8_FORMAT_ID = 0
DXT1_FORMAT_ID = 3
RGBA8_FORMAT_ID = 5
TRACED_COVERAGE_FORMAT_IDS = (P8_FORMAT_ID, DXT1_FORMAT_ID, RGBA8_FORMAT_ID)
PALETTE_ENTRY_BYTES = 4
PALETTE_ENTRY_COUNT = 256
SERIALIZED_PALETTE_RED_OFFSET = 0
SERIALIZED_PALETTE_ALPHA_OFFSET = 3
RGBA8_TEXEL_BYTES = 4
RGBA8_ALPHA_OFFSET = 3
DXT1_BLOCK_SIDE = 4
DXT1_BLOCK_BYTES = 8
EMPTY_COVERAGE = 0
FULL_COVERAGE = 255
MIXED_EMPTY_AND_FULL_COVERAGE = 100
FOOTPRINT_ROUNDING = 0.5


class LayerAlphaMap(NamedTuple):
    identity: str
    format_id: int
    width: int
    height: int
    mip0: bytes
    palette: bytes | None


def float32(value):
    return struct.unpack('<f', struct.pack('<f', value))[0]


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
    if alpha_map.format_id == P8_FORMAT_ID:
        expected_bytes = alpha_map.width * alpha_map.height
        if alpha_map.palette is None or len(alpha_map.palette) != PALETTE_ENTRY_COUNT * PALETTE_ENTRY_BYTES:
            raise FormatError(f'P8 alpha map {alpha_map.identity} has no 256-entry palette')
    elif alpha_map.format_id == RGBA8_FORMAT_ID:
        expected_bytes = alpha_map.width * alpha_map.height * RGBA8_TEXEL_BYTES
    elif alpha_map.format_id == DXT1_FORMAT_ID:
        if alpha_map.width % DXT1_BLOCK_SIDE or alpha_map.height % DXT1_BLOCK_SIDE:
            raise FormatError(f'DXT1 alpha map {alpha_map.identity} size {alpha_map.width} x {alpha_map.height} is not whole 4 x 4 blocks')
        expected_bytes = (alpha_map.width // DXT1_BLOCK_SIDE) * (alpha_map.height // DXT1_BLOCK_SIDE) * DXT1_BLOCK_BYTES
    else:
        raise FormatError(f'alpha map {alpha_map.identity} format {alpha_map.format_id} has no traced GetLayerAlpha read')
    if len(alpha_map.mip0) != expected_bytes:
        raise FormatError(f'alpha map {alpha_map.identity} mip 0 holds {len(alpha_map.mip0)} bytes, its format and size need {expected_bytes}')


def require_palette_alpha_equal_to_red(alpha_map):
    if alpha_map.format_id != P8_FORMAT_ID:
        return
    require_alpha_map_payload(alpha_map)
    differing = [entry for entry in range(PALETTE_ENTRY_COUNT)
                 if alpha_map.palette[entry * PALETTE_ENTRY_BYTES + SERIALIZED_PALETTE_ALPHA_OFFSET]
                 != alpha_map.palette[entry * PALETTE_ENTRY_BYTES + SERIALIZED_PALETTE_RED_OFFSET]]
    if differing:
        raise FormatError(f'P8 alpha map {alpha_map.identity} palette entries {differing[:8]} hold an alpha other than red; CalcLayerTexCoords '
                          '0x1071c920 sets A = R on all 256 entries, so the converted image alpha would differ from the native upload')


def dxt1_coverage_plane(alpha_map):
    plane = bytearray(alpha_map.width * alpha_map.height)
    blocks_across = alpha_map.width // DXT1_BLOCK_SIDE
    for block_index, (first_endpoint, second_endpoint, selectors) in enumerate(struct.iter_unpack('<HHI', alpha_map.mip0)):
        table = dxt1_block_coverage_table(first_endpoint, second_endpoint)
        block_x, block_y = (block_index % blocks_across) * DXT1_BLOCK_SIDE, (block_index // blocks_across) * DXT1_BLOCK_SIDE
        for texel in range(DXT1_BLOCK_SIDE * DXT1_BLOCK_SIDE):
            plane[(block_y + (texel >> 2)) * alpha_map.width + block_x + (texel & 3)] = table[(selectors >> (2 * texel)) & 3]
    return bytes(plane)


def texel_coverage_plane(alpha_map):
    require_alpha_map_payload(alpha_map)
    if alpha_map.format_id == P8_FORMAT_ID:
        palette_red = bytes(alpha_map.palette[entry * PALETTE_ENTRY_BYTES + SERIALIZED_PALETTE_RED_OFFSET] for entry in range(PALETTE_ENTRY_COUNT))
        return alpha_map.mip0.translate(palette_red)
    if alpha_map.format_id == RGBA8_FORMAT_ID:
        return alpha_map.mip0[RGBA8_ALPHA_OFFSET::RGBA8_TEXEL_BYTES]
    return dxt1_coverage_plane(alpha_map)


class AlphaMapCoverage:
    def __init__(self, alpha_map, heightmap_width, heightmap_height):
        self.alpha_map = alpha_map
        self.plane = texel_coverage_plane(alpha_map)
        self.scale_x = float32(alpha_map.width / heightmap_width)
        self.scale_y = float32(alpha_map.height / heightmap_height)
        self.footprint_x = math.trunc(self.scale_x + FOOTPRINT_ROUNDING)
        self.footprint_y = math.trunc(self.scale_y + FOOTPRINT_ROUNDING)

    def texel(self, x, y):
        return self.plane[min(y, self.alpha_map.height - 1) * self.alpha_map.width + min(x, self.alpha_map.width - 1)]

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


def sector_scan_bounds(offset, extent, scale):
    return math.floor(float32(offset * scale)), math.ceil(float32((offset + extent) * scale))
