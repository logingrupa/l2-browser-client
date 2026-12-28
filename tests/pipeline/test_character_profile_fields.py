import hashlib
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from actors.character_requests import (ACTOR_CLASS_DEFAULT_BONE_FIELDS, CLASS_TEMPLATE_MAPPING_UNDECODED_REASON, HEAD_BONE_FIELD,
                                       build_character_request, character_profile_fields)
from actors.pawn_pre_pivot import pre_pivot_zero_source
from test_character_requests import (ANIMATION_FAMILIES_RECIPE_PATH, ANIMATION_FAMILIES_RECIPE_SHA256, CLASS_PACKAGE_SHA256, JOINED_CLASS,
                                     SYNTHETIC_ANIMATION_RATES, SYNTHETIC_FAMILY_SOURCE, SYNTHETIC_GETTERS, SYNTHETIC_HAND_VALUES, character_sources,
                                     class_definitions, joined_actor_class, synthetic_animation_families, synthetic_chargrp_row)

RESOLVED_COLLISION_CLASS = {JOINED_CLASS: {'properties': {'CollisionHeight': 23.0, 'CollisionRadius': 9.0, 'DrawScale': 1.0,
                                                          'DrawScale3D': {'X': 1.0, 'Y': 1.0, 'Z': 1.0}}, 'nativeSuperClass': None}}
UNREAD_BONES = dict.fromkeys(ACTOR_CLASS_DEFAULT_BONE_FIELDS)
PLAYER_MESH_TYPE_BONES = json.loads((ROOT / 'tests/fixtures/players/weapon-attach-player-mesh-type-bones.json').read_text(encoding='utf-8'))
PLAYER_MESH_TYPE_BONES_DELIVERY = Path(PLAYER_MESH_TYPE_BONES['source']['file'])


def player_mesh_type_bone_rows(player_mesh_types):
    return [{'meshType': entry['meshType'], 'class': entry['class'],
             'boneProperties': {field: bone['name'] for field, bone in entry['boneProperties'].items()}} for entry in player_mesh_types]


class CharacterCollisionChainTests(unittest.TestCase):
    def profile(self, definitions, animation_families=None):
        return character_profile_fields(joined_actor_class(definitions[JOINED_CLASS]['properties']), class_definitions(definitions),
                                        animation_families or synthetic_animation_families())

    def test_the_families_come_from_the_recipe_by_weapon_slot_and_the_profile_resolves_with_collision_and_the_required_families(self):
        profile = self.profile(RESOLVED_COLLISION_CLASS, synthetic_animation_families(JOINED_CLASS))
        families = profile['animationFamilies']
        self.assertEqual({key: families[key] for key in ('recipe', 'recipeSha256', 'familySource', 'meshType', 'section', 'getters')},
                         {'recipe': ANIMATION_FAMILIES_RECIPE_PATH, 'recipeSha256': ANIMATION_FAMILIES_RECIPE_SHA256,
                          'familySource': SYNTHETIC_FAMILY_SOURCE, 'meshType': 0, 'section': 'SyntheticFighter', 'getters': SYNTHETIC_GETTERS})
        self.assertEqual([slot['weaponType'] for slot in families['byWeaponType']], ['WT_HAND', 'WT_THROW'])
        self.assertEqual(families['byWeaponType'][0]['values'], SYNTHETIC_HAND_VALUES)
        self.assertEqual((profile['status'], profile['reason']), ('resolved', None))

    def test_the_rate_arrays_of_the_class_section_come_from_the_recipe_with_its_localization_source(self):
        profile = self.profile(RESOLVED_COLLISION_CLASS, synthetic_animation_families(JOINED_CLASS))
        self.assertEqual(profile['animationRates'], {'source': SYNTHETIC_FAMILY_SOURCE, 'section': 'SyntheticFighter', 'arrays': SYNTHETIC_ANIMATION_RATES})
        self.assertIsNone(self.profile(RESOLVED_COLLISION_CLASS)['animationRates'])

    def test_a_pivot_no_class_of_the_chain_authors_is_the_zero_rw2_q5_reads_live_with_the_checked_chain(self):
        pivot = self.profile({JOINED_CLASS: {**RESOLVED_COLLISION_CLASS[JOINED_CLASS], 'nativeSuperClass': 'Engine.Actor'},
                              'Engine.Actor': {'properties': {}, 'nativeSuperClass': None}})['presentation']['prePivot']
        self.assertEqual(pivot, {'value': {'X': 0, 'Y': 0, 'Z': 0}, 'classChain': [JOINED_CLASS, 'Engine.Actor'], **pre_pivot_zero_source()})
        self.assertEqual(pivot['answer'], 'RW-2 q5')

    def test_an_authored_pivot_keeps_its_class_and_carries_no_zero_source(self):
        authored = {JOINED_CLASS: {**RESOLVED_COLLISION_CLASS[JOINED_CLASS],
                                   'properties': {**RESOLVED_COLLISION_CLASS[JOINED_CLASS]['properties'], 'PrePivot': {'X': 0.0, 'Y': 0.0, 'Z': 0.0}}}}
        self.assertEqual(self.profile(authored)['presentation']['prePivot'], {'value': {'X': 0.0, 'Y': 0.0, 'Z': 0.0}, 'class': JOINED_CLASS})

    def test_a_missing_hand_value_of_a_required_family_names_that_family(self):
        hand_values = {**SYNTHETIC_HAND_VALUES, 'Atk01AnimName': None}
        profile = self.profile(RESOLVED_COLLISION_CLASS, synthetic_animation_families(JOINED_CLASS, hand_values))
        self.assertEqual((profile['status'], profile['reason']), ('gap', 'actor-default-unresolved:Atk01AnimName'))

    def test_a_class_absent_from_the_recipe_keeps_the_wait_animation_gap(self):
        profile = self.profile(RESOLVED_COLLISION_CLASS)
        self.assertEqual((profile['animationFamilies'], profile['reason']), (None, 'actor-default-unresolved:WaitAnimName'))

    def test_declared_values_are_copied_exactly_and_an_omitted_value_comes_from_the_declared_parent(self):
        profile = self.profile({JOINED_CLASS: {'properties': {'CollisionHeight': 23.0001}, 'nativeSuperClass': 'LineageWarrior.LineagePawn'},
                                'LineageWarrior.LineagePawn': {'properties': {'CollisionRadius': 9.999}, 'nativeSuperClass': None}})
        self.assertEqual(profile['collision'], {'collisionRadius': {'value': 9.999, 'class': 'LineageWarrior.LineagePawn'},
                                                'collisionHeight': {'value': 23.0001, 'class': JOINED_CLASS}})
        self.assertEqual(profile['reason'], 'actor-default-unresolved:WaitAnimName')
        self.assertEqual(profile['actorClassDefaults'], {'class': JOINED_CLASS, 'classPackageSha256': CLASS_PACKAGE_SHA256, **UNREAD_BONES})

    def test_the_class_default_bones_are_inherited_from_the_declaring_ancestor_and_a_leaf_declaration_wins(self):
        profile = self.profile({JOINED_CLASS: {'properties': {'HeadBone': 'Leaf_Head', 'LeftArmBone': 'Leaf_L_Arm'},
                                               'nativeSuperClass': 'LineageWarrior.LineagePawn'},
                                'LineageWarrior.LineagePawn': {'properties': {'HeadBone': 'Parent_Head', 'RightHandBone': 'Parent_R_Hand',
                                                                              'LeftHandBone': 'Parent_L_Hand', 'RightArmBone': 'Parent_R_Arm',
                                                                              'LeftArmBone': 'Parent_L_Arm'},
                                                               'nativeSuperClass': None}})
        self.assertEqual(profile['actorClassDefaults'], {'class': JOINED_CLASS, 'classPackageSha256': CLASS_PACKAGE_SHA256,
                                                         'HeadBone': 'Leaf_Head', 'RightHandBone': 'Parent_R_Hand', 'LeftHandBone': 'Parent_L_Hand',
                                                         'RightArmBone': 'Parent_R_Arm', 'LeftArmBone': 'Leaf_L_Arm'})

    def test_a_bone_absent_or_empty_through_the_whole_ancestry_stays_null_beside_the_bones_that_are_read(self):
        profile = self.profile({JOINED_CLASS: {'properties': {'HeadBone': 'Leaf_Head', 'RightHandBone': 'Leaf_R_Hand', 'LeftHandBone': ''},
                                               'nativeSuperClass': 'Engine.Pawn'},
                                'Engine.Pawn': {'properties': {'RightArmBone': 'Pawn_R_Arm'}, 'nativeSuperClass': None}})
        self.assertEqual(profile['actorClassDefaults'], {'class': JOINED_CLASS, 'classPackageSha256': CLASS_PACKAGE_SHA256,
                                                         'HeadBone': 'Leaf_Head', 'RightHandBone': 'Leaf_R_Hand', 'LeftHandBone': None,
                                                         'RightArmBone': 'Pawn_R_Arm', 'LeftArmBone': None})

    def test_a_value_absent_through_the_whole_ancestry_stays_actor_default_unresolved(self):
        profile = self.profile({JOINED_CLASS: {'properties': {'CollisionHeight': 22.5}, 'nativeSuperClass': 'Engine.Pawn'},
                                'Engine.Pawn': {'properties': {}, 'nativeSuperClass': None}})
        self.assertEqual(profile['reason'], 'actor-default-unresolved:CollisionRadius')
        self.assertEqual(profile['collision']['collisionRadius']['classChain'], [JOINED_CLASS, 'Engine.Pawn'])

    def test_an_undecoded_class_template_row_keeps_null_collision_and_no_converter_reads_a_previous_value(self):
        row = synthetic_chargrp_row()
        generated = build_character_request(row, 1, None, character_sources([row, row]))
        self.assertEqual((generated['profileFields']['reason'], generated['profileFields']['collision'], generated['profileFields']['animationRates']),
                         (CLASS_TEMPLATE_MAPPING_UNDECODED_REASON, None, None))
        for module in ('character_requests.py', 'character_conversion.py', 'character_census.py', 'convert_actors.py'):
            self.assertNotIn('previousValue', (ROOT / 'scripts' / 'actors' / module).read_text(encoding='utf-8'))


class PlayerMeshTypeBoneCrossCheckTests(unittest.TestCase):
    def test_the_bone_fields_read_are_the_head_bone_and_the_four_bone_properties_of_every_player_mesh_type(self):
        self.assertEqual(len(PLAYER_MESH_TYPE_BONES['classes']), 14)
        for entry in PLAYER_MESH_TYPE_BONES['classes']:
            with self.subTest(player_class=entry['class']):
                self.assertEqual(ACTOR_CLASS_DEFAULT_BONE_FIELDS, (HEAD_BONE_FIELD, *entry['boneProperties']))

    def test_each_player_class_reads_the_bone_names_the_native_getters_read(self):
        for entry in PLAYER_MESH_TYPE_BONES['classes']:
            actor_class = {'class': entry['class'], 'packageSha256': CLASS_PACKAGE_SHA256, 'properties': entry['boneProperties']}
            definitions = {entry['class']: {'properties': entry['boneProperties'], 'nativeSuperClass': None}}
            with self.subTest(player_class=entry['class']):
                class_defaults = character_profile_fields(actor_class, class_definitions(definitions), synthetic_animation_families())['actorClassDefaults']
                self.assertEqual(class_defaults, {'class': entry['class'], 'classPackageSha256': CLASS_PACKAGE_SHA256, HEAD_BONE_FIELD: None,
                                                  **entry['boneProperties']})

    @unittest.skipUnless(PLAYER_MESH_TYPE_BONES_DELIVERY.is_file(), 'the REA Phase 3 Q7 weapon-attach-bones delivery is not on this machine')
    def test_the_fixture_equals_the_pinned_delivery_bone_properties(self):
        delivered_bytes = PLAYER_MESH_TYPE_BONES_DELIVERY.read_bytes()
        self.assertEqual(hashlib.sha256(delivered_bytes).hexdigest(), PLAYER_MESH_TYPE_BONES['source']['sha256'])
        self.assertEqual(player_mesh_type_bone_rows(json.loads(delivered_bytes)['playerMeshTypes']), PLAYER_MESH_TYPE_BONES['classes'])


if __name__ == '__main__':
    unittest.main()
