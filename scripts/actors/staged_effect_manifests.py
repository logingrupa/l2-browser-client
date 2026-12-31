import json

from collections import Counter

from actors.emitter_feature_coverage import unported_emitter_feature_reasons
from actors.npc_requests import CONVERTER_REFUSED_REASON_PREFIX

STAGED_MANIFEST_NAME = 'manifest.json'
STAGED_EFFECTS_FOLDER = 'effects'


def read_staged_manifest(step_directory, manifest_sha256):
    return json.loads((step_directory / STAGED_EFFECTS_FOLDER / manifest_sha256 / STAGED_MANIFEST_NAME).read_bytes())


def staged_emitter_classes(manifest):
    return sorted({component['class'] for component in manifest['components']})


def staged_emitter_feature_gaps(manifest, feature_rules):
    return [{'emitter': component['object'], 'reason': reason} for component in manifest['components']
            for reason in unported_emitter_feature_reasons(component, feature_rules)]


def emitter_feature_gap_roots_by_reason(root_outcomes):
    roots_by_reason = Counter(reason for outcome in root_outcomes.values()
                              for reason in {gap['reason'] for gap in outcome.get('emitterFeatureGaps', [])})
    return dict(sorted(roots_by_reason.items()))


def unbound_simulated_component_reason(manifest, simulated_emitter_classes):
    for component in manifest['components']:
        if component['class'] not in simulated_emitter_classes:
            continue
        bindings = component['bindings']
        bound = bindings['texture'] if component['class'] == 'Engine.SpriteEmitter' else bindings['mesh'] and bindings['primitiveMaterials']
        if not bound:
            return f'{CONVERTER_REFUSED_REASON_PREFIX}{component["object"]} has no converted resource'
    return None
