from __future__ import annotations

import ctypes
from ctypes import wintypes
from pathlib import Path

from native_store.identical_file_sharing import extended_length_path

ERROR_MORE_DATA = 234
ERROR_HANDLE_EOF = 38
INVALID_HANDLE_VALUE = wintypes.HANDLE(-1).value
FIRST_LINK_NAME_BUFFER_CHARACTERS = 512
VOLUME_PATH_BUFFER_CHARACTERS = 1024


def kernel32_link_name_functions():
    kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel32.FindFirstFileNameW.argtypes = (wintypes.LPCWSTR, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD), wintypes.LPWSTR)
    kernel32.FindFirstFileNameW.restype = wintypes.HANDLE
    kernel32.FindNextFileNameW.argtypes = (wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD), wintypes.LPWSTR)
    kernel32.FindNextFileNameW.restype = wintypes.BOOL
    kernel32.FindClose.argtypes = (wintypes.HANDLE,)
    kernel32.FindClose.restype = wintypes.BOOL
    kernel32.GetVolumePathNameW.argtypes = (wintypes.LPCWSTR, wintypes.LPWSTR, wintypes.DWORD)
    kernel32.GetVolumePathNameW.restype = wintypes.BOOL
    return kernel32


def volume_root_of(kernel32, path):
    buffer = ctypes.create_unicode_buffer(VOLUME_PATH_BUFFER_CHARACTERS)
    if not kernel32.GetVolumePathNameW(str(path), buffer, VOLUME_PATH_BUFFER_CHARACTERS):
        raise ctypes.WinError(ctypes.get_last_error())
    return Path(buffer.value)


def is_found_handle(outcome):
    return outcome not in (None, 0, INVALID_HANDLE_VALUE)


def next_link_name(find_call):
    character_count = wintypes.DWORD(FIRST_LINK_NAME_BUFFER_CHARACTERS)
    while True:
        buffer = ctypes.create_unicode_buffer(character_count.value)
        outcome = find_call(ctypes.byref(character_count), buffer)
        if is_found_handle(outcome):
            return outcome, buffer.value
        error = ctypes.get_last_error()
        if error != ERROR_MORE_DATA:
            return None, error


def hard_link_paths(path):
    kernel32 = kernel32_link_name_functions()
    volume_root = volume_root_of(kernel32, path)
    handle, first_name = next_link_name(lambda count, buffer: kernel32.FindFirstFileNameW(extended_length_path(path), 0, count, buffer))
    if handle is None:
        raise ctypes.WinError(first_name)
    names = [first_name]
    try:
        while True:
            found, name = next_link_name(lambda count, buffer: kernel32.FindNextFileNameW(handle, count, buffer))
            if not found:
                if name != ERROR_HANDLE_EOF:
                    raise ctypes.WinError(name)
                break
            names.append(name)
    finally:
        kernel32.FindClose(handle)
    return sorted(volume_root / name.lstrip('\\') for name in names)
