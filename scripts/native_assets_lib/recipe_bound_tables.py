from pathlib import Path

from native_assets import request_bound_table_names, request_without_unset_fields, require_convertible_request
from native_catalog.table_layouts.all_table_layouts import ALL_TABLE_LAYOUTS
from native_catalog.tables import decode_table

MAXIMUM_RECIPE_REQUESTS = 4096


def checked_recipe_requests(requests, recipe_name):
    if not isinstance(requests, list) or not 0 < len(requests) <= MAXIMUM_RECIPE_REQUESTS or not all(isinstance(request, dict) for request in requests):
        raise ValueError(f'Asset recipe must be a JSON array of 1 to {MAXIMUM_RECIPE_REQUESTS} request objects: {recipe_name}')
    requests = [request_without_unset_fields(request) for request in requests]
    for request in requests:
        require_convertible_request(request)
    return requests


def decode_recipe_bound_tables(client, requests):
    names = sorted({name for request in requests for name in request_bound_table_names(request)})
    unpinned = [name for name in names if name not in ALL_TABLE_LAYOUTS]
    if unpinned:
        raise ValueError(f'Recipe binds the {", ".join(unpinned)} table, which has no pinned table layout')
    return {name: decode_table(Path(client), ALL_TABLE_LAYOUTS[name]) for name in names}
