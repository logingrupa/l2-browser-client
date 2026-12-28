from pathlib import Path
import hashlib
import sys
from types import SimpleNamespace
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from actors.character_animation_family_recipe import WAIT_POSE_FAMILY_READERS, read_character_animation_families
from actors.npc_animation_families import (ANIMATION_FAMILY_KEY_ABSENT_REASON, ANIMATION_FAMILY_LOCALIZATION_ABSENT_REASON,
                                           ANIMATION_FAMILY_ROW_EMPTY_REASON, ANIMATION_FAMILY_ROW_PAST_WEAPON_TYPES_REASON,
                                           ANIMATION_FAMILY_ROW_WITHOUT_INDEX_REASON, ANIMATION_FAMILY_SECTION_MISSING_REASON,
                                           ANIMATION_FAMILY_SECTION_REFUSED_REASON_PREFIX,
                                           SECTION_ROW_OUTSIDE_FAMILY_RECIPE_REASON, NpcAnimationFamilyError, NpcAnimationFamilyReader,
                                           class_localization_input_paths)
from native_catalog.lineage2_ver111_text import (FOOTER_CRC_MISMATCH_REASON, FOOTER_KEPT_AS_TEXT, FOOTER_STRIPPED_WITH_MATCHING_CRC,
                                                 decode_lineage2_ver111_text)
from reference_client_guard import require_reference_client
from test_character_animation_family_recipe import encoded_localization

CONVERSION_CLIENT_ROOT = Path('E:/Lineage2-client')
CHAIR_AND_DEATH_STAND_FAMILIES = [reader['family'] for reader in WAIT_POSE_FAMILY_READERS]
SYNTHETIC_FAMILIES = ['RunAnimName', 'WaitAnimName', *CHAIR_AND_DEATH_STAND_FAMILIES]
SYNTHETIC_RECIPE = {'path': 'recipes/actors/character-animation-families.json', 'sha256': 'a' * 64,
                    'getters': {family: {} for family in SYNTHETIC_FAMILIES}, 'weaponTypes': ['WT_HAND', 'WT_1HS', 'WT_THROW']}
SYNTHETIC_MONSTER_TEXT = ('[fox]\r\nWaitAnimName[0]=wait\t\t\r\nRunAnimName[0]=run    \t\r\nwaitanimname[0]=wait_last\r\n'
                          'RunAnimName[1]=run_1HS\r\nRunAnimName[9]=run_far\r\nSpAtk01AnimName[0]=spatk\r\n'
                          '[chair_fox]\r\nWaitAnimName[0]=wait\r\nChairWaitAnimName[1]=ChairWait_fox\r\n'
                          '[broken_fox]\r\nWaitAnimName[0]=wait\r\nnot an assignment\r\n'
                          '[bare_fox]\r\nWaitAnimName=wait\r\nRunAnimName[0]=\r\nRunRate=1\r\n')
PINNED_CLASS_LOCALIZATIONS = ('system/LineageMonster.int', 'system/LineageNpc.int', 'system/lineagemonster2.int', 'system/lineagenpc2.int')
STRIPPED_FOOTER_CLASS_LOCALIZATIONS = (*PINNED_CLASS_LOCALIZATIONS, 'system/LineageMonster3.int')
CRC_MISMATCH_CLASS_LOCALIZATION = 'system/LineageNpc_Improved_01.int'


def synthetic_client_access(files):
    sha256_by_path = {path.casefold(): hashlib.sha256(data).hexdigest() for path, data in files.items()}
    data_by_path = {path.casefold(): data for path, data in files.items()}
    lock = SimpleNamespace(record=lambda relative_path: ({'class': 'equal', 'eSha256': sha256_by_path[relative_path.casefold()]}
                                                         if relative_path.casefold() in sha256_by_path else None))
    return SimpleNamespace(lock=lock, require_equal_file_with_sha256=lambda relative_path: (
        SimpleNamespace(read_bytes=lambda: data_by_path[relative_path.casefold()]), sha256_by_path[relative_path.casefold()]))


def real_client_pins_reason():
    if not CONVERSION_CLIENT_ROOT.is_dir():
        return 'the conversion client E:/Lineage2-client is absent'
    lock = require_reference_client(CONVERSION_CLIENT_ROOT).lock
    if any(lock.record(path) is None or lock.record(path)['class'] != 'equal' for path in (*STRIPPED_FOOTER_CLASS_LOCALIZATIONS, CRC_MISMATCH_CLASS_LOCALIZATION)):
        return 'the NPC class localizations are not lock-equal in the reference client lock'
    return None


class SyntheticNpcAnimationFamilyTests(unittest.TestCase):
    def setUp(self):
        self.reader = NpcAnimationFamilyReader(synthetic_client_access({'system/LineageMonster.int': encoded_localization(SYNTHETIC_MONSTER_TEXT)}),
                                               SYNTHETIC_RECIPE)

    def test_a_class_takes_each_family_by_weapon_type_from_its_section_with_the_name_token_and_line(self):
        served = self.reader.class_animation_families('LineageMonster.fox')
        self.assertEqual(served['section'], 'fox')
        self.assertEqual(served['source']['path'], 'system/LineageMonster.int')
        self.assertEqual(served['families']['RunAnimName'], [{'index': 0, 'value': 'run', 'line': 3}, {'index': 1, 'value': 'run_1HS', 'line': 5}])

    def test_a_key_repeated_ignoring_case_takes_the_last_row(self):
        self.assertEqual(self.reader.class_animation_families('LineageMonster.fox')['families']['WaitAnimName'],
                         [{'index': 0, 'value': 'wait_last', 'line': 4}])

    def test_a_family_without_a_row_is_a_named_gap_and_never_takes_another_family_or_class(self):
        served = self.reader.class_animation_families('LineageMonster.fox')
        self.assertEqual(served['gaps'], [{'family': family, 'reason': ANIMATION_FAMILY_KEY_ABSENT_REASON} for family in CHAIR_AND_DEATH_STAND_FAMILIES])
        self.assertEqual(set(served['families']), {'RunAnimName', 'WaitAnimName'})

    def test_a_chair_family_row_is_served_where_the_class_has_one(self):
        served = self.reader.class_animation_families('LineageMonster.chair_fox')
        self.assertEqual(served['families']['ChairWaitAnimName'], [{'index': 1, 'value': 'ChairWait_fox', 'line': 10}])
        self.assertEqual([gap['family'] for gap in served['gaps']], ['RunAnimName', 'ChairStandAnimName', 'DeathStandAnimName'])

    def test_a_row_past_the_weapon_types_and_a_row_outside_the_recipe_are_named_unread_with_their_reasons(self):
        self.assertEqual(self.reader.class_animation_families('LineageMonster.fox')['unreadRows'],
                         [{'key': 'RunAnimName[9]', 'line': 6, 'reason': ANIMATION_FAMILY_ROW_PAST_WEAPON_TYPES_REASON},
                          {'key': 'SpAtk01AnimName[0]', 'line': 7, 'reason': SECTION_ROW_OUTSIDE_FAMILY_RECIPE_REASON}])

    def test_a_family_row_without_an_index_or_with_an_empty_value_is_named_unread_and_its_family_stays_a_gap(self):
        served = self.reader.class_animation_families('LineageMonster.bare_fox')
        self.assertEqual(served['unreadRows'], [{'key': 'WaitAnimName', 'line': 15, 'reason': ANIMATION_FAMILY_ROW_WITHOUT_INDEX_REASON},
                                                {'key': 'RunAnimName[0]', 'line': 16, 'reason': ANIMATION_FAMILY_ROW_EMPTY_REASON},
                                                {'key': 'RunRate', 'line': 17, 'reason': SECTION_ROW_OUTSIDE_FAMILY_RECIPE_REASON}])
        self.assertEqual((served['families'], {gap['family'] for gap in served['gaps']}), ({}, set(SYNTHETIC_FAMILIES)))

    def test_a_class_without_a_section_gets_the_section_gap_for_every_family(self):
        served = self.reader.class_animation_families('LineageMonster.no_such_class')
        self.assertEqual((served['families'], served['gaps']),
                         ({}, [{'family': family, 'reason': ANIMATION_FAMILY_SECTION_MISSING_REASON} for family in SYNTHETIC_FAMILIES]))

    def test_a_section_with_an_unsupported_line_is_refused_per_class(self):
        served = self.reader.class_animation_families('LineageMonster.broken_fox')
        self.assertEqual({gap['reason'] for gap in served['gaps']}, {ANIMATION_FAMILY_SECTION_REFUSED_REASON_PREFIX + 'Unsupported localization assignment on line 13'})
        self.assertEqual(self.reader.class_animation_families('LineageMonster.fox')['families']['RunAnimName'][0]['value'], 'run')

    def test_a_package_without_a_localization_in_the_lock_gets_the_localization_gap(self):
        served = self.reader.class_animation_families('LineageDeco.flag_a')
        self.assertIsNone(served['source'])
        self.assertEqual({gap['reason'] for gap in served['gaps']}, {ANIMATION_FAMILY_LOCALIZATION_ABSENT_REASON})

    def test_each_localization_is_read_once_and_listed_as_a_source(self):
        for actor_class in ('LineageMonster.fox', 'lineagemonster.chair_fox', 'LineageDeco.flag_a'):
            self.reader.class_animation_families(actor_class)
        encoded = encoded_localization(SYNTHETIC_MONSTER_TEXT)
        self.assertEqual(self.reader.read_localization_sources(),
                         [{'path': 'system/LineageMonster.int', 'bytes': len(encoded), 'sha256': hashlib.sha256(encoded).hexdigest(),
                           'footer': decode_lineage2_ver111_text(encoded)[1]['footer']}])

    def test_the_input_paths_name_each_lock_present_class_localization_once(self):
        access = synthetic_client_access({'system/LineageMonster.int': b'x'})
        self.assertEqual(class_localization_input_paths(access, ['LineageMonster.fox', 'lineagemonster.ant', 'LineageDeco.flag_a']),
                         {'system/LineageMonster.int'})

    def test_a_localization_whose_bytes_differ_from_the_lock_is_refused(self):
        access = synthetic_client_access({'system/LineageMonster.int': encoded_localization(SYNTHETIC_MONSTER_TEXT)})
        access.require_equal_file_with_sha256 = lambda relative_path: (SimpleNamespace(read_bytes=lambda: b'other'), 'b' * 64)
        with self.assertRaisesRegex(NpcAnimationFamilyError, 'differs from the sha256 the reference client lock records'):
            NpcAnimationFamilyReader(access, SYNTHETIC_RECIPE).class_animation_families('LineageMonster.fox')


@unittest.skipIf(real_client_pins_reason(), real_client_pins_reason() or '')
class ServedNpcClassAnimationFamilyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        committed = read_character_animation_families(ROOT)
        families = list(dict.fromkeys([*committed['getters'], *CHAIR_AND_DEATH_STAND_FAMILIES]))
        cls.reader = NpcAnimationFamilyReader(require_reference_client(CONVERSION_CLIENT_ROOT),
                                              {**committed, 'getters': {family: {} for family in families}})

    def families_of(self, actor_class):
        return self.reader.class_animation_families(actor_class)

    def footer_of(self, relative_path):
        path, _ = self.reader.client_access.require_equal_file_with_sha256(relative_path)
        return decode_lineage2_ver111_text(path.read_bytes())[1]['footer']

    def test_each_npc_class_localization_strips_its_footer_through_the_shared_decoder(self):
        for relative_path in STRIPPED_FOOTER_CLASS_LOCALIZATIONS:
            with self.subTest(file=relative_path):
                footer = self.footer_of(relative_path)
                self.assertEqual((footer['decision'], footer['storedCrc32Hex']), (FOOTER_STRIPPED_WITH_MATCHING_CRC, footer['computedCrc32Hex']))

    def test_the_improved_npc_localization_keeps_the_lineage_npc_crc_footer_as_text(self):
        footer = self.footer_of(CRC_MISMATCH_CLASS_LOCALIZATION)
        self.assertEqual((footer['decision'], footer['reason'], footer['storedCrc32Hex'], footer['computedCrc32Hex']),
                         (FOOTER_KEPT_AS_TEXT, FOOTER_CRC_MISMATCH_REASON, '167d0ee0', 'fe227a89'))

    def served_source_footer(self, actor_class, relative_path):
        self.families_of(actor_class)
        return next(source['footer'] for source in self.reader.read_localization_sources() if source['path'].casefold() == relative_path.casefold())

    def test_the_served_sources_record_the_kept_crc_mismatch_footer_and_the_footer_joining_a_last_line(self):
        improved = self.served_source_footer('LineageNpc_Improved_01.a_teleporter_FHuman', CRC_MISMATCH_CLASS_LOCALIZATION)
        self.assertEqual((improved['decision'], improved['reason'], improved['storedCrc32Hex'], improved['computedCrc32Hex'],
                          improved['nativeFooterTextJoinsLastLine']), (FOOTER_KEPT_AS_TEXT, FOOTER_CRC_MISMATCH_REASON, '167d0ee0', 'fe227a89', False))
        monster2 = self.served_source_footer('LineageMonster2.anakim', 'system/lineagemonster2.int')
        self.assertEqual((monster2['decision'], monster2['nativeFooterTextJoinsLastLine']), (FOOTER_STRIPPED_WITH_MATCHING_CRC, True))

    def test_a_lineage_monster3_class_reads_its_section_of_lineage_monster3_int(self):
        served = self.families_of('LineageMonster3.valakas_f')
        self.assertEqual(served['source'], {'path': 'system/LineageMonster3.int',
                                            'sha256': '04c4aa4e0a6620cfb66d9d8c2a75a1b2cdc73012488e0c3de25f126d2a9c0c0e'})
        self.assertEqual(served['families']['RunAnimName'][0], {'index': 0, 'value': 'Run', 'line': 2379})
        self.assertIn({'key': 'NpcSocialAnimName[2]', 'line': 2413, 'reason': SECTION_ROW_OUTSIDE_FAMILY_RECIPE_REASON}, served['unreadRows'])

    def test_an_improved_npc_class_reads_its_section_and_the_section_holding_the_kept_footer_is_refused(self):
        served = self.families_of('LineageNpc_Improved_01.a_teleporter_FHuman')
        self.assertEqual(served['families']['RunAnimName'][0], {'index': 0, 'value': 'run_hand', 'line': 333})
        refused = self.families_of('LineageNpc_Improved_01.e_elmore_guard_MHuman')
        self.assertEqual({gap['reason'] for gap in refused['gaps']},
                         {ANIMATION_FAMILY_SECTION_REFUSED_REASON_PREFIX + 'Non-ASCII selected animation section; encoding unreviewed'})

    def assert_chair_and_death_stand_gaps(self, served):
        self.assertTrue({gap['family'] for gap in served['gaps']} >= set(CHAIR_AND_DEATH_STAND_FAMILIES))
        self.assertTrue(set(served['families']).isdisjoint(CHAIR_AND_DEATH_STAND_FAMILIES))

    def test_a_lineage_monster_class_reads_its_section_of_lineage_monster_int(self):
        served = self.families_of('LineageMonster.ant')
        self.assertEqual(served['source'], {'path': 'system/LineageMonster.int',
                                            'sha256': '2f026530e5b7f3d6ba43bbc208252cc665c965cec4d16a1a84d11e48192eb432'})
        self.assertEqual((served['families']['WaitAnimName'], served['families']['RunAnimName']),
                         ([{'index': 0, 'value': 'wait', 'line': 7172}], [{'index': 0, 'value': 'run', 'line': 7171}]))
        self.assert_chair_and_death_stand_gaps(served)

    def test_a_lineage_npc_class_takes_the_last_row_of_its_repeated_cast_mid_key(self):
        served = self.families_of('LineageNPC.a_common_peopleA_FHuman')
        self.assertEqual(served['source']['sha256'], '4b00c3462fa724ecd6d3eb7a6fa5ea5aaae651da4aab5b029b985bb12a2093b9')
        self.assertEqual(served['families']['CastMidAnimName'], [{'index': 0, 'value': 'atkwait_1HS', 'line': 405}])
        self.assertEqual(served['families']['RunAnimName'],
                         [{'index': 0, 'value': 'run_Hand', 'line': 376}, {'index': 1, 'value': 'run_1HS', 'line': 393}])
        self.assert_chair_and_death_stand_gaps(served)

    def test_a_lineage_monster2_class_reads_its_section_of_lineage_monster2_int(self):
        served = self.families_of('LineageMonster2.anakim')
        self.assertEqual(served['source']['sha256'], 'e012c859d1ef01aab1aadbe7c35af06b09f5c51d14cd58b50e9d01e6ea8c6377')
        self.assertEqual((served['families']['WaitAnimName'], served['families']['RunAnimName']),
                         ([{'index': 0, 'value': 'wait', 'line': 4}], [{'index': 0, 'value': 'run', 'line': 3}]))
        self.assert_chair_and_death_stand_gaps(served)

    def test_a_lineage_npc2_class_reads_its_section_and_names_its_missing_attack_family(self):
        served = self.families_of('LineageNPC2.a_child_people_Fhuman')
        self.assertEqual(served['source']['sha256'], '079fea46921b9521baf398116f2fa91b62c0f9503f542c39f6e4dfeecb01bd63')
        self.assertEqual(served['families']['WaitAnimName'], [{'index': 0, 'value': 'wait_Hand', 'line': 2}])
        self.assertIn({'family': 'Atk01AnimName', 'reason': ANIMATION_FAMILY_KEY_ABSENT_REASON}, served['gaps'])
        self.assert_chair_and_death_stand_gaps(served)

    def test_a_lineage_deco_class_has_no_localization_and_every_family_is_a_gap(self):
        served = self.families_of('LineageDeco.flag_a')
        self.assertEqual((served['source'], served['families']), (None, {}))
        self.assertEqual({gap['reason'] for gap in served['gaps']}, {ANIMATION_FAMILY_LOCALIZATION_ABSENT_REASON})

    def test_a_lineage_npc_class_without_a_section_gets_the_section_gap(self):
        served = self.families_of('LineageNPC.core')
        self.assertEqual((served['families'], {gap['reason'] for gap in served['gaps']}), ({}, {ANIMATION_FAMILY_SECTION_MISSING_REASON}))

    def test_a_death_wait_row_past_the_weapon_types_is_named_unread(self):
        self.assertIn({'key': 'DeathWaitAnimName[41]', 'line': 2233, 'reason': ANIMATION_FAMILY_ROW_PAST_WEAPON_TYPES_REASON},
                      self.families_of('LineageNPC.a_sanctuary_master_MHuman')['unreadRows'])

    def test_a_special_attack_and_a_social_row_outside_the_recipe_are_named_unread(self):
        unread_rows = self.families_of('LineageMonster.angel')['unreadRows']
        self.assertIn({'key': 'SpAtk01AnimName[0]', 'line': 18120, 'reason': SECTION_ROW_OUTSIDE_FAMILY_RECIPE_REASON}, unread_rows)
        self.assertIn({'key': 'NpcSocialAnimName[0]', 'line': 7188, 'reason': SECTION_ROW_OUTSIDE_FAMILY_RECIPE_REASON},
                      self.families_of('LineageMonster.ant')['unreadRows'])


if __name__ == '__main__':
    unittest.main()
