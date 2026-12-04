import contextlib
import io
import json
from pathlib import Path
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch
import wave

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
RECIPE_ARRAY_REFUSAL = 'Asset recipe must be a JSON array of 1 to 4096 request objects'
CONVERTIBLE_FIELDS_REFUSAL = r'recipe\.json entry 0 fields kind, media, package, object or parts: Use --package and --object, or --kind audio --media'
PARTS_FIELD_REFUSAL = r'recipe\.json entry 0 field parts must be a non-empty array of part objects'
REFUSALS_BY_NOT_CONVERTIBLE_RECIPE = (
    ([], RECIPE_ARRAY_REFUSAL), ({'kind': 'audio'}, RECIPE_ARRAY_REFUSAL),
    (['request'], r'recipe\.json entry 0 must be a request object'),
    ([{'kind': 'model', 'package': 'Fixture'}], CONVERTIBLE_FIELDS_REFUSAL), ([{'kind': 'model', 'media': 'a.ogg'}], CONVERTIBLE_FIELDS_REFUSAL),
    ([{'media': 'a.ogg'}], CONVERTIBLE_FIELDS_REFUSAL),
    ([{'kind': 'model', 'parts': 'bad'}], PARTS_FIELD_REFUSAL), ([{'kind': 'model', 'parts': [1]}], PARTS_FIELD_REFUSAL),
    ([{'kind': 'model', 'parts': []}], PARTS_FIELD_REFUSAL),
    ([{'kind': 'model', 'package': 'Fixture', 'object': 'mesh', 'sourceBinding': 'npcgrp'}],
     r'recipe\.json entry 0 field sourceBinding must be an object naming its table'),
    ([{'kind': 'audio', 'media': 'a.ogg'}, {'kind': 'model', 'parts': [{'package': 'Fixture', 'object': 'mesh', 'sourceBinding': {'table': 7}}]}],
     r'recipe\.json entry 1 field parts\[0\]\.sourceBinding must be an object naming its table'),
    ([{'kind': 'model', 'parts': [{'package': 'Fixture', 'object': 'mesh', 'sourceBinding': {'table': 'hairgrp'}}]}],
     r'recipe\.json entry 0 field parts\[0\]\.sourceBinding\.table binds the hairgrp table, which has no pinned table layout'))
import native_asset_recipe_batch
import native_batch_adapters
import native_migration
from native_assets import Converter, sha
from native_assets_lib import recipe_bound_tables
from reference_client_lock_fixture import lock_client_as_reference_root


def short_wav():
    output = io.BytesIO()
    with wave.open(output, 'wb') as stream:
        stream.setnchannels(1)
        stream.setsampwidth(2)
        stream.setframerate(8000)
        stream.writeframes(struct.pack('<h', 5) * 80)
    return output.getvalue()


def bound_request(table_name, object_name):
    return {'kind': 'model', 'package': 'Fixture', 'object': object_name,
            'sourceBinding': {'table': table_name, 'sourceSha256': 'a' * 64, 'meshPath': ['npc', 0, 'mesh_name']}}


class RecordingConverter:
    def __init__(self):
        self.supplied_tables = []

    def convert(self, request, *, bound_tables_by_name):
        self.supplied_tables.append((request['object'], bound_tables_by_name))
        return {'object': request['object']}


class RecipeBatchTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='native-asset-recipe-batch-')
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)

    def write_recipe(self, requests):
        recipe = self.root / 'recipe.json'
        recipe.write_text(json.dumps(requests), encoding='utf-8')
        return recipe

    def test_a_bound_recipe_decodes_each_bound_table_once_and_supplies_it_to_every_request(self):
        requests = [bound_request('npcgrp', 'first'), {'kind': 'texture', 'package': 'Fixture', 'object': 'second'},
                    bound_request('npcgrp', 'third')]
        decoded = {'npcgrp': {'schema': {'file': 'npcgrp.xml'}, 'formatDefinitionPins': {}}}
        converter = RecordingConverter()
        with (patch.object(native_asset_recipe_batch, 'decode_recipe_bound_tables', return_value=decoded) as decode,
              contextlib.redirect_stdout(io.StringIO())):
            native_asset_recipe_batch.convert_recipe_requests(converter, self.root, requests)
        decode.assert_called_once_with(self.root, requests)
        self.assertEqual(converter.supplied_tables, [('first', decoded), ('second', decoded), ('third', decoded)])

    def test_a_recipe_that_is_not_a_bounded_array_of_convertible_requests_is_refused_naming_the_entry_and_field_by_the_batch_and_the_assets_adapter(self):
        for requests, refusal in REFUSALS_BY_NOT_CONVERTIBLE_RECIPE:
            recipe = self.write_recipe(requests)
            with self.subTest(requests=requests, route='batch'), self.assertRaisesRegex(ValueError, refusal):
                native_asset_recipe_batch.read_recipe_requests(recipe)
            with self.subTest(requests=requests, route='assets adapter'), self.assertRaisesRegex(ValueError, refusal):
                native_batch_adapters._assets({'recipe': recipe.name}, self.root / 'output', self.root, {}, self.root)

    def test_the_migration_checks_its_asset_recipes_through_the_one_recipe_request_check(self):
        self.assertIs(native_migration.checked_recipe_request, recipe_bound_tables.checked_recipe_request)
        self.assertIs(native_migration.require_recipe_request_array, recipe_bound_tables.require_recipe_request_array)

    def test_the_command_line_converts_every_recipe_request_into_the_output(self):
        client = self.root / 'source'
        client.mkdir()
        lock_client_as_reference_root(self, client)
        (client / 'sample.wav').write_bytes(short_wav())
        tool = self.root / 'tool.exe'
        tool.write_bytes(b'not executed by the media adapter')
        output = self.root / 'artifacts' / 'output'
        recipe = self.write_recipe([{'kind': 'audio', 'media': 'sample.wav'}])
        arguments = ['native_asset_recipe_batch.py', str(recipe), '--client', str(client), '--output', str(output), '--umodel', str(tool)]
        printed = io.StringIO()
        with (patch.object(sys, 'argv', arguments), patch('native_assets.UMODEL_SHA256', sha(tool.read_bytes())),
              patch.dict(Converter.__init__.__kwdefaults__, {'project_root': self.root}), contextlib.redirect_stdout(printed)):
            native_asset_recipe_batch.main()
        self.assertFalse(json.loads(printed.getvalue())['cacheHit'])
        self.assertEqual(len(list((output / 'index').glob('*.json'))), 1)


if __name__ == '__main__':
    unittest.main()
