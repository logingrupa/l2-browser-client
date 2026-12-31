import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from actors.skill_effect_conversion import (add_staged_effect_store_files, skill_dispatch_class_component_record, skill_effect_component_record,
                                            stage_effect_bundle, weapon_effect_class_component_record)
from effect_source_bundle_fixture import write_sprite_effect_source_bundle
from native_store.canonical_json import canonical_json_bytes
from native_store.catalog_writer import merge_catalog_slice, write_store
from native_store.verified_file_writes import CatalogWriteError
from native_store.pinned_store_verification import PINNED_STORE_VERIFICATION_WORKER_COUNT, verify_pinned_store_files
from support.synthetic_skill_agents import EXACT_QUALIFIED_RESOLUTION, expected_authored_effect_agent, expected_effect_agent

VISUAL_ROOT = 'skill.fixture.root'


def sha256_hex(payload):
    return hashlib.sha256(payload).hexdigest()


class StagedSkillEffectStoreTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.source_bytes = write_sprite_effect_source_bundle(self.root / 'bundle')
        self.manifest_sha256 = stage_effect_bundle(ROOT, self.root / 'bundle', self.root / 'effects')
        self.staged_root = self.root / 'effects' / self.manifest_sha256
        self.staged_manifest = json.loads((self.staged_root / 'manifest.json').read_bytes())
        self.store_root = self.root / 'store'
        files = {}
        add_staged_effect_store_files(files, self.staged_root, self.manifest_sha256)
        record = skill_effect_component_record(3, 1, VISUAL_ROOT, self.manifest_sha256, expected_authored_effect_agent(VISUAL_ROOT))
        self.catalog = merge_catalog_slice({'schemaVersion': 1, 'models': []}, 'effectComponents', record, 1)
        write_store(self.store_root, files, None, canonical_json_bytes(self.catalog))

    def effect_store_relative(self, member):
        return f'effects/{self.manifest_sha256}/{member}'

    def test_the_staged_source_bundle_pins_name_content_addressed_files_holding_the_source_bytes(self):
        source_bundle = self.staged_manifest['sourceBundle']
        for field, payload in (('manifest', self.source_bytes['manifest']), ('graph', self.source_bytes['graph'])):
            self.assertEqual(source_bundle[field], {'file': f'source-bundle/{sha256_hex(payload)}.json', 'bytes': len(payload),
                                                    'sha256': sha256_hex(payload)})
            self.assertEqual((self.store_root / self.effect_store_relative(source_bundle[field]['file'])).read_bytes(), payload)

    def test_a_store_written_from_a_staged_root_pins_every_file_its_effect_manifest_names(self):
        verified_store_file_by_key = verify_pinned_store_files(self.store_root, self.catalog, PINNED_STORE_VERIFICATION_WORKER_COUNT)
        pinned_relatives = {verified_store_file.relative for verified_store_file in verified_store_file_by_key.values()}
        source_bundle = self.staged_manifest['sourceBundle']
        resource_files = {resource['file'] for resource in self.staged_manifest['resources'].values()}
        expected = {self.effect_store_relative(member) for member in
                    {'manifest.json', source_bundle['manifest']['file'], source_bundle['graph']['file'], *resource_files}}
        self.assertEqual(pinned_relatives, expected)

    def test_a_dispatch_class_record_on_the_same_staged_root_pins_the_same_files(self):
        record = skill_dispatch_class_component_record('LineageEffect.s_u010_b', self.manifest_sha256)
        self.assertEqual(record, {'id': 'interlude:skill-dispatch-class:LineageEffect.s_u010_b',
                                  'bundleId': 'interlude:skill-dispatch-class:LineageEffect.s_u010_b',
                                  'manifest': f'/l2/effects/{self.manifest_sha256}/manifest.json', 'manifestSha256': self.manifest_sha256})
        class_catalog = merge_catalog_slice({'schemaVersion': 1, 'models': []}, 'effectComponents', record, 1)
        class_files = verify_pinned_store_files(self.store_root, class_catalog, PINNED_STORE_VERIFICATION_WORKER_COUNT)
        skill_files = verify_pinned_store_files(self.store_root, self.catalog, PINNED_STORE_VERIFICATION_WORKER_COUNT)
        self.assertEqual({entry.relative for entry in class_files.values()}, {entry.relative for entry in skill_files.values()})

    def test_a_weapon_effect_class_record_on_the_same_staged_root_pins_every_file_its_manifest_names(self):
        record = weapon_effect_class_component_record('LineageEffect.e_u034_p', self.manifest_sha256)
        self.assertEqual(record, {'id': 'interlude:weapon-effect-class:LineageEffect.e_u034_p',
                                  'bundleId': 'interlude:weapon-effect-class:LineageEffect.e_u034_p',
                                  'manifest': f'/l2/effects/{self.manifest_sha256}/manifest.json', 'manifestSha256': self.manifest_sha256})
        weapon_catalog = merge_catalog_slice({'schemaVersion': 1, 'models': []}, 'effectComponents', record, 1)
        weapon_files = verify_pinned_store_files(self.store_root, weapon_catalog, PINNED_STORE_VERIFICATION_WORKER_COUNT)
        skill_files = verify_pinned_store_files(self.store_root, self.catalog, PINNED_STORE_VERIFICATION_WORKER_COUNT)
        self.assertEqual({entry.relative for entry in weapon_files.values()}, {entry.relative for entry in skill_files.values()})

    def test_the_written_skill_record_serves_its_effect_agent_beside_the_pinned_manifest(self):
        [record] = json.loads((self.store_root / 'catalog.json').read_bytes())['effectComponents']
        self.assertEqual(set(record), {'id', 'bundleId', 'manifest', 'manifestSha256', 'effectAgent'})
        self.assertEqual(record['effectAgent'], expected_authored_effect_agent(VISUAL_ROOT))
        self.assertEqual(record['effectAgent']['object'].lower(), record['bundleId'].removeprefix('interlude:skill-root:').lower())

    def test_a_ue_zero_agent_record_pins_the_same_files_as_an_authored_agent_record(self):
        ue_zero_agent = expected_effect_agent(VISUAL_ROOT, EXACT_QUALIFIED_RESOLUTION,
                                              {'status': 'absent', 'reason': 'skill-effect-agent-flying-time-ue-zero:Synthetic.SkillAgentBase'})
        ue_zero_catalog = merge_catalog_slice({'schemaVersion': 1, 'models': []}, 'effectComponents',
                                              skill_effect_component_record(3, 1, VISUAL_ROOT, self.manifest_sha256, ue_zero_agent), 1)
        ue_zero_files = verify_pinned_store_files(self.store_root, ue_zero_catalog, PINNED_STORE_VERIFICATION_WORKER_COUNT)
        authored_files = verify_pinned_store_files(self.store_root, self.catalog, PINNED_STORE_VERIFICATION_WORKER_COUNT)
        self.assertEqual({entry.relative for entry in ue_zero_files.values()}, {entry.relative for entry in authored_files.values()})

    def test_a_store_missing_the_source_graph_is_still_refused_by_the_pin_check(self):
        (self.store_root / self.effect_store_relative(self.staged_manifest['sourceBundle']['graph']['file'])).unlink()
        with self.assertRaisesRegex(CatalogWriteError, 'pinned store file is missing'):
            verify_pinned_store_files(self.store_root, self.catalog, PINNED_STORE_VERIFICATION_WORKER_COUNT)


if __name__ == '__main__':
    unittest.main()
