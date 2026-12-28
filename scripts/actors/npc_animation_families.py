from actors.animation_rate_rows import animation_rate_row_reason, section_animation_rates
from actors.character_animation_family_recipe import CLASS_LOCALIZATION_FILE_TEMPLATE, section_family_assignments
from native_animation_families import effective_records, imported_localized_name, section_records_when_present
from native_assets_lib.sha256_identity import sha256_hex_digest
from native_catalog.lineage2_ver111_text import decode_lineage2_ver111_text
from native_catalog.ue2 import FormatError

ANIMATION_FAMILY_KEY_ABSENT_REASON = 'animation-family-key-absent'
ANIMATION_FAMILY_SECTION_MISSING_REASON = 'animation-family-section-missing'
ANIMATION_FAMILY_LOCALIZATION_ABSENT_REASON = 'animation-family-localization-absent'
ANIMATION_FAMILY_SECTION_REFUSED_REASON_PREFIX = 'animation-family-section-refused:'
ANIMATION_FAMILY_ROW_PAST_WEAPON_TYPES_REASON = 'animation-family-row-past-weapon-types'
ANIMATION_FAMILY_ROW_WITHOUT_INDEX_REASON = 'animation-family-row-without-index'
ANIMATION_FAMILY_ROW_EMPTY_REASON = 'animation-family-row-empty'
SECTION_ROW_OUTSIDE_FAMILY_RECIPE_REASON = 'section-row-outside-family-recipe'
NPC_ANIMATION_FAMILY_LIMITATION = (
    'NPC animation families are read from the class section of the class package .int, as UObject::LoadLocalized 0x1015f5e0 reads a class '
    'default (LOC-1 q1), with the last row of a repeated key (LOC-1 q2, q3). A family with no row in that section is a named gap: the value the '
    'class default inherits from its parent class is not followed. Every other row of the section is named in unreadRows with its reason: '
    'a row outside the family and rate recipe, such as SpAtk01AnimName to SpAtk06AnimName, NpcSocialAnimName, SitDeathAnimName, FallAnimName, '
    'SwimAnimName, SitAnimRate, StandAnimRate, WaitAnimRate, AtkWaitAnimRate or DeathAnimRate, is not served; a family or rate row past the weapon '
    'types or without an index, a family row with an empty value and a rate row whose value is not a plain decimal are not served either.')


class NpcAnimationFamilyError(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise NpcAnimationFamilyError(message)


class NpcAnimationFamilyReader:
    def __init__(self, client_access, animation_families):
        self.client_access = client_access
        self.families = list(animation_families['getters'])
        self.folded_families = {family.casefold() for family in self.families}
        self.rate_arrays = list(animation_families['rates'])
        self.folded_rate_arrays = {array.casefold() for array in self.rate_arrays}
        self.weapon_type_count = len(animation_families['weaponTypes'])
        self.recipe_identity = {'recipe': animation_families['path'], 'recipeSha256': animation_families['sha256'],
                                'weaponTypes': list(animation_families['weaponTypes']), 'families': list(self.families),
                                'rates': list(animation_families['rates'].values()), 'absentRate': animation_families['absentRate']}
        self.localization_by_folded_path = {}

    def class_localization(self, package):
        relative_path = CLASS_LOCALIZATION_FILE_TEMPLATE.format(package)
        folded_path = relative_path.casefold()
        if folded_path not in self.localization_by_folded_path:
            self.localization_by_folded_path[folded_path] = self.read_class_localization(relative_path)
        return self.localization_by_folded_path[folded_path]

    def read_class_localization(self, relative_path):
        if self.client_access.lock.record(relative_path) is None:
            return None
        path, sha256 = self.client_access.require_equal_file_with_sha256(relative_path)
        encoded = path.read_bytes()
        require(sha256_hex_digest(encoded) == sha256, f'{relative_path} differs from the sha256 the reference client lock records')
        payload, framing = decode_lineage2_ver111_text(encoded)
        return {'path': relative_path, 'bytes': len(encoded), 'sha256': sha256, 'footer': framing['footer'], 'payload': payload}

    def read_localization_sources(self):
        return [{key: localization[key] for key in ('path', 'bytes', 'sha256', 'footer')}
                for localization in self.localization_by_folded_path.values() if localization is not None]

    def every_family_and_rate_gap(self, section, source, reason):
        return {'animationFamilies': {'source': source, 'section': section, 'families': {},
                                      'gaps': [{'family': family, 'reason': reason} for family in self.families]},
                'animationRates': {'source': source, 'section': section, 'arrays': {},
                                   'gaps': [{'array': array, 'reason': reason} for array in self.rate_arrays]}}

    def class_animation(self, actor_class):
        package, section = actor_class.split('.', 1)
        localization = self.class_localization(package)
        if localization is None:
            return self.every_family_and_rate_gap(section, None, ANIMATION_FAMILY_LOCALIZATION_ABSENT_REASON)
        source = {'path': localization['path'], 'sha256': localization['sha256']}
        try:
            records = section_records_when_present(localization['payload'], section)
        except FormatError as error:
            return self.every_family_and_rate_gap(section, source, ANIMATION_FAMILY_SECTION_REFUSED_REASON_PREFIX + str(error))
        if records is None:
            return self.every_family_and_rate_gap(section, source, ANIMATION_FAMILY_SECTION_MISSING_REASON)
        return {'animationFamilies': self.section_animation_families(records, source, section),
                'animationRates': {'source': source, 'section': section,
                                   'arrays': section_animation_rates(records, self.rate_arrays, self.weapon_type_count)}}

    def section_animation_families(self, records, source, section):
        assignments = section_family_assignments(records, self.families)
        families = {family: [{'index': index, 'value': name, 'line': line}
                             for (assigned_family, index), (name, line) in sorted(assignments.items(), key=lambda item: item[0][1])
                             if assigned_family == family and index < self.weapon_type_count]
                    for family in self.families}
        served = {'source': source, 'section': section, 'families': {family: slots for family, slots in families.items() if slots},
                  'gaps': [{'family': family, 'reason': ANIMATION_FAMILY_KEY_ABSENT_REASON} for family, slots in families.items() if not slots]}
        served_lines = {slot['line'] for slots in families.values() for slot in slots}
        unread_rows = [{'key': row['key'], 'line': row['line'], 'reason': reason} for row in effective_records(records)
                       if row['line'] not in served_lines and (reason := self.unread_row_reason(row)) is not None]
        if unread_rows:
            served['unreadRows'] = unread_rows
        return served

    def unread_row_reason(self, row):
        if row['arrayName'].casefold() in self.folded_rate_arrays:
            return animation_rate_row_reason(row, self.weapon_type_count)
        if row['arrayName'].casefold() not in self.folded_families:
            return SECTION_ROW_OUTSIDE_FAMILY_RECIPE_REASON
        if row['index'] is None:
            return ANIMATION_FAMILY_ROW_WITHOUT_INDEX_REASON
        if imported_localized_name(row['value']) is None:
            return ANIMATION_FAMILY_ROW_EMPTY_REASON
        return ANIMATION_FAMILY_ROW_PAST_WEAPON_TYPES_REASON


def class_localization_input_paths(client_access, class_names):
    paths_by_folded_path = {}
    for class_name in class_names:
        relative_path = CLASS_LOCALIZATION_FILE_TEMPLATE.format(class_name.split('.', 1)[0])
        if client_access.lock.record(relative_path) is not None:
            paths_by_folded_path.setdefault(relative_path.casefold(), relative_path)
    return set(paths_by_folded_path.values())
