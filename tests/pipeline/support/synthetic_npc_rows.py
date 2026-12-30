from actors.actor_unit_inventory import NPC_MODEL_UNIT_KIND, conversion_unit_key
from actors.npc_family_clip_resolution import clip_names_file_bytes

SYNTHETIC_MESH = 'SyntheticMonsters.synthetic_m00'
SYNTHETIC_TEXTURE = 'SyntheticMonstersTex.synthetic_t00'
SYNTHETIC_CLIP_NAMES = ('synthetic_wait', 'synthetic_run')
SYNTHETIC_CLIP_NAMES_FILE = clip_names_file_bytes(SYNTHETIC_CLIP_NAMES)


def synthetic_npcgrp_row(npc_id, mesh=SYNTHETIC_MESH, textures=(SYNTHETIC_TEXTURE,), class_name='SyntheticMonster.synthetic'):
    return {'npc_id': npc_id, 'class_name': class_name, 'mesh_name': mesh,
            'texture_name': [{'param_texture_name': texture} for texture in textures]}


def synthetic_npcgrp_table(*rows):
    return {'source': 'system/npcgrp.dat', 'sourceSha256': 'a' * 64, 'data': {'data': len(rows), 'npc': list(rows)}}


def model_catalog_id_of(selection):
    return conversion_unit_key(NPC_MODEL_UNIT_KIND, selection)
