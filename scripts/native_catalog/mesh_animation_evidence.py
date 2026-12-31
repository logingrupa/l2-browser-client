ANIMATION_LAYOUT_EVIDENCE = {
    'revision': 'a0bfb468d42be831b126632fd8a0ae6b3614f981',
    'file': 'Unreal/UnrealMesh/UnMesh2.h',
    'sha256': '8557058200be31a6bd133e0a9bbd912b06360475dd10f7fcf085f311eb38dfcb',
    'records': ['FMeshAnimSeq', 'FMeshAnimNotify', 'FLineageUnk4', 'AnalogTrack', 'MotionChunk'],
    'policy': ('Sequence records decode for UE123 licensee version 0 (ending at the rate) and licensee version 27 and later '
               '(with the Lineage extension); every other licensee version is refused as animation-licensee-unsupported:<version>/<licensee>. '
               'Motion tracks are served only for UE123 licensee 28 and 30, whose uncompressed AnalogTrack layout behind skip offsets is reviewed; '
               'every other version is refused as the named gap animation-track-layout-unported:<version>/<licensee>.'),
    'licenseeVersionZeroMotionWalk': ('No REA source. Licensee version 0 movement data is read as consecutive MotionChunk records, '
                                      'each a 24-byte header then the AnalogTrack body, with no file position before the movement data '
                                      'and no per-chunk skip offset. It is accepted only as structural evidence that the decoder enforces '
                                      'for every set: the sequence count equals the chunk count and the records consume the export exactly. '
                                      'On E:/Lineage2-client all 16 improved_model_npc_01 sets (230 sequences) pass both checks.'),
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
REVIEWED_MOTION_LAYOUT_VERSIONS = ((123, 28), (123, 30))
PLAIN_MOTION_RATE_ENDED_SEQUENCE_LICENSEE_VERSION = 0
LINEAGE_EXTENSION_MINIMUM_LICENSEE_VERSION = 27
MOTION_CHUNK_HEADER_BYTES = 24
