import hashlib
import json
import re

from .ue2 import FormatError, summary

NATIVE = {'.ukx', '.uax', '.usx', '.utx', '.unr', '.u', '.uix', '.usk'}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def json_bytes(value):
    return (json.dumps(value, indent=2, ensure_ascii=True, allow_nan=False) + '\n').encode('utf-8')


def file_hash(path):
    before = path.stat()
    result = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            result.update(block)
    after = path.stat()
    if (before.st_size, before.st_mtime_ns) != (after.st_size, after.st_mtime_ns):
        raise FormatError(f'Source changed while reading: {path}')
    return result.hexdigest()


def within(root, name):
    candidate = (root / name).resolve()
    if not candidate.is_relative_to(root) or candidate == root:
        raise FormatError(f'Path escapes its root: {name}')
    return candidate


def safe_output(client, path):
    path = path.resolve()
    if path.is_relative_to(client):
        raise FormatError('Output must be outside the read-only native client')
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.resolve().is_relative_to(client):
        raise FormatError('Output redirects into the read-only client')
    return path


def write_output(client, path, data):
    path = safe_output(client, path)
    with path.open('wb') as stream:
        stream.write(data)
    if file_hash(path) != digest(data):
        raise FormatError(f'Output verification failed: {path}')
    return {'file': path.name, 'bytes': len(data), 'sha256': digest(data)}


def inspect_header(path):
    with path.open('rb') as stream:
        prefix = stream.read(128)
    if path.suffix.lower() in NATIVE:
        try:
            return {'container': 'unreal-package', 'summary': summary(prefix, path.name), 'status': 'header-readable'}
        except (FormatError, UnicodeError) as error:
            return {'container': 'unsupported-native', 'status': 'unsupported', 'reason': str(error), 'prefixHex': prefix[:28].hex()}
    if path.suffix.lower() == '.ogg':
        container = 'ogg' if prefix[:4] == b'OggS' else 'l2sd' if prefix[:4] == b'L2SD' else 'unknown'
        return {'container': container, 'status': 'browser-container' if container == 'ogg' else 'decoder-required'}
    if path.suffix.lower() == '.dat':
        wrapper = prefix[:28].decode('utf-16le', errors='replace')
        return {'container': wrapper if re.fullmatch(r'Lineage2Ver\d{3}', wrapper) else 'unknown',
            'status': 'versioned-table-parser-required'}
    return {'status': 'catalog-only'}
