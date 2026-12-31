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
from actors.skill_effect_conversion import stage_effect_bundle
from native_assets_lib import effect_readiness
from reference_client_lock_fixture import lock_client_as_checked_conversion_root

EFFECT_OBJECT = 'Fixture.Effect'
SKILL_TABLE_PATH = 'system/skillgrp.dat'
SOUND_TABLE_PATH = 'system/skillsoundgrp.dat'
WEAPON_TABLE_PATH = 'system/weapongrp.dat'
TABLE_BYTES = {SKILL_TABLE_PATH: b'native skill table', SOUND_TABLE_PATH: b'native skill sound table',
               WEAPON_TABLE_PATH: b'native weapon table'}
FIXTURE_TOOL_PINS = {'effectBundleSha256': 'fixture-implementation'}
SKILL_BUNDLE_MANIFEST_SHA256 = '12d97e00fa34b4d21f4f53d5f3f4f31e63a2b1c4132c69eb5802368f8d829d68'
SKILL_SOURCE_GRAPH_SHA256 = 'abd680236ed698156034acabaa728d1309d96fdb774e68832ddb2751847b6c3f'
SKILL_RUNTIME_MANIFEST_SHA256 = '37023a7066630891fbb4ba9947d4abf13706c5d212d5862f0c28874e8d0f6fc9'
THROWN_ITEM_ID = 4028


def skill_recipe():
    return {'schemaVersion': 1, 'id': 'fixture:skill:3', 'skillId': 3, 'level': 1,
            'effectClasses': [{'object': EFFECT_OBJECT, 'packageSha256': 'a' * 64}]}


def weapon_recipe():
    return {'schemaVersion': 1, 'id': 'fixture:weapon-effect-class:Fixture.Effect',
            'weaponRows': {'table': 'weapongrp', 'field': 'effect', 'itemIds': [THROWN_ITEM_ID]},
            'effectClasses': [{'object': EFFECT_OBJECT, 'packageSha256': 'a' * 64}]}


def table_sha256(relative_path):
    return hashlib.sha256(TABLE_BYTES[relative_path]).hexdigest()


def decoded_tables():
    row = {'skill_id': 3, 'skill_level': 1}
    weapon_row = {'object_id': THROWN_ITEM_ID, 'effect': EFFECT_OBJECT, 'wp_mesh': {'mesh_0_': [{'mesh0': ''}]}, 'texture': [{'texture0': ''}]}
    return {'skillgrp': {'source': SKILL_TABLE_PATH, 'sourceSha256': table_sha256(SKILL_TABLE_PATH), 'data': {'skill': [dict(row, description='')]}},
            'skillsoundgrp': {'source': SOUND_TABLE_PATH, 'sourceSha256': table_sha256(SOUND_TABLE_PATH),
                              'data': {'skillsound': [dict(row, sound='')]}},
            'weapongrp': {'source': WEAPON_TABLE_PATH, 'sourceSha256': table_sha256(WEAPON_TABLE_PATH), 'data': {'item': [weapon_row]}}}


class FixtureSourcePackages:
    def __init__(self, client):
        self.loaded = {}

    def resolve(self, reference, expected=None):
        return {'object': reference, 'class': 'Class', 'package': 'system/Fixture.u', 'packageSha256': 'a' * 64}, None, None


class FixtureDefaultReader:
    definitions = {}

    def get(self, reference, trail=()):
        if reference == EFFECT_OBJECT:
            emitters = [{'symbol': 'SpriteA'}]
            return {'object': EFFECT_OBJECT, 'nativeSuperClass': 'Engine.Emitter', 'properties': {'Emitters': emitters},
                    'effectiveProperties': {'Emitters': emitters},
                    'children': [{'name': 'SpriteA', 'object': EFFECT_OBJECT + '.SpriteA', 'class': 'Engine.SpriteEmitter',
                                  'properties': {'MaxParticles': 1}}]}
        return {'effectiveProperties': {}}


class ConverterRefusingEveryRequest:
    def __init__(self, client, output, umodel):
        self.output = output

    def convert(self, request):
        raise AssertionError('the fixture effect names no convertible resource')


def file_sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class ServedManifestBytesTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        self.client = self.root / 'client'
        for relative_path, payload in TABLE_BYTES.items():
            (self.client / relative_path).parent.mkdir(parents=True, exist_ok=True)
            (self.client / relative_path).write_bytes(payload)
        lock_client_as_checked_conversion_root(self, self.client, self.client, list(TABLE_BYTES))
        tables = decoded_tables()
        for patcher in (patch.object(source_selection, 'decode_table', side_effect=lambda client, pin: tables[pin.name]),
                        patch.object(bundle, 'SourcePackages', FixtureSourcePackages),
                        patch.object(bundle, 'DefaultReader', lambda *arguments: FixtureDefaultReader()),
                        patch.object(bundle, 'Converter', ConverterRefusingEveryRequest),
                        patch.object(bundle, '_tool_pins', return_value=FIXTURE_TOOL_PINS)):
            patcher.start()
            self.addCleanup(patcher.stop)

    def migrated_and_staged(self, recipe):
        output = self.root / 'bundle'
        bundle.migrate_effect_bundle(self.client, recipe, output, self.root / 'converter')
        staged_sha256 = stage_effect_bundle(ROOT, output, self.root / 'staged')
        return output, self.root / 'staged' / staged_sha256 / 'manifest.json'

    def test_a_skill_bundle_its_source_graph_and_its_staged_runtime_manifest_keep_their_bytes(self):
        output, runtime_path = self.migrated_and_staged(skill_recipe())
        self.assertEqual((file_sha256(output / 'manifest.json'), file_sha256(output / 'effect-source.json'), file_sha256(runtime_path)),
                         (SKILL_BUNDLE_MANIFEST_SHA256, SKILL_SOURCE_GRAPH_SHA256, SKILL_RUNTIME_MANIFEST_SHA256))

    def test_a_weapon_row_bundle_stages_a_runtime_manifest_that_carries_its_item_ids_and_no_skill(self):
        output, runtime_path = self.migrated_and_staged(weapon_recipe())
        runtime = json.loads(runtime_path.read_bytes())
        self.assertEqual(runtime['itemIds'], [THROWN_ITEM_ID])
        self.assertFalse({'skillId', 'level'} & set(runtime))
        self.assertEqual([(row['effectObject'], row['status'], row['evidence']) for row in runtime['associations']],
                         [(EFFECT_OBJECT, 'verified-weapongrp-effect-column', 'weapongrp.effect -> Class')])
        manifest = json.loads((output / 'manifest.json').read_bytes())
        self.assertEqual(manifest['itemIds'], [THROWN_ITEM_ID])
        self.assertTrue(manifest['support']['weaponAssociationVerified'])
        self.assertNotIn('skillAssociationVerified', manifest['support'])
        self.assertNotIn('skill-effect-association', {gap['feature'] for gap in manifest['gaps']})

    def test_the_readiness_inspection_refuses_a_weapon_manifest_whose_item_ids_differ_from_its_source_graph_rows(self):
        output, _ = self.migrated_and_staged(weapon_recipe())
        manifest = json.loads((output / 'manifest.json').read_bytes())
        for changed in ({**manifest, 'itemIds': [5127]}, {**manifest, 'skillId': 3}):
            with self.subTest(changed=sorted(set(changed) - {'files'})):
                (output / 'manifest.json').write_bytes(bundle.json_bytes(changed))
                with self.assertRaisesRegex(ValueError, 'Source graph weapon rows differ'):
                    effect_readiness.inspect(output)


if __name__ == '__main__':
    unittest.main()
