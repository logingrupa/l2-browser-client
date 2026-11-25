import collections
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from support.locked_terrain_tile import CONVERSION_CLIENT_ROOT, locked_tile_layer_groups, quad_pass_mask_group_count, read_locked_terrain_tile
from support.terrain_layer_rea_fixtures import read_db13_fixture, read_db24_fixture

HEIGHTMAP_SIDE = 256
THEMEPARK_LAYER = 1
DXT3_LAYER = 8
THEMEPARK_UNCONVERTED_REASON = 'terrain-layer-unconverted:1'
THEMEPARK_SECTORS_COVERED_BY_LAYER_ONE_OF_UNKNOWN_TRANSPARENCY = {'18_17': 98, '19_16': 43, '19_17': 100}
THEMEPARK_SECTORS_WHERE_LAYER_ONE_DRAWS_NATIVELY = {'18_17': 169, '19_16': 112, '19_17': 199}
THEMEPARK_CONVERTED_GROUPS_AFTER_A_COVERING_LAYER_ONE = {'18_17': 0, '19_16': 0, '19_17': 5}
SEAMLESS_BORDER_SECTOR_OFFSET = 240
SECTOR_QUADS = 256
DXT3_LAYER_SECTORS_BY_CACHE = {0xffff: 111, 0xfffe: 97, 0x0000: 48}
SECTORS_NAMING_AN_UNREVIEWED_ALPHA_MAP_LAYOUT = {'16_24': 68, '19_21': 255, '22_25': 227, '24_11': 226, '24_23': 87, '26_11': 23}
DRAWN_LAYERS_WITH_AN_UNREVIEWED_ALPHA_MAP_LAYOUT = {'16_24': 8, '19_21': 8, '22_25': 7, '24_11': 7, '24_23': 3, '26_11': 6}
UNREVIEWED_ALPHA_MAP_LAYOUT_SAMPLE_SECTOR = {'16_24': (158, 3, '123/12'), '19_21': (0, 1, '123/22'), '22_25': (2, 1, '123/22'), '24_11': (3, 7, '123/19'),
                                             '24_23': (4, 3, '123/22'), '26_11': (128, 2, '123/19')}


def sector_number(sector):
    return int(sector.object.rsplit('TerrainSector', 1)[1])


@unittest.skipUnless(CONVERSION_CLIENT_ROOT.is_dir(), 'the conversion client E:/Lineage2-client is absent')
class LockedTileTestCase(unittest.TestCase):
    groups_by_tile = {}

    @classmethod
    def setUpClass(cls):
        from world.map_sources import MapSources
        cls.map_sources = MapSources(CONVERSION_CLIENT_ROOT.resolve())

    def tile_groups(self, tile_id):
        if tile_id not in self.groups_by_tile:
            tile = read_locked_terrain_tile(tile_id)
            self.groups_by_tile[tile_id] = (tile, locked_tile_layer_groups(tile, self.map_sources))
        return self.groups_by_tile[tile_id]


class TwentyTwentyOneTests(LockedTileTestCase):
    def test_both_rea_group_fixture_sectors_replay_bit_for_bit(self):
        from world.terrain_layer_coverage import AlphaMapCoverage, sector_scan_bounds
        from world.terrain_layer_selection_inputs import read_layer_alpha_map
        from world.terrain_sector_layer_selection import RETAINED_OUTCOME, seamless_scan_extent
        _, groups = self.tile_groups('20_21')
        sectors = {sector.object: sector for sector in groups.sectors}
        for fixture in read_db13_fixture('group-fixtures.json')['fixtures']:
            sector, output = sectors[fixture['object']], fixture['output']
            self.assertEqual(sector.export_index, fixture['exportIndex'])
            self.assertEqual(list(sector.retained_layers), output['retainedBeforeTriangulation'])
            self.assertEqual([(decision.layer_index, decision.outcome == RETAINED_OUTCOME, decision.blocking_layer_index) for decision in sector.decisions],
                             [(row['layerIndex'], row['retained'], row.get('blockingLayerIndex')) for row in output['validLayerDecision']])
            self.assertEqual([(group.original_group_index, [group.layer_index], list(group.quad_indices), position, position == 0, group.unresolved_quad_indices)
                              for position, group in enumerate(sector.groups)],
                             [(row['originalGroupIndex'], row['layerIndices'], row['quadIndices'], row['finalGroupIndex'], row['firstPass'], ())
                              for row in output['groups']])
            self.assertEqual(list(sector.empty_groups_removed), output['emptyGroupsRemoved'])
            self.assertEqual(len(sector.groups[0].quad_indices), fixture['visibleQuads'])
            for scan in fixture['coverageScans']:
                coverage = AlphaMapCoverage(read_layer_alpha_map(self.map_sources, scan['object']), HEIGHTMAP_SIDE, HEIGHTMAP_SIDE)
                extent = seamless_scan_extent(sector.offset)
                (first_x, last_x), (first_y, last_y) = (sector_scan_bounds(sector.offset[axis], extent[axis], scale)
                                                        for axis, scale in enumerate((coverage.scale_x, coverage.scale_y)))
                self.assertEqual([first_x, first_y, last_x, last_y], scan['sampleBoundsInclusive'])
                histogram = collections.Counter(str(coverage.layer_alpha_at_alpha_map_texel(x, y))
                                                for x in range(first_x, last_x + 1) for y in range(first_y, last_y + 1))
                self.assertEqual((dict(histogram), sum(histogram.values())), (scan['valueHistogram'], scan['sampleCount']))
                self.assertEqual({value: coverage.sector_is_all(sector.offset, extent, int(value)) for value in scan['all']}, scan['all'])

    def test_the_27_alpha_fixtures_take_their_pass_drawn_and_first_pass_from_the_sector_groups(self):
        _, groups = self.tile_groups('20_21')
        sectors = {sector_number(sector): sector for sector in groups.sectors}
        fixtures = read_db13_fixture('alpha-fixtures.json')['fixtures']
        self.assertEqual(len(fixtures), 27)
        for fixture in fixtures:
            positions = {group.layer_index: position for position, group in enumerate(sectors[fixture['sector']].groups)}
            position = positions.get(fixture['layer'])
            self.assertEqual((position, position is not None, None if position is None else position == 0),
                             (fixture['pass'], fixture['drawn'], fixture['firstPass']), (fixture['sector'], fixture['layer']))

    def test_every_sector_keeps_the_group_count_its_quad_pass_masks_record_and_no_quad_stays_unresolved(self):
        from world.terrain_sector_serialization import read_terrain_sector_serializations
        tile, groups = self.tile_groups('20_21')
        serializations = read_terrain_sector_serializations(tile.package, tile.native)
        self.assertEqual([len(sector.retained_layers) for sector in groups.sectors],
                         [quad_pass_mask_group_count(item.quad_pass_masks) for item in serializations])
        self.assertEqual((groups.drawn_layers(), groups.quads_without_layer), (tuple(range(9)), 0))
        self.assertEqual((sum(1 for bits in groups.unresolved_quad_layer_bits if bits), [sector for sector in groups.sectors if sector.transparency_unresolved_layers]),
                         (0, []))


class ThemeparkTests(LockedTileTestCase):
    def test_the_missing_themepark_layer_is_one_unconverted_reason_on_exactly_its_native_sectors_and_never_hides_an_earlier_layer(self):
        from world.terrain_sector_layer_groups import sector_layer_gap_reasons
        from world.terrain_sector_layer_selection import COVERED_OUTCOME
        for tile_id, sector_count in THEMEPARK_SECTORS_WHERE_LAYER_ONE_DRAWS_NATIVELY.items():
            tile, groups = self.tile_groups(tile_id)
            self.assertEqual([layer['index'] for layer in tile.serialized_layers if layer['index'] == THEMEPARK_LAYER], [THEMEPARK_LAYER])
            self.assertEqual(self.map_sources.paths.get('t_themepark'), None, tile_id)
            reasons = {sector.object: sector_layer_gap_reasons(sector, {THEMEPARK_LAYER}) for sector in groups.sectors}
            drawing = {sector.object for sector in groups.sectors if THEMEPARK_LAYER in sector.drawn_layers()}
            covering = {sector.object for sector in groups.sectors if THEMEPARK_LAYER in sector.transparency_unresolved_layers}
            retained = {sector.object for sector in groups.sectors if THEMEPARK_LAYER in sector.retained_layers}
            self.assertEqual((len(drawing), len(covering)), (sector_count, THEMEPARK_SECTORS_COVERED_BY_LAYER_ONE_OF_UNKNOWN_TRANSPARENCY[tile_id]), tile_id)
            self.assertEqual(({name for name, sector_reasons in reasons.items() if sector_reasons}, retained), (drawing, drawing), tile_id)
            self.assertTrue(covering <= drawing, tile_id)
            self.assertTrue(all(sector_reasons in ((), (THEMEPARK_UNCONVERTED_REASON,)) for sector_reasons in reasons.values()), tile_id)
            self.assertFalse(any(decision.blocking_layer_index == THEMEPARK_LAYER for sector in groups.sectors for decision in sector.decisions
                                 if decision.outcome == COVERED_OUTCOME))
            self.assertTrue(all(sector.drawn_layers() and sector.drawn_layers()[0] == 0 for sector in groups.sectors), tile_id)
            self.assertEqual((groups.quads_without_layer, sum(1 for bits in groups.unresolved_quad_layer_bits if bits)), (0, 0), tile_id)


    def test_every_themepark_sector_reads_its_masks_by_the_ordinals_they_were_baked_with_so_converted_layers_after_layer_one_keep_their_quads(self):
        from world.terrain_sector_layer_selection import RETAINED_OUTCOME
        from world.terrain_sector_serialization import read_terrain_sector_serializations
        for tile_id, group_count in THEMEPARK_CONVERTED_GROUPS_AFTER_A_COVERING_LAYER_ONE.items():
            tile, groups = self.tile_groups(tile_id)
            masks = {item.export_index: item.quad_pass_masks for item in read_terrain_sector_serializations(tile.package, tile.native)}
            pass_layers = {sector.object: [decision.layer_index for decision in sector.decisions if decision.outcome == RETAINED_OUTCOME]
                           for sector in groups.sectors}
            self.assertEqual([len(pass_layers[sector.object]) for sector in groups.sectors],
                             [quad_pass_mask_group_count(masks[sector.export_index]) for sector in groups.sectors], tile_id)
            later_groups = [(sector, group) for sector in groups.sectors if THEMEPARK_LAYER in sector.transparency_unresolved_layers
                            and SEAMLESS_BORDER_SECTOR_OFFSET not in sector.offset for group in sector.groups if group.layer_index > THEMEPARK_LAYER]
            self.assertEqual(len(later_groups), group_count, tile_id)
            for sector, group in later_groups:
                self.assertEqual(pass_layers[sector.object].index(group.layer_index), group.original_group_index)
                self.assertEqual(group.quad_indices, tuple(quad for quad in range(SECTOR_QUADS) if masks[sector.export_index][quad] & (1 << group.original_group_index)))
                self.assertTrue(group.quad_indices, (sector.object, group.layer_index))
            self.assertFalse(any(sector.empty_groups_removed for sector in groups.sectors if THEMEPARK_LAYER in sector.transparency_unresolved_layers), tile_id)


class TwentyFourFourteenDxt3Tests(LockedTileTestCase):
    def test_the_dxt3_layer_reads_zero_so_its_111_scan_sectors_drop_it_and_only_its_97_mixed_cache_sectors_draw_it(self):
        from world.terrain_sector_layer_selection import ALL_ZERO_OUTCOME, RETAINED_OUTCOME
        from world.terrain_sector_serialization import read_terrain_sector_serializations
        tile, groups = self.tile_groups('24_14')
        serializations = {item.export_index: item for item in read_terrain_sector_serializations(tile.package, tile.native)}
        outcomes = collections.Counter((serializations[sector.export_index].layer_alpha_cache[DXT3_LAYER], sector.decisions[DXT3_LAYER].outcome,
                                        DXT3_LAYER in sector.drawn_layers()) for sector in groups.sectors)
        self.assertEqual(outcomes, {(0xffff, ALL_ZERO_OUTCOME, False): DXT3_LAYER_SECTORS_BY_CACHE[0xffff],
                                    (0xfffe, RETAINED_OUTCOME, True): DXT3_LAYER_SECTORS_BY_CACHE[0xfffe],
                                    (0x0000, ALL_ZERO_OUTCOME, False): DXT3_LAYER_SECTORS_BY_CACHE[0x0000]})
        self.assertEqual(dict(read_db24_fixture('alpha-formats.json')['map24_14']['layer8SectorCacheCensus']['layer8CacheHistogram']),
                         {'0xffff': 111, '0xfffe': 97, '0x0000': 48, '0x00ff': 0})
        for sector in groups.sectors:
            if serializations[sector.export_index].layer_alpha_cache[DXT3_LAYER] == 0xffff:
                self.assertEqual(quad_pass_mask_group_count(serializations[sector.export_index].quad_pass_masks), len(sector.retained_layers) + 1)
        self.assertEqual((sum(1 for bits in groups.unresolved_quad_layer_bits if bits), groups.quads_without_layer), (0, 0))
        self.assertFalse(any(sector.transparency_unresolved_layers for sector in groups.sectors))

    def test_the_three_rea_replayed_scan_sectors_give_is_sector_all_8_0_true_and_8_255_false_over_the_replayed_bounds(self):
        from world.terrain_layer_coverage import AlphaMapCoverage, sector_scan_bounds
        from world.terrain_layer_selection_inputs import read_layer_alpha_map
        from world.terrain_sector_layer_selection import seamless_scan_extent
        tile, groups = self.tile_groups('24_14')
        sectors = {sector.object: sector for sector in groups.sectors}
        dxt3 = read_db24_fixture('alpha-formats.json')['map24_14']['layer8Dxt3Texture']
        alpha_map = read_layer_alpha_map(self.map_sources, dxt3['object'])
        self.assertEqual((alpha_map.format_id, alpha_map.width, alpha_map.height), (dxt3['format'], dxt3['width'], dxt3['height']))
        coverage = AlphaMapCoverage(alpha_map, HEIGHTMAP_SIDE, HEIGHTMAP_SIDE)
        replays = read_db24_fixture('alpha-formats.json')['map24_14']['threeUncached0xffffSectorReplays']
        self.assertEqual([int(replay['exportIndexHex'], 16) - sectors[replay['object']].export_index for replay in replays], [0, 0, 0])
        self.assertEqual([sector_number(sectors[replay['object']]) for replay in replays], [0x05, 0xa4, 0x0f])
        for replay in replays:
            sector = sectors[replay['object']]
            extent = seamless_scan_extent(sector.offset)
            (first_x, last_x), (first_y, last_y) = (sector_scan_bounds(sector.offset[axis], extent[axis], scale)
                                                    for axis, scale in enumerate((coverage.scale_x, coverage.scale_y)))
            self.assertEqual([first_x, first_y, last_x, last_y], replay['isSectorAll_0x00']['scanBoundsInclusive'], replay['sector'])
            self.assertEqual((coverage.sector_is_all(sector.offset, extent, 0), coverage.sector_is_all(sector.offset, extent, 255)),
                             (bool(replay['isSectorAll_0x00']['nativeReturn']), bool(replay['isSectorAll_0xff']['nativeReturn'])), replay['sector'])
            self.assertEqual((replay['isSectorAll_0x00']['nativeReturn'], replay['isSectorAll_0xff']['nativeReturn']), (1, 0))
            self.assertNotIn(DXT3_LAYER, sector.retained_layers)


class UnreviewedAlphaMapLayoutTests(LockedTileTestCase):
    def test_a_scan_over_an_alpha_map_whose_layout_build_texture_source_refuses_names_one_reason_and_leaves_layer_0_of_the_sector_unresolved(self):
        from world.terrain_layer_coverage import AlphaMapLayoutUnreviewed
        from world.terrain_layer_selection_inputs import read_layer_alpha_map
        from world.terrain_sector_layer_selection import valid_layer_prefix
        from world.terrain_tile_layer_selection import tile_layer_selection_gap_rows
        identity = {'path': 'maps/tile.unr', 'sha256': '0' * 64}
        for tile_id, (sample_sector, layer, layout) in UNREVIEWED_ALPHA_MAP_LAYOUT_SAMPLE_SECTOR.items():
            tile, groups = self.tile_groups(tile_id)
            alpha_map = {index: alpha_map for index, _, alpha_map in valid_layer_prefix(tile.serialized_layers)}[layer]
            self.assertEqual(read_layer_alpha_map(self.map_sources, alpha_map), AlphaMapLayoutUnreviewed(alpha_map, layout), tile_id)
            sector = next(sector for sector in groups.sectors if sector_number(sector) == sample_sector)
            all_rows = tile_layer_selection_gap_rows(tile_id, 'terrain-material', identity, 'evidence', groups, set())
            rows = [row for row in all_rows if row['sourceIdentity'].get('object') == sector.object]
            self.assertEqual([row['reason'] for row in rows], [f'terrain-alpha-map-layout-unreviewed:{layer}:{layout}'], tile_id)
            tile_rows = [row['reason'] for row in all_rows if 'object' not in row['sourceIdentity']]
            self.assertEqual(tile_rows, [f'terrain-alpha-map-layout-unreviewed:{drawn}:{layout}'
                                         for drawn in range(1, DRAWN_LAYERS_WITH_AN_UNREVIEWED_ALPHA_MAP_LAYOUT[tile_id] + 1)], tile_id)
            self.assertEqual(groups.drawn_layers()[1:], tuple(drawn for drawn, _ in groups.palette_unchecked_alpha_map_layouts), tile_id)
            self.assertEqual((sector.groups[0].layer_index, len(sector.groups[0].quad_indices), len(sector.groups[0].unresolved_quad_indices)),
                             (0, 0, SECTOR_QUADS), tile_id)
            self.assertEqual(sum(1 for item in groups.sectors if item.unreviewed_alpha_map_layouts), SECTORS_NAMING_AN_UNREVIEWED_ALPHA_MAP_LAYOUT[tile_id])
            self.assertTrue(all(item.groups for item in groups.sectors), tile_id)
            self.assertEqual(groups.quads_without_layer, 0, tile_id)
            self.groups_by_tile.pop(tile_id)


if __name__ == '__main__':
    unittest.main()
