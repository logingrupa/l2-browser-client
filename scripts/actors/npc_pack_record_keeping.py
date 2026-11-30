from actors.npc_store_records import profile_record_npc_ids


def pack_npc_ids(pack):
    return frozenset(row.npc_id for row in pack.rows)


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


def resealed_npc_ids(plan_packs, sealed_pack_ids, npc_ids_by_stored_pack_id):
    pending_npc_ids = frozenset().union(*(pack_npc_ids(pack) for pack in plan_packs if pack.pack_id not in sealed_pack_ids))
    components = merged_npc_id_components([pack_npc_ids(pack) for pack in plan_packs] + list(npc_ids_by_stored_pack_id.values()))
    return frozenset().union(*(component for component in components if component.isdisjoint(pending_npc_ids)))
