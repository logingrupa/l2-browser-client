import math
import re

from reference_client_guard import ENGINE_LIBRARY_RELATIVE_PATH
from reference_tree_lock_digest import reference_tree_lock_sha256

SUPPORTED_ASSET_MANIFEST_VERSIONS = (1, 2, 3)
ASSET_MANIFEST_VERSION = 3
ABSOLUTE_PATH_PATTERN = re.compile(r'^(/|[A-Za-z]:/)')
HEX_DIGEST_PATTERN = re.compile(r'^[a-f0-9]{64}$')


def upper_left_determinant(column_major_matrix):
    a, b, c = column_major_matrix[0], column_major_matrix[4], column_major_matrix[8]
    d, e, f = column_major_matrix[1], column_major_matrix[5], column_major_matrix[9]
    g, h, i = column_major_matrix[2], column_major_matrix[6], column_major_matrix[10]
    return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)


def require_finite_matrix(matrix):
    if not isinstance(matrix, list) or len(matrix) != 16 or not all(type(value) in (int, float) and math.isfinite(value) for value in matrix):
        raise ValueError('sourceToGltf must be 16 finite numbers in column-major order')


def asset_coordinates_record(source_to_gltf, source_units_per_metre):
    require_finite_matrix(source_to_gltf)
    if upper_left_determinant(source_to_gltf) >= 0:
        raise ValueError('sourceToGltf must flip handedness from the Z-up source into the right-handed glTF frame')
    if type(source_units_per_metre) not in (int, float) or not source_units_per_metre > 0:
        raise ValueError('sourceUnitsPerMetre must be a positive number')
    return {'unit': 'metre', 'sourceUnitsPerMetre': source_units_per_metre, 'handedness': 'right', 'upAxis': 'Y', 'sourceToGltf': list(source_to_gltf)}


def reference_client_build(lock):
    engine = lock.record(ENGINE_LIBRARY_RELATIVE_PATH)
    if engine is None or engine['class'] != 'equal' or not HEX_DIGEST_PATTERN.match(str(engine['importaSha256'])):
        raise ValueError(f'reference client lock does not record {ENGINE_LIBRARY_RELATIVE_PATH} as equal')
    return {'referenceTreeLockSha256': reference_tree_lock_sha256(lock.document), 'engineDllSha256': engine['importaSha256']}


def build_asset_manifest(*, identity, kind, source, client_build, limitations, animation_events, primary_file, coordinates=None, model_extras=None, files):
    if (kind == 'model') != (coordinates is not None):
        raise ValueError('Model packages carry coordinates; audio and texture packages carry none')
    manifest = {
        'schemaVersion': ASSET_MANIFEST_VERSION, 'id': 'interlude:' + identity, 'name': identity, 'kind': kind,
        'source': source, 'clientBuild': client_build, 'limitations': limitations, 'animationEvents': animation_events, 'files': files,
    }
    if kind == 'model':
        manifest['coordinates'] = coordinates
        manifest['model'] = {'file': primary_file, **(model_extras or {})}
    else:
        manifest['audio' if kind == 'audio' else 'image'] = {'file': primary_file}
    require_supported_asset_manifest(manifest)
    return manifest


def is_hex_digest(value):
    return isinstance(value, str) and HEX_DIGEST_PATTERN.match(value) is not None


def require_client_build_and_model_coordinates(manifest, version_label):
    client_build = manifest.get('clientBuild')
    if not isinstance(client_build, dict) or not is_hex_digest(client_build.get('referenceTreeLockSha256')) or not is_hex_digest(client_build.get('engineDllSha256')):
        raise ValueError(f'{version_label} needs clientBuild with the tree lock and Engine.dll SHA-256')
    if manifest.get('kind') != 'model':
        if 'coordinates' in manifest:
            raise ValueError(f'{version_label} records coordinates for models only')
        return
    coordinates = manifest.get('coordinates')
    if not isinstance(coordinates, dict) or coordinates.get('unit') != 'metre' or coordinates.get('handedness') != 'right' or coordinates.get('upAxis') != 'Y':
        raise ValueError(f'{version_label} model needs coordinates in metres, right-handed, Y up')
    units = coordinates.get('sourceUnitsPerMetre')
    if type(units) not in (int, float) or not units > 0:
        raise ValueError(f'{version_label} model needs a positive sourceUnitsPerMetre')
    require_finite_matrix(coordinates.get('sourceToGltf'))


def require_version_two_fields(manifest):
    path = manifest.get('source', {}).get('path')
    if not isinstance(path, dict) or not isinstance(path.get('host'), str) or not path['host'] or not isinstance(path.get('absolutePath'), str) or not ABSOLUTE_PATH_PATTERN.match(path['absolutePath']):
        raise ValueError('asset.json v2 needs source.path with host and absolutePath')
    if not is_hex_digest(manifest.get('converterVersion')):
        raise ValueError('asset.json v2 needs converterVersion as a SHA-256')
    require_client_build_and_model_coordinates(manifest, 'asset.json v2')


def require_version_three_fields(manifest):
    source = manifest.get('source')
    if not isinstance(source, dict) or 'path' in source or 'converterVersion' in manifest:
        raise ValueError('asset.json v3 holds no source.path and no converterVersion; the converter index record holds them')
    require_client_build_and_model_coordinates(manifest, 'asset.json v3')


def require_supported_asset_manifest(manifest):
    if not isinstance(manifest, dict) or manifest.get('schemaVersion') not in SUPPORTED_ASSET_MANIFEST_VERSIONS or type(manifest.get('schemaVersion')) is not int:
        raise ValueError(f'asset.json schemaVersion must be one of {SUPPORTED_ASSET_MANIFEST_VERSIONS}')
    if manifest['schemaVersion'] == 2:
        require_version_two_fields(manifest)
    if manifest['schemaVersion'] == 3:
        require_version_three_fields(manifest)
    return manifest
