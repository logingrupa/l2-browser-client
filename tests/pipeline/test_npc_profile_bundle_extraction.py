from collections import Counter
import hashlib
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))
import native_actor_profiles as profiles
from actors import animation_rate_rows, pawn_pre_pivot
from actors.animation_clip_name_matching import CLIP_NAME_CASE_RULE
from actors.npc_profile_model_clip_pins import MODEL_CATALOG_ID_FIELD
from native_catalog.ue2 import FormatError
from test_character_animation_family_recipe import encoded_localization


SYNTHETIC_MESH_PACKAGE_PATH = 'animations/LineageMonsters.ukx'
RESOLVED_ACTOR_PROPERTIES = {'DrawScale': 1.0, 'DrawScale3D': {'X': 1.0, 'Y': 1.0, 'Z': 1.0}, 'CollisionRadius': 10.0, 'CollisionHeight': 15.0,
                             'bCanJump': True}


class SyntheticDefaultReader:
    def __init__(self, client, packages, work, save, decompile_cache):
        assert decompile_cache is None
        self.definitions = {}
        for qualified_name, parent, properties in (
                ('Core.Object', None, {}), ('Engine.Actor', 'Core.Object', {}),
                ('LineageMonster.resolved', 'Engine.Actor', RESOLVED_ACTOR_PROPERTIES),
                ('LineageMonster.no_height', 'Engine.Actor', {key: value for key, value in RESOLVED_ACTOR_PROPERTIES.items() if key != 'CollisionHeight'})):
            self.definitions[qualified_name.casefold()] = {'object': qualified_name, 'nativeSuperClass': parent, 'effectiveProperties': properties,
                                                           'source': {'package': 'system/LineageMonster.u', 'packageSha256': 'e' * 64}}

    def get(self, reference):
        return self.definitions[reference.casefold()]


def synthetic_source_packages(export_objects):
    exports_by_package = {}
    for export_object in export_objects:
        exports_by_package.setdefault(export_object.split('.')[0].casefold(), []).append({'object': export_object})

    class SyntheticSourcePackages:
        def __init__(self, client):
            pass

        def get(self, package_name):
            return None, SimpleNamespace(exports=exports_by_package.get(package_name.casefold(), []))

        def resolve(self, reference, expected_class):
            _, package = self.get(reference.split('.')[0])
            export = next(item for item in package.exports if item['object'].casefold() == reference.casefold())
            return {'reference': reference, 'object': export['object'], 'resolution': 'exact-qualified-object',
                    'package': SYNTHETIC_MESH_PACKAGE_PATH, 'packageSha256': 'd' * 64}, package, export

    return SyntheticSourcePackages


class SyntheticSourceFile:
    def __init__(self, relative_path, read_paths=None):
        self.relative_path, self.read_paths = relative_path, read_paths

    def stat(self):
        return SimpleNamespace(st_size=1)

    def read_bytes(self):
        if self.relative_path in SYNTHETIC_CLASS_LOCALIZATION_BYTES:
            return SYNTHETIC_CLASS_LOCALIZATION_BYTES[self.relative_path]
        self.read_paths.append(self.relative_path)
        return self.relative_path.encode('utf-8')


RESOLVED_PROFILE = {'npcId': 41, 'expectedName': 'Resolved', 'expectedMesh': 'LineageMonsters.resolved_m00',
                    'expectedActorClass': 'LineageMonster.resolved', 'modelCatalogId': 'npc-model:' + 'a' * 64}
NO_HEIGHT_PROFILE = {'npcId': 42, 'expectedName': 'No height', 'expectedMesh': 'LineageMonsters.no_height_m00',
                     'expectedActorClass': 'LineageMonster.no_height', 'modelCatalogId': 'npc-model:' + 'b' * 64}
SYNTHETIC_EXPORT_OBJECTS = ('LineageMonster.resolved', 'LineageMonster.no_height', 'LineageMonsters.resolved_m00', 'LineageMonsters.no_height_m00')


SYNTHETIC_CLASS_LOCALIZATION_PATH = 'system/LineageMonster.int'
SYNTHETIC_CLASS_LOCALIZATION_BYTES = {SYNTHETIC_CLASS_LOCALIZATION_PATH: encoded_localization(
    '[resolved]\r\nWaitAnimName[0]=wait\r\nRunAnimName[1]=run_1HS\r\nRunAnimRate[1]=1.25\r\n')}
REFERENCE_SOURCE_SHA256S = {'system/npcgrp.dat': 'a' * 64, 'system/npcname-e.dat': 'b' * 64, SYNTHETIC_MESH_PACKAGE_PATH: 'd' * 64,
                            'system/LineageMonster.u': 'e' * 64,
                            SYNTHETIC_CLASS_LOCALIZATION_PATH: hashlib.sha256(SYNTHETIC_CLASS_LOCALIZATION_BYTES[SYNTHETIC_CLASS_LOCALIZATION_PATH]).hexdigest()}
DECODED_TABLE_PAYLOADS = {'system/npcgrp.dat': b'decoded npcgrp', 'system/npcname-e.dat': b'decoded npcname'}
SYNTHETIC_MODEL_CLIP_NAMES = ('Wait', 'run_1HS')


class ExtractBundleTests(unittest.TestCase):
    def extract_bundle(self, recipe_profiles, export_objects=SYNTHETIC_EXPORT_OBJECTS, reference_source_sha256s=REFERENCE_SOURCE_SHA256S,
                       decoded_table_payloads=DECODED_TABLE_PAYLOADS, clip_names_by_model_catalog_id=None):
        clip_names_by_model_catalog_id = clip_names_by_model_catalog_id or {
            profile[MODEL_CATALOG_ID_FIELD]: list(SYNTHETIC_MODEL_CLIP_NAMES) for profile in recipe_profiles if MODEL_CATALOG_ID_FIELD in profile}
        tables = {name: {'source': source, 'sourceSha256': reference_source_sha256s[source], 'data': {'npc': []},
                         'decodedSha256': hashlib.sha256(DECODED_TABLE_PAYLOADS[source]).hexdigest()}
                  for name, source in (('npcgrp', 'system/npcgrp.dat'), ('npcname', 'system/npcname-e.dat'))}
        self.reference_hash_requests, self.table_reads, self.audited_table_sources = [], [], {}

        def audited_table_spans(pin, table, decoded):
            self.audited_table_sources[pin.name] = table['source']
            return table['source']

        def require_equal_file_with_sha256(relative_path):
            self.reference_hash_requests.append(relative_path)
            return SyntheticSourceFile(relative_path), reference_source_sha256s[relative_path]

        lock = SimpleNamespace(record=lambda relative_path: {'class': 'equal'} if relative_path in reference_source_sha256s else None)
        guard = SimpleNamespace(require_equal_file_with_sha256=require_equal_file_with_sha256, lock=lock,
                                require_equal_file=lambda relative_path: SyntheticSourceFile(relative_path, self.table_reads))
        recipe = {'schemaVersion': 1, 'id': 'interlude:npc-profiles:pack-0123456789abcdef', 'nameTable': 'npcname-e.dat',
                  'sourceUnitsPerMetre': 100, 'profiles': list(recipe_profiles)}
        saved = {}

        def save(name, data):
            saved[name] = data
            return name

        with patch.object(profiles, 'decode_table', side_effect=lambda client, pin, **options: tables[pin.name]), \
                patch.object(profiles, 'SourcePackages', synthetic_source_packages(export_objects)), \
                patch.object(profiles, 'DefaultReader', SyntheticDefaultReader), \
                patch.object(profiles, 'select_exact_npc_rows_without_mesh_substitution', return_value=[(0, {}), (0, {})]), \
                patch.object(profiles, 'decode413', side_effect=lambda raw: (None, decoded_table_payloads[raw.decode('utf-8')])), \
                patch.object(profiles, 'npc_table_row_spans', side_effect=audited_table_spans), \
                patch.object(profiles, 'audited_npc_table_row', return_value={}), \
                patch.object(profiles, 'require_reference_client', return_value=guard), \
                patch.object(profiles, 'file_hash', side_effect=AssertionError('extraction streams no source file again')):
            bundle = profiles._extract_bundle(Path('client'), recipe, Path('output') / '.work', save, clip_names_by_model_catalog_id, None)
        return bundle, json.loads(saved['source/npc-selections.json'])['selections']

    def test_a_profile_with_an_unresolved_actor_default_is_left_out_and_listed_in_excluded_profiles(self):
        bundle, _ = self.extract_bundle([RESOLVED_PROFILE, NO_HEIGHT_PROFILE])
        self.assertEqual([profile['npcId'] for profile in bundle['profiles']], [41])
        self.assertEqual(bundle['excludedProfiles'], [{'npcId': 42, 'field': 'CollisionHeight'}])
        self.assertEqual(bundle['unsupported'], [])
        self.assertEqual((bundle['coverage']['requestedProfiles'], bundle['coverage']['resolvedProfiles']), (2, 1))

    def test_each_profile_serves_the_animation_families_of_its_class_section_and_the_bundle_names_the_recipe(self):
        bundle, _ = self.extract_bundle([RESOLVED_PROFILE])
        families = bundle['profiles'][0]['animationFamilies']
        self.assertEqual((families['source']['path'], families['section']), (SYNTHETIC_CLASS_LOCALIZATION_PATH, 'resolved'))
        self.assertEqual((families['families']['WaitAnimName'], families['families']['RunAnimName']),
                         ([{'index': 0, 'value': 'wait', 'line': 2}], [{'index': 1, 'value': 'run_1HS', 'line': 3}]))
        self.assertIn({'family': 'Atk01AnimName', 'reason': 'animation-family-key-absent'}, families['gaps'])
        committed = profiles.read_character_animation_families(ROOT)
        self.assertEqual(bundle['animationFamilies'], {'recipe': committed['path'], 'recipeSha256': committed['sha256'],
                                                       'weaponTypes': committed['weaponTypes'], 'families': list(committed['getters']),
                                                       'rates': list(committed['rates'].values()), 'absentRate': committed['absentRate']})
        self.assertIn(profiles.NPC_ANIMATION_FAMILY_LIMITATION, bundle['gaps'])

    def test_each_profile_with_a_model_serves_its_family_slots_bound_to_the_clips_of_that_model(self):
        bundle, _ = self.extract_bundle([RESOLVED_PROFILE])
        family_clips = bundle['profiles'][0]['animationFamilyClips']
        committed = profiles.read_character_animation_families(ROOT)
        self.assertEqual((family_clips['schemaVersion'], family_clips['section']), (1, 'resolved'))
        self.assertEqual(family_clips['weaponTypes'], {name: index for index, name in enumerate(committed['weaponTypes'])})
        resolution = family_clips['clipResolution']
        getter = {family: f'{committed["getters"][family]["getter"]} {committed["getters"][family]["address"]}' for family in ('RunAnimName', 'WaitAnimName')}
        self.assertEqual(resolution['references'], [
            {'key': 'RunAnimName[1]', 'reference': 'run_1HS', 'line': 3, 'selectionPath': getter['RunAnimName'], 'status': 'exact',
             'matchingExportedClips': [{'index': 1, 'name': 'run_1HS'}]},
            {'key': 'WaitAnimName[0]', 'reference': 'wait', 'line': 2, 'selectionPath': getter['WaitAnimName'], 'status': 'case-only',
             'matchingExportedClips': [{'index': 0, 'name': 'Wait'}]}])
        self.assertEqual((resolution['clipCount'], resolution['referenceCount'], resolution['policy']), (2, 2, CLIP_NAME_CASE_RULE))

    def test_a_profile_without_a_model_serves_no_family_clips(self):
        modelless = {key: value for key, value in RESOLVED_PROFILE.items() if key != MODEL_CATALOG_ID_FIELD}
        bundle, _ = self.extract_bundle([modelless])
        self.assertNotIn('animationFamilyClips', bundle['profiles'][0])

    def test_each_profile_serves_the_rate_arrays_of_its_class_section_and_the_bundle_names_the_rate_and_pivot_rules(self):
        bundle, _ = self.extract_bundle([RESOLVED_PROFILE])
        rates = bundle['profiles'][0]['animationRates']
        self.assertEqual((rates['source']['path'], rates['section'], len(rates['arrays'])), (SYNTHETIC_CLASS_LOCALIZATION_PATH, 'resolved', 5))
        self.assertEqual(rates['arrays']['RunAnimRate']['values'], [0, 1.25, 0, 0, 0, 0, 0, 0])
        self.assertEqual(rates['arrays']['RunAnimRate']['rows'], [{'index': 1, 'key': 'RunAnimRate[1]', 'text': '1.25', 'line': 4}])
        self.assertEqual(rates['arrays']['Atk01AnimRate']['absent'], {'indexes': list(range(8)), 'reason': 'animation-rate-row-absent'})
        self.assertNotIn('unreadRows', bundle['profiles'][0]['animationFamilies'])
        self.assertEqual(bundle['profiles'][0]['prePivot'], [0, 0, 0])
        for limitation in (animation_rate_rows.ANIMATION_RATE_LIMITATION, pawn_pre_pivot.PRE_PIVOT_ZERO_LIMITATION):
            self.assertIn(limitation, bundle['gaps'])

    def test_a_class_package_without_a_localization_serves_every_family_as_a_named_gap(self):
        without_localization = {path: sha256 for path, sha256 in REFERENCE_SOURCE_SHA256S.items() if path != SYNTHETIC_CLASS_LOCALIZATION_PATH}
        bundle, _ = self.extract_bundle([RESOLVED_PROFILE], reference_source_sha256s=without_localization)
        families = bundle['profiles'][0]['animationFamilies']
        self.assertEqual((families['source'], families['families']), (None, {}))
        self.assertEqual({gap['reason'] for gap in families['gaps']}, {'animation-family-localization-absent'})
        self.assertNotIn(SYNTHETIC_CLASS_LOCALIZATION_PATH, [record['path'] for record in bundle['sourceFiles']])

    def test_each_npc_table_is_row_audited_under_its_own_table_name(self):
        self.extract_bundle([RESOLVED_PROFILE])
        self.assertEqual(self.audited_table_sources, {'npcname': 'system/npcname-e.dat', 'npcgrp': 'system/npcgrp.dat'})

    def test_a_class_matching_one_export_ignoring_case_records_the_requested_and_the_export_spelling(self):
        requested = dict(RESOLVED_PROFILE, expectedActorClass='LineageMonster.Resolved')
        bundle, selections = self.extract_bundle([requested])
        self.assertEqual(bundle['profiles'][0]['actorClass'], 'LineageMonster.Resolved')
        self.assertEqual(selections[0]['classChain'], ['LineageMonster.resolved', 'Engine.Actor', 'Core.Object'])
        self.assertEqual(selections[0]['qualifiedNameMatches'], {
            'actorClass': {'requested': 'LineageMonster.Resolved', 'export': 'LineageMonster.resolved', 'spelling': 'case-insensitive-spelling'},
            'mesh': {'requested': 'LineageMonsters.resolved_m00', 'export': 'LineageMonsters.resolved_m00', 'spelling': 'exact-spelling'}})

    def test_a_mesh_matching_one_export_ignoring_case_records_both_spellings_in_the_mesh_source(self):
        requested = dict(RESOLVED_PROFILE, expectedMesh='LineageMonsters.Resolved_M00')
        _, selections = self.extract_bundle([requested])
        self.assertEqual((selections[0]['meshSource']['reference'], selections[0]['meshSource']['object']),
                         ('LineageMonsters.Resolved_M00', 'LineageMonsters.resolved_m00'))
        self.assertEqual(selections[0]['qualifiedNameMatches']['mesh']['spelling'], 'case-insensitive-spelling')

    def test_a_mesh_matching_one_export_ignoring_case_gives_the_profile_the_export_spelling_its_model_carries(self):
        bundle, selections = self.extract_bundle([dict(RESOLVED_PROFILE, expectedMesh='LineageMonsters.Resolved_M00')])
        self.assertEqual(bundle['profiles'][0]['mesh'], 'LineageMonsters.resolved_m00')
        self.assertEqual(bundle['profiles'][0]['mesh'], selections[0]['meshSource']['object'])

    def test_a_class_matching_two_exports_ignoring_case_refuses_the_bundle(self):
        with self.assertRaisesRegex(FormatError, 'Qualified name matches two or more exports ignoring case: LineageMonster.resolved matches '
                                                 'LineageMonster.RESOLVED and LineageMonster.resolved'):
            self.extract_bundle([RESOLVED_PROFILE], (*SYNTHETIC_EXPORT_OBJECTS, 'LineageMonster.RESOLVED'))

    def test_a_mesh_matching_no_export_refuses_the_bundle(self):
        with self.assertRaisesRegex(FormatError, profiles.UNMATCHED_NPC_MESH_MESSAGE):
            self.extract_bundle([RESOLVED_PROFILE], ('LineageMonster.resolved',))

    def test_profiles_sharing_one_package_take_its_reference_hash_once_and_stream_no_source(self):
        bundle, _ = self.extract_bundle([dict(RESOLVED_PROFILE, npcId=npc_id) for npc_id in (41, 43, 44)])
        self.assertEqual(len(bundle['profiles']), 3)
        self.assertEqual(sorted(self.reference_hash_requests), sorted(REFERENCE_SOURCE_SHA256S))
        self.assertEqual({record['path']: record['sha256'] for record in bundle['sourceFiles']}, REFERENCE_SOURCE_SHA256S)

    def test_a_package_decoded_from_bytes_that_differ_from_the_reference_hash_is_a_transient_os_error(self):
        reference_source_sha256s = {**REFERENCE_SOURCE_SHA256S, SYNTHETIC_MESH_PACKAGE_PATH: 'f' * 64}
        with self.assertRaises(profiles.DecodedSourceHashMismatchError) as raised:
            self.extract_bundle([RESOLVED_PROFILE], reference_source_sha256s=reference_source_sha256s)
        self.assertIsInstance(raised.exception, OSError)
        self.assertNotIsInstance(raised.exception, ValueError)
        for named in (SYNTHETIC_MESH_PACKAGE_PATH, 'd' * 64, 'f' * 64):
            self.assertIn(named, str(raised.exception))
        self.assertNotIn('pack', str(raised.exception))

    def test_each_npc_table_is_read_and_decoded_once_per_bundle_however_many_profiles_it_audits(self):
        bundle, _ = self.extract_bundle([dict(RESOLVED_PROFILE, npcId=npc_id) for npc_id in (41, 43, 44)])
        self.assertEqual(len(bundle['profiles']), 3)
        self.assertEqual(Counter(self.table_reads), Counter(list(DECODED_TABLE_PAYLOADS)))

    def test_a_table_that_decodes_to_other_bytes_on_its_audit_read_is_a_transient_os_error(self):
        decoded_table_payloads = {**DECODED_TABLE_PAYLOADS, 'system/npcgrp.dat': b'decoded npcgrp with a flipped bit'}
        with self.assertRaises(profiles.DecodedSourceHashMismatchError) as raised:
            self.extract_bundle([RESOLVED_PROFILE], decoded_table_payloads=decoded_table_payloads)
        self.assertIsInstance(raised.exception, OSError)
        self.assertNotIsInstance(raised.exception, ValueError)
        self.assertIn('system/npcgrp.dat', str(raised.exception))


if __name__ == '__main__':
    unittest.main()
