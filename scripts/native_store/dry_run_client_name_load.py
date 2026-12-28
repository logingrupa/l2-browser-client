import argparse
import json
from pathlib import Path, PurePosixPath
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

from actors.actor_package_census import ActorPackageCensus
from actors.character_conversion import CHARACTER_ALGORITHM_VERSION
from actors.character_requests import CHARACTER_STEP
from actors.item_conversion import ITEM_ALGORITHM_VERSION
from actors.item_requests import ITEM_STEP
from actors.npc_batch import NPC_PROFILE_PACK_ALGORITHM_VERSION, NPC_PROFILE_PACK_STEP
from actors.npc_conversion import NPC_MODEL_ALGORITHM_VERSION, NPC_MODEL_STEP
from native_assets import exact_export_of_reference
from native_assets_lib.material_class_ancestry import MaterialClassResolver
from native_assets_lib.material_name_load import (MaterialNameAbsentError, client_name_package_name, client_skins_of_name_load,
                                                  material_export_of_client_name, request_bound_table_name,
                                                  request_overrides_compact_to_client_skins, request_overrides_follow_client_name_load)
from native_assets_lib.source_table_binding import material_overrides_by_slot
from native_assets_lib.texture_package_118 import read_unreal_package
from native_assets_lib.umodel_import_closure import UMODEL_PACKAGE_SUFFIXES
from native_store.gap_rows import read_gap_rows
from native_store.store_paths import REPOSITORY_ROOT, lane_work_root
from native_store.unit_ledger import UnitLedger, require_batch_preflight, run_at_below_normal_priority
from reference_client_guard import require_reference_client

DRY_RUN_DESCRIPTION = ('Read-only: for every sealed unit request materials name of one lane store, print the export the exact selection '
                       'chose and the export the client name load chooses where they differ, then whether one model unit resolves all '
                       'its materials and which named NPC profiles would join their sealed profile packs.')
MODEL_REQUEST_STEP_VERSIONS = ((NPC_MODEL_STEP, NPC_MODEL_ALGORITHM_VERSION), (ITEM_STEP, ITEM_ALGORITHM_VERSION),
                               (CHARACTER_STEP, CHARACTER_ALGORITHM_VERSION))
READ_ONLY_RUN_MINIMUM_FREE_BYTES = 0


class LockEqualClientPackages:
    def __init__(self, client_access):
        self.client_access = client_access
        self.package_census = ActorPackageCensus(client_access, [])
        self.packages_by_path = {}
        self.material_class_resolver = MaterialClassResolver(lambda class_object, package_name: self.package(package_name))

    def package(self, package_name):
        paths = self.package_census.resolve_package_paths(package_name, UMODEL_PACKAGE_SUFFIXES)
        if len(paths) != 1:
            raise ValueError(f'Package name missing or ambiguous: {package_name}')
        if paths[0] not in self.packages_by_path:
            self.packages_by_path[paths[0]] = read_unreal_package(self.client_access.require_equal_file(paths[0]).read_bytes(),
                                                                  PurePosixPath(paths[0]).name)
        return self.packages_by_path[paths[0]]


def export_selection(select_export):
    try:
        item = select_export()
    except MaterialNameAbsentError as error:
        return {'absent': str(error)}
    except ValueError as error:
        return {'refused': str(error)}
    return {'object': item['object'], 'class': item['className'], 'exportIndex': item['exportIndex']}


def exact_selection(packages, name):
    return export_selection(lambda: exact_export_of_reference(packages.package(client_name_package_name(name)), name))


def client_name_export(packages, name):
    return material_export_of_client_name(packages.package(client_name_package_name(name)), name, packages.material_class_resolver.is_material_class)


def client_name_selection(packages, name):
    return export_selection(lambda: client_name_export(packages, name))


def sealed_request_of_receipt(receipt):
    config = receipt['config']
    return config.get('request') or (config.get('generated') or {}).get('request')


def request_parts(request):
    return enumerate(request.get('parts', [request]))


def unit_material_selections(packages, unit_key, step, request):
    selections = []
    for part_index, part in request_parts(request):
        follows_client_name_load = request_overrides_follow_client_name_load(part)
        table = request_bound_table_name(part)
        for slot, name in sorted(material_overrides_by_slot(part.get('materials', [])).items()):
            old = exact_selection(packages, name)
            new = client_name_selection(packages, name) if follows_client_name_load else old
            selections.append({'unitKey': unit_key, 'step': step, 'part': part_index, 'slot': slot, 'table': table, 'name': name,
                               'old': old, 'new': new})
    return selections


def client_skins_compaction(packages, unit_key, request):
    differences, compacted_slots = [], set()
    for part_index, part in request_parts(request):
        if not request_overrides_compact_to_client_skins(part):
            continue
        overrides = material_overrides_by_slot(part.get('materials', []))
        try:
            client_skins = client_skins_of_name_load(overrides, lambda name: client_name_export(packages, name))
        except ValueError as error:
            differences.append({'unitKey': unit_key, 'part': part_index, 'skinsRefused': str(error)})
            continue
        compacted_slots.update((unit_key, part_index, slot) for slot in overrides if slot not in client_skins.table_indices)
        if client_skins.limitations:
            differences.append({'unitKey': unit_key, 'part': part_index, 'skinsTableIndices': list(client_skins.table_indices),
                                'skinsLimitations': list(client_skins.limitations)})
    return differences, compacted_slots


def sealed_receipts_of_step(work_root, step, algorithm_version):
    return UnitLedger(work_root, step, algorithm_version).sealed_receipts()


def model_unit_report(model_unit_key_prefix, selections, compacted_slots):
    unit_keys = sorted({selection['unitKey'] for selection in selections if selection['unitKey'].startswith(model_unit_key_prefix)})
    if len(unit_keys) != 1:
        raise ValueError(f'sealed requests hold {len(unit_keys)} units starting with {model_unit_key_prefix}, not one')
    unresolved = [selection['name'] for selection in selections if selection['unitKey'] == unit_keys[0] and 'object' not in selection['new']
                  and (selection['unitKey'], selection['part'], selection['slot']) not in compacted_slots]
    return {'modelUnit': unit_keys[0], 'resolvesAllMaterials': not unresolved, 'unresolvedNames': unresolved}


def npc_model_unit_keys(project_root, lane_name, work_root, npc_ids):
    npc_keys = {f'npc:{npc_id}' for npc_id in npc_ids}
    unit_keys = {}
    for row in read_gap_rows(project_root, lane_name):
        if row['step'] == NPC_MODEL_STEP and row['key'] in npc_keys:
            receipt = json.loads((work_root.parent / row['evidence']).read_bytes())
            unit_keys[row['key']] = receipt['unitKey']
    return unit_keys


def profile_pack_reports(project_root, lane_name, work_root, npc_ids, model_report):
    model_unit_keys = npc_model_unit_keys(project_root, lane_name, work_root, npc_ids)
    pack_receipts = sealed_receipts_of_step(work_root, NPC_PROFILE_PACK_STEP, NPC_PROFILE_PACK_ALGORITHM_VERSION)
    reports = []
    for npc_id in npc_ids:
        packs = [receipt for receipt in pack_receipts if npc_id in receipt['config']['packNpcIds']]
        pack = packs[0] if len(packs) == 1 else None
        in_pack_recipe = pack is not None and npc_id in {profile['npcId'] for profile in pack['config']['recipe']['profiles']}
        model_unit_key = model_unit_keys.get(f'npc:{npc_id}')
        joins_pack = (pack is not None and not in_pack_recipe and model_unit_key == model_report['modelUnit']
                      and model_report['resolvesAllMaterials'])
        reports.append({'npcId': npc_id, 'modelUnit': model_unit_key, 'pack': pack['unitKey'] if pack else None,
                        'inPackRecipe': in_pack_recipe, 'joinsPackWhenModelConverts': joins_pack})
    return reports


def dry_run_client_name_load(project_root, lane_name, packages, model_unit_key_prefix, npc_ids):
    work_root = lane_work_root(project_root, lane_name)
    selections, differences, compacted_slots = [], [], set()
    for step, algorithm_version in MODEL_REQUEST_STEP_VERSIONS:
        for receipt in sealed_receipts_of_step(work_root, step, algorithm_version):
            request = sealed_request_of_receipt(receipt)
            if request is None:
                continue
            unit_selections = unit_material_selections(packages, receipt['unitKey'], step, request)
            selections += unit_selections
            differences += [selection for selection in unit_selections if selection['old'] != selection['new']]
            skins_differences, unit_compacted_slots = client_skins_compaction(packages, receipt['unitKey'], request)
            differences += skins_differences
            compacted_slots |= unit_compacted_slots
    model_report = model_unit_report(model_unit_key_prefix, selections, compacted_slots)
    return {'materialNames': len(selections), 'differences': differences, 'model': model_report,
            'profiles': profile_pack_reports(project_root, lane_name, work_root, npc_ids, model_report)}


def main(argv=None):
    parser = argparse.ArgumentParser(description=DRY_RUN_DESCRIPTION)
    parser.add_argument('--client', type=Path, required=True)
    parser.add_argument('--project-root', type=Path, default=REPOSITORY_ROOT)
    parser.add_argument('--lane', default='actors')
    parser.add_argument('--model-unit', required=True, help='unit key or unique unit key prefix, for example npc-model:7f66f9d6')
    parser.add_argument('--npc-ids', required=True, type=lambda text: [int(value) for value in text.split(',')])
    arguments = parser.parse_args(argv)
    try:
        require_batch_preflight(arguments.project_root, arguments.lane, READ_ONLY_RUN_MINIMUM_FREE_BYTES)
        run_at_below_normal_priority()
        packages = LockEqualClientPackages(require_reference_client(arguments.client))
        report = dry_run_client_name_load(arguments.project_root, arguments.lane, packages, arguments.model_unit, arguments.npc_ids)
    except (OSError, ValueError) as error:
        print(f'Client name load dry run failed: {error}', file=sys.stderr)
        return 1
    for difference in report['differences']:
        print(json.dumps(difference, sort_keys=True))
    print(json.dumps({key: report[key] for key in ('materialNames', 'model', 'profiles')}, sort_keys=True, indent=1))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
