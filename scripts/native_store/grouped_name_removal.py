from __future__ import annotations

import ctypes
from ctypes import wintypes
import msvcrt
import os
import stat

from native_store.durable_cold_copies import FILE_SHARE_ALL, INVALID_HANDLE_VALUE, OPEN_EXISTING
from native_store.file_identity import file_identity
from native_store.identical_file_sharing import extended_length_path

DELETE_ACCESS = 0x00010000
FILE_READ_ATTRIBUTES_ACCESS = 0x80
SYNCHRONIZE_ACCESS = 0x00100000
FILE_FLAG_OPEN_REPARSE_POINT = 0x00200000
FILE_DISPOSITION_INFO_CLASS = 4


class FileDispositionInfo(ctypes.Structure):
    _fields_ = [('DeleteFile', wintypes.BOOLEAN)]


def kernel32_disposition_functions():
    kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel32.CreateFileW.argtypes = (wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, wintypes.LPVOID, wintypes.DWORD, wintypes.DWORD,
                                     wintypes.HANDLE)
    kernel32.CreateFileW.restype = wintypes.HANDLE
    kernel32.SetFileInformationByHandle.argtypes = (wintypes.HANDLE, ctypes.c_int, wintypes.LPVOID, wintypes.DWORD)
    kernel32.SetFileInformationByHandle.restype = wintypes.BOOL
    return kernel32


def opened_for_deletion(kernel32, path):
    handle = kernel32.CreateFileW(extended_length_path(path), DELETE_ACCESS | FILE_READ_ATTRIBUTES_ACCESS | SYNCHRONIZE_ACCESS, FILE_SHARE_ALL, None,
                                  OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT, None)
    if handle in (None, INVALID_HANDLE_VALUE):
        raise ctypes.WinError(ctypes.get_last_error())
    return msvcrt.open_osfhandle(handle, os.O_RDONLY)


def set_delete_disposition(kernel32, descriptor, delete):
    disposition = FileDispositionInfo(delete)
    if not kernel32.SetFileInformationByHandle(msvcrt.get_osfhandle(descriptor), FILE_DISPOSITION_INFO_CLASS, ctypes.byref(disposition),
                                               ctypes.sizeof(disposition)):
        raise ctypes.WinError(ctypes.get_last_error())


def refusal_of_opened_name(file, descriptor):
    status = os.fstat(descriptor)
    if (status.st_dev, status.st_ino, status.st_size, status.st_mtime_ns) != file.identity:
        return f'{file.path} changed after its cold copy'
    if status.st_file_attributes & stat.FILE_ATTRIBUTE_READONLY:
        return f'{file.path} is read-only'
    return None


def remove_name_group(group):
    kernel32, descriptors, marked = kernel32_disposition_functions(), [], []
    try:
        for file in group:
            try:
                descriptors.append(opened_for_deletion(kernel32, file.path))
            except OSError as error:
                return f'{file.path} cannot be opened for deletion: {error}'
            refusal = refusal_of_opened_name(file, descriptors[-1])
            if refusal is not None:
                return refusal
        for descriptor, file in zip(descriptors, group):
            try:
                set_delete_disposition(kernel32, descriptor, True)
            except OSError as error:
                for marked_descriptor in marked:
                    set_delete_disposition(kernel32, marked_descriptor, False)
                return f'{file.path} cannot be marked for deletion: {error}'
            marked.append(descriptor)
        return None
    finally:
        for descriptor in descriptors:
            os.close(descriptor)


def remove_name_groups(groups):
    removed, refused = [], []
    for group in groups:
        refusal = remove_name_group(group)
        if refusal is None and any(file_identity(file.path) is not None for file in group):
            refusal = 'a name of the group is still present after its removal'
        (removed if refusal is None else refused).append((group, refusal))
    return [group for group, _ in removed], [{'names': [file.relative for file in group], 'reason': refusal} for group, refusal in refused]
