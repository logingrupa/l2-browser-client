import copy
import hashlib
import json
from pathlib import Path
import sys
import struct
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT/'scripts'))
from native_animation_families import build_animation_families, resolve_animation_references, section_records
from native_catalog.lineage2_ver111_text import (FOOTER_CRC_MISMATCH_REASON, FOOTER_KEPT_AS_TEXT, FOOTER_STRIPPED_WITH_MATCHING_CRC,
                                                 decode_lineage2_ver111_text)
from native_catalog.ue2 import FormatError
from support.lineage2_ver111_text_files import encoded_lineage2_ver111_text, encrypted_lineage2_ver111_body


SCRIPT = b'''class Pawn extends Actor;
enum WeaponType { WT_HAND, WT_1HS };
var Pawn.WeaponType CurWeaponType;
var localized name WaitAnimName[2];
var localized name Atk01AnimName[2];
var localized float Atk01AnimRate[2];
var localized name DeathAnimName[2];
function name GetWaitAnimName()
{
    return WaitAnimName[int(CurWeaponType)];
    return;
}
function name GetAtk01AnimName()
{
    return Atk01AnimName[int(CurWeaponType)];
    return;
}
function name GetDeathAnimName()
{
    if (CurWeaponType == 0) { return OtherAnim; }
    return DeathAnimName[int(CurWeaponType)];
}
'''


def digest(data):
    return hashlib.sha256(data).hexdigest()


def evidence(script=SCRIPT):
    return {'object': 'Engine.Pawn', 'sourceScriptSha256': digest(script),
            'source': {'object': 'Engine.Pawn', 'packageSha256': '1'*64},
            'enums': {'WeaponType': {'WT_HAND': 0, 'WT_1HS': 1}}}


def build(payload, script=SCRIPT, defaults=None):
    raw = encoded_lineage2_ver111_text(payload)
    return build_animation_families(raw, source={'host':'fixture', 'path':'system/Warrior.int', 'sha256':digest(raw)},
                                    section='MFighter', class_defaults=defaults or evidence(script), class_script_bytes=script)


class AnimationFamiliesTests(unittest.TestCase):
    def test_keeps_exact_names_rate_lexemes_and_offsets_without_filling_missing_family(self):
        payload=b'[MFighter]\r\nWaitAnimName[1]=wait_1HS_MFighter\r\nAtk01AnimName[1]=Atk01_1HS_MFighter\r\nAtk01AnimRate[1]=0.833300\r\nDeathAnimName[1]=Death_MFighter\r\n'
        result=build(payload)
        self.assertEqual(result['families'][0]['fields'],{})
        self.assertEqual(result['families'][1]['fields']['Atk01AnimName']['value'],'Atk01_1HS_MFighter')
        rows={row['key']:row for row in result['records']}
        self.assertEqual(rows['Atk01AnimRate[1]']['value'],'0.833300')
        self.assertEqual(rows['Atk01AnimRate[1]']['selectionPath'],'unverified')
        self.assertEqual(rows['DeathAnimName[1]']['selectionPath'],'unverified')
        self.assertEqual(result['decodedPayloadSha256'],digest(payload))
        for row in result['records']:
            self.assertTrue(payload[row['payloadByteOffset']:].startswith(row['rawLine'].encode('ascii')))
        raw=encoded_lineage2_ver111_text(payload)
        self.assertEqual(decode_lineage2_ver111_text(raw),(payload,result['sourceFraming']))
        framing=result['sourceFraming']
        for name in ('header','footer'):
            block=framing[name]
            self.assertEqual(raw[block['offset']:block['offset']+block['bytes']],bytes.fromhex(block['hex']))
        self.assertEqual((framing['text']['bytes'],framing['footer']['decision']),(len(payload),FOOTER_STRIPPED_WITH_MATCHING_CRC))

    def test_a_footer_that_fails_the_loc2_rule_is_kept_as_text_and_named_in_the_source_framing(self):
        payload=b'[MFighter]\nWaitAnimName[1]=wait_1HS_MFighter\n[Later]\n'
        raw=encrypted_lineage2_ver111_body(payload)+struct.pack('<5I',0,8,72,0x01020304,0)
        result=build_animation_families(raw,source={'host':'fixture','path':'system/Warrior.int','sha256':digest(raw)},
                                        section='MFighter',class_defaults=evidence(),class_script_bytes=SCRIPT)
        self.assertEqual((result['sourceFraming']['footer']['decision'],result['sourceFraming']['footer']['reason']),
                         (FOOTER_KEPT_AS_TEXT,FOOTER_CRC_MISMATCH_REASON))
        self.assertEqual((result['decodedPayloadBytes'],result['families'][1]['fields']['WaitAnimName']['value']),(len(payload)+20,'wait_1HS_MFighter'))

    def test_repeated_sections_and_keys_take_the_last_row_and_a_numeric_alias_index_is_rejected(self):
        merged=build(b'[MFighter]\nWaitAnimName[1]=x\n[mfighter]\nWaitAnimName[0]=y')
        self.assertEqual((merged['families'][0]['fields']['WaitAnimName']['value'],merged['families'][1]['fields']['WaitAnimName']['value']),('y','x'))
        repeated=build(b'[MFighter]\nWaitAnimName[1]=x\nwaitanimname[1]=y')
        self.assertEqual(repeated['families'][1]['fields']['waitanimname'],{'key':'waitanimname[1]','value':'y','line':3,'getter':'GetWaitAnimName'})
        with self.assertRaises(FormatError): build(b'[MFighter]\nWaitAnimName[01]=x\nWaitAnimName[1]=y')

    def test_out_of_bounds_index_and_scalar_array_confusion_are_rejected(self):
        for payload in (b'[MFighter]\nWaitAnimName[2]=x', b'[MFighter]\nWaitAnimName=x',
                        b'[MFighter]\nUnknown[4096]=x'):
            with self.subTest(payload=payload), self.assertRaises(FormatError): build(payload)

    def test_unknown_assignment_retained_but_has_no_semantic_alias(self):
        result=build(b'[MFighter]\nUnknown[1]=wait_1HS_MFighter\nWaitAnimName[1]=exact_case')
        self.assertIn('Unknown[1]', result['unverifiedSelectionKeys'])
        self.assertNotIn('Unknown', result['families'][1]['fields'])
        self.assertEqual(result['families'][1]['fields']['WaitAnimName']['value'],'exact_case')

    def test_a_name_with_leading_whitespace_is_refused_as_unresolved(self):
        with self.assertRaisesRegex(FormatError,'leading whitespace is unresolved'): build(b'[MFighter]\nWaitAnimName[1]=  exact_case  ')

    def test_wrong_source_or_class_hash_and_class_enum_mismatch_are_rejected(self):
        raw=encoded_lineage2_ver111_text(b'[MFighter]\nWaitAnimName[1]=x')
        with self.assertRaisesRegex(FormatError,'source hash'):
            build_animation_families(raw,source={'host':'fixture','path':'x','sha256':'0'*64},section='MFighter',class_defaults=evidence(),class_script_bytes=SCRIPT)
        defaults=evidence()
        defaults['sourceScriptSha256']='0'*64
        with self.assertRaisesRegex(FormatError,'script hash'): build(b'[MFighter]\nWaitAnimName[1]=x',defaults=defaults)
        defaults=evidence()
        defaults['enums']['WeaponType']['WT_1HS']=7
        with self.assertRaisesRegex(FormatError,'enum evidence'): build(b'[MFighter]\nWaitAnimName[1]=x',defaults=defaults)

    def test_conflicting_getter_evidence_is_rejected(self):
        scripts=[SCRIPT+b'\nfunction name Other() { return WaitAnimName[int(CurWeaponType)]; }',
                 SCRIPT+b'\nfunction name GetWaitAnimName() { return OtherName; }',
                 SCRIPT.replace(b'WaitAnimName[2];',b'WaitAnimName[3];'),
                 SCRIPT+b'\nvar localized name WaitAnimName[2];']
        for script in scripts:
            with self.subTest(script=script[-60:]), self.assertRaises(FormatError): build(b'[MFighter]\nWaitAnimName[1]=x',script)

    def test_unreviewed_wrapper_encoding_and_section_syntax_fail(self):
        for raw in (b'', encoded_lineage2_ver111_text(b'[MFighter]\nA=x').replace(b'1\x001\x001',b'1\x002\x001',1),
                    encoded_lineage2_ver111_text(b'\xff\xfe[MFighter]'), encoded_lineage2_ver111_text(b'[MFighter]\0')):
            with self.subTest(raw=raw[:28]), self.assertRaises(FormatError): decode_lineage2_ver111_text(raw)
        for payload in (b'[MFighter]\nWaitAnimName[1]=\xe9',b'[MFighter]\nMalformed',b'[Other]\nA=x'):
            with self.subTest(payload=payload), self.assertRaises(FormatError): build(payload)

    def test_other_sections_are_not_recoded_or_mapped(self):
        result=build(b'[Other]\nWord=\xe9\n[MFighter]\nWaitAnimName[1]=x\n[Later]\nUnknown=z')
        self.assertEqual([row['key'] for row in result['records']],['WaitAnimName[1]'])

    def test_reference_resolution_preserves_case_and_reports_bounded_missing_clips(self):
        metadata=build(b'[MFighter]\nWaitAnimName[1]=wait_1HS_MFighter\nAtk01AnimName[1]=atk01_1HS_MFighter\nDeathAnimName[1]=Death_MFighter\nAtk01AnimRate[1]=0.8333')
        before=copy.deepcopy(metadata)
        clips=['wait_1HS_MFighter','Atk01_1HS_MFighter']
        result=resolve_animation_references(metadata,clips)
        self.assertEqual(result['counts'],{'exact':1,'case-only':1,'missing':1,'ambiguous':0,'unsupported-syntax':0})
        self.assertEqual(result['references'][1]['reference'],'atk01_1HS_MFighter')
        self.assertEqual(result['references'][1]['matchingExportedClips'],[{'index':1,'name':'Atk01_1HS_MFighter'}])
        self.assertEqual(metadata,before)
        self.assertEqual(clips,['wait_1HS_MFighter','Atk01_1HS_MFighter'])

    def test_reference_resolution_requires_unique_casefold_match_even_with_exact_candidate(self):
        metadata=build(b'[MFighter]\nWaitAnimName[1]=Wait')
        for clips in (['Wait','Wait'],['Wait','wait']):
            result=resolve_animation_references(metadata,clips)
            self.assertEqual(result['references'][0]['status'],'ambiguous')
            self.assertEqual(len(result['references'][0]['matchingExportedClips']),2)

    def test_reference_resolution_does_not_parse_or_alias_unreviewed_reference_syntax(self):
        metadata=build(b'[MFighter]\nAtk01AnimName[1]=Fighter.Attack\nUnknown[1]=Wait')
        result=resolve_animation_references(metadata,['Wait','Fighter.Attack'])
        self.assertEqual(result['referenceCount'],1)
        self.assertEqual(result['counts']['unsupported-syntax'],1)
        self.assertEqual(result['references'][0]['reference'],'Fighter.Attack')
        self.assertEqual(result['references'][0]['matchingExportedClips'],[])

    def test_reference_resolution_empty_export_reports_missing_and_invalid_names_fail(self):
        metadata=build(b'[MFighter]\nWaitAnimName[1]=Wait')
        self.assertEqual(resolve_animation_references(metadata,[])['counts']['missing'],1)
        for clips in ('Wait',[''],[123]):
            with self.subTest(clips=clips), self.assertRaises(FormatError): resolve_animation_references(metadata,clips)

    @unittest.skipUnless((ROOT/'artifacts/native-parity/research/weapon-attachment/LineageWarrior.int').is_file(), 'Verified staged INT unavailable')
    def test_authoritative_fighter_values_and_direct_getter_coverage(self):
        folder=ROOT/'artifacts/native-parity/research/weapon-attachment'
        raw=(folder/'LineageWarrior.int').read_bytes()
        self.assertEqual(digest(raw),'8d951cbccd010a849f05df827d7065ec5f9372245953e71f3e88344cf8189485')
        defaults=json.loads((folder/'Engine.Pawn/defaults.json').read_bytes())
        script=(folder/'Engine.Pawn/scripts/Engine.Pawn.uc').read_bytes()
        result=build_animation_families(raw,source={'host':'IMPORTA-PC','path':'C:/Lineage2-client/system/LineageWarrior.int','sha256':digest(raw)},section='MFighter',class_defaults=defaults,class_script_bytes=script)
        self.assertEqual(len(result['records']),380)
        self.assertEqual(len(result['baseClassGetters']),62)
        self.assertEqual(len(result['unverifiedSelectionKeys']),137)
        self.assertEqual(result['decodedPayloadBytes'],193494)
        self.assertEqual(result['decodedPayloadSha256'],'a2e5f8e2121d0c32c7e540d04fdac17c725da8c4aac36facccec24586d71b0b9')
        self.assertEqual(result['sourceFraming']['footer']['hex'],'0000000008000000470000003fe71d0900000000')
        codec=folder/'codec-crosscheck/LineageWarrior.decoded.int'
        if codec.is_file(): self.assertEqual(decode_lineage2_ver111_text(raw)[0],codec.read_bytes())
        self.assertEqual(result['families'][1]['fields']['Atk01AnimName']['value'],'Atk01_1HS_MFighter')
        rows={row['key']:row for row in result['records']}
        self.assertEqual(rows['Atk01AnimRate[1]']['value'],'0.8333')
        self.assertEqual(rows['DeathAnimName[1]']['selectionPath'],'unverified')
        self.assertEqual(result,build_animation_families(raw,source=result['source'],section='MFighter',class_defaults=copy.deepcopy(defaults),class_script_bytes=script))


class LocalizationSectionRecordTests(unittest.TestCase):
    def test_sections_and_keys_match_without_case_and_the_last_row_is_effective(self):
        rows=section_records(b'[fmagic]\nSpAtk13AnimName[3]=first\nspatk13animname[3]=last\n','FMagic')
        self.assertEqual(rows[0]['supersededBy'],{'line':3,'payloadByteOffset':rows[1]['payloadByteOffset']})
        self.assertNotIn('supersededBy',rows[1])
        self.assertEqual(rows[1]['value'],'last')

    def test_a_repeated_section_continues_the_first_and_its_later_row_wins(self):
        rows=section_records(b'[FMagic]\nKey=first\nOther=kept\n[Between]\nKey=other\n[FMAGIC]\nKey=last\n','FMagic')
        self.assertEqual([(row['key'],row['value'],row['line']) for row in rows],[('Key','first',2),('Other','kept',3),('Key','last',7)])
        self.assertEqual(rows[0]['supersededBy']['line'],7)

    def test_a_name_ends_at_its_first_space_or_tab(self):
        result=build(b'[MFighter]\nWaitAnimName[1]=walk\t\t\nAtk01AnimName[1]=run    \t\n')
        fields=result['families'][1]['fields']
        self.assertEqual((fields['WaitAnimName']['value'],fields['Atk01AnimName']['value']),('walk','run'))
        rows={row['key']:row['value'] for row in result['records']}
        self.assertEqual(rows,{'WaitAnimName[1]':'walk\t\t','Atk01AnimName[1]':'run    \t'})
        coverage=resolve_animation_references(result,['walk','run'])
        self.assertEqual([reference['reference'] for reference in coverage['references']],['walk','run'])
        self.assertEqual(coverage['counts']['exact'],2)

    def test_an_empty_last_name_row_keeps_the_class_default_and_no_earlier_row_comes_back(self):
        result=build(b'[MFighter]\nWaitAnimName[1]=wait_1HS_MFighter\nWaitAnimName[1]=\n')
        self.assertNotIn('WaitAnimName',result['families'][1]['fields'])
        self.assertEqual(result['records'][0]['supersededBy']['line'],3)
        self.assertEqual(resolve_animation_references(result,['wait_1HS_MFighter'])['referenceCount'],0)

    def test_one_surrounding_quote_pair_is_dropped_and_an_unpaired_quote_is_refused(self):
        self.assertEqual(section_records(b'[FMagic]\nKey="x"\n','FMagic')[0]['value'],'x')
        self.assertEqual(section_records(b'[FMagic]\nKey=""\n','FMagic')[0]['value'],'')
        for payload in (b'[FMagic]\nKey="x\n',b'[FMagic]\nKey=x"\n',b'[FMagic]\nKey="\n'):
            with self.subTest(payload=payload), self.assertRaisesRegex(FormatError,'Unpaired localization value quote on line 2'):
                section_records(payload,'FMagic')

    def test_padded_indexes_and_spaces_around_a_key_are_refused(self):
        for payload in (b'[FMagic]\nName[03]=x\n',b'[FMagic]\n Key=x\n',b'[FMagic]\nKey =x\n'):
            with self.subTest(payload=payload), self.assertRaisesRegex(FormatError,'Unsupported localization assignment on line 2'):
                section_records(payload,'FMagic')

    def test_other_section_headers_follow_the_shared_header_grammar(self):
        self.assertEqual(len(section_records(b'[Engine.Audio]\nA=x\n[FMagic]\nKey=x\n','FMagic')),1)
        with self.assertRaisesRegex(FormatError,'Unsupported localization section header'):
            section_records(b'[Engine[Audio]]\nA=x\n[FMagic]\nKey=x\n','FMagic')


if __name__=='__main__': unittest.main()
