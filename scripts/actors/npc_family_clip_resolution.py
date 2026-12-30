import json

from actors.animation_clip_name_matching import CLIP_NAME_CASE_RULE, AnimationClipNameError, bound_family_clip
from native_store.canonical_json import canonical_json_bytes

CLIP_NAMES_FILE_NAME = 'clip-names.json'
FAMILY_CLIP_REFERENCE_STATUSES = ('exact', 'case-only', 'missing', 'ambiguous', 'unsupported-syntax')
REFERENCE_STATUS_BY_BOUND_CLIP_STATUS = {'missing-clip': 'missing'}
NPC_FAMILY_CLIP_LIMITATIONS = (
    'Only the family slots the class section of this profile serves are resolved; a family or weapon type with no served slot has no reference.',
    'The clips are the animation names of the one converted model of this profile, sorted; matchingExportedClips index is the position in that list.',
    'A missing clip is a missing reference for its key only and is not replaced by another clip or naming alias.',
    'Reference resolution does not establish native dispatch, timing, attachment or visual equivalence.')


def clip_names_file_bytes(clip_names):
    return canonical_json_bytes(sorted(set(clip_names)))


def clip_names_of_file_bytes(payload):
    try:
        clip_names = json.loads(payload)
    except ValueError as error:
        raise AnimationClipNameError(f'{CLIP_NAMES_FILE_NAME} is not JSON: {error}') from error
    if not (isinstance(clip_names, list) and all(isinstance(name, str) and name for name in clip_names) and clip_names == sorted(set(clip_names))):
        raise AnimationClipNameError(f'{CLIP_NAMES_FILE_NAME} must hold sorted unique clip names')
    return clip_names


def family_clip_reference(family, slot, getter, clip_names):
    status, _, matches = bound_family_clip(slot['value'], clip_names)
    return {'key': f'{family}[{slot["index"]}]', 'reference': slot['value'], 'line': slot['line'],
            'selectionPath': f'{getter["getter"]} {getter["address"]}', 'status': REFERENCE_STATUS_BY_BOUND_CLIP_STATUS.get(status, status),
            'matchingExportedClips': [{'index': clip_names.index(name), 'name': name} for name in matches]}


def npc_family_clip_resolution(animation_families, families_recipe, clip_names):
    names = sorted(clip_names)
    served_families = animation_families['families']
    references = [family_clip_reference(family, slot, getter, names) for family, getter in families_recipe['getters'].items()
                  for slot in sorted(served_families.get(family, []), key=lambda served_slot: served_slot['index'])]
    counts = {status: sum(reference['status'] == status for reference in references) for status in FAMILY_CLIP_REFERENCE_STATUSES}
    return {'schemaVersion': 1, 'section': animation_families['section'],
            'weaponTypes': {name: index for index, name in enumerate(families_recipe['weaponTypes'])},
            'clipResolution': {'schemaVersion': 1, 'clipCount': len(names), 'referenceCount': len(references), 'counts': counts,
                               'references': references, 'policy': CLIP_NAME_CASE_RULE, 'limitations': list(NPC_FAMILY_CLIP_LIMITATIONS)}}
