from array import array
import hashlib
import json
from pathlib import Path
import struct
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_catalog.ue2 import FormatError
from native_store.catalog_writer import pinned_file_references
from native_store.gap_rows import load_gap_reason_patterns, validate_gap_row
from native_store.store_paths import lane_store_root, lane_work_root
from support.synthetic_texture_sources import use_synthetic_textures_without_a_native_body
from synthetic_class_scripts import scratch_work_root
from test_material_graph import SYNTHETIC_CLASS_DEFAULTS
from test_material_program_images import synthetic_png_bytes
from test_static_mesh_materials_step import synthetic_map_sources
from world import locked_input_receipt, material_texture_images, surface_material_programs, terrain_material_step
from world.surface_material_programs import WorldMaterialSources
from world.terrain_material_step import (TERRAIN_MATERIAL_STEP_ALGORITHM_VERSION, TERRAIN_MATERIAL_STEP_NAME, TerrainMaterialStepError,
                                         run_terrain_material_step, sealed_terrain_material, terrain_material_ledger)
from world.terrain_sector_layer_groups import SectorLayerGroup, SectorLayerGroups, TileLayerGroups
from world.tile_manifest_step import (PENDING_CHUNK_STEPS, PENDING_TILE_STEPS, pending_steps_after_sealed, tile_level_gap_rows, tile_resources)
from world.tile_step_registry import TILE_STEP_NAMES

TILE_ID = '00_00'
SOURCE_IDENTITY = {'path': f'maps/{TILE_ID}.unr', 'sha256': hashlib.sha256(b'synthetic terrain material tile').hexdigest()}
EVIDENCE = f'work/tile__{TILE_ID}/terrain-material/receipt.json'
TEXTURE = 'SyntheticMaterials.SkyTexture'
ALPHA_MAP = 'SyntheticUnported.PlainTexture'
MISSING_TEXTURE = 'Missing.Texture'
TERRAIN_FINGERPRINT = 't' * 64
CONVERTER_SHA256 = 'c' * 64
GRID_SIDE = 4
SECTOR_SIDE = 2
SECTOR_OBJECTS = tuple(f'Fixture.TerrainInfo0.TerrainSector{index}' for index in range(4))


def layer_summary(index, texture, alpha_map, use_alpha=False):
    return {'index': index, 'texture': texture, 'alphaMap': alpha_map, 'useAlpha': use_alpha}


def sector_offset(sector_index):
    return ((sector_index % SECTOR_SIDE) * SECTOR_SIDE, (sector_index // SECTOR_SIDE) * SECTOR_SIDE)


def synthetic_tile_groups(drawn_quads_by_sector, unresolved_quads_by_sector=None, reasons_by_sector=None, quads_without_layer=0):
    bits, unresolved_bits, sectors = array('H', bytes(2 * GRID_SIDE * GRID_SIDE)), array('H', bytes(2 * GRID_SIDE * GRID_SIDE)), []
    for sector_index, sector_object in enumerate(SECTOR_OBJECTS):
        drawn, unresolved = drawn_quads_by_sector.get(sector_index, {}), (unresolved_quads_by_sector or {}).get(sector_index, {})
        groups = []
        for ordinal, layer_index in enumerate(sorted({*drawn, *unresolved})):
            groups.append(SectorLayerGroup(ordinal, layer_index, tuple(drawn.get(layer_index, ())), tuple(unresolved.get(layer_index, ()))))
            for target, quads in ((bits, drawn.get(layer_index, ())), (unresolved_bits, unresolved.get(layer_index, ()))):
                for quad in quads:
                    x, y = sector_offset(sector_index)[0] + quad % SECTOR_SIDE, sector_offset(sector_index)[1] + quad // SECTOR_SIDE
                    target[y * GRID_SIDE + x] |= 1 << layer_index
        sectors.append(SectorLayerGroups(sector_object, sector_index + 2, sector_offset(sector_index), tuple(group.layer_index for group in groups), (),
                                         tuple(groups), (), tuple((reasons_by_sector or {}).get(sector_index, ()))))
    return TileLayerGroups(GRID_SIDE, GRID_SIDE, tuple(sectors), bits, unresolved_bits, quads_without_layer)


EVERY_QUAD = (0, 1, 2, 3)
BASE_EVERYWHERE_AND_LAYER_2_ON_TWO_SECTORS = {0: {0: EVERY_QUAD, 2: (1, 3)}, 1: {0: EVERY_QUAD}, 2: {0: EVERY_QUAD}, 3: {0: EVERY_QUAD, 2: (0,)}}


class TerrainLayerProgramTests(unittest.TestCase):
    def setUp(self):
        use_synthetic_textures_without_a_native_body(self)
        self.project_root = scratch_work_root(self, 'terrain-material-project-')
        self.store_root = lane_store_root(self.project_root, 'world')
        self.store_root.mkdir(parents=True)
        self.converted_textures = []

        def texture(work, reference):
            self.converted_textures.append(reference)
            return synthetic_png_bytes(), {}, reference

        converter = SimpleNamespace(output=scratch_work_root(self, 'terrain-material-converter-'), texture=texture)
        self.sources = WorldMaterialSources(synthetic_map_sources(), converter, lane_work_root(self.project_root, 'world'), None, self.store_root)
        material_texture_images.stored_texture_images_by_store_root.clear()
        self.addCleanup(material_texture_images.stored_texture_images_by_store_root.clear)

    def run_step(self, chunk_layers, groups):
        chunks = [{'chunkId': f'chunk-0-{index}', 'layers': layers} for index, layers in enumerate(chunk_layers)]
        locked = lambda paths: [{'path': path, 'sha256': 'a' * 64} for path in paths]
        self.selection_calls = []

        def select(client_root, tile_id, lock_record, terrain_unit, prefix_layers, sources):
            self.selection_calls.append([layer['index'] for layer in prefix_layers])
            return groups

        patches = (patch.object(terrain_material_step, 'read_tile_map_lock_record', return_value={'eSha256': SOURCE_IDENTITY['sha256']}),
                   patch.object(terrain_material_step, 'sealed_terrain_chunks',
                                return_value=(SimpleNamespace(fingerprint=TERRAIN_FINGERPRINT), chunks, None)),
                   patch.object(terrain_material_step, 'implementation_hash', return_value=CONVERTER_SHA256),
                   patch.object(terrain_material_step, 'world_material_sources', return_value=self.sources),
                   patch.object(terrain_material_step, 'select_tile_layer_groups', side_effect=select),
                   patch.object(terrain_material_step, 'locked_input_records', side_effect=locked),
                   patch.object(locked_input_receipt, 'locked_input_records', side_effect=locked),
                   patch.object(surface_material_programs, 'kept_material_class_defaults', return_value=SYNTHETIC_CLASS_DEFAULTS))
        for active in patches:
            active.start()
            self.addCleanup(active.stop)
        row = run_terrain_material_step(self.project_root, self.project_root / 'client', TILE_ID)
        _, product = sealed_terrain_material(self.project_root, TILE_ID, {'eSha256': SOURCE_IDENTITY['sha256']})
        return row, product

    def store_bytes(self, resource):
        return (self.store_root / resource.removeprefix('/l2/')).read_bytes()

    def listing_of(self, product):
        payload = self.store_bytes(product['listing']['resource'])
        self.assertEqual(hashlib.sha256(payload).hexdigest(), product['listing']['sha256'])
        return json.loads(payload)

    def test_only_drawn_layers_are_listed_with_their_programs_and_quad_counts_in_increasing_layer_order(self):
        layers = [layer_summary(0, TEXTURE, ALPHA_MAP), layer_summary(1, TEXTURE, TEXTURE), layer_summary(2, ALPHA_MAP, TEXTURE, use_alpha=True)]
        row, product = self.run_step([layers, layers], synthetic_tile_groups(BASE_EVERYWHERE_AND_LAYER_2_ON_TWO_SECTORS))
        self.assertEqual(self.selection_calls, [[0, 1, 2]])
        listing = self.listing_of(product)
        self.assertEqual((listing['kind'], listing['schemaVersion'], listing['tileId']), ('native-tile-terrain-materials', 2, TILE_ID))
        self.assertEqual([layer['index'] for layer in listing['layers']], [0, 2])
        self.assertEqual([(layer['texture'], layer['alphaMap'], layer['useAlpha']) for layer in listing['layers']],
                         [(TEXTURE, ALPHA_MAP, False), (ALPHA_MAP, TEXTURE, True)])
        self.assertEqual([(layer['drawnQuads'], layer['unresolvedQuads']) for layer in listing['layers']], [(16, 0), (3, 0)])
        for layer in listing['layers']:
            self.assertTrue(layer['rootsPorted'])
            self.assertEqual(layer['gapReasons'], [])
            for program in (layer['textureProgram'], layer['alphaMapProgram']):
                self.assertTrue((self.store_root / program['directory'] / 'program.json').is_file())
        self.assertEqual((product['layerCount'], product['convertedLayerCount']), (2, 2))
        self.assertEqual((row['step'], row['status']), (TERRAIN_MATERIAL_STEP_NAME, 'pass'))
        self.assertEqual(sorted(self.converted_textures), sorted([TEXTURE, ALPHA_MAP]))
        self.assertEqual(TERRAIN_MATERIAL_STEP_ALGORITHM_VERSION, 2)

    def test_the_quad_layer_bits_resources_hold_one_little_endian_uint16_per_quad_with_bit_i_for_authored_layer_i(self):
        layers = [layer_summary(0, TEXTURE, ALPHA_MAP), layer_summary(2, ALPHA_MAP, TEXTURE)]
        groups = synthetic_tile_groups(BASE_EVERYWHERE_AND_LAYER_2_ON_TWO_SECTORS, unresolved_quads_by_sector={1: {2: (3,)}})
        listing = self.listing_of(self.run_step([layers], groups)[1])
        for field, bits in (('quadLayerBits', groups.quad_layer_bits), ('unresolvedQuadLayerBits', groups.unresolved_quad_layer_bits)):
            with self.subTest(field=field):
                resource = listing[field]
                payload = self.store_bytes(resource['resource'])
                self.assertEqual((resource['width'], resource['height'], resource['bytes']), (GRID_SIDE, GRID_SIDE, 2 * GRID_SIDE * GRID_SIDE))
                self.assertEqual(hashlib.sha256(payload).hexdigest(), resource['sha256'])
                self.assertEqual(list(struct.unpack(f'<{GRID_SIDE * GRID_SIDE}H', payload)), list(bits))
                self.assertIn(resource['resource'].removeprefix('/l2/native-materials/'), listing['files'])
        self.assertEqual(struct.unpack_from('<H', self.store_bytes(listing['quadLayerBits']['resource']), 2 * 1)[0], 0b101)
        self.assertEqual(listing['quadsWithoutLayer'], 0)
        self.assertEqual([layer['unresolvedQuads'] for layer in listing['layers']], [0, 1])

    def test_a_drawn_layer_whose_alpha_map_does_not_convert_is_unconverted_on_exactly_the_sectors_that_draw_it(self):
        layers = [layer_summary(0, TEXTURE, ALPHA_MAP), layer_summary(2, TEXTURE, MISSING_TEXTURE)]
        _, product = self.run_step([layers], synthetic_tile_groups(BASE_EVERYWHERE_AND_LAYER_2_ON_TWO_SECTORS))
        missing = self.listing_of(product)['layers'][1]
        self.assertEqual((missing['alphaMapProgram'], missing['rootsPorted']), (None, False))
        self.assertEqual(missing['gapReasons'], ['decode-failed:FormatError:material package missing or ambiguous'])
        self.assertEqual([(row['sourceIdentity'].get('object'), row['status'], row['reason']) for row in product['gapRows']],
                         [(MISSING_TEXTURE, 'failed', 'decode-failed:FormatError:material package missing or ambiguous'),
                          (SECTOR_OBJECTS[0], 'gap', 'terrain-layer-unconverted:2'), (SECTOR_OBJECTS[3], 'gap', 'terrain-layer-unconverted:2')])
        self.assertEqual((product['layerCount'], product['convertedLayerCount']), (2, 1))
        patterns = load_gap_reason_patterns()
        for gap_row in product['gapRows']:
            validate_gap_row(gap_row, patterns)

    def test_sector_selection_reasons_and_quads_without_a_layer_become_listed_gap_rows_naming_the_sector(self):
        groups = synthetic_tile_groups({0: {0: EVERY_QUAD}, 1: {0: EVERY_QUAD}, 2: {0: EVERY_QUAD}, 3: {0: (0, 1, 2)}},
                                       reasons_by_sector={1: ('terrain-alpha-map-format-unported:8:7', 'terrain-quad-triangle-coverage-untraced:3')},
                                       quads_without_layer=1)
        row, product = self.run_step([[layer_summary(0, TEXTURE, ALPHA_MAP)]], groups)
        self.assertEqual([(row['sourceIdentity'].get('object'), row['reason']) for row in product['gapRows']],
                         [(SECTOR_OBJECTS[1], 'terrain-alpha-map-format-unported:8:7'), (SECTOR_OBJECTS[1], 'terrain-quad-triangle-coverage-untraced:3'),
                          (None, 'terrain-quads-without-layer:1')])
        self.assertEqual(self.listing_of(product)['quadsWithoutLayer'], 1)
        self.assertEqual((row['status'], row['reason']), ('gap', 'terrain-alpha-map-format-unported:8:7'))
        patterns = load_gap_reason_patterns()
        for gap_row in product['gapRows']:
            validate_gap_row(gap_row, patterns)

    def test_chunks_that_list_different_layers_are_refused(self):
        with self.assertRaisesRegex(TerrainMaterialStepError, 'list different layers'):
            self.run_step([[layer_summary(0, TEXTURE, ALPHA_MAP)], [layer_summary(0, ALPHA_MAP, TEXTURE)]], synthetic_tile_groups({}))

    def test_a_terrain_without_a_valid_prefix_layer_or_without_a_drawn_layer_is_refused(self):
        with self.assertRaisesRegex(FormatError, 'has no valid-prefix terrain layer'):
            self.run_step([[]], synthetic_tile_groups({}))
        with self.assertRaisesRegex(FormatError, 'has no drawn terrain layer'):
            self.run_step([[layer_summary(0, TEXTURE, ALPHA_MAP)]], synthetic_tile_groups({}))

    def test_a_second_run_is_a_ledger_skip(self):
        layers, groups = [[layer_summary(0, TEXTURE, ALPHA_MAP)]], synthetic_tile_groups({0: {0: EVERY_QUAD}})
        first = self.run_step(layers, groups)
        self.assertEqual(self.run_step(layers, groups), first)
        self.assertEqual(len(self.converted_textures), 2)
        self.assertIsNotNone(terrain_material_ledger(self.project_root).sealed_receipt(f'tile:{TILE_ID}'))

    def test_the_listing_pins_every_program_texture_and_quad_layer_bits_file_for_the_union_walk(self):
        _, product = self.run_step([[layer_summary(0, TEXTURE, ALPHA_MAP)]], synthetic_tile_groups({0: {0: EVERY_QUAD}}))
        listing = self.listing_of(product)
        references = pinned_file_references(listing, 'synthetic terrain listing', 'native-materials')
        self.assertEqual(sorted({reference.relative for reference in references}), sorted(f'native-materials/{member}' for member in listing['files']))
        for reference in references:
            self.assertEqual(hashlib.sha256((self.store_root / reference.relative).read_bytes()).hexdigest(), reference.sha256)
        self.assertEqual(sum(1 for member in listing['files'] if member.endswith('.bin') and 'quad-layer-bits' in member), 2)
        self.assertLessEqual({listing[field]['resource'] for field in ('quadLayerBits', 'unresolvedQuadLayerBits')},
                             {f'/l2/{reference.relative}' for reference in references})

    def test_the_tile_and_chunk_manifests_pin_the_listing_and_drop_the_pending_terrain_material_row(self):
        _, product = self.run_step([[layer_summary(0, TEXTURE, MISSING_TEXTURE)]], synthetic_tile_groups({0: {0: EVERY_QUAD}}))
        self.assertEqual(tile_resources(None, None, terrain_material=product),
                         [{'kind': 'terrain-materials', 'manifest': product['listing']['resource'], 'manifestSha256': product['listing']['sha256'],
                           'manifestBytes': product['listing']['bytes']}])
        self.assertIn(TERRAIN_MATERIAL_STEP_NAME, pending_steps_after_sealed(PENDING_TILE_STEPS, None, None))
        self.assertNotIn(TERRAIN_MATERIAL_STEP_NAME, pending_steps_after_sealed(PENDING_TILE_STEPS, None, None, terrain_material=product))
        self.assertNotIn(TERRAIN_MATERIAL_STEP_NAME, pending_steps_after_sealed(PENDING_CHUNK_STEPS, None, None, terrain_material=product))
        rows = tile_level_gap_rows(TILE_ID, SOURCE_IDENTITY, EVIDENCE, None, None, None, None, terrain_material=product)
        self.assertEqual([(row['step'], row['status']) for row in rows if row['step'] == TERRAIN_MATERIAL_STEP_NAME],
                         [(TERRAIN_MATERIAL_STEP_NAME, 'gap')])

    def test_the_step_runs_after_terrain_and_before_the_manifest(self):
        self.assertLess(TILE_STEP_NAMES.index('terrain'), TILE_STEP_NAMES.index(TERRAIN_MATERIAL_STEP_NAME))
        self.assertEqual(TILE_STEP_NAMES[-1], 'manifest')


if __name__ == '__main__':
    unittest.main()
