import hashlib
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from actors import npc_conversion, npc_batch, npc_batch_planning, npc_model_clip_names
from actors.actor_unit_inventory import ACTOR_UNIT_CENSUS_RELATIVE_PATH, NPC_MODEL_UNIT_KIND, conversion_unit_key
from actors.npc_profile_manifest_byte_test import MANIFEST_BYTES_MEASURED_STATUS, NpcProfileManifestByteTest
from actors.npc_profile_model_clip_pins import model_clip_names_of_files, recipe_with_model_clip_names
from native_store.catalog_writer import add_store_file
from native_store.gap_rows import read_gap_rows
from native_store.store_paths import lane_store_root, lane_work_root
from native_store.unit_ledger import BatchPreflightRefusedError
from reference_client_guard import REFERENCE_CLIENT_LOCK_PATH, ReferenceClientAccess, read_reference_client_lock
from support.converted_model_fixture import converted_model_archive, converted_model_glb


MESH_PACKAGE_PATH = 'animations/LineageMonsters.ukx'
OTHER_MESH_PACKAGE_PATH = 'animations/LineageNpcs.ukx'
SYNTHETIC_TOOL_PINS = {'synthetic': 1}
SYNTHETIC_CLIP_NAMES = ('synthetic_wait', 'synthetic_run')
SYNTHETIC_MANIFEST_BYTES = 1


def synthetic_selection(name, texture_count=1):
    return {'mesh': f'LineageMonsters.{name}_m00', 'textures': [f'LineageMonstersTex.{name}_t0{index}' for index in range(texture_count)]}


def synthetic_npcgrp_row(npc_id, selection, class_name=None):
    return {'npc_id': npc_id, 'class_name': class_name or f'LineageMonster.class_{npc_id}', 'mesh_name': selection['mesh'],
            'texture_name': [{'param_texture_name': texture} for texture in selection['textures']]}


def synthetic_unit(selection, package_path=MESH_PACKAGE_PATH):
    return {'key': conversion_unit_key(NPC_MODEL_UNIT_KIND, selection), 'part': 'npcs', 'unitKind': NPC_MODEL_UNIT_KIND, 'status': 'convertible',
            'reason': None, 'selection': selection, 'sourceIdentity': {'path': package_path, 'sha256': 'c' * 64, 'object': selection['mesh']}}


def synthetic_closure(class_name):
    return ('Core.Object', 'Engine.Actor', class_name)


def synthetic_export_objects(npcgrp_rows):
    return [*(row['class_name'] for row in npcgrp_rows), *(row['mesh_name'] for row in npcgrp_rows)]


class SyntheticSourcePackages:
    def __init__(self, export_objects):
        self.exports_by_package = {}
        for export_object in dict.fromkeys(export_objects):
            self.exports_by_package.setdefault(export_object.split('.')[0].casefold(), []).append({'object': export_object})

    def get(self, package_name):
        return None, SimpleNamespace(exports=self.exports_by_package.get(package_name.casefold(), []))

    def resolve(self, reference, expected_class):
        _, package = self.get(reference.split('.')[0])
        export = next(item for item in package.exports if item['object'].casefold() == reference.casefold())
        return {'reference': reference, 'object': export['object']}, package, export


class SyntheticSourceIdentities(npc_batch_planning.NpcSourceIdentities):
    def __init__(self, export_objects, closure_of=synthetic_closure):
        super().__init__(SyntheticSourcePackages(export_objects))
        self.closure_of = closure_of

    def class_closure(self, class_reference):
        return self.closure_of(class_reference)


def synthetic_manifest_byte_test(recipe, rows):
    return NpcProfileManifestByteTest(MANIFEST_BYTES_MEASURED_STATUS, SYNTHETIC_MANIFEST_BYTES)


def directory_snapshot(root):
    return {path.relative_to(root).as_posix(): (path.read_bytes(), path.stat().st_mtime_ns) for path in sorted(root.rglob('*')) if path.is_file()}


class FakeConverter:
    def __init__(self, output, animation_names=SYNTHETIC_CLIP_NAMES):
        self.output, self.converted_requests, self.failure, self.animation_names = output, [], None, animation_names

    def package(self, package_name):
        if self.failure:
            raise self.failure
        return Path(package_name), SimpleNamespace(package_name='LineageMonsters', animation=self.animation)

    def animation(self, animation_export):
        return {'sequences': [{'name': name} for name in self.animation_names]}

    def select(self, package, mesh, expected_class):
        return {'object': mesh, 'className': expected_class}

    def convert(self, request, *, bound_tables_by_name):
        if sorted(bound_tables_by_name) != ['npcgrp']:
            raise AssertionError(f'an NPC model conversion supplied the tables {sorted(bound_tables_by_name)}, not the npcgrp it decoded')
        self.converted_requests.append(request)
        archive_path = self.output / f'{request["name"]}.l2asset'
        archive_path.parent.mkdir(parents=True, exist_ok=True)
        archive_path.write_bytes(converted_model_archive(converted_model_glb([True], self.animation_names), f'interlude:{request["name"]}'))
        return {'file': archive_path, 'cacheHit': False}


def fake_migrate_npc_profiles(client_root, recipe, bundle_root, clip_names_files_by_model_catalog_id):
    model_clip_names_of_files(recipe, clip_names_files_by_model_catalog_id)
    bundle_root.mkdir(parents=True, exist_ok=True)
    manifest = {'id': recipe['id'], 'profiles': [{'id': f'npc:{profile["npcId"]}', 'npcId': profile['npcId'],
                                                  'modelCatalogId': profile['modelCatalogId']} for profile in recipe['profiles']],
                'excludedProfiles': [], 'recipe': recipe}
    (bundle_root / 'manifest.json').write_bytes(json.dumps(manifest, sort_keys=True).encode('utf-8'))
    (bundle_root / 'receipt.json').write_bytes(b'{"schemaVersion":1}')


def fake_profile_bundle_store_files_and_record(client_root, bundle_root):
    manifest_bytes = (bundle_root / 'manifest.json').read_bytes()
    manifest_sha256 = hashlib.sha256(manifest_bytes).hexdigest()
    files = {}
    add_store_file(files, f'npc-profiles/{manifest_sha256}/manifest.json', manifest_bytes)
    return files, {'id': json.loads(manifest_bytes)['id'], 'manifest': f'/l2/npc-profiles/{manifest_sha256}/manifest.json',
                   'manifestSha256': manifest_sha256, 'manifestBytes': len(manifest_bytes)}


def synthetic_model_record(record_id, archive_sha256):
    archive = f'/l2/{archive_sha256}/asset.l2asset'
    return {'id': record_id, 'assetId': record_id, 'source': {'object': record_id}, 'archive': archive, 'archiveSha256': archive_sha256,
            'nativeSkinAdapter': None}


def fake_converted_model_store_files_and_record(record_id, archive_path):
    archive_bytes = Path(archive_path).read_bytes()
    archive_sha256 = hashlib.sha256(archive_bytes).hexdigest()
    files = {}
    add_store_file(files, f'{archive_sha256}/asset.l2asset', archive_bytes)
    return files, synthetic_model_record(record_id, archive_sha256)


class NpcBatchFixture(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.project_root = Path(temporary.name)
        self.selections = [synthetic_selection('alpha'), synthetic_selection('beta', 2), synthetic_selection('gamma')]
        self.npcgrp = {'source': 'system/npcgrp.dat', 'sourceSha256': 'a' * 64, 'data': {'npc': [
            synthetic_npcgrp_row(30, self.selections[2]), synthetic_npcgrp_row(11, self.selections[0]),
            synthetic_npcgrp_row(20, self.selections[1]), synthetic_npcgrp_row(12, self.selections[0])]}}
        self.npcname = {'source': 'system/npcname-e.dat', 'sourceSha256': 'b' * 64, 'data': {'npc': [
            {'id': 11, 'name': 'Alpha one'}, {'id': 12, 'name': 'Alpha two'}, {'id': 20, 'name': 'Beta'}, {'id': 30, 'name': 'Gamma'}]}}
        self.census = {'tables': [{'table': 'npcgrp', 'path': 'system/npcgrp.dat', 'sha256': 'a' * 64},
                                  {'table': 'npcname', 'path': 'system/npcname-e.dat', 'sha256': 'b' * 64}],
                       'units': [synthetic_unit(selection) for selection in self.selections]}
        self.write_census()
        tables = {'npcgrp': self.npcgrp, 'npcname': self.npcname}
        for target, name, replacement in ((npc_conversion, 'decode_table', lambda root, pin, **options: tables[pin.name]),
                                          (npc_model_clip_names, 'serialized_animation_reference', lambda package, mesh_export: 'LineageMonsters.synthetic_anim'),
                                          (npc_batch, 'migrate_npc_profiles', fake_migrate_npc_profiles),
                                          (npc_batch, 'profile_bundle_store_files_and_record', fake_profile_bundle_store_files_and_record),
                                          (npc_batch, 'converted_model_store_files_and_record', fake_converted_model_store_files_and_record)):
            patcher = patch.object(target, name, side_effect=replacement)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.converter = FakeConverter(self.project_root / 'artifacts' / 'lane-store' / 'actors' / 'converter')
        self.client_access = ReferenceClientAccess(self.project_root / 'client', read_reference_client_lock(REFERENCE_CLIENT_LOCK_PATH), True)
        self.preflight_calls = 0
        self.refuse_on_preflight_call = None

    def write_census(self):
        census_path = self.project_root / ACTOR_UNIT_CENSUS_RELATIVE_PATH
        census_path.parent.mkdir(parents=True, exist_ok=True)
        census_path.write_text(json.dumps(self.census), encoding='utf-8')

    def preflight(self):
        self.preflight_calls += 1
        if self.preflight_calls == self.refuse_on_preflight_call:
            raise BatchPreflightRefusedError('free disk 1 bytes is below the batch floor 2 bytes')

    def conversion_run(self):
        return npc_conversion.NpcConversionRun(self.project_root, self.client_access, self.converter, lane_work_root(self.project_root, 'actors'),
                                               lane_store_root(self.project_root, 'actors'))

    def source_identities(self, export_objects=None, closure_of=synthetic_closure):
        return SyntheticSourceIdentities(synthetic_export_objects(self.npcgrp['data']['npc']) if export_objects is None else export_objects, closure_of)

    def batch_plan(self, source_identities=None):
        run = self.conversion_run()
        return npc_batch_planning.npc_batch_plan(run.census, run.npcgrp, run.npcname, run.name_table, source_identities or self.source_identities(),
                                                 synthetic_manifest_byte_test)

    def export_objects_with(self, replaced_spellings):
        return [spelling for export_object in synthetic_export_objects(self.npcgrp['data']['npc'])
                for spelling in replaced_spellings.get(export_object, [export_object])]

    def run_slice(self, limit=20):
        run = self.conversion_run()
        return npc_batch.run_npc_batch_slice(run, lambda: npc_batch_planning.npc_batch_plan(run.census, run.npcgrp, run.npcname, run.name_table,
                                                                                            self.source_identities(), synthetic_manifest_byte_test),
                                             limit, self.preflight, lambda: SYNTHETIC_TOOL_PINS)

    def model_step_directory(self, selection):
        return lane_work_root(self.project_root, 'actors') / conversion_unit_key(NPC_MODEL_UNIT_KIND, selection).replace(':', '__') / 'npc-model'

    def lane_gap_reasons(self, step):
        return {row['key']: row['reason'] for row in read_gap_rows(self.project_root, 'actors') if row['step'] == step}


def migrate_excluding(excluded_npc_ids):
    def migrate(client_root, recipe, bundle_root, clip_names_files_by_model_catalog_id):
        kept = recipe_with_model_clip_names({**recipe, 'profiles': [profile for profile in recipe['profiles'] if profile['npcId'] not in excluded_npc_ids]},
                                            clip_names_files_by_model_catalog_id)
        fake_migrate_npc_profiles(client_root, kept, bundle_root, {model_catalog_id: clip_names_files_by_model_catalog_id[model_catalog_id]
                                                                    for model_catalog_id in kept['modelClipNames']})
        manifest_path = bundle_root / 'manifest.json'
        manifest = json.loads(manifest_path.read_bytes())
        manifest['excludedProfiles'] = [{'npcId': npc_id, 'field': 'CollisionHeight'} for npc_id in sorted(excluded_npc_ids)]
        manifest_path.write_bytes(json.dumps(manifest, sort_keys=True).encode('utf-8'))
    return migrate
