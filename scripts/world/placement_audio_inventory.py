import json

from native_store.store_paths import REPOSITORY_ROOT
from world.static_placement import STATIC_MESH_ACTOR_CLASS

PLACEMENT_AUDIO_PROPERTIES_RECIPE_PATH = REPOSITORY_ROOT / 'recipes' / 'world' / 'placement-audio-properties.json'
SOURCE_DECLARED_SLOT_STATUS = 'source-declared'
EXPLICIT_NULL_SLOT_STATUS = 'explicit-null'
OMITTED_SLOT_STATUS = 'omitted'
UNRESOLVED_SLOT_STATUS = 'unresolved'
NULL_OBJECT_INDEX = 0


class PlacementAudioError(ValueError):
    pass


def placement_audio_properties():
    properties = json.loads(PLACEMENT_AUDIO_PROPERTIES_RECIPE_PATH.read_text(encoding='utf-8')).get('properties')
    if not (isinstance(properties, list) and properties and all(isinstance(name, str) and name for name in properties)
            and len(set(properties)) == len(properties)):
        raise PlacementAudioError(f'placement audio recipe {PLACEMENT_AUDIO_PROPERTIES_RECIPE_PATH} must list distinct property names')
    return tuple(properties)


def declared_slot(prop):
    value = prop.get('value')
    if prop.get('status') != 'decoded' or not isinstance(value, dict):
        raise PlacementAudioError(f'{prop["name"]} is not a decoded object reference')
    reference = value.get('object')
    if reference is None and value.get('index') == NULL_OBJECT_INDEX:
        return {'status': EXPLICIT_NULL_SLOT_STATUS}
    if isinstance(reference, str) and reference and value.get('index') != NULL_OBJECT_INDEX:
        return {'status': SOURCE_DECLARED_SLOT_STATUS, 'reference': reference}
    raise PlacementAudioError(f'{prop["name"]} object index and name disagree')


def declared_slot_references(placements):
    return {slot['reference'] for placement in placements for slot in placement['slots'] if slot['status'] == SOURCE_DECLARED_SLOT_STATUS}


def inventory_placement_audio(actors, properties):
    placements = []
    for actor in sorted((actor for actor in actors if actor['classObject'] == STATIC_MESH_ACTOR_CLASS), key=lambda actor: actor['exportIndex']):
        declared = {}
        for prop in actor['properties']:
            if prop['name'] not in properties:
                continue
            if prop['name'] in declared or prop['arrayIndex'] is not None:
                raise PlacementAudioError(f'{actor["object"]} serializes {prop["name"]} twice or as an array element')
            declared[prop['name']] = declared_slot(prop)
        if declared:
            placements.append({'placementId': actor['id'], 'exportIndex': actor['exportIndex'],
                               'slots': [declared.get(name, {'status': OMITTED_SLOT_STATUS}) for name in properties]})
    return placements
