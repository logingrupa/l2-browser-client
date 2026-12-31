UNMESH2_MOTION_LAYOUT_EVIDENCE = {
    'revision': 'a0bfb468d42be831b126632fd8a0ae6b3614f981',
    'file': 'Unreal/UnrealMesh/UnMesh2.h',
    'sha256': '8557058200be31a6bd133e0a9bbd912b06360475dd10f7fcf085f311eb38dfcb',
    'records': ['FMeshAnimSeq', 'FMeshAnimNotify', 'FLineageUnk4', 'AnalogTrack', 'MotionChunk'],
    'policy': 'UE123 licensee28 and30 share the reviewed Lineage sequence extension (licensee>=27) and uncompressed AnalogTrack layout; other versions remain rejected.',
}
TRACK_LAYOUT_RW14_DELIVERY_EVIDENCE = {
    'request': 'RW-14',
    'delivery': 'rea-deliveries/20261231-track-layout-rw14',
    'manifestSha256': 'c80a8f8cbc834a7a594aff52a91334ff133a47047383197b8ffb161d5ef9499f',
    'engineDllSha256': '4dd2f63c606df5671702911fa1f8ddcc4099bf2b98b81e8aa88eed47f5405b08',
    'serializers': ('UMeshAnimation::Serialize 0x106e6bf0 reads the movement array through 0x106e65c0; every MotionChunk is read by '
                    'MotionChunk << 0x103fbe80 and every track by AnalogTrack << 0x103fbce0, with no version branch at or below 0x103fbe80'),
    'skipPositions': ('0x106e65c0 reads an int32 end position before the compact chunk count and an int32 next position before each '
                      'MotionChunk only for package version 123 and later with licensee version 25 and later'),
    'skipPositionDecode': ('stores_motion_skip_positions applies that rule; it walks the same records as the earlier licensee version 27 '
                           'test because no E:/Lineage2-client animations package has licensee version 25 or 26, and those versions stay '
                           'refused by name as animation-licensee-unsupported because no claim covers their sequence records'),
    'records': ['MotionChunk', 'AnalogTrack'],
}
TRACK_LAYOUT_RW14_LICENSEE_31_EVIDENCE = {
    **TRACK_LAYOUT_RW14_DELIVERY_EVIDENCE,
    'claim': 'RW14-1',
    'claimDelivery': 'rea-deliveries/20261231-track-layout-rw14/q1.json',
    'claimSha256': 'a3eb4b9988a7264a1e294688f4ce18a032455e6a964a6b5064fd4a60e576b9be',
    'policy': ('UE123 licensee 31 uses the licensee 30 motion records: skip positions, then uncompressed AnalogTrack keys, '
               'and the sequence record takes the same path above licensee version 26 in 0x105e6500 and 0x105e6430'),
}
TRACK_LAYOUT_RW14_LICENSEE_0_EVIDENCE = {
    **TRACK_LAYOUT_RW14_DELIVERY_EVIDENCE,
    'claim': 'RW14-2',
    'claimDelivery': 'rea-deliveries/20261231-track-layout-rw14/q2.json',
    'claimSha256': '87d1a8d51453955ae8d197e851722058a86cfdb715c2d3058d5b7ae270595e0f',
    'policy': ('UE123 licensee 0 reads a compact chunk count, then every MotionChunk inline with no end or next positions; '
               'the sequence record ends at the rate, and all 16 improved_model_npc_01 sets end exactly at their export'),
}
REVIEWED_MOTION_LAYOUT_EVIDENCE_BY_VERSION = {
    (123, 28): UNMESH2_MOTION_LAYOUT_EVIDENCE,
    (123, 30): UNMESH2_MOTION_LAYOUT_EVIDENCE,
    (123, 31): TRACK_LAYOUT_RW14_LICENSEE_31_EVIDENCE,
    (123, 0): TRACK_LAYOUT_RW14_LICENSEE_0_EVIDENCE,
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
    'licenseeVersionManifestSha256': '0951f83117ae4c7165dc52abcc6f72bce287e13d7ea39a84e7730908cff44c02',
    'storingLicenseeVersions': ('FMeshAnimSeq << 0x105e6500 reads, after the rate, float +0x2c, float +0x30, float +0x34, object +0x38, '
                                'int +0x3c and int +0x40 for licensee version 26 and later, and the +0x44 extension (byte, 8-byte pairs, '
                                'nested pairs, two ints, 8-byte pairs) only for licensee version later than 26; licensee version 0 ends the record at the rate'),
    'licenseeVersion26': ('Refused by name as animation-licensee-unsupported:123/26: the claim gives no +0x44 layout for licensee version 26, '
                          'and no E:/Lineage2-client package has licensee version 26'),
    'absentValue': 'Licensee version 0 clips carry no value: constructor 0x106e5640 leaves +0x2c and +0x30 at 0, so the notify times apply',
}
ATTACK_EFF_FRAME_FIELDS = ('attackEffFrameStart', 'attackEffFrameEnd')
PLAIN_MOTION_RATE_ENDED_SEQUENCE_LICENSEE_VERSION = 0
LINEAGE_EXTENSION_MINIMUM_LICENSEE_VERSION = 27
MOTION_SKIP_POSITIONS_MINIMUM_PACKAGE_VERSION = 123
MOTION_SKIP_POSITIONS_MINIMUM_LICENSEE_VERSION = 25
MOTION_CHUNK_HEADER_BYTES = 24
