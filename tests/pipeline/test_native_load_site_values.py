from pathlib import Path
import struct
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from native_effect_recipe import pe32_file_section_reader
from native_load_site_values import (LoadSiteValueError, engine_library_reader, fpu_literal_load_site_value, fpu_store_after_literal_load,
                                     replay_holds_address, replayed_byte_ranges, replayed_bytes, replayed_condition_routes_reaching)
from reference_client_guard import ENGINE_LIBRARY_RELATIVE_PATH, require_reference_client
from reference_client_lock_fixture import lock_client_as_reference_root

IMAGE_BASE = 0x10000000
CODE_SECTION = {'name': b'.text', 'rva': 0x1000, 'raw': 0x200, 'size': 0x200}
DATA_SECTION = {'name': b'.rdata', 'rva': 0x5000, 'raw': 0x400, 'size': 0x200}
FLOAT_LOAD_SITE = IMAGE_BASE + 0x1010
DOUBLE_LOAD_SITE = IMAGE_BASE + 0x1020
UNRELATED_INSTRUCTION_SITE = IMAGE_BASE + 0x1030
CONDITION_SITE = IMAGE_BASE + 0x1036
FLOAT_LITERAL_ADDRESS = IMAGE_BASE + 0x5040
DOUBLE_LITERAL_ADDRESS = IMAGE_BASE + 0x5080
SYNTHETIC_ENGINE_SHA256 = 'b' * 64


def file_offset(section, virtual_address):
    return section['raw'] + virtual_address - IMAGE_BASE - section['rva']


def place_bytes(image, section, virtual_address, payload):
    offset = file_offset(section, virtual_address)
    image[offset:offset + len(payload)] = payload


def two_section_pe_with_a_float_and_a_double_load_site():
    image = bytearray(0x600)
    image[:2] = b'MZ'
    struct.pack_into('<I', image, 0x3c, 0x80)
    image[0x80:0x84] = b'PE\0\0'
    struct.pack_into('<HH', image, 0x84, 0x14c, 2)
    struct.pack_into('<H', image, 0x94, 0xe0)
    struct.pack_into('<H', image, 0x98, 0x10b)
    struct.pack_into('<I', image, 0xb4, IMAGE_BASE)
    for index, section in enumerate((CODE_SECTION, DATA_SECTION)):
        header = 0x178 + index * 40
        image[header:header + len(section['name'])] = section['name']
        struct.pack_into('<IIII', image, header + 8, section['size'], section['rva'], section['size'], section['raw'])
    place_bytes(image, CODE_SECTION, FLOAT_LOAD_SITE,
                bytes.fromhex('d905') + struct.pack('<I', FLOAT_LITERAL_ADDRESS) + bytes.fromhex('8b7d70' 'd99fe8000000'))
    place_bytes(image, CODE_SECTION, DOUBLE_LOAD_SITE, bytes.fromhex('dd05') + struct.pack('<I', DOUBLE_LITERAL_ADDRESS) + bytes.fromhex('d99fe8000000'))
    place_bytes(image, CODE_SECTION, UNRELATED_INSTRUCTION_SITE, bytes.fromhex('8b4d08909090'))
    place_bytes(image, CODE_SECTION, CONDITION_SITE, bytes.fromhex('807f3502' '7404' 'eb10'))
    place_bytes(image, DATA_SECTION, FLOAT_LITERAL_ADDRESS, struct.pack('<f', 16.0))
    place_bytes(image, DATA_SECTION, DOUBLE_LITERAL_ADDRESS, struct.pack('<d', 0.25))
    return bytes(image)


def replay_claim_of(image, addressed_lengths, file_sha256=SYNTHETIC_ENGINE_SHA256):
    read = pe32_file_section_reader(image)
    replay = []
    for virtual_address, length, form in addressed_lengths:
        located = {'va': f'0x{virtual_address:08x}', 'bytesHex': read(virtual_address, length).hex()}
        replay.append({'fileSha256': file_sha256, **(located if form == 'instruction' else {'decodedValues': located})})
    return {'id': 'SYNTHETIC-1', 'replay': replay}


FULL_REPLAY = ((FLOAT_LOAD_SITE, 0x30, 'instruction'), (FLOAT_LITERAL_ADDRESS, 4, 'literal'), (DOUBLE_LITERAL_ADDRESS, 8, 'literal'))
CONDITION_WALK_REPLAY = ((UNRELATED_INSTRUCTION_SITE, 6, 'instruction'), (CONDITION_SITE, 0x0a, 'instruction'))


class LoadSiteValueTests(unittest.TestCase):
    def setUp(self):
        self.image = two_section_pe_with_a_float_and_a_double_load_site()
        self.read = pe32_file_section_reader(self.image)
        self.replay_ranges = replayed_byte_ranges(replay_claim_of(self.image, FULL_REPLAY), SYNTHETIC_ENGINE_SHA256)

    def test_the_section_table_maps_each_virtual_address_of_either_section_to_its_file_bytes(self):
        self.assertEqual(self.read(FLOAT_LITERAL_ADDRESS, 4), struct.pack('<f', 16.0))
        self.assertEqual(self.read(FLOAT_LOAD_SITE, 2), bytes.fromhex('d905'))
        self.assertEqual(self.read(DOUBLE_LITERAL_ADDRESS, 8), struct.pack('<d', 0.25))

    def test_a_float_and_a_double_literal_load_serve_their_value_bytes_and_addresses(self):
        self.assertEqual(fpu_literal_load_site_value(self.read, self.replay_ranges, FLOAT_LOAD_SITE),
                         {'va': '0x10001010', 'instructionBytes': 'd90540500010', 'literalVa': '0x10005040', 'literalType': 'float32',
                          'literalBytes': '00008041', 'value': 16.0})
        double_site = fpu_literal_load_site_value(self.read, self.replay_ranges, DOUBLE_LOAD_SITE)
        self.assertEqual((double_site['literalType'], double_site['literalVa'], double_site['value']), ('float64', '0x10005080', 0.25))

    def test_client_bytes_that_differ_from_the_replay_bytes_are_refused(self):
        claim = replay_claim_of(self.image, FULL_REPLAY)
        claim['replay'][1]['decodedValues']['bytesHex'] = struct.pack('<f', 2.0).hex()
        with self.assertRaisesRegex(LoadSiteValueError, 'client bytes 00008041 at 0x10005040 differ from the REA replay bytes 00000040'):
            fpu_literal_load_site_value(self.read, replayed_byte_ranges(claim, SYNTHETIC_ENGINE_SHA256), FLOAT_LOAD_SITE)

    def test_bytes_outside_the_replay_an_unbacked_address_and_another_instruction_are_refused(self):
        literal_unreplayed = replayed_byte_ranges(replay_claim_of(self.image, FULL_REPLAY[:1]), SYNTHETIC_ENGINE_SHA256)
        with self.assertRaisesRegex(LoadSiteValueError, '4 bytes at 0x10005040 lie outside every REA replay range'):
            fpu_literal_load_site_value(self.read, literal_unreplayed, FLOAT_LOAD_SITE)
        with self.assertRaisesRegex(LoadSiteValueError, 'holds 8b4d08, not an fld'):
            fpu_literal_load_site_value(self.read, self.replay_ranges, UNRELATED_INSTRUCTION_SITE)
        unbacked_ranges = ((IMAGE_BASE + 0x3000, bytes(6)),)
        with self.assertRaisesRegex(LoadSiteValueError, '0x10003000: .*not uniquely file-backed'):
            fpu_literal_load_site_value(self.read, unbacked_ranges, IMAGE_BASE + 0x3000)

    def test_the_fstp_after_a_float_load_serves_its_store_operand_past_register_loads(self):
        self.assertEqual(fpu_store_after_literal_load(self.read, self.replay_ranges, FLOAT_LOAD_SITE),
                         {'va': '0x10001019', 'instructionBytes': 'd99fe8000000', 'operand': 'dword [edi+0xe8]', 'displacement': '0xe8'})

    def test_a_store_of_another_width_and_a_load_site_with_no_fstp_are_refused(self):
        with self.assertRaisesRegex(LoadSiteValueError, 'the float64 loaded at 0x10001020 is not stored by an fstp of the same width'):
            fpu_store_after_literal_load(self.read, self.replay_ranges, DOUBLE_LOAD_SITE)
        with self.assertRaisesRegex(LoadSiteValueError, 'not an fld'):
            fpu_store_after_literal_load(self.read, self.replay_ranges, UNRELATED_INSTRUCTION_SITE)

    def test_the_condition_walk_starts_at_a_replay_range_reads_only_replayed_client_bytes_and_stops_at_the_replay_edge(self):
        self.assertTrue(replay_holds_address(self.replay_ranges, CONDITION_SITE))
        self.assertFalse(replay_holds_address(self.replay_ranges, FLOAT_LOAD_SITE + 0x30))
        walk_ranges = replayed_byte_ranges(replay_claim_of(self.image, FULL_REPLAY + CONDITION_WALK_REPLAY), SYNTHETIC_ENGINE_SHA256)
        self.assertEqual(replayed_condition_routes_reaching(self.read, walk_ranges, CONDITION_SITE, CONDITION_SITE + 0x0a),
                         [[{'predicate': 'byte [edi+0x35] == 2', 'holds': True, 'jumpSites': ['0x1000103a']}]])
        with self.assertRaisesRegex(LoadSiteValueError, 'no decoded path leads from 0x10001036 to 0x1000103f'):
            replayed_condition_routes_reaching(self.read, walk_ranges, CONDITION_SITE, CONDITION_SITE + 0x09)
        with self.assertRaisesRegex(LoadSiteValueError, '0x10001033 holds 90, an instruction form'):
            replayed_condition_routes_reaching(self.read, walk_ranges, UNRELATED_INSTRUCTION_SITE, CONDITION_SITE)
        with self.assertRaisesRegex(LoadSiteValueError, '^0x10001036 starts no REA replay range$'):
            replayed_condition_routes_reaching(self.read, self.replay_ranges, CONDITION_SITE, CONDITION_SITE + 0x0a)

    def test_replay_ranges_keep_only_addressed_entries_of_the_named_file(self):
        claim = replay_claim_of(self.image, FULL_REPLAY)
        claim['replay'].append({'fileSha256': 'c' * 64, 'va': '0x10001010', 'bytesHex': '00'})
        claim['replay'].append({'fileSha256': SYNTHETIC_ENGINE_SHA256, 'decodedValues': {'cls': 'Engine.Actor'}})
        self.assertEqual([start for start, _ in replayed_byte_ranges(claim, SYNTHETIC_ENGINE_SHA256)],
                         [FLOAT_LOAD_SITE, FLOAT_LITERAL_ADDRESS, DOUBLE_LITERAL_ADDRESS])
        self.assertEqual(replayed_bytes(replayed_byte_ranges(claim, SYNTHETIC_ENGINE_SHA256), FLOAT_LOAD_SITE + 2, 4),
                         struct.pack('<I', FLOAT_LITERAL_ADDRESS))
        with self.assertRaisesRegex(LoadSiteValueError, 'replays no addressed bytes of the file'):
            replayed_byte_ranges(claim, 'd' * 64)

    def test_the_engine_library_is_read_through_the_reference_client_guard_with_its_sha256(self):
        with tempfile.TemporaryDirectory() as client_root:
            engine_library = Path(client_root) / ENGINE_LIBRARY_RELATIVE_PATH
            engine_library.parent.mkdir(parents=True)
            engine_library.write_bytes(self.image)
            lock_client_as_reference_root(self, client_root)
            read, sha256 = engine_library_reader(require_reference_client(client_root))
            claim = replay_claim_of(self.image, FULL_REPLAY, sha256)
            self.assertEqual(fpu_literal_load_site_value(read, replayed_byte_ranges(claim, sha256), FLOAT_LOAD_SITE)['value'], 16.0)
            engine_library.write_bytes(b'not a PE image' * 40)
            lock_client_as_reference_root(self, client_root)
            with self.assertRaisesRegex(LoadSiteValueError, 'system/Engine.dll: .*PE32 image'):
                engine_library_reader(require_reference_client(client_root))


if __name__ == '__main__':
    unittest.main()
