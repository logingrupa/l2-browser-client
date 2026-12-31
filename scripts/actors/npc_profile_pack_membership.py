from bisect import bisect_left
import hashlib
from typing import NamedTuple

from actors.effect_bundle_packing import ClassClosurePack
from actors.npc_requests import NpcBatchError

NPC_PROFILE_PACK_MESH_PACKAGE_HASH_DOMAIN = b'interlude:npc-profile-pack-mesh-package:'
NPC_PROFILE_PACK_CLASS_HASH_DOMAIN = b'interlude:npc-profile-pack-class:'
POSITION_HASH_BYTE_COUNT = 4
NPC_ID_BIT_COUNT = 32
NPC_ID_LIMIT = 1 << NPC_ID_BIT_COUNT
CLASS_HASH_SHIFT = NPC_ID_BIT_COUNT
MESH_PACKAGE_HASH_SHIFT = CLASS_HASH_SHIFT + 8 * POSITION_HASH_BYTE_COUNT
PACK_POSITION_SPACE_END = 1 << (MESH_PACKAGE_HASH_SHIFT + 8 * POSITION_HASH_BYTE_COUNT)


class NpcProfilePackMembership(NamedTuple):
    packs: tuple
    over_limit_items: tuple
    over_manifest_byte_cap_items: tuple


def domain_name_hash(domain, name):
    return int.from_bytes(hashlib.sha256(domain + name.casefold().encode('utf-8')).digest()[:POSITION_HASH_BYTE_COUNT], 'big')


def npc_profile_pack_class_hash(class_name):
    return domain_name_hash(NPC_PROFILE_PACK_CLASS_HASH_DOMAIN, class_name)


def npc_profile_pack_mesh_package_hash(mesh_name):
    return domain_name_hash(NPC_PROFILE_PACK_MESH_PACKAGE_HASH_DOMAIN, mesh_name.split('.', 1)[0])


def npc_profile_pack_position(npc_id, mesh_name, class_name):
    return ((npc_profile_pack_mesh_package_hash(mesh_name) << MESH_PACKAGE_HASH_SHIFT) | (npc_profile_pack_class_hash(class_name) << CLASS_HASH_SHIFT)
            | npc_id)


def require_positionable_rows(rows):
    seen_npc_ids = set()
    for row in rows:
        if type(row.npc_id) is not int or not 0 <= row.npc_id < NPC_ID_LIMIT:
            raise NpcBatchError(f'npc id {row.npc_id!r} must be an integer from 0 to 2**32 - 1 to take an NPC profile pack position')
        for field in ('mesh_name', 'class_name'):
            value = row.npcgrp_row[field]
            if type(value) is not str or not value.split('.', 1)[0]:
                raise NpcBatchError(f'npc {row.npc_id} needs a non-empty npcgrp {field} to take an NPC profile pack position: {value!r}')
        if row.npc_id in seen_npc_ids:
            raise NpcBatchError(f'npc {row.npc_id} is planned twice for NPC profile packs')
        seen_npc_ids.add(row.npc_id)


def npc_profile_pack_membership(rows, closure_of, maximum_closure_size, maximum_profiles_per_pack, manifest_fits):
    if not all(type(limit) is int and limit >= 1 for limit in (maximum_closure_size, maximum_profiles_per_pack)):
        raise ValueError(f'pack limits must be positive integers: {maximum_closure_size!r}, {maximum_profiles_per_pack!r}')
    closures_by_row = [(row, frozenset(closure_of(row))) for row in rows]
    over_limit_rows = sorted((row for row, closure in closures_by_row if len(closure) >= maximum_closure_size), key=lambda row: row.npc_id)
    packable = [(row, closure) for row, closure in closures_by_row if len(closure) < maximum_closure_size]
    require_positionable_rows([row for row, _ in packable])
    positioned = sorted(((npc_profile_pack_position(row.npc_id, row.npcgrp_row['mesh_name'], row.npcgrp_row['class_name']), row, closure)
                         for row, closure in packable),
                        key=lambda positioned_row: positioned_row[0])
    positions = [position for position, _, _ in positioned]
    packs, over_manifest_byte_cap_rows = [], []

    def emit_fit_interval_or_bisect(interval_start, interval_end, first_index, end_index):
        if first_index == end_index:
            return
        interval_rows = [(row, closure) for _, row, closure in positioned[first_index:end_index]]
        if len(interval_rows) <= maximum_profiles_per_pack:
            interval_closure = frozenset().union(*(closure for _, closure in interval_rows))
            pack_rows = tuple(sorted((row for row, _ in interval_rows), key=lambda row: row.npc_id))
            if len(interval_closure) < maximum_closure_size and manifest_fits(pack_rows):
                packs.append(ClassClosurePack(pack_rows, tuple(sorted(interval_closure))))
                return
            if len(pack_rows) == 1:
                over_manifest_byte_cap_rows.append(pack_rows[0])
                return
        midpoint = (interval_start + interval_end) // 2
        midpoint_index = bisect_left(positions, midpoint, first_index, end_index)
        emit_fit_interval_or_bisect(interval_start, midpoint, first_index, midpoint_index)
        emit_fit_interval_or_bisect(midpoint, interval_end, midpoint_index, end_index)

    emit_fit_interval_or_bisect(0, PACK_POSITION_SPACE_END, 0, len(positioned))
    return NpcProfilePackMembership(tuple(packs), tuple(over_limit_rows), tuple(sorted(over_manifest_byte_cap_rows, key=lambda row: row.npc_id)))
