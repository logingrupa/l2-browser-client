from typing import NamedTuple

from actors.npc_requests import NPC_PROFILE_RECIPE_ID_PREFIX
from actors.npc_store_records import profile_record_npc_ids


class PackRecordChange(NamedTuple):
    written_packs: tuple
    superseded_pack_record_ids: frozenset
    superseded_single_record_ids: frozenset

    @property
    def added_record_ids(self):
        return frozenset(pack.pack_id for pack, _ in self.written_packs)

    @property
    def removed_record_ids(self):
        return self.superseded_pack_record_ids | self.superseded_single_record_ids


def pack_npc_ids(pack):
    return frozenset(row.npc_id for row in pack.rows)


def single_profile_record_ids(npc_ids):
    return frozenset(f'{NPC_PROFILE_RECIPE_ID_PREFIX}{npc_id}' for npc_id in npc_ids)


def stored_pack_npc_ids(store_root, plan_packs, pack_records):
    plan_packs_by_id = {pack.pack_id: pack for pack in plan_packs}
    return {record['id']: pack_npc_ids(plan_packs_by_id[record['id']]) if record['id'] in plan_packs_by_id
            else frozenset(profile_record_npc_ids(store_root, record)) for record in pack_records}


def merged_npc_id_components(npc_id_groups):
    components = []
    for group in npc_id_groups:
        overlapping = [component for component in components if component & group]
        components = [component for component in components if not component & group] + [frozenset(group).union(*overlapping)]
    return components


def resealed_npc_id_components(plan_packs, sealed_pack_ids, npc_ids_by_stored_pack_id):
    pending_npc_ids = frozenset().union(*(pack_npc_ids(pack) for pack in plan_packs if pack.pack_id not in sealed_pack_ids))
    components = merged_npc_id_components([pack_npc_ids(pack) for pack in plan_packs] + list(npc_ids_by_stored_pack_id.values()))
    return [component for component in components if component.isdisjoint(pending_npc_ids)]


def resealed_component_record_change(component, sealed_packs, npc_ids_by_stored_pack_id, bundle_npc_ids_of):
    written_packs = tuple((pack, receipt) for pack, receipt in sealed_packs if receipt['outputs'] and pack_npc_ids(pack) <= component)
    written_pack_ids = {pack.pack_id for pack, _ in written_packs}
    superseded_pack_record_ids = frozenset(record_id for record_id, npc_ids in npc_ids_by_stored_pack_id.items()
                                           if npc_ids <= component and record_id not in written_pack_ids)
    superseded_single_record_ids = frozenset().union(*(single_profile_record_ids(bundle_npc_ids_of(pack)) for pack, _ in written_packs))
    return PackRecordChange(written_packs, superseded_pack_record_ids, superseded_single_record_ids)


def record_count_change(record_ids, change):
    return len((record_ids - change.removed_record_ids) | change.added_record_ids) - len(record_ids)


def pack_record_changes_within_capacity(record_ids, changes, capacity):
    record_ids, accepted_changes = frozenset(record_ids), []
    for change in sorted(changes, key=lambda change: record_count_change(record_ids, change)):
        count_change = record_count_change(record_ids, change)
        if count_change > 0 and len(record_ids) + count_change > capacity:
            continue
        record_ids = (record_ids - change.removed_record_ids) | change.added_record_ids
        accepted_changes.append(change)
    return accepted_changes
