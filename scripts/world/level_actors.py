from native_catalog.ue2 import FormatError
from world.light_actors import LEVEL_INFO_CLASS
from world.map_actor_properties import property_value

LEVEL_ACTORS_NATIVE_FIELD = '0x38'
DELETE_FLAG_FIELDS = ('bDeleteMe', 'bPendingDelete')


def level_actor_references(level):
    arrays = [array for array in level.binding['actorArrays'] if array['nativeField'] == LEVEL_ACTORS_NATIVE_FIELD]
    if len(arrays) != 1:
        raise FormatError(f'Level names {len(arrays)} Actors arrays at {LEVEL_ACTORS_NATIVE_FIELD}')
    return arrays[0]['references']


def level_actor_membership(level):
    return frozenset(reference for reference in level_actor_references(level) if reference > 0)


def serialized_delete_flags(actor):
    return {field: property_value(actor['properties'], field) for field in DELETE_FLAG_FIELDS}


def is_deleted_export(actor, membership):
    if actor['exportIndex'] in membership:
        return False
    if property_value(actor['properties'], 'bDeleteMe') is not True:
        raise FormatError(f'{actor["object"]} is absent from Level Actors {LEVEL_ACTORS_NATIVE_FIELD} without a serialized bDeleteMe')
    return True


def level_actor_exports(package, level):
    return [package.exports[reference - 1] for reference in level_actor_references(level) if reference > 0]


def level_info_export(package, level, class_chains):
    references = level_actor_references(level)
    if not references or references[0] <= 0:
        return None
    export = package.exports[references[0] - 1]
    if class_chains.chain(export['classObject']) is None or not class_chains.is_subclass(export['classObject'], LEVEL_INFO_CLASS):
        return None
    return export
