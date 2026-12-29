import os
import shutil

REMOVING_SCRATCH_FOLDER_SUFFIX = '.removing'


def folder_under_its_removing_name(scratch_folder):
    return scratch_folder if scratch_folder.name.endswith(REMOVING_SCRATCH_FOLDER_SUFFIX) else scratch_folder.with_name(
        scratch_folder.name + REMOVING_SCRATCH_FOLDER_SUFFIX)


def remove_scratch_folder(scratch_folder):
    removing_folder = folder_under_its_removing_name(scratch_folder)
    try:
        if removing_folder != scratch_folder:
            os.rename(scratch_folder, removing_folder)
        shutil.rmtree(removing_folder)
    except OSError:
        return False
    return True
