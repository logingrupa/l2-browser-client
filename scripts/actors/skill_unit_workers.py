from collections import namedtuple
from concurrent.futures import ProcessPoolExecutor

from actors.skill_effect_conversion import SkillEffectConversionRun, convert_skill_unit, selected_skill_units, skill_batch_summary
from native_store.interprocess_lock import hold_lane_in_use_part_until_process_end
from reference_client_guard import require_reference_client

DEFAULT_SKILL_WORKER_COUNT = 4
MAXIMUM_SKILL_WORKER_COUNT = 8
SkillUnitWorker = namedtuple('SkillUnitWorker', 'run preflight coordinator_identity')
skill_unit_worker = None


class SkillUnitWorkerError(ValueError):
    pass


def skill_run_identity(run):
    return {'skillEffectRootSourcesSha256': run.ledger.converter_sources_sha256,
            'skillDispatchClassSourcesSha256': run.dispatch_classes.ledger.converter_sources_sha256,
            'skillSourceDispatchSourcesSha256': run.source_dispatches.ledger.converter_sources_sha256,
            'weaponEffectClassSourcesSha256': run.weapon_effect_classes.ledger.converter_sources_sha256, 'tools': run.tool_identity}


def skill_worker_run(project_root, client_root, store_root, ledger_root):
    return SkillEffectConversionRun(project_root, require_reference_client(client_root), store_root, ledger_root)


def initialize_skill_unit_worker(run_factory, run_factory_arguments, preflight, coordinator_identity):
    global skill_unit_worker
    skill_unit_worker = SkillUnitWorker(run_factory(*run_factory_arguments), preflight, coordinator_identity)
    hold_lane_in_use_part_until_process_end(skill_unit_worker.run.ledger.work_root)


def converted_skill_unit_outcome(unit_kind, unit_name):
    if skill_run_identity(skill_unit_worker.run) != skill_unit_worker.coordinator_identity:
        raise SkillUnitWorkerError('this skill unit worker loaded other converter sources or tools than the coordinator that selected its units; '
                                   'the batch stops so no unit seals with a converter the selection did not use')
    skill_unit_worker.preflight()
    return convert_skill_unit(skill_unit_worker.run, unit_kind, unit_name)


def convert_skill_batch_slice_with_workers(run, limit, preflight, worker_count, run_factory, run_factory_arguments):
    selected, already_sealed = selected_skill_units(run, limit)
    executor = ProcessPoolExecutor(max_workers=min(worker_count, max(len(selected), 1)), initializer=initialize_skill_unit_worker,
                                   initargs=(run_factory, run_factory_arguments, preflight, skill_run_identity(run)))
    try:
        futures = [executor.submit(converted_skill_unit_outcome, unit_kind, unit_name) for unit_kind, unit_name in selected]
        outcomes = [future.result() for future in futures]
    finally:
        executor.shutdown(wait=True, cancel_futures=True)
    return outcomes, skill_batch_summary(run, selected, already_sealed)
