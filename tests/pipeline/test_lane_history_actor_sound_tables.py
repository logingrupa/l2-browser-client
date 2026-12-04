import json
from pathlib import Path
import shutil
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from actors.actor_sound_lane_inputs import ACTOR_SOUND_DECODED_TABLES_FOLDER, ACTOR_SOUND_RECIPE_FILE_NAME, ACTOR_SOUND_TABLES_FOLDER
from native_assets_lib.gltf import json_bytes
from native_store.lane_history_survey import survey_lane_history
from native_store.move_unreferenced_lane_history import plan_lane_history
from native_store.verified_file_writes import sha256_hex
from support.shared_lane_fixture import write_file
from test_move_unreferenced_lane_history import LaneHistoryTestCase

SOURCE_SHA256 = 'c' * 64
OLD_DECODED_SHA256 = 'd' * 64
NEW_DECODED_SHA256 = 'e' * 64
UNNAMED_DECODED_SHA256 = 'a' * 64
TABLES_AREA_RELATIVE = f'actors/{ACTOR_SOUND_TABLES_FOLDER}'
SOURCE_TABLES_RELATIVE = f'{TABLES_AREA_RELATIVE}/{SOURCE_SHA256}'
LEGACY_COPY = f'{SOURCE_TABLES_RELATIVE}/npcgrp.json'
OLD_COPY = f'{SOURCE_TABLES_RELATIVE}/{OLD_DECODED_SHA256}/npcgrp.json'
NEW_COPY = f'actors/{ACTOR_SOUND_DECODED_TABLES_FOLDER}/{NEW_DECODED_SHA256}/npcgrp.json'
UNNAMED_NEW_COPY = f'actors/{ACTOR_SOUND_DECODED_TABLES_FOLDER}/{UNNAMED_DECODED_SHA256}/npcgrp.json'
ORIGINAL_TABLE = f'{SOURCE_TABLES_RELATIVE}/npcgrp.dat'
TABLE_INPUTS = (LEGACY_COPY, OLD_COPY, NEW_COPY, ORIGINAL_TABLE)
OLD_BUNDLE_UNIT_FOLDERS = ('npc__20002', 'npc__20003')
UNNAMED_COPY_PAYLOAD = b'table input never named'


def repository_path(lane_stores_relative):
    return f'artifacts/lane-store/{lane_stores_relative}'


def table_pins(decoded_relative):
    return {'npcgrp': {'original': {'path': repository_path(ORIGINAL_TABLE), 'sha256': SOURCE_SHA256},
                       'decoded': {'path': repository_path(decoded_relative), 'sha256': 'f' * 64}}}


class ActorSoundTableHistoryTests(LaneHistoryTestCase):
    def setUp(self):
        super().setUp()
        self.addCleanup(shutil.rmtree, self.actors / ACTOR_SOUND_TABLES_FOLDER)
        for relative in TABLE_INPUTS:
            write_file(self.lane_stores / relative, f'table input {relative}'.encode())
        for unit_folder in OLD_BUNDLE_UNIT_FOLDERS:
            self.write_sealed_recipe(unit_folder, OLD_COPY)
        self.write_sealed_recipe('npc__20001', NEW_COPY)

    def write_sealed_recipe(self, unit_folder, decoded_relative):
        recipe_path = f'work/{unit_folder}/actor-sounds/{ACTOR_SOUND_RECIPE_FILE_NAME}'
        recipe_bytes = json_bytes({'bundleKey': unit_folder.replace('__', ':'), 'tables': table_pins(decoded_relative)})
        write_file(self.actors / recipe_path, recipe_bytes)
        step_folder = self.actors / 'work' / unit_folder / 'actor-sounds'
        receipt_bytes = json_bytes({'inputs': [{'path': 'system/npcgrp.dat', 'sha256': SOURCE_SHA256}],
                                    'outputs': [{'path': recipe_path, 'sha256': sha256_hex(recipe_bytes), 'bytes': len(recipe_bytes)}]})
        write_file(step_folder / 'receipt.json', receipt_bytes)
        write_file(step_folder / 'complete.json', json_bytes({'receiptSha256': sha256_hex(receipt_bytes)}))

    def unseal(self, unit_folder):
        (self.actors / 'work' / unit_folder / 'actor-sounds' / 'complete.json').unlink()

    def add_combat_audio_manifest(self, store_root, decoded_relative):
        manifest_bytes = json_bytes({'kind': 'native-combat-audio-dependencies', 'tables': table_pins(decoded_relative)})
        manifest_sha256 = sha256_hex(manifest_bytes)
        write_file(store_root / 'combat-audio' / manifest_sha256 / 'manifest.json', manifest_bytes)
        catalog = json.loads((store_root / 'catalog.json').read_bytes())
        catalog['combatAudio'] = [{'id': 'actor-sounds:npc:20001', 'manifest': f'/l2/combat-audio/{manifest_sha256}/manifest.json',
                                   'manifestBytes': len(manifest_bytes), 'manifestSha256': manifest_sha256}]
        (store_root / 'catalog.json').write_bytes(json.dumps(catalog, sort_keys=True).encode())

    def movable_table_inputs(self):
        survey = survey_lane_history(self.lane_checkout, self.lane_stores, ('actors', 'integration', 'world'))
        return sorted(file.relative for file in survey.movable if file.relative.startswith(TABLES_AREA_RELATIVE + '/'))

    def test_a_decoded_copy_stays_while_any_sealed_recipe_names_it_and_moves_once_none_does(self):
        self.assertEqual(self.movable_table_inputs(), [LEGACY_COPY])
        self.unseal(OLD_BUNDLE_UNIT_FOLDERS[0])
        self.assertEqual(self.movable_table_inputs(), [LEGACY_COPY])
        self.unseal(OLD_BUNDLE_UNIT_FOLDERS[1])
        self.assertEqual(self.movable_table_inputs(), [OLD_COPY, LEGACY_COPY])

    def test_a_decoded_copy_in_the_content_hash_layout_stays_while_a_sealed_recipe_names_it_and_moves_with_the_original_once_none_does(self):
        write_file(self.lane_stores / UNNAMED_NEW_COPY, UNNAMED_COPY_PAYLOAD)
        self.assertEqual(self.movable_table_inputs(), [LEGACY_COPY, UNNAMED_NEW_COPY])
        for unit_folder in (*OLD_BUNDLE_UNIT_FOLDERS, 'npc__20001'):
            self.unseal(unit_folder)
        self.assertEqual(self.movable_table_inputs(), [OLD_COPY, ORIGINAL_TABLE, LEGACY_COPY, UNNAMED_NEW_COPY, NEW_COPY])

    def test_a_decoded_copy_a_lane_combat_audio_manifest_names_stays_after_its_recipes_are_unsealed(self):
        self.add_combat_audio_manifest(self.actors / 'l2', OLD_COPY)
        for unit_folder in OLD_BUNDLE_UNIT_FOLDERS:
            self.unseal(unit_folder)
        self.assertEqual(self.movable_table_inputs(), [LEGACY_COPY])

    def test_the_legacy_unhashed_copy_stays_while_the_served_combat_audio_manifest_names_it_and_moves_once_none_does(self):
        self.add_combat_audio_manifest(self.served_root, LEGACY_COPY)
        self.assertEqual(self.movable_table_inputs(), [])
        self.add_combat_audio_manifest(self.served_root, NEW_COPY)
        self.assertEqual(self.movable_table_inputs(), [LEGACY_COPY])

    def test_the_legacy_unhashed_copy_a_pre_branch_sealed_recipe_names_stays_until_that_recipe_is_unsealed(self):
        self.write_sealed_recipe('npc__20004', LEGACY_COPY)
        self.assertEqual(self.movable_table_inputs(), [])
        self.unseal('npc__20004')
        self.assertEqual(self.movable_table_inputs(), [LEGACY_COPY])

    def test_a_plan_reports_the_unnamed_table_inputs_of_both_layouts_as_lane_work_history(self):
        write_file(self.lane_stores / UNNAMED_NEW_COPY, UNNAMED_COPY_PAYLOAD)
        legacy_bytes = len(f'table input {LEGACY_COPY}')
        report = plan_lane_history(self.lane_checkout)
        self.assertEqual(report['lanes']['actors'][ACTOR_SOUND_TABLES_FOLDER],
                         {'files': 2, 'bytesFreed': legacy_bytes + len(UNNAMED_COPY_PAYLOAD),
                          'byFolder': {SOURCE_SHA256: legacy_bytes, ACTOR_SOUND_DECODED_TABLES_FOLDER.rpartition('/')[2]: len(UNNAMED_COPY_PAYLOAD)}})


if __name__ == '__main__':
    unittest.main()
