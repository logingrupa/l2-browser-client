import hashlib
import struct
import zlib

from native_catalog.ue2 import FormatError


LINEAGE2_VER111_HEADER = 'Lineage2Ver111'.encode('utf-16le')
LINEAGE2_VER111_XOR_KEY = 0xac
LINEAGE2_VER111_XOR_TABLE = bytes(value ^ LINEAGE2_VER111_XOR_KEY for value in range(256))
LINEAGE2_VER111_FOOTER_BYTES = 20
MAX_LINEAGE2_VER111_TEXT_BYTES = 8 * 1024 * 1024
FOOTER_STRIPPED_WITH_MATCHING_CRC = 'stripped-crc-match'
FOOTER_KEPT_AS_TEXT = 'kept-as-text'
FOOTER_TOO_SHORT_REASON = 'too-short'
FOOTER_NONZERO_FIRST_OR_LAST_WORD_REASON = 'nonzero-word0-or-word4'
FOOTER_CRC_MISMATCH_REASON = 'crc-mismatch'
KEPT_FOOTER_HOLDS_NUL_REFUSAL = 'Kept Lineage2Ver111 footer holds a NUL; native NUL handling unverified'
TEXT_BYTE_ORDER_MARKS = (b'\xef\xbb\xbf', b'\xff\xfe', b'\xfe\xff')
LOC2_FOOTER_RULE = (
    'LOC-2 (rea-deliveries/20261228-text-footer-loc2, manifest b58b2625): the client never checks the Ver111 footer. CreateFileReader '
    'L2.bin 0x1090c230 builds FL2FileDecryptArchive 0x1090b620, which reads only the 28-byte header; TotalSize 0x1090b9e0 is the size '
    'minus 28, Serialize 0x1090bac0 XORs with 0xac and appLoadFileToString Core 0x10155850 reads it all, so the 20 footer bytes become '
    '20 trailing text characters. The port strips the last 20 bytes when footer words 0 and 4 are 0 and word 3 is the CRC-32 of the '
    'bytes before them, and otherwise keeps them as text with the reason recorded; words 1 and 2 have no reader and no role. In a file '
    'without a final newline the native footer text joins the last line: a name import stops at the first character outside '
    'A-Z a-z 0-9 _ -, so names match, while a string value natively carries the 20 characters and a number parse is unverified. '
    'A kept footer byte 0xac decodes to a NUL and the file is refused, as LOC-2 does not trace native NUL handling. '
    'Limits: offline viewer, no authenticated session or updater, possible protector code in Engine.dll, client start not hooked, '
    '.htm, .dat and packages not traced.')


def require(condition, message):
    if not condition:
        raise FormatError(message)


def lineage2_ver111_footer(data):
    if len(data) < len(LINEAGE2_VER111_HEADER) + LINEAGE2_VER111_FOOTER_BYTES:
        return {'decision': FOOTER_KEPT_AS_TEXT, 'reason': FOOTER_TOO_SHORT_REASON, 'offset': None, 'bytes': LINEAGE2_VER111_FOOTER_BYTES,
                'hex': None, 'storedCrc32Hex': None, 'computedCrc32Hex': None}
    footer_offset = len(data) - LINEAGE2_VER111_FOOTER_BYTES
    first_word, _, _, stored_crc32, last_word = struct.unpack('<5I', data[footer_offset:])
    computed_crc32 = zlib.crc32(data[:footer_offset])
    reason = (FOOTER_NONZERO_FIRST_OR_LAST_WORD_REASON if first_word or last_word else
              FOOTER_CRC_MISMATCH_REASON if stored_crc32 != computed_crc32 else None)
    return {'decision': FOOTER_KEPT_AS_TEXT if reason else FOOTER_STRIPPED_WITH_MATCHING_CRC, 'reason': reason,
            'offset': footer_offset, 'bytes': LINEAGE2_VER111_FOOTER_BYTES, 'hex': data[footer_offset:].hex(),
            'storedCrc32Hex': f'{stored_crc32:08x}', 'computedCrc32Hex': f'{computed_crc32:08x}'}


def decode_lineage2_ver111_text(data):
    header_bytes = len(LINEAGE2_VER111_HEADER)
    require(header_bytes < len(data) <= MAX_LINEAGE2_VER111_TEXT_BYTES, 'Lineage2Ver111 text size outside bounds')
    require(data[:header_bytes] == LINEAGE2_VER111_HEADER, 'Unsupported text wrapper; expected Lineage2Ver111')
    footer = lineage2_ver111_footer(data)
    footer_stripped = footer['decision'] == FOOTER_STRIPPED_WITH_MATCHING_CRC
    body_end = len(data) if footer['offset'] is None else footer['offset']
    body_text = data[header_bytes:body_end].translate(LINEAGE2_VER111_XOR_TABLE)
    kept_footer_text = b'' if footer_stripped else data[body_end:].translate(LINEAGE2_VER111_XOR_TABLE)
    require(b'\0' not in body_text, 'Unsupported Lineage2Ver111 text encoding or NUL bytes')
    require(b'\0' not in kept_footer_text, KEPT_FOOTER_HOLDS_NUL_REFUSAL)
    text = body_text + kept_footer_text
    require(not text.startswith(TEXT_BYTE_ORDER_MARKS), 'Unreviewed Lineage2Ver111 text byte order mark')
    footer['nativeFooterTextJoinsLastLine'] = footer_stripped and bool(text) and not text.endswith((b'\n', b'\r'))
    return text, {'schemaVersion': 2, 'wrapper': 'Lineage2Ver111',
                  'header': {'offset': 0, 'bytes': header_bytes, 'hex': data[:header_bytes].hex()},
                  'xorKey': f'{LINEAGE2_VER111_XOR_KEY:#04x}',
                  'text': {'sourceOffset': header_bytes, 'bytes': len(text), 'sha256': hashlib.sha256(text).hexdigest()},
                  'footer': footer, 'rule': LOC2_FOOTER_RULE}
