import io
import json
from pathlib import Path
import re
import string
import struct
import zipfile

IDENTIFIER_PATTERN = re.compile(r'[A-Za-z_][A-Za-z_0-9]*')
ASCII_UPPERCASE_TO_LOWERCASE = str.maketrans(string.ascii_uppercase, string.ascii_lowercase)
GLB_MAGIC, GLB_JSON_CHUNK_KIND = 0x46546c67, 0x4e4f534a
CLIP_NAME_CASE_RULE = ('Clip names match their native sequence ASCII case-insensitively: Engine GetAnimNamed 0x106b3b70 compares FName indices, '
                       'and Core FName hash 0x1014fa60 uppercases a-z (RM-9, verified-animation-name-resolution.md); a case-only binding follows that rule.')


class AnimationClipNameError(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise AnimationClipNameError(message)


def ascii_case_folded(name):
    return name.translate(ASCII_UPPERCASE_TO_LOWERCASE)


def bound_family_clip(value, clips):
    if value is None:
        return 'no-family-value', None, []
    if not isinstance(value, str) or IDENTIFIER_PATTERN.fullmatch(value) is None:
        return 'unsupported-syntax', None, []
    matches = [name for name in clips if ascii_case_folded(name) == ascii_case_folded(value)]
    if not matches:
        return 'missing-clip', None, []
    if len(matches) != 1:
        return 'ambiguous', None, matches
    return ('exact' if matches[0] == value else 'case-only'), matches[0], matches


def glb_animation_clip_names(glb):
    require(len(glb) >= 28 and struct.unpack_from('<3I', glb) == (GLB_MAGIC, 2, len(glb)), 'Invalid model GLB header')
    length, kind = struct.unpack_from('<2I', glb, 12)
    require(kind == GLB_JSON_CHUNK_KIND and 20 + length <= len(glb), 'Invalid model GLB JSON chunk')
    try:
        document = json.loads(glb[20:20 + length])
    except ValueError as error:
        raise AnimationClipNameError(f'Invalid model GLB JSON: {error}') from error
    require(isinstance(document, dict) and isinstance(document.get('animations', []), list), 'Invalid model GLB animations')
    names = [animation.get('name') if isinstance(animation, dict) else None for animation in document.get('animations', [])]
    require(all(isinstance(name, str) and name for name in names) and len(set(names)) == len(names), 'Missing or duplicate clip names')
    return names


def archive_animation_clip_names(archive_path):
    try:
        with zipfile.ZipFile(io.BytesIO(Path(archive_path).read_bytes())) as archive:
            manifest = json.loads(archive.read('asset.json'))
            return glb_animation_clip_names(archive.read(manifest['model']['file']))
    except zipfile.BadZipFile as error:
        raise AnimationClipNameError(f'Model archive is not a zip archive: {error}') from error
    except (KeyError, TypeError) as error:
        raise AnimationClipNameError(f'Model archive names no readable model entry: {error}') from error
    except json.JSONDecodeError as error:
        raise AnimationClipNameError(f'Model archive asset.json is not JSON: {error}') from error
