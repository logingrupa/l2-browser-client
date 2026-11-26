import hashlib
import json
from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).parent))
from native_catalog.ue2 import FormatError, Package, Reader
from native_store.gap_rows import is_listed_reason, load_gap_reason_patterns
from support.static_mesh_package_fixture import (SyntheticCollisionNode, SyntheticCollisionTriangle, SyntheticMeshProperties, SyntheticStaticMeshSources, SyntheticTail,
                                                  collision_node_bytes, collision_triangle_bytes, serialized_collision_array, synthetic_static_mesh_package)
from world.collision_trace_payload_groups import collision_tree_asset_arrays
from world.collision_trace_sources import (TRACE_TREE_UNSTAGED_REASON_PREFIX, serialized_material_count, staged_collision_tree,
                                           static_mesh_collision_tree_outcome)
from world.static_mesh_collision_tree import read_collision_nodes, read_collision_triangles, read_static_mesh_collision_tree, require_collision_tree_indices
from world.static_mesh_vertex_streams import REVIEWED_COLOUR_STREAM_LAYOUTS, read_static_mesh_vertex_streams, static_mesh_export

REFERENCE_CLIENT = Path('E:/Lineage2-client')
DB35_CLAIMS_PATH = ROOT / 'tests/fixtures/world/static-mesh-collision-tree-db35-claims.json'
LAZY_ARRAY_FIRST_LICENSEE = 17
PLAIN_LICENSEE = 12
LAZY_LICENSEE = 25
REQUEST = {'package': 'staticmeshes/Synthetic_S.usx', 'object': 'Synthetic_S.Rock'}
TWO_MATERIALS = SyntheticMeshProperties(material_count=2)


def synthetic_outcome(tail=SyntheticTail(), licensee=LAZY_LICENSEE, properties=TWO_MATERIALS):
    return static_mesh_collision_tree_outcome(SyntheticStaticMeshSources(synthetic_static_mesh_package(tail=tail, licensee=licensee, properties=properties)), REQUEST)


class CollisionArrayReaderTests(unittest.TestCase):
    def test_plain_and_lazy_arrays_hold_the_same_triangles_and_nodes(self):
        triangle, node = SyntheticCollisionTriangle(material_index=1), SyntheticCollisionNode(coplanar=-1, children=(-1, 0))
        for is_lazy in (False, True):
            with self.subTest(is_lazy=is_lazy):
                triangles_bytes = serialized_collision_array(0, collision_triangle_bytes(triangle), 1, is_lazy)
                data = triangles_bytes + serialized_collision_array(len(triangles_bytes), collision_node_bytes(node), 1, is_lazy)
                reader = Reader(data)
                (read_triangle,) = read_collision_triangles(reader, is_lazy, 'fixture')
                (read_node,) = read_collision_nodes(reader, is_lazy, 'fixture')
                self.assertEqual((read_triangle.planes, read_triangle.vertex_indices, read_triangle.material_index),
                                 (triangle.planes, triangle.vertex_indices, 1))
                self.assertEqual((read_node.triangle, read_node.coplanar, read_node.children, read_node.box, read_node.box_valid),
                                 (0, -1, (-1, 0), node.box, 1))
                self.assertEqual(reader.position, len(data))

    def test_a_lazy_array_that_ends_away_from_its_declared_end_is_refused(self):
        data = serialized_collision_array(0, collision_triangle_bytes(SyntheticCollisionTriangle()), 1, True, end_shift=2)
        with self.assertRaisesRegex(FormatError, 'fixture collision triangles end at 73, not at their declared end 75'):
            read_collision_triangles(Reader(data), True, 'fixture')

    def test_every_reviewed_layout_reads_lazy_arrays_exactly_from_licensee_17(self):
        for (version, licensee), layout in REVIEWED_COLOUR_STREAM_LAYOUTS.items():
            with self.subTest(licensee=licensee):
                self.assertEqual(layout.lazy_collision_arrays, licensee >= LAZY_ARRAY_FIRST_LICENSEE)


class CollisionTreeIndexGuardTests(unittest.TestCase):
    def tree_of_tail(self, tail):
        package = synthetic_static_mesh_package(tail=tail)
        return read_static_mesh_collision_tree(package, static_mesh_export(package, REQUEST['object']))

    def tree(self, triangles=(SyntheticCollisionTriangle(),), nodes=(SyntheticCollisionNode(),)):
        return self.tree_of_tail(SyntheticTail(collision_triangles=triangles, collision_nodes=nodes))

    def test_indices_inside_the_vertices_materials_triangles_and_nodes_pass(self):
        require_collision_tree_indices(self.tree(), 1, 'fixture')

    def test_an_index_outside_its_array_is_refused_with_the_owner_and_value(self):
        cases = (
            (self.tree(triangles=(SyntheticCollisionTriangle(vertex_indices=(0, 1, 3)),)), 'triangle 0 names vertex 3 outside the 3 vertices'),
            (self.tree(triangles=(SyntheticCollisionTriangle(material_index=1),)), 'triangle 0 names material 1 outside the 1 materials'),
            (self.tree(nodes=(SyntheticCollisionNode(triangle=1),)), 'node 0 names triangle 1 outside the 1 triangles'),
            (self.tree(nodes=(SyntheticCollisionNode(coplanar=1),)), 'node 0 coplanar 1 is neither -1 nor one of the 1 nodes'),
            (self.tree(nodes=(SyntheticCollisionNode(children=(-1, 2)),)), 'node 0 child 1 2 is neither -1 nor one of the 1 nodes'),
            (self.tree(nodes=(SyntheticCollisionNode(box=(float('inf'), 0.0, 0.0, 1.0, 1.0, 1.0)),)), 'node 0 holds a box word that is not finite'),
        )
        for tree, message in cases:
            with self.subTest(message=message), self.assertRaisesRegex(FormatError, message):
                require_collision_tree_indices(tree, 1, 'fixture')

    def test_a_material_index_above_uint8_is_refused_even_inside_the_materials(self):
        with self.assertRaisesRegex(FormatError, 'names material 256 above the uint8 material index'):
            require_collision_tree_indices(self.tree(triangles=(SyntheticCollisionTriangle(material_index=256),)), 300, 'fixture')

    def test_the_tree_reader_walks_the_whole_export_and_counts_the_mesh_vertices(self):
        package = synthetic_static_mesh_package(tail=SyntheticTail(collision_model=1, internal_version=7))
        export = static_mesh_export(package, REQUEST['object'])
        tree = read_static_mesh_collision_tree(package, export)
        self.assertEqual((tree.collision_model, tree.internal_version, tree.mesh_vertex_count, len(tree.triangles), len(tree.nodes)), (1, 7, 3, 1, 1))
        self.assertEqual(tree.mesh_vertex_count, len(read_static_mesh_vertex_streams(package, export).positions))

    def test_trailing_bytes_after_the_tree_tail_are_refused(self):
        with self.assertRaisesRegex(FormatError, 'static mesh Synthetic_S.Rock leaves 2 bytes after its last field'):
            self.tree_of_tail(SyntheticTail(extra_bytes=bytes(2)))


class CollisionTreeOutcomeTests(unittest.TestCase):
    def test_a_plain_licensee_12_tree_and_a_lazy_licensee_25_tree_stage_the_same_arrays(self):
        arrays = []
        for licensee in (PLAIN_LICENSEE, LAZY_LICENSEE):
            outcome = synthetic_outcome(licensee=licensee)
            self.assertIsNone(outcome.gap_detail)
            arrays.append({array.name: array.values for array in collision_tree_asset_arrays(outcome.tree)})
        self.assertEqual(arrays[0], arrays[1])
        self.assertEqual(arrays[0]['CTRI.planes'], SyntheticCollisionTriangle().planes)
        self.assertEqual((arrays[0]['CNOD.children'], arrays[0]['CNOD.box'], arrays[0]['CNOD.boxValid']), ((-1, -1), SyntheticCollisionNode().box, (1,)))
        self.assertNotIn('CTRI.vertexIndices', arrays[0])

    def test_the_serialized_materials_array_count_bounds_the_material_indices(self):
        self.assertEqual(synthetic_outcome(properties=SyntheticMeshProperties()).gap_detail,
                         'static-mesh-collision-tree-unread:static mesh Synthetic_S.Rock collision triangle 0 names material 0 outside the 0 materials')
        package = synthetic_static_mesh_package(properties=SyntheticMeshProperties(material_count=3))
        tags, _ = package.properties(static_mesh_export(package, REQUEST['object']))
        self.assertEqual(serialized_material_count(tags, 'fixture'), 3)

    def test_an_internal_version_below_8_is_rebuilt_at_load_and_not_staged(self):
        outcome = synthetic_outcome(tail=SyntheticTail(internal_version=7))
        self.assertEqual((outcome.tree, outcome.gap_detail), (None, 'static-mesh-collision-tree-rebuilt-at-load:7'))
        self.assertTrue(is_listed_reason(TRACE_TREE_UNSTAGED_REASON_PREFIX + outcome.gap_detail, load_gap_reason_patterns()))

    def test_a_stale_tree_is_rebuilt_at_load_before_its_indices_are_checked(self):
        for tail, properties in ((SyntheticTail(internal_version=7), SyntheticMeshProperties()),
                                 (SyntheticTail(internal_version=7, collision_triangles=(SyntheticCollisionTriangle(vertex_indices=(0, 1, 3)),)), TWO_MATERIALS)):
            with self.subTest(tail=tail, properties=properties):
                outcome = synthetic_outcome(tail=tail, properties=properties)
                self.assertEqual((outcome.tree, outcome.gap_detail), (None, 'static-mesh-collision-tree-rebuilt-at-load:7'))

    def test_the_collision_model_comes_from_the_native_index_and_the_simple_line_flag_defaults_false(self):
        outcome = synthetic_outcome(tail=SyntheticTail(collision_model=1))
        self.assertEqual((outcome.tree.collision_model, outcome.simple_line_collision), (1, False))
        flagged = synthetic_outcome(tail=SyntheticTail(collision_model=1), properties=SyntheticMeshProperties(material_count=2, simple_line_collision=True))
        self.assertTrue(flagged.simple_line_collision)

    def test_an_unreviewed_layout_and_a_missing_request_are_named_details(self):
        package = synthetic_static_mesh_package(properties=TWO_MATERIALS)
        package.summary['licenseeVersion'] = 0
        self.assertEqual(static_mesh_collision_tree_outcome(SyntheticStaticMeshSources(package), REQUEST).gap_detail,
                         'static-mesh-collision-tree-layout-unreviewed:123/0')
        self.assertEqual(static_mesh_collision_tree_outcome(SyntheticStaticMeshSources(package), None).gap_detail, 'static-mesh-request-missing')

    def test_an_empty_tree_stages_no_asset_and_a_nonempty_tree_is_content_addressed(self):
        empty = staged_collision_tree(synthetic_outcome(tail=SyntheticTail(collision_triangles=(), collision_nodes=())), 'collision_step.py:8')
        self.assertEqual((empty.asset_sha256, empty.node_count, empty.metadata), ('0' * 64, 0, None))
        first, second = (staged_collision_tree(synthetic_outcome(), 'collision_step.py:8') for _ in range(2))
        self.assertEqual((first.asset_sha256, first.node_count), (second.asset_sha256, 1))
        self.assertEqual(first.metadata['sourceSha256'], synthetic_static_mesh_package(licensee=LAZY_LICENSEE, properties=TWO_MATERIALS).source_hash)


def claim_plain_bytes(claim, xor_key):
    return bytes(byte ^ xor_key for byte in bytes.fromhex(claim['bytesHex']))


@unittest.skipUnless(REFERENCE_CLIENT.is_dir(), 'the conversion client E:/Lineage2-client is absent')
class ReferenceClientCollisionTreeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.claims = json.loads(DB35_CLAIMS_PATH.read_text(encoding='utf-8'))
        cls.packages = {}

    def tree(self, relative, mesh):
        if relative not in self.packages:
            data = (REFERENCE_CLIENT / relative).read_bytes()
            self.packages[relative] = (data, Package(data, Path(relative).name))
        data, package = self.packages[relative]
        return data, read_static_mesh_collision_tree(package, static_mesh_export(package, mesh))

    def claim(self, claim_id):
        return next(claim for claim in self.claims['claims'] if claim['id'] == claim_id)

    def test_the_first_cooked_triangle_and_node_reencode_to_the_db35_claim_bytes(self):
        for mesh in ('Dungeon_deco_S.hed_spider_line03a', 'Oren_tree_S.Elf_Colors.Oren_elf_tree09'):
            triangle_claim, node_claim = self.claim(f'{mesh}-triAt-first'), self.claim(f'{mesh}-nodeAt-first')
            data, tree = self.tree(triangle_claim['file'], mesh)
            self.assertEqual(hashlib.sha256(data).hexdigest(), triangle_claim['fileSha256'])
            for claim, element_bytes in ((triangle_claim, collision_triangle_bytes(tree.triangles[0])), (node_claim, collision_node_bytes(tree.nodes[0]))):
                with self.subTest(claim=claim['id']):
                    offset = claim['fileOffset']
                    self.assertEqual(data[offset:offset + len(claim['bytesHex']) // 2].hex(), claim['bytesHex'])
                    self.assertEqual(element_bytes, claim_plain_bytes(claim, self.claims['packageByteXorKey']))

    def test_the_spider_line03a_counterexample_and_the_tree09_hit_triangle_match_db35(self):
        _, spider = self.tree('staticmeshes/Dungeon_deco_S.usx', 'Dungeon_deco_S.hed_spider_line03a')
        self.assertEqual((len(spider.triangles), len(spider.nodes), spider.collision_model, spider.internal_version), (4, 4, 0, 8))
        self.assertEqual((spider.triangles[0].vertex_indices, spider.triangles[0].material_index), ((0, 1, 2), 0))
        self.assertEqual((spider.nodes[0].triangle, spider.nodes[0].coplanar, spider.nodes[0].children), (0, 1, (-1, -1)))
        _, tree09 = self.tree('staticmeshes/Oren_tree_S.usx', 'Oren_tree_S.Elf_Colors.Oren_elf_tree09')
        self.assertEqual((len(tree09.triangles), len(tree09.nodes), tree09.triangles[39].material_index), (43, 86, 1))
        self.assertEqual((tree09.nodes[0].triangle, tree09.nodes[0].coplanar, tree09.nodes[0].children), (39, -1, (1, -1)))
        _, empty = self.tree('staticmeshes/Dungeon_deco_S.usx', 'Dungeon_deco_S.hed_spider_line02a')
        self.assertEqual((empty.triangles, empty.nodes), ((), ()))

    def test_the_four_spider_web_counterexamples_hold_slot_0_triangles_only(self):
        for mesh, triangle_count in (('hed_spider_line03a', 4), ('hed_spider_line04a', 2), ('hed_spider_line05a', 2), ('hed_spider_line06a', 2)):
            with self.subTest(mesh=mesh):
                _, tree = self.tree('staticmeshes/Dungeon_deco_S.usx', f'Dungeon_deco_S.{mesh}')
                self.assertEqual([triangle.material_index for triangle in tree.triangles], [0] * triangle_count)


if __name__ == '__main__':
    unittest.main()
