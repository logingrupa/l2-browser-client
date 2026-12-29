import json
from pathlib import Path
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_assets_lib.class_defaults import ClassDefaultError, ClassDefaultValue
from native_catalog.ue2 import FormatError
from native_store.gap_rows import is_listed_reason, load_gap_reason_patterns
from synthetic_class_scripts import SyntheticClassScripts, scratch_work_root
from test_world_audio_step import (EVIDENCE, PINNED_ENCODER_IDENTITY, REFERENCE_CLIENT, RERUN_TILE_ID, SOURCE_IDENTITY, TILE_ID, property_tag,
                                   seal_raw_unit, wav_bytes)
import world.world_audio_step as world_audio_step
from world.exact_sound_sources import ConvertedSound, ResolvedSound, SoundSourceGap
from world.placement_audio_inventory import PLACEMENT_AUDIO_PROPERTIES_RECIPE_PATH, PlacementAudioError, inventory_placement_audio, placement_audio_properties
from world.raw_map_step import tile_unit_key
from world.static_placement import ClassDefaults
from world.tile_step_gap_rows import TileStepGapRows
from world.world_audio_step import (PLACEMENT_AUDIO_KIND, WORLD_AUDIO_STEP_NAME, TileSounds, omitted_slots_by_property, placement_audio_bundle,
                                    run_world_audio_step)

PLACEMENT_PROPERTIES_SHA256_BEFORE_THE_RECIPE_MOVE = '1dcae958b059528ba2bd129d5a9a0e666e95d3b6367be2a9987953dd8919aabd'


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


def class_defaults_with_value(value):
    return SimpleNamespace(values=lambda class_name, fields: {fields[0]: ClassDefaultValue(fields[0], value, 'class-default', class_name)})


def one_omitted_slot_placements():
    return [{'placementId': 'interlude:00_00.StaticMeshActor1', 'slots': [{'status': 'explicit-null'}, {'status': 'omitted'}, {'status': 'explicit-null'}]}]


class PackagePerClassScripts(SyntheticClassScripts):
    def class_identity(self, class_object):
        return {**super().class_identity(class_object), 'package': f'system/{class_object.split(".")[0]}.u'}


STATIC_MESH_ACTOR_CHAIN_SCRIPTS = {'Engine.StaticMeshActor': ('Engine.Actor', 'class StaticMeshActor extends Actor;\n\nvar Sound StepSound_1;\n'),
                                   'Engine.Actor': ('Core.Object', 'class Actor extends Object;\n'),
                                   'Core.Object': (None, 'class Object;\n')}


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

    def test_an_omitted_slot_whose_class_default_is_not_an_object_reference_or_none_is_unresolved_with_a_named_gap(self):
        for value in ({'symbol': 'StepSound_Wood'}, 'StepSound.Wood.walk_02', 3, {'class': 'Sound', 'object': ''}, {'class': 'Sound'}):
            with self.subTest(value):
                gaps = audio_gaps()
                omitted_slots = omitted_slots_by_property(one_omitted_slot_placements(), STEP_SOUND_PROPERTIES, class_defaults_with_value(value), gaps)
                self.assertEqual(omitted_slots, {'StepSound_2': {'status': 'unresolved', 'reference': None, 'reason': 'actor-default-unresolved:StepSound_2'}})
                self.assertEqual([row['reason'] for row in gaps.rows()], ['actor-default-unresolved:StepSound_2'])

    def test_an_omitted_slot_whose_class_default_is_a_sound_reference_keeps_it(self):
        reference = {'class': 'Sound', 'object': 'StepSound.Wood.walk_02'}
        omitted_slots = omitted_slots_by_property(one_omitted_slot_placements(), STEP_SOUND_PROPERTIES, class_defaults_with_value(reference), audio_gaps())
        self.assertEqual(omitted_slots['StepSound_2']['classDefault']['value'], reference)

    def test_an_omitted_slot_whose_class_package_cannot_be_decompiled_is_unresolved_with_a_named_gap(self):
        def refuse(class_name, fields):
            raise FormatError('Native class decompilation failed; see decompile.log')
        gaps = audio_gaps()
        omitted_slots = omitted_slots_by_property(one_omitted_slot_placements(), STEP_SOUND_PROPERTIES, SimpleNamespace(values=refuse), gaps)
        self.assertEqual(omitted_slots, {'StepSound_2': {'status': 'unresolved', 'reference': None, 'reason': 'actor-default-unresolved:StepSound_2'}})
        self.assertEqual([row['reason'] for row in gaps.rows()], ['actor-default-unresolved:StepSound_2'])

    def test_the_class_chain_package_paths_are_the_packages_of_every_class_in_the_chain(self):
        class_scripts = PackagePerClassScripts(STATIC_MESH_ACTOR_CHAIN_SCRIPTS)
        work_root = scratch_work_root(self, 'placement-audio-class-chain-')
        class_scripts.client_root = work_root
        self.assertEqual(world_audio_step.static_mesh_actor_class_chain_package_paths(ClassDefaults(work_root, class_scripts)), ['system/Core.u', 'system/Engine.u'])


class PlacementAudioReceiptInputTests(unittest.TestCase):
    def sealed_receipt_inputs(self, class_defaults, package_paths=('system/Core.u', 'system/Engine.u')):
        project_root = scratch_work_root(self, 'placement-audio-receipt-')
        actors = [static_mesh_actor(9, [property_tag('StepSound_1', {'index': -3, 'object': 'StepSound.Wood.walk_02'})])]
        seal_raw_unit(project_root, RERUN_TILE_ID, json.dumps(actors).encode('utf-8'))
        sounds = converted_step_sounds(['stepsound.wood.walk_02'])
        sounds.convert = lambda reference: None
        sounds.package_paths = lambda: []
        sounds.client_access = SimpleNamespace(require_equal_file=lambda relative: SimpleNamespace(read_bytes=lambda: b''))
        music = SimpleNamespace(coverage={}, files=None, input_paths=[])
        with patch.object(world_audio_step, 'read_locked_map_package'), patch.object(world_audio_step, 'TileSounds', return_value=sounds), \
                patch.object(world_audio_step, 'inventory_ambient_sounds', return_value=SimpleNamespace(items=[], references={})), \
                patch.object(world_audio_step, 'read_class_evidence', return_value=class_defaults), \
                patch.object(world_audio_step, 'static_mesh_actor_class_chain_package_paths', return_value=list(package_paths)), \
                patch.object(world_audio_step, 'convert_tile_music', return_value=music), \
                patch.object(world_audio_step, 'pinned_music_encoder', return_value=SimpleNamespace(identity=PINNED_ENCODER_IDENTITY)):
            run_world_audio_step(project_root, REFERENCE_CLIENT, RERUN_TILE_ID)
        receipt = world_audio_step.world_audio_ledger(project_root).sealed_receipt(tile_unit_key(RERUN_TILE_ID))
        return [record['path'] for record in receipt['inputs']]

    def test_the_receipt_locks_the_class_chain_packages_when_an_omitted_slot_serves_its_class_default(self):
        self.assertEqual(self.sealed_receipt_inputs(class_defaults_with_value(None)),
                         [f'maps/{RERUN_TILE_ID}.unr', 'system/Core.u', 'system/Engine.u'])

    def test_the_receipt_locks_no_class_package_when_no_omitted_slot_serves_a_class_default(self):
        self.assertEqual(self.sealed_receipt_inputs(class_defaults_with_value({'symbol': 'StepSound_Wood'})),
                         [f'maps/{RERUN_TILE_ID}.unr'])


if __name__ == '__main__':
    unittest.main()
