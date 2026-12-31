import hashlib
import json
from pathlib import Path

from actors.projectile_values_answer import (PROJECTILE_VALUES_ANSWER_FILE_NAME, ProjectileValuesDelivery,
                                             pinned_projectile_values_delivery)

ROOT = Path(__file__).resolve().parents[2]
DELIVERY_FIXTURE_FOLDER = ROOT / 'tests' / 'fixtures' / 'attack-projectile-rw10b'


def answer_payload():
    return (DELIVERY_FIXTURE_FOLDER / PROJECTILE_VALUES_ANSWER_FILE_NAME).read_bytes()


def pinned_fixture_delivery():
    return pinned_projectile_values_delivery(DELIVERY_FIXTURE_FOLDER)


def delivery_of(answer):
    manifest = {'algorithm': 'SHA-256', 'files': {PROJECTILE_VALUES_ANSWER_FILE_NAME: hashlib.sha256(answer).hexdigest()}}
    return ProjectileValuesDelivery(answer, json.dumps(manifest).encode('utf-8'))
