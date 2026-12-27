import hashlib
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from actors.actor_sound_bindings import NPC_NATIVE_NUMERIC_FIELDS
from native_assets_lib.combat_audio_bundle import TABLES as COMBAT_AUDIO_TABLE_COLLECTIONS, native_numeric
from native_catalog.table_layouts.npcgrp_table_layout import NPCGRP_TABLE_LAYOUT
from native_catalog.tables import CRYPTO_SOURCE, SCHEMA_ROOT, checked_bytes, decode413, decode_table, layout_pin_path, read_nodes
from native_catalog.ue2 import Reader
from reference_client_guard import REFERENCE_CLIENT_LOCK_PATH, require_reference_client
from test_actor_sound_bindings import GREMLIN_ROW, ActorSoundCorpusFixture
from test_skill_sound_row_join import CONVERSION_CLIENT_ROOT

NPCGRP_TABLE_NAME = NPCGRP_TABLE_LAYOUT.name
THIRD_PARTY_NPCGRP_SCHEMA = NPCGRP_TABLE_LAYOUT.client_layout_evidence['derivedFrom']
NPCGRP_SCHEMA_RECORD_SHA256_AT_B27DF92D = '6916d98703fb7e5aab0db7e270960f3d9ff83865f68aa395613cf61bb2a7b5c8'
INTERLUDE_LAYOUT_PATTERN = 'Interlude'
RELABELLED_FLOAT_NAMES = {'sound_vol': 'sound_radius', 'sound_radius': 'sound_vol'}
THIRD_PARTY_SCHEMA_SWAPPED_NATIVE_NUMERIC_FIELDS = {'soundRadius': 'sound_vol', 'soundVolume': 'sound_radius', 'soundRandom': 'sound_random'}
NPCGRP_ROW_COUNT = 6519
GREATER_MUSVEREN_ROW_ORDINAL = 1431
GREATER_MUSVEREN_NPC_ID = 21622
SERVED_NPC_FLOAT_TRIPLES = [(50.0, 250.0, 70.0), (30.0, 250.0, 50.0), (800.0, 250.0, 70.0)]


def interlude_layout_block(schema_bytes):
    blocks = [entry for entry in ET.fromstring(schema_bytes) if entry.get('pattern') == INTERLUDE_LAYOUT_PATTERN]
    if len(blocks) != 1:
        raise AssertionError(f'expected one Interlude layout block, found {len(blocks)}')
    return blocks[0]


def layout_element_signature(layout_block, renamed_nodes=None):
    renamed_nodes = renamed_nodes or {}
    return [(element.tag, {**element.attrib, **({'name': renamed_nodes[element.get('name')]} if element.get('name') in renamed_nodes else {})})
            for element in layout_block.iter()]


def served_npc_numeric(row, mapping, row_ordinal):
    values, _ = native_numeric(row, mapping, f'/data/{COMBAT_AUDIO_TABLE_COLLECTIONS[NPCGRP_TABLE_NAME]}/{row_ordinal}')
    return values


class NpcgrpLayoutPinTests(unittest.TestCase):
    def test_the_tracked_layout_holds_only_the_interlude_block(self):
        document = ET.fromstring(checked_bytes(layout_pin_path(NPCGRP_TABLE_LAYOUT), NPCGRP_TABLE_LAYOUT.layout_sha256))
        self.assertEqual([entry.get('pattern') for entry in document], [INTERLUDE_LAYOUT_PATTERN])

    def test_the_schema_record_of_the_pin_is_byte_identical_to_the_one_the_shared_pin_table_held(self):
        record = {'file': NPCGRP_TABLE_LAYOUT.layout_file, 'sha256': NPCGRP_TABLE_LAYOUT.layout_sha256,
                  'clientLayoutEvidence': NPCGRP_TABLE_LAYOUT.client_layout_evidence}
        self.assertEqual(hashlib.sha256(json.dumps(record, ensure_ascii=True).encode()).hexdigest(), NPCGRP_SCHEMA_RECORD_SHA256_AT_B27DF92D)


@unittest.skipUnless(SCHEMA_ROOT.is_dir(), 'pinned dat schema unavailable in .assets/native-tools')
class NpcgrpLayoutDerivationTests(unittest.TestCase):
    def test_the_tracked_layout_is_the_third_party_interlude_block_with_only_the_first_two_sound_floats_relabelled(self):
        third_party_bytes = checked_bytes(SCHEMA_ROOT / THIRD_PARTY_NPCGRP_SCHEMA['file'], THIRD_PARTY_NPCGRP_SCHEMA['sha256'])
        tracked_bytes = checked_bytes(ROOT / NPCGRP_TABLE_LAYOUT.layout_file, NPCGRP_TABLE_LAYOUT.layout_sha256)
        self.assertEqual(layout_element_signature(interlude_layout_block(tracked_bytes)),
                         layout_element_signature(interlude_layout_block(third_party_bytes), RELABELLED_FLOAT_NAMES))
        self.assertNotEqual(layout_element_signature(interlude_layout_block(tracked_bytes)),
                            layout_element_signature(interlude_layout_block(third_party_bytes)))


class NpcSoundNativeNumericTests(ActorSoundCorpusFixture):
    def test_each_served_float_triple_reaches_the_manifest_under_its_native_name(self):
        for sound_radius, sound_volume, sound_random in SERVED_NPC_FLOAT_TRIPLES:
            with self.subTest(sound_radius=sound_radius, sound_volume=sound_volume, sound_random=sound_random):
                self.rows[1] = {**GREMLIN_ROW, 'sound_radius': sound_radius, 'sound_vol': sound_volume, 'sound_random': sound_random}
                _, manifest = self.built_manifest()
                selection = manifest['selections'][0]
                self.assertEqual(selection['numeric'], {'soundRadius': sound_radius, 'soundVolume': sound_volume, 'soundRandom': sound_random})
                self.assertEqual({name: source['decodedField'] for name, source in selection['numericSource'].items()},
                                 {'soundRadius': 'sound_radius', 'soundVolume': 'sound_vol', 'soundRandom': 'sound_random'})

    def test_a_row_without_a_sound_float_is_refused(self):
        row = {key: value for key, value in GREMLIN_ROW.items() if key != 'sound_radius'}
        with self.assertRaisesRegex(ValueError, 'Native numeric field is missing: sound_radius'):
            native_numeric(row, NPC_NATIVE_NUMERIC_FIELDS, '/data/npc/0')


@unittest.skipUnless(CONVERSION_CLIENT_ROOT.is_dir() and REFERENCE_CLIENT_LOCK_PATH.is_file() and SCHEMA_ROOT.is_dir() and CRYPTO_SOURCE.is_file(),
                     'needs the conversion client E:/Lineage2-client, the committed reference-client lock and the pinned dat schema')
class NpcgrpRealClientLayoutTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        require_reference_client(CONVERSION_CLIENT_ROOT).require_equal_file_with_sha256(f'system/{NPCGRP_TABLE_NAME}.dat')
        raw = (CONVERSION_CLIENT_ROOT / 'system' / f'{NPCGRP_TABLE_NAME}.dat').read_bytes()
        key_family, decoded = decode413(raw)
        with patch('native_catalog.tables.decode413', return_value=(key_family, decoded)):
            cls.decoded_table = decode_table(CONVERSION_CLIENT_ROOT, NPCGRP_TABLE_LAYOUT)
        third_party_bytes = checked_bytes(SCHEMA_ROOT / THIRD_PARTY_NPCGRP_SCHEMA['file'], THIRD_PARTY_NPCGRP_SCHEMA['sha256'])
        third_party_reader = Reader(decoded)
        cls.third_party_rows = read_nodes(third_party_reader, interlude_layout_block(third_party_bytes))
        cls.third_party_consumed_bytes = third_party_reader.position
        cls.rows = cls.decoded_table['data'][COMBAT_AUDIO_TABLE_COLLECTIONS[NPCGRP_TABLE_NAME]]

    def test_the_table_is_decoded_with_the_tracked_layout_and_its_engine_evidence(self):
        self.assertEqual((self.decoded_table['schema']['file'], self.decoded_table['schema']['sha256']), (NPCGRP_TABLE_LAYOUT.layout_file, NPCGRP_TABLE_LAYOUT.layout_sha256))
        self.assertEqual(self.decoded_table['schema']['clientLayoutEvidence'], NPCGRP_TABLE_LAYOUT.client_layout_evidence)
        self.assertEqual((len(self.rows), self.decoded_table['consumedBytes']), (NPCGRP_ROW_COUNT, self.third_party_consumed_bytes))

    def test_every_row_serves_the_same_radius_volume_and_random_as_the_third_party_schema_with_its_label_swap(self):
        third_party_rows = self.third_party_rows[COMBAT_AUDIO_TABLE_COLLECTIONS[NPCGRP_TABLE_NAME]]
        self.assertEqual(len(third_party_rows), NPCGRP_ROW_COUNT)
        for row_ordinal, (row, third_party_row) in enumerate(zip(self.rows, third_party_rows, strict=True)):
            self.assertEqual(served_npc_numeric(row, NPC_NATIVE_NUMERIC_FIELDS, row_ordinal),
                             served_npc_numeric(third_party_row, THIRD_PARTY_SCHEMA_SWAPPED_NATIVE_NUMERIC_FIELDS, row_ordinal), row_ordinal)
            self.assertEqual(row, {RELABELLED_FLOAT_NAMES.get(key, key): value for key, value in third_party_row.items()}, row_ordinal)

    def test_the_greater_musveren_row_serves_radius_50_volume_250_random_70(self):
        row = self.rows[GREATER_MUSVEREN_ROW_ORDINAL]
        self.assertEqual(row['npc_id'], GREATER_MUSVEREN_NPC_ID)
        self.assertEqual(served_npc_numeric(row, NPC_NATIVE_NUMERIC_FIELDS, GREATER_MUSVEREN_ROW_ORDINAL),
                         {'soundRadius': 50.0, 'soundVolume': 250.0, 'soundRandom': 70.0})


if __name__ == '__main__':
    unittest.main()
