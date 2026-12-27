import hashlib
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from native_catalog import unreal_class_sources
from native_catalog.unreal_class_sources import UELIB, read_class_defaults

PACKAGE_BYTES = b'synthetic package bytes'
SCRIPT_BYTES = b'\xef\xbb\xbfclass Example extends Object;\r\nvar int Count;\r\ndefaultproperties\r\n{\r\n Count=3\r\n}\r\n'


class SyntheticPackage:
    data = PACKAGE_BYTES


class SyntheticPackages:
    def resolve(self, reference, expected):
        return ({'object': 'Synthetic.Example', 'package': 'system/Synthetic.u', 'packageSha256': hashlib.sha256(PACKAGE_BYTES).hexdigest()},
                SyntheticPackage(), {'name': 'Example'})


class ClassDecompileCacheTests(unittest.TestCase):
    def setUp(self):
        if not UELIB.is_file():
            self.skipTest(f'the pinned UELib is not on this machine: {UELIB}')
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.root = Path(temporary_directory.name).resolve()
        self.client = self.root / 'client'
        (self.client / 'system').mkdir(parents=True)
        (self.client / 'system' / 'Synthetic.u').write_bytes(PACKAGE_BYTES)
        self.cache = self.root / 'converter' / 'class-decompiles'
        self.decompiles = []
        for patcher in (patch.object(unreal_class_sources, 'shared_source_packages', return_value=SyntheticPackages()),
                        patch.object(unreal_class_sources, 'decompile_class_script', side_effect=self.decompile_by_writing_the_script)):
            patcher.start()
            self.addCleanup(patcher.stop)

    def decompile_by_writing_the_script(self, client, package, source_path, item, work, script_dir, library, powershell, helper):
        self.decompiles.append(work)
        script_dir.mkdir(parents=True, exist_ok=True)
        (script_dir / f'{source_path.stem}.{item["name"]}.uc').write_bytes(SCRIPT_BYTES)

    def read(self, work_name, decompile_cache):
        work = self.root / work_name
        return read_class_defaults(self.client, 'Synthetic.Example', work, decompile_cache), work

    def test_a_second_read_of_one_class_takes_the_cached_script_and_gives_the_same_result_and_script_bytes(self):
        first, first_work = self.read('first', self.cache)
        second, second_work = self.read('second', self.cache)
        self.assertEqual((len(self.decompiles), first, second['properties']), (1, second, {'Count': 3}))
        self.assertEqual((second_work / second['sourceScript']).read_bytes(), (first_work / first['sourceScript']).read_bytes())
        self.assertEqual((second_work / second['sourceScript']).read_bytes(), SCRIPT_BYTES)
        self.assertEqual(sorted(path.suffix for path in self.cache.iterdir() if path.is_file()), ['.json', '.uc'])

    def test_a_class_read_takes_the_package_bytes_checked_at_load_and_streams_the_client_package_no_more(self):
        (self.client / 'system' / 'Synthetic.u').write_bytes(PACKAGE_BYTES + b' read differently later')
        result, _ = self.read('first', None)
        self.assertEqual((result['properties'], result['source']['packageSha256']), ({'Count': 3}, hashlib.sha256(PACKAGE_BYTES).hexdigest()))

    def test_without_a_cache_folder_every_read_decompiles_and_nothing_is_cached(self):
        self.read('first', None)
        self.read('second', None)
        self.assertEqual((len(self.decompiles), self.cache.exists()), (2, False))

    def test_a_cached_script_that_differs_from_its_record_or_lost_its_record_is_decompiled_again_and_replaced(self):
        self.read('first', self.cache)
        (cached_script,) = self.cache.glob('*.uc')
        cached_script.write_bytes(SCRIPT_BYTES + b'changed')
        second, second_work = self.read('second', self.cache)
        self.assertEqual((len(self.decompiles), cached_script.read_bytes(), (second_work / second['sourceScript']).read_bytes()),
                         (2, SCRIPT_BYTES, SCRIPT_BYTES))
        (cached_record,) = self.cache.glob('*.json')
        cached_record.unlink()
        self.read('third', self.cache)
        self.assertEqual((len(self.decompiles), cached_record.is_file()), (3, True))

    def test_a_matching_entry_held_open_by_another_reader_is_used_without_writing_it_again(self):
        self.read('first', self.cache)
        (cached_script,) = self.cache.glob('*.uc')
        with open(cached_script, 'rb'):
            second, second_work = self.read('second', self.cache)
        self.assertEqual((len(self.decompiles), (second_work / second['sourceScript']).read_bytes()), (1, SCRIPT_BYTES))

    def test_another_powershell_host_is_another_cache_entry(self):
        self.read('first', self.cache)
        other_host = self.root / 'other-powershell.exe'
        other_host.write_bytes(b'another powershell host build')
        read_class_defaults(self.client, 'Synthetic.Example', self.root / 'second', self.cache, powershell=other_host)
        self.assertEqual((len(self.decompiles), len(list(self.cache.glob('*.uc')))), (2, 2))

    def test_the_decoded_bytes_uelib_reads_are_part_of_the_key(self):
        self.read('first', self.cache)
        with patch.object(SyntheticPackage, 'data', PACKAGE_BYTES + b' decoded by another unwrap'):
            self.read('second', self.cache)
        self.assertEqual((len(self.decompiles), len(list(self.cache.glob('*.uc')))), (2, 2))

    def test_another_package_digest_is_another_cache_entry(self):
        self.read('first', self.cache)
        other_bytes = PACKAGE_BYTES + b' of another build'
        (self.client / 'system' / 'Synthetic.u').write_bytes(other_bytes)
        with patch.object(SyntheticPackages, 'resolve', lambda packages, reference, expected: (
                {'object': 'Synthetic.Example', 'package': 'system/Synthetic.u', 'packageSha256': hashlib.sha256(other_bytes).hexdigest()},
                SyntheticPackage(), {'name': 'Example'})):
            self.read('second', self.cache)
        self.assertEqual((len(self.decompiles), len(list(self.cache.glob('*.uc')))), (2, 2))


if __name__ == '__main__':
    unittest.main()
