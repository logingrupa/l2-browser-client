import copy
import json
from pathlib import Path
import re
import struct
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from native_catalog.table_layouts.all_table_layouts import ALL_TABLE_LAYOUTS
from actors.combat_role_routes import COMBAT_ROLE_ROUTE_PROOF, descriptor_record_field_names
from actors.combat_sound_route_recipe import (COMBAT_SOUND_ROUTE_RECIPE_RELATIVE_PATH, CombatSoundRouteRecipeError, read_combat_sound_route_recipe,
                                              recipe_strings, validate_combat_sound_route_document)
from actors.dat_field_ordinals import descriptor_field_ordinal_terms, descriptor_record_collection
from native_assets_lib.combat_audio_bundle import SELECTION_KINDS, TABLES, config_sections
from native_catalog.lineage2_ver111_text import decode_lineage2_ver111_text
from native_catalog.tables import decode_table, interlude_table_layout
from reference_client_guard import REFERENCE_CLIENT_LOCK_PATH, require_reference_client

CONVERSION_CLIENT_ROOT = Path('E:/Lineage2-client')
ENGINE_SHA256 = '4dd2f63c606df5671702911fa1f8ddcc4099bf2b98b81e8aa88eed47f5405b08'
PACKAGE_NAME_FORM = re.compile(r'[^.\s]+\.[^.\s]+')
SKILL_SOUND_READERS = ['UINT', 'UINT'] + (['UNICODE'] * 3 + ['FLOAT'] * 6) * 3 + ['UNICODE'] * 30 + ['FLOAT', 'FLOAT']
SKILL_SOUND_NON_EMPTY_COUNTS = {('cast', 0): 1335, ('cast', 1): 20, ('cast', 2): 1, ('shot', 0): 1105, ('shot', 1): 93, ('shot', 2): 4,
                                ('explosion', 0): 147, ('explosion', 1): 13, ('explosion', 2): 1}
SKILL_SOUND_STAGE_FACTS_SHA256 = '685357cfc3cc92aa8d958861f5090d437f9e37aeb72007feb667def7b2e07492'
SKILL_SOUND_STAGED_MEMBERS = {'cast': (1, [(('+0x08', 2), ('+0x2c', 5), ('+0x38', 6)), (('+0x0c', 11), ('+0x30', 14), ('+0x3c', 15)),
                                           (('+0x10', 20), ('+0x34', 23), ('+0x40', 24))]),
                              'shot': (2, [(('+0x14', 3), ('+0x44', 7), ('+0x50', 8)), (('+0x18', 12), ('+0x48', 16), ('+0x54', 17)),
                                           (('+0x1c', 21), ('+0x4c', 25), ('+0x58', 26))]),
                              'explosion': (3, [(('+0x20', 4), ('+0x5c', 9), ('+0x68', 10)), (('+0x24', 13), ('+0x60', 18), ('+0x6c', 19)),
                                                (('+0x28', 22), ('+0x64', 27), ('+0x70', 28))])}


def committed_document():
    return json.loads((ROOT / COMBAT_SOUND_ROUTE_RECIPE_RELATIVE_PATH).read_bytes())


def route_entry(document, table, role):
    return next(entry for entry in document['routes'] if (entry['table'], entry['role']) == (table, role))


def field_named_by_terms(ordinal_terms, member):
    wanted = {'ordinalConstant': member['ordinalConstant'], 'ordinalCountTerms': member['ordinalCountTerms']}
    names = [name for name, terms in ordinal_terms.items() if terms == wanted]
    if len(names) != 1:
        raise AssertionError(f'member {member} matches {len(names)} fields')
    return names[0]


class CombatSoundRouteRecipeStructureTests(unittest.TestCase):
    def test_the_recipe_pins_the_lock_equal_engine_and_the_verified_facts(self):
        recipe = read_combat_sound_route_recipe(ROOT)
        document = recipe['document']
        self.assertEqual(recipe['path'], 'recipes/actors/combat-sound-routes.json')
        self.assertEqual(document['engine'], {'path': 'system/Engine.dll', 'sha256': ENGINE_SHA256, 'imageBase': '0x10300000'})
        lock = json.loads(REFERENCE_CLIENT_LOCK_PATH.read_bytes())
        self.assertEqual(lock['files']['system/engine.dll'][4], ENGINE_SHA256)
        self.assertEqual((document['verification']['date'], document['verification']['decisionRow']), ('2026-11-13', 'P1147'))

    def test_the_skillsoundgrp_stages_hold_the_verified_name_volume_and_radius_row_members_and_dat_ordinals(self):
        document = committed_document()
        for role, (stage, members) in SKILL_SOUND_STAGED_MEMBERS.items():
            with self.subTest(role):
                entry = route_entry(document, 'skillsoundgrp', role)
                self.assertEqual(entry['stage'], stage)
                self.assertEqual([tuple((record['rowMember'], record['ordinalConstant']) for record in (member, member['volume'], member['radius']))
                                  for member in entry['members']], members)
                self.assertEqual({(record['ordinalCountTerms'], record['datFieldOrdinal'] == str(record['ordinalConstant']))
                                  for member in entry['members'] for record in (member, member['volume'], member['radius'])}, {(0, True)})

    def test_the_explosion_members_are_routed_and_no_skillsoundgrp_member_stays_unrouted(self):
        document = committed_document()
        self.assertEqual([entry['reason'] for entry in document['unroutedFields']],
                         ['skill-sound-caster-index-unresolved:cast', 'skill-sound-caster-index-unresolved:shot'])
        explosion = route_entry(document, 'skillsoundgrp', 'explosion')
        self.assertIn(f'sha256 {SKILL_SOUND_STAGE_FACTS_SHA256}', explosion['trigger'])
        self.assertEqual([gap['name'] for gap in explosion['openGaps']], ['explosion-stage-caller-untraced'])

    def test_the_stage_play_rule_cites_ss1_q2_plays_every_resolved_member_and_ties_the_supplemental_sound_to_the_caster_indexed_routes(self):
        verification = committed_document()['verification']
        self.assertEqual((verification['skillSoundStageFacts'], verification['skillSoundStageFactsSha256']),
                         ('rea-in/20261204-skill-sound-ss1/q2.json', SKILL_SOUND_STAGE_FACTS_SHA256))
        rule = verification['skillSoundStagePlayRule']
        self.assertIn(f'sha256 {SKILL_SOUND_STAGE_FACTS_SHA256}', rule)
        self.assertIn('every member whose name is not None and resolves plays on its own at its own row volume / 255.0 and its own row radius', rule)
        caster_indexed = committed_document()['casterIndexedRoutes']
        self.assertEqual([entry['role'] for entry in caster_indexed], ['cast', 'shot'])
        for entry in caster_indexed:
            with self.subTest(entry['role']):
                self.assertIn(entry['address'].split(' with ')[0], rule)
        self.assertIn('stages 1 and 2 also play the caster-indexed route entry', rule)
        self.assertIn('at the row floats +0xec and +0xf0 (0x104ee9a1); stage 3 plays no caster-indexed entry', rule)

    def test_no_recipe_key_or_string_equals_a_descriptor_field_name_of_its_tables(self):
        document = committed_document()
        tables = {entry['table'] for section in ('routes', 'sharedFieldRoutes', 'confirmedUnresolved', 'casterIndexedRoutes', 'unroutedFields')
                  for entry in document[section]}
        self.assertEqual(tables, {'skillsoundgrp', 'chargrp', 'armorgrp', 'weapongrp', 'npcgrp'})
        field_names = {name for table in tables for name in descriptor_record_field_names(interlude_table_layout(ALL_TABLE_LAYOUTS[table])[1])}
        self.assertEqual(field_names.intersection(recipe_strings(document)), {'critical'})
        self.assertIn('critical', SELECTION_KINDS['config'])


class CombatSoundRouteRecipeRefusalTests(unittest.TestCase):
    def assert_refused(self, document, message):
        with self.assertRaisesRegex(CombatSoundRouteRecipeError, message):
            validate_combat_sound_route_document(document)

    def test_an_engine_pin_that_differs_from_the_lock_entry_is_refused(self):
        document = committed_document()
        document['engine']['sha256'] = '0' * 64
        self.assert_refused(document, 'differs from the system/engine.dll entry')

    def test_a_member_without_its_constant_or_count_terms_is_refused(self):
        for field in ('ordinalConstant', 'ordinalCountTerms'):
            with self.subTest(field):
                document = committed_document()
                del document['routes'][0]['members'][1][field]
                self.assert_refused(document, 'member 1 must hold')

    def test_a_table_or_role_outside_the_selection_kinds_is_refused(self):
        for changes, message in (({'table': 'skillgrp'}, 'names no supported table'), ({'role': 'attackItem'}, 'names no role of its selection kind')):
            with self.subTest(changes):
                document = committed_document()
                document['routes'][0].update(changes)
                self.assert_refused(document, message)

    def test_a_string_equal_to_a_descriptor_field_name_is_refused_and_a_word_inside_text_is_not(self):
        document = committed_document()
        document['routes'][0]['selector'] = 'skill_level'
        self.assert_refused(document, "names the descriptor fields \\['skill_level'\\]")
        document = committed_document()
        document['routes'][0]['selector'] += ' The skill_level stage stays.'
        validate_combat_sound_route_document(document)

    def test_duplicate_keys_and_non_finite_numbers_are_refused(self):
        payloads = {'repeats a JSON key': b'{"schemaVersion": 1, "schemaVersion": 1}', 'non-finite number': b'{"schemaVersion": NaN}'}
        for message, payload in payloads.items():
            with self.subTest(message), tempfile.TemporaryDirectory() as temporary:
                path = Path(temporary) / COMBAT_SOUND_ROUTE_RECIPE_RELATIVE_PATH
                path.parent.mkdir(parents=True)
                path.write_bytes(payload)
                with self.assertRaisesRegex(CombatSoundRouteRecipeError, message):
                    read_combat_sound_route_recipe(temporary)

    def test_a_table_and_role_listed_twice_is_refused(self):
        document = committed_document()
        document['routes'].append(copy.deepcopy(document['routes'][0]))
        self.assert_refused(document, 'more than once')

    def test_two_routes_on_one_skill_sound_stage_are_refused(self):
        document = committed_document()
        route_entry(document, 'skillsoundgrp', 'explosion')['stage'] = 2
        self.assert_refused(document, 'stages a skill sound table twice')

    def test_malformed_config_settings_are_refused(self):
        changes = {'nativeDefaults': ({'Random': 100, 'Vol': 255.0}, 'one numeric native default per value'),
                   'values': ({'Random': '50', 'Vol': 250.0, 'Radius': 30.0}, 'numeric values by config key'),
                   'sha256': ('0' * 64, 'pin differs from the system/ALAudio.int entry'),
                   'section': ('Char Sound', 'needs a config section name'),
                   'anchors': ([], 'needs a non-empty anchors list')}
        for field, (value, message) in changes.items():
            with self.subTest(field):
                document = committed_document()
                route_entry(document, 'chargrp', 'damage')['configSettings'][field] = value
                self.assert_refused(document, message)
        document = committed_document()
        del route_entry(document, 'chargrp', 'damage')['configSettings']['trigger']
        self.assert_refused(document, 'config settings must hold')

    def test_malformed_shared_field_routes_are_refused(self):
        changes = (({'role': 'attackItem'}, 'names a builder role'), ({'sharesRole': 'defense'}, 'shares no route entry of its table'),
                   ({'table': 'alaudio'}, 'names no supported table'))
        for change, message in changes:
            with self.subTest(change):
                document = committed_document()
                document['sharedFieldRoutes'][0].update(change)
                self.assert_refused(document, message)
        document = committed_document()
        document['sharedFieldRoutes'].append(copy.deepcopy(document['sharedFieldRoutes'][0]))
        self.assert_refused(document, 'shared field table and role more than once')
        document = committed_document()
        del document['sharedFieldRoutes'][0]['configSettings']
        self.assert_refused(document, 'shared field route fields must be')

    def test_open_gaps_need_a_kebab_case_name_and_a_detail(self):
        for gaps in ([], [{'name': 'Radius Attenuation', 'detail': 'text'}], [{'name': 'radius-attenuation', 'detail': ''}],
                     [{'name': 'radius-attenuation'}]):
            with self.subTest(gaps):
                document = committed_document()
                route_entry(document, 'chargrp', 'damage')['openGaps'] = gaps
                self.assert_refused(document, 'open gaps need')
        document = committed_document()
        document['configRoutes'][0]['openGaps'] = [{'name': 'soulshot-gap', 'detail': 'text', 'extra': 1}]
        self.assert_refused(document, 'open gaps need')
        document = committed_document()
        document['sharedFieldRoutes'][0]['openGaps'] = [{'name': 'Shield Fallback', 'detail': 'text'}]
        self.assert_refused(document, 'shared field route weapongrp/shield open gaps need')

    def test_the_critical_config_route_pin_must_match_the_lock_and_a_builder_role_named_like_a_column_is_accepted(self):
        document = committed_document()
        critical = next(entry for entry in document['configRoutes'] if entry['role'] == 'critical')
        self.assertIn('critical', descriptor_record_field_names(interlude_table_layout(ALL_TABLE_LAYOUTS['weapongrp'])[1]))
        validate_combat_sound_route_document(document)
        critical['sha256'] = '0' * 64
        self.assert_refused(document, 'config route alaudio/critical pin differs')


class CombatSoundRouteRecipeCombatAudioFactTests(unittest.TestCase):
    def test_the_recipe_carries_the_ca1_values_and_names_each_open_gap(self):
        document = committed_document()
        damage = route_entry(document, 'chargrp', 'damage')['configSettings']
        self.assertEqual((damage['section'], damage['values'], damage['nativeDefaults']),
                         ('CharSound', {'Random': 50, 'Vol': 250.0, 'Radius': 30.0}, {'Random': 100, 'Vol': 255.0, 'Radius': 50.0}))
        self.assertEqual(struct.unpack('<f', struct.pack('<f', damage['values']['Vol'] / 255.0))[0], 0.9803921580314636)
        self.assertEqual(sum(1 for roll in range(100) if roll <= damage['values']['Random']), 51)
        critical = next(entry for entry in document['configRoutes'] if entry['role'] == 'critical')
        self.assertEqual((critical['section'], critical['key'], critical['values']),
                         ('EtcSound', 'CriticalSound', {'CriticalSound': 'SkillSound.Critical_Hit_02', 'CriticalSound_Vol': 250.0,
                                                        'CriticalSound_Radius': 50.0}))
        shield = document['sharedFieldRoutes'][0]
        self.assertEqual((shield['table'], shield['role'], shield['sharesRole'], shield['configSettings']['section'], shield['configSettings']['values']),
                         ('weapongrp', 'shield', 'attackItem', 'ItemSound', {'Vol': 250.0, 'Radius': 40.0}))
        open_gaps = {gap['name'] for section in ('routes', 'configRoutes', 'sharedFieldRoutes') for entry in document[section]
                     for gap in entry.get('openGaps', [])}
        self.assertEqual(open_gaps, {'radius-attenuation', 'riding-weapon-type', 'cursed-weapon-level-source', 'soulshot-wire-argument-hop',
                                     'shield-defense-fallback', 'explosion-stage-caller-untraced'})
        self.assertEqual(document['verification']['combatAudioCa1FactsSha256'], 'aca5d6bc5677aaba3ad5d6a280b92c9adb13333732658e4afd5dfdaf8c340637')
        self.assertNotIn('not a verified fact', route_entry(document, 'chargrp', 'attackVoice')['memberCountDerivation'])

    def test_the_shield_falls_back_to_the_chargrp_defense_member_and_the_defense_trigger_names_both_branches(self):
        document = committed_document()
        shield = document['sharedFieldRoutes'][0]
        fallback = next(gap['detail'] for gap in shield['openGaps'] if gap['name'] == 'shield-defense-fallback')
        defense_member = route_entry(document, 'chargrp', 'defense')['members'][0]['rowMember']
        self.assertEqual(defense_member, '+0x1b4, count +0x180')
        for fact in ('count +0x180 and list +0x1b4 of the pawn+0x698 chargrp row', '[CharSound] Vol and Radius', 'no Random roll',
                     'radius +0xcc and vol +0xd0', 'returns null only when that list is empty'):
            self.assertIn(fact, fallback)
        self.assertNotIn('returns null with both outputs already set', shield['configSettings']['selector'])
        defense_trigger = route_entry(document, 'chargrp', 'defense')['trigger']
        self.assertNotIn('only in the last branch', defense_trigger)
        self.assertIn('also in the shield branch', defense_trigger)

    def test_the_critical_route_cites_the_pinned_hit_sound_route_proof_for_its_wire_and_branch_facts(self):
        verification = committed_document()['verification']
        self.assertEqual((verification['hitSoundRouteProof'], verification['hitSoundRouteProofSha256']),
                         (COMBAT_ROLE_ROUTE_PROOF['path'], COMBAT_ROLE_ROUTE_PROOF['sha256']))
        critical = next(entry for entry in committed_document()['configRoutes'] if entry['role'] == 'critical')
        self.assertIn('OnAttack 0x10497900', critical['anchors'])
        self.assertIn('hit sound route proof', critical['selector'])
        self.assertIn('pawn+0x634 >> 1) & 1 as Action_Attack argument 5 (hit sound route proof)', critical['trigger'])
        self.assertIn('after the hit sound (hit sound route proof', route_entry(committed_document(), 'chargrp', 'damage')['trigger'])


@unittest.skipUnless(CONVERSION_CLIENT_ROOT.is_dir() and REFERENCE_CLIENT_LOCK_PATH.is_file(),
                     'needs the conversion client E:/Lineage2-client and the committed recipes/reference-client-tree.lock.json')
class CombatSoundRouteRederivationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.document = committed_document()
        cls.decoded = {}

    def decoded_rows(self, table):
        if table not in self.decoded:
            require_reference_client(CONVERSION_CLIENT_ROOT).require_equal_file_with_sha256(f'system/{table}.dat')
            self.decoded[table] = decode_table(CONVERSION_CLIENT_ROOT, ALL_TABLE_LAYOUTS[table])['data'][TABLES[table]]
        return self.decoded[table]

    def test_every_skillsoundgrp_row_walks_to_61_scalar_fields_in_the_verified_reader_sequence(self):
        layout = interlude_table_layout(ALL_TABLE_LAYOUTS['skillsoundgrp'])[1]
        rows = self.decoded_rows('skillsoundgrp')
        self.assertEqual(len(rows), 1398)
        self.assertEqual([node.get('reader') for node in descriptor_record_collection(layout)], SKILL_SOUND_READERS)
        terms = descriptor_field_ordinal_terms(layout, rows)
        self.assertEqual(sorted((value['ordinalConstant'], value['ordinalCountTerms']) for value in terms.values()),
                         [(ordinal, 0) for ordinal in range(61)])

    def test_every_skillsoundgrp_member_sits_at_its_ordinal_with_the_verified_data_counts(self):
        layout = interlude_table_layout(ALL_TABLE_LAYOUTS['skillsoundgrp'])[1]
        rows = self.decoded_rows('skillsoundgrp')
        terms = descriptor_field_ordinal_terms(layout, rows)
        readers = [node.get('reader') for node in descriptor_record_collection(layout)]
        for role in SKILL_SOUND_STAGED_MEMBERS:
            for member in route_entry(self.document, 'skillsoundgrp', role)['members']:
                with self.subTest(role=role, member=member['member']):
                    field_name = field_named_by_terms(terms, member)
                    self.assertEqual(readers[member['ordinalConstant']], 'UNICODE')
                    values = [row[field_name] for row in rows if row[field_name]]
                    self.assertEqual(len(values), SKILL_SOUND_NON_EMPTY_COUNTS[(role, member['member'])])
                    self.assertEqual([value for value in values if not PACKAGE_NAME_FORM.fullmatch(value)], [])

    def test_every_decoded_explosion_member_that_names_a_sound_resolves_to_its_float_volume_and_radius(self):
        layout = interlude_table_layout(ALL_TABLE_LAYOUTS['skillsoundgrp'])[1]
        rows = self.decoded_rows('skillsoundgrp')
        terms = descriptor_field_ordinal_terms(layout, rows)
        readers = [node.get('reader') for node in descriptor_record_collection(layout)]
        named = 0
        for member in route_entry(self.document, 'skillsoundgrp', 'explosion')['members']:
            with self.subTest(member=member['member']):
                sound, volume, radius = (field_named_by_terms(terms, {**record, 'member': member['member']})
                                         for record in (member, member['volume'], member['radius']))
                self.assertEqual([readers[record['ordinalConstant']] for record in (member['volume'], member['radius'])], ['FLOAT', 'FLOAT'])
                naming_rows = [row for row in rows if row[sound]]
                named += len(naming_rows)
                self.assertEqual([row[sound] for row in naming_rows if not (type(row[volume]) is float and type(row[radius]) is float
                                                                           and 0.0 < row[volume] <= 255.0 and row[radius] > 0.0)], [])
        self.assertEqual(named, 161)

    def bound_list_entries(self, table, member):
        layout = interlude_table_layout(ALL_TABLE_LAYOUTS[table])[1]
        rows = self.decoded_rows(table)
        field_name = field_named_by_terms(descriptor_field_ordinal_terms(layout, rows), member)
        self.assertTrue(all(row['_counts'][field_name] == len(row[field_name]) for row in rows))
        return rows, field_name, [[next(iter(entry.values())) for entry in row[field_name]] for row in rows]

    def test_every_chargrp_route_binds_one_counted_sound_list_and_attack_voice_binds_eight_groups(self):
        names_by_role = {}
        for role in ('attackItem', 'defense', 'damage', 'attackVoice'):
            for member in route_entry(self.document, 'chargrp', role)['members']:
                with self.subTest(role=role, member=member['member']):
                    rows, field_name, entries = self.bound_list_entries('chargrp', member)
                    names_by_role.setdefault(role, []).append(field_name)
                    self.assertEqual([name for row in entries for name in row if name and not PACKAGE_NAME_FORM.fullmatch(name)], [])
        self.assertEqual(len(set(names_by_role['attackVoice'])), 8)
        terms = descriptor_field_ordinal_terms(interlude_table_layout(ALL_TABLE_LAYOUTS['chargrp'])[1], self.decoded_rows('chargrp'))
        self.assertNotIn({'ordinalConstant': 27, 'ordinalCountTerms': 15}, terms.values())
        _, _, group_five = self.bound_list_entries('chargrp', route_entry(self.document, 'chargrp', 'attackVoice')['members'][5])
        _, _, group_zero = self.bound_list_entries('chargrp', route_entry(self.document, 'chargrp', 'attackVoice')['members'][0])
        self.assertEqual({tuple(entries) for entries, first in zip(group_five, group_zero) if first}, {('',)})
        self.assertEqual(sum(1 for first in group_zero if first), 14)

    def test_the_armorgrp_defense_list_holds_816_empty_placeholders_and_package_names_otherwise(self):
        _, _, entries = self.bound_list_entries('armorgrp', route_entry(self.document, 'armorgrp', 'defense')['members'][0])
        self.assertEqual(sum(1 for row in entries if row == ['']), 816)
        self.assertEqual([name for row in entries if row != [''] for name in row if not PACKAGE_NAME_FORM.fullmatch(name)], [])

    def test_the_weapongrp_attack_item_list_holds_54_empty_and_4_malformed_entries_in_1313_rows(self):
        rows, _, entries = self.bound_list_entries('weapongrp', route_entry(self.document, 'weapongrp', 'attackItem')['members'][0])
        names = [name for row in entries for name in row]
        self.assertEqual((len(rows), names.count(''), sum(1 for name in names if name and not PACKAGE_NAME_FORM.fullmatch(name))), (1313, 54, 4))

    def decoded_config_values(self, entry, keys):
        path, sha256 = require_reference_client(CONVERSION_CLIENT_ROOT).require_equal_file_with_sha256(entry['file'])
        self.assertEqual(sha256, entry['sha256'])
        decoded, _ = decode_lineage2_ver111_text(path.read_bytes())
        values = config_sections(decoded, {entry['section']: keys})
        return {name: values[f'{entry["section"]}.{name}'].get('number', values[f'{entry["section"]}.{name}']['value']) for name in keys}

    def test_the_alaudio_config_holds_the_recipe_soulshot_and_critical_values(self):
        for entry in self.document['configRoutes']:
            with self.subTest(entry['role']):
                keys = [name for name in entry['values'] if name.startswith(entry['key'])]
                self.assertEqual(self.decoded_config_values(entry, keys), {name: entry['values'][name] for name in keys})

    def test_the_alaudio_config_holds_the_char_sound_gate_and_the_item_sound_shield_values(self):
        settings = [route_entry(self.document, 'chargrp', 'damage')['configSettings'], self.document['sharedFieldRoutes'][0]['configSettings']]
        self.assertEqual([(entry['section'], self.decoded_config_values(entry, list(entry['values']))) for entry in settings],
                         [(entry['section'], entry['values']) for entry in settings])

    def test_the_shield_shares_the_weapongrp_attack_item_list_and_item_18_holds_four_shield_sounds(self):
        shield = self.document['sharedFieldRoutes'][0]
        shared_member = route_entry(self.document, shield['table'], shield['sharesRole'])['members'][0]
        rows, _, entries = self.bound_list_entries('weapongrp', shared_member)
        shield_rows = [(ordinal, row) for ordinal, row in enumerate(rows) if row['object_id'] == 18]
        self.assertEqual([(ordinal, row['tag']) for ordinal, row in shield_rows], [(16, 0)])
        self.assertEqual(entries[16], ['ItemSound.shield_wood_1', 'ItemSound.shield_wood_2', 'ItemSound.shield_bone_3', 'ItemSound.shield_leather_4'])

    def test_the_caster_indexed_entries_hold_names_for_mesh_types_0_to_13_and_slot_14_stays_empty(self):
        layout = interlude_table_layout(ALL_TABLE_LAYOUTS['skillsoundgrp'])[1]
        rows = self.decoded_rows('skillsoundgrp')
        terms = descriptor_field_ordinal_terms(layout, rows)
        for entry, rows_with_names in zip(self.document['casterIndexedRoutes'], (362, 404), strict=True):
            with self.subTest(entry['role']):
                names = [field_named_by_terms(terms, {**mesh_type, 'member': mesh_type['meshType']}) for mesh_type in entry['meshTypes']]
                slot_fourteen = field_named_by_terms(terms, {'member': 14, 'ordinalConstant': entry['meshTypes'][-1]['ordinalConstant'] + 1,
                                                             'ordinalCountTerms': 0})
                self.assertEqual(sum(1 for row in rows if any(row[name] for name in names)), rows_with_names)
                self.assertEqual(sum(1 for row in rows if row[slot_fourteen]), 0)


class CasterMeshClassTests(unittest.TestCase):
    def test_every_caster_mesh_class_is_a_lineage_warrior_class_this_repository_already_knows(self):
        sources = json.loads((ROOT / 'docs' / 'parts' / 'player-characters' / 'character-class-sources.json').read_bytes())
        known_classes = {entry['class'] for entry in sources['candidates']['classDefaults']}
        for entry in committed_document()['casterIndexedRoutes']:
            with self.subTest(entry['role']):
                self.assertEqual([mesh_type['meshType'] for mesh_type in entry['meshTypes']], list(range(14)))
                self.assertLessEqual({mesh_type['meshClass'] for mesh_type in entry['meshTypes']}, known_classes)
                self.assertEqual(len({mesh_type['meshClass'] for mesh_type in entry['meshTypes']}), 14)


if __name__ == '__main__':
    unittest.main()
