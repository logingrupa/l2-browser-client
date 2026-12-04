import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from actors.actor_sound_batch import ActorSoundBundles, run_actor_sound_slice
from actors.actor_sound_bindings import (ACTOR_SOUND_STEP, NPC_NAMES_NO_SOUND_REASON, SKILL_SOUND_ROW_NAMES_NO_SOUND_REASON,
                                         actor_sound_bundle_id)
from actors import actor_sound_conversion
from actors.actor_sound_conversion import (ACTOR_SOUND_ALGORITHM_VERSION, ACTOR_SOUND_GAP_ROWS_RELATIVE_PATH, ACTOR_SOUND_UNIT_STEP,
                                           ActorSoundConversionRun, GapOnlyBundle)
from actors.actor_sound_lane_inputs import ACTOR_SOUND_RECIPE_FILE_NAME, ACTOR_SOUND_TABLES_FOLDER
from actors.combat_sound_route_recipe import read_combat_sound_route_recipe
from catalog_store_fixture import write_profile_manifest, write_store_catalog
from native_assets_lib import combat_audio_bundle
from native_assets_lib.gltf import json_bytes
from native_store.catalog_writer import read_store_catalog
from native_store.store_paths import lane_store_root, lane_work_root
from native_store.unit_ledger import UnitLedger

FIRST_BUILDER_SHA256 = 'a' * 64
CHANGED_BUILDER_SHA256 = 'b' * 64
GREMLIN_PROFILE = {'npcId': 20001, 'name': 'Gremlin', 'modelCatalogId': 'npc-model:gremlin', 'mesh': 'LineageMonsters.gremlin_m00'}
GREMLIN_TWIN_PROFILE = {'npcId': 20002, 'name': 'Gremlin Twin', 'modelCatalogId': 'npc-model:gremlin-twin', 'mesh': 'LineageMonsters.gremlin_m00'}
SILENT_PROFILE = {'npcId': 30001, 'name': 'Silent', 'modelCatalogId': 'npc-model:silent', 'mesh': 'SyntheticMonsters.silent_m00'}
SYNTHETIC_NPCGRP_ROWS = [{'npc_id': 20001, 'damage_sound': ['MonSound.gremlin_dmg_1', ''], 'attack_sound1': ['']},
                         {'npc_id': 30001, 'damage_sound': ['', ''], 'attack_sound1': ['']}]
GREMLIN_TWIN_NPCGRP_ROWS = [*SYNTHETIC_NPCGRP_ROWS, {'npc_id': 20002, 'damage_sound': ['MonSound.gremlin_dmg_2', ''], 'attack_sound1': ['']}]
NPCGRP_IDENTITY = {'path': 'system/npcgrp.dat', 'sha256': 'c' * 64}
SYNTHETIC_NPCGRP_DECODED = {'synthetic': 'npcgrp'}
CHANGED_NPCGRP_DECODED = {'synthetic': 'npcgrp decoded with other layout evidence under the same layout file'}
STALE_GREMLIN_COMBAT_AUDIO_RECORD = {'id': actor_sound_bundle_id('npc:20001'), 'manifest': f'/l2/combat-audio/{"d" * 64}/manifest.json',
                                     'manifestBytes': 1, 'manifestSha256': 'd' * 64}
STALE_SKILL_COMBAT_AUDIO_RECORD = {**STALE_GREMLIN_COMBAT_AUDIO_RECORD, 'id': actor_sound_bundle_id('skill-sound-row:0')}
SKILLSOUNDGRP_IDENTITY = {'path': 'system/skillsoundgrp.dat', 'sha256': 'e' * 64}
SILENT_SKILL_SOUND_ROWS = [{'skill_id': 1, 'skill_level': 1, 'cast_first': '', 'cast_volume': 0.0}]
NO_BOUND_NPCGRP_ROUTES = {'table': 'npcgrp', 'routes': {}, 'unresolved': {
    role: {'reason': f'combat-role-route-unresolved:npcgrp/{role}', 'detail': 'FL2NpcData::Serialize 0x104654f0 names no sound member in DAT order'}
    for role in ('attackItem', 'attackVoice', 'defense', 'damage')}}


class SyntheticActorSoundRun(ActorSoundConversionRun):
    def __init__(self, project_root, builder_sha256):
        work_root = lane_work_root(project_root, 'actors')
        self.project_root, self.store_root = Path(project_root), lane_store_root(project_root, 'actors')
        self.sound_ledger = UnitLedger(work_root, ACTOR_SOUND_UNIT_STEP, ACTOR_SOUND_ALGORITHM_VERSION)
        self.bundle_ledger = UnitLedger(work_root, ACTOR_SOUND_STEP, ACTOR_SOUND_ALGORITHM_VERSION)
        self.lane_folder = self.bundle_ledger.lane_folder
        self.combat_audio_builder_sha256 = builder_sha256
        self.route_recipe = read_combat_sound_route_recipe(ROOT)
        self.config_pins = {}
        self.tables = {'npcgrp': {'identity': NPCGRP_IDENTITY, 'original': b'synthetic npcgrp', 'decoded': SYNTHETIC_NPCGRP_DECODED,
                                  'rows': SYNTHETIC_NPCGRP_ROWS},
                       'skillsoundgrp': {'identity': SKILLSOUNDGRP_IDENTITY, 'original': b'synthetic skillsoundgrp',
                                         'decoded': {'synthetic': 'skillsoundgrp'}, 'rows': SILENT_SKILL_SOUND_ROWS}}

    def routes(self, name):
        return NO_BOUND_NPCGRP_ROUTES

    def bound_references(self, actor_rows):
        return []


def snapshot_tree(root):
    return {path.relative_to(root).as_posix(): (path.read_bytes(), path.stat().st_mtime_ns) for path in root.rglob('*') if path.is_file()}


class ActorSoundBundleResealTests(unittest.TestCase):
    def setUp(self):
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.project_root = Path(temporary_directory.name).resolve() / 'project'
        (self.project_root / 'artifacts').mkdir(parents=True)
        store_root = lane_store_root(self.project_root, 'actors')
        profile_record = write_profile_manifest(store_root, 'native-npc-profiles', [GREMLIN_PROFILE])
        write_store_catalog(store_root, {'schemaVersion': 1, 'models': [], 'npcProfiles': [profile_record]})
        self.preflights = []

    def run_batch(self, builder_sha256, skill_sound_rows=(), npcgrp_decoded=SYNTHETIC_NPCGRP_DECODED):
        run = SyntheticActorSoundRun(self.project_root, builder_sha256)
        run.tables['skillsoundgrp']['rows'] = list(skill_sound_rows)
        run.tables['npcgrp']['decoded'] = npcgrp_decoded
        outcomes, _ = run_actor_sound_slice(run, ActorSoundBundles(run, list(skill_sound_rows)), 5,
                                         lambda: self.preflights.append(builder_sha256))
        return run, outcomes

    def test_an_unchanged_sealed_bundle_is_skipped_without_writing_a_file(self):
        self.run_batch(FIRST_BUILDER_SHA256)
        before = snapshot_tree(self.project_root)
        _, outcomes = self.run_batch(FIRST_BUILDER_SHA256)
        self.assertEqual((outcomes, self.preflights), ([], [FIRST_BUILDER_SHA256]))
        self.assertEqual(snapshot_tree(self.project_root), before)

    def test_a_sealed_bundle_whose_builder_changed_is_resealed_by_the_batch(self):
        first_run, first_outcomes = self.run_batch(FIRST_BUILDER_SHA256)
        self.assertEqual([(outcome['key'], outcome['cacheHit']) for outcome in first_outcomes], [('npc:20001', False)])
        run, outcomes = self.run_batch(CHANGED_BUILDER_SHA256)
        self.assertEqual([(outcome['key'], outcome['cacheHit']) for outcome in outcomes], [('npc:20001', False)])
        self.assertEqual(self.preflights, [FIRST_BUILDER_SHA256, CHANGED_BUILDER_SHA256])
        [receipt] = run.bundle_ledger.sealed_receipts()
        self.assertEqual((receipt['unitKey'], receipt['config']['builderSha256']), ('npc:20001', CHANGED_BUILDER_SHA256))
        self.assertFalse(first_run.bundle_ledger.is_sealed('npc:20001', first_run.bundle_work('npc:20001', receipt['config']['actorRows'],
                                                                                             first_run.sealed_sound_outcome).fingerprint))

    def test_a_bundle_sealed_against_an_earlier_decoded_table_copy_is_resealed_and_every_current_bundle_names_a_copy_on_disk(self):
        first_run, _ = self.run_batch(FIRST_BUILDER_SHA256)
        [first_receipt] = first_run.bundle_ledger.sealed_receipts()
        first_copy_sha256 = first_receipt['config']['decodedTableSha256ByTable']['npcgrp']
        changed_run = SyntheticActorSoundRun(self.project_root, FIRST_BUILDER_SHA256)
        changed_run.tables['npcgrp']['decoded'] = CHANGED_NPCGRP_DECODED
        self.assertIsNone(changed_run.sealed_bundle_receipt('npc:20001', first_receipt['config']['actorRows']))
        run, outcomes = self.run_batch(FIRST_BUILDER_SHA256, npcgrp_decoded=CHANGED_NPCGRP_DECODED)
        self.assertEqual([(outcome['key'], outcome['cacheHit']) for outcome in outcomes], [('npc:20001', False)])
        tables_folder = run.lane_folder / ACTOR_SOUND_TABLES_FOLDER / NPCGRP_IDENTITY['sha256']
        current_receipts = [receipt for receipt in run.bundle_ledger.sealed_receipts()
                            if receipt['fingerprint'] == run.bundle_work(receipt['unitKey'], receipt['config']['actorRows'],
                                                                         run.sealed_sound_outcome).fingerprint]
        self.assertEqual([receipt['unitKey'] for receipt in current_receipts], ['npc:20001'])
        for receipt in current_receipts:
            named_copy = tables_folder / receipt['config']['decodedTableSha256ByTable']['npcgrp'] / 'npcgrp.json'
            self.assertEqual(named_copy.read_bytes(), json_bytes(CHANGED_NPCGRP_DECODED))
        self.assertEqual((tables_folder / first_copy_sha256 / 'npcgrp.json').read_bytes(), json_bytes(SYNTHETIC_NPCGRP_DECODED))

    def run_recipe_naming_batch(self, limit, npcgrp_decoded):
        run = SyntheticActorSoundRun(self.project_root, FIRST_BUILDER_SHA256)
        run.client_access = SimpleNamespace(root=self.project_root / 'client')
        run.tables['npcgrp']['decoded'], run.tables['npcgrp']['rows'] = npcgrp_decoded, GREMLIN_TWIN_NPCGRP_ROWS
        with (mock.patch.object(actor_sound_conversion, 'build_actor_sound_recipe',
                                lambda bundle_key, actor_rows, decoded_rows, routes_by_table, recipe_inputs: {'bundleKey': bundle_key,
                                                                                                              'tables': recipe_inputs['tables']}),
              mock.patch.object(combat_audio_bundle, 'prepare', side_effect=ValueError('synthetic builder refusal'))):
            outcomes, _ = run_actor_sound_slice(run, ActorSoundBundles(run, []), limit, lambda: None)
        return run, outcomes

    def sealed_recipe_table_paths(self, run, bundle_key):
        receipt = run.bundle_ledger.sealed_receipt(bundle_key)
        [recipe_output] = [output for output in receipt['outputs'] if Path(output['path']).name == ACTOR_SOUND_RECIPE_FILE_NAME]
        recipe = json.loads(run.bundle_ledger.lane_output_path(recipe_output['path']).read_bytes())
        return receipt, {table: pins['decoded']['path'] for table, pins in recipe['tables'].items()}

    def test_a_limited_slice_after_the_decoded_copy_changes_keeps_the_copy_every_bundle_it_did_not_rebuild_names(self):
        store_root = lane_store_root(self.project_root, 'actors')
        profile_record = write_profile_manifest(store_root, 'native-npc-profiles', [GREMLIN_PROFILE, GREMLIN_TWIN_PROFILE])
        write_store_catalog(store_root, {'schemaVersion': 1, 'models': [], 'npcProfiles': [profile_record]})
        tables_folder = lane_work_root(self.project_root, 'actors').parent / ACTOR_SOUND_TABLES_FOLDER / NPCGRP_IDENTITY['sha256']
        legacy_copy = tables_folder / 'npcgrp.json'
        legacy_copy.parent.mkdir(parents=True)
        legacy_copy.write_bytes(b'{"decodedUnder": "the pre-branch unhashed npcgrp copy"}')
        first_run, first_outcomes = self.run_recipe_naming_batch(5, SYNTHETIC_NPCGRP_DECODED)
        self.assertEqual([outcome['key'] for outcome in first_outcomes], ['npc:20001', 'npc:20002'])
        first_twin_receipt, first_twin_paths = self.sealed_recipe_table_paths(first_run, 'npc:20002')
        self.assertEqual(self.sealed_recipe_table_paths(first_run, 'npc:20001')[1], first_twin_paths)
        run, outcomes = self.run_recipe_naming_batch(1, CHANGED_NPCGRP_DECODED)
        self.assertEqual([(outcome['key'], outcome['cacheHit']) for outcome in outcomes], [('npc:20001', False)])
        twin_receipt, twin_paths = self.sealed_recipe_table_paths(run, 'npc:20002')
        self.assertEqual((twin_receipt['fingerprint'], twin_paths), (first_twin_receipt['fingerprint'], first_twin_paths))
        self.assertEqual((self.project_root / twin_paths['npcgrp']).read_bytes(), json_bytes(SYNTHETIC_NPCGRP_DECODED))
        rebuilt_paths = self.sealed_recipe_table_paths(run, 'npc:20001')[1]
        self.assertNotEqual(rebuilt_paths, twin_paths)
        self.assertEqual((self.project_root / rebuilt_paths['npcgrp']).read_bytes(), json_bytes(CHANGED_NPCGRP_DECODED))
        self.assertEqual(legacy_copy.read_bytes(), b'{"decodedUnder": "the pre-branch unhashed npcgrp copy"}')

    def test_a_bundle_resealed_without_a_manifest_loses_its_combat_audio_record(self):
        store_root = lane_store_root(self.project_root, 'actors')
        catalog, _ = read_store_catalog(store_root)
        write_store_catalog(store_root, {**catalog, 'combatAudio': [STALE_GREMLIN_COMBAT_AUDIO_RECORD]})
        _, outcomes = self.run_batch(FIRST_BUILDER_SHA256)
        self.assertEqual([(outcome['key'], outcome['bundleId']) for outcome in outcomes], [('npc:20001', None)])
        self.assertEqual(read_store_catalog(store_root)[0]['combatAudio'], [])

    def test_a_skill_sound_row_that_names_no_sound_is_sealed_once_and_skipped_by_the_next_slice(self):
        run, first_outcomes = self.run_batch(FIRST_BUILDER_SHA256, SILENT_SKILL_SOUND_ROWS)
        self.assertEqual([(outcome['key'], outcome['status'], outcome['reason'], outcome['cacheHit']) for outcome in first_outcomes],
                         [('npc:20001', 'gap', 'combat-role-route-unresolved:npcgrp/attackItem', False),
                          ('skill-sound-row:0', 'gap', SKILL_SOUND_ROW_NAMES_NO_SOUND_REASON, False)])
        skill_receipt = next(receipt for receipt in run.bundle_ledger.sealed_receipts() if receipt['unitKey'] == 'skill-sound-row:0')
        self.assertEqual((skill_receipt['config']['sourceTableIdentity'], skill_receipt['config']['skillSoundRow']),
                         (SKILLSOUNDGRP_IDENTITY, {'rowOrdinal': 0, 'match': [{'pointer': '/skill_id', 'value': 1},
                                                                              {'pointer': '/skill_level', 'value': 1}]}))
        gap_rows = json.loads((run.lane_folder / ACTOR_SOUND_GAP_ROWS_RELATIVE_PATH).read_bytes())['rows']
        receipt_evidence = (run.bundle_ledger.unit_step_directory('skill-sound-row:0') / 'receipt.json').relative_to(run.lane_folder).as_posix()
        self.assertEqual([(row['reason'], row['evidence']) for row in gap_rows if row['key'] == 'skill-sound-row:0'],
                         [(SKILL_SOUND_ROW_NAMES_NO_SOUND_REASON, receipt_evidence)])
        self.assertEqual(skill_receipt['gapRows'], [row for row in gap_rows if row['key'] == 'skill-sound-row:0'])
        _, second_outcomes = self.run_batch(FIRST_BUILDER_SHA256, SILENT_SKILL_SOUND_ROWS)
        self.assertEqual(second_outcomes, [])

    def test_each_row_of_a_duplicate_skill_and_level_pair_seals_its_own_row_ordinal_and_resolves_to_its_own_row(self):
        rows = [{**SILENT_SKILL_SOUND_ROWS[0], 'cast_first': 'SkillSound.a'}, {**SILENT_SKILL_SOUND_ROWS[0], 'cast_first': 'SkillSound.b'}]
        run, outcomes = self.run_batch(FIRST_BUILDER_SHA256, rows)
        self.assertEqual([outcome['key'] for outcome in outcomes[1:]], ['skill-sound-row:0', 'skill-sound-row:1'])
        receipts = {receipt['unitKey']: receipt for receipt in run.bundle_ledger.sealed_receipts()}
        self.assertEqual([receipts[f'skill-sound-row:{ordinal}']['config']['actorRows'][0]['rowOrdinal'] for ordinal in (0, 1)], [0, 1])
        self.assertEqual([receipts[f'skill-sound-row:{ordinal}']['config']['actorRows'][0]['match'][2:] for ordinal in (0, 1)],
                         [[{'pointer': '/cast_first', 'value': 'SkillSound.a'}], [{'pointer': '/cast_first', 'value': 'SkillSound.b'}]])
        self.assertEqual([run.actor_table_row(receipts[f'skill-sound-row:{ordinal}']['config']['actorRows'][0]) for ordinal in (0, 1)], rows)

    def test_both_rows_of_a_byte_identical_skill_and_level_pair_seal_as_the_named_identical_pair_gap(self):
        rows = [{**SILENT_SKILL_SOUND_ROWS[0], 'cast_first': 'SkillSound.a'}] * 2
        run, outcomes = self.run_batch(FIRST_BUILDER_SHA256, rows)
        self.assertEqual([(outcome['key'], outcome['status'], outcome['reason']) for outcome in outcomes[1:]],
                         [('skill-sound-row:0', 'gap', 'skillsound-row-identical-pair-ordinal-unrecorded:2'),
                          ('skill-sound-row:1', 'gap', 'skillsound-row-identical-pair-ordinal-unrecorded:2')])
        receipts = {receipt['unitKey']: receipt for receipt in run.bundle_ledger.sealed_receipts()}
        self.assertEqual([receipts[f'skill-sound-row:{ordinal}']['config']['skillSoundRow']['rowOrdinal'] for ordinal in (0, 1)], [0, 1])
        self.assertEqual(read_store_catalog(run.store_root)[0].get('combatAudio', []), [])

    def test_a_bundle_that_loses_its_sound_row_loses_its_combat_audio_record(self):
        run = SyntheticActorSoundRun(self.project_root, FIRST_BUILDER_SHA256)
        catalog, _ = read_store_catalog(run.store_root)
        write_store_catalog(run.store_root, {**catalog, 'combatAudio': [STALE_SKILL_COMBAT_AUDIO_RECORD]})
        outcome, store_state = run.convert_gap_only_bundle(GapOnlyBundle('skill-sound-row:0', SKILL_SOUND_ROW_NAMES_NO_SOUND_REASON,
                                                                         SKILLSOUNDGRP_IDENTITY, {}))
        ActorSoundBundles(run, SILENT_SKILL_SOUND_ROWS).synchronize_store(run, {'skill-sound-row:0': store_state}, {})
        self.assertEqual((outcome['status'], outcome['bundleId']), ('gap', None))
        self.assertEqual(read_store_catalog(run.store_root)[0]['combatAudio'], [])

    def test_an_npc_whose_row_names_no_sound_gets_no_bundle_record_and_a_listed_gap_sealed_once(self):
        store_root = lane_store_root(self.project_root, 'actors')
        profile_record = write_profile_manifest(store_root, 'native-npc-profiles', [GREMLIN_PROFILE, SILENT_PROFILE])
        stale_silent_record = {**STALE_GREMLIN_COMBAT_AUDIO_RECORD, 'id': actor_sound_bundle_id('npc:30001')}
        write_store_catalog(store_root, {'schemaVersion': 1, 'models': [], 'npcProfiles': [profile_record], 'combatAudio': [stale_silent_record]})
        run, outcomes = self.run_batch(FIRST_BUILDER_SHA256)
        self.assertEqual([(outcome['key'], outcome['status'], outcome['reason'], outcome['bundleId']) for outcome in outcomes],
                         [('npc:20001', 'gap', 'combat-role-route-unresolved:npcgrp/attackItem', None),
                          ('npc:30001', 'gap', NPC_NAMES_NO_SOUND_REASON, None)])
        self.assertEqual(read_store_catalog(store_root)[0]['combatAudio'], [])
        silent_receipt = next(receipt for receipt in run.bundle_ledger.sealed_receipts() if receipt['unitKey'] == 'npc:30001')
        self.assertEqual(([row['reason'] for row in silent_receipt['gapRows']], silent_receipt['config']['sourceTableIdentity'],
                          silent_receipt['config']['npcMatch']), ([NPC_NAMES_NO_SOUND_REASON], NPCGRP_IDENTITY, [{'pointer': '/npc_id', 'value': 30001}]))
        _, second_outcomes = self.run_batch(FIRST_BUILDER_SHA256)
        self.assertEqual(second_outcomes, [])


if __name__ == '__main__':
    unittest.main()
