import hashlib
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_catalog.ue2 import FormatError
from native_store.gap_rows import validate_gap_row
from support.actor_class_defaults import SYNTHETIC_ACTOR_CLASS_DEFAULTS, SyntheticActorClassDefaults
from support.converted_model_fixture import converted_model_glb
from support.static_mesh_package_fixture import SyntheticMeshProperties, SyntheticStaticMeshSources, SyntheticTail, synthetic_static_mesh_package
from synthetic_class_scripts import TEST_SCRATCH_ROOT
from world import collision_step
from world.collision_trace_sources import (COLLISION_TRACE_RULES_PATH, collision_tree_index, load_collision_trace_rules, placement_trace,
                                           reachable_collision_tree_outputs)
from world.static_collision_sources import load_collision_rules

RULES = load_collision_rules()
TRACE_RULES = load_collision_trace_rules()
TILE_ID = '00_00'
SOURCE_IDENTITY = {'path': f'maps/{TILE_ID}.unr', 'sha256': hashlib.sha256(b'synthetic trace tile').hexdigest()}
EVIDENCE = f'work/tile__{TILE_ID}/collision/receipt.json'
REQUEST = {'package': 'staticmeshes/Synthetic_S.usx', 'object': 'Synthetic_S.Rock'}
TWO_MATERIALS = SyntheticMeshProperties(material_count=2)
TRACEABLE_CLASS = 'Engine.StaticMeshActor'
TRACE_DEFAULTS = {**SYNTHETIC_ACTOR_CLASS_DEFAULTS, TRACEABLE_CLASS: {
    **SYNTHETIC_ACTOR_CLASS_DEFAULTS[TRACEABLE_CLASS], 'bBlockZeroExtentTraces': (True, 'class-default', 'Engine.Actor'),
    'bWorldGeometry': (True, 'class-default', TRACEABLE_CLASS), 'bUseCylinderCollision': (None, 'ue-zero', 'Engine.Actor')}}
CONVERTER_VERSION = 'collision_step.py:8'
OMITTED = {'status': 'omitted-class-default-unresolved'}
AUTHOR_SLOT_EXPORT_INDEX = 0x1fb


def trace_context(tail=SyntheticTail(), properties=TWO_MATERIALS, defaults=TRACE_DEFAULTS, store_root=None):
    return {'rules': RULES, 'traceRules': TRACE_RULES, 'classEvidence': SyntheticActorClassDefaults(defaults), 'storeRoot': store_root,
            'mapSources': SyntheticStaticMeshSources(synthetic_static_mesh_package(tail=tail, properties=properties)),
            'collisionTreeOutcomes': {}, 'stagedCollisionTrees': {}, 'metadata': {'converterVersion': CONVERTER_VERSION}}


def placement(collision=None, properties=(), export_index=7):
    return {'id': f'interlude:{TILE_ID}.StaticMeshActor{export_index}', 'object': f'{TILE_ID}.StaticMeshActor{export_index}', 'exportIndex': export_index,
            'classObject': TRACEABLE_CLASS, 'collision': {field: {'status': 'serialized', 'value': value} for field, value in (collision or {}).items()},
            'properties': [{'name': name, 'status': 'decoded', 'arrayIndex': None, 'value': value} for name, value in properties]}


class CollisionTraceRulesTests(unittest.TestCase):
    def test_the_trace_rules_name_the_three_flag_fields_and_the_cylinder_route_and_every_row_has_provenance(self):
        self.assertEqual([(field.payload_field, field.field) for field in TRACE_RULES.trace_flag_fields],
                         [('collideActors', 'bCollideActors'), ('blockZeroExtentTraces', 'bBlockZeroExtentTraces'), ('worldGeometry', 'bWorldGeometry')])
        self.assertEqual(TRACE_RULES.trace_cylinder_route_field, 'bUseCylinderCollision')
        for row in json.loads(COLLISION_TRACE_RULES_PATH.read_text(encoding='utf-8'))['rules']:
            self.assertTrue(row['provenance'])

    def test_a_trace_rules_recipe_with_other_flag_fields_an_ungoverned_field_or_an_empty_route_field_is_rejected(self):
        document = json.loads(COLLISION_TRACE_RULES_PATH.read_text(encoding='utf-8'))
        for name, value, message in (('traceFlagFields', document['traceFlagFields'][1:], 'differ from the PLAC and VOLS trace flag arrays'),
                                     ('traceCylinderRouteField', '', 'must be a non-empty field name'),
                                     ('rulesSha256', 'unread', 'differ from the fields the collision step reads')):
            with self.subTest(field=name), tempfile.TemporaryDirectory() as folder:
                recipe_path = Path(folder) / 'collision-trace-rules.json'
                recipe_path.write_text(json.dumps({**document, name: value}), encoding='utf-8')
                with self.assertRaisesRegex(FormatError, message):
                    load_collision_trace_rules(recipe_path)


class PlacementTraceTests(unittest.TestCase):
    def test_a_placement_with_all_three_flags_gets_its_mesh_tree_whatever_its_movement_decision(self):
        trace = placement_trace(placement(), trace_context(), REQUEST, [], True)
        self.assertEqual(trace.flags, {'collideActors': True, 'blockZeroExtentTraces': True, 'worldGeometry': True})
        self.assertEqual((trace.record['traceExclusion'], trace.record['traceGapReason'], trace.record['traceTree']['nodeCount']), (None, None, 1))
        self.assertEqual(trace.record['traceFlagProvenance'], {'bCollideActors': 'class-default', 'bBlockZeroExtentTraces': 'class-default',
                                                               'bWorldGeometry': 'class-default', 'bUseCylinderCollision': 'ue-zero'})
        self.assertEqual(collision_tree_index({}, trace.staged_tree), 0)

    def test_a_false_flag_or_a_set_delete_flag_excludes_the_tree_without_rewriting_the_flags(self):
        for actor, exclusion, collide_actors in ((placement(collision={'bBlockZeroExtentTraces': False}), 'flag-false', True),
                                                 (placement(properties=[('bDeleteMe', True)]), 'delete-flag', True),
                                                 (placement(properties=[('bPendingDelete', True)], collision={'bCollideActors': False}), 'delete-flag', False)):
            with self.subTest(exclusion=exclusion, collide_actors=collide_actors):
                trace = placement_trace(actor, trace_context(), REQUEST, [], True)
                self.assertEqual((trace.record['traceExclusion'], trace.record['traceGapReason'], trace.staged_tree), (exclusion, None, None))
                self.assertEqual(trace.flags['collideActors'], collide_actors)
                self.assertEqual(collision_tree_index({}, trace.staged_tree), -1)

    def test_an_unresolved_flag_a_routed_actor_or_an_unreadable_transform_is_a_named_trace_gap(self):
        unresolved_world = {**TRACE_DEFAULTS, TRACEABLE_CLASS: {key: value for key, value in TRACE_DEFAULTS[TRACEABLE_CLASS].items() if key != 'bWorldGeometry'}}
        cases = ((placement(), trace_context(defaults=unresolved_world), [], 'collision-trace-flag-unresolved:bWorldGeometry'),
                 (placement(collision={'bUseCylinderCollision': True}), trace_context(), [], 'collision-trace-route-unported:cylinder'),
                 (placement(), trace_context(), ['transform-field:DrawScale3D'], 'collision-trace-transform-unreadable'),
                 (placement(), trace_context(tail=SyntheticTail(collision_model=1), properties=SyntheticMeshProperties(material_count=2, simple_line_collision=True)),
                  [], 'collision-trace-route-unported:CollisionModel'),
                 (placement(), trace_context(tail=SyntheticTail(internal_version=7)), [],
                  'collision-trace-tree-unstaged:static-mesh-collision-tree-rebuilt-at-load:7'))
        for actor, context, transform_evidence, reason in cases:
            with self.subTest(reason=reason):
                trace = placement_trace(actor, context, REQUEST, transform_evidence, True)
                self.assertEqual((trace.record['traceGapReason'], trace.staged_tree), (reason, None))
                (row,) = collision_step.trace_gap_rows_of(TILE_ID, SOURCE_IDENTITY, EVIDENCE, [{'object': actor['object'], **trace.record}])
                validate_gap_row(row)
                self.assertEqual(row['reason'], reason)

    def test_a_collision_model_without_simple_line_collision_keeps_the_cooked_tree(self):
        trace = placement_trace(placement(), trace_context(tail=SyntheticTail(collision_model=1)), REQUEST, [], True)
        self.assertEqual((trace.record['traceGapReason'], trace.record['traceTree']['nodeCount']), (None, 1))

    def test_an_empty_tree_takes_a_zero_node_table_row_and_stages_no_file(self):
        trace = placement_trace(placement(), trace_context(tail=SyntheticTail(collision_triangles=(), collision_nodes=())), REQUEST, [], True)
        trees = {}
        self.assertEqual((collision_tree_index(trees, trace.staged_tree), collision_tree_index(trees, trace.staged_tree)), (0, 0))
        self.assertEqual(list(trees.values()), [{'index': 0, 'assetSha256': '0' * 64, 'nodeCount': 0}])
        self.assertEqual(reachable_collision_tree_outputs(trace_context(), [trace.staged_tree]), [])


    def test_a_traceable_placement_that_no_chunk_owns_is_a_trace_gap_and_stages_no_tree(self):
        context = {**trace_context(), 'requests': {REQUEST['object']: REQUEST}, 'staticMeshes': {'chunks': {}, 'models': [], 'authorSlotDrawRejected': []}}
        actor = {**placement(), 'staticMesh': {'index': 1, 'object': REQUEST['object']},
                 'sourceTransform': {name: OMITTED for name in ('Location', 'Rotation', 'DrawScale', 'DrawScale3D', 'PrePivot')}}
        placements_by_chunk, _, trees_by_chunk, decisions, reachable_trees = collision_step.placement_records(context, [actor], frozenset({actor['exportIndex']}))
        self.assertEqual((decisions[0]['chunkId'], decisions[0]['traceTree'], decisions[0]['traceGapReason']), (None, None, 'placement-outside-chunk-grid'))
        self.assertEqual((placements_by_chunk, trees_by_chunk, reachable_trees), ({}, {}, []))
        (row,) = collision_step.trace_gap_rows_of(TILE_ID, SOURCE_IDENTITY, EVIDENCE, decisions)
        validate_gap_row(row)
        self.assertEqual((row['sourceIdentity']['object'], row['reason']), (actor['object'], 'placement-outside-chunk-grid'))


class TraceGapRowTests(unittest.TestCase):
    def test_trace_gap_rows_stay_out_of_the_movement_gap_rows_and_the_tile_status_row(self):
        decisions = [{'object': f'{TILE_ID}.StaticMeshActor1', 'decision': 'slots', 'evidence': [], 'chunkId': 'chunk-0-0',
                      'traceGapReason': 'collision-trace-route-unported:cylinder'},
                     {'object': f'{TILE_ID}.StaticMeshActor2', 'decision': 'gap', 'evidence': ['field:bBlockPlayers'], 'chunkId': 'chunk-0-1',
                      'traceGapReason': None}]
        movement_rows = collision_step.object_gap_rows(TILE_ID, SOURCE_IDENTITY, EVIDENCE, decisions)
        self.assertEqual([(row['sourceIdentity']['object'], row['reason']) for row in movement_rows], [(f'{TILE_ID}.StaticMeshActor2', 'collision-unreadable')])
        trace_rows = collision_step.trace_gap_rows_of(TILE_ID, SOURCE_IDENTITY, EVIDENCE, decisions)
        self.assertEqual([row['sourceIdentity']['object'] for row in trace_rows], [f'{TILE_ID}.StaticMeshActor1'])
        self.assertEqual(collision_step.tile_collision_row(TILE_ID, SOURCE_IDENTITY, [], EVIDENCE)['status'], 'pass')


class ScratchStoreTestCase(unittest.TestCase):
    def setUp(self):
        TEST_SCRATCH_ROOT.mkdir(parents=True, exist_ok=True)
        scratch = Path(tempfile.mkdtemp(prefix='collision-trees-', dir=TEST_SCRATCH_ROOT))
        self.addCleanup(shutil.rmtree, scratch)
        self.store_root = scratch / 'lane' / 'l2'


class SharedCollisionTreeStoreTests(ScratchStoreTestCase):

    def test_two_tiles_that_place_one_mesh_write_one_tree_asset(self):
        outputs = []
        for export_index in (3, 9):
            context = trace_context(store_root=self.store_root)
            trace = placement_trace(placement(export_index=export_index), context, REQUEST, [], True)
            outputs.append(reachable_collision_tree_outputs(context, [trace.staged_tree, trace.staged_tree]))
        self.assertEqual(outputs[0], outputs[1])
        self.assertEqual(len(outputs[0]), 2)
        written = sorted(path.relative_to(self.store_root).as_posix() for path in self.store_root.rglob('*') if path.is_file())
        self.assertEqual(written, sorted(output['path'].removeprefix('l2/') for output in outputs[0]))
        self.assertEqual({path.split('/')[0] for path in written}, {'static-mesh-collision-trees'})
        self.assertEqual(len({path.split('/')[1] for path in written}), 1)


class AuthorSlotStaticTraceTests(ScratchStoreTestCase):
    def test_a_draw_rejected_author_slot_static_carries_its_flags_and_tree_in_the_tile_level_group(self):
        model_id, model_file = 'interlude:synthetic_s.rock', 'synthetic-model/model.glb'
        (self.store_root / 'synthetic-model').mkdir(parents=True)
        (self.store_root / model_file).write_bytes(converted_model_glb([True]))
        actor = {**placement(export_index=AUTHOR_SLOT_EXPORT_INDEX), 'staticMesh': {'index': 1, 'object': REQUEST['object']},
                 'sourceTransform': {name: OMITTED for name in ('Location', 'Rotation', 'DrawScale', 'DrawScale3D', 'PrePivot')}}
        context = {**trace_context(store_root=self.store_root), 'requests': {REQUEST['object']: REQUEST},
                   'staticMeshes': {'chunks': {}, 'models': [{'id': model_id, 'model': {'file': model_file}}],
                                    'authorSlotDrawRejected': [{'sourceActor': actor['object'], 'modelId': model_id}]}}
        placements_by_chunk, meshes_by_chunk, trees_by_chunk, decisions, reachable_trees = collision_step.placement_records(
            context, [actor], frozenset({AUTHOR_SLOT_EXPORT_INDEX}))
        placements, meshes, trees = collision_step.cross_tile_static_records(placements_by_chunk, meshes_by_chunk, trees_by_chunk)
        self.assertEqual((decisions[0]['chunkId'], decisions[0]['decision'], len(meshes)), (collision_step.CROSS_TILE_STATICS_GROUP, 'slots', 1))
        self.assertEqual((placements[0]['exportIndex'], placements[0]['traceFlags'], placements[0]['collisionTree']),
                         (AUTHOR_SLOT_EXPORT_INDEX, {'collideActors': True, 'blockZeroExtentTraces': True, 'worldGeometry': True}, 0))
        self.assertEqual(trees, [{'index': 0, 'assetSha256': reachable_trees[0].asset_sha256, 'nodeCount': 1}])
        self.assertEqual((placements_by_chunk, trees_by_chunk), ({}, {}))


if __name__ == '__main__':
    unittest.main()
