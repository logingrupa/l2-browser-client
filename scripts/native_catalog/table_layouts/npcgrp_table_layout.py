from native_catalog.table_format_pins import ENGINE_LIBRARY_EVIDENCE, TableLayoutPin

NPCGRP_TABLE_LAYOUT = TableLayoutPin('npcgrp', 'recipes/data/table-layouts/npcgrp.xml',
    '44c8f82226f7b68ba4e018e450da29d58e76b75b244d7cc33e9df9596296609e',
    record_identifier_fields=('npc', 'npc_id'),
    client_layout_evidence={
        **ENGINE_LIBRARY_EVIDENCE,
        'reader': 'FL2NpcData::Serialize at 0x104654f0 reads the +0xc4 name and +0xc8 INT, then three floats into this+0xcc, +0xd0 and +0xd4 '
                  '(0x10465755, 0x10465762, 0x1046576f), then INTs +0xd8 and +0xdc; this order walks all 6519 rows to the SafePackage trailer',
        'loader': 'FL2GameData::NpcDataLoad at 0x1047c230 opens Npcgrp.dat (0x1089a21c, pushed at 0x1047c272) and for every row calls '
                  '0x1047c37d -> 0x10309e0d (jmp) -> FL2NpcData::Serialize 0x104654f0',
        'fieldNames': 'the text path stores sound_radius (0x1089c514) to +0xcc at 0x1047c88d, sound_vol (0x1089b62c) to +0xd0 at 0x1047c8a4 '
                      'and sound_random (0x1089c4f4) to +0xd4 at 0x1047c8bb',
        'consumers': 'GetAttackItemSound 0x1061ec50 NPC branch 0x1061edaf returns +0xcc as the radius (0x1061ee14) and +0xd0 as the volume '
                     '(0x1061ee1f); the damage getter 0x1061f9a0 plays when appRand()%100 <= +0xd4 (0x1061fa0f)',
        'derivedFrom': {
            'file': 'dats/npcgrp.xml',
            'sha256': 'bdb22cce0fb2e9e2abc29714ba425280dba032e51f87ceeccf2c8110e4af9f79',
            'change': 'the Interlude block only, with its first two sound floats named sound_radius then sound_vol where the third-party schema '
                      'names them sound_vol then sound_radius',
        },
    })
