from __future__ import annotations

import math
import struct

from native_assets_lib.class_defaults import read_class_defaults_with_provenance, read_class_field_declarations
from native_assets_lib.object_property_values import object_values
from native_catalog.ue2 import FormatError

SKILL_AGENT_CLASS_NAME = 'SkillVisualEffect'
SKILL_AGENT_CLASS_OBJECT = 'Engine.SkillVisualEffect'
FLYING_TIME_FIELD = 'FlyingTime'
FLOAT_PROPERTY_TYPE = 4
FLOAT_DECLARED_TYPE = 'float'
FLOAT32_FORMAT = '<f'
UE_ZERO_PROVENANCE = 'ue-zero'
AUTHORED_FLYING_TIME_STATUS = 'authored'
CLASS_DEFAULT_FLYING_TIME_STATUS = 'class-default'
ABSENT_FLYING_TIME_STATUS = 'absent'
AGENT_UNRESOLVED_REASON_PREFIX = 'skill-effect-agent-unresolved:'
AGENT_ABSENT_FROM_SKILL_USK_REASON_PREFIX = 'skill-effect-agent-absent-from-skill-usk:'
FLYING_TIME_UNDECLARED_REASON_PREFIX = 'skill-effect-agent-flying-time-undeclared:'
FLYING_TIME_DECLARED_TYPE_REASON_PREFIX = 'skill-effect-agent-flying-time-declared-type:'
FLYING_TIME_UE_ZERO_REASON_PREFIX = 'skill-effect-agent-flying-time-ue-zero:'


class SkillAgentFlyingTimeError(ValueError):
    pass


def float32_seconds(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise SkillAgentFlyingTimeError(f'{FLYING_TIME_FIELD} value is not a number: {value!r}')
    try:
        seconds = struct.unpack(FLOAT32_FORMAT, struct.pack(FLOAT32_FORMAT, value))[0]
    except OverflowError as error:
        raise SkillAgentFlyingTimeError(f'{FLYING_TIME_FIELD} value {value!r} lies outside float32') from error
    if not math.isfinite(seconds):
        raise SkillAgentFlyingTimeError(f'{FLYING_TIME_FIELD} value {value!r} is not finite')
    return seconds


def absent_flying_time(reason):
    return {'status': ABSENT_FLYING_TIME_STATUS, 'reason': reason}


def authored_flying_time(package, item):
    tags = [tag for tag in package.properties(item)[0] if tag['name'].casefold() == FLYING_TIME_FIELD.casefold()]
    if not tags:
        return None
    if len({tag['name'] for tag in tags}) > 1:
        raise SkillAgentFlyingTimeError(f'{item["object"]} sets {FLYING_TIME_FIELD} under two spellings')
    if any(tag['arrayIndex'] is not None for tag in tags):
        raise SkillAgentFlyingTimeError(f'{item["object"]} sets {FLYING_TIME_FIELD} with an array index')
    values = object_values(package, tags)
    tag = tags[0]
    if tag['type'] != FLOAT_PROPERTY_TYPE:
        raise SkillAgentFlyingTimeError(f'{item["object"]} sets {FLYING_TIME_FIELD} as property type {tag["type"]}, not a float')
    return {'status': AUTHORED_FLYING_TIME_STATUS, 'seconds': float32_seconds(values[tag['name']])}


def class_flying_time(class_object, work_root, class_scripts):
    declarations = [declaration for declaration in read_class_field_declarations(class_object, work_root, class_scripts)
                    if declaration.field.casefold() == FLYING_TIME_FIELD.casefold()]
    if not declarations:
        return absent_flying_time(FLYING_TIME_UNDECLARED_REASON_PREFIX + class_object)
    declaration = declarations[0]
    if declaration.declared_type.casefold() != FLOAT_DECLARED_TYPE:
        return absent_flying_time(FLYING_TIME_DECLARED_TYPE_REASON_PREFIX + declaration.declared_type)
    [class_default] = read_class_defaults_with_provenance(class_object, [declaration.field], work_root, class_scripts)
    if class_default.provenance == UE_ZERO_PROVENANCE:
        return absent_flying_time(FLYING_TIME_UE_ZERO_REASON_PREFIX + class_default.declaring_class)
    return {'status': CLASS_DEFAULT_FLYING_TIME_STATUS, 'seconds': float32_seconds(class_default.value),
            'declaringClass': class_default.declaring_class}


def effect_agent_without_object(reference, reason_prefix):
    return {'reference': reference, 'resolution': None, 'object': None, 'package': None, 'packageSha256': None,
            'flyingTime': absent_flying_time(reason_prefix + reference)}


def reference_package_name(reference):
    return reference.split('.')[0]


def exports_named_by_last_name_part(package, reference):
    last_name_part = reference.rsplit('.', 1)[-1].lower()
    return [item for item in package.exports if item['name'].lower() == last_name_part]


class SkillEffectAgents:
    def __init__(self, packages, class_scripts, work_root, agent_class_objects):
        self.packages = packages
        self.flying_time_by_class = {class_object: class_flying_time(class_object, work_root, class_scripts)
                                     for class_object in agent_class_objects}

    def class_flying_time(self, class_object):
        if class_object not in self.flying_time_by_class:
            raise SkillAgentFlyingTimeError(f'{class_object} was not read before the skill workers started')
        return self.flying_time_by_class[class_object]

    def effect_agent(self, reference):
        _, package = self.packages.get(reference_package_name(reference))
        matching_exports = exports_named_by_last_name_part(package, reference)
        if not matching_exports:
            return effect_agent_without_object(reference, AGENT_ABSENT_FROM_SKILL_USK_REASON_PREFIX)
        if len(matching_exports) > 1:
            raise SkillAgentFlyingTimeError(f'{reference} names {len(matching_exports)} exports of {package.filename} by its last name part: '
                                            + ', '.join(item['object'] for item in matching_exports))
        try:
            source, package, item = self.packages.resolve(reference, SKILL_AGENT_CLASS_NAME)
        except FormatError:
            return effect_agent_without_object(reference, AGENT_UNRESOLVED_REASON_PREFIX)
        agent = {'reference': reference, 'resolution': source['resolution'], 'object': source['object'], 'package': source['package'],
                 'packageSha256': source['packageSha256']}
        authored = authored_flying_time(package, item)
        return {**agent, 'flyingTime': authored if authored is not None else self.class_flying_time(item['classObject'])}
