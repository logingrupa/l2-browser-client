import hashlib
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest

from material_name_load_fixture import class_chain_script_packages, fixture_package, material_export, read_survey_names
from native_assets_lib.material_class_ancestry import MaterialClassResolver
from native_store.canonical_json import canonical_json_bytes
from native_store.dry_run_client_name_load import dry_run_client_name_load, main
from native_store.unit_ledger import unit_directory_name

SCRIPT_PACKAGES = class_chain_script_packages(read_survey_names()['classes']['material'])
MAGEGUILD_GROUP = 'improved_model_npc_01.a_mageguild_master_MHuman_re'
NPC_30017_TEXTURES = ('improved_model_npc_01.a_sanctuary_master_MHuman_rea_mageguild_master_MHuman_re.a_mageguild_master_MHuman_re_m00_t00_b01',
                      f'{MAGEGUILD_GROUP}.a_mageguild_master_MHuman_re_m00_t00_b00')
NPC_25527_TEXTURES = ('LineageMonstersTex3..ancien_farhite_t00', 'LineageMonstersTex3..ancien_farhite_t02', 'LineageMonstersTex3..ancien_farhite_t02_wp')
FIXTURE_PACKAGES = {
    'improved_model_npc_01': fixture_package('improved_model_npc_01', [
        material_export(f'{MAGEGUILD_GROUP}.a_mageguild_master_MHuman_re_m00_t00_b01', 'FinalBlend', 226),
        material_export(f'{MAGEGUILD_GROUP}.a_mageguild_master_MHuman_re_m00_t00_b00', 'FinalBlend', 227)]),
    'LineageMonstersTex3': fixture_package('LineageMonstersTex3', [
        material_export('LineageMonstersTex3.ancien_farhite.ancien_farhite_t00', 'FinalBlend', 487),
        material_export('LineageMonstersTex3.ancien_farhite.ancien_farhite_t02_wp', 'Texture', 491)]),
    'LineageWeaponsTex': fixture_package('LineageWeaponsTex', [
        material_export('LineageWeaponsTex.tallum_blade.tallum_blade_t00_wp', 'Shader', 822),
        material_export('LineageWeaponsTex.tallum_blade.tallum_blade_t00_wp', 'Texture', 963)]),
    'MFighter': fixture_package('MFighter', [material_export('MFighter.Hair.MFighter_m000_t00_m00_bh', 'Texture', 309),
                                             material_export('MFighter.UpBody.MFighter_m001_t02_u', 'Texture', 625)]),
    **SCRIPT_PACKAGES}
MAGEGUILD_UNIT_KEY = 'npc-model:7f66f9d6' + '0' * 56
FARHITE_UNIT_KEY = 'npc-model:3f2cbd50' + '0' * 56
GAP_UNIT_KEY = 'npc-model:0098b8fe' + '0' * 56
TALLUM_UNIT_KEY = 'weapon-mesh:' + '1' * 64


def bound_request(table, textures):
    return {'kind': 'model', 'package': 'Fixture', 'object': 'mesh', 'materials': [f'{slot}={texture}' for slot, texture in enumerate(textures)],
            'sourceBinding': {'table': table}}


def write_sealed_receipt(work_root, unit_key, step, config):
    step_directory = work_root / unit_directory_name(unit_key) / step
    step_directory.mkdir(parents=True)
    receipt = canonical_json_bytes({'unitKey': unit_key, 'step': step, 'fingerprint': 'f' * 64, 'config': config, 'outputs': [], 'gapRows': []})
    (step_directory / 'receipt.json').write_bytes(receipt)
    (step_directory / 'complete.json').write_bytes(canonical_json_bytes({'unitKey': unit_key, 'step': step, 'fingerprint': 'f' * 64,
                                                                         'receiptSha256': hashlib.sha256(receipt).hexdigest()}))


class DryRunClientNameLoadTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.project_root = Path(directory.name)
        work_root = self.project_root / 'artifacts' / 'lane-store' / 'actors' / 'work'
        work_root.mkdir(parents=True)
        write_sealed_receipt(work_root, MAGEGUILD_UNIT_KEY, 'npc-model', {'request': bound_request('npcgrp', NPC_30017_TEXTURES)})
        write_sealed_receipt(work_root, FARHITE_UNIT_KEY, 'npc-model', {'request': bound_request('npcgrp', NPC_25527_TEXTURES)})
        write_sealed_receipt(work_root, GAP_UNIT_KEY, 'npc-model', {'selection': {}, 'censusReason': 'animation-reference-missing'})
        write_sealed_receipt(work_root, TALLUM_UNIT_KEY, 'items', {'request': bound_request('weapongrp', ['LineageWeaponsTex.tallum_blade_t00_wp'])})
        write_sealed_receipt(work_root, 'character:0', 'characters', {'generated': {'request': {'parts': [
            bound_request('chargrp', ['MFighter.MFighter_m001_t02_u']), {'package': 'Fighter', 'object': 'hair',
                                                                         'materials': ['0=MFighter.Hair.MFighter_m000_t00_m00_bh']}]}}})
        resolver = MaterialClassResolver(lambda class_object, package_name: FIXTURE_PACKAGES[package_name])
        self.packages = SimpleNamespace(package=lambda package_name: FIXTURE_PACKAGES[package_name], material_class_resolver=resolver)

    def dry_run(self, model_unit_key_prefix='npc-model:7f66f9d6'):
        return dry_run_client_name_load(self.project_root, 'actors', self.packages, model_unit_key_prefix)

    def test_every_changed_selection_and_the_skins_compaction_are_printed_and_unchanged_names_are_not(self):
        report = self.dry_run()
        self.assertEqual(report['materialNames'], 8)
        changed = {(difference['unitKey'], difference.get('name')): difference for difference in report['differences']}
        self.assertEqual(set(changed), set([
            (MAGEGUILD_UNIT_KEY, NPC_30017_TEXTURES[0]), (FARHITE_UNIT_KEY, NPC_25527_TEXTURES[0]), (FARHITE_UNIT_KEY, NPC_25527_TEXTURES[1]),
            (FARHITE_UNIT_KEY, NPC_25527_TEXTURES[2]), (FARHITE_UNIT_KEY, None), (TALLUM_UNIT_KEY, 'LineageWeaponsTex.tallum_blade_t00_wp')]))
        self.assertEqual(len(report['differences']), len(changed))
        tallum = changed[(TALLUM_UNIT_KEY, 'LineageWeaponsTex.tallum_blade_t00_wp')]
        self.assertIn('Object missing or ambiguous', tallum['old']['refused'])
        self.assertEqual((tallum['new']['exportIndex'], tallum['new']['class']), (822, 'Shader'))
        self.assertEqual(changed[(FARHITE_UNIT_KEY, None)], {'unitKey': FARHITE_UNIT_KEY, 'part': 0, 'skinsTableIndices': [0, 2],
                                                             'skinsLimitations': [f'material-name-absent:{NPC_25527_TEXTURES[1]}']})

    def test_the_mageguild_model_unit_resolves_all_its_materials(self):
        self.assertEqual(self.dry_run()['model'], {'modelUnit': MAGEGUILD_UNIT_KEY, 'resolvesAllMaterials': True, 'unresolvedNames': []})

    def test_the_farhite_unit_compacts_its_absent_name_like_the_converter_and_resolves_all_its_materials(self):
        self.assertEqual(self.dry_run('npc-model:3f2cbd50')['model'],
                         {'modelUnit': FARHITE_UNIT_KEY, 'resolvesAllMaterials': True, 'unresolvedNames': []})

    def test_a_refused_name_stays_unresolved_where_no_skins_compaction_covers_it(self):
        report = self.dry_run('weapon-mesh:')
        self.assertEqual(report['model'], {'modelUnit': TALLUM_UNIT_KEY, 'resolvesAllMaterials': True, 'unresolvedNames': []})
        write_sealed_receipt(self.project_root / 'artifacts' / 'lane-store' / 'actors' / 'work', 'weapon-mesh:' + '2' * 64, 'items',
                             {'request': bound_request('weapongrp', [NPC_25527_TEXTURES[1]])})
        report = self.dry_run('weapon-mesh:2')
        self.assertEqual(report['model'], {'modelUnit': 'weapon-mesh:' + '2' * 64, 'resolvesAllMaterials': False,
                                           'unresolvedNames': [NPC_25527_TEXTURES[1]]})

    def test_the_dry_run_writes_nothing(self):
        before = sorted((path.relative_to(self.project_root).as_posix(), path.read_bytes()) for path in self.project_root.rglob('*') if path.is_file())
        self.dry_run()
        after = sorted((path.relative_to(self.project_root).as_posix(), path.read_bytes()) for path in self.project_root.rglob('*') if path.is_file())
        self.assertEqual(after, before)


class DryRunArgumentTests(unittest.TestCase):
    def test_a_lane_other_than_actors_is_refused_before_anything_is_read(self):
        with self.assertRaises(SystemExit) as refusal:
            main(['--client', 'E:/Lineage2-client', '--lane', 'world', '--model-unit', 'npc-model:7f66f9d6', '--npc-ids', '30017'])
        self.assertEqual(refusal.exception.code, 2)


if __name__ == '__main__':
    unittest.main()
