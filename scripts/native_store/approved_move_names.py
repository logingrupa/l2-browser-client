from __future__ import annotations

from pathlib import Path

from native_store.cold_file_moves import ColdArtifactsError
from native_store.durable_cold_copies import write_durable_bytes
from native_store.verified_file_writes import sha256_hex

APPROVED_NAME_FIELD_COUNT = 3
REPORTED_UNAPPROVED_NAME_COUNT = 10


def move_names_bytes(files):
    return ''.join(f'{file.relative}\t{file.byte_count}\t{file.link_count}\n' for file in sorted(files, key=lambda file: file.relative)).encode('utf-8')


def write_move_names(names_path, files):
    payload = move_names_bytes(files)
    write_durable_bytes(Path(names_path), payload)
    return {'namesFile': Path(names_path).as_posix(), 'namesSha256': sha256_hex(payload), 'names': len(files)}


def read_approved_move_names(names_path, expected_sha256):
    payload = Path(names_path).read_bytes()
    if sha256_hex(payload) != expected_sha256:
        raise ColdArtifactsError(f'the approved names file {names_path} is {sha256_hex(payload)}, not the reviewed {expected_sha256}; nothing moves')
    approved = {}
    for line in payload.decode('utf-8').splitlines():
        fields = line.split('\t')
        if len(fields) != APPROVED_NAME_FIELD_COUNT:
            raise ColdArtifactsError(f'the approved names file {names_path} has a malformed line: {line!r}')
        approved[fields[0]] = (int(fields[1]), int(fields[2]))
    return approved


def require_approved_move_names(files, names_path, expected_sha256):
    approved = read_approved_move_names(names_path, expected_sha256)
    unapproved = [f'{file.relative} (bytes {file.byte_count}, links {file.link_count})' for file in files
                  if file.relative not in approved or approved[file.relative][0] != file.byte_count or file.link_count > approved[file.relative][1]]
    if unapproved:
        listed = ', '.join(unapproved[:REPORTED_UNAPPROVED_NAME_COUNT])
        raise ColdArtifactsError(f'{len(unapproved)} names this move would take are not in the approved list with the same bytes and no more '
                                 f'links; nothing moves: {listed}')
    return len(approved) - len(files)
