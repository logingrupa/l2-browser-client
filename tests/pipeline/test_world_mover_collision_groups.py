from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_store.verified_file_writes import StorePayloadIntegrityError
from support.converted_model_fixture import converted_model_glb, write_stored_model_archive
from test_world_mover_step import TILE_ID
from world.collision_payload_groups import movr_arrays
from world.collision_step import mover_slot_records
from world.static_placement_plan import ChunkRectangle

CHUNK_GRID_TILE_ID = '20_18'
SLOT_ROWS = [[1.0, 0.0, 0.0, 0.0], [0.0, 1.0, 0.0, 0.0], [0.0, 0.0, 1.0, 0.0], [10.0, 20.0, 30.0, 1.0]]
OPEN_ROWS = [[1.0, 0.0, 0.0, 0.0], [0.0, 1.0, 0.0, 0.0], [0.0, 0.0, 1.0, 0.0], [10.0, 20.0, 166.0, 1.0]]


def product_mover(index, decision, slots, archive_pin, origin=(100.0, 100.0, 0.0)):
    return {'id': f'interlude:{TILE_ID}.Mover{index}', 'object': f'{TILE_ID}.Mover{index}', 'exportIndex': index,
            'modelId': 'interlude:fixture_s.Door', 'archive': archive_pin, 'origin': list(origin),
            'closedSourceRows': SLOT_ROWS, 'openSourceRows': OPEN_ROWS,
            'collision': {'decision': decision, 'slots': list(slots), 'evidence': [] if decision == 'slots' else ['rule-disagreement:bStatic']}}


class MoverCollisionGroupTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.store_root = Path(self.temporary.name)
        self.archive_pin = write_stored_model_archive(self.store_root, converted_model_glb([True, False, True]))
        self.rectangles = [ChunkRectangle('chunk-0-0', (0.0, 0.0), (1000.0, 1000.0))]

    def tearDown(self):
        self.temporary.cleanup()

    def test_a_slots_decision_adds_one_movr_record_per_listed_slot_with_both_matrices_in_source_units(self):
        movers = {'movers': [product_mover(5, 'slots', [0, 2], self.archive_pin), product_mover(9, 'gap', [], self.archive_pin)]}
        movers_by_chunk, decisions = mover_slot_records({'storeRoot': self.store_root, 'tileId': CHUNK_GRID_TILE_ID}, movers, self.rectangles, {})
        records = movers_by_chunk['chunk-0-0']
        self.assertEqual([(record['moverId'], record['slot'], record['collisionSource']) for record in records],
                         [(f'interlude:{TILE_ID}.Mover5', 0, 'static-slot-enable-collision'), (f'interlude:{TILE_ID}.Mover5', 2, 'static-slot-enable-collision')])
        self.assertEqual([record['closedMatrix'] for record in records], [SLOT_ROWS, SLOT_ROWS])
        self.assertEqual([record['openMatrix'] for record in records], [OPEN_ROWS, OPEN_ROWS])
        self.assertEqual([decision['decision'] for decision in decisions], ['slots', 'gap'])
        arrays = {array.name: array.values for array in movr_arrays(records)}
        self.assertEqual((arrays['MOVR.exportIndex'], arrays['MOVR.slot'], arrays['MOVR.collisionSource']), ((5, 5), (0, 2), (0, 0)))
        self.assertEqual(len(arrays['MOVR.closedMatrix']), 32)
        self.assertEqual(arrays['MOVR.openMatrix'][14], 166.0)

    def test_a_gap_decision_adds_no_movr_record_and_keeps_the_gap_for_one_collision_unreadable_row(self):
        movers_by_chunk, decisions = mover_slot_records({'storeRoot': self.store_root, 'tileId': CHUNK_GRID_TILE_ID}, {'movers': [product_mover(9, 'gap', [], self.archive_pin)]}, self.rectangles, {})
        self.assertEqual(movers_by_chunk, {})
        self.assertEqual([(decision['decision'], decision['object']) for decision in decisions], [('gap', f'{TILE_ID}.Mover9')])

    def test_a_slots_mover_outside_the_chunk_grid_becomes_a_gap(self):
        movers_by_chunk, decisions = mover_slot_records({'storeRoot': self.store_root, 'tileId': CHUNK_GRID_TILE_ID},
                                                        {'movers': [product_mover(5, 'slots', [0], self.archive_pin, origin=(5000.0, 5000.0, 0.0))]}, self.rectangles, {})
        self.assertEqual(movers_by_chunk, {})
        self.assertEqual((decisions[0]['decision'], decisions[0]['evidence']), ('gap', ['chunk:outside-grid']))

    def test_mover_meshes_are_never_merged_with_a_static_placement_of_the_same_model(self):
        meshes_by_chunk = {'chunk-0-0': {('interlude:fixture_s.Door', (0,)): {'index': 0}}}
        movers_by_chunk, _ = mover_slot_records({'storeRoot': self.store_root, 'tileId': CHUNK_GRID_TILE_ID}, {'movers': [product_mover(5, 'slots', [0], self.archive_pin)]}, self.rectangles,
                                                meshes_by_chunk)
        self.assertEqual(movers_by_chunk['chunk-0-0'][0]['mesh'], 1)
        self.assertEqual(len(meshes_by_chunk['chunk-0-0']), 2)

    def test_a_slots_mover_whose_stored_archive_differs_from_its_pin_is_refused(self):
        tampered_pin = {**self.archive_pin, 'sha256': 'f' * 64}
        with self.assertRaisesRegex(StorePayloadIntegrityError, 'where its record pins ' + 'f' * 64):
            mover_slot_records({'storeRoot': self.store_root, 'tileId': CHUNK_GRID_TILE_ID},
                               {'movers': [product_mover(5, 'slots', [0], tampered_pin)]}, self.rectangles, {})


if __name__ == '__main__':
    unittest.main()
