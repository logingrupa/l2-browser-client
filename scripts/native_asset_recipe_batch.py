import argparse
import json
from pathlib import Path
import subprocess
import sys

from native_assets import UMODEL, Converter
from native_assets_lib.recipe_bound_tables import checked_recipe_requests, decode_recipe_bound_tables
from reference_client_guard import require_reference_client

RECIPE_BATCH_DESCRIPTION = 'Convert every request of a native asset recipe, decoding each table the recipe binds once with its own layout pin; see docs/ASSET_PIPELINE.md.'


def read_recipe_requests(recipe_path):
    return checked_recipe_requests(json.loads(Path(recipe_path).read_text(encoding='utf-8')), recipe_path)


def convert_recipe_requests(converter, client, requests):
    bound_tables_by_name = decode_recipe_bound_tables(client, requests)
    for request in requests:
        print(json.dumps(converter.convert(request, bound_tables_by_name=bound_tables_by_name), indent=2), flush=True)


def main():
    parser = argparse.ArgumentParser(description=RECIPE_BATCH_DESCRIPTION)
    parser.add_argument('recipe', type=Path, help='JSON array of conversion requests')
    parser.add_argument('--client', default='E:/lineage2-client')
    parser.add_argument('--output', default='artifacts/native-assets')
    parser.add_argument('--umodel', default=str(UMODEL))
    args = parser.parse_args()
    try:
        requests = read_recipe_requests(args.recipe)
        require_reference_client(args.client)
        convert_recipe_requests(Converter(args.client, args.output, args.umodel), args.client, requests)
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
        print(f'Conversion failed: {error}', file=sys.stderr)
        raise SystemExit(1)


if __name__ == '__main__':
    main()
