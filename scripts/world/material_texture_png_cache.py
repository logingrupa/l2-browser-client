import json
from pathlib import Path
import tempfile

from native_assets import UMODEL_SHA256, implementation_hash
from native_assets_lib.sha256_identity import SHA256_HEX_PATTERN
from native_store.canonical_json import canonical_json_bytes
from native_store.verified_file_writes import CatalogWriteError, immutable_write, sha256_hex

MATERIAL_TEXTURE_PNG_CACHE_FOLDER = 'material-texture-png-cache'
CACHE_RECORDS_FOLDER = 'records'
CACHED_PNGS_FOLDER = 'pngs'


class MaterialTexturePngCacheError(Exception):
    pass


def material_texture_png_cache_key(texture_object, package_sha256):
    return sha256_hex(canonical_json_bytes({'texture': texture_object.casefold(), 'packageSha256': package_sha256,
                                            'implementation': implementation_hash(), 'umodel': UMODEL_SHA256}))


def material_texture_png_cache_folder(converter):
    return Path(converter.output) / MATERIAL_TEXTURE_PNG_CACHE_FOLDER


def cached_png_path(cache_folder, png_sha256):
    return cache_folder / CACHED_PNGS_FOLDER / f'{png_sha256}.png'


def cache_record_path(cache_folder, texture_object, package_sha256):
    return cache_folder / CACHE_RECORDS_FOLDER / f'{material_texture_png_cache_key(texture_object, package_sha256)}.json'


def read_cache_record(record_path):
    try:
        record = json.loads(record_path.read_bytes())
    except json.JSONDecodeError as error:
        raise MaterialTexturePngCacheError(f'material texture PNG cache record is not JSON: {record_path}') from error
    if not (isinstance(record, dict) and isinstance(record.get('sha256'), str) and SHA256_HEX_PATTERN.fullmatch(record['sha256'])
            and type(record.get('bytes')) is int):
        raise MaterialTexturePngCacheError(f'material texture PNG cache record is malformed: {record_path}')
    return record


def read_cached_png(cache_folder, record_path):
    record = read_cache_record(record_path)
    png_path = cached_png_path(cache_folder, record['sha256'])
    png = png_path.read_bytes() if png_path.is_file() else None
    if png is None or len(png) != record['bytes'] or sha256_hex(png) != record['sha256']:
        raise MaterialTexturePngCacheError(f'cached material texture PNG {png_path} is missing or differs from its record {record_path}')
    return png


def write_cached_png(cache_folder, record_path, png):
    png_sha256 = sha256_hex(png)
    try:
        immutable_write(cached_png_path(cache_folder, png_sha256), png)
        immutable_write(record_path, canonical_json_bytes({'sha256': png_sha256, 'bytes': len(png)}))
    except CatalogWriteError as error:
        raise MaterialTexturePngCacheError(str(error)) from error


def cached_material_texture_png(converter, texture_object, package_sha256):
    cache_folder = material_texture_png_cache_folder(converter)
    record_path = cache_record_path(cache_folder, texture_object, package_sha256)
    if record_path.is_file():
        return read_cached_png(cache_folder, record_path)
    with tempfile.TemporaryDirectory(dir=converter.output) as work:
        png, _, _ = converter.texture(Path(work), texture_object)
    write_cached_png(cache_folder, record_path, png)
    return png
