import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from actors.animation_clip_name_matching import CLIP_NAME_CASE_RULE, AnimationClipNameError
from actors.animation_rate_rows import ANIMATION_RATE_ROW_ABSENT_REASON
from actors.character_animation_family_recipe import ANIMATION_RATE_ARRAY_READERS
from actors.npc_animation_families import NpcAnimationFamilyReader
from actors.npc_family_clip_resolution import (FAMILY_CLIP_REFERENCE_STATUSES, clip_names_file_bytes, clip_names_of_file_bytes,
                                               npc_family_clip_resolution)
from native_animation_families import resolve_animation_references
from native_store.canonical_json import canonical_json_bytes
from test_character_animation_family_recipe import encoded_localization
from test_npc_animation_families import synthetic_client_access

SYNTHETIC_GETTERS = {family: {'family': family, 'getter': f'SyntheticPawn::Get{family}', 'address': f'0x0000000{position}'}
                     for position, family in enumerate(('RunAnimName', 'WaitAnimName', 'Atk01AnimName', 'TurnAnimName'), start=1)}
SYNTHETIC_FAMILIES_RECIPE = {'path': 'recipes/actors/synthetic-animation-families.json', 'sha256': 'a' * 64, 'getters': SYNTHETIC_GETTERS,
                             'weaponTypes': ['WT_SYNTHETIC_HAND', 'WT_SYNTHETIC_BLADE'],
                             'rates': {reader['array']: {'array': reader['array']} for reader in ANIMATION_RATE_ARRAY_READERS},
                             'absentRate': {'value': 0, 'readAs': 1, 'reason': ANIMATION_RATE_ROW_ABSENT_REASON}}
SYNTHETIC_LOCALIZATION_TEXT = ('[fox]\r\nWaitAnimName[0]=wait\r\nRunAnimName[0]=run\r\nRunAnimName[1]=run_blade\r\nAtk01AnimName[0]=atk01\r\n'
                               '[kelvin_fox]\r\nAtk01AnimName[0]=kick\r\n')
SYNTHETIC_CLIP_NAMES = ['Wait', 'run', 'run_blade', 'atk01', 'Run_Twin', 'RUN_TWIN']


def served_families(actor_class, localizations=None):
    files = {'system/SyntheticMonster.int': encoded_localization(SYNTHETIC_LOCALIZATION_TEXT)} if localizations is None else localizations
    return NpcAnimationFamilyReader(synthetic_client_access(files), SYNTHETIC_FAMILIES_RECIPE).class_animation(actor_class)['animationFamilies']


def references_by_key(document):
    return {reference['key']: reference for reference in document['clipResolution']['references']}


class NpcFamilyClipResolutionTests(unittest.TestCase):
    def test_an_exact_clip_binds_with_its_weapon_index_line_selection_path_and_clip_index(self):
        document = npc_family_clip_resolution(served_families('SyntheticMonster.fox'), SYNTHETIC_FAMILIES_RECIPE, SYNTHETIC_CLIP_NAMES)
        names = sorted(SYNTHETIC_CLIP_NAMES)
        self.assertEqual(references_by_key(document)['RunAnimName[1]'], {
            'key': 'RunAnimName[1]', 'reference': 'run_blade', 'line': 4, 'selectionPath': 'SyntheticPawn::GetRunAnimName 0x00000001',
            'status': 'exact', 'matchingExportedClips': [{'index': names.index('run_blade'), 'name': 'run_blade'}]})

    def test_references_follow_the_recipe_family_order_then_the_weapon_index(self):
        document = npc_family_clip_resolution(served_families('SyntheticMonster.fox'), SYNTHETIC_FAMILIES_RECIPE, SYNTHETIC_CLIP_NAMES)
        self.assertEqual([reference['key'] for reference in document['clipResolution']['references']],
                         ['RunAnimName[0]', 'RunAnimName[1]', 'WaitAnimName[0]', 'Atk01AnimName[0]'])

    def test_a_case_only_clip_binds_by_ascii_fold_and_a_kelvin_sign_clip_does_not_match_k(self):
        document = npc_family_clip_resolution(served_families('SyntheticMonster.fox'), SYNTHETIC_FAMILIES_RECIPE, SYNTHETIC_CLIP_NAMES)
        self.assertEqual((references_by_key(document)['WaitAnimName[0]']['status'], references_by_key(document)['WaitAnimName[0]']['matchingExportedClips']),
                         ('case-only', [{'index': sorted(SYNTHETIC_CLIP_NAMES).index('Wait'), 'name': 'Wait'}]))
        kelvin = npc_family_clip_resolution(served_families('SyntheticMonster.kelvin_fox'), SYNTHETIC_FAMILIES_RECIPE, ['\u212aick'])
        self.assertEqual(references_by_key(kelvin)['Atk01AnimName[0]']['status'], 'missing')

    def test_two_ascii_case_variants_are_ambiguous_with_both_clips(self):
        families = {'source': None, 'section': 'twin', 'families': {'RunAnimName': [{'index': 0, 'value': 'run_twin', 'line': 7}]}, 'gaps': []}
        reference = references_by_key(npc_family_clip_resolution(families, SYNTHETIC_FAMILIES_RECIPE, SYNTHETIC_CLIP_NAMES))['RunAnimName[0]']
        names = sorted(SYNTHETIC_CLIP_NAMES)
        self.assertEqual((reference['status'], reference['matchingExportedClips']),
                         ('ambiguous', [{'index': names.index('RUN_TWIN'), 'name': 'RUN_TWIN'}, {'index': names.index('Run_Twin'), 'name': 'Run_Twin'}]))

    def test_one_absent_clip_is_missing_for_its_slot_only(self):
        clip_names = [name for name in SYNTHETIC_CLIP_NAMES if name != 'run_blade']
        document = npc_family_clip_resolution(served_families('SyntheticMonster.fox'), SYNTHETIC_FAMILIES_RECIPE, clip_names)
        self.assertEqual({key: reference['status'] for key, reference in references_by_key(document).items()},
                         {'RunAnimName[0]': 'exact', 'RunAnimName[1]': 'missing', 'WaitAnimName[0]': 'case-only', 'Atk01AnimName[0]': 'exact'})
        self.assertEqual(references_by_key(document)['RunAnimName[1]']['matchingExportedClips'], [])

    def test_a_key_absent_family_a_missing_section_and_an_absent_localization_serve_no_references(self):
        key_absent = npc_family_clip_resolution(served_families('SyntheticMonster.fox'), SYNTHETIC_FAMILIES_RECIPE, SYNTHETIC_CLIP_NAMES)
        self.assertFalse([key for key in references_by_key(key_absent) if key.startswith('TurnAnimName')])
        for label, families in (('section missing', served_families('SyntheticMonster.no_such_section')),
                                ('localization absent', served_families('SyntheticMonster.fox', {}))):
            with self.subTest(label=label):
                document = npc_family_clip_resolution(families, SYNTHETIC_FAMILIES_RECIPE, SYNTHETIC_CLIP_NAMES)
                self.assertEqual((document['clipResolution']['references'], document['clipResolution']['referenceCount']), ([], 0))

    def test_a_value_that_is_not_a_plain_name_is_unsupported_syntax(self):
        families = {'source': None, 'section': 'dotted', 'families': {'RunAnimName': [{'index': 0, 'value': 'SyntheticPackage.run', 'line': 2}]}, 'gaps': []}
        reference = references_by_key(npc_family_clip_resolution(families, SYNTHETIC_FAMILIES_RECIPE, SYNTHETIC_CLIP_NAMES))['RunAnimName[0]']
        self.assertEqual((reference['status'], reference['matchingExportedClips']), ('unsupported-syntax', []))

    def test_the_document_serves_schema_section_weapon_types_and_a_counted_clip_resolution(self):
        document = npc_family_clip_resolution(served_families('SyntheticMonster.fox'), SYNTHETIC_FAMILIES_RECIPE, SYNTHETIC_CLIP_NAMES)
        self.assertEqual(list(document), ['schemaVersion', 'section', 'weaponTypes', 'clipResolution'])
        self.assertEqual((document['schemaVersion'], document['section'], document['weaponTypes']),
                         (1, 'fox', {'WT_SYNTHETIC_HAND': 0, 'WT_SYNTHETIC_BLADE': 1}))
        resolution = document['clipResolution']
        self.assertEqual((resolution['schemaVersion'], resolution['clipCount'], resolution['referenceCount'], resolution['policy']),
                         (1, len(SYNTHETIC_CLIP_NAMES), 4, CLIP_NAME_CASE_RULE))
        self.assertEqual(resolution['counts'], {'exact': 3, 'case-only': 1, 'missing': 0, 'ambiguous': 0, 'unsupported-syntax': 0})
        self.assertEqual(tuple(resolution['counts']), FAMILY_CLIP_REFERENCE_STATUSES)

    def test_the_document_keys_do_not_drift_from_the_player_route_clip_resolution(self):
        records = [{'key': 'RunAnimName[0]', 'arrayName': 'RunAnimName', 'index': 0, 'value': 'run', 'line': 3,
                    'declaration': {'name': 'RunAnimName', 'type': 'name', 'length': 2}, 'selectionPath': 'base-class-direct-getter'}]
        player = resolve_animation_references({'records': records}, SYNTHETIC_CLIP_NAMES)
        npc = npc_family_clip_resolution(served_families('SyntheticMonster.fox'), SYNTHETIC_FAMILIES_RECIPE, SYNTHETIC_CLIP_NAMES)['clipResolution']
        self.assertEqual(list(npc), list(player))
        self.assertEqual(list(npc['counts']), list(player['counts']))
        self.assertEqual({tuple(reference) for reference in npc['references']}, {tuple(reference) for reference in player['references']})
        self.assertEqual({tuple(match) for reference in npc['references'] for match in reference['matchingExportedClips']},
                         {tuple(match) for reference in player['references'] for match in reference['matchingExportedClips']})

    def test_the_document_bytes_do_not_depend_on_family_or_clip_insertion_order(self):
        families = served_families('SyntheticMonster.fox')
        reversed_families = {**families, 'families': dict(reversed(list(families['families'].items())))}
        first = npc_family_clip_resolution(families, SYNTHETIC_FAMILIES_RECIPE, SYNTHETIC_CLIP_NAMES)
        second = npc_family_clip_resolution(reversed_families, SYNTHETIC_FAMILIES_RECIPE, list(reversed(SYNTHETIC_CLIP_NAMES)))
        self.assertEqual(canonical_json_bytes(first), canonical_json_bytes(second))


class ClipNamesFileTests(unittest.TestCase):
    def test_the_file_holds_the_sorted_unique_clip_names_and_may_be_empty(self):
        self.assertEqual(json.loads(clip_names_file_bytes(['run', 'Wait', 'run'])), ['Wait', 'run'])
        self.assertEqual(clip_names_of_file_bytes(clip_names_file_bytes(['run', 'Wait'])), ['Wait', 'run'])
        self.assertEqual(clip_names_of_file_bytes(clip_names_file_bytes([])), [])

    def test_a_file_that_is_not_a_sorted_unique_name_list_is_refused(self):
        for payload in (b'not json', b'{"run": 1}', b'["run", "Wait"]', b'["run", "run"]', b'["run", ""]', b'[7]'):
            with self.subTest(payload=payload), self.assertRaises(AnimationClipNameError):
                clip_names_of_file_bytes(payload)


if __name__ == '__main__':
    unittest.main()
