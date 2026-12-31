import json
from pathlib import Path
import struct
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from actors.pinned_answer_files import pinned_bytes
from native_catalog.skeletal import (LICENSEE_FIELD_TESTS, MAXIMUM_LOD_MESH_VERSION_BY_SKELETAL_VERSION, REVIEWED_SKELETAL_VERSIONS, SKELETAL_LAYOUT_DELIVERY, SkeletalReader,
                                     decode_skeletal_source, licensee_fields_present)
from native_catalog.ue2 import FormatError, Package, Reader
from reference_client_guard import REFERENCE_CLIENT_LOCK_PATH, require_reference_client

FIXTURES = ROOT / 'tests/fixtures/skeletal-layout-rw17'
MANIFEST_SHA256 = '6566b809d519b844a79e7dab523a22d1cb6b1a90cda70322e4c955b247d36f48'
REAL_CLIENT_ROOT = Path(json.loads(REFERENCE_CLIENT_LOCK_PATH.read_bytes())['conversionRoot'])
SOLINA = ('animations/LineageMonsters3.ukx', 'Solina_brother_m00', 'records-solina.json')
TRADER = ('animations/improved_model_npc_01.ukx', 'a_traderB_MHuman_m00', 'records-trader.json')
OUR_RECORD_NAME_BY_DELIVERY_NAME = {
    'Verts': 'ULodMesh.Verts', 'FaceLevel': 'ULodMesh.FaceLevel', 'Faces': 'ULodMesh.Faces',
    'CollapseWedgeThus': 'ULodMesh.CollapseWedgeThus', 'Wedges (base)': 'ULodMesh.Wedges', 'Materials': 'ULodMesh.Materials',
    '+0x1f0 list': 'f1C8', 'MeshMode parameters': 'MeshModeParameters',
}


def pinned_fixture(file_name):
    manifest = json.loads(pinned_bytes(FIXTURES / 'manifest.json', MANIFEST_SHA256, 'RW-17 manifest'))
    return json.loads(pinned_bytes(FIXTURES / file_name, manifest['files'][file_name], 'RW-17 fixture'))


def header_only_package(version, licensee):
    return type('PackageHeader', (), {'summary': {'version': version, 'licenseeVersion': licensee}, 'properties': lambda self, item: ({}, None)})()


def section_reader(payload, licensee):
    reader = object.__new__(SkeletalReader)
    reader.reader = Reader(payload)
    reader.package = type('PackageBytes', (), {'data': payload})()
    reader.records = []
    reader.fields_present = licensee_fields_present(licensee)
    return reader


def real_client_skip_reason():
    if not REAL_CLIENT_ROOT.is_dir():
        return f'the conversion client {REAL_CLIENT_ROOT.as_posix()} is absent on this host'
    return None


class SkeletalLicenseeGateTests(unittest.TestCase):
    def test_the_four_client_versions_are_accepted_and_every_other_version_is_refused_by_name(self):
        for version, licensee in REVIEWED_SKELETAL_VERSIONS:
            with self.subTest(licensee=licensee):
                SkeletalReader(header_only_package(version, licensee), {'className': 'SkeletalMesh'})
        for version, licensee in ((123, 1), (123, 27), (123, 29), (123, 32), (124, 31), (118, 0)):
            with self.subTest(version=version, licensee=licensee), self.assertRaisesRegex(FormatError, f'only, not {version}/{licensee}$'):
                SkeletalReader(header_only_package(version, licensee), {'className': 'SkeletalMesh'})

    def test_licensee_31_and_0_accept_lod_mesh_versions_up_to_5_as_the_rw17_serializer_compares_and_28_30_keep_6(self):
        self.assertEqual(set(MAXIMUM_LOD_MESH_VERSION_BY_SKELETAL_VERSION), set(REVIEWED_SKELETAL_VERSIONS))
        self.assertEqual(MAXIMUM_LOD_MESH_VERSION_BY_SKELETAL_VERSION, {(123, 0): 5, (123, 28): 6, (123, 30): 6, (123, 31): 5})
        self.assertEqual(SKELETAL_LAYOUT_DELIVERY['lodMeshVersionCompares'], ('0x105ddf0a', '0x105de03e', '0x105de060', '0x105de075'))

    def test_the_licensee_field_tests_are_exactly_the_licensee_compares_the_client_serializer_makes(self):
        delivered = {test['compare']: test['constant'] for test in pinned_fixture('version-tests.json')['tests'] if test['asks'] == 'LicenseeVer'}
        cited = {compare: test['minimumLicensee'] for test in LICENSEE_FIELD_TESTS.values() for compare in test['compares']}
        self.assertEqual(cited, delivered)
        self.assertEqual(SKELETAL_LAYOUT_DELIVERY['manifestSha256'], MANIFEST_SHA256)
        self.assertEqual(REVIEWED_SKELETAL_VERSIONS[(123, 28)], REVIEWED_SKELETAL_VERSIONS[(123, 30)])
        self.assertEqual(REVIEWED_SKELETAL_VERSIONS[(123, 28)]['revision'], 'a0bfb468d42be831b126632fd8a0ae6b3614f981')

    def test_licensee_0_has_none_of_the_licensee_fields_and_28_30_31_have_all(self):
        self.assertEqual(set(licensee_fields_present(0).values()), {False})
        for licensee in (28, 30, 31):
            self.assertEqual(set(licensee_fields_present(licensee).values()), {True})

    def test_a_licensee_0_section_is_nine_uint16_without_a_bone_map(self):
        section_values = (1, 4, 1604, 2572, 969, 2, 1, 2392, 1332)
        payload = b'\x02' + struct.pack('<9H', 0, 3799, 0, 1603, 1604, 4, 3, 0, 2392) + struct.pack('<9H', *section_values)
        sections = section_reader(payload, 0).sections('lods[0].SoftSections')
        self.assertEqual([(section['material'], section['numFaces'], section['boneMap'], section['end'] - section['offset']) for section in sections],
                         [(0, 2392, None, 18), (1, 1332, None, 18)])

    def test_a_licensee_28_section_reads_its_bone_map_after_the_nine_uint16(self):
        payload = b'\x01' + struct.pack('<9H', *range(9)) + b'\x02' + struct.pack('<2i', 5, 7)
        self.assertEqual(section_reader(payload, 28).sections('lods[0].SoftSections')[0]['boneMap'], [5, 7])


@unittest.skipIf(real_client_skip_reason() is not None, real_client_skip_reason() or '')
class SkeletalLicenseeClientTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        access = require_reference_client(REAL_CLIENT_ROOT)
        cls.packages = {}
        for relative_path in (SOLINA[0], TRADER[0]):
            path = access.require_equal_file(relative_path)
            cls.packages[relative_path] = Package(path.read_bytes(), path.name)

    def decoded_fixture_mesh(self, package_path, name):
        package = self.packages[package_path]
        item = next(item for item in package.exports if item['className'] == 'SkeletalMesh' and item['name'].casefold() == name.casefold())
        return item, decode_skeletal_source(package, item)

    def assert_records_match_the_delivery(self, item, source, records_file):
        delivery = pinned_fixture(records_file)
        self.assertEqual((item['offset'], item['size']), (delivery['decodedExportOffset'], delivery['sizeBytes']))
        ours = {record['name']: record for record in source['records']}
        compared = 0
        for record in delivery['records']:
            if 'format' not in record:
                continue
            ours_record = ours[OUR_RECORD_NAME_BY_DELIVERY_NAME.get(record['record'], record['record'])]
            self.assertEqual((ours_record['offset'] - item['offset'], ours_record['dataOffset'] - item['offset'], ours_record['count']),
                             (record['at'], record['dataAt'], record['count']), record['record'])
            compared += 1
        return delivery, compared

    def test_solina_brother_123_31_decodes_to_the_delivered_records(self):
        item, source = self.decoded_fixture_mesh(*SOLINA[:2])
        delivery, compared = self.assert_records_match_the_delivery(item, source, SOLINA[2])
        self.assertEqual(compared, 56)
        self.assertEqual((source['packageVersion'], source['licenseeVersion'], source['meshVersion']), (123, 31, 5))
        self.assertEqual(len(source['bones']), 129)
        self.assertEqual([len(lod['lineageWedges']['values']) for lod in source['lods']], [1722, 1269, 696, 227])
        self.assertEqual([len(lod['rigidVertices']['values']) for lod in source['lods']], [0, 0, 0, 0])
        self.assertEqual([lod['useNewWedges'] for lod in source['lods']], [1, 1, 1, 1])
        self.assertEqual((source['meshMode'], source['meshModeParameters']), (0, []))
        self.assertEqual((source['layoutEvidence']['claim'], source['layoutEvidence']['manifestSha256']), ('RW17-1', MANIFEST_SHA256))
        self.assertEqual(source['records'][-1]['end'] + 4 - item['offset'], delivery['sizeBytes'])

    def test_a_trader_b_123_0_decodes_to_exactly_353755_bytes_without_the_licensee_fields(self):
        item, source = self.decoded_fixture_mesh(*TRADER[:2])
        delivery, compared = self.assert_records_match_the_delivery(item, source, TRADER[2])
        self.assertEqual(compared, 24)
        self.assertEqual((source['bytesConsumed'], source['records'][-1]['end'] + 4 - item['offset']), (353755, 353755))
        self.assertEqual((source['licenseeVersion'], source['meshVersion'], len(source['bones'])), (0, 4, 72))
        lod = source['lods'][0]
        self.assertEqual([(section['material'], section['minStreamIndex'], section['minWedgeIndex'], section['maxWedgeIndex'],
                           section['numStreamIndices'], section['bone'], section['unused'], section['firstFace'], section['numFaces'], section['boneMap'])
                          for section in lod['softSections']],
                         [(0, 3799, 0, 1603, 1604, 4, 3, 0, 2392, None), (1, 4, 1604, 2572, 969, 2, 1, 2392, 1332, None)])
        self.assertEqual((lod['numSoftWedges'], lod['useNewWedges'], lod['lineageWedges']['values'], lod['parameters']),
                         (2573, None, [], (1.0, struct.unpack('<f', struct.pack('<f', .02))[0], 408, 4, 0, 0)))
        self.assertEqual((source['meshMode'], source['meshModeParameters']), (None, None))
        self.assertEqual(source['layoutEvidence']['claim'], 'RW17-2')

    def test_every_skeletal_mesh_of_both_packages_decodes_to_its_export_end(self):
        expected_mesh_counts = {SOLINA[0]: 74, TRADER[0]: 17}
        for relative_path, package in self.packages.items():
            items = [item for item in package.exports if item['className'] == 'SkeletalMesh']
            with self.subTest(package=relative_path):
                self.assertEqual(len(items), expected_mesh_counts[relative_path])
                for item in items:
                    source = decode_skeletal_source(package, item)
                    self.assertEqual(source['records'][-1]['end'] + 4, item['offset'] + item['size'], item['object'])


if __name__ == '__main__':
    unittest.main()
