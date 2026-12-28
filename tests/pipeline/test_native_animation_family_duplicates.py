import copy
import hashlib
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from native_animation_families import build_animation_families, section_records, resolve_animation_references
from native_catalog.lineage2_ver111_text import FOOTER_STRIPPED_WITH_MATCHING_CRC
from native_catalog.ue2 import FormatError
from support.lineage2_ver111_text_files import encoded_lineage2_ver111_text
from test_native_animation_families import SCRIPT, build, digest, evidence


class RepeatedAnimationAssignmentTests(unittest.TestCase):
    def test_both_physical_records_stay_with_exact_crlf_bytes_and_the_earlier_names_the_last(self):
        header = b"[MFighter]\r\n"
        assignment = b"WaitAnimName[1]=wait_1HS_MFighter\r\n"
        payload = header + assignment + assignment
        rows = section_records(payload, "MFighter")
        self.assertEqual([row["line"] for row in rows], [2, 3])
        self.assertEqual([row["payloadByteOffset"] for row in rows], [len(header), len(header) + len(assignment)])
        self.assertEqual(rows[0]["supersededBy"], {"line": 3, "payloadByteOffset": len(header) + len(assignment)})
        self.assertNotIn("supersededBy", rows[1])
        for row in rows:
            self.assertNotIn("rawLineHex", row)
            self.assertNotIn("identicalDuplicateOf", row)
            start = row["payloadByteOffset"]
            self.assertEqual(payload[start:start + len(assignment)], assignment)
            self.assertEqual(row["value"], "wait_1HS_MFighter")
        self.assertEqual(build(payload)["families"][1]["fields"]["WaitAnimName"]["line"], 3)

    def test_three_separated_copies_bind_the_last_row_and_every_earlier_row_names_it(self):
        header = b"[MFighter]\r\n"
        assignment = b"WaitAnimName[1]=wait_1HS_MFighter\r\n"
        between = b"; preserved source spacing\r\n\r\n"
        payload = header + assignment + between + assignment + assignment
        result = build(payload)
        rows = result["records"]
        self.assertEqual([row["line"] for row in rows], [2, 5, 6])
        field = result["families"][1]["fields"]["WaitAnimName"]
        self.assertEqual((field["line"], field["value"]), (6, "wait_1HS_MFighter"))
        self.assertNotIn("sourceLines", field)
        self.assertNotIn("identicalDuplicates", result)
        for row in rows[:2]:
            self.assertEqual(row["supersededBy"], {"line": 6, "payloadByteOffset": rows[2]["payloadByteOffset"]})
        self.assertNotIn("supersededBy", rows[2])

    def test_a_differing_later_row_wins_and_unanswered_key_spellings_stay_refused(self):
        original = b"WaitAnimName[1]=wait_1HS_MFighter\r\n"
        last_row_wins = {
            "conflicting-value": (b"WaitAnimName[1]=different\r\n", "different"),
            "key-case": (b"waitanimname[1]=wait_1HS_MFighter\r\n", "wait_1HS_MFighter"),
            "value-spacing": (b"WaitAnimName[1]=wait_1HS_MFighter \r\n", "wait_1HS_MFighter"),
            "line-feed-only": (b"WaitAnimName[1]=wait_1HS_MFighter\n", "wait_1HS_MFighter"),
            "no-line-terminator": (b"WaitAnimName[1]=wait_1HS_MFighter", "wait_1HS_MFighter"),
        }
        for label, (alternative, value) in last_row_wins.items():
            with self.subTest(case=label):
                result = build(b"[MFighter]\r\n" + original + alternative)
                [field] = result["families"][1]["fields"].values()
                self.assertEqual((field["value"], field["line"]), (value, 3))
                self.assertEqual(result["records"][0]["supersededBy"]["line"], 3)
        refused = {
            "numeric-alias": b"WaitAnimName[01]=wait_1HS_MFighter\r\n",
            "leading-space": b" WaitAnimName[1]=wait_1HS_MFighter\r\n",
            "key-spacing": b"WaitAnimName[1] =wait_1HS_MFighter\r\n",
        }
        for label, alternative in refused.items():
            with self.subTest(case=label), self.assertRaisesRegex(FormatError, "Unsupported localization assignment on line 3"):
                build(b"[MFighter]\r\n" + original + alternative)

    def test_unique_output_stays_byte_equivalent_to_before_the_last_row_rule(self):
        payload = (b"[MFighter]\r\nWaitAnimName[1]=wait_1HS_MFighter\r\n"
                   b"Atk01AnimRate[1]=0.833300\r\nUnknown[0]=raw_value  \r\n")
        result = build(payload)
        output_without_framing = {key: value for key, value in result.items() if key != "sourceFraming"}
        canonical = json.dumps(output_without_framing, sort_keys=True, separators=(",", ":")).encode()
        self.assertEqual(hashlib.sha256(canonical).hexdigest(),
                         "4921b792614a77d78b6cc28e08fd41b563e0b062ec698ea07ddf2c773cae1678")
        self.assertEqual(result["sourceFraming"]["footer"]["decision"], FOOTER_STRIPPED_WITH_MATCHING_CRC)
        self.assertNotIn("identicalDuplicates", result)
        self.assertTrue(all("supersededBy" not in row for row in result["records"]))
        self.assertNotIn("sourceLines", result["families"][1]["fields"]["WaitAnimName"])

    def test_a_repeated_unknown_assignment_is_one_unverified_key(self):
        assignment = b"UnresolvedAction[0]=Native_Unknown\n"
        result = build(b"[MFighter]\n" + assignment + assignment)
        self.assertEqual(len(result["records"]), 2)
        self.assertTrue(all(row["selectionPath"] == "unverified" for row in result["records"]))
        self.assertEqual(result["unverifiedSelectionKeys"], ["UnresolvedAction[0]"])
        self.assertTrue(all(family["fields"] == {} for family in result["families"]))
        self.assertNotIn("identicalDuplicates", result)

    def test_reference_resolution_reads_the_last_row_only_and_does_not_mutate_the_metadata(self):
        assignment = b"WaitAnimName[1]=wait_1HS_MFighter\n"
        metadata = build(b"[MFighter]\n" + assignment + assignment)
        before = copy.deepcopy(metadata)
        coverage = resolve_animation_references(metadata, ["wait_1HS_MFighter"])
        self.assertEqual(coverage["referenceCount"], 1)
        self.assertEqual(coverage["counts"]["exact"], 1)
        self.assertEqual([row["line"] for row in coverage["references"]], [3])
        self.assertEqual(metadata, before)

    def test_a_repeated_section_merges_and_other_sections_are_not_read(self):
        row = b"WaitAnimName[1]=wait_1HS_MFighter\n"
        merged = build(b"[MFighter]\n" + row + b"[mfighter]\n" + row)
        self.assertEqual([record["line"] for record in merged["records"]], [2, 4])
        self.assertEqual(merged["records"][0]["supersededBy"]["line"], 4)
        self.assertEqual(merged["families"][1]["fields"]["WaitAnimName"]["line"], 4)
        selected = build(b"[Other]\n" + row + b"[MFighter]\n" + row + b"[Later]\n" + row)
        self.assertEqual(len(selected["records"]), 1)
        self.assertNotIn("supersededBy", selected["records"][0])

    def test_repeated_rows_do_not_bypass_the_record_limit(self):
        row = b"UnresolvedAction[0]=Native_Unknown\n"
        self.assertEqual(len(section_records(b"[MFighter]\n" + row * 4096, "MFighter")), 4096)
        with self.assertRaisesRegex(FormatError, "Too many localization assignments"):
            section_records(b"[MFighter]\n" + row * 4097, "MFighter")

    def test_a_repeated_row_source_requires_the_original_hash_and_a_changed_row_under_its_old_footer_reads_the_change(self):
        row = b"WaitAnimName[1]=wait_1HS_MFighter\n"
        text = b"[MFighter]\n" + row + row + b"[Later]\n"
        raw = encoded_lineage2_ver111_text(text)
        kwargs = {"section": "MFighter", "class_defaults": evidence(), "class_script_bytes": SCRIPT}
        with self.assertRaisesRegex(FormatError, "source hash"):
            build_animation_families(raw, source={"host": "fixture", "path": "x", "sha256": "0" * 64}, **kwargs)
        changed_offset = 28 + text.rindex(b"wait_1HS")
        changed = raw[:changed_offset] + bytes([raw[changed_offset] ^ ord("w") ^ ord("b")]) + raw[changed_offset + 1:]
        result = build_animation_families(changed, source={"host": "fixture", "path": "x", "sha256": digest(changed)}, **kwargs)
        self.assertEqual(result["sourceFraming"]["footer"]["reason"], "crc-mismatch")
        self.assertEqual(result["families"][1]["fields"]["WaitAnimName"]["value"], "bait_1HS_MFighter")


SOURCE = ROOT / "artifacts/native-parity/inputs/IMPORTA-PC/system/LineageWarrior.int"
CLASS = ROOT / "artifacts/native-parity/research/weapon-attachment/Engine.Pawn"
ORACLE = ROOT / "artifacts/native-parity/research/unified-asset-batch-20261107/next-character/LOCALIZATION_PHYSICAL_ROWS.json"


@unittest.skipUnless(SOURCE.is_file() and ORACLE.is_file() and (CLASS / "defaults.json").is_file()
                     and (CLASS / "scripts/Engine.Pawn.uc").is_file(), "Pinned FFighter source/evidence unavailable")
class OriginalFemaleFamilyRepeatedRowTests(unittest.TestCase):
    def test_all_original_physical_rows_join_to_independent_source_oracle(self):
        source = SOURCE.read_bytes()
        oracle = json.loads(ORACLE.read_bytes())
        self.assertEqual(digest(source), "8d951cbccd010a849f05df827d7065ec5f9372245953e71f3e88344cf8189485")
        self.assertEqual(digest(source), oracle["sourceSha256"])
        defaults = json.loads((CLASS / "defaults.json").read_bytes())
        script = (CLASS / "scripts/Engine.Pawn.uc").read_bytes()
        result = build_animation_families(source,
            source={"host": "IMPORTA-PC", "path": "C:/Lineage2-client/system/LineageWarrior.int", "sha256": digest(source)},
            section="FFighter", class_defaults=defaults, class_script_bytes=script)
        self.assertEqual(len(result["records"]), 380)
        self.assertEqual(len(result["records"]), oracle["recordCount"])
        self.assertEqual(result["decodedPayloadSha256"], oracle["decodedSha256"])
        for actual, original in zip(result["records"], oracle["records"]):
            with self.subTest(line=original["line"]):
                self.assertEqual(actual["arrayName"], original["name"])
                self.assertEqual(actual["index"], original["index"])
                self.assertEqual(actual["value"], original["value"])
                self.assertEqual(actual["line"], original["line"])
                self.assertEqual(actual["payloadByteOffset"], original["payloadByteOffset"])
                self.assertEqual(actual["rawLine"], original["rawLine"].rstrip("\r\n"))
                start = original["sourceByteOffset"]
                exact = bytes.fromhex(original["rawLineHex"])
                encrypted_span = source[start:start + len(exact)]
                self.assertEqual(bytes(value ^ 0xAC for value in encrypted_span), exact)
        repeated = [row for row in result["records"] if row["key"] == "SpAtk05AnimName[0]"]
        self.assertEqual([row["line"] for row in repeated], [453, 454])
        self.assertEqual([row["payloadByteOffset"] for row in repeated], [15333, 15375])
        self.assertEqual(repeated[0]["supersededBy"], {"line": 454, "payloadByteOffset": 15375})
        self.assertNotIn("supersededBy", repeated[1])
        self.assertNotIn("identicalDuplicates", result)
        social = result["families"][0]["fields"]["SpAtk05AnimName"]
        self.assertEqual((social["line"], social["value"]), (454, "Social_dance_FFighter"))
        self.assertNotIn("sourceLines", social)
        self.assertEqual(len(result["baseClassGetters"]), 62)
        self.assertEqual(result["families"][1]["fields"]["Atk01AnimName"]["value"], "Atk01_1HS_FFighter")


if __name__ == "__main__":
    unittest.main()
