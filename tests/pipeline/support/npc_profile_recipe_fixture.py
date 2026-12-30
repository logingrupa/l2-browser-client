import json
from pathlib import Path

from actors.npc_family_clip_resolution import clip_names_file_bytes
from actors.npc_profile_model_clip_pins import MODEL_CATALOG_ID_FIELD, recipe_with_model_clip_names

REPOSITORY_ROOT = Path(__file__).resolve().parents[3]
SYNTHETIC_MODEL_CATALOG_ID = 'npc-model:' + 'c' * 64
SYNTHETIC_CLIP_NAMES_FILE = clip_names_file_bytes(['synthetic_run', 'synthetic_wait'])


def committed_npc_profiles_recipe():
    return json.loads((REPOSITORY_ROOT / 'recipes/native-npc-profiles.json').read_text())


def committed_npc_profiles_recipe_with_synthetic_model(clip_names_file=SYNTHETIC_CLIP_NAMES_FILE):
    value = committed_npc_profiles_recipe()
    value['profiles'][0][MODEL_CATALOG_ID_FIELD] = SYNTHETIC_MODEL_CATALOG_ID
    return recipe_with_model_clip_names(value, {SYNTHETIC_MODEL_CATALOG_ID: clip_names_file})
