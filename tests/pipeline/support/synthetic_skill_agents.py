from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
import struct

from actors.skill_agent_flying_time import SKILL_AGENT_CLASS_NAME
from native_catalog.ue2 import FormatError
from native_catalog.unreal_class_sources import SourcePackages

SYNTHETIC_CLIENT_ROOT = Path('synthetic-client')
SYNTHETIC_SKILL_PACKAGE_NAME = 'skill'
SYNTHETIC_SKILL_PACKAGE_PATH = 'animations/Synthetic.usk'
SYNTHETIC_SKILL_PACKAGE_SHA256 = 'c' * 64
SYNTHETIC_AGENT_CLASS_OBJECT = 'Synthetic.SkillAgent'
SYNTHETIC_AUTHORED_SECONDS = 0.25
EXACT_QUALIFIED_RESOLUTION = 'exact-qualified-object'
LEAF_REFERENCE_RESOLUTION = 'unique-package-leaf-reference'
FLOAT_PROPERTY_TYPE = 4
INT_PROPERTY_TYPE = 2


def property_tag(name, property_type, value, array_index=None):
    payload = struct.pack('<f' if property_type == FLOAT_PROPERTY_TYPE else '<i', value)
    return {'name': name, 'type': property_type, 'arrayIndex': array_index, 'structName': None, 'offset': 0, 'payloadOffset': 0,
            'payloadHex': payload.hex(), 'value': value, 'status': 'decoded'}


def float_tag(name, value, array_index=None):
    return property_tag(name, FLOAT_PROPERTY_TYPE, struct.unpack('<f', struct.pack('<f', value))[0], array_index)


def exported_object_name(reference):
    return reference[:1].upper() + reference[1:]


@dataclass(frozen=True)
class SyntheticSkillAgent:
    object_name: str
    tags: tuple
    class_object: str = SYNTHETIC_AGENT_CLASS_OBJECT
    class_name: str = SKILL_AGENT_CLASS_NAME


class SyntheticSkillAgentPackage:
    def __init__(self, agents, names_without_exports):
        self.filename = SYNTHETIC_SKILL_PACKAGE_PATH.rsplit('/', 1)[-1]
        self.source_hash = SYNTHETIC_SKILL_PACKAGE_SHA256
        self.exports = [{'object': agent.object_name, 'name': agent.object_name.rsplit('.', 1)[-1], 'className': agent.class_name,
                         'classObject': agent.class_object, 'exportIndex': export_index, 'offset': 0, 'size': 0}
                        for export_index, agent in enumerate(agents)]
        self.names = [item['name'] for item in self.exports] + list(names_without_exports)
        self.tags_by_export_index = {export_index: agent.tags for export_index, agent in enumerate(agents)}

    def properties(self, item):
        return [dict(tag) for tag in self.tags_by_export_index[item['exportIndex']]], None


class SyntheticSkillAgentPackages(SourcePackages):
    def __init__(self, agents, names_without_exports=()):
        self.client = SYNTHETIC_CLIENT_ROOT
        self.package = SyntheticSkillAgentPackage(tuple(agents), names_without_exports)

    def get(self, name):
        if name.lower() != SYNTHETIC_SKILL_PACKAGE_NAME:
            raise FormatError('Native package missing/ambiguous: ' + name)
        return self.client / SYNTHETIC_SKILL_PACKAGE_PATH, self.package


def authored_skill_agent(reference):
    return SyntheticSkillAgent(exported_object_name(reference), (float_tag('FlyingTime', SYNTHETIC_AUTHORED_SECONDS),))


def authored_skill_agent_packages(references):
    return SyntheticSkillAgentPackages(authored_skill_agent(reference) for reference in references)


def expected_effect_agent(reference, resolution, flying_time, object_name=None):
    resolved = resolution is not None
    return {'reference': reference, 'resolution': resolution, 'object': (object_name or exported_object_name(reference)) if resolved else None,
            'package': SYNTHETIC_SKILL_PACKAGE_PATH if resolved else None, 'packageSha256': SYNTHETIC_SKILL_PACKAGE_SHA256 if resolved else None,
            'flyingTime': flying_time}


def expected_authored_effect_agent(reference):
    return expected_effect_agent(reference, EXACT_QUALIFIED_RESOLUTION, {'status': 'authored', 'seconds': SYNTHETIC_AUTHORED_SECONDS})
