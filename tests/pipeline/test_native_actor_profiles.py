import copy
import inspect
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))
import native_actor_profiles as profiles
from actors import animation_rate_rows, pawn_pre_pivot
from actors.npc_family_clip_resolution import clip_names_file_bytes
from native_assets_lib import finite_vectors
from native_catalog.ue2 import FormatError
from reference_client_lock_fixture import lock_client_as_reference_root
from support.npc_profile_recipe_fixture import (SYNTHETIC_CLIP_NAMES_FILE, SYNTHETIC_MODEL_CATALOG_ID, committed_npc_profiles_recipe,
                                                committed_npc_profiles_recipe_with_synthetic_model)


def tables():
    names = {'data': {'npc': [{'id': 21622, 'name': 'Greater Musveren'}, {'id': 20842, 'name': 'Musveren'}]}}
    groups = {'data': {'npc': [
        {'npc_id': 21622, 'mesh_name': 'LineageMonsters.field_stalker_m00', 'class_name': 'LineageMonster.field_stalker_20_bi'},
        {'npc_id': 20842, 'mesh_name': 'LineageMonsters.field_stalker_m00', 'class_name': 'LineageMonster.field_stalker'}]}}
    return names, groups


class SelectionTests(unittest.TestCase):
    def test_exact_id_selects_subclass_instead_of_another_npc_with_same_mesh(self):
        names, groups = tables()
        selection = committed_npc_profiles_recipe()['profiles'][0]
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
                profiles.select_exact_npc_rows_without_mesh_substitution(*values, committed_npc_profiles_recipe()['profiles'][0])

    def test_unknown_recipe_fields_and_ambiguous_or_missing_bindings_fail(self):
        for mutate in [lambda r: r.update(prePivot=[0, 0, 0]),
                lambda r: r['profiles'].append(copy.deepcopy(r['profiles'][0])),
                lambda r: r['profiles'][0].pop('expectedMesh'),
                lambda r: r.update(nameTable='../npcname-e.dat'),
                lambda r: r.update(sourceUnitsPerMetre=1),
                lambda r: r['profiles'][0].update(npcId=True)]:
            value = committed_npc_profiles_recipe()
            mutate(value)
            with self.assertRaises(FormatError):
                profiles._recipe(value)


class ProfileBoundTests(unittest.TestCase):
    def recipe_with_profiles(self, count):
        value = committed_npc_profiles_recipe()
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
        return profiles.resolved_profile(committed_npc_profiles_recipe()['profiles'][0], {'effectiveProperties': value}, 100, committed_npc_profiles_recipe()['profiles'][0]['expectedMesh'],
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

    def extract(self, client, request, work, save, clip_names_by_model_catalog_id, decompile_cache):
        self.calls += 1
        self.extracted_work_and_decompile_cache = (work, decompile_cache)
        self.extracted_clip_names = clip_names_by_model_catalog_id
        save('source/native.bin', self.source.read_bytes())
        return {'sourceFiles': [{'path': 'Actor.u', 'bytes': self.source.stat().st_size, 'sha256': profiles.file_hash(self.source)}],
            'profiles': [], 'coverage': {'requestedProfiles': 1}, 'support': profiles.SUPPORT, 'gaps': ['test fixture']}

    def test_cache_replay_and_clean_build_have_identical_products(self):
        first = profiles.migrate_npc_profiles(self.client, committed_npc_profiles_recipe(), self.output)
        replay = profiles.migrate_npc_profiles(self.client, committed_npc_profiles_recipe(), self.output)
        self.assertFalse(first['cacheHit'])
        self.assertTrue(replay['cacheHit'])
        self.assertEqual(self.calls, 1)
        clean = profiles.migrate_npc_profiles(self.client, committed_npc_profiles_recipe(), self.root / 'clean')
        self.assertFalse(clean['cacheHit'])
        self.assertEqual(first['sha256'], clean['sha256'])
        for name in ('manifest.json', 'receipt.json', 'source/native.bin'):
            self.assertEqual((self.output / name).read_bytes(), (self.root / 'clean' / name).read_bytes())

    def test_changed_source_or_tool_pin_rebuilds(self):
        first = profiles.migrate_npc_profiles(self.client, committed_npc_profiles_recipe(), self.output)
        self.source.write_bytes(b'changed class defaults')
        second = profiles.migrate_npc_profiles(self.client, committed_npc_profiles_recipe(), self.output)
        self.assertFalse(second['cacheHit'])
        self.assertNotEqual(first['sha256'], second['sha256'])
        self.pins['implementation'] = 'new-tool'
        self.assertFalse(profiles.migrate_npc_profiles(self.client, committed_npc_profiles_recipe(), self.output)['cacheHit'])
        self.assertEqual(self.calls, 3)

    def test_changed_source_fails_verify_only(self):
        profiles.migrate_npc_profiles(self.client, committed_npc_profiles_recipe(), self.output)
        self.source.write_bytes(b'changed source')
        with self.assertRaisesRegex(profiles.DecodedSourceHashMismatchError, 'Actor.u'):
            profiles.verify_npc_profiles(self.client, self.output)

    def test_a_source_that_reads_differently_after_extraction_is_a_transient_os_error_not_a_format_refusal(self):
        extract_with_reference_read = self.extract

        def extract_then_read_other_bytes(client, request, work, save, clip_names_by_model_catalog_id, decompile_cache):
            extracted = extract_with_reference_read(client, request, work, save, clip_names_by_model_catalog_id, decompile_cache)
            self.source.write_bytes(b'bytes read after extraction')
            return extracted

        with patch.object(profiles, '_extract_bundle', side_effect=extract_then_read_other_bytes),                 self.assertRaises(profiles.DecodedSourceHashMismatchError) as raised:
            profiles.migrate_npc_profiles(self.client, committed_npc_profiles_recipe(), self.output)
        self.assertIsInstance(raised.exception, OSError)
        self.assertNotIsInstance(raised.exception, ValueError)
        self.assertFalse((self.output / 'receipt.json').exists())

    def test_corrupt_payload_is_not_silently_overwritten_on_cache_or_rebuild(self):
        profiles.migrate_npc_profiles(self.client, committed_npc_profiles_recipe(), self.output)
        (self.output / 'source/native.bin').write_bytes(b'manual authored edits')
        with self.assertRaisesRegex(FormatError, 'artifact hash'):
            profiles.migrate_npc_profiles(self.client, committed_npc_profiles_recipe(), self.output)
        self.pins['implementation'] = 'changed-tool'
        with self.assertRaisesRegex(FormatError, 'modified NPC profile artifact'):
            profiles.migrate_npc_profiles(self.client, committed_npc_profiles_recipe(), self.output)
        self.assertEqual((self.output / 'source/native.bin').read_bytes(), b'manual authored edits')

    def test_unowned_output_and_client_overlap_fail(self):
        self.output.mkdir()
        (self.output / 'authored.txt').write_text('preserve me')
        for path in (self.output, self.client / 'generated', self.root):
            with self.subTest(path=path), self.assertRaises(FormatError):
                profiles.migrate_npc_profiles(self.client, committed_npc_profiles_recipe(), path)
        self.assertEqual((self.output / 'authored.txt').read_text(), 'preserve me')

    def test_changed_model_clip_names_miss_the_cache_and_reach_the_extraction(self):
        first = profiles.migrate_npc_profiles(self.client, committed_npc_profiles_recipe_with_synthetic_model(), self.output, {SYNTHETIC_MODEL_CATALOG_ID: SYNTHETIC_CLIP_NAMES_FILE})
        self.assertEqual(self.extracted_clip_names, {SYNTHETIC_MODEL_CATALOG_ID: ['synthetic_run', 'synthetic_wait']})
        replay = profiles.migrate_npc_profiles(self.client, committed_npc_profiles_recipe_with_synthetic_model(), self.output, {SYNTHETIC_MODEL_CATALOG_ID: SYNTHETIC_CLIP_NAMES_FILE})
        changed_file = clip_names_file_bytes(['synthetic_walk'])
        changed = profiles.migrate_npc_profiles(self.client, committed_npc_profiles_recipe_with_synthetic_model(changed_file), self.output, {SYNTHETIC_MODEL_CATALOG_ID: changed_file})
        self.assertEqual((first['cacheHit'], replay['cacheHit'], changed['cacheHit'], self.calls), (False, True, False, 2))
        self.assertEqual(self.extracted_clip_names, {SYNTHETIC_MODEL_CATALOG_ID: ['synthetic_walk']})
        self.assertNotEqual(first['sha256'], changed['sha256'])

    def test_a_manifest_over_the_browser_limit_is_refused_before_it_is_written(self):
        with patch.object(profiles, 'MAXIMUM_NPC_PROFILE_MANIFEST_BYTES', 64), self.assertRaisesRegex(FormatError, 'exceeds the 64 byte browser limit'):
            profiles.migrate_npc_profiles(self.client, committed_npc_profiles_recipe(), self.output)
        self.assertFalse((self.output / 'manifest.json').exists())
        self.assertFalse((self.output / 'receipt.json').exists())

    def test_the_manifest_limit_is_the_byte_limit_the_browser_profile_loader_reads(self):
        loader = (ROOT / 'src/assets/native/loadNativeNpcProfiles.ts').read_text(encoding='utf-8')
        self.assertIn(f'(record.manifestBytes as number) > {profiles.MAXIMUM_NPC_PROFILE_MANIFEST_BYTES:_})', loader)

    def test_the_unwritten_manifest_bytes_are_the_bytes_migrate_writes_and_writing_them_touches_no_output(self):
        recipe, clip_names_files = committed_npc_profiles_recipe_with_synthetic_model(), {SYNTHETIC_MODEL_CATALOG_ID: SYNTHETIC_CLIP_NAMES_FILE}
        work, decompile_cache = self.root / 'measure-work', self.root / 'class-decompiles'
        unwritten = profiles.unwritten_npc_profile_manifest_bytes(self.client, recipe, profiles.npc_profile_tool_pins(), clip_names_files, work,
                                                                 decompile_cache)
        self.assertEqual(self.extracted_work_and_decompile_cache, (work, decompile_cache))
        self.assertFalse(self.output.exists())
        profiles.migrate_npc_profiles(self.client, recipe, self.output, clip_names_files)
        self.assertEqual(self.extracted_work_and_decompile_cache, (self.output / '.work', None))
        self.assertEqual(unwritten, (self.output / 'manifest.json').read_bytes())

    def test_the_unwritten_manifest_refuses_clip_names_files_that_differ_from_the_recipe_pins(self):
        with self.assertRaisesRegex(FormatError, 'differs from the recipe modelClipNames'):
            profiles.unwritten_npc_profile_manifest_bytes(self.client, committed_npc_profiles_recipe_with_synthetic_model(), profiles.npc_profile_tool_pins(),
                                                          {SYNTHETIC_MODEL_CATALOG_ID: clip_names_file_bytes(['synthetic_walk'])}, self.root / 'work', None)
        self.assertEqual(self.calls, 0)

    def test_a_manifest_exactly_at_the_cap_fits_and_one_byte_more_does_not(self):
        self.assertEqual([profiles.npc_profile_manifest_fits(profiles.MAXIMUM_NPC_PROFILE_MANIFEST_BYTES + extra) for extra in (-1, 0, 1)],
                         [True, True, False])

    def test_manifest_corruption_is_rejected(self):
        profiles.migrate_npc_profiles(self.client, committed_npc_profiles_recipe(), self.output)
        (self.output / 'manifest.json').write_text('{}')
        with self.assertRaises(FormatError):
            profiles.verify_npc_profiles(self.client, self.output)


class ToolPinTests(unittest.TestCase):
    def test_the_implementation_pins_cover_the_class_default_reader_and_the_table_row_audit_sources(self):
        with patch.object(profiles, 'file_hash', return_value=profiles.UELIB_SHA256):
            implementation = profiles.npc_profile_tool_pins()['implementation']
        for pinned_function in (profiles.DefaultReader, profiles.audited_npc_table_row, animation_rate_rows.section_animation_rates,
                                pawn_pre_pivot.pre_pivot_zero_source, finite_vectors.is_finite_vector):
            pinned_source = Path(inspect.getsourcefile(pinned_function)).resolve().relative_to(ROOT / 'scripts').as_posix()
            self.assertIn(pinned_source, implementation)


if __name__ == '__main__':
    unittest.main()
