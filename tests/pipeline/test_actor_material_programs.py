import hashlib
import io
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import zipfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from actors import actor_material_programs
from actors.actor_arguments import actor_model_key_argument
from native_assets_lib.material_name_load import NULL_MATERIAL_FALLBACK_BINDING, NULL_MATERIAL_FALLBACK_TEXTURE
from actors.actor_material_programs import (MATERIAL_PROGRAMS_STEP, ActorMaterialProgramError, MaterialPathTwoExportsError, SlotMaterialExport,
                                            actor_material_object_inventory, convert_actor_material_programs, material_program_listing,
                                            model_records_of_catalog_key, model_slot_material_exports)
from material_graph_fixture import build_synthetic_material_package
from material_name_load_fixture import read_survey_names, survey_material_class_resolver
from native_assets import exact_export_of_reference
from native_assets_lib.material_loader import MaterialLoader
from native_assets_lib.gltf import json_bytes
from native_store.catalog_writer import merge_catalog_slice, pinned_file_references, read_store_catalog, validate_catalog_record
from native_store.verified_file_writes import CatalogWriteError
from native_store.store_paths import lane_store_root, lane_work_root
from native_store.unit_ledger import UnitLedger
from support.synthetic_texture_sources import use_synthetic_textures_without_a_native_body
from synthetic_class_scripts import scratch_work_root
from test_material_graph import SYNTHETIC_CLASS_DEFAULTS
from test_material_program_images import synthetic_png_bytes
from test_static_mesh_materials_step import MISSING_MATERIAL, TEXTURED_MATERIAL, TEXTURED_MATERIAL_TEXTURE, UNPORTED_MATERIAL, synthetic_map_sources
from world import surface_material_programs
from world.surface_material_programs import MaterialProgramOutcome, WorldMaterialSources, resolve_material_export

CONVERTER_SHA256 = 'c' * 64
UNPORTED_MATERIAL_TEXTURE = 'SyntheticUnported.PlainTexture'
LOCKED_PACKAGE_SHA256 = 'a' * 64
SAME_PATH_PACKAGE_PATH = 'systextures/LineageWeaponsTex.utx'
SAME_PATH_PACKAGE = build_synthetic_material_package('same-path-weapon-materials.json')
TALLUM_CLIENT_NAME = 'LineageWeaponsTex.tallum_blade_t00_wp'
TALLUM_PATH = 'LineageWeaponsTex.tallum_blade.tallum_blade_t00_wp'
TALLUM_DIFFUSE = 'LineageWeaponsTex.tallum_blade.tallum_blade_t00_sp'
DRAGON_FLAME_CLIENT_NAME = 'LineageWeaponsTex.dragon_flame_head_t00_wp'
DRAGON_FLAME_PATH = 'LineageWeaponsTex.dragon_flame_head.dragon_flame_head_t00_wp'


def graph_slot(material_object):
    return {'sourceReference': material_object.split('.')[0] + '.ShortName', 'nativeMaterialGraph': [{'object': material_object}],
            'texture': 'Synthetic.Leaf'}


def actor_map_sources():
    world_map_sources = synthetic_map_sources()
    return SimpleNamespace(paths={**world_map_sources.paths, 'lineageweaponstex': [SAME_PATH_PACKAGE_PATH]},
                           get=lambda path: SAME_PATH_PACKAGE if path == SAME_PATH_PACKAGE_PATH else world_map_sources.get(path))


def client_name_loaded_slot(work, client_name):
    converter = SimpleNamespace(package=lambda package_name: (Path(SAME_PATH_PACKAGE_PATH), SAME_PATH_PACKAGE), select=exact_export_of_reference,
                                texture_of_export=lambda work, path, package, item: (synthetic_png_bytes(), {}, item['object']))
    loader = MaterialLoader(converter)
    loader.material_class_resolver = survey_material_class_resolver(read_survey_names())
    _, _, texture, texture_export_index, graph = loader.material_texture_of_client_name(work, client_name)
    return {'sourceReference': client_name, 'texture': texture, 'textureExportIndex': texture_export_index,
            'nativeMaterialGraph': json.loads(json.dumps(graph))}


def synthetic_model_archive(metadata):
    output = io.BytesIO()
    with zipfile.ZipFile(output, 'w') as archive:
        archive.writestr('provenance.json', json.dumps({'metadata': metadata}))
    return output.getvalue()


class ActorMaterialProgramTests(unittest.TestCase):
    def setUp(self):
        use_synthetic_textures_without_a_native_body(self)
        self.project_root = scratch_work_root(self, 'actor-material-programs-project-')
        self.store_root = lane_store_root(self.project_root, 'actors')
        self.store_root.mkdir(parents=True)
        self.converted_textures = []

        def texture(work, reference):
            self.converted_textures.append(reference)
            return synthetic_png_bytes(), {}, reference

        self.converter = SimpleNamespace(output=scratch_work_root(self, 'actor-material-programs-converter-'), texture=texture)
        self.sources = WorldMaterialSources(actor_map_sources(), self.converter, lane_work_root(self.project_root, 'actors'), None, self.store_root)
        self.preflights = []
        for active in (patch.object(actor_material_programs, 'actor_material_sources', return_value=self.sources),
                       patch.object(actor_material_programs, 'implementation_hash', return_value=CONVERTER_SHA256),
                       patch.object(actor_material_programs, 'locked_input_records',
                                    side_effect=lambda paths: [{'path': path, 'sha256': LOCKED_PACKAGE_SHA256} for path in paths]),
                       patch.object(surface_material_programs, 'kept_material_class_defaults', return_value=SYNTHETIC_CLASS_DEFAULTS)):
            active.start()
            self.addCleanup(active.stop)

    def stage_models(self, records_and_metadata):
        models = []
        for record_id, metadata in records_and_metadata:
            archive = synthetic_model_archive(metadata)
            sha256 = hashlib.sha256(archive).hexdigest()
            (self.store_root / sha256).mkdir(exist_ok=True)
            (self.store_root / sha256 / 'asset.l2asset').write_bytes(archive)
            models.append({'id': record_id, 'archive': f'/l2/{sha256}/asset.l2asset', 'archiveSha256': sha256})
        (self.store_root / 'catalog.json').write_bytes(json_bytes({'schemaVersion': 1, 'models': models}))
        return models

    def convert(self, limit=None, catalog_key=None):
        return convert_actor_material_programs(self.project_root, self.project_root / 'client', self.converter, self.store_root,
                                               lambda: self.preflights.append(True), limit, catalog_key)

    def catalog(self):
        return read_store_catalog(self.store_root)[0]

    def listing_of(self, record):
        payload = (self.store_root / record['manifest'].removeprefix('/l2/')).read_bytes()
        self.assertEqual((hashlib.sha256(payload).hexdigest(), len(payload)), (record['manifestSha256'], record['manifestBytes']))
        return json.loads(payload)

    def test_two_models_naming_one_object_share_one_unit_and_an_unbound_slot_names_none(self):
        models = self.stage_models([
            ('npc-model:' + '1' * 64, {'materialSlots': [graph_slot(TEXTURED_MATERIAL), {'binding': 'unbound-source-slot'}]}),
            ('interlude:item:7:body-part:0:weapon', {'materialSlots': [graph_slot(TEXTURED_MATERIAL.upper())]}),
            ('character-model:0', {'parts': [{'materialSlots': [graph_slot(UNPORTED_MATERIAL)]},
                                             {'materialSlots': [graph_slot(TEXTURED_MATERIAL)]}]})])
        self.assertEqual(actor_material_object_inventory(self.store_root, models),
                         [SlotMaterialExport(TEXTURED_MATERIAL, None), SlotMaterialExport(UNPORTED_MATERIAL, None)])
        outcomes, summary = self.convert()
        self.assertEqual([(outcome['key'], outcome['status']) for outcome in outcomes],
                         [(f'material-program:{TEXTURED_MATERIAL}', 'pass'), (f'material-program:{UNPORTED_MATERIAL}', 'gap')])
        self.assertEqual((summary['inventory'], summary['pendingBefore'], summary['sealedUnits'], summary['statusCounts']),
                         (2, 2, 2, {'gap': 1, 'pass': 1}))
        self.assertEqual(self.converted_textures, [TEXTURED_MATERIAL_TEXTURE, UNPORTED_MATERIAL_TEXTURE])
        self.assertEqual(len(self.preflights), 2)

    def test_a_ported_program_publishes_a_pinned_listing_record_whose_files_the_union_walk_follows(self):
        self.stage_models([('npc-model:' + '1' * 64, {'materialSlots': [graph_slot(TEXTURED_MATERIAL)]})])
        self.convert()
        record = self.catalog()['materialPrograms'][0]
        self.assertEqual(validate_catalog_record('materialPrograms', record)['id'], f'material-program:{TEXTURED_MATERIAL}')
        listing = self.listing_of(record)
        self.assertEqual(sorted(listing), ['exportIndex', 'files', 'gapReasons', 'kind', 'program', 'rootPorted', 'schemaVersion', 'sourceObject'])
        self.assertEqual((listing['kind'], listing['schemaVersion'], listing['sourceObject'], listing['exportIndex'], listing['rootPorted'], listing['gapReasons']),
                         ('native-actor-material-program', 1, TEXTURED_MATERIAL, None, True, []))
        self.assertIn(listing['program']['directory'].removeprefix('native-materials/') + '/program.json', listing['files'])
        references = pinned_file_references(listing, 'synthetic listing', 'native-materials')
        self.assertEqual(sorted(reference.relative for reference in references), sorted(f'native-materials/{member}' for member in listing['files']))
        for reference in references:
            self.assertEqual(hashlib.sha256((self.store_root / reference.relative).read_bytes()).hexdigest(), reference.sha256)

    def test_an_unported_root_and_a_missing_package_seal_their_reasons_and_write_no_key_gap_row(self):
        self.stage_models([('npc-model:' + '1' * 64, {'materialSlots': [graph_slot(UNPORTED_MATERIAL),
                                                                        graph_slot(MISSING_MATERIAL)]})])
        outcomes, _ = self.convert()
        self.assertEqual({outcome['key']: outcome['reason'] for outcome in outcomes},
                         {f'material-program:{MISSING_MATERIAL}': 'decode-failed:FormatError:material package missing or ambiguous',
                          f'material-program:{UNPORTED_MATERIAL}': 'material-class-unported:Engine.GlowModifier'})
        listings = {self.listing_of(record)['sourceObject']: self.listing_of(record) for record in self.catalog()['materialPrograms']}
        self.assertEqual((listings[MISSING_MATERIAL]['program'], listings[MISSING_MATERIAL]['rootPorted']), (None, False))
        self.assertFalse(listings[UNPORTED_MATERIAL]['rootPorted'])
        self.assertTrue(listings[UNPORTED_MATERIAL]['program']['directory'].startswith('native-materials/'))
        ledger = UnitLedger(lane_work_root(self.project_root, 'actors'), MATERIAL_PROGRAMS_STEP, 1)
        self.assertEqual([receipt['gapRows'] for receipt in ledger.sealed_receipts()], [[], []])
        self.assertFalse((self.project_root / 'artifacts' / 'lane-store' / 'actors' / 'gap-rows').exists())

    def test_a_second_run_is_a_ledger_skip_and_a_limit_converts_only_that_many_pending_units(self):
        self.stage_models([('npc-model:' + '1' * 64, {'materialSlots': [graph_slot(TEXTURED_MATERIAL),
                                                                        graph_slot(UNPORTED_MATERIAL)]})])
        first_outcomes, first = self.convert(limit=1)
        self.assertEqual(([outcome['key'] for outcome in first_outcomes], first['sealedUnits']), ([f'material-program:{TEXTURED_MATERIAL}'], 1))
        catalog_after_first = self.catalog()
        _, second = self.convert(limit=5)
        self.assertEqual((second['pendingBefore'], second['convertedUnits'], second['sealedUnits']), (1, 1, 2))
        self.assertEqual(self.catalog()['materialPrograms'][0], catalog_after_first['materialPrograms'][0])
        third_outcomes, third = self.convert()
        self.assertEqual((third_outcomes, third['pendingBefore'], third['store']['filesWritten']), ([], 0, 0))
        self.assertEqual(self.converted_textures, [TEXTURED_MATERIAL_TEXTURE, UNPORTED_MATERIAL_TEXTURE])

    def test_the_single_key_form_converts_only_the_objects_of_that_key_models(self):
        self.stage_models([('interlude:item:7:body-part:0:weapon', {'materialSlots': [graph_slot(TEXTURED_MATERIAL)]}),
                           ('character-model:3', {'parts': [{'materialSlots': [graph_slot(UNPORTED_MATERIAL)]}]})])
        outcomes, summary = self.convert(catalog_key='item:7')
        self.assertEqual(([outcome['key'] for outcome in outcomes], summary['inventory']), ([f'material-program:{TEXTURED_MATERIAL}'], 1))
        self.assertEqual([record['id'] for record in model_records_of_catalog_key(self.store_root, self.catalog(), 'character:3')],
                         ['character-model:3'])
        with self.assertRaisesRegex(ActorMaterialProgramError, 'item:8 names no model'):
            model_records_of_catalog_key(self.store_root, self.catalog(), 'item:8')

    def test_every_null_material_section_shares_one_engine_default_texture_unit_rw21_q4(self):
        null_material_slot = {'binding': NULL_MATERIAL_FALLBACK_BINDING, 'sourceMaterial': 'None', 'texture': NULL_MATERIAL_FALLBACK_TEXTURE,
                              'textureExportIndex': 2756, 'nativeMaterialGraph': []}
        models = self.stage_models([('npc-model:' + '1' * 64, {'materialSlots': [null_material_slot]}),
                                    ('npc-model:' + '2' * 64, {'materialSlots': [graph_slot(TEXTURED_MATERIAL), null_material_slot]})])
        self.assertEqual(actor_material_object_inventory(self.store_root, models),
                         [SlotMaterialExport(NULL_MATERIAL_FALLBACK_TEXTURE, 2756), SlotMaterialExport(TEXTURED_MATERIAL, None)])

    def test_a_slot_names_the_object_and_export_index_the_converter_resolved_for_its_root(self):
        models = self.stage_models([('npc-model:' + '1' * 64, {'materialSlots': [
            {'sourceReference': 'Pack.Short', 'texture': 'Pack.Group.TextureRoot', 'textureExportIndex': 4},
            {'sourceReference': 'Pack.Other', 'nativeMaterialGraph': [{'object': 'Pack.Group.ShaderRoot', 'exportIndex': 5}], 'texture': 'Pack.Group.Leaf',
             'textureExportIndex': 6},
            {'sourceReference': 'Pack.Third', 'unsupportedMaterialAdapter': {'class': 'Combiner', 'object': 'pack.group.combinerroot', 'exportIndex': 7}},
            {'sourceReference': 'Pack.Fourth', 'texture': 'Pack.Group.Unindexed'},
            {'binding': 'unbound-source-slot'}]})])
        self.assertEqual(model_slot_material_exports(self.store_root, models[0]),
                         [SlotMaterialExport('Pack.Group.TextureRoot', 4), SlotMaterialExport('Pack.Group.ShaderRoot', 5),
                          SlotMaterialExport('pack.group.combinerroot', 7), SlotMaterialExport('Pack.Group.Unindexed', None), None])
        apostrophe = "LineageWeaponsTex.knife_o'_silenus.knife_o'_silenus_t00_wp"
        self.stage_models([('interlude:item:241:body-part:7:weapon', {'materialSlots': [{'texture': apostrophe}]})])
        self.assertEqual(actor_material_object_inventory(self.store_root, self.catalog()['models']), [SlotMaterialExport(apostrophe, None)])
        self.assertEqual(validate_catalog_record('materialPrograms', {'id': f'material-program:{apostrophe}', 'manifest': f'/l2/native-materials/material-program-{"e" * 64}.json',
                                                                       'manifestSha256': 'e' * 64, 'manifestBytes': 10})['id'], f'material-program:{apostrophe}')
        self.stage_models([('npc-model:' + '1' * 64, {'materialSlots': [{'texture': 'Pack.Group.Same'}]}),
                           ('npc-model:' + '2' * 64, {'materialSlots': [{'texture': 'pack.group.same'}]})])
        self.assertEqual(actor_material_object_inventory(self.store_root, self.catalog()['models']), [SlotMaterialExport('Pack.Group.Same', None)])

    def test_the_inventory_refuses_a_changed_archive_and_a_slot_reference_that_is_no_object_name(self):
        models = self.stage_models([('npc-model:' + '1' * 64, {'materialSlots': [{'texture': 'not an object'}]})])
        with self.assertRaisesRegex(ActorMaterialProgramError, 'no qualified object name'):
            actor_material_object_inventory(self.store_root, models)
        with self.assertRaisesRegex(ActorMaterialProgramError, 'differs from its SHA-256'):
            actor_material_object_inventory(self.store_root, [{**models[0], 'archiveSha256': 'f' * 64}])
        models = self.stage_models([('npc-model:' + '1' * 64, {'materialSlots': [{'texture': 'Pack.Group.Leaf', 'textureExportIndex': 0}]})])
        with self.assertRaisesRegex(ActorMaterialProgramError, 'export index that is no export: 0'):
            actor_material_object_inventory(self.store_root, models)

    def test_the_tallum_shader_and_the_dragon_flame_texture_seal_path_records_whose_listing_names_the_chosen_export_index(self):
        work = scratch_work_root(self, 'actor-material-programs-name-load-')
        tallum, dragon_flame = client_name_loaded_slot(work, TALLUM_CLIENT_NAME), client_name_loaded_slot(work, DRAGON_FLAME_CLIENT_NAME)
        self.assertEqual(([(node['object'], node['exportIndex'], node['class']) for node in tallum['nativeMaterialGraph']],
                          tallum['texture'], tallum['textureExportIndex']), ([(TALLUM_PATH, 822, 'Shader')], TALLUM_DIFFUSE, 52))
        self.assertEqual((dragon_flame['nativeMaterialGraph'], dragon_flame['texture'], dragon_flame['textureExportIndex']), ([], DRAGON_FLAME_PATH, 71))
        self.stage_models([('interlude:item:80:body-part:0:weapon', {'materialSlots': [tallum]}),
                           ('interlude:item:7895:body-part:0:weapon', {'materialSlots': [dragon_flame]})])
        outcomes, summary = self.convert()
        self.assertEqual([(outcome['key'], outcome['status'], outcome['reason']) for outcome in outcomes],
                         [(f'material-program:{DRAGON_FLAME_PATH}', 'pass', None), (f'material-program:{TALLUM_PATH}', 'pass', None)])
        self.assertEqual(summary['statusCounts'], {'pass': 2})
        records = {record['id']: record for record in self.catalog()['materialPrograms']}
        for path, export_index in ((DRAGON_FLAME_PATH, 71), (TALLUM_PATH, 822)):
            self.assertEqual(validate_catalog_record('materialPrograms', records[f'material-program:{path}'])['id'], f'material-program:{path}')
            listing = self.listing_of(records[f'material-program:{path}'])
            self.assertEqual((listing['sourceObject'], listing['exportIndex'], listing['rootPorted'], listing['gapReasons']), (path, export_index, True, []))
        self.assertEqual(self.converted_textures, [DRAGON_FLAME_PATH, TALLUM_DIFFUSE])

    def test_the_inventory_refuses_two_different_chosen_exports_at_one_path(self):
        self.stage_models([('interlude:item:80:body-part:0:weapon', {'materialSlots': [
            {'nativeMaterialGraph': [{'object': TALLUM_PATH, 'exportIndex': 822, 'class': 'Shader'}], 'texture': TALLUM_DIFFUSE, 'textureExportIndex': 52}]}),
                           ('interlude:item:81:body-part:0:weapon', {'materialSlots': [
                               {'nativeMaterialGraph': [], 'texture': TALLUM_PATH.upper(), 'textureExportIndex': 963}]})])
        with self.assertRaisesRegex(MaterialPathTwoExportsError, f'material path {TALLUM_PATH} names two chosen exports, export index 822 and export index 963'):
            actor_material_object_inventory(self.store_root, self.catalog()['models'])
        with self.assertRaises(MaterialPathTwoExportsError):
            self.convert()
        self.stage_models([('npc-model:' + '1' * 64, {'materialSlots': [{'texture': TEXTURED_MATERIAL, 'textureExportIndex': 4}]}),
                           ('npc-model:' + '2' * 64, {'materialSlots': [{'texture': TEXTURED_MATERIAL}]})])
        with self.assertRaisesRegex(MaterialPathTwoExportsError, 'export index 4 and export index None'):
            actor_material_object_inventory(self.store_root, self.catalog()['models'])

    def test_a_path_resolves_by_the_slot_export_index_and_a_plain_path_with_two_exports_is_refused(self):
        map_sources = self.sources.map_sources
        textured_export_index = next(item['exportIndex'] for item in map_sources.get('textures/SyntheticMaterials.utx').exports
                                     if item['object'] == TEXTURED_MATERIAL)
        self.assertEqual(resolve_material_export(map_sources, TEXTURED_MATERIAL)[1]['exportIndex'], textured_export_index)
        self.assertEqual(resolve_material_export(map_sources, TEXTURED_MATERIAL, textured_export_index)[1]['exportIndex'], textured_export_index)
        self.assertEqual([(item['exportIndex'], item['className']) for item in
                          (resolve_material_export(map_sources, TALLUM_PATH, index)[1] for index in (822, 963))], [(822, 'Shader'), (963, 'Texture')])
        for path, export_index in ((TALLUM_PATH, None), (TALLUM_PATH, 52), (TEXTURED_MATERIAL, textured_export_index + 1)):
            with self.subTest(path=path, export_index=export_index), self.assertRaisesRegex(Exception, 'material export missing or ambiguous'):
                resolve_material_export(map_sources, path, export_index)

    def test_a_listing_with_an_unported_root_and_no_reason_is_refused(self):
        with self.assertRaisesRegex(ActorMaterialProgramError, 'unported root and no gap reason'):
            material_program_listing(SlotMaterialExport(UNPORTED_MATERIAL, None), MaterialProgramOutcome(None, None, [], [], {}))

    def test_the_catalog_slice_refuses_a_record_that_is_no_pinned_material_program_listing(self):
        valid = {'id': f'material-program:{TEXTURED_MATERIAL}', 'manifest': f'/l2/native-materials/material-program-{"e" * 64}.json',
                 'manifestSha256': 'e' * 64, 'manifestBytes': 10}
        self.assertEqual(merge_catalog_slice({'schemaVersion': 1, 'models': []}, 'materialPrograms', valid, 1)['materialPrograms'], [valid])
        for broken in ({**valid, 'id': 'material-program:NoGroup'}, {**valid, 'manifestSha256': 'd' * 64}, {**valid, 'manifestBytes': 1_000_001},
                       {**valid, 'program': None}, {**valid, 'id': f'material-program:{TALLUM_PATH}#822'}):
            with self.assertRaises(CatalogWriteError):
                validate_catalog_record('materialPrograms', broken)

    def test_the_single_key_argument_names_only_actor_model_keys(self):
        self.assertEqual(actor_model_key_argument('npc:20001'), 'npc:20001')
        for refused in ('tile:20_21', 'npc:020001', 'character:10000'):
            with self.assertRaises(Exception):
                actor_model_key_argument(refused)


if __name__ == '__main__':
    unittest.main()
