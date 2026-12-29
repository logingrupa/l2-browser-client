from collections import Counter
import copy
import hashlib
import inspect
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
import native_actor_profiles as profiles
from actors import animation_rate_rows, pawn_pre_pivot
from actors.animation_clip_name_matching import CLIP_NAME_CASE_RULE
from actors.npc_family_clip_resolution import clip_names_file_bytes
from actors.npc_profile_model_clip_pins import MODEL_CATALOG_ID_FIELD, model_clip_names_of_files, recipe_with_model_clip_names
from native_assets_lib import finite_vectors
from native_catalog.ue2 import FormatError
from reference_client_lock_fixture import lock_client_as_reference_root
from test_character_animation_family_recipe import encoded_localization


def recipe():
    return json.loads((ROOT / 'recipes/native-npc-profiles.json').read_text())


SYNTHETIC_MODEL_CATALOG_ID = 'npc-model:' + 'c' * 64
SYNTHETIC_CLIP_NAMES_FILE = clip_names_file_bytes(['synthetic_run', 'synthetic_wait'])


def recipe_with_model(clip_names_file=SYNTHETIC_CLIP_NAMES_FILE):
    value = recipe()
    value['profiles'][0][MODEL_CATALOG_ID_FIELD] = SYNTHETIC_MODEL_CATALOG_ID
    return recipe_with_model_clip_names(value, {SYNTHETIC_MODEL_CATALOG_ID: clip_names_file})


def tables():
    names = {'data': {'npc': [{'id': 21622, 'name': 'Greater Musveren'}, {'id': 20842, 'name': 'Musveren'}]}}
    groups = {'data': {'npc': [
        {'npc_id': 21622, 'mesh_name': 'LineageMonsters.field_stalker_m00', 'class_name': 'LineageMonster.field_stalker_20_bi'},
        {'npc_id': 20842, 'mesh_name': 'LineageMonsters.field_stalker_m00', 'class_name': 'LineageMonster.field_stalker'}]}}
    return names, groups


class SelectionTests(unittest.TestCase):
    def test_exact_id_selects_subclass_instead_of_another_npc_with_same_mesh(self):
        names, groups = tables()
        selection = recipe()['profiles'][0]
        selected = profiles.select_exact_npc_rows_without_mesh_substitution(names, groups, selection)
        self.assertEqual(selected[1][1]['class_name'], 'LineageMonster.field_stalker_20_bi')
        for key, value in [('expectedName', 'Musveren'), ('expectedActorClass', 'LineageMonster.field_stalker'),
                ('expectedMesh', 'LineageMonsters.other'), ('npcId', 123456)]:
            with self.subTest(key=key), self.assertRaises(FormatError):
                profiles.select_exact_npc_rows_without_mesh_substitution(names, groups, dict(selection, **{key: value}))

    def test_duplicate_ids_in_either_table_are_rejected(self):
        for index in range(2):
            values = tables()
            values[index]['data']['npc'].append(copy.deepcopy(values[index]['data']['npc'][1]))
            with self.subTest(index=index), self.assertRaisesRegex(FormatError, 'Duplicate'):
                profiles.select_exact_npc_rows_without_mesh_substitution(*values, recipe()['profiles'][0])

    def test_unknown_recipe_fields_and_ambiguous_or_missing_bindings_fail(self):
        for mutate in [lambda r: r.update(prePivot=[0, 0, 0]),
                lambda r: r['profiles'].append(copy.deepcopy(r['profiles'][0])),
                lambda r: r['profiles'][0].pop('expectedMesh'),
                lambda r: r.update(nameTable='../npcname-e.dat'),
                lambda r: r.update(sourceUnitsPerMetre=1),
                lambda r: r['profiles'][0].update(npcId=True)]:
            value = recipe()
            mutate(value)
            with self.assertRaises(FormatError):
                profiles._recipe(value)

    def test_model_clip_names_pin_exactly_the_model_catalog_ids_of_the_profiles_by_clip_names_sha256(self):
        pinned = recipe_with_model()
        self.assertEqual(profiles._recipe(pinned)['modelClipNames'], {SYNTHETIC_MODEL_CATALOG_ID: hashlib.sha256(SYNTHETIC_CLIP_NAMES_FILE).hexdigest()})
        uncovered = {**pinned, 'modelClipNames': {}}
        extra = {**pinned, 'modelClipNames': {**pinned['modelClipNames'], 'npc-model:' + 'd' * 64: 'e' * 64}}
        absent = {key: value for key, value in pinned.items() if key != 'modelClipNames'}
        modelless_with_pins = {**recipe(), 'modelClipNames': pinned['modelClipNames']}
        for label, value in (('uncovered', uncovered), ('extra', extra), ('absent', absent), ('modelless', modelless_with_pins)):
            with self.subTest(label=label), self.assertRaisesRegex(FormatError, 'modelClipNames must name exactly the modelCatalogId'):
                profiles._recipe(value)
        with self.assertRaisesRegex(FormatError, 'clip-names.json sha256'):
            profiles._recipe({**pinned, 'modelClipNames': {SYNTHETIC_MODEL_CATALOG_ID: 'not a sha256'}})

    def test_the_clip_names_files_must_be_the_pinned_bytes_of_exactly_the_pinned_models(self):
        pinned = profiles._recipe(recipe_with_model())
        self.assertEqual(model_clip_names_of_files(pinned, {SYNTHETIC_MODEL_CATALOG_ID: SYNTHETIC_CLIP_NAMES_FILE}),
                         {SYNTHETIC_MODEL_CATALOG_ID: ['synthetic_run', 'synthetic_wait']})
        with self.assertRaisesRegex(FormatError, 'differs from the recipe modelClipNames sha256'):
            model_clip_names_of_files(pinned, {SYNTHETIC_MODEL_CATALOG_ID: clip_names_file_bytes(['synthetic_walk'])})
        for files in ({}, {SYNTHETIC_MODEL_CATALOG_ID: SYNTHETIC_CLIP_NAMES_FILE, 'npc-model:' + 'd' * 64: SYNTHETIC_CLIP_NAMES_FILE}):
            with self.subTest(files=sorted(files)), self.assertRaisesRegex(FormatError, 'must cover exactly the recipe modelClipNames'):
                model_clip_names_of_files(pinned, files)


class ProfileBoundTests(unittest.TestCase):
    def recipe_with_profiles(self, count):
        value = recipe()
        selection = value['profiles'][0]
        value['profiles'] = [dict(selection, npcId=npc_id) for npc_id in range(1, count + 1)]
        return value

    def test_bounds_are_256_profiles_per_bundle_and_64_bundles(self):
        self.assertEqual((profiles.MAXIMUM_PROFILES_PER_BUNDLE, profiles.MAXIMUM_NPC_PROFILE_BUNDLES), (256, 64))

    def test_recipe_accepts_the_largest_bundle_and_refuses_one_more_or_none(self):
        self.assertEqual(len(profiles._recipe(self.recipe_with_profiles(profiles.MAXIMUM_PROFILES_PER_BUNDLE))['profiles']), 256)
        for count in (profiles.MAXIMUM_PROFILES_PER_BUNDLE + 1, 0):
            with self.subTest(count=count), self.assertRaisesRegex(FormatError, 'requires 1 to 256 explicit profiles'):
                profiles._recipe(self.recipe_with_profiles(count))


SERVED_ANIMATION_FAMILIES = {'source': None, 'section': 'field_stalker', 'families': {},
                             'gaps': [{'family': 'WaitAnimName', 'reason': 'animation-family-localization-absent'}]}
SERVED_ANIMATION_RATES = {'source': None, 'section': 'field_stalker', 'arrays': {},
                          'gaps': [{'array': 'RunAnimRate', 'reason': 'animation-family-localization-absent'}]}


class NativeFieldTests(unittest.TestCase):
    def setUp(self):
        self.native = {'DrawScale': 1.2, 'DrawScale3D': {'X': 1, 'Y': 1, 'Z': 1},
            'CollisionRadius': 18, 'CollisionHeight': 36, 'bCanJump': True}

    def resolve(self, value):
        return profiles.resolved_profile(recipe()['profiles'][0], {'effectiveProperties': value}, 100, recipe()['profiles'][0]['expectedMesh'],
                                         {'animationFamilies': SERVED_ANIMATION_FAMILIES, 'animationRates': SERVED_ANIMATION_RATES})

    def test_the_profile_serves_the_animation_families_and_rates_of_its_class_as_given(self):
        result = self.resolve(self.native)
        self.assertEqual((result['animationFamilies'], result['animationRates']), (SERVED_ANIMATION_FAMILIES, SERVED_ANIMATION_RATES))

    def test_actor_scale_does_not_rescale_collision_and_an_absent_pivot_is_the_zero_rw2_q5_reads_live(self):
        result = self.resolve(self.native)
        self.assertEqual((result['drawScale'], result['collisionRadius'], result['collisionHeight']), (1.2, 18, 36))
        self.assertEqual(result['drawScale3D'], [1, 1, 1])
        self.assertEqual(result['sourceUnitsPerMetre'], 100)
        self.assertEqual(result['prePivot'], [0, 0, 0])
        self.assertEqual(result['prePivotSource'], {
            'answer': 'RW-2 q5', 'answerSha256': 'bc8a5196f773e22f0ad9562ac4de59659602529bfd8adac176fbd40e4b304738',
            'unportedWriters': [{'writer': 'APawn::Crouch', 'address': '0x10617f40'}, {'writer': 'undo crouch', 'address': '0x10618340'},
                                {'writer': 'FNMonsterRaceInfo::SetPrePivot', 'address': '0x104bb9f0'}]})
        self.assertNotIn('unsupportedFields', result)

    def test_authored_nonzero_pivot_is_preserved_in_native_axis_order(self):
        result = self.resolve(dict(self.native, PrePivot={'X': -3, 'Y': 2, 'Z': 7}))
        self.assertEqual(result['prePivot'], [-3, 2, 7])
        self.assertNotIn('prePivotSource', result)
        self.assertNotIn('unsupportedFields', result)

    def test_the_effective_class_chain_bcanjump_is_carried_as_the_pawn_can_jump_flag(self):
        self.assertIs(self.resolve(self.native)['canJump'], True)
        self.assertIs(self.resolve(dict(self.native, bCanJump=False))['canJump'], False)

    def test_a_class_chain_without_bcanjump_names_the_can_jump_gap_and_synthesizes_no_flag(self):
        result = self.resolve({key: value for key, value in self.native.items() if key != 'bCanJump'})
        self.assertNotIn('canJump', result)
        self.assertEqual([gap['field'] for gap in result['unsupportedFields']], ['canJump'])

    def test_a_non_boolean_bcanjump_leaves_the_profile_out_under_that_field(self):
        for value in (1, 'true', None):
            with self.subTest(value=value), self.assertRaises(profiles.UnresolvedActorDefaultError) as raised:
                self.resolve(dict(self.native, bCanJump=value))
            self.assertEqual(raised.exception.field, 'bCanJump')

    def test_missing_and_partial_scale_never_use_prototype_defaults(self):
        for value in [{key: val for key, val in self.native.items() if key != 'DrawScale'},
                dict(self.native, DrawScale3D={'X': 1}), dict(self.native, DrawScale=float('nan')),
                dict(self.native, CollisionHeight=-1), dict(self.native, DrawScale=True),
                dict(self.native, DrawScale3D={'X': 0, 'Y': 1, 'Z': 1}),
                dict(self.native, PrePivot={'X': 0, 'Y': 0})]:
            with self.subTest(value=value), self.assertRaises(FormatError):
                self.resolve(value)


class ReceiptTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.client = self.root / 'client'
        self.client.mkdir()
        lock_client_as_reference_root(self, self.client)
        self.source = self.client / 'Actor.u'
        self.source.write_bytes(b'original native class')
        self.output = self.root / 'output'
        self.pins = {'implementation': 'test-fixture'}
        self.calls = 0
        self.addCleanup(patch.stopall)
        patch.object(profiles, 'npc_profile_tool_pins', side_effect=lambda: copy.deepcopy(self.pins)).start()
        patch.object(profiles, '_extract_bundle', side_effect=self.extract).start()

    def extract(self, client, request, output, save, clip_names_by_model_catalog_id):
        self.calls += 1
        self.extracted_clip_names = clip_names_by_model_catalog_id
        save('source/native.bin', self.source.read_bytes())
        return {'sourceFiles': [{'path': 'Actor.u', 'bytes': self.source.stat().st_size, 'sha256': profiles.file_hash(self.source)}],
            'profiles': [], 'coverage': {'requestedProfiles': 1}, 'support': profiles.SUPPORT, 'gaps': ['test fixture']}

    def test_cache_replay_and_clean_build_have_identical_products(self):
        first = profiles.migrate_npc_profiles(self.client, recipe(), self.output)
        replay = profiles.migrate_npc_profiles(self.client, recipe(), self.output)
        self.assertFalse(first['cacheHit'])
        self.assertTrue(replay['cacheHit'])
        self.assertEqual(self.calls, 1)
        clean = profiles.migrate_npc_profiles(self.client, recipe(), self.root / 'clean')
        self.assertFalse(clean['cacheHit'])
        self.assertEqual(first['sha256'], clean['sha256'])
        for name in ('manifest.json', 'receipt.json', 'source/native.bin'):
            self.assertEqual((self.output / name).read_bytes(), (self.root / 'clean' / name).read_bytes())

    def test_changed_source_or_tool_pin_rebuilds(self):
        first = profiles.migrate_npc_profiles(self.client, recipe(), self.output)
        self.source.write_bytes(b'changed class defaults')
        second = profiles.migrate_npc_profiles(self.client, recipe(), self.output)
        self.assertFalse(second['cacheHit'])
        self.assertNotEqual(first['sha256'], second['sha256'])
        self.pins['implementation'] = 'new-tool'
        self.assertFalse(profiles.migrate_npc_profiles(self.client, recipe(), self.output)['cacheHit'])
        self.assertEqual(self.calls, 3)

    def test_changed_source_fails_verify_only(self):
        profiles.migrate_npc_profiles(self.client, recipe(), self.output)
        self.source.write_bytes(b'changed source')
        with self.assertRaisesRegex(profiles.DecodedSourceHashMismatchError, 'Actor.u'):
            profiles.verify_npc_profiles(self.client, self.output)

    def test_a_source_that_reads_differently_after_extraction_is_a_transient_os_error_not_a_format_refusal(self):
        extract_with_reference_read = self.extract

        def extract_then_read_other_bytes(client, request, output, save, clip_names_by_model_catalog_id):
            extracted = extract_with_reference_read(client, request, output, save, clip_names_by_model_catalog_id)
            self.source.write_bytes(b'bytes read after extraction')
            return extracted

        with patch.object(profiles, '_extract_bundle', side_effect=extract_then_read_other_bytes),                 self.assertRaises(profiles.DecodedSourceHashMismatchError) as raised:
            profiles.migrate_npc_profiles(self.client, recipe(), self.output)
        self.assertIsInstance(raised.exception, OSError)
        self.assertNotIsInstance(raised.exception, ValueError)
        self.assertFalse((self.output / 'receipt.json').exists())

    def test_corrupt_payload_is_not_silently_overwritten_on_cache_or_rebuild(self):
        profiles.migrate_npc_profiles(self.client, recipe(), self.output)
        (self.output / 'source/native.bin').write_bytes(b'manual authored edits')
        with self.assertRaisesRegex(FormatError, 'artifact hash'):
            profiles.migrate_npc_profiles(self.client, recipe(), self.output)
        self.pins['implementation'] = 'changed-tool'
        with self.assertRaisesRegex(FormatError, 'modified NPC profile artifact'):
            profiles.migrate_npc_profiles(self.client, recipe(), self.output)
        self.assertEqual((self.output / 'source/native.bin').read_bytes(), b'manual authored edits')

    def test_unowned_output_and_client_overlap_fail(self):
        self.output.mkdir()
        (self.output / 'authored.txt').write_text('preserve me')
        for path in (self.output, self.client / 'generated', self.root):
            with self.subTest(path=path), self.assertRaises(FormatError):
                profiles.migrate_npc_profiles(self.client, recipe(), path)
        self.assertEqual((self.output / 'authored.txt').read_text(), 'preserve me')

    def test_changed_model_clip_names_miss_the_cache_and_reach_the_extraction(self):
        first = profiles.migrate_npc_profiles(self.client, recipe_with_model(), self.output, {SYNTHETIC_MODEL_CATALOG_ID: SYNTHETIC_CLIP_NAMES_FILE})
        self.assertEqual(self.extracted_clip_names, {SYNTHETIC_MODEL_CATALOG_ID: ['synthetic_run', 'synthetic_wait']})
        replay = profiles.migrate_npc_profiles(self.client, recipe_with_model(), self.output, {SYNTHETIC_MODEL_CATALOG_ID: SYNTHETIC_CLIP_NAMES_FILE})
        changed_file = clip_names_file_bytes(['synthetic_walk'])
        changed = profiles.migrate_npc_profiles(self.client, recipe_with_model(changed_file), self.output, {SYNTHETIC_MODEL_CATALOG_ID: changed_file})
        self.assertEqual((first['cacheHit'], replay['cacheHit'], changed['cacheHit'], self.calls), (False, True, False, 2))
        self.assertEqual(self.extracted_clip_names, {SYNTHETIC_MODEL_CATALOG_ID: ['synthetic_walk']})
        self.assertNotEqual(first['sha256'], changed['sha256'])

    def test_a_manifest_over_the_browser_limit_is_refused_before_it_is_written(self):
        with patch.object(profiles, 'MAXIMUM_NPC_PROFILE_MANIFEST_BYTES', 64), self.assertRaisesRegex(FormatError, 'exceeds the 64 byte browser limit'):
            profiles.migrate_npc_profiles(self.client, recipe(), self.output)
        self.assertFalse((self.output / 'manifest.json').exists())
        self.assertFalse((self.output / 'receipt.json').exists())

    def test_the_manifest_limit_is_the_byte_limit_the_browser_profile_loader_reads(self):
        loader = (ROOT / 'src/assets/native/loadNativeNpcProfiles.ts').read_text(encoding='utf-8')
        self.assertIn(f'(record.manifestBytes as number) > {profiles.MAXIMUM_NPC_PROFILE_MANIFEST_BYTES:_})', loader)

    def test_manifest_corruption_is_rejected(self):
        profiles.migrate_npc_profiles(self.client, recipe(), self.output)
        (self.output / 'manifest.json').write_text('{}')
        with self.assertRaises(FormatError):
            profiles.verify_npc_profiles(self.client, self.output)


SYNTHETIC_MESH_PACKAGE_PATH = 'animations/LineageMonsters.ukx'
RESOLVED_ACTOR_PROPERTIES = {'DrawScale': 1.0, 'DrawScale3D': {'X': 1.0, 'Y': 1.0, 'Z': 1.0}, 'CollisionRadius': 10.0, 'CollisionHeight': 15.0,
                             'bCanJump': True}


class ToolPinTests(unittest.TestCase):
    def test_the_implementation_pins_cover_the_class_default_reader_and_the_table_row_audit_sources(self):
        with patch.object(profiles, 'file_hash', return_value=profiles.UELIB_SHA256):
            implementation = profiles.npc_profile_tool_pins()['implementation']
        for pinned_function in (profiles.DefaultReader, profiles.audited_npc_table_row, animation_rate_rows.section_animation_rates,
                                pawn_pre_pivot.pre_pivot_zero_source, finite_vectors.is_finite_vector):
            pinned_source = Path(inspect.getsourcefile(pinned_function)).resolve().relative_to(ROOT / 'scripts').as_posix()
            self.assertIn(pinned_source, implementation)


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
            bundle = profiles._extract_bundle(Path('client'), recipe, Path('output'), save, clip_names_by_model_catalog_id)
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
