from typing import NamedTuple

from actors.animation_clip_name_matching import AnimationClipNameError, archive_animation_clip_names
from actors.npc_requests import animation_reference_gap_reason, serialized_animation_reference
from native_actor_profiles import NATIVE_SKELETAL_MESH_EXPORT_KIND
from native_assets import MESH_ANIMATION_EXPORT_KIND

LISTED_DIFFERING_CLIP_NAME_COUNT = 3


class NpcModelAnimation(NamedTuple):
    reference: str | None
    gap_reason: str | None
    clip_names: tuple


def npc_model_animation(converter, mesh_name):
    _, package = converter.package(mesh_name.split('.', 1)[0])
    mesh_export = converter.select(package, mesh_name, NATIVE_SKELETAL_MESH_EXPORT_KIND)
    reference = serialized_animation_reference(package, mesh_export)
    gap_reason = animation_reference_gap_reason(reference, package.package_name)
    if gap_reason is not None:
        return NpcModelAnimation(reference, gap_reason, ())
    animation_export = converter.select(package, reference, MESH_ANIMATION_EXPORT_KIND)
    return NpcModelAnimation(reference, None, tuple(sorted({sequence['name'] for sequence in package.animation(animation_export)['sequences']})))


def require_converted_model_clip_names(archive_path, clip_names):
    converted_clip_names = set(archive_animation_clip_names(archive_path))
    differing_clip_names = sorted(converted_clip_names.symmetric_difference(clip_names))
    if differing_clip_names:
        raise AnimationClipNameError(f'the converted model clips differ from the native animation sequences in {len(differing_clip_names)} names, '
                                     f'first {differing_clip_names[:LISTED_DIFFERING_CLIP_NAME_COUNT]}')
