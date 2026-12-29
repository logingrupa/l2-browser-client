import hashlib
import inspect
import json
from pathlib import Path
import struct
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch
import zipfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_assets_lib.class_defaults import ClassDefaultError, ClassDefaultValue
from native_assets_lib.world_ambience import FIELDS
from native_store.converter_source_closure import process_scripts_source_index
from native_store.gap_rows import is_listed_reason, load_gap_reason_patterns
from native_store.step_source_modules import step_source_modules
from native_store.store_paths import lane_work_root
from native_store.unit_ledger import UnitLedger
from reference_client_guard import ReferenceClientLockError
from synthetic_class_scripts import scratch_work_root
import world.exact_sound_sources as exact_sound_sources
import world.world_audio_step as world_audio_step
from world.ambient_sound_inventory import AmbientEmitterUnreadable, ambient_emitter_row, inventory_ambient_sounds
from world.exact_sound_sources import ConvertedSound, ResolvedSound, SoundSourceGap, convert_exact_sound, resolve_exact_sound
from world.music_volume_join import join_music_volumes
from world.placement_audio_inventory import PLACEMENT_AUDIO_PROPERTIES_RECIPE_PATH, PlacementAudioError, inventory_placement_audio, placement_audio_properties
from world.raw_map_step import PRODUCTS_FOLDER_NAME, RAW_MAP_STEP_ALGORITHM_VERSION, RAW_STEP_NAME, raw_map_recipe, read_tile_map_lock_record, tile_unit_key
from world.world_lane_names import WORLD_LANE_NAME
import world.tile_music as tile_music
from world.tile_manifest_step import sealed_world_audio_product_sha256, tile_resources
from world.tile_step_gap_rows import TileStepGapRows
from world.world_audio_step import (CORE_LIBRARY_PATH, PLACEMENT_AUDIO_KIND, WORLD_AUDIO_STEP_ALGORITHM_VERSION, WORLD_AUDIO_STEP_NAME, TileSounds,
                                    core_library_radius, omitted_slots_by_property, placement_audio_bundle, run_world_audio_step, sealed_world_audio)

REFERENCE_CLIENT = Path('E:/Lineage2-client')
STAGED_AMBIENCE_MANIFEST = ROOT / 'public/l2/world-audio/e2fe18be38caf3a8476e194b0ad1641b62f04dbd9dd1925f4c09ddd5d8e74a01/manifest.json'
STAGED_AMBIENCE_MANIFEST_SHA256 = 'e2fe18be38caf3a8476e194b0ad1641b62f04dbd9dd1925f4c09ddd5d8e74a01'
TILE_ID = '00_00'
SOURCE_IDENTITY = {'path': f'maps/{TILE_ID}.unr', 'sha256': hashlib.sha256(b'synthetic audio tile').hexdigest()}
EVIDENCE = f'work/tile__{TILE_ID}/audio/receipt.json'
PLACEMENT_PROPERTIES_SHA256_BEFORE_THE_RECIPE_MOVE = '1dcae958b059528ba2bd129d5a9a0e666e95d3b6367be2a9987953dd8919aabd'


def wav_bytes(frames=8):
    body = b'\0\0' * frames
    fmt = struct.pack('<HHIIHH', 1, 1, 22050, 44100, 2, 16)
    return b'RIFF' + struct.pack('<I', 4 + 8 + len(fmt) + 8 + len(body)) + b'WAVE' + b'fmt ' + struct.pack('<I', len(fmt)) + fmt + \
        b'data' + struct.pack('<I', len(body)) + body


class FakeSoundPackages:
    def __init__(self, packages_by_path):
        self.packages_by_path = packages_by_path

    def candidates(self, reference):
        return [path for path in self.packages_by_path if Path(path).stem.casefold() == reference.split('.')[0].casefold()]

    def package(self, relative):
        return self.packages_by_path[relative]


def sound_package(*exports):
    return SimpleNamespace(source_hash='a' * 64, exports=[{'object': name, 'className': class_name, 'exportIndex': index + 1}
                                                          for index, (name, class_name) in enumerate(exports)])


def property_tag(name, value, array_index=None):
    return {'name': name, 'value': value, 'arrayIndex': array_index, 'status': 'decoded'}


def ambient_item(properties, reference=None):
    declaration = {'class': 'AmbientSoundObject', 'object': f'{TILE_ID}.AmbientSoundObject1', 'properties': properties}
    item = {'object': f'{TILE_ID}.AmbientSoundObject1', 'exportIndex': 7, 'declaration': declaration}
    if reference is not None:
        item['soundReference'] = reference
    return item


class ExactSoundTests(unittest.TestCase):
    def test_a_casefold_equal_full_name_in_the_one_named_package_resolves(self):
        packages = FakeSoundPackages({'sounds/AmbSound.uax': sound_package(('AmbSound.Wind.gust', 'Sound'))})
        with patch.object(exact_sound_sources, 'sound_payload', return_value=(b'payload', {'nativeFormat': 'WAV'})):
            resolved = resolve_exact_sound(packages, 'ambsound.WIND.Gust')
        self.assertEqual((resolved.package_path, resolved.export['object'], resolved.payload), ('sounds/AmbSound.uax', 'AmbSound.Wind.gust', b'payload'))

    def test_a_leaf_name_match_a_wrong_class_or_two_packages_stay_unresolved(self):
        cases = {'leaf only': (FakeSoundPackages({'sounds/AmbSound.uax': sound_package(('AmbSound.Other.gust', 'Sound'))}), 'AmbSound.Wind.gust'),
                 'wrong class': (FakeSoundPackages({'sounds/AmbSound.uax': sound_package(('AmbSound.Wind.gust', 'Texture'))}), 'AmbSound.Wind.gust'),
                 'two packages': (FakeSoundPackages({'sounds/AmbSound.uax': sound_package(), 'music/AmbSound.uax': sound_package()}), 'AmbSound.Wind.gust'),
                 'unqualified': (FakeSoundPackages({}), 'gust')}
        for label, (packages, reference) in cases.items():
            with self.subTest(label), self.assertRaises(SoundSourceGap) as caught:
                resolve_exact_sound(packages, reference)
            self.assertEqual(caught.exception.reason, 'sound-identity-unresolved')

    def converted_archive(self, directory, encoded_audio_unchanged, audio):
        resolved = ResolvedSound('AmbSound.Wind.gust', 'sounds/AmbSound.uax', 'a' * 64, {'object': 'AmbSound.Wind.gust', 'exportIndex': 3}, audio, {})
        provenance = json.dumps({'request': {'kind': 'audio', 'package': 'sounds/AmbSound.uax', 'object': 'AmbSound.Wind.gust'},
                                 'metadata': {'encodedAudioUnchanged': encoded_audio_unchanged, 'nativeExportIndex': 3,
                                              'nativePayloadSha256': hashlib.sha256(audio).hexdigest()}}).encode()
        asset = json.dumps({'kind': 'audio', 'source': {'object': 'AmbSound.Wind.gust'}, 'audio': {'file': 'audio.wav'}}).encode()
        archive_path = Path(directory) / f'{encoded_audio_unchanged}.l2asset'
        with zipfile.ZipFile(archive_path, 'w') as archive:
            archive.writestr('asset.json', asset)
            archive.writestr('provenance.json', provenance)
            archive.writestr('audio.wav', audio)
        return resolved, SimpleNamespace(output=Path(directory) / 'sound-converter', convert=lambda request: {'file': str(archive_path)})

    def test_a_converted_wav_must_record_its_payload_unchanged(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(exact_sound_sources, 'verify_archive', return_value={'sha256': 'b' * 64}):
            resolved, converter = self.converted_archive(directory, True, wav_bytes())
            self.assertEqual(convert_exact_sound(converter, resolved).wav, wav_bytes())
            resolved, converter = self.converted_archive(directory, False, wav_bytes())
            with self.assertRaises(SoundSourceGap) as caught:
                convert_exact_sound(converter, resolved)
        self.assertEqual(caught.exception.reason, 'sound-payload-unverified:encodedAudioUnchanged')


class AmbientInventoryTests(unittest.TestCase):
    def test_the_inventory_takes_no_expected_counts(self):
        self.assertEqual(list(inspect.signature(inventory_ambient_sounds).parameters), ['package', 'raw_path'])

    def test_an_emitter_keeps_null_for_omitted_fields_and_its_casefold_sound_key(self):
        location = {'X': 1.0, 'Y': 2.0, 'Z': 3.0}
        row = ambient_emitter_row(ambient_item([property_tag('Location', location), property_tag('SoundVolume', 250)], 'AmbSound.Wind.Gust'),
                                  {'ambsound.wind.gust'})
        values = dict(zip(FIELDS, row))
        self.assertEqual((values['soundRadius'], values['soundVolume'], values['sound'], values['x']), (None, 250, 'ambsound.wind.gust', 1.0))
        self.assertIsNone(dict(zip(FIELDS, ambient_emitter_row(ambient_item([property_tag('Location', location)], 'AmbSound.Wind.Gust'), set())))['sound'])

    def test_an_emitter_without_a_decoded_location_is_unreadable(self):
        with self.assertRaises(AmbientEmitterUnreadable):
            ambient_emitter_row(ambient_item([property_tag('SoundRadius', 90.0)]), set())


STEP_SOUND_PROPERTIES = ('StepSound_1', 'StepSound_2', 'StepSound_3')


def static_mesh_actor(export_index, properties):
    return {'id': f'interlude:{TILE_ID}.StaticMeshActor{export_index}', 'object': f'{TILE_ID}.StaticMeshActor{export_index}', 'exportIndex': export_index,
            'classObject': 'Engine.StaticMeshActor', 'properties': properties}


def declared_slot(reference):
    return {'status': 'source-declared', 'reference': reference}


def audio_gaps():
    return TileStepGapRows(TILE_ID, WORLD_AUDIO_STEP_NAME, SOURCE_IDENTITY, EVIDENCE)


def converted_step_sounds(available_keys, unresolved_reasons=None):
    converted = {}
    for key in available_keys:
        resolved = ResolvedSound(key, 'sounds/StepSound.uax', 'a' * 64, {'object': key, 'exportIndex': 2}, wav_bytes(), {})
        converted[key] = ConvertedSound(resolved, wav_bytes(), {'channels': 1})
    return SimpleNamespace(converted=converted, available=lambda: set(converted), unresolved_reasons=dict(unresolved_reasons or {}))


def class_defaults_declared_by(declaring_class):
    return SimpleNamespace(values=lambda class_name, fields: {fields[0]: ClassDefaultValue(fields[0], None, 'ue-zero', declaring_class)})


class PlacementAudioTests(unittest.TestCase):
    def test_the_tile_owned_placement_recipe_names_the_step_sound_properties_copied_with_their_source(self):
        recipe = json.loads(PLACEMENT_AUDIO_PROPERTIES_RECIPE_PATH.read_text(encoding='utf-8'))
        self.assertEqual(PLACEMENT_AUDIO_PROPERTIES_RECIPE_PATH, ROOT / 'recipes/world/placement-audio-properties.json')
        self.assertEqual(placement_audio_properties(), ('StepSound_1', 'StepSound_2', 'StepSound_3'))
        self.assertEqual((recipe['copiedFrom']['commit'], recipe['copiedFrom']['blocks']),
                         ('30a619c9c0fd56a16e2fc3dfc34882119984ae74', ['properties', 'supportingEvidence']))
        self.assertEqual([(evidence['bytes'], evidence['sha256']) for evidence in recipe['supportingEvidence']],
                         [(898, '36a978b05af6332b193e037a741112f95771c8446527c614cb6e9080141cb989')])

    def test_the_audio_unit_config_keeps_the_placement_properties_hash_sealed_before_the_recipe_move(self):
        with patch.object(world_audio_step, 'raw_unit_fingerprint', return_value=('raw', None)):
            config = world_audio_step.world_audio_unit_config(ROOT, TILE_ID, {'eSha256': SOURCE_IDENTITY['sha256']},
                                                              SimpleNamespace(identity=PINNED_ENCODER_IDENTITY))
        self.assertEqual(config['placementPropertiesSha256'], PLACEMENT_PROPERTIES_SHA256_BEFORE_THE_RECIPE_MOVE)

    def test_each_static_mesh_actor_keeps_a_declared_reference_a_declared_null_and_an_omitted_slot_apart_in_property_order(self):
        actors = [static_mesh_actor(9, [property_tag('StepSound_2', {'index': -3, 'object': 'StepSound.Wood.walk_02'}),
                                        property_tag('StepSound_3', {'index': 0, 'object': None})]), static_mesh_actor(4, [])]
        placements = inventory_placement_audio(actors, STEP_SOUND_PROPERTIES)
        self.assertEqual(placements, [{'placementId': f'interlude:{TILE_ID}.StaticMeshActor9', 'exportIndex': 9,
                                       'slots': [{'status': 'omitted'}, {'status': 'source-declared', 'reference': 'StepSound.Wood.walk_02'},
                                                 {'status': 'explicit-null'}]}])

    def test_an_object_index_that_disagrees_with_its_name_is_refused(self):
        for value in ({'index': 0, 'object': 'StepSound.Wood.walk_02'}, {'index': -3, 'object': None}, {'object': None}):
            with self.subTest(value), self.assertRaises(PlacementAudioError):
                inventory_placement_audio([static_mesh_actor(9, [property_tag('StepSound_1', value)])], STEP_SOUND_PROPERTIES)

    def test_casefold_equal_references_share_one_converted_sound(self):
        sounds = converted_step_sounds(['stepsound.wood.walk_02'])
        placements = [{'placementId': 'interlude:00_00.StaticMeshActor1', 'slots': [declared_slot('StepSound.Wood.walk_02')]},
                      {'placementId': 'interlude:00_00.StaticMeshActor2', 'slots': [declared_slot('STEPSOUND.wood.WALK_02')]}]
        files, coverage = placement_audio_bundle(TILE_ID, {'eSha256': SOURCE_IDENTITY['sha256']}, placements, ('StepSound_1',), {}, sounds, audio_gaps())
        manifest = json.loads(files['manifest.json'])
        self.assertEqual(manifest['kind'], PLACEMENT_AUDIO_KIND)
        self.assertEqual([row['sounds'] for row in manifest['placements']], [['stepsound.wood.walk_02'], ['stepsound.wood.walk_02']])
        self.assertEqual([(sound['key'], sound['occurrences']) for sound in manifest['sounds']], [('stepsound.wood.walk_02', 2)])
        self.assertEqual(coverage, {'placements': 2, 'sounds': 1, 'slotStatuses': {'source-declared': 2}})
        self.assertEqual([row['slots'] for row in manifest['placements']], [[{'status': 'source-declared'}], [{'status': 'source-declared'}]])
        self.assertEqual(files[manifest['sounds'][0]['file']], wav_bytes())

    def test_a_declared_null_an_omitted_slot_and_an_unresolved_slot_stay_distinct_with_the_declared_sound_still_bound(self):
        sounds = converted_step_sounds(['stepsound.wood.walk_02'], {'stepsound.stone.missing': 'sound-identity-unresolved'})
        placements = [{'placementId': 'interlude:00_00.StaticMeshActor1',
                       'slots': [declared_slot('StepSound.Wood.walk_02'), {'status': 'explicit-null'}, declared_slot('StepSound.Stone.missing')]},
                      {'placementId': 'interlude:00_00.StaticMeshActor2', 'slots': [{'status': 'explicit-null'}, {'status': 'omitted'}, {'status': 'omitted'}]}]
        gaps = audio_gaps()
        omitted_slots = omitted_slots_by_property(placements, STEP_SOUND_PROPERTIES, class_defaults_declared_by('Engine.Actor'), gaps)
        files, coverage = placement_audio_bundle(TILE_ID, {'eSha256': SOURCE_IDENTITY['sha256']}, placements, STEP_SOUND_PROPERTIES, omitted_slots, sounds, gaps)
        rows = json.loads(files['manifest.json'])['placements']
        omitted = {'status': 'omitted', 'classDefault': {'field': 'StepSound_2', 'value': None, 'provenance': 'ue-zero', 'declaringClass': 'Engine.Actor'}}
        self.assertEqual(rows[0]['slots'], [{'status': 'source-declared'}, {'status': 'explicit-null'},
                                            {'status': 'unresolved', 'reference': 'StepSound.Stone.missing', 'reason': 'sound-identity-unresolved'}])
        self.assertEqual(rows[1]['slots'][:2], [{'status': 'explicit-null'}, omitted])
        self.assertEqual(rows[1]['slots'][2]['classDefault']['field'], 'StepSound_3')
        self.assertEqual([row['sounds'] for row in rows], [['stepsound.wood.walk_02', None, None], [None, None, None]])
        self.assertEqual(coverage['slotStatuses'], {'explicit-null': 2, 'omitted': 2, 'source-declared': 1, 'unresolved': 1})
        self.assertEqual(gaps.rows(), [])

    def test_an_omitted_slot_whose_class_default_is_unreadable_is_unresolved_with_a_named_gap(self):
        def refuse(class_name, fields):
            raise ClassDefaultError(f'{fields[0]} is not declared by the class chain of {class_name}')
        gaps = audio_gaps()
        placements = [{'placementId': 'interlude:00_00.StaticMeshActor1', 'slots': [{'status': 'explicit-null'}, {'status': 'omitted'}, {'status': 'explicit-null'}]}]
        omitted_slots = omitted_slots_by_property(placements, STEP_SOUND_PROPERTIES, SimpleNamespace(values=refuse), gaps)
        self.assertEqual(omitted_slots, {'StepSound_2': {'status': 'unresolved', 'reference': None, 'reason': 'actor-default-unresolved:StepSound_2'}})
        self.assertEqual([(row['reason'], row['sourceIdentity']['object']) for row in gaps.rows()],
                         [('actor-default-unresolved:StepSound_2', 'Engine.StaticMeshActor')])
        self.assertTrue(is_listed_reason('actor-default-unresolved:StepSound_2', load_gap_reason_patterns(ROOT)))

    def test_a_sound_that_fails_to_resolve_keeps_its_reason_for_the_slot(self):
        gaps = audio_gaps()
        with patch.object(world_audio_step, 'require_reference_client', return_value=SimpleNamespace(lock=None)), \
                patch.object(world_audio_step, 'lock_equal_sound_package_paths', return_value=[]), patch.object(world_audio_step, 'ExactSoundPackages'), \
                patch.object(world_audio_step, 'resolve_exact_sound', side_effect=SoundSourceGap('sound-identity-unresolved', 'StepSound.Stone.Missing: no package')):
            sounds = TileSounds(ROOT, REFERENCE_CLIENT, gaps)
            sounds.convert('StepSound.Stone.Missing')
        self.assertEqual((sounds.unresolved_reasons, sounds.available()), ({'stepsound.stone.missing': 'sound-identity-unresolved'}, set()))
        self.assertEqual([row['reason'] for row in gaps.rows()], ['sound-identity-unresolved'])


class RadiusTests(unittest.TestCase):
    def test_a_core_library_that_is_not_lock_equal_is_a_named_gap(self):
        def refuse(relative_path):
            raise ReferenceClientLockError(f'{relative_path} is not equal')
        gaps = TileStepGapRows(TILE_ID, WORLD_AUDIO_STEP_NAME, SOURCE_IDENTITY, EVIDENCE)
        self.assertIsNone(core_library_radius(SimpleNamespace(require_equal_file_with_sha256=refuse), gaps))
        self.assertEqual([row['reason'] for row in gaps.rows()], [f'reference-file-not-lock-equal:{CORE_LIBRARY_PATH}'])

    def test_the_radius_symbols_live_in_the_world_recipe(self):
        recipe = json.loads((ROOT / 'recipes/world/ambience-radius-symbols.json').read_text(encoding='utf-8'))
        self.assertEqual((recipe['radiusMultiplier']['export'], recipe['radiusMultiplier']['defaultRadiusExport']),
                         ('?GAudioMaxRadiusMultiplier@@3MA', '?GAudioDefaultRadius@@3MA'))


class WorldAudioRecordTests(unittest.TestCase):
    def test_the_step_name_version_and_reasons_are_registered(self):
        self.assertEqual((WORLD_AUDIO_STEP_NAME, WORLD_AUDIO_STEP_ALGORITHM_VERSION), ('audio', 1))
        patterns = load_gap_reason_patterns(ROOT)
        for reason in ('ambient-emitter-unreadable', 'reference-file-not-lock-equal:system/Core.dll', 'sound-identity-unresolved',
                       'sound-payload-unverified:wav'):
            self.assertTrue(is_listed_reason(reason, patterns), reason)

    def test_the_step_closure_holds_the_converter_so_a_converter_edit_seals_the_tile_sounds_again(self):
        closure = set(process_scripts_source_index().closure_relative_paths(step_source_modules(WORLD_LANE_NAME, WORLD_AUDIO_STEP_NAME)))
        self.assertTrue({'native_assets.py', 'world/exact_sound_sources.py'} <= closure)

    def test_a_sound_record_names_its_wav_and_source_package_and_no_archive(self):
        resolved = ResolvedSound('Amb.wind', 'sounds/Amb.uax', 'a' * 64, {'object': 'Amb.wind', 'exportIndex': 3}, b'wav', {})
        record = exact_sound_sources.sound_record(ConvertedSound(resolved, b'wav', {'channels': 1}), 'amb.wind', 2)
        self.assertNotIn('archiveSha256', record)
        self.assertEqual((record['sourcePackage'], record['file']), ({'relativePath': 'sounds/Amb.uax', 'sha256': 'a' * 64},
                                                                     f'audio/{hashlib.sha256(b"wav").hexdigest()}.wav'))


def music_volume(music_id, object_name):
    return {'object': object_name, 'exportIndex': music_id % 100, 'musicId': music_id}


class MusicJoinTests(unittest.TestCase):
    rows = [{'id': 7, 'title': [{'name': 'B_TRACK'}, {'name': 'a_track'}]}, {'id': 8, 'title': [{'name': 'B_TRACK'}]}, {'id': 9, 'title': [{'name': 'twin'}]}]
    lock_rows = ['music/a_track.ogg', 'music/b_track.ogg', 'music/twin.ogg', 'Music/TWIN.ogg', 'sounds/a_track.ogg']

    def test_each_volume_keeps_its_musicinfo_order_and_one_casefold_file_per_string(self):
        joins, gaps = join_music_volumes([music_volume(7, '00_00.MusicVolume0'), music_volume(8, '00_00.MusicVolume1')], self.rows, self.lock_rows)
        self.assertEqual(gaps, [])
        self.assertEqual([(join.ordered_strings, join.music_files) for join in joins],
                         [(['B_TRACK', 'a_track'], ['music/b_track.ogg', 'music/a_track.ogg']), (['B_TRACK'], ['music/b_track.ogg'])])

    def test_a_missing_row_or_an_ambiguous_file_is_an_unresolved_join(self):
        joins, gaps = join_music_volumes([music_volume(6, '00_00.MusicVolume0'), music_volume(9, '00_00.MusicVolume1')], self.rows, self.lock_rows)
        self.assertEqual(joins, [])
        self.assertEqual([gap.reason for gap in gaps], ['music-join-unresolved:6', 'music-join-unresolved:9'])

    def test_a_refused_music_volume_census_is_one_tile_gap_with_its_refusal_text(self):
        gaps = TileStepGapRows(TILE_ID, WORLD_AUDIO_STEP_NAME, SOURCE_IDENTITY, EVIDENCE)
        with patch.object(tile_music, 'music_volumes', side_effect=ValueError('Unsupported serialized brush transform: Rotation')):
            volumes, refusal = tile_music.tile_music_volumes(b'', 'maps/00_00.unr', gaps)
        self.assertEqual((volumes, refusal), ([], 'Unsupported serialized brush transform: Rotation'))
        self.assertEqual([row['reason'] for row in gaps.rows()], ['music-volume-unreadable'])

    def test_a_missing_encoder_resolves_to_no_pinned_encoder(self):
        with patch.object(tile_music.shutil, 'which', return_value=None):
            self.assertEqual(tile_music.pinned_music_encoder(), tile_music.PinnedMusicEncoder(None, None))

    def test_an_unpinned_encoder_is_a_derivative_gap_without_a_music_bundle(self):
        gaps = TileStepGapRows(TILE_ID, WORLD_AUDIO_STEP_NAME, SOURCE_IDENTITY, EVIDENCE)
        join = SimpleNamespace(music_files=['music/a_track.ogg'])
        with patch.object(tile_music, 'music_volumes', return_value=[music_volume(7, '00_00.MusicVolume0')]), \
                patch.object(tile_music, 'decode_table', return_value={'source': 'system/musicinfo.dat'}), \
                patch.object(tile_music, 'musicinfo_rows', return_value=[]), patch.object(tile_music, 'lock_equal_paths', return_value=[]), \
                patch.object(tile_music, 'join_music_volumes', return_value=([join], [])):
            music = tile_music.convert_tile_music(None, None, TILE_ID, {'eSha256': SOURCE_IDENTITY['sha256']}, b'', tile_music.PinnedMusicEncoder(None, None),
                                                  gaps)
        self.assertEqual((music.files, music.input_paths), (None, ['system/musicinfo.dat', 'music/a_track.ogg']))
        self.assertEqual([row['reason'] for row in gaps.rows()], ['music-derivative-encoder-unpinned'])

    def test_a_source_that_is_not_44_1_khz_stereo_is_refused_before_encoding(self):
        client_access = SimpleNamespace(require_equal_file=lambda relative: SimpleNamespace(read_bytes=lambda: b'original'))
        facts = {'channels': 1, 'sampleRate': 22050, 'patch': {}}
        with patch.object(tile_music, 'restore_l2_ogg', return_value=(b'original', facts)), patch.object(tile_music, 'unpatch', return_value=b'original'), \
                patch.object(tile_music, 'encode') as encode:
            with self.assertRaises(tile_music.MusicTrackRefused) as caught:
                tile_music.music_track(client_access, 'music/a.ogg', 'A', tile_music.music_derivative_spec(), 'ffmpeg', {})
        self.assertEqual(caught.exception.reason, 'music-format-unsupported:1/22050')
        encode.assert_not_called()

    def test_the_encoder_pin_lives_in_the_world_recipe(self):
        self.assertEqual(tile_music.music_derivative_spec()['encoder']['sha256'], 'e8de88d0fc5993b76af6337a68f886abc8a052bbbe437b1d2c1b0fde0534582a')

    def test_every_written_audio_manifest_is_a_world_audio_resource(self):
        manifests = [{'kind': kind, 'resource': f'/l2/world-audio/{character * 64}/manifest.json', 'sha256': character * 64, 'bytes': 10}
                     for kind, character in (('native-map-music', 'b'), ('native-map-ambience', 'a'))]
        resources = tile_resources(None, None, None, None, {'manifests': manifests, 'gapRows': []})
        self.assertEqual([(resource['kind'], resource['manifestSha256']) for resource in resources], [('world-audio', 'a' * 64), ('world-audio', 'b' * 64)])
        for reason in ('music-join-unresolved:6', 'music-volume-unreadable', 'music-format-unsupported:1/22050', 'music-derivative-encoder-unpinned'):
            self.assertTrue(is_listed_reason(reason, load_gap_reason_patterns(ROOT)), reason)


RERUN_TILE_ID = '20_20'
PINNED_ENCODER_PATH = 'C:/pinned/ffmpeg.exe'
PINNED_ENCODER_IDENTITY = {'name': 'ffmpeg', 'version': 'pinned', 'sha256': 'e' * 64, 'banner': 'ffmpeg version pinned'}


def seal_raw_unit(project_root, tile_id):
    lock_record = read_tile_map_lock_record(tile_id)
    ledger = UnitLedger(lane_work_root(project_root, WORLD_LANE_NAME), RAW_STEP_NAME, RAW_MAP_STEP_ALGORITHM_VERSION)
    fingerprint = ledger.unit_fingerprint([lock_record['eSha256']], raw_map_recipe(tile_id, lock_record))
    products = ledger.begin(tile_unit_key(tile_id), fingerprint) / PRODUCTS_FOLDER_NAME
    products.mkdir()
    (products / 'actors.json').write_bytes(b'[]')
    output = {'path': (products / 'actors.json').relative_to(ledger.lane_folder).as_posix(), 'sha256': hashlib.sha256(b'[]').hexdigest(), 'bytes': 2}
    ledger.seal(tile_unit_key(tile_id), fingerprint, {'config': raw_map_recipe(tile_id, lock_record),
                                                      'inputs': [{'path': f'maps/{tile_id}.unr', 'sha256': lock_record['eSha256']}],
                                                      'outputs': [output], 'gapRows': []})


def pinned_identity_of(executable, encoder_spec):
    if executable != PINNED_ENCODER_PATH:
        raise ValueError('No local AAC encoder: install the pinned ffmpeg or pass --ffmpeg')
    return PINNED_ENCODER_IDENTITY


def environment_dependent_tile_audio(*arguments):
    gaps = arguments[-1]
    if tile_music.shutil.which('ffmpeg') != PINNED_ENCODER_PATH:
        gaps.add('gap', 'music-derivative-encoder-unpinned')
        return [], {'music': {'volumes': 1, 'joined': 1}}, []
    manifest = json.dumps({'kind': 'native-map-music', 'tileId': RERUN_TILE_ID}).encode('utf-8')
    return [(tile_music.MUSIC_KIND, {'manifest.json': manifest})], {'music': {'volumes': 1, 'joined': 1, 'presented': 1, 'tracks': 1}}, []


class WorldAudioRerunTests(unittest.TestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.project_root = Path(self.temporary_directory.name)
        seal_raw_unit(self.project_root, RERUN_TILE_ID)

    def tearDown(self):
        self.temporary_directory.cleanup()

    def run_audio_step(self, encoder_path):
        with patch.object(tile_music.shutil, 'which', return_value=encoder_path), patch.object(tile_music, 'encoder_identity', side_effect=pinned_identity_of), \
                patch.object(world_audio_step, 'convert_tile_audio', side_effect=environment_dependent_tile_audio) as convert:
            row = run_world_audio_step(self.project_root, REFERENCE_CLIENT, RERUN_TILE_ID)
            _, product = sealed_world_audio(self.project_root, RERUN_TILE_ID, read_tile_map_lock_record(RERUN_TILE_ID))
        return row, product, convert.call_count

    def test_a_music_gap_sealed_without_the_encoder_is_converted_again_once_the_pinned_encoder_is_present(self):
        row, product, conversions = self.run_audio_step(None)
        self.assertEqual((row['status'], row['reason'], product['manifests'], conversions), ('gap', 'music-derivative-encoder-unpinned', [], 1))
        row, product, conversions = self.run_audio_step(PINNED_ENCODER_PATH)
        self.assertEqual((row['status'], row['reason'], conversions), ('pass', None, 1))
        self.assertEqual([manifest['kind'] for manifest in product['manifests']], ['native-map-music'])
        row, product, conversions = self.run_audio_step(PINNED_ENCODER_PATH)
        self.assertEqual((row['status'], conversions), ('pass', 0))

    def test_the_sealed_product_hash_is_the_receipt_sha256_of_the_world_audio_product(self):
        self.assertIsNone(sealed_world_audio_product_sha256(self.project_root, RERUN_TILE_ID))
        self.run_audio_step(PINNED_ENCODER_PATH)
        ledger, unit_key = world_audio_step.world_audio_ledger(self.project_root), tile_unit_key(RERUN_TILE_ID)
        product_bytes = world_audio_step.world_audio_product_path(ledger, unit_key).read_bytes()
        self.assertEqual(sealed_world_audio_product_sha256(self.project_root, RERUN_TILE_ID), hashlib.sha256(product_bytes).hexdigest())

    def test_a_sound_converter_that_refuses_to_start_fails_the_step_instead_of_sealing_a_gap(self):
        gaps = TileStepGapRows(TILE_ID, WORLD_AUDIO_STEP_NAME, SOURCE_IDENTITY, EVIDENCE)
        refusal = ValueError('UModel hash differs from the reviewed build1590; refuse unpinned conversion')
        with patch.object(world_audio_step, 'require_reference_client', return_value=SimpleNamespace(lock=None)), \
                patch.object(world_audio_step, 'lock_equal_sound_package_paths', return_value=[]), patch.object(world_audio_step, 'ExactSoundPackages'), \
                patch.object(world_audio_step, 'resolve_exact_sound', return_value=SimpleNamespace(package_path='sounds/AmbSound.uax')), \
                patch.object(world_audio_step, 'world_sound_converter', side_effect=refusal):
            sounds = TileSounds(self.project_root, REFERENCE_CLIENT, gaps)
            with self.assertRaises(ValueError) as caught:
                sounds.convert('AmbSound.Wind.gust')
        self.assertIs(caught.exception, refusal)
        self.assertEqual(gaps.rows(), [])


@unittest.skipUnless(REFERENCE_CLIENT.is_dir() and STAGED_AMBIENCE_MANIFEST.is_file(),
                     'the conversion client E:/Lineage2-client or the staged 20_20 ambience in public/l2 is absent')
class RealClientAudioTests(unittest.TestCase):
    def test_the_20_20_ambient_counts_equal_the_staged_ambience(self):
        from world.raw_map_extraction import build_map
        from world.world_audio_step import AMBIENCE_KIND, convert_tile_audio
        staged_bytes = STAGED_AMBIENCE_MANIFEST.read_bytes()
        self.assertEqual(hashlib.sha256(staged_bytes).hexdigest(), STAGED_AMBIENCE_MANIFEST_SHA256)
        staged = json.loads(staged_bytes)
        lock_record = read_tile_map_lock_record('20_20')
        raw_payloads_by_product_path = {}
        raw_manifest, _ = build_map(REFERENCE_CLIENT.resolve(), raw_map_recipe('20_20', lock_record), raw_payloads_by_product_path.__setitem__)
        raw_products = scratch_work_root(self, 'audio-raw-products-')
        actors_product_path = raw_manifest['files']['actors']
        (raw_products / actors_product_path).write_bytes(raw_payloads_by_product_path[actors_product_path])
        gaps = TileStepGapRows('20_20', WORLD_AUDIO_STEP_NAME, {'path': 'maps/20_20.unr', 'sha256': lock_record['eSha256']}, EVIDENCE)
        bundles, coverage, _ = convert_tile_audio(scratch_work_root(self, 'audio-project-'), REFERENCE_CLIENT.resolve(), '20_20', lock_record,
                                                  raw_products, tile_music.pinned_music_encoder(), gaps)
        self.assertEqual(gaps.rows(), [])
        self.assertEqual({key: coverage['ambience'][key] for key in staged['coverage']}, staged['coverage'])
        ambience = json.loads(dict(bundles)[AMBIENCE_KIND]['manifest.json'])
        self.assertEqual(ambience['emitters'], staged['emitters'])
        self.assertEqual([sound['sha256'] for sound in ambience['sounds']], [sound['sha256'] for sound in staged['sounds']])

    def test_the_20_20_music_join_equals_the_world_07_fixture(self):
        from native_catalog.table_layouts.musicinfo_table_layout import MUSICINFO_TABLE_LAYOUT
        from native_catalog.tables import decode_table
        from native_assets_lib.world_music import music_volumes
        from reference_client_guard import require_reference_client
        from world.music_volume_join import musicinfo_rows
        fixture = json.loads((ROOT / 'tests/fixtures/world-07/music-id-join.json').read_text(encoding='utf-8'))
        client_access = require_reference_client(REFERENCE_CLIENT)
        volumes = music_volumes(client_access.require_equal_file('maps/20_20.unr').read_bytes(), 'maps/20_20.unr')
        joins, gaps = join_music_volumes(volumes, musicinfo_rows(decode_table(REFERENCE_CLIENT.resolve(), MUSICINFO_TABLE_LAYOUT)),
                                         tile_music.lock_equal_paths(client_access))
        self.assertEqual(gaps, [])
        observed = [{'object': join.volume['object'], 'exportIndex': join.volume['exportIndex'], 'nMusicID': join.music_id,
                     'orderedStrings': join.ordered_strings,
                     'files': [(Path(path).name.casefold(), client_access.lock.record(path)['eSha256']) for path in join.music_files]} for join in joins]
        expected = [{'object': row['volumeEvidence']['object'], 'exportIndex': row['volumeEvidence']['exportIndex'],
                     'nMusicID': row['volumeEvidence']['nMusicID'], 'orderedStrings': row['musicinfo']['orderedStrings'],
                     'files': [(match['filenameMatches'][0]['pathBasename'].casefold(), match['filenameMatches'][0]['sha256'])
                               for match in row['filenameJoins']]}
                    for row in fixture['joins']]
        self.assertEqual(observed, expected)


if __name__ == '__main__':
    unittest.main()
