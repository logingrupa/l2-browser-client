from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_assets_lib.class_defaults import ReferenceClientClassScripts
from native_assets_lib.material_graph import read_material_graph
from native_assets_lib.material_program import derive_material_program
from support.locked_terrain_tile import CONVERSION_CLIENT_ROOT, locked_tile_layer_groups, locked_tile_selection_layers, read_locked_terrain_tile
from synthetic_class_scripts import scratch_work_root_with_world_class_default_cache
from world import terrain_tile_layer_selection
from world.class_default_reads import kept_material_class_defaults
from world.map_sources import MapSources
from world.raw_map_step import read_tile_map_lock_record
from world.surface_material_programs import MATERIAL_CONVERSION_ERRORS, WorldMaterialSources, program_root_is_ported, resolve_material_export
from world.terrain_layer_coverage import P8_FORMAT_ID, require_palette_alpha_equal_to_red
from world.terrain_layer_selection_inputs import read_layer_alpha_map
from world.terrain_sector_layer_selection import valid_layer_prefix
from world.terrain_tile_layer_selection import select_tile_layer_groups, terrain_selection_layers, tile_layer_selection_gap_rows

DRAWN_AND_CONVERTED_LAYERS_BY_TILE = {
    '20_21': ((0, 1, 2, 3, 4, 5, 6, 7, 8), (0, 1, 2, 3, 4, 5, 6, 7, 8)),
    '18_17': ((0, 1), (0,)),
    '24_14': ((0, 1, 2, 3, 4, 5, 6, 7, 8), (0, 1, 2, 3, 4, 5, 6, 7, 8)),
    '26_14': ((0, 1, 2, 3, 4), (0, 1, 2, 3, 4)),
}
THEMEPARK_UNCONVERTED_SECTORS = 169
P8_ALPHA_MAP = 'T_24_23.Height.24_23_SN'


def layer_roots_convert(sources, identity):
    try:
        package, item = resolve_material_export(sources.map_sources, identity)
        graph = read_material_graph(package, item)
        return program_root_is_ported(derive_material_program(graph, kept_material_class_defaults(graph, sources.class_work_root, sources.class_scripts)))
    except MATERIAL_CONVERSION_ERRORS:
        return False


def prefix_layer_summaries(tile):
    return [{'index': index, 'texture': texture, 'alphaMap': alpha_map} for index, texture, alpha_map in valid_layer_prefix(tile.serialized_layers)]


@unittest.skipUnless(CONVERSION_CLIENT_ROOT.is_dir(), 'the conversion client E:/Lineage2-client is absent')
class LockedTileLayerSelectionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        client = CONVERSION_CLIENT_ROOT.resolve()
        cls.map_sources = MapSources(client)
        cls.sources = WorldMaterialSources(cls.map_sources, None, scratch_work_root_with_world_class_default_cache(cls.addClassCleanup, 'terrain-selection-'),
                                           ReferenceClientClassScripts(client), None)
        cls.tiles = {tile_id: read_locked_terrain_tile(tile_id) for tile_id in DRAWN_AND_CONVERTED_LAYERS_BY_TILE}

    def converter_groups(self, tile):
        terrain_unit = SimpleNamespace(raw_products=None, terrain=None)
        with patch.object(terrain_tile_layer_selection, 'read_topology_words', return_value=tile.bitmap_words):
            return select_tile_layer_groups(CONVERSION_CLIENT_ROOT, tile.tile_id, read_tile_map_lock_record(tile.tile_id), terrain_unit,
                                            prefix_layer_summaries(tile), self.sources)

    def test_the_texture_program_transparency_equals_the_texture_export_flags_on_every_prefix_layer(self):
        for tile_id, tile in self.tiles.items():
            with self.subTest(tile=tile_id):
                self.assertEqual(terrain_selection_layers(prefix_layer_summaries(tile), self.sources), locked_tile_selection_layers(tile, self.map_sources))

    def test_the_converter_selection_equals_the_replayed_db13_selection_and_counts_the_drawn_and_converted_layers_per_tile(self):
        for tile_id, (drawn, converted) in DRAWN_AND_CONVERTED_LAYERS_BY_TILE.items():
            with self.subTest(tile=tile_id):
                tile = self.tiles[tile_id]
                groups = self.converter_groups(tile)
                replayed = locked_tile_layer_groups(tile, self.map_sources)
                self.assertEqual((groups.quad_layer_bits, groups.unresolved_quad_layer_bits), (replayed.quad_layer_bits, replayed.unresolved_quad_layer_bits))
                self.assertEqual(groups.drawn_layers(), drawn)
                prefix = {layer['index']: layer for layer in prefix_layer_summaries(tile)}
                self.assertEqual(tuple(index for index in drawn if all(layer_roots_convert(self.sources, prefix[index][field]) for field in ('texture', 'alphaMap'))),
                                 converted)
                self.assertEqual(groups.quads_without_layer, 0)

    def test_the_themepark_layer_is_one_unconverted_row_per_native_sector_and_24_14_and_20_21_have_no_selection_row(self):
        identity = {'path': 'maps/18_17.unr', 'sha256': '0' * 64}
        themepark = self.converter_groups(self.tiles['18_17'])
        rows = tile_layer_selection_gap_rows('18_17', 'terrain-material', identity, 'evidence', themepark, {1})
        self.assertEqual({row['reason'] for row in rows}, {'terrain-layer-unconverted:1'})
        self.assertEqual(len(rows), THEMEPARK_UNCONVERTED_SECTORS)
        self.assertEqual({row['sourceIdentity']['object'] for row in rows}, {sector.object for sector in themepark.sectors if 1 in sector.retained_layers})
        self.assertTrue(all(sector.drawn_layers() and sector.drawn_layers() != (1,) for sector in themepark.sectors))
        for tile_id in ('24_14', '20_21'):
            self.assertEqual(tile_layer_selection_gap_rows(tile_id, 'terrain-material', identity, 'evidence', self.converter_groups(self.tiles[tile_id]), set()),
                             [], tile_id)

    def test_a_real_p8_alpha_map_holds_a_palette_whose_alpha_equals_red_so_the_native_a_equals_r_rewrite_keeps_its_image(self):
        alpha_map = read_layer_alpha_map(self.map_sources, P8_ALPHA_MAP)
        self.assertEqual(alpha_map.format_id, P8_FORMAT_ID)
        require_palette_alpha_equal_to_red(alpha_map)
        self.assertEqual(len(set(alpha_map.mip0)), 256)


if __name__ == '__main__':
    unittest.main()
