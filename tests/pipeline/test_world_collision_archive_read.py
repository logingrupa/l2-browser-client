from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from support.converted_model_fixture import converted_model_glb, write_stored_model_archive
from world import collision_step
from world.static_collision_sources import model_slot_properties, static_mesh_collision_triangles


class PlacementCollisionArchiveReadTests(unittest.TestCase):
    def test_placement_collision_reads_the_static_mesh_glb_from_its_pinned_archive(self):
        with tempfile.TemporaryDirectory() as folder:
            store_root, glb = Path(folder), converted_model_glb([True, False])
            archive_pin = write_stored_model_archive(store_root, glb)
            actor = {'object': '16_25.StaticMeshActor9', 'exportIndex': 9, 'staticMesh': {'object': 'Rock_S.Rock'}}
            context = {'storeRoot': store_root, 'requests': {}, 'classEvidence': None, 'mapSources': None, 'rules': None,
                       'staticMeshes': {'models': [{'id': 'interlude:Rock_S.Rock', 'archive': archive_pin}], 'authorSlotDrawRejected': [],
                                        'chunks': {'chunk-0-0': {'models': [{'id': 'interlude:Rock_S.Rock', 'placements': [{'sourceActor': actor['object']}]}],
                                                                 'gapRows': []}}}}
            decision = {'decision': 'slots', 'slots': [0], 'evidence': []}
            with patch.object(collision_step, 'live_static_mesh_actors', return_value=([actor], [])), \
                    patch.object(collision_step, 'static_mesh_selectors', return_value=None), \
                    patch.object(collision_step, 'placement_matrix', return_value=([[1.0, 0.0, 0.0, 0.0]] * 4, [])), \
                    patch.object(collision_step, 'decide_placement_collision', return_value=decision) as decide:
                _, meshes_by_chunk, _ = collision_step.placement_records(context, [actor], None)
        self.assertEqual(decide.call_args.args[2], model_slot_properties(glb))
        self.assertEqual(meshes_by_chunk['chunk-0-0'][('interlude:Rock_S.Rock', (0,))]['positions'], static_mesh_collision_triangles(glb, {0})[0])


if __name__ == '__main__':
    unittest.main()
