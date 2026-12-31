import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from actors.pinned_answer_files import PinnedAnswerFileError
from actors.projectile_values_answer import (PROJECTILE_VALUES_MANIFEST_FILE_NAME, ProjectileValuesAnswerError, ProjectileValuesDelivery,
                                             pinned_projectile_values_delivery, projectile_values_answer_identity)
from projectile_values_delivery_fixture import DELIVERY_FIXTURE_FOLDER, answer_payload, pinned_fixture_delivery


class ProjectileValuesDeliveryTests(unittest.TestCase):
    def test_the_pinned_delivery_serves_the_answer_and_the_manifest_bytes(self):
        delivery = pinned_fixture_delivery()
        self.assertEqual(delivery.answer_payload, answer_payload())
        self.assertEqual(delivery.manifest_payload, (DELIVERY_FIXTURE_FOLDER / PROJECTILE_VALUES_MANIFEST_FILE_NAME).read_bytes())

    def test_a_manifest_that_is_not_the_pinned_bytes_is_refused(self):
        with tempfile.TemporaryDirectory() as folder:
            for path in DELIVERY_FIXTURE_FOLDER.iterdir():
                shutil.copyfile(path, Path(folder) / path.name)
            manifest_path = Path(folder) / PROJECTILE_VALUES_MANIFEST_FILE_NAME
            manifest_path.write_bytes(manifest_path.read_bytes() + b'\n')
            with self.assertRaisesRegex(PinnedAnswerFileError, 'delivery manifest manifest.json is not the pinned 0951f831'):
                pinned_projectile_values_delivery(folder)

    def test_a_manifest_that_lists_another_answer_sha256_is_refused(self):
        manifest = json.loads(pinned_fixture_delivery().manifest_payload)
        manifest['files']['q7.json'] = '0' * 64
        with self.assertRaisesRegex(ProjectileValuesAnswerError, 'does not list q7.json with the sha256 0df81370'):
            projectile_values_answer_identity(ProjectileValuesDelivery(answer_payload(), json.dumps(manifest).encode('utf-8')))


if __name__ == '__main__':
    unittest.main()
