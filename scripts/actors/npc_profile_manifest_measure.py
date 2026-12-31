import json
from pathlib import Path
import tempfile

from native_actor_profiles import unwritten_npc_profile_manifest_bytes
from native_assets_lib.sha256_identity import sha256_hex_digest
from native_catalog.unreal_class_sources import CLASS_DECOMPILE_CACHE_FOLDER_NAME, write_cache_file
from native_store.canonical_json import canonical_json_bytes

NPC_PROFILE_MANIFEST_BYTES_FOLDER_NAME = 'npc-profile-manifest-bytes'
MANIFEST_BYTE_RECORD_SCHEMA_VERSION = 1
EMPTY_PACK_MANIFEST_BYTES = 0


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

    def recorded_manifest_bytes(self, record_path, identity):
        try:
            record = json.loads(record_path.read_bytes())
        except (FileNotFoundError, ValueError):
            return None
        if not (isinstance(record, dict) and record.get('identity') == identity and type(record.get('manifestBytes')) is int):
            return None
        return record['manifestBytes']

    def manifest_bytes(self, pack_recipe, rows):
        sealed_profiles = self.run.sealed_pack_profiles(pack_recipe, rows)
        if sealed_profiles is None:
            return None
        if not sealed_profiles.resolvable_rows:
            return EMPTY_PACK_MANIFEST_BYTES
        recipe = sealed_profiles.recipe
        identity = {'schemaVersion': MANIFEST_BYTE_RECORD_SCHEMA_VERSION, 'recipe': recipe, 'tools': self.tool_pins(),
                    'referenceClientLockSha256': self.reference_client_lock_sha256}
        record_path = self.record_folder / (sha256_hex_digest(canonical_json_bytes(identity)) + '.json')
        recorded = self.recorded_manifest_bytes(record_path, identity)
        if recorded is not None:
            return recorded
        self.record_folder.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=self.record_folder) as work:
            manifest = unwritten_npc_profile_manifest_bytes(self.run.client_access.root, recipe, self.tool_pins(), sealed_profiles.clip_names_files,
                                                            Path(work), self.decompile_cache)
        write_cache_file(record_path, canonical_json_bytes({'identity': identity, 'manifestBytes': len(manifest),
                                                            'manifestSha256': sha256_hex_digest(manifest)}))
        return len(manifest)
