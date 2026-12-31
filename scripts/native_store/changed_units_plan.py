from __future__ import annotations

from actors.actor_material_programs import MATERIAL_PROGRAMS_ALGORITHM_VERSION, MATERIAL_PROGRAMS_BATCH_NAME, MATERIAL_PROGRAMS_STEP
from actors.actor_sound_bindings import ACTOR_SOUND_STEP
from actors.actor_sound_conversion import ACTOR_SOUND_ALGORITHM_VERSION, ACTOR_SOUND_UNIT_STEP
from actors.character_census import CHARACTER_BATCH_NAME
from actors.character_conversion import CHARACTER_ALGORITHM_VERSION
from actors.character_requests import CHARACTER_STEP
from actors.convert_actors import ACTOR_SOUNDS_BATCH_NAME, NPC_BATCH_NAME, SKILL_BATCH_NAME
from actors.item_census import ITEM_BATCH_NAME
from actors.item_conversion import ITEM_ALGORITHM_VERSION
from actors.item_requests import ITEM_STEP
from actors.npc_batch import NPC_PROFILE_PACK_ALGORITHM_VERSION, NPC_PROFILE_PACK_STEP
from actors.npc_conversion import NPC_MODEL_ALGORITHM_VERSION, NPC_MODEL_STEP, NPC_PROFILE_ALGORITHM_VERSION
from actors.npc_requests import NPC_PROFILE_STEP
from actors.skill_bundle_step_names import SKILL_DISPATCH_CLASS_STEP, SKILL_EFFECT_ROOT_STEP, SKILL_SOURCE_DISPATCH_STEP, WEAPON_EFFECT_CLASS_STEP
from actors.skill_dispatch_class_conversion import SKILL_DISPATCH_CLASS_ALGORITHM_VERSION
from actors.skill_source_dispatch_unit import SKILL_SOURCE_DISPATCH_ALGORITHM_VERSION
from actors.skill_effect_conversion import SKILL_EFFECT_ROOT_ALGORITHM_VERSION
from actors.weapon_effect_class_units import WEAPON_EFFECT_CLASS_ALGORITHM_VERSION
from native_store.catalog_writer import read_store_catalog
from native_store.merge_lane_store import lane_record_changes, lane_union_catalog, read_required_catalog_bytes
from native_store.store_paths import lane_store_root, lane_work_root
from native_store.unit_ledger import SEAL_RECORD_NAME, UnitLedger
from native_store.verified_file_writes import sha256_hex
from native_store.write_lane_catalog import rebase_record_changes, union_record_changes

ACTORS_LANE_NAME = 'actors'
LEDGER_STEPS_BY_ACTORS_BATCH = {
    SKILL_BATCH_NAME: ((SKILL_EFFECT_ROOT_STEP, SKILL_EFFECT_ROOT_ALGORITHM_VERSION),
                       (SKILL_DISPATCH_CLASS_STEP, SKILL_DISPATCH_CLASS_ALGORITHM_VERSION),
                       (SKILL_SOURCE_DISPATCH_STEP, SKILL_SOURCE_DISPATCH_ALGORITHM_VERSION),
                       (WEAPON_EFFECT_CLASS_STEP, WEAPON_EFFECT_CLASS_ALGORITHM_VERSION)),
    NPC_BATCH_NAME: ((NPC_MODEL_STEP, NPC_MODEL_ALGORITHM_VERSION), (NPC_PROFILE_STEP, NPC_PROFILE_ALGORITHM_VERSION),
                     (NPC_PROFILE_PACK_STEP, NPC_PROFILE_PACK_ALGORITHM_VERSION)),
    ACTOR_SOUNDS_BATCH_NAME: ((ACTOR_SOUND_UNIT_STEP, ACTOR_SOUND_ALGORITHM_VERSION), (ACTOR_SOUND_STEP, ACTOR_SOUND_ALGORITHM_VERSION)),
    CHARACTER_BATCH_NAME: ((CHARACTER_STEP, CHARACTER_ALGORITHM_VERSION),),
    ITEM_BATCH_NAME: ((ITEM_STEP, ITEM_ALGORITHM_VERSION),),
    MATERIAL_PROGRAMS_BATCH_NAME: ((MATERIAL_PROGRAMS_STEP, MATERIAL_PROGRAMS_ALGORITHM_VERSION),),
}


def refusal_now_or(plan_step):
    try:
        return plan_step()
    except (ValueError, OSError) as refusal:
        return {'refusedNow': str(refusal)}


def ledger_step_unit_counts(project_root, step, algorithm_version):
    ledger = UnitLedger(lane_work_root(project_root, ACTORS_LANE_NAME), step, algorithm_version)
    receipts = ledger.sealed_receipts()
    step_folders = list(ledger.work_root.glob(f'*/{step}'))
    current = sum(1 for receipt in receipts if ledger.has_current_versions(receipt))
    return {'current': current, 'staleVersions': len(receipts) - current,
            'unsealed': sum(1 for step_folder in step_folders if not (step_folder / SEAL_RECORD_NAME).is_file())}


def batch_plan(project_root, batch_name):
    return {'batch': batch_name, 'steps': [{'step': step, **refusal_now_or(lambda step=step, version=version: ledger_step_unit_counts(
        project_root, step, version))} for step, version in LEDGER_STEPS_BY_ACTORS_BATCH[batch_name]]}


def rebase_plan(project_root, lane_name, shared_catalog_bytes):
    def classify_the_lane_records():
        catalog, _ = read_store_catalog(lane_store_root(project_root, lane_name))
        _, change_report = rebase_record_changes(project_root, lane_name, catalog, shared_catalog_bytes, False)
        return {key: value for key, value in change_report.items() if key != 'fullVerify'}

    return {'lane': lane_name, **refusal_now_or(classify_the_lane_records)}


def merge_counts(merge):
    return {'addedRecordsBySlice': merge.added_record_counts, 'replacedRecordsBySlice': merge.replaced_record_counts,
            'skippedRecordsBySlice': merge.skipped_record_counts, 'retiredRecordsBySlice': merge.retired_record_counts,
            'alreadyRetiredRecordsBySlice': merge.already_retired_record_counts}


def restage_record_changes(project_root, target_lane_name, shared_catalog_bytes):
    lane_catalog_bytes = read_required_catalog_bytes(lane_store_root(project_root, target_lane_name), f'lane {target_lane_name}')
    return merge_counts(lane_union_catalog(lane_catalog_bytes, shared_catalog_bytes, sha256_hex(shared_catalog_bytes)))


def restage_record_changes_before_the_union(project_root, target_lane_name, shared_catalog_bytes):
    lane_catalog_bytes = read_required_catalog_bytes(lane_store_root(project_root, target_lane_name), f'lane {target_lane_name}')
    return merge_counts(lane_record_changes(lane_catalog_bytes, shared_catalog_bytes))


def changed_units_plan(project_root, batch_names, rebase_lane_names, target_lane_name, union_lane_names, shared_catalog_bytes):
    return {'sharedCatalogSha256': sha256_hex(shared_catalog_bytes),
            'batches': [batch_plan(project_root, batch_name) for batch_name in batch_names],
            'rebases': [rebase_plan(project_root, lane_name, shared_catalog_bytes) for lane_name in rebase_lane_names],
            'union': {'lane': target_lane_name, 'unionLanes': list(union_lane_names),
                      **refusal_now_or(lambda: union_record_changes(project_root, target_lane_name, union_lane_names, rebase_lane_names))},
            'restage': {'lane': target_lane_name,
                        **refusal_now_or(lambda: restage_record_changes_before_the_union(project_root, target_lane_name, shared_catalog_bytes))}}
