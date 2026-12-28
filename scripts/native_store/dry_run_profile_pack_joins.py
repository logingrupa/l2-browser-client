from actors.convert_actors import CONVERTER_WORK_FOLDER, batch_plan
from actors.npc_batch import NPC_PROFILE_PACK_ALGORITHM_VERSION, NPC_PROFILE_PACK_STEP, pack_unit_key
from actors.npc_conversion import LANE_NAME, NpcConversionRun
from actors.npc_requests import ACTOR_DEFAULT_UNRESOLVED_REASON_PREFIX
from native_assets import UMODEL, Converter
from native_store.store_paths import lane_store_root, lane_work_root
from native_store.unit_ledger import UnitLedger

NOT_SCHEDULED_IN_BATCH_PLAN_REASON = 'no-convertible-model-unit-in-batch-plan'
NOT_IN_PLAN_PACK_CONDITION = 'not-in-a-plan-pack'
ALREADY_IN_PACK_RECIPE_CONDITION = 'already-in-pack-recipe'
NOT_THE_REPORTED_MODEL_UNIT_CONDITION = 'model-unit-is-not-the-reported-model-unit'
REPORTED_MODEL_UNRESOLVED_CONDITION = 'reported-model-leaves-materials-unresolved'
MEMBER_MODEL_UNIT_UNSEALED_CONDITION_PREFIX = 'member-model-unit-unsealed:'
PROFILE_MIGRATION_CAVEAT = (f'not computed: migrate_npc_profiles can still drop a joining profile as '
                            f'{ACTOR_DEFAULT_UNRESOLVED_REASON_PREFIX}<field>')


def npc_batch_run_and_plan(project_root, client_access):
    output_root = lane_store_root(project_root, LANE_NAME)
    converter = Converter(client_access.root, output_root.parent / CONVERTER_WORK_FOLDER, UMODEL, project_root=project_root)
    run = NpcConversionRun(project_root, client_access, converter, lane_work_root(project_root, LANE_NAME), output_root)
    return run, batch_plan((run.census, run.npcgrp, run.npcname, run.name_table), client_access.root)


def plan_model_unit_key_of_npc(plan, npc_id):
    return next((scheduled.unit['key'] for scheduled in plan.units for row in scheduled.rows if row.npc_id == npc_id), None)


def plan_pack_of_npc(plan, npc_id):
    packs = [pack for pack in plan.packs if npc_id in {row.npc_id for row in pack.rows}]
    if len(packs) > 1:
        raise ValueError(f'the NPC batch plan puts npc {npc_id} in {len(packs)} packs: {[pack.pack_id for pack in packs]}')
    return packs[0] if packs else None


def no_plan_pack_reason(plan, npc_id, model_unit_key):
    planning_gap_reasons = [gap.reason for gap in plan.planning_gaps if gap.npc_id == npc_id]
    if planning_gap_reasons:
        return planning_gap_reasons[0]
    if model_unit_key is None:
        return NOT_SCHEDULED_IN_BATCH_PLAN_REASON
    raise ValueError(f'the NPC batch plan schedules npc {npc_id} in {model_unit_key} but puts it in no pack and no planning gap')


def unsealed_member_model_unit_conditions(npc_conversion_run, pack, reported_model_unit_key):
    member_unit_keys = sorted({row.unit_key for row in pack.rows} - {reported_model_unit_key})
    return [MEMBER_MODEL_UNIT_UNSEALED_CONDITION_PREFIX + unit_key for unit_key in member_unit_keys
            if not npc_conversion_run.is_convertible_model_unit_sealed(npc_conversion_run.units_by_key[unit_key])]


def unmet_join_conditions(npc_conversion_run, pack, in_pack_recipe, model_unit_key, model_report):
    conditions = [ALREADY_IN_PACK_RECIPE_CONDITION] if in_pack_recipe else []
    if model_unit_key != model_report['modelUnit']:
        conditions.append(NOT_THE_REPORTED_MODEL_UNIT_CONDITION)
    if not model_report['resolvesAllMaterials']:
        conditions.append(REPORTED_MODEL_UNRESOLVED_CONDITION)
    return conditions + unsealed_member_model_unit_conditions(npc_conversion_run, pack, model_report['modelUnit'])


def profile_pack_join_report(npc_conversion_run, pack_ledger, plan, npc_id, model_report):
    model_unit_key = plan_model_unit_key_of_npc(plan, npc_id)
    pack = plan_pack_of_npc(plan, npc_id)
    report = {'npcId': npc_id, 'modelUnit': model_unit_key, 'profileMigrationCaveat': PROFILE_MIGRATION_CAVEAT}
    if pack is None:
        return {**report, 'pack': None, 'noPackReason': no_plan_pack_reason(plan, npc_id, model_unit_key), 'packSealed': False,
                'inPackRecipe': False, 'joinsPackWhenModelConverts': False, 'unmetJoinConditions': [NOT_IN_PLAN_PACK_CONDITION]}
    pack_receipt = pack_ledger.sealed_receipt(pack_unit_key(pack.pack_id))
    in_pack_recipe = pack_receipt is not None and npc_id in {profile['npcId'] for profile in pack_receipt['config']['recipe']['profiles']}
    conditions = unmet_join_conditions(npc_conversion_run, pack, in_pack_recipe, model_unit_key, model_report)
    return {**report, 'pack': pack_unit_key(pack.pack_id), 'noPackReason': None, 'packSealed': pack_receipt is not None,
            'inPackRecipe': in_pack_recipe, 'joinsPackWhenModelConverts': not conditions, 'unmetJoinConditions': conditions}


def profile_pack_join_reports(npc_conversion_run, plan, npc_ids, model_report):
    pack_ledger = UnitLedger(npc_conversion_run.model_ledger.work_root, NPC_PROFILE_PACK_STEP, NPC_PROFILE_PACK_ALGORITHM_VERSION)
    return [profile_pack_join_report(npc_conversion_run, pack_ledger, plan, npc_id, model_report) for npc_id in npc_ids]
