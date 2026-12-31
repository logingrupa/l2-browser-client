from pathlib import Path
import hashlib
import json
import sys
from types import SimpleNamespace
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from actors.animation_rate_rows import (ANIMATION_RATE_ROW_ABSENT_REASON, ANIMATION_RATE_ROW_PAST_WEAPON_TYPES_REASON,
                                        ANIMATION_RATE_ROW_WITHOUT_INDEX_REASON, ANIMATION_RATE_VALUE_UNPARSED_REASON)
from actors.character_animation_family_recipe import ANIMATION_RATE_ARRAY_READERS, WAIT_POSE_FAMILY_READERS, read_character_animation_families
from actors.npc_animation_families import (ANIMATION_FAMILY_KEY_ABSENT_REASON, ANIMATION_FAMILY_LOCALIZATION_ABSENT_REASON,
                                           ANIMATION_FAMILY_ROW_EMPTY_REASON, ANIMATION_FAMILY_ROW_PAST_WEAPON_TYPES_REASON,
                                           ANIMATION_FAMILY_ROW_WITHOUT_INDEX_REASON, ANIMATION_FAMILY_SECTION_MISSING_REASON,
                                           ANIMATION_FAMILY_SECTION_REFUSED_REASON_PREFIX,
                                           SECTION_ROW_OUTSIDE_FAMILY_RECIPE_REASON, NpcAnimationFamilyError, NpcAnimationFamilyReader,
                                           class_localization_input_paths)
from native_animation_families import localization_section_names
from native_catalog.lineage2_ver111_text import (FOOTER_CRC_MISMATCH_REASON, FOOTER_KEPT_AS_TEXT, FOOTER_STRIPPED_WITH_MATCHING_CRC,
                                                 decode_lineage2_ver111_text)
from reference_client_guard import require_reference_client
from test_character_animation_family_recipe import encoded_localization

CONVERSION_CLIENT_ROOT = Path('E:/Lineage2-client')
CHAIR_AND_DEATH_STAND_FAMILIES = [reader['family'] for reader in WAIT_POSE_FAMILY_READERS]
SYNTHETIC_FAMILIES = ['RunAnimName', 'WaitAnimName', *CHAIR_AND_DEATH_STAND_FAMILIES]
RATE_ARRAYS = [reader['array'] for reader in ANIMATION_RATE_ARRAY_READERS]
SYNTHETIC_RECIPE = {'path': 'recipes/actors/character-animation-families.json', 'sha256': 'a' * 64,
                    'getters': {family: {} for family in SYNTHETIC_FAMILIES}, 'weaponTypes': ['WT_HAND', 'WT_1HS', 'WT_THROW'],
                    'rates': {array: {'array': array} for array in RATE_ARRAYS},
                    'absentRate': {'value': 0, 'readAs': 1, 'reason': ANIMATION_RATE_ROW_ABSENT_REASON}}
SYNTHETIC_MONSTER_TEXT = ('[fox]\r\nWaitAnimName[0]=wait\t\t\r\nRunAnimName[0]=run    \t\r\nwaitanimname[0]=wait_last\r\n'
                          'RunAnimName[1]=run_1HS\r\nRunAnimName[9]=run_far\r\nSpAtk01AnimName[0]=spatk\r\n'
                          '[chair_fox]\r\nWaitAnimName[0]=wait\r\nChairWaitAnimName[1]=ChairWait_fox\r\n'
                          '[broken_fox]\r\nWaitAnimName[0]=wait\r\nnot an assignment\r\n'
                          '[bare_fox]\r\nWaitAnimName=wait\r\nRunAnimName[0]=\r\nRunRate=1\r\n'
                          '[rate_fox]\r\nRunAnimRate[0]=1.25\r\nrunanimrate[0]=2.0\r\nWalkAnimRate[1]=1.42857\r\nAtk01AnimRate[9]=1.2\r\n'
                          'Atk02AnimRate=1.3\r\nAtk03AnimRate[0]=\r\nAtk03AnimRate[1]=0.7\t\t\r\nDeathAnimRate[0]=0.7\r\nSitAnimRate=1.27451\r\n')
PINNED_CLASS_LOCALIZATIONS = ('system/LineageMonster.int', 'system/LineageNpc.int', 'system/lineagemonster2.int', 'system/lineagenpc2.int')
STRIPPED_FOOTER_CLASS_LOCALIZATIONS = (*PINNED_CLASS_LOCALIZATIONS, 'system/LineageMonster3.int')
CRC_MISMATCH_CLASS_LOCALIZATION = 'system/LineageNpc_Improved_01.int'
CLASS_PACKAGES = ('LineageMonster', 'LineageNpc', 'lineagemonster2', 'lineagenpc2', 'LineageMonster3', 'LineageNpc_Improved_01')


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

    def families_of(self, actor_class):
        return self.reader.class_animation(actor_class)['animationFamilies']

    def rates_of(self, actor_class):
        return self.reader.class_animation(actor_class)['animationRates']

    def test_a_class_takes_each_family_by_weapon_type_from_its_section_with_the_name_token_and_line(self):
        served = self.families_of('LineageMonster.fox')
        self.assertEqual(served['section'], 'fox')
        self.assertEqual(served['source']['path'], 'system/LineageMonster.int')
        self.assertEqual(served['families']['RunAnimName'], [{'index': 0, 'value': 'run', 'line': 3}, {'index': 1, 'value': 'run_1HS', 'line': 5}])

    def test_a_key_repeated_ignoring_case_takes_the_last_row(self):
        self.assertEqual(self.families_of('LineageMonster.fox')['families']['WaitAnimName'],
                         [{'index': 0, 'value': 'wait_last', 'line': 4}])

    def test_a_family_without_a_row_is_a_named_gap_and_never_takes_another_family_or_class(self):
        served = self.families_of('LineageMonster.fox')
        self.assertEqual(served['gaps'], [{'family': family, 'reason': ANIMATION_FAMILY_KEY_ABSENT_REASON} for family in CHAIR_AND_DEATH_STAND_FAMILIES])
        self.assertEqual(set(served['families']), {'RunAnimName', 'WaitAnimName'})

    def test_a_chair_family_row_is_served_where_the_class_has_one(self):
        served = self.families_of('LineageMonster.chair_fox')
        self.assertEqual(served['families']['ChairWaitAnimName'], [{'index': 1, 'value': 'ChairWait_fox', 'line': 10}])
        self.assertEqual([gap['family'] for gap in served['gaps']],
                         ['RunAnimName', *[family for family in CHAIR_AND_DEATH_STAND_FAMILIES if family != 'ChairWaitAnimName']])

    def test_a_row_past_the_weapon_types_and_a_row_outside_the_recipe_are_named_unread_with_their_reasons(self):
        self.assertEqual(self.families_of('LineageMonster.fox')['unreadRows'],
                         [{'key': 'RunAnimName[9]', 'line': 6, 'reason': ANIMATION_FAMILY_ROW_PAST_WEAPON_TYPES_REASON},
                          {'key': 'SpAtk01AnimName[0]', 'line': 7, 'reason': SECTION_ROW_OUTSIDE_FAMILY_RECIPE_REASON}])

    def test_a_family_row_without_an_index_or_with_an_empty_value_is_named_unread_and_its_family_stays_a_gap(self):
        served = self.families_of('LineageMonster.bare_fox')
        self.assertEqual(served['unreadRows'], [{'key': 'WaitAnimName', 'line': 15, 'reason': ANIMATION_FAMILY_ROW_WITHOUT_INDEX_REASON},
                                                {'key': 'RunAnimName[0]', 'line': 16, 'reason': ANIMATION_FAMILY_ROW_EMPTY_REASON},
                                                {'key': 'RunRate', 'line': 17, 'reason': SECTION_ROW_OUTSIDE_FAMILY_RECIPE_REASON}])
        self.assertEqual((served['families'], {gap['family'] for gap in served['gaps']}), ({}, set(SYNTHETIC_FAMILIES)))

    def test_a_class_without_a_section_gets_the_section_gap_for_every_family(self):
        served = self.families_of('LineageMonster.no_such_class')
        self.assertEqual((served['families'], served['gaps']),
                         ({}, [{'family': family, 'reason': ANIMATION_FAMILY_SECTION_MISSING_REASON} for family in SYNTHETIC_FAMILIES]))

    def test_a_section_with_an_unsupported_line_is_refused_per_class(self):
        served = self.families_of('LineageMonster.broken_fox')
        self.assertEqual({gap['reason'] for gap in served['gaps']}, {ANIMATION_FAMILY_SECTION_REFUSED_REASON_PREFIX + 'Unsupported localization assignment on line 13'})
        self.assertEqual(self.families_of('LineageMonster.fox')['families']['RunAnimName'][0]['value'], 'run')

    def test_a_package_without_a_localization_in_the_lock_gets_the_localization_gap(self):
        served = self.families_of('LineageDeco.flag_a')
        self.assertIsNone(served['source'])
        self.assertEqual({gap['reason'] for gap in served['gaps']}, {ANIMATION_FAMILY_LOCALIZATION_ABSENT_REASON})

    def test_a_class_takes_each_rate_array_by_weapon_type_from_its_section_with_the_last_row_and_its_line(self):
        rates = self.rates_of('LineageMonster.rate_fox')
        self.assertEqual((rates['source']['path'], rates['section'], sorted(rates['arrays'])), ('system/LineageMonster.int', 'rate_fox', sorted(RATE_ARRAYS)))
        self.assertEqual(rates['arrays']['RunAnimRate'], {'values': [2.0, 0, 0], 'rows': [{'index': 0, 'key': 'runanimrate[0]', 'text': '2.0', 'line': 20}],
                                                          'absent': {'indexes': [1, 2], 'reason': ANIMATION_RATE_ROW_ABSENT_REASON}})
        self.assertEqual(rates['arrays']['WalkAnimRate']['values'], [0, 1.42857, 0])

    def test_a_rate_slot_without_a_row_is_zero_with_its_reason_and_never_one(self):
        rates = self.rates_of('LineageMonster.fox')
        self.assertEqual({name: (array['values'], array['rows'], array['absent']) for name, array in rates['arrays'].items()},
                         {name: ([0, 0, 0], [], {'indexes': [0, 1, 2], 'reason': ANIMATION_RATE_ROW_ABSENT_REASON}) for name in RATE_ARRAYS})

    def test_a_rate_row_past_the_weapon_types_or_without_an_index_leaves_its_slots_absent_and_is_named_unread(self):
        rates = self.rates_of('LineageMonster.rate_fox')
        self.assertEqual((rates['arrays']['Atk01AnimRate']['values'], rates['arrays']['Atk02AnimRate']['values']), ([0, 0, 0], [0, 0, 0]))
        unread_rows = self.families_of('LineageMonster.rate_fox')['unreadRows']
        self.assertIn({'key': 'Atk01AnimRate[9]', 'line': 22, 'reason': ANIMATION_RATE_ROW_PAST_WEAPON_TYPES_REASON}, unread_rows)
        self.assertIn({'key': 'Atk02AnimRate', 'line': 23, 'reason': ANIMATION_RATE_ROW_WITHOUT_INDEX_REASON}, unread_rows)

    def test_an_empty_or_unparsed_rate_value_stays_null_with_its_row_and_is_named_unread(self):
        atk03 = self.rates_of('LineageMonster.rate_fox')['arrays']['Atk03AnimRate']
        self.assertEqual(atk03['values'], [None, None, 0])
        self.assertEqual(atk03['rows'], [{'index': 0, 'key': 'Atk03AnimRate[0]', 'text': '', 'line': 24, 'reason': ANIMATION_RATE_VALUE_UNPARSED_REASON},
                                         {'index': 1, 'key': 'Atk03AnimRate[1]', 'text': '0.7\t\t', 'line': 25,
                                          'reason': ANIMATION_RATE_VALUE_UNPARSED_REASON}])
        self.assertEqual(atk03['absent']['indexes'], [2])
        unread_rows = self.families_of('LineageMonster.rate_fox')['unreadRows']
        self.assertEqual([row['line'] for row in unread_rows if row['reason'] == ANIMATION_RATE_VALUE_UNPARSED_REASON], [24, 25])

    def test_served_rate_rows_leave_unread_rows_and_rate_keys_outside_the_recipe_stay_unread(self):
        unread_rows = self.families_of('LineageMonster.rate_fox')['unreadRows']
        self.assertFalse({18, 19, 20, 21} & {row['line'] for row in unread_rows})
        self.assertEqual([row for row in unread_rows if row['reason'] == SECTION_ROW_OUTSIDE_FAMILY_RECIPE_REASON],
                         [{'key': 'DeathAnimRate[0]', 'line': 26, 'reason': SECTION_ROW_OUTSIDE_FAMILY_RECIPE_REASON},
                          {'key': 'SitAnimRate', 'line': 27, 'reason': SECTION_ROW_OUTSIDE_FAMILY_RECIPE_REASON}])

    def test_a_missing_refused_or_unlocalized_section_serves_no_rate_value_and_names_every_array_with_its_section_reason(self):
        for actor_class, source_path, reason in (
                ('LineageMonster.no_such_class', 'system/LineageMonster.int', ANIMATION_FAMILY_SECTION_MISSING_REASON),
                ('LineageMonster.broken_fox', 'system/LineageMonster.int',
                 ANIMATION_FAMILY_SECTION_REFUSED_REASON_PREFIX + 'Unsupported localization assignment on line 13'),
                ('LineageDeco.flag_a', None, ANIMATION_FAMILY_LOCALIZATION_ABSENT_REASON)):
            rates = self.rates_of(actor_class)
            with self.subTest(actor_class=actor_class):
                self.assertEqual(((rates['source'] or {}).get('path'), rates['arrays']), (source_path, {}))
                self.assertEqual(rates['gaps'], [{'array': array, 'reason': reason} for array in RATE_ARRAYS])

    def test_the_recipe_identity_names_the_rate_arrays_and_the_absent_rate(self):
        self.assertEqual((self.reader.recipe_identity['rates'], self.reader.recipe_identity['absentRate']),
                         ([{'array': array} for array in RATE_ARRAYS], SYNTHETIC_RECIPE['absentRate']))

    def test_each_localization_is_read_once_and_listed_as_a_source(self):
        for actor_class in ('LineageMonster.fox', 'lineagemonster.chair_fox', 'LineageDeco.flag_a'):
            self.families_of(actor_class)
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
            NpcAnimationFamilyReader(access, SYNTHETIC_RECIPE).class_animation('LineageMonster.fox')


@unittest.skipIf(real_client_pins_reason(), real_client_pins_reason() or '')
class ServedNpcClassAnimationFamilyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        committed = read_character_animation_families(ROOT)
        families = list(dict.fromkeys([*committed['getters'], *CHAIR_AND_DEATH_STAND_FAMILIES]))
        cls.reader = NpcAnimationFamilyReader(require_reference_client(CONVERSION_CLIENT_ROOT),
                                              {**committed, 'getters': {family: {} for family in families}})

    def families_of(self, actor_class):
        return self.reader.class_animation(actor_class)['animationFamilies']

    def rates_of(self, actor_class):
        return self.reader.class_animation(actor_class)['animationRates']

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

    def test_range_golem_serves_its_sit_death_and_sit_death_wait_rows_from_lineage_monster_int_as_rw3_1_lists(self):
        served = self.families_of('LineageMonster.range_golem')
        self.assertEqual(served['source']['path'], 'system/LineageMonster.int')
        self.assertEqual([(slot['index'], slot['value']) for slot in served['families']['SitDeathAnimName']], [(0, 'deathother')])
        self.assertEqual([(slot['index'], slot['value']) for slot in served['families']['SitDeathWaitAnimName']], [(0, 'deathotherwait')])
        unread_keys = [row['key'] for row in served.get('unreadRows', [])]
        self.assertEqual([key for key in ('SitDeathAnimName[0]', 'SitDeathWaitAnimName[0]') if key in unread_keys], [])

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

    def assert_rate_row(self, actor_class, array, index, value, line):
        served = self.rates_of(actor_class)['arrays'][array]
        self.assertEqual(served['values'][index], value)
        self.assertIn(line, [row['line'] for row in served['rows'] if row['index'] == index])
        self.assertNotIn(line, [row['line'] for row in self.families_of(actor_class).get('unreadRows', [])])

    def test_werewolf_run_and_walk_rates_come_from_its_lineage_monster_section(self):
        self.assert_rate_row('LineageMonster.werewolf', 'RunAnimRate', 1, 1.25, 1210)
        self.assert_rate_row('LineageMonster.werewolf', 'WalkAnimRate', 0, 1.25, 1207)
        self.assertEqual(self.rates_of('LineageMonster.werewolf')['arrays']['RunAnimRate']['absent']['indexes'], [2, 3, 4, 5, 6, 7])

    def test_archer_bow_and_lizardman_throw_attack_rates_come_from_their_sections(self):
        self.assert_rate_row('LineageMonster.skeleton_archer', 'Atk01AnimRate', 5, 1.35, 990)
        self.assert_rate_row('LineageMonster.virud_lizardman_scout', 'Atk01AnimRate', 6, 1.2, 9624)

    def test_an_old_people_run_rate_comes_from_its_lineage_npc2_section(self):
        self.assert_rate_row('LineageNPC2.a_old_people_Mhuman', 'RunAnimRate', 0, 2.7, 39)

    def test_sailren_takes_the_last_of_its_three_attack_rate_rows_from_its_lineage_monster3_section(self):
        self.assert_rate_row('LineageMonster3.sailren', 'Atk01AnimRate', 0, 1.3, 1270)
        self.assertEqual([row['line'] for row in self.rates_of('LineageMonster3.sailren')['arrays']['Atk01AnimRate']['rows']], [1270])

    def served_rate_rows_by_package(self):
        served_rows = {}
        for package in CLASS_PACKAGES:
            package_rows = served_rows.setdefault(package, {'attack': 0, 'runWalk': 0})
            for section in localization_section_names(self.reader.class_localization(package)['payload']):
                for array, content in self.rates_of(f'{package}.{section}')['arrays'].items():
                    package_rows['runWalk' if array in ('RunAnimRate', 'WalkAnimRate') else 'attack'] += len(content['rows'])
        return served_rows

    def test_the_served_npc_rate_rows_match_the_rate_answer_counts_and_the_improved_npc_file_adds_none(self):
        served_rows = self.served_rate_rows_by_package()
        totals = {kind: sum(rows[kind] for rows in served_rows.values()) for kind in ('attack', 'runWalk')}
        stated_rows = {row['answer']: row['npcClassRows'] for row in json.loads((ROOT / SYNTHETIC_RECIPE['path']).read_bytes())['verification']['animationRateAnswers']}
        self.assertEqual(totals, {'attack': 49, 'runWalk': 22})
        self.assertEqual((stated_rows['AR-1 q1'], stated_rows['RW-2 q4']), (totals['attack'], totals['runWalk']))
        self.assertEqual((served_rows['LineageMonster3']['attack'], served_rows['LineageNpc_Improved_01']), (1, {'attack': 0, 'runWalk': 0}))

    def test_wait_and_sit_rate_rows_outside_the_rate_recipe_stay_unread(self):
        self.assertIn('WaitAnimRate[0]', [row['key'] for row in self.families_of('LineageMonster2.erinyes_cmd')['unreadRows']
                                          if row['reason'] == SECTION_ROW_OUTSIDE_FAMILY_RECIPE_REASON])
        self.assertIn('sitanimrate', [row['key'].casefold() for row in self.families_of('LineageMonster.susceptor')['unreadRows']])


if __name__ == '__main__':
    unittest.main()
