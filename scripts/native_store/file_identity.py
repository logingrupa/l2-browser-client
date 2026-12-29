import os

DEVICE_POSITION, FILE_INDEX_POSITION, SIZE_POSITION = 0, 1, 2


def file_identity(path):
    try:
        status = os.stat(path)
    except OSError:
        return None
    return status.st_dev, status.st_ino, status.st_size, status.st_mtime_ns
