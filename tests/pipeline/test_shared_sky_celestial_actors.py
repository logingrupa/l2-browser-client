import hashlib
import json
from pathlib import Path
import sys
import unittest
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_catalog.ue2 import FormatError
from native_store.converter_source_closure import process_scripts_source_index
from native_store.gap_rows import is_listed_reason, load_gap_reason_patterns
from native_store.step_source_modules import step_source_modules
from synthetic_class_scripts import scratch_work_root
from world.actor_field_values import ActorField
from world.bsp_material_mapping_size import MaterialMappingSizeReader, bitmap_mapping_size
from world.shared_sky_celestial_actors import CelestialLevelActor, celestial_actor_outcome, celestial_level_actors, sizing_texture_width

REFERENCE_CLIENT = Path('E:/Lineage2-client')
CELESTIAL_MODULE = 'world/shared_sky_celestial_actors.py'
INTEGER_PROPERTY_TYPE = 2
SYNTHETIC_ACTOR_BYTES = bytes(range(16))
SYNTHETIC_SKY_PACKAGE = SimpleNamespace(data=SYNTHETIC_ACTOR_BYTES, filename='skylevel.unr', source_hash='a' * 64)
SYNTHETIC_CLASS_CHAINS = {'Engine.LevelInfo': ('Engine.LevelInfo', 'Engine.Actor'), 'Engine.NSun': ('Engine.NSun', 'Engine.Actor'),
                          'Engine.Brush': ('Engine.Brush', 'Engine.Actor'), 'Mod.AuroraMoon': ('Mod.AuroraMoon', 'Engine.NMoon', 'Engine.Actor'),
                          'Engine.NMovableSunLight': ('Engine.NMovableSunLight', 'Engine.Light', 'Engine.Actor')}
DB30_ROSTER = [('skylevel.NSun0', 3, 'sun', 'L2_Skies.FlareSet.Sun01'), ('skylevel.NMoon4', 4, 'moon', 'L2_Skies.moon.3'),
               ('skylevel.NMoon1', 6, 'moon', 'L2_Skies.moon.0'), ('skylevel.NMoon2', 7, 'moon', 'L2_Skies.moon.1'),
               ('skylevel.NMoon0', 8, 'moon', 'L2_Skies.moon.Default_Moon'), ('skylevel.NMoon3', 9, 'moon', 'L2_Skies.moon.2')]
DB30_ENV_TYPE_OF_MOON = {'skylevel.NMoon0': (0, 'ue-zero'), 'skylevel.NMoon1': (1, 'authored'), 'skylevel.NMoon2': (1, 'authored'),
                         'skylevel.NMoon3': (1, 'authored'), 'skylevel.NMoon4': (2, 'authored')}
DB30_RADIUS_OF_BODY = {'sun': 350.0, 'moon': 245.0}
DB30_SKIN_TEXTURES = {'l2_skies.flareset.sun01', 'l2_skies.moon.default_moon', 'l2_skies.moon.openeyemoon_blur', 'l2_skies.moon.openeyemoon7',
                      'l2_skies.moon.openeyemoon_myst_bitmap4', 'l2_skies.moon.openeyemoon_aura4', 'l2_skies.moon.openeyemoon_eye',
                      'l2_skies.moon.openeyemoon_myst_bitmap2', 'l2_skies.moon.openeyemoon_eye2', 'l2_skies.moon.openeyemoon5'}
DB30_S_ACTOR_WIDTH = 32
DB33_POPULATED_LENS_FLARE_SLOTS = [(0, 'L2_Skies.FlareSet.Flare02', -0.11999999731779099, 0.5, 0x140e, 0x1431, 0x146f),
                                   (1, 'L2_Skies.FlareSet.Flare02', -0.10000000149011612, 0.3799999952316284, 0x1411, 0x1437, 0x1475),
                                   (2, 'L2_Skies.FlareSet.Flare02', 0.10000000149011612, 0.30000001192092896, 0x1415, 0x143e, 0x147c),
                                   (3, 'L2_Skies.FlareSet.Flare02', 0.11999999731779099, 0.4000000059604645, 0x1419, 0x1445, 0x1483),
                                   (4, 'L2_Skies.FlareSet.Flare01', 0.17000000178813934, 1.0, 0x141d, 0x144c, 0x148a),
                                   (5, 'L2_Skies.FlareSet.Flare03', 0.20000000298023224, 1.0, 0x1421, 0x1453, 0x1491),
                                   (6, 'L2_Skies.FlareSet.Flare04', 0.4000000059604645, 1.0, 0x1425, 0x145a, 0x1498),
                                   (7, 'L2_Skies.FlareSet.Flare06', 0.5, 2.0, 0x1429, 0x1461, 0x149f),
                                   (8, 'L2_Skies.FlareSet.Flare06', 0.6000000238418579, 3.0, 0x142d, 0x1468, 0x14a6)]
DB33_EMPTY_LENS_FLARE_SLOTS = (9, 10, 11)
DB33_LENS_FLARE_TEXTURES = [('L2_Skies.FlareSet.Flare02', 87, 0x15589c0, 'dea1966a7d9a3d5481723183104457c1f4ae5280088dff29430b3b605e6cecb2'),
                            ('L2_Skies.FlareSet.Flare01', 86, 0x1553394, '397a57a4ca0f421a85ee7381b929c6a4d3e89eaba41bf19580c263d6a39c36a5'),
                            ('L2_Skies.FlareSet.Flare03', 85, 0x154dd68, '4548d11f980fb9b07bbc247a7434794d1a2d552a6c5e6fcc285dec587cd73008'),
                            ('L2_Skies.FlareSet.Flare04', 84, 0x154873c, 'c15b0f99471b7245838899448e5b599bebfa3ea0c245379843f1126d71a466e4'),
                            ('L2_Skies.FlareSet.Flare06', 83, 0x1543110, 'aabed9d9f0c02607d9ef9ab76307a169181e6630460f38e4338f74ffe8d9015a')]
DB33_LENS_FLARE_TEXTURE_BYTES = 22060
LINEAGE2_PACKAGE_FILE_HEADER_BYTES = 28


class SyntheticClassChains:
    def chain(self, class_name):
        return SYNTHETIC_CLASS_CHAINS.get(class_name)

    def is_subclass(self, class_name, base_class):
        return base_class in SYNTHETIC_CLASS_CHAINS[class_name]


def synthetic_export(index, class_object):
    return {'exportIndex': index, 'object': f'skylevel.Actor{index}', 'classObject': class_object, 'offset': 4, 'size': 8}


def synthetic_level(references):
    return SimpleNamespace(binding={'actorArrays': [{'nativeField': '0x38', 'references': references}]})


def synthetic_moon_fields(**changed):
    fields = {'Radius': ActorField('Radius', 245.0, 'authored', 'Engine.NMoon'),
              'MoonScale': ActorField('MoonScale', 1.0, 'class-default', 'Engine.NMoon'),
              'EnvType': ActorField('EnvType', None, 'ue-zero', 'Engine.NMoon'),
              'DrawScale': ActorField('DrawScale', 1.0, 'class-default', 'Engine.Actor'),
              'DrawScale3D': ActorField('DrawScale3D', {'X': 1.0, 'Y': 1.0, 'Z': 1.0}, 'class-default', 'Engine.Actor'),
              'Skins': ActorField('Skins', [{'class': 'Object', 'object': 'L2_Skies.moon.Default_Moon'}], 'authored', 'Engine.NMoon'),
              'Texture': ActorField('Texture', {'class': 'Texture', 'object': 'Engine.S_Actor'}, 'class-default', 'Engine.Actor'),
              'bHidden': ActorField('bHidden', None, 'ue-zero', 'Engine.Actor'),
              'DrawType': ActorField('DrawType', 13, 'class-default', 'Engine.NMoon'),
              'bStatic': ActorField('bStatic', None, 'ue-zero', 'Engine.Actor')}
    return list({**fields, **changed}.values())


def synthetic_moon_outcome(**changed):
    actor = CelestialLevelActor(8, synthetic_export(38, 'Engine.NMoon'), 'moon')
    return celestial_actor_outcome(actor, synthetic_moon_fields(**changed), SYNTHETIC_SKY_PACKAGE)


def integer_tag(name, value):
    return {'name': name, 'arrayIndex': None, 'type': INTEGER_PROPERTY_TYPE, 'status': 'decoded', 'value': value}


class CelestialActorSelectionTests(unittest.TestCase):
    def test_only_actors_whose_class_chain_reaches_nsun_or_nmoon_are_kept_with_their_level_actor_index(self):
        exports = [synthetic_export(index, class_object) for index, class_object in
                   enumerate(('Engine.LevelInfo', 'Engine.NSun', 'Engine.Brush', 'Mod.AuroraMoon', 'Engine.NMovableSunLight'), 1)]
        package = SimpleNamespace(exports=exports)
        actors = celestial_level_actors(package, synthetic_level([1, 0, 2, 3, 4, 5]), SyntheticClassChains())
        self.assertEqual([(actor.level_actor_index, actor.export['classObject'], actor.body) for actor in actors],
                         [(2, 'Engine.NSun', 'sun'), (4, 'Mod.AuroraMoon', 'moon')])

    def test_an_actor_class_without_a_readable_chain_is_refused(self):
        package = SimpleNamespace(exports=[synthetic_export(1, 'Mod.Unknown')])
        with self.assertRaisesRegex(FormatError, 'Mod.Unknown has no readable class chain'):
            celestial_level_actors(package, synthetic_level([1]), SyntheticClassChains())


class CelestialActorRecordTests(unittest.TestCase):
    def test_class_defaults_keep_their_provenance_and_ue_zero_fields_take_the_typed_zero(self):
        outcome = synthetic_moon_outcome()
        self.assertIsNone(outcome.gap_reason)
        fields = outcome.record['fields']
        self.assertEqual(fields['DrawScale'], {'field': 'DrawScale', 'value': 1.0, 'provenance': 'class-default', 'declaringClass': 'Engine.Actor'})
        self.assertEqual(fields['EnvType'], {'field': 'EnvType', 'value': 0, 'provenance': 'ue-zero', 'declaringClass': 'Engine.NMoon'})
        self.assertEqual(fields['bHidden']['value'], False)
        self.assertEqual(fields['DrawType'], {'field': 'DrawType', 'value': 13, 'provenance': 'class-default', 'declaringClass': 'Engine.NMoon'})
        self.assertEqual(fields['bStatic'], {'field': 'bStatic', 'value': False, 'provenance': 'ue-zero', 'declaringClass': 'Engine.Actor'})
        self.assertNotIn('Location', fields)
        self.assertEqual((outcome.record['levelActorIndex'], outcome.record['body'], outcome.record['drawnSkin']),
                         (8, 'moon', 'L2_Skies.moon.Default_Moon'))
        self.assertEqual(outcome.record['source'], {'package': 'skylevel.unr', 'packageSha256': 'a' * 64, 'exportIndex': 38, 'offset': 4,
                                                    'offsetSpace': 'unwrapped-native-package', 'bytes': 8,
                                                    'sha256': hashlib.sha256(SYNTHETIC_ACTOR_BYTES[4:12]).hexdigest()})

    def test_an_unresolved_field_drops_the_actor_with_a_named_gap(self):
        self.assertEqual(synthetic_moon_outcome(Radius=ActorField('Radius', None, 'unresolved', None)),
                         (None, 'celestial-actor-field-unresolved:Radius'))
        self.assertEqual(synthetic_moon_outcome(Texture=ActorField('Texture', None, 'ue-zero', 'Engine.Actor')),
                         (None, 'celestial-actor-field-unresolved:Texture'))

    def test_an_actor_with_no_skins_is_dropped_with_the_empty_skins_gap(self):
        for skins in (ActorField('Skins', [], 'authored', 'Engine.NMoon'), ActorField('Skins', None, 'ue-zero', 'Engine.Actor')):
            with self.subTest(skins=skins):
                self.assertEqual(synthetic_moon_outcome(Skins=skins), (None, 'celestial-actor-skins-empty'))

    def test_an_actor_whose_counted_skins_hold_a_null_first_skin_is_dropped_with_the_drawn_skin_null_gap(self):
        self.assertEqual(synthetic_moon_outcome(Skins=ActorField('Skins', [{'index': 0, 'object': None}], 'authored', 'Engine.NMoon')),
                         (None, 'celestial-actor-drawn-skin-null'))

    def test_an_actor_whose_authored_draw_type_is_not_the_celestial_sprite_is_dropped_with_the_draw_type_gap(self):
        self.assertEqual(synthetic_moon_outcome(DrawType=ActorField('DrawType', 1, 'authored', 'Engine.NMoon')),
                         (None, 'celestial-actor-draw-type-not-celestial'))

    def test_an_actor_authored_as_static_is_dropped_with_the_static_gap(self):
        self.assertEqual(synthetic_moon_outcome(bStatic=ActorField('bStatic', True, 'authored', 'Engine.NMoon')), (None, 'celestial-actor-static'))

    def test_every_celestial_reason_is_listed(self):
        patterns = load_gap_reason_patterns(ROOT)
        for reason in ('celestial-actor-field-unresolved:EnvType', 'celestial-actor-skins-empty', 'celestial-actor-drawn-skin-null',
                       'celestial-actor-draw-type-not-celestial', 'celestial-actor-static'):
            self.assertTrue(is_listed_reason(reason, patterns), reason)


class CelestialSizingTextureTests(unittest.TestCase):
    def test_the_sizing_width_is_the_usize_field_without_the_loss_detail_shift(self):
        item = {'object': 'Engine.S_Actor', 'classObject': 'Engine.Texture'}
        package = SimpleNamespace(properties=lambda _: ([integer_tag('USize', 32), integer_tag('VSize', 16), integer_tag('LossDetail', 2)],))
        reader = MaterialMappingSizeReader(None, lambda class_object, field: None)
        self.assertEqual(sizing_texture_width(reader, package, item), 32)
        self.assertEqual(bitmap_mapping_size(reader, package, item, ()).u, 128)

    def test_a_sizing_material_that_is_not_a_bitmap_is_refused(self):
        item = {'object': 'L2_Skies.moon.0', 'classObject': 'Engine.Shader'}
        with self.assertRaisesRegex(FormatError, 'not a bitmap material'):
            sizing_texture_width(MaterialMappingSizeReader(None, lambda class_object, field: None), SimpleNamespace(), item)


class CelestialConverterClosureTests(unittest.TestCase):
    def test_the_celestial_module_joins_only_the_shared_sky_closure(self):
        index = process_scripts_source_index()
        self.assertIn(CELESTIAL_MODULE, index.closure_relative_paths(step_source_modules('world', 'shared-sky')))
        for step in ('environment', 'lighting', 'bsp', 'bsp-visibility'):
            with self.subTest(step=step):
                self.assertNotIn(CELESTIAL_MODULE, index.closure_relative_paths(step_source_modules('world', step)))


@unittest.skipUnless((REFERENCE_CLIENT / 'maps/skylevel.unr').is_file(), 'the conversion client E:/Lineage2-client is absent on this host')
class RealClientCelestialActorTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from native_store.unit_ledger import run_at_below_normal_priority
        from world.shared_sky_step import SHARED_SKY_UNIT_KEY, run_shared_sky_step, shared_sky_ledger, shared_sky_product_path
        run_at_below_normal_priority()
        cls.scratch = scratch_work_root(cls(), 'shared-sky-celestial-')
        cls.row = run_shared_sky_step(cls.scratch, REFERENCE_CLIENT)
        cls.product = json.loads(shared_sky_product_path(shared_sky_ledger(cls.scratch)).read_text(encoding='utf-8'))
        cls.receipt = shared_sky_ledger(cls.scratch).sealed_receipt(SHARED_SKY_UNIT_KEY)
        cls.store_root = cls.scratch / 'artifacts' / 'lane-store' / 'world' / 'l2'
        cls.bundle_folder = (cls.store_root / cls.product['manifest']['resource'].removeprefix('/l2/')).parent
        cls.snapshot = json.loads((cls.bundle_folder / 'sky.json').read_text(encoding='utf-8'))
        cls.actors = {actor['object']: actor for actor in cls.snapshot['celestialActors']}

    @classmethod
    def tearDownClass(cls):
        import shutil
        shutil.rmtree(cls.scratch, True)

    def field_value(self, actor, field):
        return self.actors[actor]['fields'][field]['value']

    def test_the_roster_is_the_db30_level_order_with_its_level_actor_indices_bodies_and_drawn_skins(self):
        self.assertEqual([(actor['object'], actor['levelActorIndex'], actor['body'], actor['drawnSkin']) for actor in self.snapshot['celestialActors']],
                         DB30_ROSTER)
        self.assertEqual(self.row['status'], 'pass')
        self.assertEqual([row['reason'] for row in self.product['gapRows'] if row['reason'].startswith('celestial-')], [])
        self.assertEqual({actor['source']['package'].casefold() for actor in self.snapshot['celestialActors']}, {'skylevel.unr'})

    def test_the_authored_radii_and_moon_env_types_match_db30(self):
        for actor, _, body, _ in DB30_ROSTER:
            with self.subTest(actor=actor):
                self.assertEqual((self.field_value(actor, 'Radius'), self.actors[actor]['fields']['Radius']['provenance']),
                                 (DB30_RADIUS_OF_BODY[body], 'authored'))
        for actor, (env_type, provenance) in DB30_ENV_TYPE_OF_MOON.items():
            with self.subTest(actor=actor):
                self.assertEqual((self.field_value(actor, 'EnvType'), self.actors[actor]['fields']['EnvType']['provenance']), (env_type, provenance))

    def test_draw_scale_scales_sizing_texture_draw_type_static_and_hidden_are_unauthored_class_defaults(self):
        for actor, _, body, _ in DB30_ROSTER:
            fields = self.actors[actor]['fields']
            scale_field, scale_class = ('SunScale', 'Engine.NSun') if body == 'sun' else ('MoonScale', 'Engine.NMoon')
            with self.subTest(actor=actor):
                self.assertEqual({name: (fields[name]['value'], fields[name]['provenance'], fields[name]['declaringClass'])
                                  for name in ('DrawScale', 'DrawScale3D', scale_field, 'Texture', 'bHidden', 'DrawType', 'bStatic')},
                                 {'DrawScale': (1.0, 'class-default', 'Engine.Actor'),
                                  'DrawScale3D': ({'X': 1.0, 'Y': 1.0, 'Z': 1.0}, 'class-default', 'Engine.Actor'),
                                  scale_field: (1.0, 'class-default', scale_class),
                                  'Texture': ({'class': 'Texture', 'object': 'Engine.S_Actor'}, 'class-default', 'Engine.Actor'),
                                  'bHidden': (False, 'ue-zero', 'Engine.Actor'),
                                  'DrawType': (13, 'class-default', scale_class),
                                  'bStatic': (False, 'ue-zero', 'Engine.Actor')})
                self.assertNotIn('Location', fields)

    def test_the_s_actor_sizing_texture_is_32_wide_and_its_source_names_engine_u(self):
        textures = self.snapshot['celestialSizingTextures']
        self.assertEqual([(texture['object'], texture['class'], texture['uSize']) for texture in textures],
                         [('Engine.S_Actor', 'Engine.Texture', DB30_S_ACTOR_WIDTH)])
        self.assertEqual((textures[0]['source']['package'].casefold(), textures[0]['source']['offsetSpace']), ('engine.u', 'unwrapped-native-package'))

    def test_the_six_skins_are_staged_as_celestial_programs_reaching_the_ten_db30_textures_pinned_by_the_sky_listing(self):
        materials = self.snapshot['celestialMaterials']
        self.assertEqual([(material['mapReference'], material['root'].casefold()) for material in materials],
                         [(skin, skin.casefold()) for _, _, _, skin in DB30_ROSTER])
        self.assertEqual({material['root'] for material in self.snapshot['materials']} & {material['root'] for material in materials}, set())
        manifest = json.loads((self.bundle_folder / 'manifest.json').read_text(encoding='utf-8'))
        listing = json.loads((self.store_root / manifest['materials']['manifest'].removeprefix('/l2/')).read_text(encoding='utf-8'))
        images = {}
        for material in materials:
            program = json.loads((self.store_root / material['program']['directory'] / 'program.json').read_text(encoding='utf-8'))
            images.update((node['id'].casefold(), node['image']) for node in program['nodes'] if node.get('image') is not None)
        self.assertEqual(set(images), DB30_SKIN_TEXTURES)
        for texture, image in images.items():
            with self.subTest(texture=texture):
                self.assertIn(image['path'].removeprefix('/l2/native-materials/'), listing['files'])
        bundle_images = {path.stem.casefold() for path in self.bundle_folder.glob('*.png')}
        self.assertEqual(bundle_images & {texture.rsplit('.', 1)[-1] for texture in DB30_SKIN_TEXTURES}, set())

    def test_the_nine_populated_lens_flare_slots_are_the_db33_skyzoneinfo0_tags(self):
        slots = self.snapshot['sunLensFlareSlots']
        self.assertEqual(len(slots), 12)
        for slot, texture, offset, scale, texture_tag, offset_tag, scale_tag in DB33_POPULATED_LENS_FLARE_SLOTS:
            fields = slots[slot]['fields']
            with self.subTest(slot=slot):
                self.assertEqual((slots[slot]['slot'], slots[slot]['texture']), (slot, texture))
                self.assertEqual((fields['LensFlareOffset']['value'], fields['LensFlareScale']['value']), (offset, scale))
                self.assertEqual([fields[name]['source']['tagOffset'] for name in ('LensFlare', 'LensFlareOffset', 'LensFlareScale')],
                                 [texture_tag, offset_tag, scale_tag])
                self.assertEqual({(field['provenance'], field['declaringClass'], field['source']['payload']['path']) for field in fields.values()},
                                 {('authored', 'Engine.SkyZoneInfo', 'maps/skylevel.unr')})

    def test_the_three_unserialized_lens_flare_slots_inherit_the_ue_zero_zoneinfo_default(self):
        for slot in DB33_EMPTY_LENS_FLARE_SLOTS:
            record = self.snapshot['sunLensFlareSlots'][slot]
            with self.subTest(slot=slot):
                self.assertIsNone(record['texture'])
                self.assertEqual({name: (field['value'], field['provenance'], field['declaringClass'], field['source'])
                                  for name, field in record['fields'].items()},
                                 {'LensFlare': (None, 'ue-zero', 'Engine.ZoneInfo', None), 'LensFlareOffset': (0.0, 'ue-zero', 'Engine.ZoneInfo', None),
                                  'LensFlareScale': (0.0, 'ue-zero', 'Engine.ZoneInfo', None)})

    def test_the_five_db33_flareset_textures_are_staged_as_lens_flare_programs_pinned_by_the_sky_listing(self):
        textures = self.snapshot['sunLensFlareTextures']
        self.assertEqual([(texture['object'].casefold(), texture['class'], texture['source']['exportIndex'],
                           texture['source']['offset'] + LINEAGE2_PACKAGE_FILE_HEADER_BYTES, texture['source']['bytes'], texture['source']['sha256'])
                          for texture in textures],
                         [(name.casefold(), 'Engine.Texture', export_index, serial_file_offset, DB33_LENS_FLARE_TEXTURE_BYTES, sha256)
                          for name, export_index, serial_file_offset, sha256 in DB33_LENS_FLARE_TEXTURES])
        self.assertEqual({(texture['source']['package'].casefold(), texture['source']['offsetSpace']) for texture in textures},
                         {('l2_skies.utx', 'unwrapped-native-package')})
        materials = self.snapshot['sunLensFlareMaterials']
        self.assertEqual([(material['mapReference'], material['root'].casefold()) for material in materials],
                         [(name, name.casefold()) for name, _, _, _ in DB33_LENS_FLARE_TEXTURES])
        self.assertNotIn('l2_skies.flareset.sun01', {material['root'].casefold() for material in materials})
        manifest = json.loads((self.bundle_folder / 'manifest.json').read_text(encoding='utf-8'))
        listing = json.loads((self.store_root / manifest['materials']['manifest'].removeprefix('/l2/')).read_text(encoding='utf-8'))
        for material in materials:
            program = json.loads((self.store_root / material['program']['directory'] / 'program.json').read_text(encoding='utf-8'))
            images = [node['image'] for node in program['nodes'] if node.get('image') is not None]
            with self.subTest(material=material['root']):
                self.assertEqual(len(images), 1)
                self.assertIn(images[0]['path'].removeprefix('/l2/native-materials/'), listing['files'])

    def test_the_receipt_inputs_hold_engine_u_and_l2_skies(self):
        inputs = {record['path'].casefold() for record in self.receipt['inputs']}
        self.assertTrue({'system/engine.u', 'textures/l2_skies.utx', 'maps/skylevel.unr'} <= inputs, inputs)

    def test_the_visibility_payload_names_converter_version_five(self):
        self.assertEqual(json.loads((self.bundle_folder / 'visibility.json').read_text(encoding='utf-8'))['converterVersion'], 'shared-sky-5')


if __name__ == '__main__':
    unittest.main()
