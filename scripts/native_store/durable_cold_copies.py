from __future__ import annotations

import ctypes
from ctypes import wintypes
import hashlib
import os
from pathlib import Path
import tempfile

from native_store.identical_file_sharing import extended_length_path
from native_store.store_file_copy import write_hashed_source_chunks

GENERIC_READ = 0x80000000
GENERIC_WRITE = 0x40000000
FILE_SHARE_ALL = 0x7
OPEN_EXISTING = 3
FILE_FLAG_BACKUP_SEMANTICS = 0x02000000
FILE_FLAG_NO_BUFFERING = 0x20000000
FILE_FLAG_SEQUENTIAL_SCAN = 0x08000000
INVALID_HANDLE_VALUE = wintypes.HANDLE(-1).value
MEM_COMMIT_AND_RESERVE = 0x3000
MEM_RELEASE = 0x8000
PAGE_READWRITE = 0x04
UNBUFFERED_READ_BYTES = 1024 * 1024


class DurableCopyError(ValueError):
    pass


def kernel32_file_functions():
    kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel32.CreateFileW.argtypes = (wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, wintypes.LPVOID, wintypes.DWORD, wintypes.DWORD,
                                     wintypes.HANDLE)
    kernel32.CreateFileW.restype = wintypes.HANDLE
    kernel32.ReadFile.argtypes = (wintypes.HANDLE, wintypes.LPVOID, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD), wintypes.LPVOID)
    kernel32.ReadFile.restype = wintypes.BOOL
    kernel32.FlushFileBuffers.argtypes = (wintypes.HANDLE,)
    kernel32.FlushFileBuffers.restype = wintypes.BOOL
    kernel32.CloseHandle.argtypes = (wintypes.HANDLE,)
    kernel32.CloseHandle.restype = wintypes.BOOL
    kernel32.VirtualAlloc.argtypes = (wintypes.LPVOID, ctypes.c_size_t, wintypes.DWORD, wintypes.DWORD)
    kernel32.VirtualAlloc.restype = wintypes.LPVOID
    kernel32.VirtualFree.argtypes = (wintypes.LPVOID, ctypes.c_size_t, wintypes.DWORD)
    kernel32.VirtualFree.restype = wintypes.BOOL
    return kernel32


def opened_handle(kernel32, path, access, flags):
    handle = kernel32.CreateFileW(extended_length_path(path), access, FILE_SHARE_ALL, None, OPEN_EXISTING, flags, None)
    if handle in (None, INVALID_HANDLE_VALUE):
        raise ctypes.WinError(ctypes.get_last_error())
    return handle


def flush_directory(path):
    kernel32 = kernel32_file_functions()
    handle = opened_handle(kernel32, path, GENERIC_READ | GENERIC_WRITE, FILE_FLAG_BACKUP_SEMANTICS)
    try:
        if not kernel32.FlushFileBuffers(handle):
            raise ctypes.WinError(ctypes.get_last_error())
    finally:
        kernel32.CloseHandle(handle)


def sha256_of_file_from_disk(path):
    kernel32 = kernel32_file_functions()
    handle = opened_handle(kernel32, path, GENERIC_READ, FILE_FLAG_NO_BUFFERING | FILE_FLAG_SEQUENTIAL_SCAN)
    buffer = kernel32.VirtualAlloc(None, UNBUFFERED_READ_BYTES, MEM_COMMIT_AND_RESERVE, PAGE_READWRITE)
    if not buffer:
        kernel32.CloseHandle(handle)
        raise ctypes.WinError(ctypes.get_last_error())
    digest, bytes_read = hashlib.sha256(), wintypes.DWORD()
    try:
        while True:
            if not kernel32.ReadFile(handle, buffer, UNBUFFERED_READ_BYTES, ctypes.byref(bytes_read), None):
                raise ctypes.WinError(ctypes.get_last_error())
            if bytes_read.value == 0:
                return digest.hexdigest()
            digest.update(ctypes.string_at(buffer, bytes_read.value))
    finally:
        kernel32.VirtualFree(buffer, 0, MEM_RELEASE)
        kernel32.CloseHandle(handle)


def write_durable_bytes(path, payload):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=path.name + '.', suffix='.tmp', delete=False) as temporary_file:
        temporary = Path(temporary_file.name)
        temporary_file.write(payload)
        temporary_file.flush()
        os.fsync(temporary_file.fileno())
    try:
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)
    flush_directory(path.parent)
    if sha256_of_file_from_disk(path) != hashlib.sha256(payload).hexdigest():
        raise DurableCopyError(f'{path} reads back from disk with other bytes than were written')


def copy_with_verified_sha256(source_path, destination, modification_time_ns, pinned_sha256, expected_byte_count):
    source_sha256 = sha256_of_file_from_disk(source_path)
    if pinned_sha256 is not None and source_sha256 != pinned_sha256:
        raise DurableCopyError(f'{source_path} hashes to {source_sha256}, not its pin {pinned_sha256}; nothing of it was copied')
    return copy_with_expected_sha256(source_path, destination, modification_time_ns, pinned_sha256 or source_sha256, expected_byte_count)


def copy_with_expected_sha256(source_path, destination, modification_time_ns, expected_sha256, expected_byte_count):
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=destination.parent, prefix=destination.name + '.', suffix='.tmp', delete=False) as temporary_file:
        temporary = Path(temporary_file.name)
        copied_sha256 = write_hashed_source_chunks(source_path, temporary_file)
        temporary_file.flush()
        os.fsync(temporary_file.fileno())
        copied_byte_count = os.fstat(temporary_file.fileno()).st_size
    try:
        if copied_byte_count != expected_byte_count:
            raise DurableCopyError(f'{source_path} was copied as {copied_byte_count} bytes, not the planned {expected_byte_count}')
        if copied_sha256 != expected_sha256:
            raise DurableCopyError(f'{source_path} changed while it was copied or its cached pages differ from the disk: the copy hashes to '
                                   f'{copied_sha256}, the disk to {expected_sha256}')
        os.utime(temporary, ns=(modification_time_ns, modification_time_ns))
        os.replace(temporary, destination)
    finally:
        temporary.unlink(missing_ok=True)
    return expected_sha256


def reusable_cold_copy_sha256(source_path, cold_copy, pinned_sha256, expected_byte_count):
    if not (cold_copy.is_file() and cold_copy.stat().st_size == expected_byte_count):
        return None
    source_sha256 = sha256_of_file_from_disk(source_path)
    if pinned_sha256 is not None and source_sha256 != pinned_sha256:
        raise DurableCopyError(f'{source_path} hashes to {source_sha256}, not its pin {pinned_sha256}; nothing of it was copied')
    return source_sha256 if sha256_of_file_from_disk(cold_copy) == source_sha256 else None


def flush_folders_of(paths, require_before_next_window):
    for folder in sorted({path.parent for path in paths}, key=lambda folder: len(folder.parts), reverse=True):
        require_before_next_window()
        flush_directory(folder)


def copies_that_read_back_otherwise(copies_by_path, require_before_next_window):
    flush_folders_of(copies_by_path, require_before_next_window)
    mismatches = {}
    for path, expected_sha256 in copies_by_path.items():
        require_before_next_window()
        disk_sha256 = sha256_of_file_from_disk(path)
        if disk_sha256 != expected_sha256:
            mismatches[path] = f'the cold copy {path} reads back from disk as {disk_sha256}, not {expected_sha256}'
    return mismatches


def require_copies_on_disk(copies_by_path, require_before_next_window):
    mismatches = copies_that_read_back_otherwise(copies_by_path, require_before_next_window)
    if mismatches:
        raise DurableCopyError('; '.join(mismatches.values()))
