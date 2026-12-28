import struct
import zlib

from native_catalog.lineage2_ver111_text import LINEAGE2_VER111_HEADER, LINEAGE2_VER111_XOR_TABLE

LINEAGE_WARRIOR_FOOTER_MIDDLE_WORDS = (8, 71)


def encrypted_lineage2_ver111_body(text):
    return LINEAGE2_VER111_HEADER + text.translate(LINEAGE2_VER111_XOR_TABLE)


def encoded_lineage2_ver111_text(text, footer_middle_words=LINEAGE_WARRIOR_FOOTER_MIDDLE_WORDS):
    body = encrypted_lineage2_ver111_body(text)
    return body + struct.pack('<5I', 0, *footer_middle_words, zlib.crc32(body), 0)
