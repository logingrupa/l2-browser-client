from __future__ import annotations

from collections import Counter
import json

from actors.actor_material_programs import MATERIAL_PROGRAMS_BATCH_NAME, MATERIAL_PROGRAMS_STEP
from actors.actor_sound_bindings import ACTOR_SOUND_STEP
from actors.actor_sound_conversion import ACTOR_SOUND_UNIT_STEP
from actors.character_census import CHARACTER_BATCH_NAME
from actors.character_requests import CHARACTER_STEP
from actors.convert_actors import ACTOR_SOUNDS_BATCH_NAME, NPC_BATCH_NAME, SKILL_BATCH_NAME
from actors.item_census import ITEM_BATCH_NAME
from actors.item_requests import ITEM_STEP
from actors.npc_batch import NPC_PROFILE_PACK_STEP
from actors.npc_conversion import NPC_MODEL_STEP
from actors.npc_requests import NPC_PROFILE_STEP
from actors.skill_bundle_step_names import SKILL_DISPATCH_CLASS_STEP, SKILL_EFFECT_ROOT_STEP
from native_store.catalog_writer import read_store_catalog
from native_store.merge_lane_store import LaneStoreMergeRefusedError, lane_union_catalog, read_required_catalog_bytes
from native_store.step_source_modules import step_converter_sources_sha256
from native_store.store_paths import lane_store_root, lane_work_root
from native_store.unit_ledger import RECEIPT_RECORD_NAME, SEAL_RECORD_NAME
from native_store.verified_file_writes import sha256_hex
from native_store.verified_lane_records import catalog_record_digests, read_verified_lane_records

ACTORS_LANE_NAME = 'actors'
LEDGER_STEPS_BY_ACTORS_BATCH = {
    SKILL_BATCH_NAME: (SKILL_EFFECT_ROOT_STEP, SKILL_DISPATCH_CLASS_STEP),
    NPC_BATCH_NAME: (NPC_MODEL_STEP, NPC_PROFILE_STEP, NPC_PROFILE_PACK_STEP),
    ACTOR_SOUNDS_BATCH_NAME: (ACTOR_SOUND_UNIT_STEP, ACTOR_SOUND_STEP),
    CHARACTER_BATCH_NAME: (CHARACTER_STEP,),
    ITEM_BATCH_NAME: (ITEM_STEP,),
    MATERIAL_PROGRAMS_BATCH_NAME: (MATERIAL_PROGRAMS_STEP,),
}


def sealed_step_unit_counts(project_root, lane_name, step):
    current_sources_sha256 = step_converter_sources_sha256(lane_name, step)
    counts = Counter()
    for step_folder in sorted(lane_work_root(project_root, lane_name).glob(f'*/{step}')):
        if not (step_folder / SEAL_RECORD_NAME).is_file():
            counts['unsealed'] += 1
            continue
        receipt = json.loads((step_folder / RECEIPT_RECORD_NAME).read_bytes())
        counts['current' if receipt.get('converterSourcesSha256') == current_sources_sha256 else 'staleConverterSources'] += 1
    return {'step': step, 'current': counts['current'], 'staleConverterSources': counts['staleConverterSources'], 'unsealed': counts['unsealed']}


def batch_plan(project_root, batch_name):
    return {'batch': batch_name, 'steps': [sealed_step_unit_counts(project_root, ACTORS_LANE_NAME, step)
                                           for step in LEDGER_STEPS_BY_ACTORS_BATCH[batch_name]]}


def counts_by_slice(change_by_record_key):
    counts = {}
    for (slice_name, _), change in change_by_record_key.items():
        counts.setdefault(change + 'RecordsBySlice', Counter())[slice_name] += 1
    return {name: dict(sorted(counter.items())) for name, counter in sorted(counts.items())}


def rebase_plan(project_root, lane_name):
    catalog, _ = read_store_catalog(lane_store_root(project_root, lane_name))
    verified_record_by_key = read_verified_lane_records(project_root, lane_name)
    change_by_record_key = {}
    for record_key, digest in catalog_record_digests(catalog).items():
        verified_record = verified_record_by_key.get(record_key)
        change_by_record_key[record_key] = ('added' if verified_record is None else
                                            'skipped' if verified_record.lane_record_digest == digest else 'replaced')
    return {'lane': lane_name, **counts_by_slice(change_by_record_key)}


def union_plan(project_root, target_lane_name, union_lane_names, base_sha256):
    target_digests = catalog_record_digests(read_store_catalog(lane_store_root(project_root, target_lane_name))[0])
    change_by_record_key, lanes_on_another_base = {}, []
    for union_lane_name in union_lane_names:
        union_catalog, _ = read_store_catalog(lane_store_root(project_root, union_lane_name))
        if union_catalog.get('sourceCatalogSha256') != base_sha256:
            lanes_on_another_base.append(union_lane_name)
        for record_key, digest in catalog_record_digests(union_catalog).items():
            target_digest = target_digests.get(record_key)
            change_by_record_key.setdefault(record_key, 'added' if target_digest is None else 'skipped' if target_digest == digest else 'replaced')
    return {'lane': target_lane_name, 'unionLanes': list(union_lane_names), 'unionLanesOnAnotherBase': lanes_on_another_base,
            **counts_by_slice(change_by_record_key)}


def restage_plan(project_root, target_lane_name, shared_catalog_bytes):
    lane_catalog_bytes = read_required_catalog_bytes(lane_store_root(project_root, target_lane_name), f'lane {target_lane_name}')
    try:
        merge = lane_union_catalog(lane_catalog_bytes, shared_catalog_bytes, sha256_hex(shared_catalog_bytes))
    except LaneStoreMergeRefusedError as error:
        return {'lane': target_lane_name, 'refusedNow': str(error)}
    return {'lane': target_lane_name, 'addedRecordsBySlice': merge.added_record_counts, 'replacedRecordsBySlice': merge.replaced_record_counts,
            'skippedRecordsBySlice': merge.skipped_record_counts}


def changed_units_plan(project_root, batch_names, rebase_lane_names, target_lane_name, union_lane_names, shared_catalog_bytes):
    base_sha256 = sha256_hex(shared_catalog_bytes)
    return {'sharedCatalogSha256': base_sha256,
            'batches': [batch_plan(project_root, batch_name) for batch_name in batch_names],
            'rebases': [rebase_plan(project_root, lane_name) for lane_name in rebase_lane_names],
            'union': union_plan(project_root, target_lane_name, union_lane_names, base_sha256),
            'restage': restage_plan(project_root, target_lane_name, shared_catalog_bytes)}
