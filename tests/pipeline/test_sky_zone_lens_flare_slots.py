from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_assets_lib.class_defaults import ClassDefaultError, ReferenceClientClassScripts
from native_catalog.ue2 import FormatError, Package
from native_store.unit_ledger import run_at_below_normal_priority
from support.actor_class_defaults import SyntheticActorClassDefaults
from support.level_model_fixture import build_synthetic_level_model, synthetic_zone
from synthetic_class_scripts import scratch_work_root_with_world_class_default_cache
from test_level_zones import (LEVEL_INFO, SKY_ZONE_INFO, ZONE_DEFAULTS, ZONE_INFO, level_with_actors, real_client_skip_reason, REAL_CLIENT_ROOT,
                              zone_class_chains)
from ue2_package_fixture import compact, package_bytes
from world.actor_field_values import AUTHORED_PROVENANCE, UNRESOLVED_PROVENANCE
from world.level_model import read_level_model
from world.level_zones import read_level_zones
from world.light_actors import ClassChains, reference_client_class_chains
from world.raw_map_step import read_tile_map_lock_record
from world.sky_zone_lens_flare_slots import (FLOAT_PROPERTY_TYPE, LENS_FLARE_SLOT_COUNT, OBJECT_PROPERTY_TYPE, lens_flare_field_value,
                                             serialized_lens_flare_tags)
from world.static_placement import ClassDefaults
from world.tile_chunk_plan import read_locked_map_package

ARRAY_INDEX_BIT = 128
SIZE_CODE_OF_PAYLOAD_BYTES = {1: 0, 4: 2}
LENS_FLARE_FIELDS = ('LensFlare', 'LensFlareOffset', 'LensFlareScale')
FLARE_IMPORTS = [('Core', 'Package', 0, 'Engine'), ('Core', 'Class', -1, 'ZoneInfo'), ('Core', 'Class', -1, 'SkyZoneInfo'),
                 ('Core', 'Class', -1, 'LevelInfo'), ('Core', 'Package', 0, 'L2_Skies'), ('Core', 'Package', -5, 'FlareSet'),
                 ('Engine', 'Texture', -6, 'Flare02'), ('Engine', 'Texture', -6, 'Flare06')]
ZONE_INFO_CLASS_IMPORT = -2
SKY_ZONE_INFO_CLASS_IMPORT = -3
FLARE02_IMPORT = -7
FLARE06_IMPORT = -8
DB33_SYNTHETIC_SLOTS = ((0, FLARE02_IMPORT, 'L2_Skies.FlareSet.Flare02', -0.11999999731779099, 0.5),
                        (8, FLARE06_IMPORT, 'L2_Skies.FlareSet.Flare06', 0.6000000238418579, 3.0))
UE_ZERO_LENS_FLARE_DEFAULTS = {field: (None, 'ue-zero', ZONE_INFO) for field in LENS_FLARE_FIELDS}
FLARE_ZONE_DEFAULTS = {**ZONE_DEFAULTS, **UE_ZERO_LENS_FLARE_DEFAULTS}
FLARE_CLASS_DEFAULTS = SyntheticActorClassDefaults({ZONE_INFO: FLARE_ZONE_DEFAULTS, SKY_ZONE_INFO: FLARE_ZONE_DEFAULTS, LEVEL_INFO: FLARE_ZONE_DEFAULTS})
LINEAGE2_VER111_WRAPPER_BYTES = 28
DB33_20_20_SLOTS = [
    (0, 'L2_Skies.FlareSet.Flare02', -0.11999999731779099, 0.5, (0x12fecb, 0x12fece, 2), (0x12ff00, 0x12ff03, 4), (0x12ff47, 0x12ff4a, 4)),
    (1, 'L2_Skies.FlareSet.Flare02', -0.10000000149011612, 0.3799999952316284, (0x12fed0, 0x12fed4, 2), (0x12ff07, 0x12ff0b, 4), (0x12ff4e, 0x12ff52, 4)),
    (2, 'L2_Skies.FlareSet.Flare02', 0.10000000149011612, 0.30000001192092896, (0x12fed6, 0x12feda, 2), (0x12ff0f, 0x12ff13, 4), (0x12ff56, 0x12ff5a, 4)),
    (3, 'L2_Skies.FlareSet.Flare02', 0.11999999731779099, 0.4000000059604645, (0x12fedc, 0x12fee0, 2), (0x12ff17, 0x12ff1b, 4), (0x12ff5e, 0x12ff62, 4)),
    (4, 'L2_Skies.FlareSet.Flare01', 0.17000000178813934, 1.0, (0x12fee2, 0x12fee6, 2), (0x12ff1f, 0x12ff23, 4), (0x12ff66, 0x12ff6a, 4)),
    (5, 'L2_Skies.FlareSet.Flare03', 0.20000000298023224, 1.0, (0x12fee8, 0x12feec, 2), (0x12ff27, 0x12ff2b, 4), (0x12ff6e, 0x12ff72, 4)),
    (6, 'L2_Skies.FlareSet.Flare04', 0.4000000059604645, 1.0, (0x12feee, 0x12fef2, 2), (0x12ff2f, 0x12ff33, 4), (0x12ff76, 0x12ff7a, 4)),
    (7, 'L2_Skies.FlareSet.Flare06', 0.5, 2.0, (0x12fef4, 0x12fef8, 2), (0x12ff37, 0x12ff3b, 4), (0x12ff7e, 0x12ff82, 4)),
    (8, 'L2_Skies.FlareSet.Flare06', 0.6000000238418579, 3.0, (0x12fefa, 0x12fefe, 2), (0x12ff3f, 0x12ff43, 4), (0x12ff86, 0x12ff8a, 4))]
DB33_EMPTY_SLOTS = (9, 10, 11)
REAL_SKY_TILE_ID = '20_20'
REAL_SKY_ZONE_ACTOR = '20_20.SkyZoneInfo0'


def array_tag(names, name, kind, payload, array_index):
    info = kind | (SIZE_CODE_OF_PAYLOAD_BYTES[len(payload)] << 4) | (ARRAY_INDEX_BIT if array_index else 0)
    return compact(names[name]) + bytes([info]) + (bytes([array_index]) if array_index else b'') + payload


def sky_zone_lens_flare_body(offset, names):
    tags = b''
    for slot, texture_import, _, lens_flare_offset, lens_flare_scale in DB33_SYNTHETIC_SLOTS:
        tags += array_tag(names, 'LensFlare', OBJECT_PROPERTY_TYPE, compact(texture_import), slot)
        tags += array_tag(names, 'LensFlareOffset', FLOAT_PROPERTY_TYPE, struct.pack('<f', lens_flare_offset), slot)
        tags += array_tag(names, 'LensFlareScale', FLOAT_PROPERTY_TYPE, struct.pack('<f', lens_flare_scale), slot)
    return tags + compact(names['None'])


def sky_zone_body_serializing_slot_zero_twice(offset, names):
    texture_tag = array_tag(names, 'LensFlare', OBJECT_PROPERTY_TYPE, compact(FLARE02_IMPORT), 0)
    return texture_tag + texture_tag + compact(names['None'])


def synthetic_lens_flare_zones(class_defaults, class_chains=None, sky_zone_body=sky_zone_lens_flare_body):
    exports = [{'name': 'ZoneInfo3', 'class': ZONE_INFO_CLASS_IMPORT, 'body': sky_zone_lens_flare_body},
               {'name': 'SkyZoneInfo0', 'class': SKY_ZONE_INFO_CLASS_IMPORT, 'body': sky_zone_body}]
    package = Package(package_bytes(list(LENS_FLARE_FIELDS), FLARE_IMPORTS, exports), '00_00.unr')
    model = build_synthetic_level_model([], zones=(synthetic_zone(), synthetic_zone(1), synthetic_zone(2)))
    return read_level_zones(package, level_with_actors(model, []), class_defaults, class_chains or zone_class_chains())


def refuse_class_chain(class_name):
    raise ClassDefaultError(f'no class script for {class_name}')


def lens_flare_tag(kind, array_index, status='decoded'):
    return {'type': kind, 'status': status, 'arrayIndex': array_index}


class StubSerializedTags:
    def __init__(self, tags_by_field):
        self.tags_by_field = tags_by_field


def field_triples(slot_record):
    return {field: (record['value'], record['provenance'], record['declaringClass']) for field, record in slot_record['fields'].items()}


class SyntheticSkyZoneLensFlareSlotTests(unittest.TestCase):
    def setUp(self):
        self.zones = synthetic_lens_flare_zones(FLARE_CLASS_DEFAULTS)
        self.slots = self.zones[2].to_record()['sunLensFlareSlots']

    def test_only_a_sky_zone_record_carries_the_twelve_lens_flare_slots(self):
        self.assertEqual([zone.to_record()['sunLensFlareSlots'] is None for zone in self.zones], [True, True, False])
        self.assertEqual([slot['slot'] for slot in self.slots], list(range(LENS_FLARE_SLOT_COUNT)))

    def test_an_authored_slot_holds_its_texture_object_name_values_and_tag_sources(self):
        for slot, _, texture, lens_flare_offset, lens_flare_scale in DB33_SYNTHETIC_SLOTS:
            record = self.slots[slot]
            self.assertEqual(record['texture'], texture)
            self.assertEqual(field_triples(record)['LensFlareOffset'], (lens_flare_offset, AUTHORED_PROVENANCE, SKY_ZONE_INFO))
            self.assertEqual(field_triples(record)['LensFlareScale'], (lens_flare_scale, AUTHORED_PROVENANCE, SKY_ZONE_INFO))
            self.assertEqual(record['fields']['LensFlare']['value']['object'], texture)
            self.assertEqual({record['fields'][field]['source']['payload']['path'] for field in LENS_FLARE_FIELDS}, {'maps/00_00.unr'})
            self.assertEqual([record['fields'][field]['source']['payload']['bytes'] for field in LENS_FLARE_FIELDS], [1, 4, 4])

    def test_an_empty_slot_takes_the_ue_zero_zoneinfo_class_default_and_has_no_texture(self):
        for slot in range(1, 8):
            self.assertIsNone(self.slots[slot]['texture'])
            self.assertEqual(field_triples(self.slots[slot]), {'LensFlare': (None, 'ue-zero', ZONE_INFO), 'LensFlareOffset': (0.0, 'ue-zero', ZONE_INFO),
                                                               'LensFlareScale': (0.0, 'ue-zero', ZONE_INFO)})
            self.assertEqual({record['source'] for record in self.slots[slot]['fields'].values()}, {None})

    def test_a_class_without_lens_flare_defaults_leaves_the_empty_slots_unresolved(self):
        slots = synthetic_lens_flare_zones(SyntheticActorClassDefaults({ZONE_INFO: ZONE_DEFAULTS, SKY_ZONE_INFO: ZONE_DEFAULTS}))[2].sun_lens_flare_slots
        self.assertEqual({record['provenance'] for slot in slots[1:8] for record in slot['fields'].values()}, {UNRESOLVED_PROVENANCE})
        self.assertEqual(slots[0]['texture'], 'L2_Skies.FlareSet.Flare02')

    def test_a_non_zero_class_default_is_refused_because_only_the_ue_zero_zoneinfo_default_is_ported(self):
        class_default_scale = {**FLARE_ZONE_DEFAULTS, 'LensFlareScale': (1.0, 'class-default', SKY_ZONE_INFO)}
        with self.assertRaisesRegex(FormatError, 'class-default LensFlareScale default'):
            synthetic_lens_flare_zones(SyntheticActorClassDefaults({ZONE_INFO: FLARE_ZONE_DEFAULTS, SKY_ZONE_INFO: class_default_scale}))

    def test_an_unresolved_class_chain_is_not_a_sky_zone_and_reads_no_slots(self):
        chains = ClassChains(FLARE_CLASS_DEFAULTS, refuse_class_chain)
        self.assertEqual([zone.sun_lens_flare_slots for zone in synthetic_lens_flare_zones(FLARE_CLASS_DEFAULTS, chains)], [None, None, None])


class SkyZoneLensFlareRefusalTests(unittest.TestCase):
    def test_a_lens_flare_offset_tag_of_object_type_is_refused(self):
        with self.assertRaisesRegex(FormatError, r'LensFlareOffset\[0\] is a decoded type 5 tag, not a decoded type 4 tag'):
            serialized_lens_flare_tags(StubSerializedTags({'LensFlareOffset': [lens_flare_tag(OBJECT_PROPERTY_TYPE, None)]}))

    def test_a_lens_flare_tag_that_did_not_decode_is_refused(self):
        with self.assertRaisesRegex(FormatError, 'not a decoded type 5 tag'):
            serialized_lens_flare_tags(StubSerializedTags({'LensFlare': [lens_flare_tag(OBJECT_PROPERTY_TYPE, 3, status='undecoded')]}))

    def test_a_slot_past_the_twelve_lens_flare_slots_is_refused(self):
        with self.assertRaisesRegex(FormatError, 'LensFlareScale slot 12 lies outside its 12 slots'):
            serialized_lens_flare_tags(StubSerializedTags({'LensFlareScale': [lens_flare_tag(FLOAT_PROPERTY_TYPE, LENS_FLARE_SLOT_COUNT)]}))

    def test_a_slot_serialized_twice_is_refused(self):
        with self.assertRaisesRegex(FormatError, r'serializes LensFlare\[0\] twice'):
            serialized_lens_flare_tags(StubSerializedTags({'LensFlare': [lens_flare_tag(OBJECT_PROPERTY_TYPE, None), lens_flare_tag(OBJECT_PROPERTY_TYPE, 0)]}))

    def test_a_slot_serialized_twice_in_decoded_sky_zone_bytes_is_refused(self):
        with self.assertRaisesRegex(FormatError, r'serializes LensFlare\[0\] twice'):
            synthetic_lens_flare_zones(FLARE_CLASS_DEFAULTS, sky_zone_body=sky_zone_body_serializing_slot_zero_twice)

    def test_a_lens_flare_value_without_an_object_reference_is_refused(self):
        with self.assertRaisesRegex(FormatError, 'LensFlare value 7 is not an object reference'):
            lens_flare_field_value('LensFlare', 7)

    def test_a_lens_flare_scale_value_that_is_not_a_float_is_refused(self):
        with self.assertRaisesRegex(FormatError, "LensFlareScale value 'x' is not a float"):
            lens_flare_field_value('LensFlareScale', 'x')


@unittest.skipIf(real_client_skip_reason() is not None, real_client_skip_reason() or '')
class RealTileSkyZoneLensFlareSlotTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        run_at_below_normal_priority()
        package = read_locked_map_package(REAL_CLIENT_ROOT, REAL_SKY_TILE_ID, read_tile_map_lock_record(REAL_SKY_TILE_ID))
        work_root = scratch_work_root_with_world_class_default_cache(cls.addClassCleanup, 'sky-zone-lens-flare-')
        class_defaults = ClassDefaults(work_root, ReferenceClientClassScripts(REAL_CLIENT_ROOT))
        zones = read_level_zones(package, read_level_model(package), class_defaults, reference_client_class_chains(class_defaults))
        cls.sky_zones = [zone.to_record() for zone in zones if zone.sky]

    def test_20_20_has_one_sky_zone_skyzoneinfo0_with_twelve_slots(self):
        self.assertEqual([(zone['actor'], len(zone['sunLensFlareSlots'])) for zone in self.sky_zones], [(REAL_SKY_ZONE_ACTOR, LENS_FLARE_SLOT_COUNT)])

    def test_the_nine_populated_slots_equal_db33_with_its_20_20_tag_offsets_inside_the_lineage2ver111_wrapper(self):
        slots = self.sky_zones[0]['sunLensFlareSlots']
        for slot, texture, lens_flare_offset, lens_flare_scale, *field_sources in DB33_20_20_SLOTS:
            with self.subTest(slot=slot):
                record = slots[slot]
                self.assertEqual(record['texture'], texture)
                self.assertEqual((record['fields']['LensFlareOffset']['value'], record['fields']['LensFlareScale']['value']), (lens_flare_offset, lens_flare_scale))
                self.assertEqual({record['fields'][field]['provenance'] for field in LENS_FLARE_FIELDS}, {AUTHORED_PROVENANCE})
                self.assertEqual([(record['fields'][field]['source']['tagOffset'], record['fields'][field]['source']['payload']['offset'],
                                   record['fields'][field]['source']['payload']['bytes']) for field in LENS_FLARE_FIELDS],
                                 [(tag_file_offset - LINEAGE2_VER111_WRAPPER_BYTES, payload_file_offset - LINEAGE2_VER111_WRAPPER_BYTES, payload_bytes)
                                  for tag_file_offset, payload_file_offset, payload_bytes in field_sources])

    def test_the_three_unserialized_slots_inherit_the_ue_zero_zoneinfo_default(self):
        for slot in DB33_EMPTY_SLOTS:
            record = self.sky_zones[0]['sunLensFlareSlots'][slot]
            self.assertIsNone(record['texture'])
            self.assertEqual(field_triples(record), {'LensFlare': (None, 'ue-zero', ZONE_INFO), 'LensFlareOffset': (0.0, 'ue-zero', ZONE_INFO),
                                                     'LensFlareScale': (0.0, 'ue-zero', ZONE_INFO)})


if __name__ == '__main__':
    unittest.main()
