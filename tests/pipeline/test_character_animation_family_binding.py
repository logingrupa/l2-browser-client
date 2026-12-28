import functools
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from actors.character_animation_family_recipe import read_character_animation_families
from actors.character_localization_sections import CharacterLocalizationSourceError, LocalizationSectionRefusals
from actors.character_requests import CLASS_TEMPLATE_MAPPING_UNDECODED_REASON, CharacterRequestError, build_character_request
from native_animation_families import section_records
from native_assets_lib.sha256_identity import sha256_hex_digest
from native_store.gap_rows import is_listed_reason, load_gap_reason_patterns
from reference_client_guard import REFERENCE_CLIENT_LOCK_PATH, read_reference_client_lock, require_reference_client
from test_character_animation_family_recipe import encoded_localization
from test_character_requests import (REFERENCE_CLIENT, accepting_localization_sections, character_sources, class_definitions, joined_actor_class,
                                     joined_class_reader, synthetic_animation_families, synthetic_chargrp_row)

FACE_CLASS_PROPERTIES = {'HeadBone': 'Bip01_head', 'Mesh': {'class': 'SkeletalMesh', 'object': 'Fighter.Face_m000_f'}}
MALFORMED_ASSIGNMENT_REFUSAL = 'Unsupported localization assignment on line 5'
SYNTHETIC_LOCALIZATION_TEXT = ('[FMagic]\r\nSpAtk13AnimName[3]=atkWait_Dual_FMagic\r\nSpAtk13AnimName[3]=Atk02_Dual_FMagic\r\n'
                               '[Malformed]\r\nSpAtk13AnimName[03]=Atk02_Dual_Malformed\r\n')
FEMALE_MYSTIC_REPEATED_KEY = 'SpAtk13AnimName[3]'


@functools.cache
def committed_reference_client_lock():
    return read_reference_client_lock(REFERENCE_CLIENT_LOCK_PATH)


def locked_reference_client_origin():
    document = committed_reference_client_lock().document
    return {'host': document['referenceHost'], 'root': document['referenceRoot']}


def generated_with_committed_families(class_reference, animation_families=None, localization_section_refusal=accepting_localization_sections):
    row = synthetic_chargrp_row()
    actor_class = {**joined_actor_class(FACE_CLASS_PROPERTIES), 'class': class_reference}
    engine_package_sha256 = committed_reference_client_lock().record('system/Engine.u')['importaSha256']
    reader = class_definitions({class_reference: {'properties': FACE_CLASS_PROPERTIES, 'nativeSuperClass': None},
                                'Engine.Pawn': {'source': {'packageSha256': engine_package_sha256}}})
    sources = character_sources([row], read_class_definition=reader, animation_families=animation_families or read_character_animation_families(ROOT),
                                reference_client_origin=locked_reference_client_origin(), localization_section_refusal=localization_section_refusal)
    return build_character_request(row, 0, actor_class, sources)


def refusing_section(refused_section, refusal):
    return lambda section: refusal if section == refused_section else None


class CharacterAnimationFamilyBindingTests(unittest.TestCase):
    def test_the_male_fighter_request_carries_the_binding_pinned_by_the_hand_written_recipe(self):
        pinned = json.loads((ROOT / 'recipes' / 'native-mfighter.json').read_bytes())[0]['animationFamilyBinding']
        generated = generated_with_committed_families('LineageWarrior.MFighter')
        self.assertEqual(generated['request']['animationFamilyBinding'], pinned)
        self.assertNotIn('animationFamilyBinding', [gap['field'] for gap in generated['gaps']])

    def test_every_recipe_class_whose_section_the_converter_reads_binds_its_own_section_of_its_package_localization(self):
        families = read_character_animation_families(ROOT)
        self.assertEqual(len(families['byClass']), 14)
        for class_reference, family in families['byClass'].items():
            with self.subTest(class_reference=class_reference):
                binding = generated_with_committed_families(class_reference, families)['request']['animationFamilyBinding']
                self.assertEqual((binding['file'], binding['section'], binding['class']),
                                 (f'system/{class_reference.split(".")[0]}.int', family['section'], 'Engine.Pawn'))

    def test_a_section_the_converter_reader_refuses_names_the_refusal_binds_nothing_and_still_requests_the_model(self):
        generated = generated_with_committed_families('LineageWarrior.FMagic', localization_section_refusal=refusing_section('FMagic', MALFORMED_ASSIGNMENT_REFUSAL))
        reason = 'converter-refused:' + MALFORMED_ASSIGNMENT_REFUSAL
        self.assertIsNone(generated['request']['animationFamilyBinding'])
        self.assertIn({'field': 'animationFamilyBinding', 'reason': reason}, generated['gaps'])
        self.assertTrue(is_listed_reason(reason, load_gap_reason_patterns()))
        self.assertTrue(generated['request']['parts'])

    def test_a_class_without_a_family_source_or_without_a_class_names_the_gap_and_binds_nothing(self):
        row = synthetic_chargrp_row()
        actor_class = joined_actor_class(FACE_CLASS_PROPERTIES)
        unsourced = build_character_request(row, 0, actor_class, character_sources([row], read_class_definition=joined_class_reader(actor_class)))
        classless = build_character_request(row, 0, None, character_sources([row]))
        for generated, reason in ((unsourced, 'actor-default-unresolved:animationFamilies'), (classless, CLASS_TEMPLATE_MAPPING_UNDECODED_REASON)):
            with self.subTest(reason=reason):
                self.assertIsNone(generated['request']['animationFamilyBinding'])
                self.assertIn({'field': 'animationFamilyBinding', 'reason': reason}, generated['gaps'])
                self.assertTrue(is_listed_reason(reason, load_gap_reason_patterns()))

    def test_a_class_outside_the_recipe_localization_package_is_refused(self):
        with self.assertRaisesRegex(CharacterRequestError, 'not the OtherPackage.SyntheticFighter localization system/OtherPackage.int'):
            generated_with_committed_families('OtherPackage.SyntheticFighter', synthetic_animation_families('OtherPackage.SyntheticFighter'))


class SyntheticLocalizationClient:
    def __init__(self, root):
        self.root, self.read_paths = Path(root), []

    def require_equal_file(self, relative_path):
        self.read_paths.append(relative_path)
        return self.root / relative_path


class LocalizationSectionRefusalTests(unittest.TestCase):
    def setUp(self):
        self.temporary_folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary_folder.cleanup)
        self.client = SyntheticLocalizationClient(self.temporary_folder.name)
        encoded = encoded_localization(SYNTHETIC_LOCALIZATION_TEXT)
        (self.client.root / 'system').mkdir()
        (self.client.root / 'system' / 'lineagewarrior.int').write_bytes(encoded)
        self.source = {'path': 'system/lineagewarrior.int', 'sha256': sha256_hex_digest(encoded)}

    def test_the_shared_reader_accepts_a_repeated_key_and_its_refusal_of_a_malformed_section_is_returned(self):
        refusals = LocalizationSectionRefusals(self.client, self.source)
        self.assertIsNone(refusals('FMagic'))
        self.assertEqual(refusals('Malformed'), MALFORMED_ASSIGNMENT_REFUSAL)
        self.assertEqual(refusals('Missing'), 'Missing or empty localization section: Missing')
        self.assertEqual(self.client.read_paths, ['system/lineagewarrior.int'])
        rows = section_records(refusals.decoded_localization(), 'FMagic')
        self.assertEqual([(row['value'], row.get('supersededBy', {}).get('line')) for row in rows],
                         [('atkWait_Dual_FMagic', 3), ('Atk02_Dual_FMagic', None)])

    def test_a_localization_other_than_the_recipe_pin_is_refused(self):
        refusals = LocalizationSectionRefusals(self.client, {**self.source, 'sha256': '0' * 64})
        with self.assertRaisesRegex(CharacterLocalizationSourceError, 'differs from the sha256 the animation family recipe pins'):
            refusals('FMagic')


class ReferenceClientLocalizationSectionTests(unittest.TestCase):
    def setUp(self):
        if not (REFERENCE_CLIENT / 'system' / 'LineageWarrior.int').is_file():
            self.skipTest('E:/Lineage2-client is absent; the section check needs the lock-equal localization')

    def test_no_section_is_refused_and_the_female_mystic_binds_the_last_of_its_two_rows(self):
        families = read_character_animation_families(ROOT)
        refusals = LocalizationSectionRefusals(require_reference_client(REFERENCE_CLIENT), families['source'])
        refused = {class_reference: refusals(family['section']) for class_reference, family in families['byClass'].items() if refusals(family['section'])}
        self.assertEqual(refused, {})
        rows = [row for row in section_records(refusals.decoded_localization(), 'FMagic') if row['key'] == FEMALE_MYSTIC_REPEATED_KEY]
        self.assertEqual([(row['line'], 28 + row['payloadByteOffset'], row['value']) for row in rows],
                         [(1449, 48332, 'atkWait_Dual_FMagic'), (1450, 48372, 'Atk02_Dual_FMagic')])
        self.assertEqual(rows[0]['supersededBy'], {'line': 1450, 'payloadByteOffset': 48344})
        self.assertNotIn('supersededBy', rows[1])
        pinned = json.loads((ROOT / 'recipes' / 'native-fmagic.json').read_bytes())[0]['animationFamilyBinding']
        generated = generated_with_committed_families('LineageWarrior.FMagic', families, refusals)
        self.assertEqual(generated['request']['animationFamilyBinding'], pinned)
        self.assertNotIn('animationFamilyBinding', [gap['field'] for gap in generated['gaps']])


if __name__ == '__main__':
    unittest.main()
