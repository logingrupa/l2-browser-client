from pathlib import Path

from native_assets import request_bound_table_names, request_without_unset_fields, require_convertible_request
from native_catalog.table_layouts.all_table_layouts import ALL_TABLE_LAYOUTS
from native_catalog.tables import decode_table

MAXIMUM_RECIPE_REQUESTS = 4096


def require_recipe_request_array(requests, recipe_name):
    if not isinstance(requests, list) or not 0 < len(requests) <= MAXIMUM_RECIPE_REQUESTS:
        raise ValueError(f'Asset recipe must be a JSON array of 1 to {MAXIMUM_RECIPE_REQUESTS} request objects: {recipe_name}')


def require_recipe_request_fields(request, entry):
    parts = request.get('parts')
    if 'parts' in request and (not isinstance(parts, list) or not parts or not all(isinstance(part, dict) for part in parts)):
        raise ValueError(f'{entry} field parts must be a non-empty array of part objects')
    for part_label, part in ([(f'parts[{index}].', part) for index, part in enumerate(parts)] if parts else [('', request)]):
        binding = part.get('sourceBinding')
        if binding and not (isinstance(binding, dict) and isinstance(binding.get('table'), str) and binding['table']):
            raise ValueError(f'{entry} field {part_label}sourceBinding must be an object naming its table')
        if binding and binding['table'] not in ALL_TABLE_LAYOUTS:
            raise ValueError(f'{entry} field {part_label}sourceBinding.table binds the {binding["table"]} table, which has no pinned table layout')
    try:
        require_convertible_request(request)
    except ValueError as error:
        raise ValueError(f'{entry} fields kind, media, package, object or parts: {error}') from error


def checked_recipe_request(request, recipe_name, index):
    entry = f'{recipe_name} entry {index}'
    if not isinstance(request, dict):
        raise ValueError(f'{entry} must be a request object')
    request = request_without_unset_fields(request)
    require_recipe_request_fields(request, entry)
    return request


def checked_recipe_requests(requests, recipe_name):
    require_recipe_request_array(requests, recipe_name)
    return [checked_recipe_request(request, recipe_name, index) for index, request in enumerate(requests)]


def decode_bound_table(client, name):
    return decode_table(Path(client), ALL_TABLE_LAYOUTS[name])


def decode_recipe_bound_tables(client, checked_requests):
    names = sorted({name for request in checked_requests for name in request_bound_table_names(request)})
    return {name: decode_bound_table(client, name) for name in names}


class RequestBoundTableDecoder:
    def __init__(self, client):
        self.client = client
        self.decoded_tables_by_name, self.decode_failures_by_name = {}, {}

    def tables_bound_by(self, request):
        for name in request_bound_table_names(request):
            if name in self.decode_failures_by_name:
                raise self.decode_failures_by_name[name]
            if name not in self.decoded_tables_by_name:
                try:
                    self.decoded_tables_by_name[name] = decode_bound_table(self.client, name)
                except (ValueError, OSError) as failure:
                    self.decode_failures_by_name[name] = failure
                    raise
        return self.decoded_tables_by_name
