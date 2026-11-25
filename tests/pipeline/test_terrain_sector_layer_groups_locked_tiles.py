import collections
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from support.locked_terrain_tile import CONVERSION_CLIENT_ROOT, locked_tile_layer_groups, quad_pass_mask_group_count, read_locked_terrain_tile
from support.terrain_layer_rea_fixtures import read_db13_fixture

HEIGHTMAP_SIDE = 256
SEAM_QUAD = 255
THEMEPARK_LAYER = 1
DXT3_LAYER = 8
UNTRACED_DXT3_REASON = 'terrain-alpha-map-format-unported:8:7'
THEMEPARK_TRANSPARENCY_UNRESOLVED_REASON = 'terrain-layer-transparency-unresolved:1'
THEMEPARK_SECTORS_DRAWING_LAYER_ONE = {'18_17': 76, '19_16': 79, '19_17': 112}
THEMEPARK_SECTORS_COVERED_BY_LAYER_ONE_OF_UNKNOWN_TRANSPARENCY = {'18_17': 98, '19_16': 43, '19_17': 100}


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

    def test_every_sector_keeps_the_group_count_its_quad_pass_masks_record_and_only_seam_quads_stay_unresolved(self):
        from world.terrain_sector_serialization import read_terrain_sector_serializations
        tile, groups = self.tile_groups('20_21')
        serializations = read_terrain_sector_serializations(tile.package, tile.native)
        self.assertEqual([len(sector.retained_layers) for sector in groups.sectors],
                         [quad_pass_mask_group_count(item.quad_pass_masks) for item in serializations])
        self.assertEqual((groups.drawn_layers(), groups.quads_without_layer), (tuple(range(9)), 0))
        unresolved = {(quad % HEIGHTMAP_SIDE, quad // HEIGHTMAP_SIDE) for quad, bits in enumerate(groups.unresolved_quad_layer_bits) if bits}
        self.assertEqual(len(unresolved), 511)
        self.assertTrue(all(SEAM_QUAD in quad for quad in unresolved))


class ThemeparkTests(LockedTileTestCase):
    def test_the_missing_themepark_layer_is_unconverted_on_exactly_the_sectors_that_draw_it_and_never_hides_an_earlier_layer(self):
        from world.terrain_sector_layer_groups import sector_unconverted_layer_reasons
        from world.terrain_sector_layer_selection import COVERED_OUTCOME
        for tile_id, sector_count in THEMEPARK_SECTORS_DRAWING_LAYER_ONE.items():
            tile, groups = self.tile_groups(tile_id)
            self.assertEqual([layer['index'] for layer in tile.serialized_layers if layer['index'] == THEMEPARK_LAYER], [THEMEPARK_LAYER])
            self.assertEqual(self.map_sources.paths.get('t_themepark'), None, tile_id)
            reasons = {sector.object: sector_unconverted_layer_reasons(sector, {THEMEPARK_LAYER}) for sector in groups.sectors}
            drawing = {sector.object for sector in groups.sectors if THEMEPARK_LAYER in sector.drawn_layers()}
            self.assertEqual({name for name, sector_reasons in reasons.items() if sector_reasons}, drawing, tile_id)
            self.assertEqual(len(drawing), sector_count, tile_id)
            self.assertTrue(all(sector_reasons in ((), ('terrain-layer-unconverted:1',)) for sector_reasons in reasons.values()))
            unresolved = [sector for sector in groups.sectors if THEMEPARK_TRANSPARENCY_UNRESOLVED_REASON in sector.gap_reasons]
            self.assertEqual(len(unresolved), THEMEPARK_SECTORS_COVERED_BY_LAYER_ONE_OF_UNKNOWN_TRANSPARENCY[tile_id], tile_id)
            self.assertFalse(any(decision.blocking_layer_index == THEMEPARK_LAYER for sector in groups.sectors for decision in sector.decisions
                                 if decision.outcome == COVERED_OUTCOME))
            self.assertTrue(all(sector.drawn_layers() != (THEMEPARK_LAYER,) for sector in groups.sectors), tile_id)
            self.assertTrue(all(sector.drawn_layers()[0] != THEMEPARK_LAYER for sector in unresolved), tile_id)
            self.assertEqual(groups.quads_without_layer, 0, tile_id)


class TwentyFourFourteenDxt3Tests(LockedTileTestCase):
    def test_the_dxt3_layer_is_a_named_gap_on_its_111_scan_sectors_never_zero_and_those_sectors_still_draw_their_other_layers(self):
        from world.terrain_sector_layer_selection import COVERAGE_UNTRACED_OUTCOME
        from world.terrain_sector_serialization import read_terrain_sector_serializations
        tile, groups = self.tile_groups('24_14')
        masks = {item.export_index: item.quad_pass_masks for item in read_terrain_sector_serializations(tile.package, tile.native)}
        gapped = [sector for sector in groups.sectors if UNTRACED_DXT3_REASON in sector.gap_reasons]
        self.assertEqual(len(gapped), 111)
        for sector in gapped:
            self.assertEqual(sector.decisions[DXT3_LAYER].outcome, COVERAGE_UNTRACED_OUTCOME)
            self.assertNotIn(DXT3_LAYER, sector.retained_layers)
            dxt3_group = next(group for group in sector.groups if group.layer_index == DXT3_LAYER)
            self.assertEqual((dxt3_group.quad_indices, bool(dxt3_group.unresolved_quad_indices)), ((), True))
            self.assertTrue(sector.retained_layers)
            self.assertEqual(quad_pass_mask_group_count(masks[sector.export_index]), len(sector.retained_layers) + 1)
            for quad in dxt3_group.unresolved_quad_indices:
                index = (sector.offset[1] + quad // 16) * HEIGHTMAP_SIDE + sector.offset[0] + quad % 16
                self.assertEqual((groups.quad_layer_bits[index] >> DXT3_LAYER & 1, groups.unresolved_quad_layer_bits[index] >> DXT3_LAYER & 1), (0, 1))
        self.assertEqual({sector.object for sector in groups.sectors if sector.decisions[DXT3_LAYER].outcome == COVERAGE_UNTRACED_OUTCOME},
                         {sector.object for sector in gapped})


if __name__ == '__main__':
    unittest.main()
