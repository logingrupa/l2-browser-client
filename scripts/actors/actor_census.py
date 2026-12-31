import sys
from pathlib import Path

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

import argparse
import hashlib
import json

from actors.actor_package_census import ActorPackageCensus, lock_skeletal_package_paths
from actors.actor_unit_inventory import ACTOR_UNIT_CENSUS_RELATIVE_PATH, character_units_and_rows, decoded_table_rows, npc_units_and_rows
from actors.item_unit_inventory import armorgrp_mtx_column_names, item_units_and_rows
from actors.skill_dispatch_candidates import read_skill_dispatch_candidates
from actors.skill_unit_inventory import skill_units_and_rows
from native_assets_lib.asset_manifest import reference_client_build
from native_catalog.table_layouts.armorgrp_table_layout import ARMORGRP_TABLE_LAYOUT
from native_catalog.table_layouts.chargrp_table_layout import CHARGRP_TABLE_LAYOUT
from native_catalog.table_layouts.etcitemgrp_table_layout import ETCITEMGRP_TABLE_LAYOUT
from native_catalog.table_layouts.mobskillanimgrp_table_layout import MOBSKILLANIMGRP_TABLE_LAYOUT
from native_catalog.table_layouts.npcgrp_table_layout import NPCGRP_TABLE_LAYOUT
from native_catalog.table_layouts.npcname_table_layout import NPCNAME_TABLE_LAYOUT
from native_catalog.table_layouts.skillgrp_table_layout import SKILLGRP_TABLE_LAYOUT
from native_catalog.table_layouts.skillsoundgrp_table_layout import SKILLSOUNDGRP_TABLE_LAYOUT
from native_catalog.table_layouts.weapongrp_table_layout import WEAPONGRP_TABLE_LAYOUT
from native_catalog.tables import decode_table
from native_store.canonical_json import canonical_json_bytes
from native_store.verified_file_writes import replace_file
from native_store.gap_rows import write_gap_rows
from native_store.lane_coverage_refresh import lane_coverage_refreshed_at_exit
from native_store.store_paths import refuse_reparse_points
from native_store.unit_ledger import run_at_below_normal_priority
from reference_client_guard import require_reference_client

REPOSITORY_ROOT = SCRIPTS_ROOT.parent
ACTOR_UNIT_CENSUS_PATH = REPOSITORY_ROOT / ACTOR_UNIT_CENSUS_RELATIVE_PATH
ACTOR_UNIT_CENSUS_SCHEMA_VERSION = 1
ACTOR_CENSUS_TABLE_LAYOUTS = (ARMORGRP_TABLE_LAYOUT, CHARGRP_TABLE_LAYOUT, ETCITEMGRP_TABLE_LAYOUT, MOBSKILLANIMGRP_TABLE_LAYOUT,
                              NPCGRP_TABLE_LAYOUT, NPCNAME_TABLE_LAYOUT, SKILLGRP_TABLE_LAYOUT, SKILLSOUNDGRP_TABLE_LAYOUT, WEAPONGRP_TABLE_LAYOUT)
ACTORS_LANE_NAME = 'actors'
CENSUS_GAP_ROW_STEP = 'census'
CENSUS_ENVELOPE_LIST_IDENTITIES = {'packages': 'path', 'tables': 'table', 'units': 'key'}


def decoded_table_census_row(table_name, decoded_table):
    return {'table': table_name, 'path': decoded_table['source'], 'sha256': decoded_table['sourceSha256'],
            'rowCount': len(decoded_table_rows(decoded_table))}


def actor_units_and_rows(tables, armor_mesh_columns, package_census, dispatch_candidates):
    units, rows = [], []
    for kind_units, kind_rows in (
            npc_units_and_rows(tables['npcgrp'], package_census),
            character_units_and_rows(tables['chargrp'], package_census),
            item_units_and_rows(tables['weapongrp'], tables['armorgrp'], armor_mesh_columns, tables['etcitemgrp'], package_census),
            skill_units_and_rows(tables['skillgrp'], tables['skillsoundgrp'], package_census, dispatch_candidates)):
        units.extend(kind_units)
        rows.extend(kind_rows)
    return sorted(units, key=lambda unit: unit['key']), rows


def build_actor_census(client_access, tables, armor_mesh_columns, dispatch_candidates):
    package_census = ActorPackageCensus(client_access, lock_skeletal_package_paths(client_access.lock))
    units, rows = actor_units_and_rows(tables, armor_mesh_columns, package_census, dispatch_candidates)
    census = {
        'schemaVersion': ACTOR_UNIT_CENSUS_SCHEMA_VERSION,
        'referenceTreeLockSha256': reference_client_build(client_access.lock)['referenceTreeLockSha256'],
        'tables': [decoded_table_census_row(table_name, tables[table_name]) for table_name in sorted(tables)],
        'packages': package_census.package_rows(),
        'units': units,
    }
    return census, rows


def decode_actor_tables(client_root):
    return {pin.name: decode_table(client_root, pin) for pin in ACTOR_CENSUS_TABLE_LAYOUTS}


def write_actor_census(census, path):
    refuse_reparse_points(path.parent)
    replace_file(path, canonical_json_bytes(census))


def first_differing_census_key(committed, recomputed):
    if not isinstance(committed, dict):
        return 'census'
    for field in sorted(set(committed) | set(recomputed)):
        committed_value, recomputed_value = committed.get(field), recomputed.get(field)
        if committed_value == recomputed_value:
            continue
        identity_field = CENSUS_ENVELOPE_LIST_IDENTITIES.get(field)
        if identity_field is None or not isinstance(committed_value, list):
            return field
        committed_by_identity = {record.get(identity_field): record for record in committed_value if isinstance(record, dict)}
        recomputed_by_identity = {record[identity_field]: record for record in recomputed_value}
        for identity in sorted(set(committed_by_identity) | set(recomputed_by_identity), key=str):
            if committed_by_identity.get(identity) != recomputed_by_identity.get(identity):
                return f'{field}:{identity}'
        return field
    return None


def read_committed_census(path):
    try:
        return json.loads(path.read_bytes().decode('utf-8'))
    except (FileNotFoundError, ValueError):
        return None


def check_committed_census(census, path):
    return first_differing_census_key(read_committed_census(path), census)


def census_summary(census, rows):
    return {'output': ACTOR_UNIT_CENSUS_RELATIVE_PATH, 'packages': len(census['packages']), 'units': len(census['units']),
            'rows': len(rows), 'censusSha256': hashlib.sha256(canonical_json_bytes(census)).hexdigest()}


def main(argv=None):
    parser = argparse.ArgumentParser(description='Census the actor packages and conversion units of the locked reference client tree.')
    parser.add_argument('--client', type=Path, required=True)
    parser.add_argument('--check', action='store_true')
    arguments = parser.parse_args(argv)
    try:
        client_access = require_reference_client(arguments.client)
        run_at_below_normal_priority()
        tables = decode_actor_tables(client_access.root)
        census, rows = build_actor_census(client_access, tables, armorgrp_mtx_column_names(tables['armorgrp']),
                                          read_skill_dispatch_candidates(REPOSITORY_ROOT)['document'])
        if arguments.check:
            differing_key = check_committed_census(census, ACTOR_UNIT_CENSUS_PATH)
            if differing_key is not None:
                print(f'Actor census differs from {ACTOR_UNIT_CENSUS_RELATIVE_PATH} at {differing_key}', file=sys.stderr)
                return 1
        else:
            with lane_coverage_refreshed_at_exit(REPOSITORY_ROOT, ACTORS_LANE_NAME):
                write_actor_census(census, ACTOR_UNIT_CENSUS_PATH)
                write_gap_rows(REPOSITORY_ROOT, ACTORS_LANE_NAME, CENSUS_GAP_ROW_STEP, rows)
    except (OSError, ValueError) as error:
        print(f'Actor census failed: {error}', file=sys.stderr)
        return 1
    print(json.dumps(census_summary(census, rows), indent=1))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
