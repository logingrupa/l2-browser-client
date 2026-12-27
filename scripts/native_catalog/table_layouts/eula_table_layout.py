from native_catalog.table_format_pins import ENGINE_LIBRARY_EVIDENCE, TableLayoutPin

EULA_TABLE_LAYOUT = TableLayoutPin('eula', 'recipes/data/table-layouts/eula.xml',
    '2cc418aec47184d137c93a4acf8fba2c61fa6b84231462e67e07e461cfc97e22',
    client_layout_evidence={
        **ENGINE_LIBRARY_EVIDENCE,
        'reader': 'FL2Eula::Serialize at 0x10445ff0 makes three Core.dll operator<<(FArchive&, FString&) calls, on this+0x0, +0xC and +0x18',
        'loader': 'FL2GameData::EulaLoad at 0x1044fe20 runs CheckSafePackage (0x10448d10), then FL2Eula::Serialize once on this+0x7cb94; it reads no count',
        'fieldNames': 'the EulaLoad text branch maps eula, eulatestserver and eulachinaspecialmessage to this+0x7cb94, +0x7cba0 and +0x7cbac',
        'writer': 'FL2GameData::EulaSave at 0x10450360 calls FL2Eula::Serialize, then MakeSafePackage (0x10448c90) writes the FString SafePackage',
    })
