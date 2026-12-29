import copy
from pathlib import Path
import re
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from native_catalog.table_layouts.all_table_layouts import ALL_TABLE_LAYOUTS
from actors.actor_sound_bindings import actor_sound_selections, build_actor_sound_recipe, skill_sound_row_actor_row, skill_sound_row_key
from actors.actor_sound_conversion import bundle_store_state
from actors.combat_role_routes import bind_combat_role_routes, combat_route_table_manifest
from actors.combat_sound_route_recipe import CombatSoundRouteRecipeError, read_combat_sound_route_recipe, validate_combat_sound_route_document
from actors.dat_field_ordinals import descriptor_record_collection
from actors.skill_sound_row_join import (SkillSoundRowJoinError, same_identity_skill_sound_rows, skill_sound_row_identical_pair_reason,
                                         skill_sound_row_identity_match, skill_sound_row_ordinals_by_identity)
from native_assets_lib import combat_audio_bundle
from native_assets_lib.gltf import json_bytes
from native_catalog.tables import interlude_table_layout
from native_catalog.ue2 import FormatError
from native_effect_bundle import _pe32_file_section_reader
from reference_client_guard import REFERENCE_CLIENT_LOCK_PATH, ReferenceClientLockError, require_reference_client
from test_actor_sound_bindings import ActorSoundCorpusFixture

CONVERSION_CLIENT_ROOT = Path('E:/Lineage2-client')
SKILL_SOUND_TABLE = 'skillsoundgrp'
SERIALIZER_FIELD_HEADER = (0x1044ec58, 0x1044ec6c)
SERIALIZER_MEMBER_LOOP_COMPARE_VA = 0x1044ec72
SERIALIZER_MEMBER_LOOP_BODY = (0x1044ec77, 0x1044ece0)
LOADER_MEMBER_LOOP_COMPARE_VA = 0x104736cf
LOADER_MEMBER_LOOP_BODY = (0x104736d8, 0x104738dc)
PLAY_SKILL_SOUND_STAGE_SWITCH_VA = 0x104ee63d
STAGE_ARGUMENT_LOAD_BYTES = bytes.fromhex('8b4510')
STAGE_BLOCK_READ_LIMIT = 0x140
MEMBER_STRIDE_BYTES = 4
SIB_EDI_PLUS_ESI_TIMES_FOUR = 0xb7
DISPLACEMENT_EIGHT_MODE = 1
SIB_FOLLOWS = 4
EDI_REGISTER = 7
PUSH_EDI = 0x57
MEMBER_LITERAL = re.compile(r'[a-z_]+_%d')
MEMBER_STORE = re.compile(rb'(?:\x89[\x44\x4c\x54\x5c\x64\x6c\x74\x7c]|\xd9\x5c)\x9f(.)', re.DOTALL)
SOUND_NAME_LOAD = re.compile(rb'\x8b[\x44\x4c\x54\x5c\x64\x6c\x74\x7c]\xb7(.)', re.DOTALL)
MEMBER_FLOAT_COPY = re.compile(rb'\xd9\x44\xb7(.)\xd9\x5d(.)', re.DOTALL)
VOLUME_DIVISION = re.compile(rb'\xd9\x45(.)\xdc\x35(.{4})', re.DOTALL)
SERVED_SKILLSOUNDGRP_SOURCE_SHA256 = '14c9df542ccb0b342f1fd091b7177438cdf3705fb43581d0fc69b6c9ceeb14f5'
SERVED_SKILLSOUNDGRP_DESCRIPTOR_SHA256 = '5df8b7af1b510daa26008fa4fe91e100253f40161f1f1f9560e3569d539cdef6'
POWER_STRIKE_SERVED_ROW_ORDINAL = 2
POWER_STRIKE_SERVED_VALUES = {'skill_id': 3, 'skill_level': 1, 'spelleffect_sound_1': 'SkillSound.power_strike_cast',
                              'spelleffect_sound_2': 'SkillSound.power_strike_shot', 'spelleffect_sound_vol_1': 250.0, 'spelleffect_sound_rad_1': 40.0,
                              'spelleffect_sound_vol_2': 250.0, 'spelleffect_sound_rad_2': 40.0, 'cast_volume': 250.0, 'cast_rad': 50.0}
EXPLOSION_MEMBER_VALUES = {'spelleffect_sound_3': 'SkillSound.explosion_first', 'spelleffect_sound_vol_3': 101.0, 'spelleffect_sound_rad_3': 102.0,
                           'shoteffect_sound_3': 'SkillSound.explosion_second', 'shoteffect_sound_vol_3': 103.0, 'shoteffect_sound_rad_3': 104.0,
                           'expeffect_sound_3': 'SkillSound.explosion_third', 'expeffect_sound_vol_3': 105.0, 'expeffect_sound_rad_3': 106.0}


def descriptor_fields():
    return [(node.get('name'), node.get('reader')) for node in descriptor_record_collection(interlude_table_layout(ALL_TABLE_LAYOUTS[SKILL_SOUND_TABLE])[1])]


def power_strike_served_row():
    return {name: POWER_STRIKE_SERVED_VALUES.get(name, '' if reader == 'UNICODE' else 0.0) for name, reader in descriptor_fields()}


def lock_equal_engine_reader():
    if not (CONVERSION_CLIENT_ROOT.is_dir() and REFERENCE_CLIENT_LOCK_PATH.is_file()):
        raise unittest.SkipTest(f'the lock-equal client {CONVERSION_CLIENT_ROOT.as_posix()} or the reference client lock is absent')
    try:
        engine_path, _ = require_reference_client(CONVERSION_CLIENT_ROOT).require_equal_file_with_sha256('system/engine.dll')
    except ReferenceClientLockError as error:
        raise unittest.SkipTest(f'the client {CONVERSION_CLIENT_ROOT.as_posix()} is not lock-equal: {error}') from error
    return _pe32_file_section_reader(engine_path.read_bytes())


def relative_target(engine_at_va, va, size):
    return va + size + struct.unpack('<i', engine_at_va(va + size - 4, 4))[0]


def serializer_reads(engine_at_va, start_va, end_va):
    reads, pending, va = [], None, start_va
    while va < end_va:
        code = engine_at_va(va, 4)
        mode, base = code[1] >> 6, code[1] & 7
        if code[0] == PUSH_EDI:
            pending, size = ('field', 0), 1
        elif 0x50 <= code[0] <= 0x56:
            size = 1
        elif code[0] == 0x8b and code[1] == 0x5d:
            size = 3
        elif code[0] == 0x8d and mode == DISPLACEMENT_EIGHT_MODE and base == EDI_REGISTER:
            pending, size = ('field', code[2]), 3
        elif code[0] == 0x8d and mode == DISPLACEMENT_EIGHT_MODE and base == SIB_FOLLOWS and code[2] == SIB_EDI_PLUS_ESI_TIMES_FOUR:
            pending, size = ('member', code[3]), 4
        elif code[0] == 0xe8 and pending is not None:
            reads.append((*pending, relative_target(engine_at_va, va, 5)))
            pending, size = None, 5
        elif code[0] == 0x83 and code[1] == 0xc4:
            size = 3
        else:
            raise AssertionError(f'serializer bytes {code.hex()} at {va:#x} are outside the replayed forms')
        va += size
    return reads


def loop_count(engine_at_va, compare_va, compare_prefix):
    compare = engine_at_va(compare_va, 3)
    if compare[:2] != compare_prefix:
        raise AssertionError(f'{compare_va:#x} holds {compare.hex()}, not the member loop compare')
    return compare[2]


def serialized_field_offsets(engine_at_va):
    header = serializer_reads(engine_at_va, *SERIALIZER_FIELD_HEADER)
    body = serializer_reads(engine_at_va, *SERIALIZER_MEMBER_LOOP_BODY)
    if {kind for kind, _, _ in header} != {'field'} or {kind for kind, _, _ in body} != {'member'}:
        raise AssertionError('the serializer header reads no direct fields or the loop body reads no indexed members')
    if engine_at_va(SERIALIZER_MEMBER_LOOP_BODY[1], 3) != bytes.fromhex('83c601'):
        raise AssertionError('the serializer member loop does not step its index by one')
    count = loop_count(engine_at_va, SERIALIZER_MEMBER_LOOP_COMPARE_VA, b'\x83\xfe')
    return [(offset, target) for _, offset, target in header] + [
        (displacement + MEMBER_STRIDE_BYTES * index, target) for index in range(count) for _, displacement, target in body]


def member_literal(engine_at_va, va):
    try:
        payload = engine_at_va(va, 64)
    except FormatError:
        return None
    end = next((position for position in range(0, len(payload), 2) if payload[position:position + 2] == b'\0\0'), None)
    text = payload[:end].decode('utf-16-le', errors='replace') if end is not None else ''
    return text if MEMBER_LITERAL.fullmatch(text) else None


def loader_names_by_offset(engine_at_va):
    count = loop_count(engine_at_va, LOADER_MEMBER_LOOP_COMPARE_VA, b'\x83\xfb')
    number_load = engine_at_va(LOADER_MEMBER_LOOP_BODY[0], 3)
    if number_load[:2] != b'\x8d\x43':
        raise AssertionError('the loader member loop does not format the member number from its index')
    start, end = LOADER_MEMBER_LOOP_BODY
    body = engine_at_va(start, end - start)
    pushes = [(position, literal) for position in range(len(body) - 4) if body[position] == 0x68
              and (literal := member_literal(engine_at_va, struct.unpack_from('<I', body, position + 1)[0])) is not None]
    names = {}
    for (position, literal), (next_position, _) in zip(pushes, [*pushes[1:], (len(body), None)]):
        stores = MEMBER_STORE.findall(body[position + 5:next_position])
        if len(stores) != 1:
            raise AssertionError(f'the loader stores {literal} {len(stores)} times')
        for index in range(count):
            names[stores[0][0] + MEMBER_STRIDE_BYTES * index] = literal.replace('%d', str(index + number_load[2]))
    return names


def play_skill_sound_stage_targets(engine_at_va):
    if engine_at_va(PLAY_SKILL_SOUND_STAGE_SWITCH_VA, 3) != STAGE_ARGUMENT_LOAD_BYTES:
        raise AssertionError('PlaySkillSound does not switch on its stage argument')
    va, stage, targets = PLAY_SKILL_SOUND_STAGE_SWITCH_VA + 3, 0, {}
    while True:
        subtract = engine_at_va(va, 3)
        if subtract[:2] != b'\x83\xe8':
            raise AssertionError(f'the stage switch at {va:#x} holds {subtract.hex()}')
        stage, va = stage + subtract[2], va + 3
        branch = engine_at_va(va, 6)
        if branch[:2] == b'\x0f\x84':
            targets[stage], va = relative_target(engine_at_va, va, 6), va + 6
        elif branch[0] == 0x75:
            targets[stage] = va + 2
            return targets
        else:
            raise AssertionError(f'the stage switch at {va:#x} holds {branch.hex()}')


def exactly_one(matches, label):
    if len(matches) != 1:
        raise AssertionError(f'{label} matches {len(matches)} times')
    return matches[0]


def stage_member_reads(engine_at_va, target):
    window = engine_at_va(target, STAGE_BLOCK_READ_LIMIT)
    loop_end = next(position for position in range(len(window) - 4)
                    if window[position] == 0xe9 and relative_target(engine_at_va, target + position, 5) == target)
    block = window[:loop_end]
    if block[3:5] != b'\x83\xfe':
        raise AssertionError(f'the stage block at {target:#x} does not loop over members')
    slots = {slot: displacement[0] for displacement, slot in MEMBER_FLOAT_COPY.findall(block)}
    division = exactly_one(list(VOLUME_DIVISION.finditer(block)), f'the volume division at {target:#x}')
    radius_slot = exactly_one([slot for slot in slots if slot != division[1]], f'the radius copy at {target:#x}')
    radius_argument = re.search(rb'\xd9\x45' + re.escape(radius_slot) + rb'\xd9\x5c\x24', block)
    if radius_argument is None or radius_argument.start() > division.start():
        raise AssertionError(f'the stage block at {target:#x} passes no radius argument before the volume division')
    return {'count': block[5], 'sound': exactly_one(SOUND_NAME_LOAD.findall(block), f'the sound name load at {target:#x}')[0],
            'volume': slots[division[1]], 'radius': slots[radius_slot],
            'divisor': struct.unpack('<d', engine_at_va(struct.unpack('<I', division[2])[0], 8))[0]}


class SkillSoundColumnProofTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        engine_at_va = lock_equal_engine_reader()
        cls.descriptor_fields = descriptor_fields()
        cls.serialized = serialized_field_offsets(engine_at_va)
        cls.native_names = loader_names_by_offset(engine_at_va)
        cls.stage_reads = {stage: stage_member_reads(engine_at_va, target) for stage, target in play_skill_sound_stage_targets(engine_at_va).items()}

    def served_offsets(self):
        return {name: offset for (name, _), (offset, _) in zip(self.descriptor_fields, self.serialized)}

    def played_member_quantities(self):
        return {reads[quantity] + MEMBER_STRIDE_BYTES * member: (stage, member, quantity) for stage, reads in self.stage_reads.items()
                for member in range(reads['count']) for quantity in ('sound', 'volume', 'radius')}

    def served_member_roles(self):
        played = self.played_member_quantities()
        return {name: (self.native_names[offset], *played[offset]) for name, offset in self.served_offsets().items() if offset in played}

    def test_the_serializer_reads_the_descriptor_fields_in_order_with_one_reader_call_per_descriptor_reader(self):
        self.assertEqual(len(self.serialized), 29)
        pairs = {(reader, target) for (_, reader), (_, target) in zip(self.descriptor_fields, self.serialized)}
        self.assertEqual(len(pairs), 3)
        self.assertEqual(len({reader for reader, _ in pairs}), 3)
        self.assertEqual(len({target for _, target in pairs}), 3)
        self.assertEqual([offset for offset, _ in self.serialized[:2]], [0, 4])

    def test_play_skill_sound_plays_three_members_per_stage_and_divides_each_volume_by_255(self):
        self.assertEqual(sorted(self.stage_reads), [1, 2, 3])
        self.assertEqual({(reads['count'], reads['divisor']) for reads in self.stage_reads.values()}, {(3, 255.0)})
        self.assertEqual({stage: (reads['sound'], reads['volume'], reads['radius']) for stage, reads in self.stage_reads.items()},
                         {1: (0x08, 0x2c, 0x38), 2: (0x14, 0x44, 0x50), 3: (0x20, 0x5c, 0x68)})

    def test_every_served_member_column_is_one_named_native_member_played_by_one_stage(self):
        member_offsets = [offset for offset, _ in self.serialized[2:]]
        self.assertEqual(sorted(member_offsets), sorted(self.played_member_quantities()))
        self.assertEqual(sorted(member_offsets), sorted(self.native_names))

    def test_served_spelleffect_sound_2_is_native_shoteffect_sound_1_played_by_stage_2(self):
        roles = self.served_member_roles()
        self.assertEqual({name: roles[name] for name in ('spelleffect_sound_1', 'spelleffect_sound_vol_1', 'spelleffect_sound_rad_1',
                                                         'spelleffect_sound_2', 'spelleffect_sound_vol_2', 'spelleffect_sound_rad_2')}, {
            'spelleffect_sound_1': ('spelleffect_sound_1', 1, 0, 'sound'), 'spelleffect_sound_vol_1': ('spelleffect_sound_vol_1', 1, 0, 'volume'),
            'spelleffect_sound_rad_1': ('spelleffect_sound_rad_1', 1, 0, 'radius'), 'spelleffect_sound_2': ('shoteffect_sound_1', 2, 0, 'sound'),
            'spelleffect_sound_vol_2': ('shoteffect_sound_vol_1', 2, 0, 'volume'), 'spelleffect_sound_rad_2': ('shoteffect_sound_rad_1', 2, 0, 'radius')})

    def test_every_staged_recipe_member_is_the_byte_derived_column_and_row_member(self):
        names = [name for name, _ in self.descriptor_fields]
        roles, offsets = self.served_member_roles(), self.served_offsets()
        entries = [entry for entry in read_combat_sound_route_recipe(ROOT)['document']['routes'] if entry['table'] == SKILL_SOUND_TABLE]
        self.assertEqual(sorted(entry['stage'] for entry in entries), [1, 2, 3])
        for entry in entries:
            for member in entry['members']:
                for quantity, ordinal_record in (('sound', member), ('volume', member['volume']), ('radius', member['radius'])):
                    with self.subTest(role=entry['role'], member=member['member'], quantity=quantity):
                        name = names[ordinal_record['ordinalConstant']]
                        self.assertEqual(roles[name][1:], (entry['stage'], member['member'], quantity))
                        self.assertEqual(offsets[name], int(ordinal_record['rowMember'], 16))
                        self.assertEqual(ordinal_record['datFieldOrdinal'], str(ordinal_record['ordinalConstant']))


class PowerStrikeSkillSoundJoinTests(ActorSoundCorpusFixture):
    def power_strike_binding(self):
        row = power_strike_served_row()
        manifest = combat_route_table_manifest(SKILL_SOUND_TABLE, SERVED_SKILLSOUNDGRP_DESCRIPTOR_SHA256, interlude_table_layout(ALL_TABLE_LAYOUTS[SKILL_SOUND_TABLE])[1],
                                               [row], lambda reference: True)
        return row, bind_combat_role_routes(manifest, None, read_combat_sound_route_recipe(ROOT))

    def test_the_power_strike_members_join_their_stage_volume_and_radius_columns(self):
        row, binding = self.power_strike_binding()
        actor_row = skill_sound_row_actor_row(POWER_STRIKE_SERVED_ROW_ORDINAL, row, [])
        selections = actor_sound_selections(skill_sound_row_key(POWER_STRIKE_SERVED_ROW_ORDINAL), actor_row, binding, row)
        self.assertEqual([(selection['id'], selection['roles'], selection['nativeNumeric']) for selection in selections], [
            ('skill-sound-row-2-skillsoundgrp-cast-member-0', {'cast': 'spelleffect_sound_1'},
             {'soundVolume': 'spelleffect_sound_vol_1', 'soundRadius': 'spelleffect_sound_rad_1'}),
            ('skill-sound-row-2-skillsoundgrp-shot-member-0', {'shot': 'spelleffect_sound_2'},
             {'soundVolume': 'spelleffect_sound_vol_2', 'soundRadius': 'spelleffect_sound_rad_2'})])
        self.assertEqual([(record['member'], record['stage']) for role in ('cast', 'shot', 'explosion') for record in binding['routes'][role]],
                         [(0, 1), (1, 1), (2, 1), (0, 2), (1, 2), (2, 2), (0, 3), (1, 3), (2, 3)])

    def test_the_power_strike_bundle_manifest_carries_skill_level_volume_and_radius_per_member(self):
        row, binding = self.power_strike_binding()
        recipe = build_actor_sound_recipe('skill-sound-row:2', [skill_sound_row_actor_row(POWER_STRIKE_SERVED_ROW_ORDINAL, row, [])], [row],
                                          {SKILL_SOUND_TABLE: binding},
                                          self.recipe_inputs(SKILL_SOUND_TABLE, 'skillsound', [
                                              *({**row, 'skill_id': 0, 'skill_level': ordinal} for ordinal in range(POWER_STRIKE_SERVED_ROW_ORDINAL)), row]))
        self.write('lane/recipe.json', json_bytes(recipe))
        manifest, _, _ = combat_audio_bundle.prepare(self.root, self.root / 'lane/recipe.json')
        self.assertEqual([(selection['skillId'], selection['level'], list(selection['roles']), selection['numeric'],
                           [slot['reference'] for role in selection['roles'].values() for slot in role['slots']])
                          for selection in manifest['selections']], [
            (3, 1, ['cast'], {'soundVolume': 250.0, 'soundRadius': 40.0}, ['SkillSound.power_strike_cast']),
            (3, 1, ['shot'], {'soundVolume': 250.0, 'soundRadius': 40.0}, ['SkillSound.power_strike_shot'])])
        self.assertEqual(manifest['selections'][1]['numericSource']['soundVolume'],
                         {'decodedField': 'spelleffect_sound_vol_2', 'sourcePointer': '/data/skillsound/2/spelleffect_sound_vol_2'})

    def test_a_row_naming_dat_4_13_and_22_binds_three_explosion_members_each_with_its_own_volume_and_radius(self):
        row, binding = self.power_strike_binding()
        row = {**row, **EXPLOSION_MEMBER_VALUES}
        recipe = build_actor_sound_recipe('skill-sound-row:2', [skill_sound_row_actor_row(POWER_STRIKE_SERVED_ROW_ORDINAL, row, [])], [row],
                                          {SKILL_SOUND_TABLE: binding},
                                          self.recipe_inputs(SKILL_SOUND_TABLE, 'skillsound', [
                                              *({**row, 'skill_id': 0, 'skill_level': ordinal} for ordinal in range(POWER_STRIKE_SERVED_ROW_ORDINAL)), row]))
        self.write('lane/recipe.json', json_bytes(recipe))
        manifest, _, _ = combat_audio_bundle.prepare(self.root, self.root / 'lane/recipe.json')
        explosion = [selection for selection in manifest['selections'] if 'explosion' in selection['roles']]
        self.assertEqual([(selection['id'], selection['roles']['explosion']['field'], selection['numeric'],
                           [slot['reference'] for slot in selection['roles']['explosion']['slots']]) for selection in explosion], [
            ('skill-sound-row-2-skillsoundgrp-explosion-member-0', 'spelleffect_sound_3', {'soundVolume': 101.0, 'soundRadius': 102.0},
             ['SkillSound.explosion_first']),
            ('skill-sound-row-2-skillsoundgrp-explosion-member-1', 'shoteffect_sound_3', {'soundVolume': 103.0, 'soundRadius': 104.0},
             ['SkillSound.explosion_second']),
            ('skill-sound-row-2-skillsoundgrp-explosion-member-2', 'expeffect_sound_3', {'soundVolume': 105.0, 'soundRadius': 106.0},
             ['SkillSound.explosion_third'])])
        self.assertEqual(explosion[2]['numericSource']['soundRadius'],
                         {'decodedField': 'expeffect_sound_rad_3', 'sourcePointer': '/data/skillsound/2/expeffect_sound_rad_3'})
        self.assertEqual([entry['reason'] for entry in binding['unroutedFields']],
                         ['skill-sound-caster-index-unresolved:cast', 'skill-sound-caster-index-unresolved:shot'])

    def test_the_catalog_record_of_a_skill_sound_row_bundle_carries_its_skill_id_level_row_ordinal_and_the_stage_of_each_role(self):
        row, binding = self.power_strike_binding()
        outputs = [{'path': f'l2/combat-audio/{"a" * 64}/manifest.json', 'bytes': 10, 'sha256': 'a' * 64}]
        skill_config = {'actorRows': [skill_sound_row_actor_row(POWER_STRIKE_SERVED_ROW_ORDINAL, row, [])], 'routes': {SKILL_SOUND_TABLE: binding}}
        skill_state = bundle_store_state('skill-sound-row:2', {'config': skill_config, 'outputs': outputs, 'gapRows': []})
        npc_row = {'table': 'npcgrp', 'kind': 'actor', 'match': [{'pointer': '/npc_id', 'value': 20001}]}
        npc_state = bundle_store_state('npc:20001', {'config': {'actorRows': [npc_row]}, 'outputs': outputs, 'gapRows': []})
        self.assertEqual({key: skill_state.combat_audio_record[key] for key in ('id', 'skillId', 'level', 'rowOrdinal', 'stageByRole')},
                         {'id': 'actor-sounds:skill-sound-row:2', 'skillId': 3, 'level': 1, 'rowOrdinal': POWER_STRIKE_SERVED_ROW_ORDINAL,
                          'stageByRole': {'cast': 1, 'shot': 2, 'explosion': 3}})
        self.assertEqual(set(npc_state.combat_audio_record), {'id', 'manifest', 'manifestBytes', 'manifestSha256'})

    def duplicate_pair_manifest(self, rows, row_ordinal, actor_row):
        _, binding = self.power_strike_binding()
        recipe = build_actor_sound_recipe(skill_sound_row_key(row_ordinal), [actor_row], [rows[row_ordinal]], {SKILL_SOUND_TABLE: binding},
                                          self.recipe_inputs(SKILL_SOUND_TABLE, 'skillsound', rows))
        self.write('lane/recipe.json', json_bytes(recipe))
        return combat_audio_bundle.prepare(self.root, self.root / 'lane/recipe.json')[0]

    def test_each_row_of_a_duplicate_skill_and_level_pair_builds_its_own_row_through_its_distinguishing_sound_column(self):
        rows = [power_strike_served_row(), {**power_strike_served_row(), 'spelleffect_sound_1': 'SkillSound.power_strike_shot'}]
        for row_ordinal in (0, 1):
            with self.subTest(row_ordinal=row_ordinal):
                actor_row = skill_sound_row_actor_row(row_ordinal, rows[row_ordinal], [rows[1 - row_ordinal]])
                self.assertEqual(actor_row['match'][2:], [{'pointer': '/spelleffect_sound_1', 'value': rows[row_ordinal]['spelleffect_sound_1']}])
                manifest = self.duplicate_pair_manifest(rows, row_ordinal, actor_row)
                self.assertEqual({(selection['rowOrdinal'], selection['sourcePointer']) for selection in manifest['selections']},
                                 {(actor_row['rowOrdinal'], f'/data/skillsound/{row_ordinal}')})
                self.assertEqual(manifest['selections'][0]['roles']['cast']['slots'][0]['reference'], rows[row_ordinal]['spelleffect_sound_1'])

    def test_a_pair_that_differs_only_in_a_number_column_is_refused_by_the_row_match(self):
        rows = [power_strike_served_row(), {**power_strike_served_row(), 'cast_volume': 200.0}]
        self.assertIsNone(skill_sound_row_identical_pair_reason(rows[0], [rows[1]]))
        with self.assertRaisesRegex(SkillSoundRowJoinError, 'skill 3 level 1 shares every sound name column with 1 other rows'):
            skill_sound_row_actor_row(0, rows[0], [rows[1]])

    def test_an_identical_pair_is_named_by_its_reason_and_the_builder_refuses_both_rows(self):
        rows = [power_strike_served_row(), power_strike_served_row()]
        for row_ordinal in (0, 1):
            with self.subTest(row_ordinal=row_ordinal):
                self.assertEqual(skill_sound_row_identical_pair_reason(rows[row_ordinal], [rows[1 - row_ordinal]]),
                                 'skillsound-row-identical-pair-ordinal-unrecorded:2')
                actor_row = {**skill_sound_row_actor_row(row_ordinal, rows[row_ordinal], []), 'match': skill_sound_row_identity_match(rows[row_ordinal])}
                with self.assertRaisesRegex(ValueError, r'Selected skillsoundgrp row is missing or ambiguous \(2 matches\)'):
                    self.duplicate_pair_manifest(rows, row_ordinal, actor_row)

    def same_identity_group(self, distinguishing_fields):
        return [power_strike_served_row(), *({**power_strike_served_row(), field: f'SkillSound.{field}'} for field in distinguishing_fields)]

    def test_each_row_of_a_three_row_group_selects_only_itself_within_the_builder_condition_limit(self):
        rows = self.same_identity_group(['spelleffect_sound_3', 'shoteffect_sound_1'])
        ordinals_by_identity = skill_sound_row_ordinals_by_identity(rows)
        for row_ordinal in range(len(rows)):
            with self.subTest(row_ordinal=row_ordinal):
                actor_row = skill_sound_row_actor_row(row_ordinal, rows[row_ordinal], same_identity_skill_sound_rows(rows, ordinals_by_identity, row_ordinal))
                self.assertEqual(combat_audio_bundle.RowSelector(rows, SKILL_SOUND_TABLE).ordinal(actor_row['match']), row_ordinal)

    def test_a_row_whose_match_needs_more_conditions_than_the_builder_takes_is_refused_by_the_row_match(self):
        rows = self.same_identity_group(['spelleffect_sound_3', 'shoteffect_sound_1', 'shoteffect_sound_3'])
        same_identity_rows = same_identity_skill_sound_rows(rows, skill_sound_row_ordinals_by_identity(rows), 0)
        with self.assertRaisesRegex(SkillSoundRowJoinError, 'skill 3 level 1 needs 5 match conditions that the combat audio builder refuses'):
            skill_sound_row_actor_row(0, rows[0], same_identity_rows)

    def test_a_staged_member_whose_volume_column_is_missing_leaves_its_role_unresolved(self):
        row, _ = self.power_strike_binding()
        recipe = copy.deepcopy(read_combat_sound_route_recipe(ROOT))
        cast = next(entry for entry in recipe['document']['routes'] if entry['table'] == SKILL_SOUND_TABLE and entry['role'] == 'cast')
        cast['members'][0]['volume']['ordinalConstant'] = 99
        manifest = combat_route_table_manifest(SKILL_SOUND_TABLE, SERVED_SKILLSOUNDGRP_DESCRIPTOR_SHA256, interlude_table_layout(ALL_TABLE_LAYOUTS[SKILL_SOUND_TABLE])[1],
                                               [row], lambda reference: True)
        self.assertEqual(bind_combat_role_routes(manifest, None, recipe)['unresolved']['cast']['detail'],
                         'recipe member 0 at DAT field 5 matches 0 decoded skillsoundgrp fields')


class StagedRouteRecipeRefusalTests(unittest.TestCase):
    def staged_entry(self, document):
        return next(entry for entry in document['routes'] if entry['table'] == SKILL_SOUND_TABLE and entry['role'] == 'shot')

    def test_a_staged_member_without_its_radius_or_an_unstaged_member_with_a_volume_is_refused(self):
        document = copy.deepcopy(read_combat_sound_route_recipe(ROOT)['document'])
        del self.staged_entry(document)['members'][2]['radius']
        with self.assertRaisesRegex(CombatSoundRouteRecipeError, 'shot member 2 must hold'):
            validate_combat_sound_route_document(document)
        document = copy.deepcopy(read_combat_sound_route_recipe(ROOT)['document'])
        del self.staged_entry(document)['stage']
        with self.assertRaisesRegex(CombatSoundRouteRecipeError, 'shot member 0 must hold'):
            validate_combat_sound_route_document(document)

    def test_a_stage_below_one_or_a_volume_without_its_ordinal_is_refused(self):
        document = copy.deepcopy(read_combat_sound_route_recipe(ROOT)['document'])
        self.staged_entry(document)['stage'] = 0
        with self.assertRaisesRegex(CombatSoundRouteRecipeError, 'needs a stage number of at least 1'):
            validate_combat_sound_route_document(document)
        document = copy.deepcopy(read_combat_sound_route_recipe(ROOT)['document'])
        self.staged_entry(document)['members'][1]['volume']['ordinalConstant'] = '16'
        with self.assertRaisesRegex(CombatSoundRouteRecipeError, 'shot member 1 volume needs an ordinalConstant'):
            validate_combat_sound_route_document(document)

    def test_a_staged_route_with_one_member_or_outside_a_skill_sound_table_is_refused(self):
        document = copy.deepcopy(read_combat_sound_route_recipe(ROOT)['document'])
        del self.staged_entry(document)['members'][1:]
        with self.assertRaisesRegex(CombatSoundRouteRecipeError, 'shot stages members outside a skill sound table or fewer than two members'):
            validate_combat_sound_route_document(document)
        document = copy.deepcopy(read_combat_sound_route_recipe(ROOT)['document'])
        weapon = next(entry for entry in document['routes'] if entry['table'] == 'weapongrp')
        weapon['stage'] = 1
        weapon['members'] = copy.deepcopy(self.staged_entry(document)['members'])
        with self.assertRaisesRegex(CombatSoundRouteRecipeError, 'weapongrp/attackItem stages members outside a skill sound table'):
            validate_combat_sound_route_document(document)


if __name__ == '__main__':
    unittest.main()
