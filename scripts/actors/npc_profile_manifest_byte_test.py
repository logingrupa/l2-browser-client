from typing import NamedTuple

from native_actor_profiles import npc_profile_manifest_fits

MANIFEST_BYTES_MEASURED_STATUS = 'manifest-bytes-measured'
MANIFEST_BYTES_PENDING_UNSEALED_MODELS_STATUS = 'manifest-bytes-pending-unsealed-models'
MANIFEST_BYTES_CONVERTER_REFUSED_STATUS = 'manifest-bytes-converter-refused'
MANIFEST_BYTES_MEASURE_FAILED_STATUS = 'manifest-bytes-measure-failed'
PACK_ID_FIXING_STATUSES = frozenset({MANIFEST_BYTES_MEASURED_STATUS, MANIFEST_BYTES_CONVERTER_REFUSED_STATUS})


class NpcProfileManifestByteTest(NamedTuple):
    status: str
    manifest_bytes: int | None = None
    reason: str | None = None

    def counts_as_fitting(self):
        return self.status != MANIFEST_BYTES_MEASURED_STATUS or npc_profile_manifest_fits(self.manifest_bytes)

    def fixes_the_pack_id(self):
        return self.status in PACK_ID_FIXING_STATUSES

    def printed(self):
        return {'status': self.status, 'manifestBytes': self.manifest_bytes, 'reason': self.reason, 'packIdFinal': self.fixes_the_pack_id()}
