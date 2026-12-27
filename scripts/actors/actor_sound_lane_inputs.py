from pathlib import Path

ACTOR_SOUND_TABLES_FOLDER = 'work/actor-sounds/tables'
ACTOR_SOUND_DECODED_TABLES_FOLDER = f'{ACTOR_SOUND_TABLES_FOLDER}/decoded'
ACTOR_SOUND_RECIPE_FILE_NAME = 'recipe.json'


def original_table_input_path(lane_folder, source_sha256, table_name):
    return Path(lane_folder) / ACTOR_SOUND_TABLES_FOLDER / source_sha256 / f'{table_name}.dat'


def decoded_table_input_path(lane_folder, decoded_sha256, table_name):
    return Path(lane_folder) / ACTOR_SOUND_DECODED_TABLES_FOLDER / decoded_sha256 / f'{table_name}.json'


def config_file_input_path(lane_folder, config_sha256, config_file_name):
    return Path(lane_folder) / ACTOR_SOUND_TABLES_FOLDER / config_sha256 / config_file_name
