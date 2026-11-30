import argparse
from collections import Counter
import json
import re
from pathlib import Path

from actors.actor_sound_bindings import (ACTOR_SOUND_BUNDLE_ID_PREFIX, ACTOR_SOUND_STEP, NPC_NAMES_NO_SOUND_REASON,
                                         SKILL_SOUND_ROW_NAMES_NO_SOUND_REASON, SKILL_SOUND_TABLE_NAME, actor_sound_bundle_id,
                                         actor_sound_reference_counts, skill_sound_row_actor_row, skill_sound_row_key)
from actors.actor_sound_conversion import (ACTOR_SOUND_GAP_ROWS_RELATIVE_PATH, ActorSoundConversionRun, GapOnlyBundle, bundle_store_state,
                                           combat_audio_manifest_outputs)
from actors.actor_unit_inventory import decoded_string_values
from actors.character_census_identity import CHARACTER_CENSUS_RELATIVE_PATH, CHARACTER_CENSUS_SCHEMA_VERSION, GAP_STATUS, PENDING_STATUS
from actors.combat_role_routes import (COMBAT_ROLE_ROUTE_PROOF, bind_combat_role_routes, combat_route_config_manifest)
from native_store.catalog_record_replacement import catalog_with_records_replaced, catalog_without_records
from actors.skill_sound_row_join import (ROW_ORDINAL_FIELD, same_identity_skill_sound_rows, skill_sound_row_identical_pair_reason,
                                         skill_sound_row_identity_match, skill_sound_row_ordinals_by_identity)
from actors.skill_unit_inventory import SKILL_SOUND_ROW_UNIT_KIND
from native_assets_lib.footstep_config import decode_config
from native_assets_lib.gltf import json_bytes
from native_assets_lib.sha256_identity import sha256_hex_digest
from native_store.canonical_json import canonical_json_bytes
from native_store.catalog_writer import read_pinned_file, read_store_catalog, require_file_pin, write_store
from native_store.verified_file_writes import replace_file
from native_store.gap_rows import gap_reason_list_versions, load_gap_reason_patterns, sorted_gap_rows, validate_gap_row
from reference_client_guard import ReferenceClientLockError

ACTOR_SOUND_CENSUS_RELATIVE_PATH = 'docs/parts/audio/actor-sound-census.json'
CHARACTER_CENSUS_ABSENT_REASON = 'character-census-absent'
CHARACTER_PROFILE_PENDING_REASON = 'character-profile-pending'
CHARACTER_SOUND_BUNDLE_NOT_BUILT_REASON = 'character-sound-bundle-not-built'
ALAUDIO_CONFIG_RELATIVE_PATH = 'system/ALAudio.int'
ROUTE_CENSUS_TABLES = ('chargrp', 'npcgrp', 'armorgrp', 'weapongrp', 'skillsoundgrp')
CONFIG_SECTION_HEADER = re.compile(r'^\[(?P<section>[A-Za-z_][A-Za-z_0-9]*)\]$')
CONFIG_ASSIGNMENT = re.compile(r'^\s*(?P<key>[A-Za-z_][A-Za-z_0-9]*)\s*=')
BUNDLE_KIND_ORDER = ('npc', SKILL_SOUND_ROW_UNIT_KIND)
ACTOR_SOUND_KEY = re.compile(rf'^(?:npc:[0-9]{{1,9}}|{SKILL_SOUND_ROW_UNIT_KIND}:[0-9]{{1,5}})$')


class CombatAudioCapacityExceededError(ValueError):
    pass


def npc_profile_rows(store_root, catalog):
    profiles = {}
    for record in catalog.get('npcProfiles', []):
        payload = read_pinned_file(store_root, require_file_pin(record, 'manifest', 'manifestSha256', 'manifestBytes',
                                                                f'npc profile manifest of {record["id"]}'))
        for profile in json.loads(payload)['profiles']:
            profiles[f'npc:{profile["npcId"]}'] = profile
    return profiles


def npc_actor_row(profile):
    return {'table': 'npcgrp', 'kind': 'actor', 'label': f'{profile["name"]} (npcgrp npc_id {profile["npcId"]})',
            'catalogId': profile['modelCatalogId'], 'sourceObject': profile['mesh'], 'match': [{'pointer': '/npc_id', 'value': profile['npcId']}]}


def character_census_skipped_reason(census_row):
    if census_row['profile'] == GAP_STATUS:
        return next(gap['reason'] for gap in census_row['gaps'] if gap['field'] == 'profile')
    if census_row['profile'] == PENDING_STATUS:
        return CHARACTER_PROFILE_PENDING_REASON
    return CHARACTER_SOUND_BUNDLE_NOT_BUILT_REASON


def skipped_character_bundles(project_root):
    census_path = Path(project_root) / CHARACTER_CENSUS_RELATIVE_PATH
    if not census_path.is_file():
        return {'count': 0, 'skippedReason': CHARACTER_CENSUS_ABSENT_REASON, 'skippedByReason': {}}
    census = json.loads(census_path.read_bytes())
    if not (isinstance(census, dict) and census.get('schemaVersion') == CHARACTER_CENSUS_SCHEMA_VERSION and isinstance(census.get('rows'), list)):
        raise ValueError(f'{CHARACTER_CENSUS_RELATIVE_PATH} is not a character census v{CHARACTER_CENSUS_SCHEMA_VERSION} with rows')
    skipped = Counter(character_census_skipped_reason(row) for row in census['rows'] if not row['padding'])
    return {'count': 0, 'skippedReason': None, 'skippedByReason': dict(sorted(skipped.items()))}


def bundle_sort_key(bundle_key):
    kind, rest = bundle_key.split(':', 1)
    return BUNDLE_KIND_ORDER.index(kind), [int(part) for part in rest.split(':')]


def combat_audio_capacity(bundle_keys):
    return max(1, len(bundle_keys))


def gone_combat_audio_record_ids(catalog, bundle_keys):
    produced_ids = {actor_sound_bundle_id(bundle_key) for bundle_key in bundle_keys}
    return {record['id'] for record in catalog.get('combatAudio', [])
            if record['id'].startswith(ACTOR_SOUND_BUNDLE_ID_PREFIX) and record['id'] not in produced_ids}


def require_combat_audio_capacity(store_root, bundle_keys, written_ids, silent_ids):
    catalog, _ = read_store_catalog(store_root)
    removed_ids = gone_combat_audio_record_ids(catalog, bundle_keys) | silent_ids
    kept_ids = {record['id'] for record in catalog.get('combatAudio', [])} - removed_ids
    planned_record_count, capacity = len(kept_ids | written_ids), combat_audio_capacity(bundle_keys)
    if planned_record_count > capacity:
        raise CombatAudioCapacityExceededError(
            f'the actor-sounds run would leave {planned_record_count} combatAudio records ({len(kept_ids)} kept, {len(written_ids - kept_ids)} '
            f'written, {len(removed_ids)} removed because their keys are gone or silent) over the capacity {capacity} of the current bundle keys; '
            f'nothing was converted')


def write_bundle_catalog_records(store_root, converted_states, skipped_sealed_states, bundle_keys):
    catalog, before = read_store_catalog(store_root)
    catalog_records_by_id = {record.get('id'): record for record in catalog.get('combatAudio', [])}
    replaced_records = [state.combat_audio_record for state in converted_states.values() if state.combat_audio_record is not None]
    replaced_records += [state.combat_audio_record for state in skipped_sealed_states.values() if state.combat_audio_record is not None
                         and catalog_records_by_id.get(state.combat_audio_record['id']) != state.combat_audio_record]
    removed_ids = {actor_sound_bundle_id(bundle_key) for bundle_key, state in converted_states.items() if state.combat_audio_record is None}
    removed_ids |= {actor_sound_bundle_id(bundle_key) for bundle_key, state in skipped_sealed_states.items()
                    if state.combat_audio_record is None and actor_sound_bundle_id(bundle_key) in catalog_records_by_id}
    gone_ids = gone_combat_audio_record_ids(catalog, bundle_keys)
    removed_ids |= gone_ids
    synchronized_catalog = catalog_with_records_replaced(catalog_without_records(catalog, 'combatAudio', removed_ids), 'combatAudio',
                                                         replaced_records, combat_audio_capacity(bundle_keys))
    if replaced_records:
        synchronized_catalog['combatAudio'] = sorted(synchronized_catalog['combatAudio'], key=lambda record: record['id'])
    if replaced_records or synchronized_catalog != catalog:
        write_store(store_root, {}, before, json_bytes(synchronized_catalog))
    return gone_ids


def write_bundle_gap_rows(lane_folder, lane_name, converted_states, skipped_sealed_states):
    path = lane_folder / ACTOR_SOUND_GAP_ROWS_RELATIVE_PATH
    file_rows = json.loads(path.read_bytes())['rows'] if path.is_file() else []
    file_rows_by_key = {}
    for row in file_rows:
        file_rows_by_key.setdefault(row['key'], []).append(row)
    restored_states = {bundle_key: state for bundle_key, state in skipped_sealed_states.items()
                       if file_rows_by_key.get(bundle_key, []) != state.gap_rows}
    written_states = {**converted_states, **restored_states}
    if not written_states:
        return
    merged_rows = [row for row in file_rows if row['key'] not in written_states]
    merged_rows += [row for state in written_states.values() for row in state.gap_rows]
    reason_patterns = load_gap_reason_patterns()
    for row in merged_rows:
        validate_gap_row(row, reason_patterns)
    document = {'schemaVersion': 1, 'lane': lane_name, 'step': ACTOR_SOUND_STEP, 'reasonListVersions': gap_reason_list_versions(),
                'rows': sorted_gap_rows(merged_rows)}
    replace_file(path, canonical_json_bytes(document))


def skill_sound_row_gap_only_reason(sound_row, same_identity_rows):
    if not any(string for value in sound_row.values() for string in decoded_string_values(value)):
        return SKILL_SOUND_ROW_NAMES_NO_SOUND_REASON
    return skill_sound_row_identical_pair_reason(sound_row, same_identity_rows)


class ActorSoundBundles:
    def __init__(self, project_root, store_root, skill_sound_rows):
        catalog, _ = read_store_catalog(store_root)
        self.npc_profiles = npc_profile_rows(store_root, catalog)
        self.skill_sound_rows = skill_sound_rows
        self.skill_sound_row_ordinals = {skill_sound_row_key(row_ordinal): row_ordinal for row_ordinal in range(len(skill_sound_rows))}
        self.skill_sound_row_ordinals_by_identity = skill_sound_row_ordinals_by_identity(skill_sound_rows)
        self.skipped_characters = skipped_character_bundles(project_root)
        self.keys = sorted([*self.npc_profiles, *self.skill_sound_row_ordinals], key=bundle_sort_key)

    def skill_sound_row_ordinal(self, bundle_key):
        if bundle_key not in self.skill_sound_row_ordinals:
            raise ValueError(f'{bundle_key} is neither an NPC of the actors lane catalog nor a decoded {SKILL_SOUND_TABLE_NAME} row')
        return self.skill_sound_row_ordinals[bundle_key]

    def same_identity_skill_sound_rows(self, row_ordinal):
        return same_identity_skill_sound_rows(self.skill_sound_rows, self.skill_sound_row_ordinals_by_identity, row_ordinal)

    def actor_rows(self, run, bundle_key):
        if bundle_key in self.npc_profiles:
            return [npc_actor_row(self.npc_profiles[bundle_key])]
        row_ordinal = self.skill_sound_row_ordinal(bundle_key)
        return [skill_sound_row_actor_row(row_ordinal, self.skill_sound_rows[row_ordinal], self.same_identity_skill_sound_rows(row_ordinal))]

    def gap_only_bundle(self, run, bundle_key):
        if bundle_key in self.npc_profiles:
            actor_row = npc_actor_row(self.npc_profiles[bundle_key])
            if not run.names_no_sound(actor_row):
                return None
            return GapOnlyBundle(bundle_key, NPC_NAMES_NO_SOUND_REASON, run.table(actor_row['table'])['identity'],
                                 {'npcMatch': actor_row['match']})
        row_ordinal = self.skill_sound_row_ordinal(bundle_key)
        sound_row = self.skill_sound_rows[row_ordinal]
        reason = skill_sound_row_gap_only_reason(sound_row, self.same_identity_skill_sound_rows(row_ordinal))
        if reason is None:
            return None
        return GapOnlyBundle(bundle_key, reason, run.table(SKILL_SOUND_TABLE_NAME)['identity'],
                             {'skillSoundRow': {ROW_ORDINAL_FIELD: row_ordinal, 'match': skill_sound_row_identity_match(sound_row)}})

    def sealed_store_state(self, run, bundle_key):
        gap_only_bundle = self.gap_only_bundle(run, bundle_key)
        if gap_only_bundle is not None:
            receipt = run.sealed_gap_only_bundle_receipt(gap_only_bundle)
        else:
            receipt = run.sealed_bundle_receipt(bundle_key, self.actor_rows(run, bundle_key))
        return None if receipt is None else bundle_store_state(bundle_key, receipt)

    def convert(self, run, bundle_key):
        gap_only_bundle = self.gap_only_bundle(run, bundle_key)
        if gap_only_bundle is not None:
            return run.convert_gap_only_bundle(gap_only_bundle)
        return run.convert_bundle(bundle_key, self.actor_rows(run, bundle_key))

    def require_capacity(self, run, planned_keys, skipped_sealed_states):
        silent_keys = {bundle_key for bundle_key in planned_keys if self.gap_only_bundle(run, bundle_key) is not None}
        written_ids = {actor_sound_bundle_id(bundle_key) for bundle_key in planned_keys if bundle_key not in silent_keys}
        written_ids |= {state.combat_audio_record['id'] for state in skipped_sealed_states.values() if state.combat_audio_record is not None}
        silent_keys |= {bundle_key for bundle_key, state in skipped_sealed_states.items() if state.combat_audio_record is None}
        require_combat_audio_capacity(run.store_root, self.keys, written_ids, {actor_sound_bundle_id(bundle_key) for bundle_key in silent_keys})

    def synchronize_store(self, run, converted_states, skipped_sealed_states):
        gone_record_ids = write_bundle_catalog_records(run.store_root, converted_states, skipped_sealed_states, self.keys)
        write_bundle_gap_rows(run.lane_folder, run.bundle_ledger.lane_name, converted_states, skipped_sealed_states)
        return gone_record_ids


def planned_actor_sound_slice(run, bundles, limit):
    planned_keys, skipped_sealed_states = [], {}
    for bundle_key in bundles.keys:
        if len(planned_keys) == limit:
            break
        sealed_state = bundles.sealed_store_state(run, bundle_key)
        if sealed_state is None:
            planned_keys.append(bundle_key)
        else:
            skipped_sealed_states[bundle_key] = sealed_state
    return planned_keys, skipped_sealed_states


def run_actor_sound_slice(run, bundles, limit, preflight):
    planned_keys, skipped_sealed_states = planned_actor_sound_slice(run, bundles, limit)
    bundles.require_capacity(run, planned_keys, skipped_sealed_states)
    outcomes, converted_states = [], {}
    try:
        for bundle_key in planned_keys:
            preflight()
            outcome, converted_states[bundle_key] = bundles.convert(run, bundle_key)
            outcomes.append(outcome)
    finally:
        gone_record_ids = bundles.synchronize_store(run, converted_states, skipped_sealed_states)
    return outcomes, gone_record_ids


def decoded_config_keys(decoded):
    keys, section = [], None
    for raw in decoded.decode('ascii', errors='strict').splitlines():
        header = CONFIG_SECTION_HEADER.fullmatch(raw.strip())
        if header:
            section = header['section']
            continue
        assignment = CONFIG_ASSIGNMENT.match(raw)
        if section is not None and assignment and not raw.lstrip().startswith(';'):
            keys.append(f'{section}.{assignment["key"]}')
    return keys


def config_routes(run):
    try:
        path = run.client_access.require_equal_file(ALAUDIO_CONFIG_RELATIVE_PATH)
    except ReferenceClientLockError as error:
        return {'routes': {}, 'unresolved': {role: {'reason': f'combat-role-route-unresolved:alaudio/{role}', 'detail': str(error)}
                                             for role in ('critical', 'soulshot')}}
    original = path.read_bytes()
    decoded, _ = decode_config(original)
    return bind_combat_role_routes(combat_route_config_manifest(sha256_hex_digest(original), decoded_config_keys(decoded)), run.route_proof,
                                   run.route_recipe)


def bound_route_census_entry(route):
    if isinstance(route, list):
        return {'status': 'bound', 'members': [{'member': record['member'], 'fieldOrdinal': record['fieldOrdinal'], 'fieldName': record['fieldName']}
                                               for record in route], 'reason': None, 'anchors': route[0]['routeProof']['anchors']}
    return {'status': 'bound', 'fieldOrdinal': route['fieldOrdinal'], 'fieldName': route['fieldName'], 'reason': None,
            'anchors': route['routeProof']['anchors']}


def route_census_entries(binding):
    entries = {role: bound_route_census_entry(route) for role, route in binding['routes'].items()}
    entries.update({role: {'status': 'unresolved', 'fieldOrdinal': None, 'fieldName': None, 'reason': entry['reason'], 'detail': entry['detail']}
                    for role, entry in binding['unresolved'].items()})
    return entries


def summed_counts(counts):
    total = {'exactIdentity': 0, 'uniquePackageLeafCandidate': 0, 'unresolved': 0, 'empty': 0}
    for count in counts:
        for name in total:
            total[name] += count[name]
    return total


def caster_indexed_census_entries(binding):
    return {role: [{key: record[key] for key in ('meshType', 'meshClass', 'fieldOrdinal', 'fieldName')} for record in records]
            for role, records in binding['casterIndexedRoutes'].items()}


def actor_sound_census(run, bundles):
    bindings = {table: run.routes(table) for table in ROUTE_CENSUS_TABLES}
    routes = {table: route_census_entries(binding) for table, binding in bindings.items()}
    routes['alaudio'] = route_census_entries(config_routes(run))
    per_table, sealed = {}, []
    for receipt in run.bundle_ledger.sealed_receipts():
        sealed.append(receipt['unitKey'])
        manifests = combat_audio_manifest_outputs(receipt)
        manifest = json.loads(run.bundle_ledger.lane_output_path(manifests[0]['path']).read_bytes()) if manifests else None
        for table in sorted({row['table'] for row in receipt['config']['actorRows']}):
            per_table.setdefault(table, []).append(actor_sound_reference_counts(
                {'selections': [row for row in manifest['selections'] if row['table'] == table]} if manifest else None))
    return {'schemaVersion': 1, 'routeProof': {'path': COMBAT_ROLE_ROUTE_PROOF['path'],
                                               'sha256': run.route_proof['sha256'] if run.route_proof else None},
            'routeRecipe': {'path': run.route_recipe['path'], 'sha256': run.route_recipe['sha256']},
            'routes': routes,
            'casterIndexedRoutes': {table: caster_indexed_census_entries(binding) for table, binding in bindings.items()
                                    if 'casterIndexedRoutes' in binding},
            'unroutedFields': {table: binding['unroutedFields'] for table, binding in bindings.items() if 'unroutedFields' in binding},
            'bundles': {'npc': len(bundles.npc_profiles), 'skillSoundRow': len(bundles.skill_sound_row_ordinals),
                        'character': bundles.skipped_characters},
            'references': summed_counts(count for counts in per_table.values() for count in counts),
            'perTable': {table: summed_counts(counts) for table, counts in sorted(per_table.items())},
            'sealedBundles': sorted(sealed, key=bundle_sort_key)}


def write_actor_sound_census(run, bundles):
    census = actor_sound_census(run, bundles)
    path = Path(run.project_root) / ACTOR_SOUND_CENSUS_RELATIVE_PATH
    path.parent.mkdir(parents=True, exist_ok=True)
    replace_file(path, canonical_json_bytes(census))
    return census


def actor_sound_key_argument(text):
    if not ACTOR_SOUND_KEY.fullmatch(text):
        raise argparse.ArgumentTypeError(f'--actor-sounds must be an actor bundle key matching {ACTOR_SOUND_KEY.pattern}: {text!r}')
    return text


def printed_actor_sound_outcome(outcome):
    return {key: outcome[key] for key in ('key', 'step', 'status', 'reason', 'cacheHit', 'bundleId', 'references')}


def actor_sound_run_summary(census, gone_record_ids):
    return {'sealedBundles': len(census['sealedBundles']), 'references': census['references'], 'census': ACTOR_SOUND_CENSUS_RELATIVE_PATH,
            'removedGoneCombatAudioRecords': sorted(gone_record_ids)}


def run_actor_sound_conversion(project_root, client_access, converter, store_root, work_root, decode_table, bundle_key, limit, preflight):
    run = ActorSoundConversionRun(project_root, client_access, converter, store_root, work_root, decode_table)
    bundles = ActorSoundBundles(project_root, store_root, run.table(SKILL_SOUND_TABLE_NAME)['rows'])
    if bundle_key is None:
        outcomes, gone_record_ids = run_actor_sound_slice(run, bundles, limit, preflight)
    else:
        bundles.require_capacity(run, [bundle_key], {})
        outcome, store_state = bundles.convert(run, bundle_key)
        gone_record_ids = bundles.synchronize_store(run, {bundle_key: store_state}, {})
        outcomes = [outcome]
    for outcome in outcomes:
        print(json.dumps(printed_actor_sound_outcome(outcome), sort_keys=True), flush=True)
    census = write_actor_sound_census(run, bundles)
    print(json.dumps(actor_sound_run_summary(census, gone_record_ids), sort_keys=True), flush=True)
    return outcomes
