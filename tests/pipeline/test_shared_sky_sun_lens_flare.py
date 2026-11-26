import hashlib
from pathlib import Path
import sys
import unittest
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from native_assets_lib.class_defaults import ClassDefaultError, ClassDefaultValue
from native_catalog.ue2 import FormatError
from native_store.converter_source_closure import process_scripts_source_index
from native_store.step_source_modules import step_source_modules
from world.actor_field_values import serialized_property_tags
from world.shared_sky_sun_lens_flare import convert_sun_lens_flare, require_db33_lens_flare_roster
from world.sky_zone_lens_flare_slots import sky_zone_lens_flare_slots

LENS_FLARE_MODULES = ('world/shared_sky_sun_lens_flare.py', 'world/sky_zone_lens_flare_slots.py')
SKY_ZONE_ACTOR = {'object': 'skylevel.SkyZoneInfo0', 'classObject': 'Engine.SkyZoneInfo'}
DB33_TEXTURE_OF_SLOT = ['L2_Skies.FlareSet.Flare02'] * 4 + ['L2_Skies.FlareSet.Flare01', 'L2_Skies.FlareSet.Flare03', 'L2_Skies.FlareSet.Flare04',
                                                            'L2_Skies.FlareSet.Flare06', 'L2_Skies.FlareSet.Flare06']
OBJECT_PROPERTY_TYPE = 5
FLOAT_PROPERTY_TYPE = 4
SYNTHETIC_TEXTURE_EXPORT_INDEX = 83
SYNTHETIC_TAG_PAYLOAD_BYTES = 4
SYNTHETIC_SKY_PACKAGE = SimpleNamespace(data=bytes(range(256)) * 16, package_name='skylevel')
SYNTHETIC_TEXTURE_PACKAGE = SimpleNamespace(data=b'\x01\x02\x03\x04', filename='L2_Skies.utx', source_hash='b' * 64)


class SyntheticZoneInfoDefaults:
    def __init__(self, provenance='ue-zero', value=None):
        self.provenance, self.value, self.requested = provenance, value, []

    def values(self, class_name, fields):
        self.requested.append((class_name, tuple(fields)))
        return {field: ClassDefaultValue(field, self.value, self.provenance, 'Engine.ZoneInfo') for field in fields}


class MissingZoneInfoDefaults:
    def values(self, class_name, fields):
        raise ClassDefaultError(f'no class script for {class_name}')


class SyntheticLensFlareConversion:
    def __init__(self):
        self.converted = []
        self.packages = SimpleNamespace(resolve=self.resolve)

    def resolve(self, identity):
        item = {'object': identity, 'classObject': 'Engine.Texture', 'exportIndex': SYNTHETIC_TEXTURE_EXPORT_INDEX, 'offset': 0, 'size': 4}
        return SYNTHETIC_TEXTURE_PACKAGE, item

    def convert_program(self, identity):
        self.converted.append(identity)
        return SimpleNamespace(entry={'mapReference': identity, 'root': identity})


def payload_offset_of_slot(slot):
    return 2000 + slot


def lens_flare_tag(name, slot, value, tag_type=None):
    tag_type = tag_type if tag_type is not None else OBJECT_PROPERTY_TYPE if name == 'LensFlare' else FLOAT_PROPERTY_TYPE
    payload_offset = payload_offset_of_slot(slot)
    return {'name': name, 'type': tag_type, 'arrayIndex': None if slot == 0 else slot, 'structName': None, 'offset': 1000 + slot, 'status': 'decoded',
            'payloadOffset': payload_offset, 'payloadHex': SYNTHETIC_SKY_PACKAGE.data[payload_offset:payload_offset + SYNTHETIC_TAG_PAYLOAD_BYTES].hex(),
            'value': value}


def sky_zone_tags(tags):
    return serialized_property_tags(SYNTHETIC_SKY_PACKAGE, tags)


def db33_shaped_tags(texture_of_slot=DB33_TEXTURE_OF_SLOT):
    tags = [{'name': 'Location', 'type': 10, 'arrayIndex': None, 'status': 'decoded', 'value': {}}]
    for slot, texture in enumerate(texture_of_slot):
        tags.append(lens_flare_tag('LensFlare', slot, {'index': -18, 'object': texture}))
    tags += [lens_flare_tag('LensFlareOffset', slot, 0.25 * slot) for slot in range(len(texture_of_slot))]
    tags += [lens_flare_tag('LensFlareScale', slot, 1.0 + slot) for slot in range(len(texture_of_slot))]
    return sky_zone_tags(tags)


def sky_zone_slots(serialized_tags, class_defaults):
    return list(sky_zone_lens_flare_slots(serialized_tags, SKY_ZONE_ACTOR['classObject'], class_defaults))


class SunLensFlareSlotTests(unittest.TestCase):
    def test_serialized_slots_keep_their_index_value_and_tag_and_the_rest_take_the_ue_zero_zoneinfo_default(self):
        defaults = SyntheticZoneInfoDefaults()
        slots = sky_zone_slots(db33_shaped_tags(), defaults)
        self.assertEqual([(slot['slot'], slot['texture']) for slot in slots], [*enumerate(DB33_TEXTURE_OF_SLOT), (9, None), (10, None), (11, None)])
        payload_offset = payload_offset_of_slot(1)
        payload_sha256 = hashlib.sha256(SYNTHETIC_SKY_PACKAGE.data[payload_offset:payload_offset + SYNTHETIC_TAG_PAYLOAD_BYTES]).hexdigest()
        self.assertEqual(slots[1]['fields']['LensFlareScale'],
                         {'field': 'LensFlareScale', 'value': 2.0, 'provenance': 'authored', 'declaringClass': 'Engine.SkyZoneInfo',
                          'source': {'tagOffset': 1001, 'payload': {'path': 'maps/skylevel.unr', 'offset': payload_offset,
                                                                    'bytes': SYNTHETIC_TAG_PAYLOAD_BYTES, 'sha256': payload_sha256}}})
        self.assertEqual(slots[11]['fields'],
                         {'LensFlare': {'field': 'LensFlare', 'value': None, 'provenance': 'ue-zero', 'declaringClass': 'Engine.ZoneInfo', 'source': None},
                          'LensFlareOffset': {'field': 'LensFlareOffset', 'value': 0.0, 'provenance': 'ue-zero', 'declaringClass': 'Engine.ZoneInfo',
                                              'source': None},
                          'LensFlareScale': {'field': 'LensFlareScale', 'value': 0.0, 'provenance': 'ue-zero', 'declaringClass': 'Engine.ZoneInfo',
                                             'source': None}})
        self.assertEqual(sorted(defaults.requested), [('Engine.SkyZoneInfo', (field,)) for field in ('LensFlare', 'LensFlareOffset', 'LensFlareScale')])

    def test_a_missing_zoneinfo_default_leaves_the_unserialized_fields_unresolved_and_the_shared_sky_roster_still_passes(self):
        conversion = SyntheticLensFlareConversion()
        converted = convert_sun_lens_flare(SKY_ZONE_ACTOR, db33_shaped_tags(), MissingZoneInfoDefaults(), conversion)
        for slot in converted['sunLensFlareSlots'][9:]:
            with self.subTest(slot=slot['slot']):
                self.assertIsNone(slot['texture'])
                self.assertEqual({name: (field['value'], field['provenance'], field['declaringClass'], field['source'])
                                  for name, field in slot['fields'].items()},
                                 {name: (None, 'unresolved', None, None) for name in ('LensFlare', 'LensFlareOffset', 'LensFlareScale')})
        self.assertEqual(len(converted['sunLensFlareTextures']), 5)

    def test_a_lens_flare_tag_of_another_type_is_refused(self):
        tags = [*db33_shaped_tags().tags_by_field['LensFlareScale'][:-1], lens_flare_tag('LensFlareScale', 8, 3, tag_type=2)]
        with self.assertRaisesRegex(FormatError, r'LensFlareScale\[8\] is a decoded type 2 tag'):
            sky_zone_slots(sky_zone_tags(tags), SyntheticZoneInfoDefaults())

    def test_a_lens_flare_texture_that_is_not_an_object_reference_is_refused(self):
        with self.assertRaisesRegex(FormatError, 'LensFlare value 7 is not an object reference'):
            sky_zone_slots(sky_zone_tags([lens_flare_tag('LensFlare', 0, 7)]), SyntheticZoneInfoDefaults())

    def test_a_slot_serialized_twice_or_past_the_twelve_slots_is_refused(self):
        for tags, message in (([lens_flare_tag('LensFlareOffset', 2, 0.5), lens_flare_tag('LensFlareOffset', 2, 0.5)], r'LensFlareOffset\[2\] twice'),
                              ([lens_flare_tag('LensFlareOffset', 12, 0.5)], 'slot 12 lies outside its 12 slots')):
            with self.subTest(message=message), self.assertRaisesRegex(FormatError, message):
                sky_zone_slots(sky_zone_tags(tags), SyntheticZoneInfoDefaults())

    def test_an_authored_class_default_for_the_unserialized_slots_is_refused(self):
        with self.assertRaisesRegex(FormatError, 'class-default LensFlare default'):
            sky_zone_slots(db33_shaped_tags(), SyntheticZoneInfoDefaults('class-default', 1.0))


class SunLensFlareRosterTests(unittest.TestCase):
    def test_eight_populated_slots_are_refused_by_the_db33_nine_of_twelve_guard(self):
        slots = sky_zone_slots(db33_shaped_tags(DB33_TEXTURE_OF_SLOT[:8]), SyntheticZoneInfoDefaults())
        with self.assertRaisesRegex(FormatError, r'populates lens flare slots \[0, 1, 2, 3, 4, 5, 6, 7\], not the DB-33 slots'):
            require_db33_lens_flare_roster(slots)

    def test_a_texture_outside_the_db33_flareset_is_refused(self):
        textures = [*DB33_TEXTURE_OF_SLOT[:8], 'L2_Skies.FlareSet.Sun01']
        slots = sky_zone_slots(db33_shaped_tags(textures), SyntheticZoneInfoDefaults())
        with self.assertRaisesRegex(FormatError, 'are not the DB-33 FlareSet'):
            require_db33_lens_flare_roster(slots)

    def test_each_flare_texture_is_staged_once_in_slot_order_with_its_package_export_source(self):
        conversion = SyntheticLensFlareConversion()
        converted = convert_sun_lens_flare(SKY_ZONE_ACTOR, db33_shaped_tags(), SyntheticZoneInfoDefaults(), conversion)
        unique_textures = ['L2_Skies.FlareSet.Flare02', 'L2_Skies.FlareSet.Flare01', 'L2_Skies.FlareSet.Flare03', 'L2_Skies.FlareSet.Flare04',
                           'L2_Skies.FlareSet.Flare06']
        self.assertEqual(conversion.converted, unique_textures)
        self.assertEqual([material['mapReference'] for material in converted['sunLensFlareMaterials']], unique_textures)
        self.assertEqual([texture['object'] for texture in converted['sunLensFlareTextures']], unique_textures)
        self.assertEqual(converted['sunLensFlareTextures'][0]['source'],
                         {'package': 'L2_Skies.utx', 'packageSha256': 'b' * 64, 'exportIndex': SYNTHETIC_TEXTURE_EXPORT_INDEX, 'offset': 0,
                          'offsetSpace': 'unwrapped-native-package', 'bytes': 4,
                          'sha256': '9f64a747e1b97f131fabb6b447296c9b6f0201e79fb3c5356e6c77e89b6a806a'})
        self.assertIn('+0x418', converted['sunLensFlareLayout'])


class SunLensFlareClosureTests(unittest.TestCase):
    def test_the_lens_flare_modules_join_only_the_shared_sky_closure(self):
        index = process_scripts_source_index()
        for module in LENS_FLARE_MODULES:
            with self.subTest(module=module):
                self.assertIn(module, index.closure_relative_paths(step_source_modules('world', 'shared-sky')))
        for step in ('environment', 'lighting', 'bsp', 'bsp-visibility'):
            with self.subTest(step=step):
                self.assertNotIn(LENS_FLARE_MODULES[0], index.closure_relative_paths(step_source_modules('world', step)))


if __name__ == '__main__':
    unittest.main()
