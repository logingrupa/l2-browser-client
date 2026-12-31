import json
from pathlib import Path
import tempfile

from actors.npc_profile_manifest_byte_test import (MANIFEST_BYTES_CONVERTER_REFUSED_STATUS, MANIFEST_BYTES_MEASURE_FAILED_STATUS,
                                                   MANIFEST_BYTES_MEASURED_STATUS, MANIFEST_BYTES_PENDING_UNSEALED_MODELS_STATUS,
                                                   NpcProfileManifestByteTest)
from actors.npc_requests import CONVERTER_REFUSED_REASON_PREFIX, TRANSIENT_FAILURES
from native_actor_profiles import unwritten_npc_profile_manifest_bytes
from native_assets_lib.sha256_identity import sha256_hex_digest
from native_catalog.unreal_class_sources import CLASS_DECOMPILE_CACHE_FOLDER_NAME, write_cache_file
from native_store.canonical_json import canonical_json_bytes
from reference_client_guard import ReferenceClientLockError

NPC_PROFILE_MANIFEST_BYTES_FOLDER_NAME = 'npc-profile-manifest-bytes'
MANIFEST_BYTE_RECORD_SCHEMA_VERSION = 1
EMPTY_PACK_MANIFEST_BYTES = 0


def recorded_byte_test(record):
    if type(record.get('manifestBytes')) is int:
        return NpcProfileManifestByteTest(MANIFEST_BYTES_MEASURED_STATUS, record['manifestBytes'])
    if type(record.get('refusalReason')) is str:
        return NpcProfileManifestByteTest(MANIFEST_BYTES_CONVERTER_REFUSED_STATUS, None, record['refusalReason'])
    return None


class NpcProfileManifestByteMeasure:
    def __init__(self, run):
        self.run = run
        self.record_folder = Path(run.model_ledger.work_root) / NPC_PROFILE_MANIFEST_BYTES_FOLDER_NAME
        self.decompile_cache = Path(run.converter_output) / CLASS_DECOMPILE_CACHE_FOLDER_NAME
        self.measured_tool_pins = None
        self.reference_client_lock_sha256 = sha256_hex_digest(canonical_json_bytes(run.client_access.lock.document))

    def tool_pins(self):
        if self.measured_tool_pins is None:
            self.measured_tool_pins = self.run.profile_tool_pins()
        return self.measured_tool_pins

    def read_recorded_byte_test(self, record_path, identity):
        try:
            record = json.loads(record_path.read_bytes())
        except (FileNotFoundError, ValueError):
            return None
        if not (isinstance(record, dict) and record.get('identity') == identity):
            return None
        return recorded_byte_test(record)

    def recorded_built_byte_test(self, record_path, identity, sealed_profiles):
        self.record_folder.mkdir(parents=True, exist_ok=True)
        try:
            with tempfile.TemporaryDirectory(dir=self.record_folder) as work:
                manifest = unwritten_npc_profile_manifest_bytes(self.run.client_access.root, sealed_profiles.recipe, self.tool_pins(),
                                                                sealed_profiles.clip_names_files, Path(work), self.decompile_cache)
        except ReferenceClientLockError:
            raise
        except ValueError as error:
            refusal_reason = CONVERTER_REFUSED_REASON_PREFIX + self.run.path_free_reason(error)
            write_cache_file(record_path, canonical_json_bytes({'identity': identity, 'refusalReason': refusal_reason}))
            return NpcProfileManifestByteTest(MANIFEST_BYTES_CONVERTER_REFUSED_STATUS, None, refusal_reason)
        write_cache_file(record_path, canonical_json_bytes({'identity': identity, 'manifestBytes': len(manifest),
                                                            'manifestSha256': sha256_hex_digest(manifest)}))
        return NpcProfileManifestByteTest(MANIFEST_BYTES_MEASURED_STATUS, len(manifest))

    def manifest_byte_test(self, pack_recipe, rows):
        sealed_profiles = self.run.sealed_pack_profiles(pack_recipe, rows)
        if sealed_profiles is None:
            return NpcProfileManifestByteTest(MANIFEST_BYTES_PENDING_UNSEALED_MODELS_STATUS)
        if not sealed_profiles.resolvable_rows:
            return NpcProfileManifestByteTest(MANIFEST_BYTES_MEASURED_STATUS, EMPTY_PACK_MANIFEST_BYTES)
        identity = {'schemaVersion': MANIFEST_BYTE_RECORD_SCHEMA_VERSION, 'recipe': sealed_profiles.recipe, 'tools': self.tool_pins(),
                    'referenceClientLockSha256': self.reference_client_lock_sha256}
        record_path = self.record_folder / (sha256_hex_digest(canonical_json_bytes(identity)) + '.json')
        try:
            recorded = self.read_recorded_byte_test(record_path, identity)
            if recorded is not None:
                return recorded
            return self.recorded_built_byte_test(record_path, identity, sealed_profiles)
        except TRANSIENT_FAILURES as error:
            return NpcProfileManifestByteTest(MANIFEST_BYTES_MEASURE_FAILED_STATUS, None, self.run.path_free_reason(error))
