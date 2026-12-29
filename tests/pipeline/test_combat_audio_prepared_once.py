import copy
import json
import os
from pathlib import Path
from types import SimpleNamespace
import sys
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from actors import actor_sound_conversion
from actors.actor_sound_conversion import ActorSoundConversionRun
from native_assets_lib import combat_audio_bundle as subject
from native_assets_lib.gltf import json_bytes
from native_assets_lib.sha256_identity import sha256_hex_digest
from native_store.converter_source_closure import process_scripts_source_index
from native_store.step_source_modules import step_source_modules
from native_store.store_paths import StorePathError, lane_store_root
from test_native_combat_audio import CombatAudioFixture

DECODER_SOURCES_SHA256 = 'a' * 64
RECIPE_PATH = 'recipes/combat.json'
FIRST_SOUND_FOLDER = 'inputs/corpus/cache/10'


class PreparedBundleFixture(CombatAudioFixture):
    def prepared(self, parsed_tables=None):
        return subject.prepare(self.root, self.root / RECIPE_PATH, parsed_tables)

    def manifest_bytes(self, parsed_tables=None):
        return self.prepared(parsed_tables)[1]['manifest.json']

    def replace_folder_with_a_junction(self, relative):
        try:
            import _winapi
        except ImportError as error:
            self.skipTest(f'NTFS junctions unavailable: {error}')
        folder, moved = self.root / relative, self.root / 'moved-away'
        folder.rename(moved)
        _winapi.CreateJunction(str(moved), str(folder))
        self.addCleanup(lambda: folder.rmdir() if folder.exists() else None)


class KeptParsedTableTests(PreparedBundleFixture):
    def setUp(self):
        super().setUp()
        parsing = mock.patch.object(subject, 'parsed_table', wraps=subject.parsed_table)
        self.parsing = parsing.start()
        self.addCleanup(parsing.stop)

    def parsed_names(self):
        return [call.args[0] for call in self.parsing.call_args_list]

    def test_a_kept_table_is_parsed_once_and_every_bundle_equals_one_prepared_without_it(self):
        fresh = self.manifest_bytes()
        self.parsing.reset_mock()
        parsed_tables = subject.ParsedTables(DECODER_SOURCES_SHA256)
        self.assertEqual([self.manifest_bytes(parsed_tables) for _ in range(3)], [fresh] * 3)
        self.assertEqual(self.parsed_names(), ['chargrp', 'npcgrp'])

    def test_another_decoder_identity_or_another_decoded_table_is_parsed_again(self):
        parsed_tables = subject.ParsedTables(DECODER_SOURCES_SHA256)
        first = self.manifest_bytes(parsed_tables)
        parsed_tables.decoder_sources_sha256 = 'b' * 64
        self.assertEqual(self.manifest_bytes(parsed_tables), first)
        self.assertEqual(self.parsed_names(), ['chargrp', 'npcgrp'] * 2)
        self.parsing.reset_mock()
        self.npc_rows[1]['sound_radius'] = 75.0
        self.save()
        changed = self.manifest_bytes(parsed_tables)
        self.assertEqual((self.parsed_names(), self.selection(json.loads(changed), 'musveren')['numeric']['sound_radius']), (['npcgrp'], 75.0))
        self.assertEqual(changed, self.manifest_bytes())

    def test_the_decoder_identity_of_a_run_covers_the_table_decoder_the_json_reader_and_the_bundle_builder(self):
        closure = process_scripts_source_index().closure_relative_paths(step_source_modules('actors', 'actor-sounds'))
        for source in ('native_catalog/tables.py', 'native_assets_lib/strict_json.py', 'native_assets_lib/combat_audio_bundle.py'):
            self.assertIn(source, closure)
        run = ActorSoundConversionRun.__new__(ActorSoundConversionRun)
        run.bundle_ledger = SimpleNamespace(converter_sources_sha256=DECODER_SOURCES_SHA256)
        self.assertEqual(run.parsed_tables.decoder_sources_sha256, DECODER_SOURCES_SHA256)
        self.assertIs(run.parsed_tables, run.parsed_tables)

    def test_the_files_of_a_kept_table_are_still_read_and_hashed_for_every_bundle(self):
        parsed_tables = subject.ParsedTables(DECODER_SOURCES_SHA256)
        self.manifest_bytes(parsed_tables)
        for name in ('inputs/npcgrp.json', 'inputs/system/npcgrp.dat'):
            with self.subTest(name=name):
                original = (self.root / name).read_bytes()
                (self.root / name).write_bytes(original[:-1] + b' ')
                with self.assertRaisesRegex(ValueError, f'Input hash differs: {name}'):
                    self.manifest_bytes(parsed_tables)
                (self.root / name).write_bytes(original)

    def test_a_bundle_shares_no_object_with_the_kept_rows_or_reader(self):
        parsed_tables = subject.ParsedTables(DECODER_SOURCES_SHA256)
        manifest, _, _ = self.prepared(parsed_tables)
        expected = json.loads(json.dumps(manifest))
        self.selection(manifest, 'musveren')['raw']['damage_sound'].clear()
        manifest['tables']['npcgrp']['reader']['schema'].clear()
        self.assertEqual(json.loads(self.manifest_bytes(parsed_tables)), expected)


class FolderLinkCheckTests(PreparedBundleFixture):
    def test_a_junction_that_appears_between_two_bundles_is_refused_by_the_second(self):
        parsed_tables = subject.ParsedTables(DECODER_SOURCES_SHA256)
        self.manifest_bytes(parsed_tables)
        self.replace_folder_with_a_junction(FIRST_SOUND_FOLDER)
        with self.assertRaisesRegex(StorePathError, 'Symlink/junction/reparse boundary refused'):
            self.manifest_bytes(parsed_tables)

    def test_a_junction_that_appears_between_the_prepare_and_the_write_is_refused_before_anything_is_written(self):
        manifest, payloads, inputs = self.prepared()
        self.replace_folder_with_a_junction(FIRST_SOUND_FOLDER)
        with self.assertRaisesRegex(StorePathError, 'Symlink/junction/reparse boundary refused'):
            subject.write_prepared_bundle(manifest, payloads, inputs, self.output)
        self.assertFalse(self.output.exists())

    def test_a_junction_that_appears_during_the_last_check_after_the_write_is_refused(self):
        manifest, payloads, inputs = self.prepared()
        unchanged = inputs.unchanged

        def add_a_junction_after_the_folders_were_checked():
            unchanged()
            self.replace_folder_with_a_junction(FIRST_SOUND_FOLDER)

        with mock.patch.object(inputs, 'unchanged', side_effect=add_a_junction_after_the_folders_were_checked):
            with self.assertRaisesRegex(StorePathError, 'Symlink/junction/reparse boundary refused'):
                subject.write_prepared_bundle(manifest, payloads, inputs, self.output)

    def test_a_junction_above_the_corpus_that_appears_between_two_bundles_is_refused(self):
        self.manifest_bytes()
        self.replace_folder_with_a_junction('inputs')
        with self.assertRaisesRegex(StorePathError, 'Symlink/junction/reparse boundary refused'):
            self.manifest_bytes()

    def test_every_read_checks_its_own_file_and_each_folder_is_checked_once_per_pass(self):
        inputs, checked_files, checked_folders = subject.CombatAudioInputs(self.root), [], []
        refuse_reparse_points, is_reparse_entry = subject.refuse_reparse_points, subject.is_reparse_entry
        name = f'{FIRST_SOUND_FOLDER}/audio.wav'
        record = {'path': name, 'sha256': sha256_hex_digest((self.root / name).read_bytes())}
        with mock.patch.object(subject, 'is_reparse_entry', side_effect=lambda path: checked_files.append(path.name) or is_reparse_entry(path)), \
                mock.patch.object(subject, 'refuse_reparse_points', side_effect=lambda path: checked_folders.append(path.name) or refuse_reparse_points(path)):
            for _ in range(3):
                inputs.read(record)
            self.assertEqual((checked_files, checked_folders), (['audio.wav'] * 3, ['10']))
            inputs.unchanged()
        self.assertEqual((checked_files, checked_folders), (['audio.wav'] * 4, ['10'] * 2))

    def test_a_link_in_place_of_the_read_file_is_refused_even_in_a_checked_folder(self):
        inputs = subject.CombatAudioInputs(self.root)
        name = f'{FIRST_SOUND_FOLDER}/audio.wav'
        record = {'path': name, 'sha256': sha256_hex_digest((self.root / name).read_bytes())}
        inputs.read(record)
        with mock.patch.object(subject, 'is_reparse_entry', side_effect=lambda path: path.name == 'audio.wav'):
            with self.assertRaisesRegex(StorePathError, 'Symlink/junction/reparse boundary refused: .*audio.wav'):
                inputs.read(record)

    def test_a_read_refuses_another_size_and_a_file_that_was_rewritten_since_its_first_read(self):
        path = self.root / FIRST_SOUND_FOLDER / 'audio.wav'
        payload = path.read_bytes()
        record = {'path': f'{FIRST_SOUND_FOLDER}/audio.wav', 'sha256': sha256_hex_digest(payload), 'bytes': len(payload)}
        inputs = subject.CombatAudioInputs(self.root)
        with self.assertRaisesRegex(ValueError, 'Input size differs'):
            inputs.read({**record, 'bytes': len(payload) + 1})
        inputs.read(record)
        os.utime(path, ns=(1_700_000_000_000_000_000, 1_700_000_000_000_000_000))
        with self.assertRaisesRegex(ValueError, 'Input changed while reading'):
            inputs.read(record)

    def test_a_path_that_leaves_the_root_is_refused(self):
        for name in ('../outside.bin', 'inputs/../../outside.bin', 'C:/outside.bin', ''):
            with self.subTest(name=name):
                with self.assertRaisesRegex(StorePathError, 'Unsafe relative path'):
                    subject.CombatAudioInputs(self.root).confined_path(name)


class RowSelectorTests(unittest.TestCase):
    ROWS = [{'id': 1, 'name': 'a', 'mesh': {'body': 'x'}}, {'id': 2, 'name': 'a', 'mesh': {'body': 'y'}}, {'id': 2, 'name': 'b', 'mesh': None},
            {'id': 3.0, 'name': ''}, {'id': None, 'name': 'c'}, {'id': [4], 'name': 'd'}, {'name': 'e'}]

    def scanned_ordinals(self, match):
        return [ordinal for ordinal, row in enumerate(self.ROWS)
                if all(subject.lookup(row, item['pointer']) == (item['value'], True) for item in match)]

    def test_the_index_selects_what_a_scan_of_every_row_selects(self):
        selector = subject.RowSelector(self.ROWS, 'fixture')
        for values in ({'/id': 1}, {'/id': 2}, {'/id': 2, '/name': 'a'}, {'/name': 'a', '/id': 2}, {'/id': 3}, {'/id': 9}, {'/name': ''}, {'/name': 'e'},
                       {'/mesh/body': 'y'}, {'/mesh/body': 'z'}, {'/id': '2'}, {'/missing': 1}):
            match = [{'pointer': pointer, 'value': value} for pointer, value in values.items()]
            expected = self.scanned_ordinals(match)
            with self.subTest(match=match):
                if len(expected) == 1:
                    self.assertEqual(selector.ordinal(match), expected[0])
                else:
                    with self.assertRaisesRegex(ValueError, rf'Selected fixture row is missing or ambiguous \({len(expected)} matches\)'):
                        selector.ordinal(match)


class ActorSoundBundleBuildTests(PreparedBundleFixture):
    def test_an_input_that_changes_while_the_bundle_is_written_is_refused(self):
        manifest, payloads, inputs = self.prepared()
        payload_names, sound = sorted(payloads), self.root / FIRST_SOUND_FOLDER / 'audio.wav'

        class PayloadsThatChangeAnInput(dict):
            def __getitem__(self, name):
                if name == payload_names[-1]:
                    sound.write_bytes(b'changed during the write')
                return super().__getitem__(name)

        with self.assertRaisesRegex(ValueError, 'Input hash differs: inputs/corpus/cache/10/audio.wav'):
            subject.write_prepared_bundle(manifest, PayloadsThatChangeAnInput(payloads), inputs, self.output)

    def test_an_input_that_changes_after_its_read_and_before_the_prepare_ends_is_refused(self):
        selection_record = subject.selection_record

        def change_a_sound_after_the_selection(*arguments):
            record = selection_record(*arguments)
            (self.root / FIRST_SOUND_FOLDER / 'audio.wav').write_bytes(b'changed after its read')
            return record

        with mock.patch.object(subject, 'selection_record', side_effect=change_a_sound_after_the_selection):
            self.recipe['selections'] = self.recipe['selections'][:1]
            self.save()
            with self.assertRaisesRegex(ValueError, 'Input hash differs: inputs/corpus/cache/10/audio.wav'):
                self.prepared()

    def test_the_conversion_prepares_a_bundle_once_and_writes_what_it_prepared(self):
        run = ActorSoundConversionRun.__new__(ActorSoundConversionRun)
        run.project_root, run.store_root = self.root, lane_store_root(self.root, 'actors')
        run.lane_folder = run.store_root.parent
        run.client_access = SimpleNamespace(root=self.root / 'client')
        run.bundle_ledger = SimpleNamespace(converter_sources_sha256=DECODER_SOURCES_SHA256)
        step_directory = run.lane_folder / 'work' / 'npc__21622' / 'actor-sounds'
        step_directory.mkdir(parents=True)
        with mock.patch.object(actor_sound_conversion, 'build_actor_sound_recipe', return_value=self.recipe), \
                mock.patch.object(subject, 'prepare', wraps=subject.prepare) as prepare:
            manifest, outputs, refusal = run.built_bundle('npc:21622', [], {}, {'sounds': []}, [], step_directory)
        self.assertEqual((prepare.call_count, refusal), (1, None))
        manifest_path = run.lane_folder / outputs[-1]['path']
        self.assertEqual(manifest_path.read_bytes(), json_bytes(manifest))
        self.assertEqual(manifest_path.parent.name, sha256_hex_digest(json_bytes(manifest)))
        self.assertEqual({path.relative_to(manifest_path.parent).as_posix() for path in manifest_path.parent.rglob('*') if path.is_file()},
                         {'manifest.json', *(sound['file'] for sound in manifest['sounds'])})


class PackageInventoryRowTests(unittest.TestCase):
    def constructed_run(self):
        run = ActorSoundConversionRun.__new__(ActorSoundConversionRun)
        run.client_access = SimpleNamespace(lock=SimpleNamespace(document={'referenceHost': 'FIXTURE'}))
        exports = [{'object': f'MonSound.wolf.hit_{index}', 'className': 'Sound', 'classObject': 'Engine.Sound', 'exportIndex': index,
                    'offset': index * 10, 'size': 5} for index in range(1, 4)]
        package = {'path': 'sounds/MonSound.uax', 'package': SimpleNamespace(source_hash='c' * 64, data=b'package'), 'exports': exports}
        run.sound_package = lambda reference: package
        run.converted_coverage_row = lambda candidate, outcome: candidate.update(status='source-ready', nativeSound={'hit': outcome['hit']}) or {
            'stableId': candidate['stableId']}
        return run

    @staticmethod
    def sound_outcome(package_record, export, candidate):
        return {'status': 'converted', 'hit': export['exportIndex']}

    def test_the_rows_of_a_package_are_built_once_and_no_bundle_sees_a_sound_another_bundle_converted(self):
        run = self.constructed_run()
        references_by_bundle = (['MonSound.hit_1', 'MonSound.hit_2', 'MonSound.hit_1'], ['MonSound.hit_3'], ['MonSound.hit_9'])
        with mock.patch.object(ActorSoundConversionRun, 'inventory_row', autospec=True, side_effect=ActorSoundConversionRun.inventory_row) as inventory_row:
            shared = [copy.deepcopy(run.corpus_documents(references, self.sound_outcome)) for references in references_by_bundle]
            self.assertEqual(inventory_row.call_count, 3)
        self.assertEqual(shared, [self.constructed_run().corpus_documents(references, self.sound_outcome) for references in references_by_bundle])
        ready = [[row['export']['exportIndex'] for row in inventory['sounds'] if row['status'] == 'source-ready'] for inventory, _, _, _ in shared]
        self.assertEqual((ready, [len(coverage) for _, coverage, _, _ in shared]), ([[1, 2], [3], []], [2, 1, 0]))


if __name__ == '__main__':
    unittest.main()
