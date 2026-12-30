from __future__ import annotations

from dataclasses import dataclass
import struct

from native_catalog.ue2 import FormatError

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
    resolution: str = EXACT_QUALIFIED_RESOLUTION


class SyntheticSkillAgentPackage:
    def __init__(self, tags):
        self.tags = tags

    def properties(self, item):
        return [dict(tag) for tag in self.tags], None


class SyntheticSkillAgentPackages:
    def __init__(self, agents_by_reference):
        self.agents_by_reference = {reference.lower(): agent for reference, agent in agents_by_reference.items()}

    def resolve(self, reference, expected=None):
        agent = self.agents_by_reference.get(reference.lower())
        if agent is None:
            raise FormatError('Native object missing/ambiguous: ' + reference)
        class_name = agent.class_object.rsplit('.', 1)[-1]
        item = {'object': agent.object_name, 'name': agent.object_name.rsplit('.', 1)[-1], 'className': class_name,
                'classObject': agent.class_object}
        source = {'reference': reference, 'object': agent.object_name, 'class': class_name, 'classObject': agent.class_object,
                  'resolution': agent.resolution, 'package': SYNTHETIC_SKILL_PACKAGE_PATH, 'packageSha256': SYNTHETIC_SKILL_PACKAGE_SHA256}
        return source, SyntheticSkillAgentPackage(agent.tags), item


def authored_skill_agent(reference):
    return SyntheticSkillAgent(exported_object_name(reference), (float_tag('FlyingTime', SYNTHETIC_AUTHORED_SECONDS),))


def authored_skill_agent_packages(references):
    return SyntheticSkillAgentPackages({reference: authored_skill_agent(reference) for reference in references})


def expected_effect_agent(reference, resolution, flying_time, object_name=None):
    resolved = resolution is not None
    return {'reference': reference, 'resolution': resolution, 'object': (object_name or exported_object_name(reference)) if resolved else None,
            'package': SYNTHETIC_SKILL_PACKAGE_PATH if resolved else None, 'packageSha256': SYNTHETIC_SKILL_PACKAGE_SHA256 if resolved else None,
            'flyingTime': flying_time}


def expected_authored_effect_agent(reference):
    return expected_effect_agent(reference, EXACT_QUALIFIED_RESOLUTION, {'status': 'authored', 'seconds': SYNTHETIC_AUTHORED_SECONDS})
