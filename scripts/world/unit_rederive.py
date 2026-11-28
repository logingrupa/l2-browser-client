from native_store.store_paths import require_lane_write_outside_real_lane_stores
from native_store.unit_ledger import SEAL_RECORD_NAME, UnitLedgerError


def remove_unit_seal(ledger, unit_key):
    seal_path = require_lane_write_outside_real_lane_stores(ledger.unit_step_directory(unit_key)) / SEAL_RECORD_NAME
    if not seal_path.is_file():
        raise UnitLedgerError(f'unit {unit_key} step {ledger.step} has no seal to remove: {seal_path}')
    seal_path.unlink()
    return seal_path
