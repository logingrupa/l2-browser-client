import os
from pathlib import Path
import re
import sys
import tracemalloc
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from native_assets_lib.gltf import json_bytes
from native_store import catalog_writer
from native_store.catalog_writer import add_store_file, write_store
from native_store.verified_file_writes import CatalogWriteError, sha256_of_file
from native_store.pinned_store_verification import VerifiedStoreFile
from native_store import hard_link_name_limit, linked_file_copy, store_file_copy, verified_file_writes
from native_store.hard_link_name_limit import TOO_MANY_LINKS_WINDOWS_ERROR
from native_store.store_file_copy import STORE_FILE_COPY_CHUNK_BYTES, StoreFileSource, add_store_file_source, copy_store_files
from native_store.store_paths import StorePathError
from native_store.interprocess_lock import InterprocessLockError, shared_store_publish_lock
from native_store.unit_ledger import BATCH_MINIMUM_FREE_BYTES
from support.second_volume_simulation import simulate_a_second_volume
from test_bundle_member_pins import TemporaryStoreTestCase, sha256_hex, snapshot_tree, write_file

STORE_FILES = (('models/Synthetic-Archive.bin', b'synthetic archive bytes'), ('notes/second.bin', b'second store file bytes'))
EMPTY_CATALOG_BYTES = json_bytes({'schemaVersion': 1, 'models': []})
PINNED_CATALOG_BYTES = json_bytes({'schemaVersion': 1, 'models': [], 'sourceCatalogSha256': '6' * 64})
OTHER_WRITER_CATALOG_BYTES = json_bytes({'schemaVersion': 1, 'models': [{'id': 'other-writer'}]})
OTHER_WRITER_BYTES = b'bytes of another writer'
AMPLE_FREE_BYTES = 2 * BATCH_MINIMUM_FREE_BYTES
FIXED_PAST_MODIFICATION_TIME_NS = 1_600_000_000 * 10 ** 9
LARGE_FILE_CHUNK_COUNT = 8


def disk_usage_reader(free_bytes):
    return Mock(return_value=SimpleNamespace(free=free_bytes))


def bytes_by_relative_path(root):
    return {relative: payload for relative, (payload, _) in snapshot_tree(root).items()}


def temporary_file_paths(root):
    return sorted(root.rglob('*.tmp'))


class StoreFileSourcesTestCase(TemporaryStoreTestCase):
    target_relative_folder = 'target/l2'

    def setUp(self):
        super().setUp()
        self.source_root = self.temporary_root / 'source' / 'l2'
        self.target_root = self.temporary_root / self.target_relative_folder
        for relative, payload in STORE_FILES:
            write_file(self.source_root / relative, payload)

    def store_file_sources(self):
        store_file_sources = {}
        for relative, _ in STORE_FILES:
            add_store_file_source(store_file_sources, relative, self.source_root / relative, {})
        return store_file_sources

    def store_file_payloads(self):
        files = {}
        for relative, payload in STORE_FILES:
            add_store_file(files, relative, payload)
        return files

    def copy_with_free_bytes(self, free_bytes, before, after):
        return copy_store_files(self.target_root, self.store_file_sources(), before, after, disk_usage=disk_usage_reader(free_bytes))


class StoreFileCopyTests(StoreFileSourcesTestCase):
    def setUp(self):
        super().setUp()
        simulate_a_second_volume(self)

    def test_the_copy_returns_and_leaves_what_write_store_does_and_a_second_copy_writes_nothing(self):
        twin_root = self.temporary_root / 'twin' / 'l2'
        written = write_store(twin_root, self.store_file_payloads(), None, EMPTY_CATALOG_BYTES)
        copied = self.copy_with_free_bytes(AMPLE_FREE_BYTES, None, EMPTY_CATALOG_BYTES)
        self.assertEqual((copied, sorted(copied)), (written, ['catalogSha256', 'filesWritten']))
        self.assertEqual(bytes_by_relative_path(self.target_root), bytes_by_relative_path(twin_root))
        snapshot = snapshot_tree(self.target_root)
        catalog_on_disk = (self.target_root / 'catalog.json').read_bytes()
        self.assertEqual(self.copy_with_free_bytes(AMPLE_FREE_BYTES, catalog_on_disk, catalog_on_disk),
                         {'filesWritten': 0, 'catalogSha256': sha256_hex(EMPTY_CATALOG_BYTES)})
        self.assertEqual(snapshot_tree(self.target_root), snapshot)

    def test_an_existing_identical_destination_on_another_volume_is_hashed_once_per_copy(self):
        for relative, payload in STORE_FILES:
            write_file(self.target_root / relative, payload)
        store_file_sources = self.store_file_sources()
        destinations = {self.target_root / relative for relative, _ in STORE_FILES}
        with patch.object(store_file_copy, 'sha256_of_file', wraps=store_file_copy.sha256_of_file) as hashed:
            copy_store_files(self.target_root, store_file_sources, None, EMPTY_CATALOG_BYTES, disk_usage=disk_usage_reader(AMPLE_FREE_BYTES))
        self.assertEqual(sorted(str(call.args[0]) for call in hashed.call_args_list), sorted(str(path) for path in destinations))

    def test_a_source_takes_the_verified_sha256_of_its_key_and_is_hashed_once_only_when_no_catalog_pins_it(self):
        relative, payload = STORE_FILES[0]
        source_path = self.source_root / relative
        verified_store_file_by_key = {relative.casefold(): VerifiedStoreFile(relative, '7' * 64)}
        with patch.object(store_file_copy, 'sha256_of_file', wraps=store_file_copy.sha256_of_file) as hashed:
            pinned_sources, unpinned_sources = {}, {}
            add_store_file_source(pinned_sources, relative, source_path, verified_store_file_by_key)
            self.assertEqual((pinned_sources, hashed.call_count), ({relative.casefold(): StoreFileSource(relative, source_path, '7' * 64)}, 0))
            add_store_file_source(unpinned_sources, relative, source_path, {})
            self.assertEqual((unpinned_sources, hashed.call_count),
                             ({relative.casefold(): StoreFileSource(relative, source_path, sha256_hex(payload))}, 1))

    def test_one_key_is_kept_once_with_its_first_source_and_refused_with_other_bytes_or_in_another_spelling(self):
        relative, payload = STORE_FILES[0]
        second_source_path = self.temporary_root / 'second-source' / 'l2' / relative
        write_file(second_source_path, payload)
        store_file_sources = self.store_file_sources()
        first_sources = dict(store_file_sources)
        add_store_file_source(store_file_sources, relative, second_source_path, {})
        self.assertEqual(store_file_sources, first_sources)
        self.assertEqual(store_file_sources[relative.casefold()], StoreFileSource(relative, self.source_root / relative, sha256_hex(payload)))
        other_spelling = relative.lower()
        self.assertNotEqual(other_spelling, relative)
        with self.assertRaisesRegex(CatalogWriteError, f'^Conflicting store file paths: {re.escape(other_spelling)}$'):
            add_store_file_source(store_file_sources, other_spelling, second_source_path, {})
        write_file(second_source_path, b'other bytes at the same path')
        with self.assertRaisesRegex(CatalogWriteError, f'^Conflicting store file paths: {re.escape(relative)}$'):
            add_store_file_source(store_file_sources, relative, second_source_path, {})
        self.assertEqual(store_file_sources, first_sources)

    def test_a_source_follows_the_store_file_path_rule(self):
        cases = (('.hidden/x.bin', 'Store file path is not a bounded /l2 resource path: .hidden/x.bin'),
                 ('catalog.json', 'The store catalog is written only by write_store: catalog.json'))
        for relative, message in cases:
            with self.subTest(relative=relative):
                write_file(self.source_root / relative, b'bytes outside the store file path rule')
                with self.assertRaisesRegex(CatalogWriteError, f'^{re.escape(message)}$'):
                    add_store_file_source({}, relative, self.source_root / relative, {})

    def test_a_source_changed_after_its_sha256_was_taken_stops_the_copy_and_leaves_the_target_as_it_was(self):
        write_file(self.target_root / 'catalog.json', EMPTY_CATALOG_BYTES)
        store_file_sources = self.store_file_sources()
        first_relative, first_payload = STORE_FILES[0]
        write_file(self.source_root / first_relative, b'bytes written after the verification')
        snapshot = snapshot_tree(self.target_root)
        with self.assertRaises(CatalogWriteError) as refusal:
            copy_store_files(self.target_root, store_file_sources, EMPTY_CATALOG_BYTES, PINNED_CATALOG_BYTES,
                             disk_usage=disk_usage_reader(AMPLE_FREE_BYTES))
        self.assertEqual(str(refusal.exception), f'Store file source no longer has its expected SHA-256 {sha256_hex(first_payload)}; '
                                                 f'copy stopped: {self.source_root / first_relative}')
        self.assertEqual(snapshot_tree(self.target_root), snapshot)

    def test_missing_bytes_plus_the_floor_over_the_free_bytes_are_refused_and_one_more_free_byte_lets_the_copy_write(self):
        (present_relative, present_payload), (_, missing_payload) = STORE_FILES
        write_file(self.target_root / present_relative, present_payload)
        snapshot = snapshot_tree(self.target_root)
        free_bytes = len(missing_payload) + BATCH_MINIMUM_FREE_BYTES - 1
        with self.assertRaises(CatalogWriteError) as refusal:
            self.copy_with_free_bytes(free_bytes, None, EMPTY_CATALOG_BYTES)
        self.assertEqual(str(refusal.exception),
                         f'Missing store files of {len(missing_payload)} bytes plus the floor of {BATCH_MINIMUM_FREE_BYTES} bytes exceed the '
                         f'{free_bytes} free bytes of the volume of {self.target_root}; nothing was written')
        self.assertEqual(snapshot_tree(self.target_root), snapshot)
        self.assertEqual(self.copy_with_free_bytes(free_bytes + 1, None, EMPTY_CATALOG_BYTES)['filesWritten'], 2)

    def test_the_free_bytes_are_read_at_the_nearest_existing_ancestor_of_a_target_root_that_does_not_exist(self):
        disk_usage = disk_usage_reader(AMPLE_FREE_BYTES)
        copy_store_files(self.target_root, self.store_file_sources(), None, EMPTY_CATALOG_BYTES, disk_usage=disk_usage)
        disk_usage.assert_called_once_with(self.temporary_root)

    def test_a_copy_with_no_missing_file_is_not_refused_for_low_free_space_and_does_not_read_the_free_bytes(self):
        self.copy_with_free_bytes(AMPLE_FREE_BYTES, None, EMPTY_CATALOG_BYTES)
        snapshot = snapshot_tree(self.target_root)
        disk_usage = disk_usage_reader(0)
        self.assertEqual(copy_store_files(self.target_root, self.store_file_sources(), EMPTY_CATALOG_BYTES, EMPTY_CATALOG_BYTES,
                                          disk_usage=disk_usage)['filesWritten'], 0)
        disk_usage.assert_not_called()
        self.assertEqual(snapshot_tree(self.target_root), snapshot)

    def assert_write_store_and_the_copy_refuse_alike(self, prepare_store_root, before, after, message_for_store_root):
        twin_root = self.temporary_root / 'twin' / 'l2'
        for store_root in (twin_root, self.target_root):
            prepare_store_root(store_root)
        snapshot = snapshot_tree(self.target_root)
        with self.assertRaises(CatalogWriteError) as write_store_refusal:
            write_store(twin_root, self.store_file_payloads(), before, after)
        with self.assertRaises(CatalogWriteError) as copy_refusal:
            self.copy_with_free_bytes(AMPLE_FREE_BYTES, before, after)
        self.assertEqual((str(write_store_refusal.exception), str(copy_refusal.exception)),
                         (message_for_store_root(twin_root), message_for_store_root(self.target_root)))
        self.assertEqual(snapshot_tree(self.target_root), snapshot)

    def assert_the_copy_without_free_bytes_is_refused_and_the_target_is_unchanged(self, message_pattern):
        snapshot = snapshot_tree(self.target_root)
        with self.assertRaisesRegex(CatalogWriteError, message_pattern):
            self.copy_with_free_bytes(0, None, PINNED_CATALOG_BYTES)
        self.assertEqual(snapshot_tree(self.target_root), snapshot)

    def test_an_existing_destination_with_other_bytes_is_refused_by_write_store_and_by_the_copy_each_with_its_own_message(self):
        relative, payload = STORE_FILES[1]
        twin_root = self.temporary_root / 'twin' / 'l2'
        for store_root in (twin_root, self.target_root):
            write_file(store_root / relative, OTHER_WRITER_BYTES)
        snapshot = snapshot_tree(self.target_root)
        with self.assertRaises(CatalogWriteError) as write_store_refusal:
            write_store(twin_root, self.store_file_payloads(), None, EMPTY_CATALOG_BYTES)
        with self.assertRaises(CatalogWriteError) as copy_refusal:
            self.copy_with_free_bytes(AMPLE_FREE_BYTES, None, EMPTY_CATALOG_BYTES)
        self.assertEqual((str(write_store_refusal.exception), str(copy_refusal.exception)),
                         (f'Existing immutable store file hashes to {sha256_hex(OTHER_WRITER_BYTES)} where this publish verified '
                          f'{sha256_hex(payload)}; preserved: {twin_root / relative}',
                          f'Existing immutable store file differs; preserved: {self.target_root / relative}'))
        self.assertEqual(snapshot_tree(self.target_root), snapshot)

    def test_a_catalog_changed_before_the_first_write_is_refused_as_write_store_refuses_it(self):
        self.assert_write_store_and_the_copy_refuse_alike(
            lambda store_root: write_file(store_root / 'catalog.json', OTHER_WRITER_CATALOG_BYTES), None, EMPTY_CATALOG_BYTES,
            lambda store_root: 'Catalog changed since it was read; preserved')

    def test_a_catalog_over_the_byte_cap_is_refused_as_write_store_refuses_it_and_one_at_the_cap_is_written(self):
        catalog_bytes = len(EMPTY_CATALOG_BYTES)
        with patch.object(catalog_writer, 'MAXIMUM_CATALOG_BYTES', catalog_bytes - 1):
            self.assert_write_store_and_the_copy_refuse_alike(
                lambda store_root: store_root.mkdir(parents=True), None, EMPTY_CATALOG_BYTES,
                lambda store_root: f'Store catalog of {catalog_bytes} bytes exceeds {catalog_bytes - 1} bytes; preserved: '
                                   f'{store_root / "catalog.json"}')
        with patch.object(catalog_writer, 'MAXIMUM_CATALOG_BYTES', catalog_bytes):
            self.assertEqual(self.copy_with_free_bytes(AMPLE_FREE_BYTES, None, EMPTY_CATALOG_BYTES)['filesWritten'], 3)
        self.assertEqual((self.target_root / 'catalog.json').read_bytes(), EMPTY_CATALOG_BYTES)

    def test_a_catalog_changed_while_files_were_copied_is_refused_and_keeps_the_bytes_of_the_other_writer(self):
        copy_immutable_store_file = store_file_copy.copy_immutable_store_file

        def copy_then_change_catalog(target_root, store_file_source):
            copy_immutable_store_file(target_root, store_file_source)
            write_file(self.target_root / 'catalog.json', OTHER_WRITER_CATALOG_BYTES)

        with patch.object(store_file_copy, 'copy_immutable_store_file', copy_then_change_catalog):
            with self.assertRaisesRegex(CatalogWriteError, '^Catalog changed since it was read; preserved$'):
                self.copy_with_free_bytes(AMPLE_FREE_BYTES, None, EMPTY_CATALOG_BYTES)
        self.assertEqual((self.target_root / 'catalog.json').read_bytes(), OTHER_WRITER_CATALOG_BYTES)

    def test_a_destination_that_reads_back_with_another_sha256_is_refused_and_leaves_no_catalog_and_no_temporary_file(self):
        destination = self.target_root / STORE_FILES[0][0]
        real_sha256_of_file = store_file_copy.sha256_of_file

        def sha256_with_a_differing_read_back(path):
            return '0' * 64 if Path(path) == destination else real_sha256_of_file(path)

        with patch.object(store_file_copy, 'sha256_of_file', sha256_with_a_differing_read_back):
            with self.assertRaises(CatalogWriteError) as refusal:
                self.copy_with_free_bytes(AMPLE_FREE_BYTES, None, EMPTY_CATALOG_BYTES)
        self.assertEqual(str(refusal.exception), f'Runtime copy hash differs: {destination}')
        self.assertFalse((self.target_root / 'catalog.json').exists())
        self.assertEqual(temporary_file_paths(self.target_root), [])

    def assert_a_first_destination_rewritten_after_the_free_space_guard_is_refused_as_immutable_write_refuses_it(self):
        (first_relative, first_payload), (second_relative, _) = STORE_FILES
        destination = self.target_root / first_relative
        require_free_bytes_for_missing_store_files = store_file_copy.require_free_bytes_for_missing_store_files

        def guard_then_rewrite_the_first_destination(target_root, missing_sources, disk_usage):
            require_free_bytes_for_missing_store_files(target_root, missing_sources, disk_usage)
            write_file(destination, OTHER_WRITER_BYTES)

        with patch.object(store_file_copy, 'require_free_bytes_for_missing_store_files', guard_then_rewrite_the_first_destination):
            with self.assertRaises(CatalogWriteError) as copy_refusal:
                self.copy_with_free_bytes(AMPLE_FREE_BYTES, None, EMPTY_CATALOG_BYTES)
        self.assertEqual(str(copy_refusal.exception), f'Existing immutable runtime asset is corrupt; preserved: {destination}')
        self.assertEqual(destination.read_bytes(), OTHER_WRITER_BYTES)
        self.assertFalse((self.target_root / second_relative).exists())
        self.assertFalse((self.target_root / 'catalog.json').exists())
        self.assertEqual(temporary_file_paths(self.target_root), [])
        with self.assertRaises(CatalogWriteError) as immutable_write_refusal:
            verified_file_writes.immutable_write(destination, first_payload)
        self.assertEqual(str(immutable_write_refusal.exception), str(copy_refusal.exception))

    def test_a_destination_created_with_other_bytes_after_the_destination_check_is_refused_and_never_overwritten(self):
        self.assert_a_first_destination_rewritten_after_the_free_space_guard_is_refused_as_immutable_write_refuses_it()

    def test_a_destination_changed_after_the_destination_check_found_it_identical_is_refused_and_never_overwritten(self):
        first_relative, first_payload = STORE_FILES[0]
        write_file(self.target_root / first_relative, first_payload)
        self.assert_a_first_destination_rewritten_after_the_free_space_guard_is_refused_as_immutable_write_refuses_it()

    def copy_while_another_writer_creates_the_missing_destination(self, other_writer_payload):
        (present_relative, present_payload), (missing_relative, _) = STORE_FILES
        write_file(self.target_root / present_relative, present_payload)
        destination = self.target_root / missing_relative
        write_hashed_source_chunks = store_file_copy.write_hashed_source_chunks
        chunk_step_source_paths = []

        def write_chunks_then_create_the_destination(source_path, temporary_file):
            chunk_step_source_paths.append(source_path)
            copied_sha256 = write_hashed_source_chunks(source_path, temporary_file)
            write_file(destination, other_writer_payload)
            os.utime(destination, ns=(FIXED_PAST_MODIFICATION_TIME_NS, FIXED_PAST_MODIFICATION_TIME_NS))
            return copied_sha256

        try:
            with patch.object(store_file_copy, 'write_hashed_source_chunks', write_chunks_then_create_the_destination):
                return self.copy_with_free_bytes(AMPLE_FREE_BYTES, None, EMPTY_CATALOG_BYTES)
        finally:
            self.assertEqual(chunk_step_source_paths, [self.source_root / missing_relative])
            self.assertEqual(temporary_file_paths(self.target_root), [])

    def test_a_destination_created_with_other_bytes_while_its_source_is_copied_is_refused_and_never_overwritten(self):
        destination = self.target_root / STORE_FILES[1][0]
        with self.assertRaises(CatalogWriteError) as refusal:
            self.copy_while_another_writer_creates_the_missing_destination(OTHER_WRITER_BYTES)
        self.assertEqual(str(refusal.exception), f'Existing immutable runtime asset is corrupt; preserved: {destination}')
        self.assertEqual(destination.read_bytes(), OTHER_WRITER_BYTES)
        self.assertFalse((self.target_root / 'catalog.json').exists())

    def test_a_destination_created_with_identical_bytes_while_its_source_is_copied_is_kept_and_not_replaced(self):
        missing_relative, missing_payload = STORE_FILES[1]
        destination = self.target_root / missing_relative
        self.assertEqual(self.copy_while_another_writer_creates_the_missing_destination(missing_payload),
                         {'filesWritten': 2, 'catalogSha256': sha256_hex(EMPTY_CATALOG_BYTES)})
        self.assertEqual((destination.read_bytes(), destination.stat().st_mtime_ns), (missing_payload, FIXED_PAST_MODIFICATION_TIME_NS))

    def test_the_refusals_before_the_first_write_come_in_the_order_of_write_store_and_the_free_space_guard_comes_last(self):
        differing_destination = self.target_root / STORE_FILES[1][0]
        write_file(differing_destination, OTHER_WRITER_BYTES)
        write_file(self.target_root / 'catalog.json', EMPTY_CATALOG_BYTES)
        with patch.object(catalog_writer, 'MAXIMUM_CATALOG_BYTES', len(PINNED_CATALOG_BYTES) - 1):
            self.assert_the_copy_without_free_bytes_is_refused_and_the_target_is_unchanged('^Existing immutable store file differs; preserved: ')
            differing_destination.unlink()
            self.assert_the_copy_without_free_bytes_is_refused_and_the_target_is_unchanged('^Catalog changed since it was read; preserved$')
            (self.target_root / 'catalog.json').unlink()
            self.assert_the_copy_without_free_bytes_is_refused_and_the_target_is_unchanged(
                '^Store catalog of [0-9]+ bytes exceeds [0-9]+ bytes; preserved: ')
        self.assert_the_copy_without_free_bytes_is_refused_and_the_target_is_unchanged('free bytes of the volume of .*; nothing was written$')
        self.assertEqual(self.copy_with_free_bytes(AMPLE_FREE_BYTES, None, PINNED_CATALOG_BYTES)['filesWritten'], 3)

    def test_a_store_root_below_a_junction_is_refused_and_the_junction_target_keeps_what_it_held(self):
        junction_target = self.temporary_root / 'junction-target'
        write_file(junction_target / 'store-file.bin', b'shared store bytes')
        snapshot = snapshot_tree(junction_target)
        link = self.temporary_root / 'store-link'
        self.make_junction(link, junction_target)
        with self.assertRaisesRegex(StorePathError, 'Symlink/junction/reparse boundary refused'):
            copy_store_files(link / 'l2', self.store_file_sources(), None, EMPTY_CATALOG_BYTES, disk_usage=disk_usage_reader(AMPLE_FREE_BYTES))
        self.assertEqual(snapshot_tree(junction_target), snapshot)

    def test_copying_a_file_of_eight_chunks_keeps_the_traced_peak_below_the_file_size(self):
        relative = 'models/large-archive.bin'
        with open(self.source_root / relative, 'wb') as large_source_file:
            for block_index in range(LARGE_FILE_CHUNK_COUNT):
                large_source_file.write(bytes([block_index]) * STORE_FILE_COPY_CHUNK_BYTES)
        store_file_sources = {}
        add_store_file_source(store_file_sources, relative, self.source_root / relative, {})
        (large_source,) = store_file_sources.values()
        tracemalloc.start()
        try:
            copy_store_files(self.target_root, store_file_sources, None, EMPTY_CATALOG_BYTES, disk_usage=disk_usage_reader(AMPLE_FREE_BYTES))
            traced_peak_bytes = tracemalloc.get_traced_memory()[1]
        finally:
            tracemalloc.stop()
        self.assertLess(traced_peak_bytes, LARGE_FILE_CHUNK_COUNT * STORE_FILE_COPY_CHUNK_BYTES)
        self.assertEqual(sha256_of_file(self.target_root / relative), large_source.sha256)


class StoreFileLinkTests(StoreFileSourcesTestCase):
    def name_counts(self, root):
        return [os.stat(root / relative).st_nlink for relative, _ in STORE_FILES]

    def file_numbers(self, root):
        return [os.stat(root / relative).st_ino for relative, _ in STORE_FILES]

    def test_the_files_of_a_target_on_the_source_volume_are_second_names_of_their_sources_and_need_only_the_floor_free(self):
        self.assertEqual(self.copy_with_free_bytes(BATCH_MINIMUM_FREE_BYTES, None, EMPTY_CATALOG_BYTES)['filesWritten'], 3)
        self.assertEqual((self.file_numbers(self.target_root), self.name_counts(self.source_root)), (self.file_numbers(self.source_root), [2, 2]))
        self.assertEqual(bytes_by_relative_path(self.target_root), {**dict(STORE_FILES), 'catalog.json': EMPTY_CATALOG_BYTES})
        snapshot = snapshot_tree(self.target_root)
        self.assertEqual(self.copy_with_free_bytes(0, EMPTY_CATALOG_BYTES, EMPTY_CATALOG_BYTES)['filesWritten'], 0)
        self.assertEqual(snapshot_tree(self.target_root), snapshot)

    def test_destinations_that_are_names_of_their_sources_are_checked_without_reading_a_byte(self):
        self.copy_with_free_bytes(AMPLE_FREE_BYTES, None, EMPTY_CATALOG_BYTES)
        store_file_sources = self.store_file_sources()
        with patch.object(store_file_copy, 'sha256_of_file', wraps=store_file_copy.sha256_of_file) as hashed:
            self.assertEqual(copy_store_files(self.target_root, store_file_sources, EMPTY_CATALOG_BYTES, PINNED_CATALOG_BYTES,
                                              disk_usage=disk_usage_reader(0))['filesWritten'], 1)
        self.assertEqual(hashed.call_count, 0)

    def test_a_destination_relinked_to_a_name_of_the_same_bytes_between_its_check_and_the_write_is_kept(self):
        self.copy_with_free_bytes(AMPLE_FREE_BYTES, None, EMPTY_CATALOG_BYTES)
        first_relative, first_payload = STORE_FILES[0]
        destination = self.target_root / first_relative
        twin = self.temporary_root / 'twin' / 'twin.bin'
        write_file(twin, first_payload)
        require_free_bytes_for_missing_store_files = store_file_copy.require_free_bytes_for_missing_store_files

        def guard_then_relink_the_first_destination(target_root, missing_sources, disk_usage):
            require_free_bytes_for_missing_store_files(target_root, missing_sources, disk_usage)
            temporary_link = destination.with_name(destination.name + '.relink')
            os.link(twin, temporary_link)
            os.replace(temporary_link, destination)

        with patch.object(store_file_copy, 'require_free_bytes_for_missing_store_files', guard_then_relink_the_first_destination):
            self.assertEqual(self.copy_with_free_bytes(AMPLE_FREE_BYTES, EMPTY_CATALOG_BYTES, PINNED_CATALOG_BYTES)['filesWritten'], 1)
        self.assertEqual((os.stat(destination).st_ino, destination.read_bytes()), (os.stat(twin).st_ino, first_payload))

    def test_a_copy_into_a_shared_store_root_holds_its_store_lock(self):
        shared_store_root = self.temporary_root / 'public' / 'l2'
        with shared_store_publish_lock(shared_store_root):
            with self.assertRaisesRegex(InterprocessLockError, 'may not take a second lock'):
                copy_store_files(shared_store_root, self.store_file_sources(), None, EMPTY_CATALOG_BYTES,
                                 disk_usage=disk_usage_reader(AMPLE_FREE_BYTES))
        self.assertFalse(shared_store_root.exists())

    def test_the_shared_store_root_and_a_lane_store_root_on_the_source_volume_both_link(self):
        for store_root in (self.temporary_root / 'public' / 'l2', self.temporary_root / 'artifacts' / 'lane-store' / 'integration' / 'l2'):
            copy_store_files(store_root, self.store_file_sources(), None, EMPTY_CATALOG_BYTES, disk_usage=disk_usage_reader(AMPLE_FREE_BYTES))
            self.assertEqual(self.file_numbers(store_root), self.file_numbers(self.source_root), store_root)
        self.assertEqual(self.name_counts(self.source_root), [3, 3])

    def test_a_source_that_holds_the_most_names_a_shared_file_may_hold_is_copied_and_needs_its_bytes_free(self):
        with patch.object(linked_file_copy, 'MAXIMUM_NAMES_PER_SHARED_FILE', 1):
            with self.assertRaisesRegex(CatalogWriteError, '; nothing was written$'):
                self.copy_with_free_bytes(BATCH_MINIMUM_FREE_BYTES, None, EMPTY_CATALOG_BYTES)
            self.assertEqual(self.copy_with_free_bytes(AMPLE_FREE_BYTES, None, EMPTY_CATALOG_BYTES)['filesWritten'], 3)
        self.assertEqual((self.name_counts(self.target_root), self.name_counts(self.source_root)), ([1, 1], [1, 1]))

    def test_a_link_refused_with_windows_error_1142_is_copied_with_its_sha256_verified(self):
        def refuse_the_link_as_too_many_names(source_path, destination_path):
            raise OSError(None, 'too many names', str(destination_path), TOO_MANY_LINKS_WINDOWS_ERROR)

        with patch.object(hard_link_name_limit.os, 'link', refuse_the_link_as_too_many_names):
            self.assertEqual(self.copy_with_free_bytes(AMPLE_FREE_BYTES, None, EMPTY_CATALOG_BYTES)['filesWritten'], 3)
        self.assertEqual((self.name_counts(self.target_root), self.name_counts(self.source_root)), ([1, 1], [1, 1]))
        self.assertEqual(bytes_by_relative_path(self.target_root), {**dict(STORE_FILES), 'catalog.json': EMPTY_CATALOG_BYTES})
        self.assertEqual(temporary_file_paths(self.target_root), [])

    def test_a_target_on_a_second_volume_is_copied_and_needs_the_missing_bytes_free(self):
        simulate_a_second_volume(self)
        with self.assertRaisesRegex(CatalogWriteError, '; nothing was written$'):
            self.copy_with_free_bytes(BATCH_MINIMUM_FREE_BYTES, None, EMPTY_CATALOG_BYTES)
        self.assertEqual(self.copy_with_free_bytes(AMPLE_FREE_BYTES, None, EMPTY_CATALOG_BYTES)['filesWritten'], 3)
        self.assertEqual((self.name_counts(self.target_root), self.name_counts(self.source_root)), ([1, 1], [1, 1]))

    def test_a_source_changed_after_its_sha256_was_taken_is_refused_and_leaves_no_destination(self):
        write_file(self.target_root / 'catalog.json', EMPTY_CATALOG_BYTES)
        store_file_sources = self.store_file_sources()
        first_relative, first_payload = STORE_FILES[0]
        write_file(self.source_root / first_relative, b'bytes written after the verification')
        snapshot = snapshot_tree(self.target_root)
        with self.assertRaises(CatalogWriteError) as refusal:
            copy_store_files(self.target_root, store_file_sources, EMPTY_CATALOG_BYTES, PINNED_CATALOG_BYTES,
                             disk_usage=disk_usage_reader(AMPLE_FREE_BYTES))
        self.assertEqual(str(refusal.exception), f'Store file source no longer has its expected SHA-256 {sha256_hex(first_payload)}; '
                                                 f'copy stopped: {self.source_root / first_relative}')
        self.assertEqual((snapshot_tree(self.target_root), self.name_counts(self.source_root)), (snapshot, [1, 1]))

    def link_while_another_writer_publishes_the_first_destination(self, other_writer_payload):
        destination = self.target_root / STORE_FILES[0][0]
        link_source_to_absent_destination = store_file_copy.link_source_to_absent_destination

        def publish_the_first_destination_then_link(store_file_source, link_destination):
            if link_destination == destination:
                write_file(destination, other_writer_payload)
                os.utime(destination, ns=(FIXED_PAST_MODIFICATION_TIME_NS, FIXED_PAST_MODIFICATION_TIME_NS))
            link_source_to_absent_destination(store_file_source, link_destination)

        with patch.object(store_file_copy, 'link_source_to_absent_destination', publish_the_first_destination_then_link):
            return self.copy_with_free_bytes(AMPLE_FREE_BYTES, None, EMPTY_CATALOG_BYTES)

    def test_a_destination_published_meanwhile_with_identical_bytes_is_verified_and_never_replaced(self):
        first_relative, first_payload = STORE_FILES[0]
        destination = self.target_root / first_relative
        self.assertEqual(self.link_while_another_writer_publishes_the_first_destination(first_payload)['filesWritten'], 3)
        self.assertEqual((destination.read_bytes(), destination.stat().st_mtime_ns), (first_payload, FIXED_PAST_MODIFICATION_TIME_NS))
        self.assertEqual((self.name_counts(self.target_root), self.name_counts(self.source_root)), ([1, 2], [1, 2]))

    def test_a_destination_published_meanwhile_with_other_bytes_is_refused_and_never_replaced(self):
        destination = self.target_root / STORE_FILES[0][0]
        with self.assertRaises(CatalogWriteError) as refusal:
            self.link_while_another_writer_publishes_the_first_destination(OTHER_WRITER_BYTES)
        self.assertEqual(str(refusal.exception), f'Existing immutable runtime asset is corrupt; preserved: {destination}')
        self.assertEqual((destination.read_bytes(), os.stat(destination).st_nlink), (OTHER_WRITER_BYTES, 1))
        self.assertFalse((self.target_root / 'catalog.json').exists())


if __name__ == '__main__':
    unittest.main()
