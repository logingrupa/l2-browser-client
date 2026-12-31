import copy
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from actors.projectile_class_default_recipe import (PROJECTILE_CLASS_DEFAULTS_RELATIVE_PATH, ProjectileClassDefaultError,
                                                    projectile_class_default_document, projectile_class_default_payload)
from actors.projectile_values_answer import PROJECTILE_VALUES_CLAIM_ID
from native_assets_lib.class_defaults import ClassDefaultError
from native_catalog.unreal_class_sources import UELIB
from projectile_values_delivery_fixture import DELIVERY_FIXTURE_FOLDER, delivery_of
from reference_client_guard import REFERENCE_CLIENT_LOCK_PATH, require_reference_client
from synthetic_class_scripts import SyntheticClassScripts, scratch_work_root

CLIENT_ROOT = Path('E:/Lineage2-client')
SYNTHETIC_PACKAGE = 'system/Synthetic.u'
SYNTHETIC_PACKAGE_SHA256 = 'a' * 64
ACTOR_SCRIPT = (None, 'class Actor;\nvar float LifeSpan;\n')
PROJECTILE_SCRIPT = ('Engine.Actor', 'class NProjectile extends Actor;\nvar float Speed;\nvar float AccSpeed;\n'
                                     'defaultproperties\n{\n    Speed=10\n    AccSpeed=10\n    LifeSpan=100\n}\n')
ARROW_SCRIPT = ('Engine.NProjectile', 'class NArrow extends NProjectile;\ndefaultproperties\n{\n    Speed=1500\n    AccSpeed=3000\n}\n')
SPEAR_SCRIPT = ('Engine.NProjectile', 'class NSpear extends NProjectile;\ndefaultproperties\n{\n    Speed=1500\n    AccSpeed=3000\n}\n')
SYNTHETIC_CLASS_SCRIPTS = {'Engine.Actor': ACTOR_SCRIPT, 'Engine.NProjectile': PROJECTILE_SCRIPT, 'LineageEffect.NArrow': ARROW_SCRIPT,
                           'LineageEffect.NSpear': SPEAR_SCRIPT}
REA_AUTHORED_BY_CLASS = {'Engine.Actor': {}, 'Engine.NProjectile': {'Speed': 10.0, 'AccSpeed': 10.0, 'LifeSpan': 100.0},
                         'LineageEffect.NArrow': {'Speed': 1500.0, 'AccSpeed': 3000.0}, 'LineageEffect.NSpear': {'Speed': 1500.0, 'AccSpeed': 3000.0}}
EXPECTED_VALUES = [('Speed', 1500.0, 'authored', 'leaf'), ('AccSpeed', 3000.0, 'authored', 'leaf'),
                   ('LifeSpan', 100.0, 'class-default', 'Engine.NProjectile')]


def synthetic_answer(authored_by_class=None, package_sha256=SYNTHETIC_PACKAGE_SHA256):
    class_defaults = {class_object.rsplit('.', 1)[1]: {'package': SYNTHETIC_PACKAGE, 'cls': class_object, 'authored': authored}
                      for class_object, authored in (authored_by_class or REA_AUTHORED_BY_CLASS).items()}
    return {'inputHashes': {'C:\\Lineage2-client\\system\\Synthetic.u': package_sha256}, 'unresolved': [],
            'claims': [{'id': PROJECTILE_VALUES_CLAIM_ID, 'fixture': {'outputs': {'classDefaults': class_defaults}}}]}


def answer_bytes(answer):
    return json.dumps(answer).encode('utf-8')


def served_values(document):
    return {entry['class']: [(value['field'], value['value'], value['provenance'], value['class']) for value in entry['values']]
            for entry in document['classes']}


class ProjectileClassDefaultDocumentTests(unittest.TestCase):
    def document(self, answer, scripts_by_class=SYNTHETIC_CLASS_SCRIPTS):
        return projectile_class_default_document(delivery_of(answer_bytes(answer)), scratch_work_root(self, 'projectile-class-defaults-'),
                                                 SyntheticClassScripts(scripts_by_class))

    def test_the_subclass_value_wins_over_the_parent_and_an_unset_field_inherits_the_parent_value(self):
        document = self.document(synthetic_answer())
        self.assertEqual(served_values(document), {
            leaf: [(field, value, provenance, leaf if setter == 'leaf' else setter) for field, value, provenance, setter in EXPECTED_VALUES]
            for leaf in ('LineageEffect.NArrow', 'LineageEffect.NSpear')})
        self.assertEqual({(value['package'], value['packageSha256']) for entry in document['classes'] for value in entry['values']},
                         {(SYNTHETIC_PACKAGE, SYNTHETIC_PACKAGE_SHA256)})

    def test_a_field_no_class_of_the_chain_sets_or_declares_is_a_named_refusal(self):
        unset = {**SYNTHETIC_CLASS_SCRIPTS, 'Engine.NProjectile': (PROJECTILE_SCRIPT[0], PROJECTILE_SCRIPT[1].replace('    LifeSpan=100\n', ''))}
        with self.assertRaisesRegex(ProjectileClassDefaultError,
                                    'projectile-class-default-unset:LineageEffect.NArrow.LifeSpan is set by no class of its chain, declared by Engine.Actor'):
            self.document(synthetic_answer(), unset)
        undeclared = {**unset, 'Engine.Actor': (None, 'class Actor;\n')}
        with self.assertRaisesRegex(ClassDefaultError, 'LifeSpan is not declared by the class chain of LineageEffect.NArrow'):
            self.document(synthetic_answer(), undeclared)

    def test_a_value_setter_or_package_the_rea_claim_does_not_read_is_refused(self):
        other_value = copy.deepcopy(REA_AUTHORED_BY_CLASS)
        other_value['LineageEffect.NArrow']['Speed'] = 1400.0
        with self.assertRaisesRegex(ProjectileClassDefaultError, 'LineageEffect.NArrow.Speed is 1500.0, the REA claim reads 1400.0'):
            self.document(synthetic_answer(other_value))
        other_setter = copy.deepcopy(REA_AUTHORED_BY_CLASS)
        other_setter['LineageEffect.NArrow']['LifeSpan'] = 100.0
        with self.assertRaisesRegex(ProjectileClassDefaultError, 'LifeSpan is set by Engine.NProjectile in system/Synthetic.u, the REA claim reads '
                                                                 'LineageEffect.NArrow'):
            self.document(synthetic_answer(other_setter))
        unread = {class_object: authored for class_object, authored in REA_AUTHORED_BY_CLASS.items() if class_object != 'Engine.NProjectile'}
        with self.assertRaisesRegex(ProjectileClassDefaultError, 'reads no defaults of Engine.NProjectile before it names a setter of LifeSpan'):
            self.document(synthetic_answer(unread))
        with self.assertRaisesRegex(ProjectileClassDefaultError, 'system/Synthetic.u is not the package the REA claim read'):
            self.document(synthetic_answer(package_sha256='b' * 64))


@unittest.skipUnless(CLIENT_ROOT.is_dir() and REFERENCE_CLIENT_LOCK_PATH.is_file() and UELIB.is_file(),
                     'needs the lock-equal client E:/Lineage2-client, the committed reference client lock and the pinned UELib')
class ProjectileClassDefaultClientTests(unittest.TestCase):
    def test_the_client_packages_serve_speed_1500_accspeed_3000_and_lifespan_100_and_the_committed_recipe_bytes(self):
        payload = projectile_class_default_payload(DELIVERY_FIXTURE_FOLDER, scratch_work_root(self, 'projectile-class-defaults-client-'),
                                                   require_reference_client(CLIENT_ROOT))
        document = json.loads(payload)
        self.assertEqual(served_values(document), {
            leaf: [(field, value, provenance, leaf if setter == 'leaf' else setter) for field, value, provenance, setter in EXPECTED_VALUES]
            for leaf in ('lineageeffect.NArrow', 'lineageeffect.NSpear')})
        self.assertEqual(payload, (ROOT / PROJECTILE_CLASS_DEFAULTS_RELATIVE_PATH).read_bytes())


if __name__ == '__main__':
    unittest.main()
