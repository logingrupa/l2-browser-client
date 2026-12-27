from pathlib import PurePosixPath

from native_assets_lib.texture_mips import REVIEWED_VERSIONS
from native_catalog.client_package_files import NATIVE, inspect_header
from native_catalog.skeletal import SkeletalReader
from native_catalog.ue2 import FormatError

SKELETAL_PACKAGE_DIRECTORY = 'animations'
SKELETAL_PACKAGE_SUFFIXES = ('.ukx', '.usk')
MESH_PACKAGE_SUFFIXES = ('.ukx',)
TEXTURE_PACKAGE_SUFFIXES = ('.ukx', '.utx')
SOUND_PACKAGE_SUFFIXES = ('.uax',)
EFFECT_PACKAGE_SUFFIXES = tuple(sorted(NATIVE))
ACCEPTED_GATE = 'accepted'
REFUSED_GATE = 'refused'
NOT_APPLICABLE_GATE = 'not-applicable'
UNSUPPORTED_HEADER_REASON = 'decode-failed:unsupported-native'


class PackageHeaderView:
    def __init__(self, package_summary):
        self.summary = package_summary

    def properties(self, item):
        return {}, None


def skeletal_reader_gate(package_summary):
    try:
        SkeletalReader(PackageHeaderView(package_summary), {'className': 'SkeletalMesh'})
    except FormatError:
        return REFUSED_GATE
    return ACCEPTED_GATE


def texture_reader_gate(package_summary):
    return ACCEPTED_GATE if (package_summary['version'], package_summary['licenseeVersion']) in REVIEWED_VERSIONS else REFUSED_GATE


def lock_skeletal_package_paths(lock):
    return sorted(path for path in lock.records_by_path
                  if PurePosixPath(path).parts[0] == SKELETAL_PACKAGE_DIRECTORY and PurePosixPath(path).suffix.lower() in SKELETAL_PACKAGE_SUFFIXES)


def lock_equal_paths_by_casefolded_stem(lock):
    paths_by_stem = {}
    for path, record in lock.records_by_path.items():
        if record['class'] == 'equal':
            paths_by_stem.setdefault(PurePosixPath(path).stem.casefold(), []).append(path)
    return paths_by_stem


def package_name_of(object_name):
    return object_name.split('.', 1)[0]


def licensee_gap_reason(prefix, package_summary):
    if package_summary is None:
        return UNSUPPORTED_HEADER_REASON
    return f'{prefix}:{package_summary["version"]}/{package_summary["licenseeVersion"]}'


class ActorPackageCensus:
    def __init__(self, client_access, skeletal_package_paths):
        self.client_access = client_access
        self.lock_equal_paths_by_stem = lock_equal_paths_by_casefolded_stem(client_access.lock)
        self.header_summaries_by_path = {}
        self.texture_package_paths = set()
        for path in skeletal_package_paths:
            self.package_summary(path)

    def package_summary(self, path):
        if path not in self.header_summaries_by_path:
            observation = inspect_header(self.client_access.require_equal_file(path))
            self.header_summaries_by_path[path] = observation['summary'] if observation['status'] == 'header-readable' else None
        return self.header_summaries_by_path[path]

    def resolve_package_paths(self, object_name, suffixes):
        return [path for path in self.lock_equal_paths_by_stem.get(package_name_of(object_name).casefold(), ())
                if PurePosixPath(path).suffix.lower() in suffixes]

    def resolution_gap_reason(self, object_name, suffixes, missing_reason_prefix):
        paths = self.resolve_package_paths(object_name, suffixes)
        if not paths:
            return f'{missing_reason_prefix}:{package_name_of(object_name)}'
        if len(paths) > 1:
            return f'package-name-ambiguous:{package_name_of(object_name)}'
        return None

    def mesh_gap_reason(self, mesh):
        resolution_reason = self.resolution_gap_reason(mesh, MESH_PACKAGE_SUFFIXES, 'mesh-package-not-in-client')
        if resolution_reason is not None:
            return resolution_reason
        package_summary = self.package_summary(self.resolve_package_paths(mesh, MESH_PACKAGE_SUFFIXES)[0])
        if package_summary is not None and skeletal_reader_gate(package_summary) == ACCEPTED_GATE:
            return None
        return licensee_gap_reason('skeletal-licensee-unsupported', package_summary)

    def texture_gap_reason(self, texture):
        resolution_reason = self.resolution_gap_reason(texture, TEXTURE_PACKAGE_SUFFIXES, 'texture-package-not-in-client')
        if resolution_reason is not None:
            return resolution_reason
        path = self.resolve_package_paths(texture, TEXTURE_PACKAGE_SUFFIXES)[0]
        self.texture_package_paths.add(path)
        package_summary = self.package_summary(path)
        if package_summary is not None and texture_reader_gate(package_summary) == ACCEPTED_GATE:
            return None
        return licensee_gap_reason('texture-licensee-unsupported', package_summary)

    def effect_gap_reason(self, effect_object):
        return self.resolution_gap_reason(effect_object, EFFECT_PACKAGE_SUFFIXES, 'mesh-package-not-in-client')

    def sound_package_resolves(self, sound_reference):
        return len(self.resolve_package_paths(sound_reference, SOUND_PACKAGE_SUFFIXES)) == 1

    def resolved_source_identity(self, object_name, suffixes):
        paths = self.resolve_package_paths(object_name, suffixes)
        if len(paths) != 1:
            return None
        return {'path': paths[0], 'sha256': self.client_access.lock.record(paths[0])['eSha256'], 'object': object_name}

    def mesh_source_identity(self, mesh):
        return self.resolved_source_identity(mesh, MESH_PACKAGE_SUFFIXES)

    def effect_source_identity(self, effect_object):
        return self.resolved_source_identity(effect_object, EFFECT_PACKAGE_SUFFIXES)

    def package_row(self, path):
        package_summary = self.header_summaries_by_path[path]
        skeletal_applicable = PurePosixPath(path).suffix.lower() in SKELETAL_PACKAGE_SUFFIXES
        texture_applicable = path in self.texture_package_paths
        if package_summary is None:
            return {'path': path, 'packageVersion': None, 'licensee': None, 'wrapper': None,
                    'skeletalReaderGate': REFUSED_GATE if skeletal_applicable else NOT_APPLICABLE_GATE,
                    'textureReaderGate': REFUSED_GATE if texture_applicable else NOT_APPLICABLE_GATE}
        return {'path': path, 'packageVersion': package_summary['version'], 'licensee': package_summary['licenseeVersion'],
                'wrapper': package_summary['wrapper'],
                'skeletalReaderGate': skeletal_reader_gate(package_summary) if skeletal_applicable else NOT_APPLICABLE_GATE,
                'textureReaderGate': texture_reader_gate(package_summary) if texture_applicable else NOT_APPLICABLE_GATE}

    def package_rows(self):
        return [self.package_row(path) for path in sorted(self.header_summaries_by_path)]
