from __future__ import annotations

import ctypes
from ctypes import wintypes
import os
from pathlib import Path
import re

from native_store.durable_cold_copies import INVALID_HANDLE_VALUE, OPEN_EXISTING

IOCTL_STORAGE_QUERY_PROPERTY = 0x2D1400
STORAGE_DEVICE_SEEK_PENALTY_PROPERTY = 7
PROPERTY_STANDARD_QUERY = 0
FILE_SHARE_READ_AND_WRITE = 0x3
QUERY_WITHOUT_DATA_ACCESS = 0
DRIVE_LETTER_PATTERN = re.compile(r'^[A-Za-z]:$')


class StoragePropertyQuery(ctypes.Structure):
    _fields_ = [('PropertyId', wintypes.DWORD), ('QueryType', wintypes.DWORD), ('AdditionalParameters', ctypes.c_ubyte * 1)]


class DeviceSeekPenaltyDescriptor(ctypes.Structure):
    _fields_ = [('Version', wintypes.DWORD), ('Size', wintypes.DWORD), ('IncursSeekPenalty', wintypes.BOOLEAN)]


SEEK_PENALTY_REPLY_BYTES = DeviceSeekPenaltyDescriptor.IncursSeekPenalty.offset + DeviceSeekPenaltyDescriptor.IncursSeekPenalty.size


def kernel32_device_functions():
    kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel32.CreateFileW.argtypes = (wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, wintypes.LPVOID, wintypes.DWORD, wintypes.DWORD,
                                     wintypes.HANDLE)
    kernel32.CreateFileW.restype = wintypes.HANDLE
    kernel32.DeviceIoControl.argtypes = (wintypes.HANDLE, wintypes.DWORD, wintypes.LPVOID, wintypes.DWORD, wintypes.LPVOID, wintypes.DWORD,
                                         ctypes.POINTER(wintypes.DWORD), wintypes.LPVOID)
    kernel32.DeviceIoControl.restype = wintypes.BOOL
    kernel32.CloseHandle.argtypes = (wintypes.HANDLE,)
    kernel32.CloseHandle.restype = wintypes.BOOL
    return kernel32


def drive_incurs_seek_penalty(drive):
    if not isinstance(drive, str) or DRIVE_LETTER_PATTERN.fullmatch(drive) is None:
        raise OSError(f'{drive!r} is not a drive letter')
    kernel32 = kernel32_device_functions()
    handle = kernel32.CreateFileW(f'\\\\.\\{drive}', QUERY_WITHOUT_DATA_ACCESS, FILE_SHARE_READ_AND_WRITE, None, OPEN_EXISTING, 0, None)
    if handle in (None, INVALID_HANDLE_VALUE):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        query, descriptor, returned_bytes = StoragePropertyQuery(STORAGE_DEVICE_SEEK_PENALTY_PROPERTY, PROPERTY_STANDARD_QUERY), DeviceSeekPenaltyDescriptor(), wintypes.DWORD()
        if not kernel32.DeviceIoControl(handle, IOCTL_STORAGE_QUERY_PROPERTY, ctypes.byref(query), ctypes.sizeof(query), ctypes.byref(descriptor),
                                        ctypes.sizeof(descriptor), ctypes.byref(returned_bytes), None):
            raise ctypes.WinError(ctypes.get_last_error())
        if returned_bytes.value < SEEK_PENALTY_REPLY_BYTES or descriptor.Size < SEEK_PENALTY_REPLY_BYTES:
            raise OSError(f'{drive} answered the seek penalty query with {returned_bytes.value} bytes of a {descriptor.Size} byte descriptor')
        return bool(descriptor.IncursSeekPenalty)
    finally:
        kernel32.CloseHandle(handle)


def nearest_existing_location(location):
    for candidate in (location, *location.parents):
        if os.path.lexists(candidate):
            return candidate
    raise OSError(f'no part of {location} exists')


def redirection_of(location):
    existing = nearest_existing_location(Path(os.path.abspath(location)))
    real_location = os.path.realpath(existing, strict=True)
    if os.path.normcase(real_location) != os.path.normcase(str(existing)):
        return real_location
    if os.stat(existing).st_dev != os.stat(existing.anchor).st_dev:
        return f'a volume mounted under {existing.anchor}'
    return None
