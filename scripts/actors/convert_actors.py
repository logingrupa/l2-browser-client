import sys
from pathlib import Path

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

import argparse
import json

from actors.actor_arguments import actor_model_key_argument, chargrp_index_argument, skill_level_argument, slice_limit_argument, table_id_argument
from actors.actor_material_programs import MATERIAL_PROGRAMS_BATCH_NAME, run_actor_material_program_conversion
from actors.character_census import CHARACTER_BATCH_NAME, run_character_conversion
from actors.item_census import ITEM_BATCH_NAME, run_item_conversion
from actors.npc_requests import FAILED_STATUS
from actors.skill_unit_workers import (DEFAULT_SKILL_WORKER_COUNT, MAXIMUM_SKILL_WORKER_COUNT, convert_skill_batch_slice_with_workers,
                                       skill_worker_run)
from actors.actor_sound_batch import actor_sound_key_argument, run_actor_sound_conversion
from actors.npc_conversion import LANE_NAME, ConvertActorsError, NpcConversionRun, convert_npc
from actors.npc_batch import run_npc_batch_slice
from actors.npc_batch_planning import NpcSourceIdentities, npc_batch_plan, printed_batch_plan
from actors.npc_profile_manifest_measure import NpcProfileManifestByteMeasure
from actors.skill_effect_conversion import (SkillEffectConversionRun, convert_skill, convert_skill_batch_slice, printed_skill_outcome,
                                            skill_outcomes_failed)
from native_assets import UMODEL, Converter
from native_catalog.unreal_class_sources import SourcePackages
from native_catalog.tables import decode_table
from native_store.interprocess_lock import LaneInUseError, lane_batch_lock
from native_store.kept_machine_schedule import KeptMachineSchedule
from native_store.lane_coverage_refresh import lane_coverage_refreshed_at_exit
from native_store.share_identical_lane_files import share_identical_files_of_batch_lane
from native_store.store_paths import REPOSITORY_ROOT, lane_store_root, lane_work_root, require_converter_output
from native_store.unit_ledger import BATCH_MINIMUM_FREE_BYTES, require_batch_preflight, run_at_below_normal_priority
from native_store.worker_count_argument import worker_count_argument
from reference_client_guard import require_reference_client

CONVERTER_WORK_FOLDER = 'converter'
MACHINE_SCHEDULE = KeptMachineSchedule(REPOSITORY_ROOT.drive)
NPC_BATCH_NAME = 'npcs'
SKILL_BATCH_NAME = 'skills'
ACTOR_SOUNDS_BATCH_NAME = 'actor-sounds'
CONVERT_ACTORS_DESCRIPTION = ('Convert one NPC id, one skill id and level, one actor sound bundle, one chargrp row, one item id or the '
                              'material objects of one catalog key, or the next slice of the NPC, skill, actor-sounds, characters, items or '
                              'material-programs batch, into the actors lane store as sealed ledger units: NPC models and profile bundles, '
                              'skill visual roots, per-bundle combat sounds, item weapon and armor models, generated character assemblies '
                              'with their census, or one shared UE2 material program per material object of the sealed models. '
                              '--print-batch-plan prints the NPC batch plan and writes no store, ledger or gap row, only the NPC profile '
                              'manifest byte and class decompile caches its byte test reads.')


def require_actors_lane_store_output(project_root, output):
    output_root = require_converter_output(project_root, output)
    actors_lane_store = lane_store_root(project_root, LANE_NAME)
    if output_root != actors_lane_store:
        raise ConvertActorsError(f'actor conversion seals its ledger, gap rows and coverage in the {LANE_NAME} lane, so --output may name '
                                 f'only the {LANE_NAME} lane store {actors_lane_store}: {output_root}')
    return output_root


def lane_batch_preflight():
    require_batch_preflight(REPOSITORY_ROOT, LANE_NAME, BATCH_MINIMUM_FREE_BYTES, run_command=MACHINE_SCHEDULE)


def printed_outcome(outcome):
    return {key: outcome[key] for key in ('key', 'step', 'status', 'reason', 'cacheHit')}


def npc_batch_planner(run):
    source_identities = NpcSourceIdentities(SourcePackages(run.client_access.root))
    manifest_byte_measure = NpcProfileManifestByteMeasure(run)

    def plan_of_sealed_models():
        return npc_batch_plan(run.census, run.npcgrp, run.npcname, run.name_table, source_identities, manifest_byte_measure.manifest_byte_test)

    return plan_of_sealed_models


def print_batch_plan(client_access, output_root, umodel):
    converter = actors_lane_converter(REPOSITORY_ROOT, client_access.root, output_root, umodel)
    _, plan_of_sealed_models = npc_batch_run_and_planner(REPOSITORY_ROOT, client_access, converter, output_root)
    print(json.dumps(printed_batch_plan(plan_of_sealed_models()), indent=2, sort_keys=True), flush=True)


def actors_lane_converter(project_root, client_root, output_root, umodel):
    return Converter(client_root, output_root.parent / CONVERTER_WORK_FOLDER, umodel, project_root=project_root)


def npc_batch_run_and_planner(project_root, client_access, converter, output_root):
    run = NpcConversionRun(project_root, client_access, converter, lane_work_root(project_root, LANE_NAME), output_root)
    return run, npc_batch_planner(run)


def run_batch_slice(client_access, output_root, converter, limit):
    run, plan_of_sealed_models = npc_batch_run_and_planner(REPOSITORY_ROOT, client_access, converter, output_root)
    report = run_npc_batch_slice(run, plan_of_sealed_models, limit, lane_batch_preflight)
    outcomes = report['unitOutcomes'] + report['packOutcomes']
    for outcome in outcomes:
        print(json.dumps(printed_outcome(outcome), sort_keys=True), flush=True)
    print(json.dumps({'convertedUnits': report['convertedUnits'], 'stopReason': report['stopReason'], 'store': report['store']},
                     sort_keys=True), flush=True)
    return outcomes


def skill_worker_count(arguments):
    return DEFAULT_SKILL_WORKER_COUNT if arguments.workers is None else arguments.workers


def run_skill_conversion(client_access, output_root, arguments):
    run = SkillEffectConversionRun(REPOSITORY_ROOT, client_access, output_root, lane_work_root(REPOSITORY_ROOT, LANE_NAME))
    if arguments.batch == SKILL_BATCH_NAME and skill_worker_count(arguments) > 1:
        outcomes, summary = convert_skill_batch_slice_with_workers(
            run, arguments.limit, lane_batch_preflight, skill_worker_count(arguments), skill_worker_run,
            (REPOSITORY_ROOT, client_access.root, output_root, lane_work_root(REPOSITORY_ROOT, LANE_NAME)))
    elif arguments.batch == SKILL_BATCH_NAME:
        outcomes, summary = convert_skill_batch_slice(run, arguments.limit, lane_batch_preflight)
    else:
        outcomes, summary = convert_skill(run, arguments.skill, arguments.level)
    for outcome in outcomes:
        print(json.dumps(printed_skill_outcome(outcome), sort_keys=True), flush=True)
    print(json.dumps(summary, sort_keys=True), flush=True)
    return skill_outcomes_failed(outcomes)


def selected_conversion_failed(client_access, output_root, arguments):
    if arguments.skill is not None or arguments.batch == SKILL_BATCH_NAME:
        return run_skill_conversion(client_access, output_root, arguments)
    converter = actors_lane_converter(REPOSITORY_ROOT, client_access.root, output_root, arguments.umodel)
    if arguments.material_programs_of is not None or arguments.batch == MATERIAL_PROGRAMS_BATCH_NAME:
        outcomes = run_actor_material_program_conversion(REPOSITORY_ROOT, client_access.root, converter, output_root, lane_batch_preflight,
                                                         arguments.limit, arguments.material_programs_of)
    elif arguments.actor_sounds is not None or arguments.batch == ACTOR_SOUNDS_BATCH_NAME:
        outcomes = run_actor_sound_conversion(REPOSITORY_ROOT, client_access, converter, output_root, lane_work_root(REPOSITORY_ROOT, LANE_NAME),
                                              decode_table, arguments.actor_sounds, arguments.limit, lane_batch_preflight)
    elif arguments.batch == NPC_BATCH_NAME:
        outcomes = run_batch_slice(client_access, output_root, converter, arguments.limit)
    else:
        row_conversion = (run_character_conversion if arguments.character is not None or arguments.batch == CHARACTER_BATCH_NAME else
                          run_item_conversion if arguments.item is not None or arguments.batch == ITEM_BATCH_NAME else None)
        outcomes = (row_conversion(REPOSITORY_ROOT, client_access, converter, output_root, decode_table, arguments, lane_batch_preflight)
                    if row_conversion else
                    convert_npc(REPOSITORY_ROOT, client_access, converter, arguments.npc, lane_work_root(REPOSITORY_ROOT, LANE_NAME), output_root))
        for outcome in outcomes:
            print(json.dumps(printed_outcome(outcome), sort_keys=True), flush=True)
    return any(outcome['status'] == FAILED_STATUS for outcome in outcomes)


def main(argv=None):
    parser = argparse.ArgumentParser(description=CONVERT_ACTORS_DESCRIPTION)
    parser.add_argument('--client', type=Path, required=True)
    parser.add_argument('--output', type=Path, default=REPOSITORY_ROOT / 'artifacts' / 'lane-store' / LANE_NAME / 'l2')
    parser.add_argument('--umodel', type=Path, default=UMODEL)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--npc', type=table_id_argument('--npc'))
    mode.add_argument('--skill', type=table_id_argument('--skill'))
    mode.add_argument('--actor-sounds', type=actor_sound_key_argument)
    mode.add_argument('--character', type=chargrp_index_argument)
    mode.add_argument('--item', type=table_id_argument('--item'))
    mode.add_argument('--material-programs-of', type=actor_model_key_argument)
    mode.add_argument('--batch', choices=[NPC_BATCH_NAME, SKILL_BATCH_NAME, ACTOR_SOUNDS_BATCH_NAME, CHARACTER_BATCH_NAME, ITEM_BATCH_NAME,
                                          MATERIAL_PROGRAMS_BATCH_NAME])
    mode.add_argument('--print-batch-plan', action='store_true')
    parser.add_argument('--level', type=skill_level_argument)
    parser.add_argument('--limit', type=slice_limit_argument)
    parser.add_argument('--workers', type=worker_count_argument,
                        help=f'Worker processes of the items or skills batch (skills default {DEFAULT_SKILL_WORKER_COUNT}, at most '
                             f'{MAXIMUM_SKILL_WORKER_COUNT}); never run two slices of one batch side by side.')
    arguments = parser.parse_args(argv)
    if (arguments.batch is None) != (arguments.limit is None):
        parser.error('--limit is required with --batch and only valid with --batch')
    if (arguments.skill is None) != (arguments.level is None):
        parser.error('--level is required with --skill and only valid with --skill')
    if arguments.workers is not None and arguments.batch not in (ITEM_BATCH_NAME, SKILL_BATCH_NAME):
        parser.error('--workers is only valid with --batch items or --batch skills')
    if arguments.batch == SKILL_BATCH_NAME and arguments.workers is not None and arguments.workers > MAXIMUM_SKILL_WORKER_COUNT:
        parser.error(f'--workers of the skills batch is at most {MAXIMUM_SKILL_WORKER_COUNT}')
    try:
        output_root = require_actors_lane_store_output(REPOSITORY_ROOT, arguments.output)
        client_access = require_reference_client(arguments.client)
        lane_batch_preflight()
        run_at_below_normal_priority()
        if arguments.print_batch_plan:
            print_batch_plan(client_access, output_root, arguments.umodel)
            return 0
        with lane_batch_lock(lane_work_root(REPOSITORY_ROOT, LANE_NAME)) as held_lane_lock:
            with lane_coverage_refreshed_at_exit(REPOSITORY_ROOT, LANE_NAME):
                conversion_failed = selected_conversion_failed(client_access, output_root, arguments)
            lane_was_shared = arguments.batch is None or share_identical_files_of_batch_lane(REPOSITORY_ROOT, LANE_NAME, held_lane_lock)
    except (OSError, ValueError, LaneInUseError) as error:
        print(f'Actor conversion failed: {error}', file=sys.stderr)
        return 1
    return 1 if conversion_failed or not lane_was_shared else 0


if __name__ == '__main__':
    raise SystemExit(main())
