import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
import native_effect_bundle as bundle
import native_effect_source_selection as source_selection
from reference_client_lock_fixture import lock_client_as_checked_conversion_root

EFFECT_OBJECT = 'Fixture.Effect'
SPRITE_TEXTURE_OBJECT = 'Fixture.SpriteTexture'
SPARK_TEXTURE_OBJECT = 'Fixture.SparkTexture'
SKILL_SOUND_OBJECT = 'Fixture.SkillSound'
SKILL_TABLE_PATH = 'system/skillgrp.dat'
SOUND_TABLE_PATH = 'system/skillsoundgrp.dat'
WEAPON_TABLE_PATH = 'system/weapongrp.dat'
THROWN_ITEM_ID = 4028
SKILL_ID = 3
SKILL_LEVEL = 1


def sprite_emitter_child():
    return {'name': 'SpriteA', 'object': EFFECT_OBJECT + '.SpriteA', 'class': 'Engine.SpriteEmitter',
        'properties': {'Texture': {'class': 'Texture', 'object': SPRITE_TEXTURE_OBJECT}}}


def spark_emitter_child():
    return {'name': 'SparkA', 'object': EFFECT_OBJECT + '.SparkA', 'class': 'Engine.SparkEmitter',
        'properties': {'Texture': {'class': 'Texture', 'object': SPARK_TEXTURE_OBJECT}}}


class FullyReadPropertyReader:
    end = 0
    position = 0


class NativeTexturePackage:
    data = b'native texture export'

    def properties(self, item):
        return [], FullyReadPropertyReader()


class FixtureSourcePackages:
    def __init__(self, client):
        self.loaded = {}

    def resolve(self, reference, expected=None):
        class_name = 'Class' if reference == EFFECT_OBJECT else 'Texture'
        record = {'object': reference, 'class': class_name, 'package': 'textures/Fixture.utx', 'packageSha256': 'a' * 64}
        item = {'className': class_name, 'classObject': 'Engine.' + class_name, 'offset': 0, 'size': len(NativeTexturePackage.data)}
        return record, NativeTexturePackage(), item


class FixtureDefaultReader:
    def __init__(self, emitter_children):
        self.emitter_children = emitter_children
        self.definitions = {}

    def get(self, reference, trail=()):
        if reference == EFFECT_OBJECT:
            return {'object': EFFECT_OBJECT, 'nativeSuperClass': 'Engine.Emitter', 'properties': {}, 'effectiveProperties': {},
                'children': self.emitter_children}
        return {'effectiveProperties': {}}


class ConverterRecordingRequestsAndFailingWithItsWorkLog:
    def __init__(self, recorded_requests):
        self.recorded_requests = recorded_requests

    def __call__(self, client, output, umodel):
        self.output = output
        return self

    def convert(self, request):
        self.recorded_requests.append(request)
        log_path = self.output / '.work' / '0123abcdef01-job' / '000-export-SpriteTexture.log'
        raise ValueError(f'UModel failed or reported an error; inspect {log_path}')


class EffectBundleExtractionTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        self.client = self.root / 'client'
        tables = {SKILL_TABLE_PATH: b'native skill table', SOUND_TABLE_PATH: b'native skill sound table',
                  WEAPON_TABLE_PATH: b'native weapon table'}
        for relative_path, payload in tables.items():
            (self.client / relative_path).parent.mkdir(parents=True, exist_ok=True)
            (self.client / relative_path).write_bytes(payload)
        lock_client_as_checked_conversion_root(self, self.client, self.client, list(tables))
        row = {'skill_id': SKILL_ID, 'skill_level': SKILL_LEVEL}
        self.decoded_tables = {
            'skillgrp': {'source': SKILL_TABLE_PATH, 'sourceSha256': hashlib.sha256(tables[SKILL_TABLE_PATH]).hexdigest(),
                'data': {'skill': [dict(row, description='')]}},
            'skillsoundgrp': {'source': SOUND_TABLE_PATH, 'sourceSha256': hashlib.sha256(tables[SOUND_TABLE_PATH]).hexdigest(),
                'data': {'skillsound': [dict(row)]}},
            'weapongrp': {'source': WEAPON_TABLE_PATH, 'sourceSha256': hashlib.sha256(tables[WEAPON_TABLE_PATH]).hexdigest(),
                'data': {'item': [{'object_id': THROWN_ITEM_ID, 'effect': EFFECT_OBJECT}]}}}

    def extract(self, emitter_children, output, converter_output, recipe=None, saved=None):
        recorded_requests = []
        recipe = recipe or {'schemaVersion': 1, 'id': 'fixture:skill:3', 'skillId': SKILL_ID, 'level': SKILL_LEVEL,
            'effectClasses': [{'object': EFFECT_OBJECT, 'packageSha256': 'a' * 64}]}
        saved = {} if saved is None else saved

        def save(name, data):
            saved[name] = data
            return name
        with patch.object(source_selection, 'decode_table', side_effect=lambda client, pin: self.decoded_tables[pin.name]), \
                patch.object(bundle, 'SourcePackages', FixtureSourcePackages), \
                patch.object(bundle, 'DefaultReader', lambda *arguments: FixtureDefaultReader(emitter_children)), \
                patch.object(bundle, 'Converter', ConverterRecordingRequestsAndFailingWithItsWorkLog(recorded_requests)):
            result = bundle._extract_bundle(self.client, recipe, output, save, converter_output)
        return result, recorded_requests

    def test_converter_failure_under_a_converter_folder_outside_the_output_keeps_gap_reasons_path_free(self):
        lane_result, _ = self.extract([sprite_emitter_child()], self.root / 'lane' / 'bundle',
            self.root / 'lane' / 'converter')
        main_result, _ = self.extract([sprite_emitter_child()], self.root / 'main' / 'bundle',
            self.root / 'main-store' / 'converter')
        conversion_gaps = [gap for gap in lane_result['gaps'] if gap['feature'] == 'asset-conversion']
        self.assertEqual(len(conversion_gaps), 1)
        self.assertIn('<converter>', conversion_gaps[0]['reason'])
        for gap in lane_result['gaps']:
            for spelling in (str(self.root), self.root.as_posix()):
                self.assertNotIn(spelling, gap['reason'])
        self.assertEqual(lane_result['gaps'], main_result['gaps'])

    def test_spark_emitter_is_retained_as_an_unconverted_gap_while_the_sprite_emitter_references_still_convert(self):
        result, recorded_requests = self.extract([sprite_emitter_child(), spark_emitter_child()], self.root / 'bundle',
            self.root / 'converter')
        self.assertEqual([request['object'] for request in recorded_requests], [SPRITE_TEXTURE_OBJECT])
        unconverted_emitter_gaps = [gap for gap in result['gaps'] if gap['feature'] == 'emitter-class-unconverted']
        self.assertEqual(unconverted_emitter_gaps, [{'feature': 'emitter-class-unconverted', 'object': EFFECT_OBJECT + '.SparkA',
            'class': 'Engine.SparkEmitter', 'reason': bundle.UNCONVERTED_EMITTER_REASON}])
        self.assertEqual(result['support']['emitters'], 2)

    def test_a_weapon_row_recipe_saves_its_weapon_rows_lists_weapongrp_and_walks_no_skill_or_sound_reference(self):
        recipe = {'schemaVersion': 1, 'id': 'fixture:weapon-effect-class:' + EFFECT_OBJECT,
            'weaponRows': {'table': 'weapongrp', 'field': 'effect', 'itemIds': [THROWN_ITEM_ID]},
            'effectClasses': [{'object': EFFECT_OBJECT, 'packageSha256': 'a' * 64}]}
        self.decoded_tables['skillsoundgrp']['data']['skillsound'][0]['sound'] = SKILL_SOUND_OBJECT
        saved = {}
        result, recorded_requests = self.extract([sprite_emitter_child()], self.root / 'bundle', self.root / 'converter', recipe, saved)
        self.assertEqual(json.loads(saved['source/weapon-rows.json'])['weaponRows'], [{'object_id': THROWN_ITEM_ID, 'effect': EFFECT_OBJECT}])
        self.assertNotIn('source/skill-rows.json', saved)
        graph = json.loads(saved['effect-source.json'])
        self.assertFalse({'skillRow', 'soundRow'} & set(graph))
        self.assertEqual([table['source'] for table in graph['tableSources']], [WEAPON_TABLE_PATH])
        self.assertEqual([row['path'] for row in result['sourceFiles']], [WEAPON_TABLE_PATH])
        self.assertEqual((result['itemIds'], 'skillId' in result), ([THROWN_ITEM_ID], False))
        self.assertEqual([request['object'] for request in recorded_requests], [SPRITE_TEXTURE_OBJECT])
        self.assertFalse(any(edge['from'] in ('skillsoundgrp', 'skillgrp') for edge in graph['dependencies'] + graph['unresolvedDependencies']))

    def test_a_skill_recipe_still_converts_its_skillsoundgrp_reference(self):
        self.decoded_tables['skillsoundgrp']['data']['skillsound'][0]['sound'] = SKILL_SOUND_OBJECT
        _, recorded_requests = self.extract([sprite_emitter_child()], self.root / 'bundle', self.root / 'converter')
        self.assertEqual([request['object'] for request in recorded_requests], [SPRITE_TEXTURE_OBJECT, SKILL_SOUND_OBJECT])


if __name__ == '__main__':
    unittest.main()
