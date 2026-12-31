ANIMATION_LAYOUT_EVIDENCE = {
    'revision': 'a0bfb468d42be831b126632fd8a0ae6b3614f981',
    'file': 'Unreal/UnrealMesh/UnMesh2.h',
    'sha256': '8557058200be31a6bd133e0a9bbd912b06360475dd10f7fcf085f311eb38dfcb',
    'records': ['FMeshAnimSeq', 'FMeshAnimNotify', 'FLineageUnk4', 'AnalogTrack', 'MotionChunk'],
    'policy': 'UE123 licensee28 and30 share the reviewed Lineage sequence extension (licensee>=27) and uncompressed AnalogTrack layout; other versions remain rejected.',
}
ATTACK_EFF_FRAME_EVIDENCE = {
    'request': 'RW-10 question 0',
    'delivery': 'rea-deliveries/20261231-attack-projectile-rw10/q0.json',
    'deliverySha256': '925c3f07d08c8e8c500aa7d5fd73d5c8b8d7c306dc38a9ac2bf7f6add87a9ae2',
    'manifestSha256': '151e1fa9f90aeee481e6ce6464e68123c3bafb4c552994246562d10d8034cff7',
    'engineDllSha256': '4dd2f63c606df5671702911fa1f8ddcc4099bf2b98b81e8aa88eed47f5405b08',
    'serializer': 'FMeshAnimSeq << 0x105e6500 reads float +0x2c then float +0x30 right after the rate +0x18',
    'readers': 'GetAttackEffFrame 0x1061fca0 returns +0x2c and GetAttackEndEffFrame 0x1061fce0 returns +0x30, each divided by numFrames +0x14',
    'unit': 'key frames',
    'zeroValue': 'BowAttackProcess and ThrowAttackProcess then take the AttackPreShot (start) or AttackShot (end) notify time',
    'licenseeVersionRequest': 'RW-10b question 0',
    'licenseeVersionDelivery': 'rea-deliveries/20261231-attack-projectile-rw10b/q0.json',
    'licenseeVersionDeliverySha256': '54e82d2dc58c7e7c4492680216ae1f099c6069b8eeea813fd3688a0361a3805f',
    'licenseeVersionManifestSha256': '90d1f86d3da760a606051489bf27b22a199ffb4013ecfd527b23db73f0d5c4d7',
    'storingLicenseeVersions': 'FMeshAnimSeq << 0x105e6500 stores both floats and the Lineage extension for licensee version 27 and later; licensee version 0 ends the record at the rate',
    'absentValue': 'Licensee version 0 clips carry no value: constructor 0x106e5640 leaves +0x2c and +0x30 at 0, so the notify times apply',
}
ATTACK_EFF_FRAME_FIELDS = ('attackEffFrameStart', 'attackEffFrameEnd')
REVIEWED_MOTION_LAYOUT_VERSIONS = ((123, 28), (123, 30))
PLAIN_MOTION_RATE_ENDED_SEQUENCE_LICENSEE_VERSION = 0
LINEAGE_EXTENSION_MINIMUM_LICENSEE_VERSION = 27
MOTION_CHUNK_HEADER_BYTES = 24
