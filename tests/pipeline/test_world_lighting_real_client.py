import hashlib
import json
from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_assets_lib.texture_source_reader import DXT1_FORMAT_ID
from test_world_lighting_step import arrays_by_name, node_range
from world.bsp_lightmaps import LIGHTMAP_ATLAS_EDGE, read_bsp_lightmaps
from world.light_actors import read_lighting_actors, reference_client_class_chains
from world.lighting_payload import static_mesh_light_list_arrays
from world.raw_map_step import read_tile_map_lock_record
from world.static_mesh_light_list_fields import static_mesh_light_list_fields

REFERENCE_CLIENT = Path('E:/Lineage2-client')
DB7_EXPECTATIONS_PATH = ROOT / 'tests/fixtures/environment/hourly-lighting-db7-converter-expectations.json'
RM19_FIXTURES_PATH = ROOT / 'tests/fixtures/environment/ordinary-static-lighting-rm19-fixtures.json'
RM31_FIXTURES_PATH = ROOT / 'tests/fixtures/environment/bsp-cull-rm31-fixtures.json'

def reference_class_defaults(test_case, prefix):
    from native_assets_lib.class_defaults import ReferenceClientClassScripts
    from synthetic_class_scripts import scratch_work_root_with_world_class_default_cache
    from world.static_placement import ClassDefaults
    return ClassDefaults(scratch_work_root_with_world_class_default_cache(test_case.addCleanup, prefix), ReferenceClientClassScripts(REFERENCE_CLIENT))


def light_cache_flag_lights(package, model, class_defaults, export_indices):
    actors = [{key: package.exports[index - 1][key] for key in ('exportIndex', 'object', 'classObject')} for index in export_indices]
    lights = read_lighting_actors(package, model, actors, reference_client_class_chains(class_defaults)).lights
    return {light.export_index: next((field.value, field.provenance) for field in light.fields if field.field == 'bLightChanged') for light in lights}


@unittest.skipUnless(REFERENCE_CLIENT.is_dir(), 'the conversion client E:/Lineage2-client is absent')
class RealClientLightCacheFlagTests(unittest.TestCase):
    def test_the_20_20_scene_lights_55_128_and_123_of_the_rm26_arches_author_bLightChanged_true(self):
        from world.level_model import read_level_model
        from world.tile_chunk_plan import read_locked_map_package
        package = read_locked_map_package(REFERENCE_CLIENT, '20_20', read_tile_map_lock_record('20_20'))
        lights = light_cache_flag_lights(package, read_level_model(package).model, reference_class_defaults(self, 'light-cache-flags-20-20-'), (55, 128, 123))
        self.assertEqual(lights, {55: (True, 'authored'), 128: (True, 'authored'), 123: (True, 'authored')})


@unittest.skipUnless(REFERENCE_CLIENT.is_dir(), 'the conversion client E:/Lineage2-client is absent')
class RealClientLightmapTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from world.level_model import read_level_model
        from world.tile_chunk_plan import read_locked_map_package
        cls.package = read_locked_map_package(REFERENCE_CLIENT, '20_21', read_tile_map_lock_record('20_21'))
        cls.model = read_level_model(cls.package).model
        cls.expected = json.loads(DB7_EXPECTATIONS_PATH.read_text(encoding='utf-8'))

    def test_the_20_21_lightmap_records_and_atlas_children_match_the_db7_decode(self):
        lightmaps = read_bsp_lightmaps(self.package, self.model)
        expected = self.expected['bsp']
        records = lightmaps.records
        self.assertEqual(len(records), expected['recordCount'])
        self.assertEqual({'textureIndex': [record.texture_index for record in records], 'surface': [record.surface for record in records],
                          'zoneIndex': [record.zone_index for record in records], 'level': [record.level_reference for record in records],
                          'revision': [record.revision for record in records]}, expected['records'])
        self.assertEqual([len(texture.pages) for texture in lightmaps.textures], expected['groupCounts'])
        self.assertEqual({(child['format'], child['width'], child['height']) for child in expected['atlasChildren']}, {(DXT1_FORMAT_ID, 512, 512)})
        self.assertEqual([{'group': page.texture, 'slot': page.slot, 'revision': page.revision, 'compressedRevision': page.compressed_revision}
                          for page in lightmaps.pages],
                         [{key: child[key] for key in ('group', 'slot', 'revision', 'compressedRevision')} for child in expected['atlasChildren']])

    def test_the_20_21_intensity_maps_carry_the_db7_times_and_samples(self):
        from world.native_terrain_sectors import native_terrain
        from world.terrain_intensity_maps import read_terrain_intensity_maps
        expected = self.expected['terrain']
        intensity_maps = read_terrain_intensity_maps(self.package, native_terrain(self.package))
        self.assertEqual((list(intensity_maps.times), intensity_maps.width, intensity_maps.height),
                         (expected['times'], expected['width'], expected['height']))
        self.assertEqual([hashlib.sha256(values).hexdigest() for values in intensity_maps.intensities], expected['intensitySha256'])
        sample = expected['sample']
        self.assertEqual([values[sample['y'] * intensity_maps.width + sample['x']] for values in intensity_maps.intensities], sample['values'])

    def test_static_mesh_actor_1905_keeps_the_db7_colour_count_and_hourly_masks(self):
        from world.light_actors import read_static_mesh_light_list
        expected = self.expected['staticMesh']['instance']
        light_list = read_static_mesh_light_list(self.package, expected['actorExportIndex'], expected['instanceExportIndex'])
        self.assertEqual(light_list.color_count, expected['colourCount'])
        self.assertEqual(len(light_list.scene_lights), expected['sceneLightCount'])
        self.assertEqual([{'light': entry.light_reference, 'maskHex': entry.visibility_bits.hex(), 'flag': entry.applied}
                          for entry in light_list.environment_lights], expected['environmentLights'])

    def test_every_rm19_integrated_actor_stages_the_scale_glow_and_float32_local_to_world_the_native_rebuild_read(self):
        from world.light_actors import read_static_mesh_light_list
        from world.map_actor_properties import TRANSFORMS, actor_properties, decode_property, explicit_properties
        class_defaults = reference_class_defaults(self, 'lighting-reference-class-defaults-')
        for fixture in json.loads(RM19_FIXTURES_PATH.read_text(encoding='utf-8'))['integrated']:
            with self.subTest(actor=fixture['actorExportIndex']):
                light_list = read_static_mesh_light_list(self.package, fixture['actorExportIndex'], fixture['instanceExportIndex'])
                export = self.package.exports[fixture['actorExportIndex'] - 1]
                properties = [decode_property(self.package, tag, 'raw/map.unwrapped.bin') for tag in actor_properties(self.package, export)[0]]
                actor = {'exportIndex': export['exportIndex'], 'classObject': export['classObject'], 'sourceTransform': explicit_properties(properties, TRANSFORMS)}
                fields = static_mesh_light_list_fields(self.package, [actor], [light_list], class_defaults)
                named = arrays_by_name(static_mesh_light_list_arrays([light_list], fields))
                staged = {name: struct.unpack(f'<{len(named[name].values)}f', struct.pack(f'<{len(named[name].values)}f', *named[name].values))
                          for name in ('SMLL.scaleGlow', 'SMLL.localToWorld')}
                self.assertEqual(named['SMLL.ordinaryInputsResolved'].values, (1,))
                self.assertEqual(staged['SMLL.scaleGlow'], (fixture['scaleGlow'],))
                self.assertEqual(list(staged['SMLL.localToWorld']), fixture['localToWorld'])

    def test_the_20_21_lights_297_and_321_resolve_bLightChanged_false_from_the_class_default(self):
        lights = light_cache_flag_lights(self.package, self.model, reference_class_defaults(self, 'light-cache-flags-20-21-'), (297, 321))
        self.assertEqual({export_index: light_changed for export_index, (light_changed, _) in lights.items()}, {297: None, 321: None})
        self.assertEqual({provenance for _, provenance in lights.values()}, {'ue-zero'})

    def test_every_lit_node_of_20_21_has_uvs_inside_its_record_rectangle(self):
        from world.lighting_payload import lightmap_node_ranges
        package, model = self.package, self.model
        lightmaps = read_bsp_lightmaps(package, model)
        self.assertEqual((len(lightmaps.sections), len(lightmaps.records), len(lightmaps.textures), len(lightmaps.pages)), (43, 1888, 9, 30))
        ranges, reasons = lightmap_node_ranges(package, lightmaps, model, [node_range(index, 0) for index in range(len(model.nodes))])
        self.assertEqual(reasons, [])
        outside = 0
        for lightmap_range in ranges:
            if not lightmap_range.uvs:
                continue
            x, y, width, height = lightmaps.records[lightmap_range.record].rectangle
            outside += sum(not (x - 0.75 <= u * LIGHTMAP_ATLAS_EDGE <= x + width + 0.75 and y - 0.75 <= v * LIGHTMAP_ATLAS_EDGE <= y + height + 0.75)
                           for u, v in lightmap_range.uvs)
        self.assertEqual(outside, 0)
        self.assertEqual(sum(len(item.uvs) for item in ranges), 18599)

    def test_every_lit_20_21_node_split_at_its_middle_blends_lightmap_uvs_that_stay_inside_its_record_rectangle(self):
        from world.bsp_chunk_geometry import node_source_polygon
        from world.bsp_chunk_pieces import blended_vertex_values, chunk_grid, clip_node_to_chunk_grid, piece_vertex_sources
        from world.bsp_lightmaps import node_lightmap_uvs
        from world.lighting_payload import lightmap_node_ranges
        from world.static_placement_plan import ChunkRectangle
        package, model = self.package, self.model
        lightmaps = read_bsp_lightmaps(package, model)
        piece_ranges = []
        for index, node in enumerate(model.nodes):
            points = node_source_polygon(model, node)
            if node.i_light_map < 0 or node.num_vertices < 3 or min(point[0] for point in points) == max(point[0] for point in points):
                continue
            low = (min(point[0] for point in points) - 1, min(point[1] for point in points) - 1)
            high = (max(point[0] for point in points) + 1, max(point[1] for point in points) + 1)
            middle = (low[0] + high[0]) / 2
            grid = chunk_grid([ChunkRectangle('west', low, (middle, high[1])), ChunkRectangle('east', (middle, low[1]), high)])
            piece_ranges.extend({**node_range(index, 0), 'vertexSources': piece_vertex_sources(piece)}
                                for piece in clip_node_to_chunk_grid(index, points, grid).pieces.values() if piece.triangles is not None)
        ranges, reasons = lightmap_node_ranges(package, lightmaps, model, piece_ranges)
        self.assertEqual(reasons, [])
        self.assertGreater(sum(1 for lightmap_range in ranges if lightmap_range.uvs), 1000)
        outside = 0
        for lightmap_range in ranges:
            if not lightmap_range.uvs:
                continue
            node_uvs = node_lightmap_uvs(package, lightmaps, model.nodes[lightmap_range.node_range['node']])
            self.assertEqual(lightmap_range.uvs, tuple(blended_vertex_values(node_uvs, lightmap_range.node_range['vertexSources'])))
            x, y, width, height = lightmaps.records[lightmap_range.record].rectangle
            outside += sum(not (x - 0.75 <= u * LIGHTMAP_ATLAS_EDGE <= x + width + 0.75 and y - 0.75 <= v * LIGHTMAP_ATLAS_EDGE <= y + height + 0.75)
                           for u, v in lightmap_range.uvs)
        self.assertEqual(outside, 0)

    def test_each_20_21_render_section_stages_the_masked_poly_flags_of_every_node_drawn_from_it(self):
        from world.bsp_chunk_geometry import unsigned_flags
        from world.lighting_payload import render_section_arrays
        rm31 = json.loads(RM31_FIXTURES_PATH.read_text(encoding='utf-8'))
        section_mask = rm31['sectionPolyFlagsMask']['value']
        staged = arrays_by_name(render_section_arrays(read_bsp_lightmaps(self.package, self.model)))['LMSC.polyFlags'].values
        drawn_nodes = [node for node in self.model.nodes if node.num_vertices > 0]
        mismatched = [node.i_surf for node in drawn_nodes if staged[node.i_section] != unsigned_flags(self.model.surfs[node.i_surf].flags) & section_mask]
        self.assertEqual(mismatched, [])
        distribution = {}
        for surface in self.model.surfs:
            key = f'{unsigned_flags(surface.flags):#x}'
            distribution[key] = distribution.get(key, 0) + 1
        self.assertEqual(distribution, {row['polyFlagsHex']: row['count'] for row in rm31['worldFlagDistribution']['rows']})


if __name__ == '__main__':
    unittest.main()
