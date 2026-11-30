from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS_ROOT))

from native_store.interprocess_lock import LaneInUseError, lane_batch_lock
from native_store.partial_converter_targets import partial_converter_targets, remove_partial_converter_targets
from native_store.store_paths import REPOSITORY_ROOT, lane_work_root, read_lane_parts_by_name

FIND_PARTIAL_CONVERTER_TARGETS_DESCRIPTION = ('List every converter content folder of a lane that no index record names, the trace of a '
                                              'conversion stopped while it wrote its output, with its age; --remove deletes them under the '
                                              'lane batch lock so the next conversion of each request converts again.')


def partial_target_report(lane_name, partial, removed):
    return {'lane': lane_name, 'removed': removed,
            'partialTargets': [{'converterFolder': target.converter_folder_name, 'contentFolder': target.content_folder_name,
                                'ageSeconds': target.age_seconds} for target in partial]}


def main(argv=None):
    parser = argparse.ArgumentParser(description=FIND_PARTIAL_CONVERTER_TARGETS_DESCRIPTION)
    parser.add_argument('--lane', required=True, choices=sorted(read_lane_parts_by_name()))
    parser.add_argument('--remove', action='store_true')
    arguments = parser.parse_args(argv)
    work_root = lane_work_root(REPOSITORY_ROOT, arguments.lane)
    try:
        with lane_batch_lock(work_root):
            partial = partial_converter_targets(work_root.parent)
            if arguments.remove:
                remove_partial_converter_targets(work_root.parent, partial)
    except (OSError, ValueError, LaneInUseError) as error:
        print(f'Partial converter target search failed: {error}', file=sys.stderr)
        return 1
    print(json.dumps(partial_target_report(arguments.lane, partial, arguments.remove), indent=1))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
