import os

EXTENDED_LENGTH_PATH_PREFIX = '\\\\?\\'
NETWORK_PATH_PREFIX = '\\\\'


def extended_length_path(path):
    absolute_path = os.path.abspath(path)
    return absolute_path if absolute_path.startswith(NETWORK_PATH_PREFIX) else EXTENDED_LENGTH_PATH_PREFIX + absolute_path
