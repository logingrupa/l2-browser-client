import json
from pathlib import Path
import sys
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from native_assets_lib.material_class_ancestry import MaterialClassResolver

SURVEY_NAMES_PATH = ROOT / 'tests' / 'fixtures' / 'material-survey-eq4b' / 'survey-names.json'
ZERO_BASED_TO_OUR_EXPORT_INDEX = 1
SCRIPT_CLASS_IMPORT_INDEX = -1


def read_survey_names():
    return json.loads(SURVEY_NAMES_PATH.read_bytes())


def material_export(object_path, class_name, our_export_index):
    return {'exportIndex': our_export_index, 'name': object_path.rsplit('.', 1)[-1], 'object': object_path,
            'classObject': f'Engine.{class_name}', 'className': class_name, 'classIndex': SCRIPT_CLASS_IMPORT_INDEX}


def fixture_package(package_name, exports, imports=()):
    return SimpleNamespace(package_name=package_name, exports=sorted(exports, key=lambda item: item['exportIndex']), imports=list(imports))


def survey_export(survey_export_record):
    return material_export(survey_export_record['path'], survey_export_record['class'],
                           survey_export_record['index'] + ZERO_BASED_TO_OUR_EXPORT_INDEX)


def survey_packages_by_file(survey):
    exports_by_file = {}
    for entries in survey['names'].values():
        for entry in entries:
            for record in [entry['export'], *entry.get('otherExports', [])]:
                if record is not None:
                    exports_by_file.setdefault(entry['package'], {})[record['index']] = survey_export(record)
            exports_by_file.setdefault(entry['package'], {})
    return {file: fixture_package(Path(file).stem, exports.values()) for file, exports in exports_by_file.items()}


def class_chain_script_packages(class_chains):
    super_class_by_class = {}
    for chain in class_chains.values():
        for class_object, super_class in zip(chain, [*chain[1:], None]):
            super_class_by_class[class_object] = super_class
    super_objects = sorted({super_class for super_class in super_class_by_class.values() if super_class})
    packages = {}
    for class_object, super_class in super_class_by_class.items():
        package_name, class_name = class_object.split('.')
        super_index = -(super_objects.index(super_class) + 1) if super_class else 0
        packages.setdefault(package_name, []).append({'classIndex': 0, 'outerIndex': 0, 'name': class_name, 'superIndex': super_index})
    object_name = lambda index: super_objects[-index - 1] if index else None
    return {name: SimpleNamespace(exports=exports, object_name=object_name) for name, exports in packages.items()}


def survey_material_class_resolver(survey):
    script_packages = class_chain_script_packages(survey['classes']['material'])
    return MaterialClassResolver(lambda class_object, package_name: script_packages[package_name])
