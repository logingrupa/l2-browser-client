from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPOSITORY_ROOT / 'scripts'))

from actors import npc_model_clip_names
import native_assets
from native_actor_profiles import NATIVE_SKELETAL_MESH_EXPORT_KIND

NATIVE_SEQUENCE_NAMES = ('synthetic_wait', 'synthetic_run', 'synthetic_wait')


class SyntheticConverter:
    def __init__(self):
        self.selected_kinds = []

    def package(self, package_name):
        return Path(package_name), SimpleNamespace(package_name=package_name,
                                                   animation=lambda export: {'sequences': [{'name': name} for name in NATIVE_SEQUENCE_NAMES]})

    def select(self, package, name, class_name):
        self.selected_kinds.append(class_name)
        return {'object': name, 'className': class_name}


class NpcModelAnimationTests(unittest.TestCase):
    def test_the_clip_names_are_the_sorted_unique_sequence_names_of_the_mesh_serialized_animation(self):
        with patch.object(npc_model_clip_names, 'serialized_animation_reference', return_value='LineageMonsters.synthetic_anim'):
            animation = npc_model_clip_names.npc_model_animation(SyntheticConverter(), 'LineageMonsters.alpha_m00')
        self.assertEqual(animation, npc_model_clip_names.NpcModelAnimation('LineageMonsters.synthetic_anim', None, ('synthetic_run', 'synthetic_wait')))

    def test_an_animation_outside_the_mesh_package_is_its_gap_reason_with_no_clip_names(self):
        with patch.object(npc_model_clip_names, 'serialized_animation_reference', return_value='OtherAnimations.synthetic_anim'):
            animation = npc_model_clip_names.npc_model_animation(SyntheticConverter(), 'LineageMonsters.alpha_m00')
        self.assertEqual(animation, npc_model_clip_names.NpcModelAnimation('OtherAnimations.synthetic_anim', 'animation-outside-mesh-package:OtherAnimations', ()))

    def test_the_animation_export_is_selected_with_the_mesh_animation_kind_the_converter_selects_for_its_model_clips(self):
        converter = SyntheticConverter()
        with patch.object(npc_model_clip_names, 'serialized_animation_reference', return_value='LineageMonsters.synthetic_anim'):
            npc_model_clip_names.npc_model_animation(converter, 'LineageMonsters.alpha_m00')
        self.assertEqual(converter.selected_kinds, [NATIVE_SKELETAL_MESH_EXPORT_KIND, native_assets.MESH_ANIMATION_EXPORT_KIND])
        self.assertIs(npc_model_clip_names.MESH_ANIMATION_EXPORT_KIND, native_assets.MESH_ANIMATION_EXPORT_KIND)


if __name__ == '__main__':
    unittest.main()
