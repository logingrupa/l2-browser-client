from pathlib import Path

REPOSITORY_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_INVENTORY_OUTPUT_PATH = REPOSITORY_ROOT / 'docs' / 'parts' / 'data' / 'dat-table-inventory.json'
EXPECTED_DAT_TABLE_COUNT = 40
UNKNOWN_RECORD_COUNT = 'unknown'
ELBERA_EVIDENCE_COUNT_SOURCE = 'docs/PORT_SCOPE.md section 2 (Elbera extract_gamedata.py)'
ELBERA_EVIDENCE_RECORD_COUNTS = {
    'npcgrp': 6519,
    'npcname-e': 6519,
    'itemname-e': 9238,
    'etcitemgrp': 6911,
    'weapongrp': 1313,
    'armorgrp': 1014,
    'skillgrp': 29812,
    'skillname-e': 29812,
    'sysstring-e': 2083,
    'systemmsg-e': 2083,
    'actionname-e': 102,
}
ROUTES = ('local-decoded', 'local-layout-only', 'elbera', 'none')
ROW_FIELDS = ('table', 'file', 'descriptorLayout', 'layout', 'route', 'recordCount', 'countSource', 'status')


class DatTableInventoryError(ValueError):
    pass


def validate_dat_table_inventory(inventory):
    rows = inventory['rows']
    if len(rows) != EXPECTED_DAT_TABLE_COUNT:
        raise DatTableInventoryError(f'inventory has {len(rows)} rows, expected {EXPECTED_DAT_TABLE_COUNT}')
    tables = [row['table'] for row in rows]
    if tables != sorted(tables) or len(set(tables)) != len(tables):
        raise DatTableInventoryError('inventory rows must be unique and sorted by table')
    for row in rows:
        if tuple(sorted(row)) != tuple(sorted(ROW_FIELDS)) or row['route'] not in ROUTES:
            raise DatTableInventoryError(f'inventory row {row.get("table")} has unexpected fields or route')
        count = row['recordCount']
        minimum_count = 0 if row['route'] == 'local-decoded' else 1
        if count == UNKNOWN_RECORD_COUNT:
            if row['countSource'] is not None:
                raise DatTableInventoryError(f'unknown count of {row["table"]} names a source')
        elif not isinstance(count, int) or isinstance(count, bool) or count < minimum_count or not row['countSource']:
            raise DatTableInventoryError(
                f'record count of {row["table"]} is not a sourced integer of at least {minimum_count} on route {row["route"]}')
    return inventory
