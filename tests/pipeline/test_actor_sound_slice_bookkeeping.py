import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

import native_assets
from actors import actor_sound_batch, actor_sound_conversion
from actors.actor_sound_batch import (ActorSoundBundles, CombatAudioCapacityExceededError, actor_sound_run_summary, run_actor_sound_slice,
                                      write_actor_sound_census)
from actors.actor_sound_conversion import ACTOR_SOUND_GAP_ROWS_RELATIVE_PATH, ACTOR_SOUND_TABLES_FOLDER, ActorSoundConversionRun
from actors.combat_role_routes import COMBAT_ROLE_ROUTE_PROOF, read_combat_role_route_proof
from actors.combat_sound_route_recipe import read_combat_sound_route_recipe
from actors.actor_store_files import file_output_record
from catalog_store_fixture import write_profile_manifest, write_store_catalog
from native_assets_lib import combat_audio_bundle
from native_assets_lib.gltf import json_bytes
from native_store.canonical_json import canonical_json_bytes
from native_store.gap_rows import gap_reason_list_versions
from native_store import store_paths
from native_store.store_paths import (PIPELINE_TEST_RUN_ENVIRONMENT_VARIABLE, RealLaneStoreWriteRefusedError, lane_store_root,
                                      lane_work_root)
from native_store.unit_ledger import BatchPreflightRefusedError
from reference_client_guard import ReferenceClientLockError
from test_actor_sound_bundle_reseal import (FIRST_BUILDER_SHA256, GREMLIN_PROFILE, NO_BOUND_NPCGRP_ROUTES, NPCGRP_IDENTITY, SILENT_PROFILE,
                                            STALE_GREMLIN_COMBAT_AUDIO_RECORD, SYNTHETIC_NPCGRP_ROWS, SyntheticActorSoundRun, snapshot_tree)
from test_actor_sound_character_bundles import CHARGRP_BINDING, CHARGRP_TABLE, served_profile

GREMLIN_KEY, SILENT_KEY = 'npc:20001', 'npc:30001'
GREMLIN_MANIFEST_BYTES = b'{"bundleKey":"npc:20001","selections":[]}'
GREMLIN_MANIFEST_SHA256 = hashlib.sha256(GREMLIN_MANIFEST_BYTES).hexdigest()
GREMLIN_COMBAT_AUDIO_RECORD = {'id': 'actor-sounds:npc:20001', 'manifest': f'/l2/combat-audio/{GREMLIN_MANIFEST_SHA256}/manifest.json',
                               'manifestBytes': len(GREMLIN_MANIFEST_BYTES), 'manifestSha256': GREMLIN_MANIFEST_SHA256}
STALE_SILENT_COMBAT_AUDIO_RECORD = {**STALE_GREMLIN_COMBAT_AUDIO_RECORD, 'id': 'actor-sounds:npc:30001'}
GONE_NPC_COMBAT_AUDIO_RECORDS = [{**STALE_GREMLIN_COMBAT_AUDIO_RECORD, 'id': f'actor-sounds:npc:{npc_id}'} for npc_id in (40001, 40002)]
FOREIGN_COMBAT_AUDIO_RECORDS = [{**STALE_GREMLIN_COMBAT_AUDIO_RECORD, 'id': f'synthetic-audio:foreign-{ordinal}'} for ordinal in (1, 2)]
NPCGRP_ROLES = ('attackItem', 'attackVoice', 'defense', 'damage')
ALAUDIO_LOCK_REFUSAL = 'synthetic lock holds no system/ALAudio.int'
ACTOR_SOUND_CENSUS_RELATIVE_PATH = 'docs/parts/audio/actor-sound-census.json'
LOCKED_SOUND_PACKAGE_RECORD = {'path': 'Sounds/MonSound.uax', 'sha256': '8' * 64}
SOUND_PACKAGE_RECORD = {'path': 'Sounds/MonSound.uax', 'package': SimpleNamespace(source_hash='7' * 64)}
NO_REFERENCES = {'exactIdentity': 0, 'uniquePackageLeafCandidate': 0, 'unresolved': 0, 'empty': 0}


def expected_gap_row(bundle_key, reason):
    return {'key': bundle_key, 'part': 'audio', 'step': 'actor-sounds', 'status': 'gap', 'reason': reason, 'sourceIdentity': NPCGRP_IDENTITY,
            'evidence': f'work/{bundle_key.replace(":", "__")}/actor-sounds/receipt.json'}


GREMLIN_GAP_ROWS = [expected_gap_row(GREMLIN_KEY, f'combat-role-route-unresolved:npcgrp/{role}') for role in NPCGRP_ROLES]
SILENT_GAP_ROWS = [expected_gap_row(SILENT_KEY, 'npc-names-no-sound')]


def expected_gap_row_bytes(rows):
    return canonical_json_bytes({'schemaVersion': 1, 'lane': 'actors', 'step': 'actor-sounds', 'reasonListVersions': gap_reason_list_versions(),
                                 'rows': rows})


def unresolved_route_entry(table, role, detail):
    return {'status': 'unresolved', 'fieldOrdinal': None, 'fieldName': None, 'reason': f'combat-role-route-unresolved:{table}/{role}',
            'detail': detail}


def expected_census():
    synthetic_table_routes = {role: unresolved_route_entry('npcgrp', role, 'FL2NpcData::Serialize 0x104654f0 names no sound member in DAT order') for role in NPCGRP_ROLES}
    route_recipe = read_combat_sound_route_recipe(ROOT)
    return {'schemaVersion': 1, 'routeProof': {'path': COMBAT_ROLE_ROUTE_PROOF['path'], 'sha256': COMBAT_ROLE_ROUTE_PROOF['sha256']},
            'routeRecipe': {'path': 'recipes/actors/combat-sound-routes.json', 'sha256': route_recipe['sha256']},
            'routes': {'chargrp': synthetic_table_routes, 'npcgrp': synthetic_table_routes, 'armorgrp': synthetic_table_routes,
                       'weapongrp': synthetic_table_routes, 'skillsoundgrp': synthetic_table_routes,
                       'alaudio': {role: unresolved_route_entry('alaudio', role, ALAUDIO_LOCK_REFUSAL) for role in ('critical', 'soulshot')}},
            'bundles': {'npc': 2, 'skillSoundRow': 0, 'character': {'count': 0, 'attackVoiceGroupCount': 0, 'droppedAttackVoiceGroupsByReason': {},
                                                                     'skippedReason': 'character-census-absent', 'skippedByReason': {}}},
            'casterIndexedRoutes': {}, 'unroutedFields': {},
            'references': NO_REFERENCES, 'perTable': {'npcgrp': NO_REFERENCES}, 'sealedBundles': [GREMLIN_KEY, SILENT_KEY]}


def refuse_the_alaudio_config(relative_path):
    raise ReferenceClientLockError(ALAUDIO_LOCK_REFUSAL)


CLIENT_ACCESS_WITHOUT_ALAUDIO = SimpleNamespace(require_equal_file=refuse_the_alaudio_config)


class ManifestActorSoundRun(SyntheticActorSoundRun):
    def __init__(self, project_root):
        super().__init__(project_root, FIRST_BUILDER_SHA256)
        self.client_access, self.route_proof = CLIENT_ACCESS_WITHOUT_ALAUDIO, read_combat_role_route_proof()

    def built_bundle(self, bundle_key, actor_rows, routes_by_table, inventory, coverage_rows, step_directory):
        manifest_path = self.store_root / 'combat-audio' / GREMLIN_MANIFEST_SHA256 / 'manifest.json'
        manifest_path.parent.mkdir(parents=True, exist_ok=True)
        manifest_path.write_bytes(GREMLIN_MANIFEST_BYTES)
        return json.loads(GREMLIN_MANIFEST_BYTES), [file_output_record(self.lane_folder, manifest_path)], None


class ConstructedActorSoundRun(ManifestActorSoundRun):
    def __init__(self, project_root):
        ActorSoundConversionRun.__init__(self, project_root, CLIENT_ACCESS_WITHOUT_ALAUDIO, None, lane_store_root(project_root, 'actors'),
                                         lane_work_root(project_root, 'actors'), None)
        self.tables = {'npcgrp': {'identity': NPCGRP_IDENTITY, 'original': b'synthetic npcgrp', 'decoded': {'synthetic': 'npcgrp'},
                                  'rows': SYNTHETIC_NPCGRP_ROWS}}


class ActorSoundSliceFixture:
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.project_root = Path(temporary_directory.name).resolve() / 'project'
        (self.project_root / 'artifacts').mkdir(parents=True)
        self.store_root = lane_store_root(self.project_root, 'actors')
        self.profile_record = write_profile_manifest(self.store_root, 'native-npc-profiles', [GREMLIN_PROFILE, SILENT_PROFILE])
        self.write_catalog_with_combat_audio(None)
        self.catalog_path = self.store_root / 'catalog.json'
        self.gap_rows_path = self.store_root.parent / ACTOR_SOUND_GAP_ROWS_RELATIVE_PATH
        self.preflights = []
        for name in ('write_store', 'replace_file'):
            patcher = mock.patch.object(actor_sound_batch, name, wraps=getattr(actor_sound_batch, name))
            setattr(self, name, patcher.start())
            self.addCleanup(patcher.stop)

    def catalog_with_combat_audio(self, combat_audio_records):
        catalog = {'schemaVersion': 1, 'models': [], 'npcProfiles': [self.profile_record]}
        return catalog if combat_audio_records is None else {**catalog, 'combatAudio': combat_audio_records}

    def write_catalog_with_combat_audio(self, combat_audio_records):
        write_store_catalog(self.store_root, self.catalog_with_combat_audio(combat_audio_records))

    def expected_catalog_bytes(self):
        return json_bytes(self.catalog_with_combat_audio([GREMLIN_COMBAT_AUDIO_RECORD]))

    def run_slice(self):
        run = ManifestActorSoundRun(self.project_root)
        bundles = ActorSoundBundles(run, [])
        outcomes, gone_record_ids = run_actor_sound_slice(run, bundles, 5, lambda: self.preflights.append(True))
        return run, bundles, outcomes, gone_record_ids

    def assert_the_next_slice_writes_no_file(self):
        before = snapshot_tree(self.project_root)
        self.write_store.reset_mock()
        self.replace_file.reset_mock()
        self.preflights.clear()
        _, _, outcomes, _ = self.run_slice()
        self.assertEqual((outcomes, self.preflights, self.write_store.call_count, self.replace_file.call_count), ([], [], 0, 0))
        self.assertEqual(snapshot_tree(self.project_root), before)


class ActorSoundSliceByteIdentityTests(ActorSoundSliceFixture, unittest.TestCase):
    def test_one_slice_writes_the_catalog_the_gap_rows_and_the_census_with_the_expected_bytes(self):
        run, bundles, outcomes, _ = self.run_slice()
        write_actor_sound_census(run, bundles)
        self.assertEqual([(outcome['key'], outcome['status'], outcome['cacheHit'], outcome['bundleId'], outcome['references']) for outcome in outcomes],
                         [(GREMLIN_KEY, 'gap', False, 'actor-sounds:npc:20001', NO_REFERENCES), (SILENT_KEY, 'gap', False, None, NO_REFERENCES)])
        self.assertEqual(self.catalog_path.read_bytes(), self.expected_catalog_bytes())
        self.assertEqual(self.gap_rows_path.read_bytes(), expected_gap_row_bytes([*GREMLIN_GAP_ROWS, *SILENT_GAP_ROWS]))
        self.assertEqual((self.project_root / ACTOR_SOUND_CENSUS_RELATIVE_PATH).read_bytes(), canonical_json_bytes(expected_census()))


class ActorSoundSliceWriteCountTests(ActorSoundSliceFixture, unittest.TestCase):
    def test_a_slice_that_converts_two_bundles_writes_the_catalog_and_the_gap_row_file_once(self):
        _, _, outcomes, _ = self.run_slice()
        self.assertEqual(([outcome['key'] for outcome in outcomes], len(self.preflights)), ([GREMLIN_KEY, SILENT_KEY], 2))
        self.assertEqual(self.write_store.call_count, 1)
        self.assertEqual([call.args[0] for call in self.replace_file.call_args_list], [self.gap_rows_path])

    def test_a_slice_over_an_unchanged_store_writes_no_file(self):
        self.run_slice()
        self.assert_the_next_slice_writes_no_file()

    def test_a_slice_stopped_by_its_preflight_leaves_the_bundles_converted_so_far_synchronized(self):
        def refuse_the_second_bundle():
            if self.preflights:
                raise BatchPreflightRefusedError('synthetic refusal before the second bundle')
            self.preflights.append(True)

        run = ManifestActorSoundRun(self.project_root)
        with self.assertRaises(BatchPreflightRefusedError):
            run_actor_sound_slice(run, ActorSoundBundles(run, []), 5, refuse_the_second_bundle)
        self.assertEqual([receipt['unitKey'] for receipt in run.bundle_ledger.sealed_receipts()], [GREMLIN_KEY])
        self.assertEqual(self.catalog_path.read_bytes(), self.expected_catalog_bytes())
        self.assertEqual(self.gap_rows_path.read_bytes(), expected_gap_row_bytes(GREMLIN_GAP_ROWS))


class ActorSoundCombatAudioCapacityTests(ActorSoundSliceFixture, unittest.TestCase):
    def test_a_slice_whose_plan_exceeds_the_capacity_refuses_before_any_conversion_and_writes_nothing(self):
        self.write_catalog_with_combat_audio([*FOREIGN_COMBAT_AUDIO_RECORDS, GONE_NPC_COMBAT_AUDIO_RECORDS[0]])
        before = snapshot_tree(self.project_root)
        run = ManifestActorSoundRun(self.project_root)
        with self.assertRaisesRegex(CombatAudioCapacityExceededError,
                                    r'^the actor-sounds run would leave 3 combatAudio records \(2 kept, 1 written, 2 removed because their keys are '
                                    r'gone or silent\) over the capacity 2 of the current bundle keys; nothing was converted$'):
            run_actor_sound_slice(run, ActorSoundBundles(run, []), 5, lambda: self.preflights.append(True))
        self.assertEqual((self.preflights, list(run.bundle_ledger.sealed_receipts()), self.write_store.call_count), ([], [], 0))
        self.assertEqual(snapshot_tree(self.project_root), before)

    def test_a_plan_within_the_capacity_once_silent_and_gone_records_are_removed_converts_and_reports_the_gone_record(self):
        self.write_catalog_with_combat_audio([FOREIGN_COMBAT_AUDIO_RECORDS[0], STALE_SILENT_COMBAT_AUDIO_RECORD, GONE_NPC_COMBAT_AUDIO_RECORDS[0]])
        _, _, outcomes, gone_record_ids = self.run_slice()
        self.assertEqual(([outcome['key'] for outcome in outcomes], gone_record_ids), ([GREMLIN_KEY, SILENT_KEY], {'actor-sounds:npc:40001'}))
        self.assertEqual(self.catalog_path.read_bytes(),
                         json_bytes(self.catalog_with_combat_audio([GREMLIN_COMBAT_AUDIO_RECORD, FOREIGN_COMBAT_AUDIO_RECORDS[0]])))

    def test_records_of_gone_keys_are_removed_at_the_write_and_named_in_the_run_summary(self):
        self.write_catalog_with_combat_audio(GONE_NPC_COMBAT_AUDIO_RECORDS)
        run, bundles, outcomes, gone_record_ids = self.run_slice()
        self.assertEqual([outcome['key'] for outcome in outcomes], [GREMLIN_KEY, SILENT_KEY])
        self.assertEqual(self.catalog_path.read_bytes(), self.expected_catalog_bytes())
        summary = actor_sound_run_summary(write_actor_sound_census(run, bundles), gone_record_ids)
        self.assertEqual(summary['removedGoneCombatAudioRecords'], ['actor-sounds:npc:40001', 'actor-sounds:npc:40002'])


class ActorSoundHashReuseTests(ActorSoundSliceFixture, unittest.TestCase):
    def test_the_builder_is_hashed_once_and_sound_units_hold_the_converter_output_version(self):
        builder_path = Path(combat_audio_bundle.__file__)
        builder_reads = []
        read_bytes = Path.read_bytes

        def recorded_read_bytes(path):
            if path == builder_path:
                builder_reads.append(path)
            return read_bytes(path)

        with mock.patch.object(actor_sound_conversion, 'ActorPackageCensus'), \
                mock.patch.object(actor_sound_conversion, 'locked_input_records', return_value=[LOCKED_SOUND_PACKAGE_RECORD]), \
                mock.patch.object(Path, 'read_bytes', recorded_read_bytes):
            run = ConstructedActorSoundRun(self.project_root)
            sound_works = [run.sound_unit_work(SOUND_PACKAGE_RECORD, {'object': f'MonSound.hit_{export_index}', 'exportIndex': export_index},
                                               {'stableId': f'SYNTHETIC:{export_index}'}) for export_index in (1, 2, 3)]
            outcomes, _ = run_actor_sound_slice(run, ActorSoundBundles(run, []), 5, lambda: None)
        self.assertEqual((len(builder_reads), len(outcomes)), (1, 2))
        self.assertEqual([work.config['converterSha256'] for work in sound_works], [native_assets.implementation_hash()] * 3)
        self.assertEqual([work.fingerprint for work in sound_works],
                         [run.sound_ledger.unit_fingerprint([record['sha256'] for record in work.inputs], work.config) for work in sound_works])
        gremlin_receipt = next(receipt for receipt in run.bundle_ledger.sealed_receipts() if receipt['unitKey'] == GREMLIN_KEY)
        self.assertEqual(gremlin_receipt['config']['builderSha256'], hashlib.sha256(builder_path.read_bytes()).hexdigest())


class ActorSoundTableWorkInputTests(ActorSoundSliceFixture, unittest.TestCase):
    def constructed_run(self):
        with mock.patch.object(actor_sound_conversion, 'ActorPackageCensus'):
            return ConstructedActorSoundRun(self.project_root)

    def test_the_decoded_table_work_input_is_kept_under_its_own_content_hash_and_every_superseded_copy_is_removed_once_it_is_in_place(self):
        run = self.constructed_run()
        source_folder = run.lane_folder / ACTOR_SOUND_TABLES_FOLDER / NPCGRP_IDENTITY['sha256']
        earlier_decode = source_folder / 'npcgrp.json'
        earlier_decode.parent.mkdir(parents=True)
        earlier_decode.write_bytes(b'{"decodedUnder": "an earlier npcgrp layout"}')
        superseded_folder = source_folder / ('e' * 64)
        superseded_folder.mkdir()
        (superseded_folder / 'npcgrp.json').write_bytes(b'{"decodedUnder": "an earlier npcgrp reader"}')
        (superseded_folder / 'npcgrp.json.stopped_1.tmp').write_bytes(b'{"decodedUnder": "an earl')
        decoded_sha256 = hashlib.sha256(json_bytes(run.tables['npcgrp']['decoded'])).hexdigest()
        decoded_pin = run.table_pins('npcgrp')['decoded']
        self.assertEqual((decoded_pin['path'], decoded_pin['sha256']), (run.repository_relative(source_folder / decoded_sha256 / 'npcgrp.json'), decoded_sha256))
        self.assertEqual(sorted(path.relative_to(source_folder).as_posix() for path in source_folder.rglob('*')),
                         [decoded_sha256, f'{decoded_sha256}/npcgrp.json', 'npcgrp.dat'])
        changed_run = self.constructed_run()
        changed_run.tables['npcgrp']['decoded'] = {'synthetic': 'npcgrp decoded with other layout evidence under the same layout file'}
        changed_sha256 = hashlib.sha256(json_bytes(changed_run.tables['npcgrp']['decoded'])).hexdigest()
        unrelated_file = source_folder / decoded_sha256 / 'kept-by-its-owner.bin'
        unrelated_file.write_bytes(b'not a decoded npcgrp copy')
        changed_pin = changed_run.table_pins('npcgrp')['decoded']
        self.assertNotEqual(changed_sha256, decoded_sha256)
        self.assertEqual(changed_pin['path'], changed_run.repository_relative(source_folder / changed_sha256 / 'npcgrp.json'))
        self.assertEqual((source_folder / changed_sha256 / 'npcgrp.json').read_bytes(), json_bytes(changed_run.tables['npcgrp']['decoded']))
        self.assertEqual((unrelated_file.is_file(), (source_folder / decoded_sha256 / 'npcgrp.json').exists()), (True, False))

    def test_a_pipeline_test_run_whose_table_work_inputs_already_exist_in_the_real_lane_stores_refuses_to_remove_any_superseded_copy(self):
        run = self.constructed_run()
        source_folder = run.lane_folder / ACTOR_SOUND_TABLES_FOLDER / NPCGRP_IDENTITY['sha256']
        decoded_bytes = json_bytes(run.tables['npcgrp']['decoded'])
        current_copy = source_folder / hashlib.sha256(decoded_bytes).hexdigest() / 'npcgrp.json'
        current_copy.parent.mkdir(parents=True)
        current_copy.write_bytes(decoded_bytes)
        (source_folder / 'npcgrp.dat').write_bytes(run.tables['npcgrp']['original'])
        superseded_copy = source_folder / ('e' * 64) / 'npcgrp.json'
        superseded_copy.parent.mkdir()
        superseded_copy.write_bytes(b'{"decodedUnder": "an earlier npcgrp reader"}')
        with (mock.patch.object(store_paths, 'REAL_LANE_STORES_FOLDER', run.lane_folder),
              mock.patch.dict(os.environ, {PIPELINE_TEST_RUN_ENVIRONMENT_VARIABLE: '1'}),
              self.assertRaisesRegex(RealLaneStoreWriteRefusedError, 'may not write the real lane stores')):
            run.table_pins('npcgrp')
        self.assertEqual(superseded_copy.read_bytes(), b'{"decodedUnder": "an earlier npcgrp reader"}')

    def test_a_table_work_input_write_stopped_before_its_rename_leaves_no_file_and_the_next_run_writes_it_whole(self):
        run = self.constructed_run()
        source_folder = run.lane_folder / ACTOR_SOUND_TABLES_FOLDER / NPCGRP_IDENTITY['sha256']
        with (mock.patch.object(Path, 'replace', side_effect=OSError('stopped before the rename')),
              self.assertRaisesRegex(OSError, 'stopped before the rename')):
            run.table_pins('npcgrp')
        self.assertEqual([path for path in source_folder.rglob('*') if path.is_file()], [])
        decoded_pin = self.constructed_run().table_pins('npcgrp')['decoded']
        self.assertEqual((run.project_root / decoded_pin['path']).read_bytes(), json_bytes(run.tables['npcgrp']['decoded']))
        self.assertEqual((source_folder / 'npcgrp.dat').read_bytes(), run.tables['npcgrp']['original'])

    def test_a_decoded_table_work_input_whose_bytes_differ_from_its_content_hash_name_is_refused(self):
        run = self.constructed_run()
        decoded_bytes = json_bytes(run.tables['npcgrp']['decoded'])
        corrupt_path = run.lane_folder / ACTOR_SOUND_TABLES_FOLDER / NPCGRP_IDENTITY['sha256'] / hashlib.sha256(decoded_bytes).hexdigest() / 'npcgrp.json'
        corrupt_path.parent.mkdir(parents=True)
        corrupt_path.write_bytes(b'{"corrupt": true}')
        with self.assertRaisesRegex(actor_sound_conversion.ActorSoundConversionError, 'differs from the decoded source'):
            run.table_pins('npcgrp')


class ActorSoundSealedBundleRepairTests(ActorSoundSliceFixture, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.run_slice()
        self.preflights.clear()

    def assert_the_next_slice_converts_nothing_and_leaves_the_expected_catalog(self):
        _, _, outcomes, _ = self.run_slice()
        self.assertEqual((outcomes, self.preflights), ([], []))
        self.assertEqual(self.catalog_path.read_bytes(), self.expected_catalog_bytes())
        self.assert_the_next_slice_writes_no_file()

    def test_the_missing_record_of_a_sealed_bundle_is_added_again(self):
        self.write_catalog_with_combat_audio(None)
        self.assert_the_next_slice_converts_nothing_and_leaves_the_expected_catalog()

    def test_a_record_that_pins_another_manifest_is_replaced_by_the_record_of_the_sealed_receipt(self):
        self.write_catalog_with_combat_audio([STALE_GREMLIN_COMBAT_AUDIO_RECORD])
        self.assert_the_next_slice_converts_nothing_and_leaves_the_expected_catalog()

    def test_the_record_of_a_bundle_sealed_without_a_manifest_is_removed(self):
        self.write_catalog_with_combat_audio([GREMLIN_COMBAT_AUDIO_RECORD, STALE_SILENT_COMBAT_AUDIO_RECORD])
        self.assert_the_next_slice_converts_nothing_and_leaves_the_expected_catalog()

    def test_the_record_of_a_key_that_is_gone_is_removed_without_converting(self):
        self.write_catalog_with_combat_audio([GREMLIN_COMBAT_AUDIO_RECORD, GONE_NPC_COMBAT_AUDIO_RECORDS[0]])
        _, _, outcomes, gone_record_ids = self.run_slice()
        self.assertEqual((outcomes, self.preflights, gone_record_ids), ([], [], {'actor-sounds:npc:40001'}))
        self.assertEqual(self.catalog_path.read_bytes(), self.expected_catalog_bytes())
        self.assert_the_next_slice_writes_no_file()

    def test_a_stale_record_and_a_record_without_a_manifest_are_repaired_in_one_slice(self):
        self.write_catalog_with_combat_audio([STALE_GREMLIN_COMBAT_AUDIO_RECORD, STALE_SILENT_COMBAT_AUDIO_RECORD])
        self.assert_the_next_slice_converts_nothing_and_leaves_the_expected_catalog()
        self.assertEqual(self.gap_rows_path.read_bytes(), expected_gap_row_bytes([*GREMLIN_GAP_ROWS, *SILENT_GAP_ROWS]))

    def test_the_deleted_gap_row_file_gets_the_rows_of_the_sealed_bundles_again(self):
        self.gap_rows_path.unlink()
        _, _, outcomes, _ = self.run_slice()
        self.assertEqual((outcomes, self.preflights), ([], []))
        self.assertEqual(self.gap_rows_path.read_bytes(), expected_gap_row_bytes([*GREMLIN_GAP_ROWS, *SILENT_GAP_ROWS]))
        self.assert_the_next_slice_writes_no_file()


CHARGRP_IDENTITY = {'path': 'system/chargrp.dat', 'sha256': 'f' * 64}
ATTACK_VOICE_REFUSAL = 'converter-refused:synthetic attack voice group refusal'
CHARGRP_BINDING_WITH_UNRESOLVED_DAMAGE = {**CHARGRP_BINDING, 'routes': {role: route for role, route in CHARGRP_BINDING['routes'].items() if role != 'damage'},
                                          'unresolved': {'damage': {'reason': 'combat-role-route-unresolved:chargrp/damage', 'detail': 'synthetic'}}}


def expected_character_gap_row(evidence_unit, reason):
    return {'key': 'character:1', 'part': 'audio', 'step': 'actor-sounds', 'status': 'gap', 'reason': reason, 'sourceIdentity': CHARGRP_IDENTITY,
            'evidence': f'work/{evidence_unit}/actor-sounds/receipt.json'}


CHARACTER_GAP_ROWS = [expected_character_gap_row('character__1', 'combat-role-route-unresolved:chargrp/damage'),
                      expected_character_gap_row('character__1__attack-voice__0', ATTACK_VOICE_REFUSAL)]


class CharacterManifestActorSoundRun(ManifestActorSoundRun):
    def __init__(self, project_root):
        super().__init__(project_root)
        self.tables['chargrp'] = dict(CHARGRP_TABLE)

    def routes(self, name):
        return CHARGRP_BINDING_WITH_UNRESOLVED_DAMAGE if name == 'chargrp' else NO_BOUND_NPCGRP_ROUTES

    def built_bundle(self, bundle_key, actor_rows, routes_by_table, inventory, coverage_rows, step_directory):
        if 'attackVoiceGroup' in actor_rows[0]:
            return None, [], ATTACK_VOICE_REFUSAL
        return super().built_bundle(bundle_key, actor_rows, routes_by_table, inventory, coverage_rows, step_directory)


class ActorSoundCharacterSliceTests(ActorSoundSliceFixture, unittest.TestCase):
    def setUp(self):
        super().setUp()
        player_profile_record = write_profile_manifest(self.store_root, 'native-player-profiles', [served_profile(1)])
        write_store_catalog(self.store_root, {**self.catalog_with_combat_audio(None),
                                              'playerProfiles': [{**player_profile_record, 'id': 'character-player-profiles'}]})

    def run_character_slice(self):
        run = CharacterManifestActorSoundRun(self.project_root)
        return run_actor_sound_slice(run, ActorSoundBundles(run, []), 5, lambda: self.preflights.append(True))[0]

    def test_a_character_and_its_attack_voice_group_seal_apart_and_their_gap_rows_share_the_character_key(self):
        outcomes = self.run_character_slice()
        self.assertEqual([(outcome['key'], outcome['reason'], outcome['bundleId']) for outcome in outcomes], [
            (GREMLIN_KEY, 'combat-role-route-unresolved:npcgrp/attackItem', 'actor-sounds:npc:20001'), (SILENT_KEY, 'npc-names-no-sound', None),
            ('character:1', 'combat-role-route-unresolved:chargrp/damage', 'actor-sounds:character:1'),
            ('character:1:attack-voice:0', ATTACK_VOICE_REFUSAL, None)])
        self.assertEqual([record['id'] for record in json.loads(self.catalog_path.read_bytes())['combatAudio']],
                         ['actor-sounds:character:1', 'actor-sounds:npc:20001'])
        self.assertEqual(self.gap_rows_path.read_bytes(), expected_gap_row_bytes([*CHARACTER_GAP_ROWS, *GREMLIN_GAP_ROWS, *SILENT_GAP_ROWS]))

    def test_the_gap_rows_of_each_sealed_bundle_are_kept_and_restored_by_their_receipt_evidence(self):
        self.run_character_slice()
        before = snapshot_tree(self.project_root)
        self.preflights.clear()
        self.assertEqual((self.run_character_slice(), self.preflights), ([], []))
        self.assertEqual(snapshot_tree(self.project_root), before)
        self.gap_rows_path.write_bytes(expected_gap_row_bytes([CHARACTER_GAP_ROWS[1], *GREMLIN_GAP_ROWS, *SILENT_GAP_ROWS]))
        self.assertEqual(self.run_character_slice(), [])
        self.assertEqual(self.gap_rows_path.read_bytes(), expected_gap_row_bytes([*CHARACTER_GAP_ROWS, *GREMLIN_GAP_ROWS, *SILENT_GAP_ROWS]))

    def test_an_unserved_character_loses_its_record_its_gap_rows_and_its_census_entry_without_converting(self):
        self.run_character_slice()
        self.write_catalog_with_combat_audio(json.loads(self.catalog_path.read_bytes())['combatAudio'])
        self.preflights.clear()
        run = CharacterManifestActorSoundRun(self.project_root)
        bundles = ActorSoundBundles(run, [])
        outcomes, gone_record_ids = run_actor_sound_slice(run, bundles, 5, lambda: self.preflights.append(True))
        self.assertEqual((outcomes, self.preflights, gone_record_ids), ([], [], {'actor-sounds:character:1'}))
        self.assertEqual(self.catalog_path.read_bytes(), self.expected_catalog_bytes())
        self.assertEqual(self.gap_rows_path.read_bytes(), expected_gap_row_bytes([*GREMLIN_GAP_ROWS, *SILENT_GAP_ROWS]))
        self.assertEqual(write_actor_sound_census(run, bundles)['sealedBundles'], [GREMLIN_KEY, SILENT_KEY])
        self.assert_the_next_slice_writes_no_file()


if __name__ == '__main__':
    unittest.main()
