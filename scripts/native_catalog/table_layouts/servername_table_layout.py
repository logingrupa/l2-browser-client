from native_catalog.table_format_pins import ENGINE_LIBRARY_EVIDENCE, TableLayoutPin

SERVERNAME_TABLE_LAYOUT = TableLayoutPin('servername', 'recipes/data/table-layouts/servername.xml',
    '1ecd0a743eec236aaf853f0af40f993b2b2d612a5b23c429504784df5c29fe84',
    in_use_slots={'countField': 'data', 'records': 'server_name', 'slotField': 'id', 'inUseField': 'tag_?'},
    client_layout_evidence={
        **ENGINE_LIBRARY_EVIDENCE,
        'slotCount': 200,
        'saver': 'FL2GameData::ServerNameSave at 0x10454a10 writes the count of slots 0..0xc7 whose FL2ServerName in-use INT at this+0x67708 (stride 28) is set, then a UINT slot id and an FL2ServerName for every slot 0..0xc7 whose SystemMsg in-use INT at this+0x240e8 (stride 0x5c) is set; systemmsg-e sets it for ids 0..199, so all 200 slots are written',
        'loader': 'FL2GameData::ServerNameLoad at 0x10454410 reads the UINT count, then that many UINT slot ids each followed by an FL2ServerName into slot[id]; the client loads only the first count records',
        'recordSerializer': 'FL2ServerName::Serialize at 0x10446b60 reads the in-use INT and two Core.dll FStrings into a 28-byte slot',
        'slotTable': 'FL2GameData::ServerNameClear at 0x10447b50 walks 0xc8 slots of stride 0x1c; FL2SystemMsg::Serialize at 0x10446a20 reads the SystemMsg in-use INT first',
    })
