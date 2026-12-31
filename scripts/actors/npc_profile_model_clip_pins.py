from actors.npc_family_clip_resolution import clip_names_of_file_bytes
from native_assets_lib.sha256_identity import sha256_hex_digest
from native_catalog.ue2 import FormatError

MODEL_CATALOG_ID_FIELD = 'modelCatalogId'
MODEL_CLIP_NAMES_FIELD = 'modelClipNames'


def recipe_with_model_clip_names(recipe, clip_names_files_by_model_catalog_id):
    model_catalog_ids = sorted({profile[MODEL_CATALOG_ID_FIELD] for profile in recipe['profiles']})
    return {**recipe, MODEL_CLIP_NAMES_FIELD: {model_catalog_id: sha256_hex_digest(clip_names_files_by_model_catalog_id[model_catalog_id])
                                               for model_catalog_id in model_catalog_ids}}


def recipe_of_resolvable_profiles(recipe, resolvable_npc_ids, clip_names_files_by_model_catalog_id):
    return recipe_with_model_clip_names({**recipe, 'profiles': [profile for profile in recipe['profiles'] if profile['npcId'] in resolvable_npc_ids]},
                                        clip_names_files_by_model_catalog_id)


def model_clip_names_of_files(recipe, clip_names_files_by_model_catalog_id):
    pinned_sha256s = recipe.get(MODEL_CLIP_NAMES_FIELD, {})
    if set(clip_names_files_by_model_catalog_id) != set(pinned_sha256s):
        raise FormatError('NPC profile clip-names files must cover exactly the recipe modelClipNames')
    for model_catalog_id, payload in clip_names_files_by_model_catalog_id.items():
        if sha256_hex_digest(payload) != pinned_sha256s[model_catalog_id]:
            raise FormatError(f'{model_catalog_id} clip-names.json differs from the recipe modelClipNames sha256')
    return {model_catalog_id: clip_names_of_file_bytes(payload) for model_catalog_id, payload in clip_names_files_by_model_catalog_id.items()}
