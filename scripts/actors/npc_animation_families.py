import struct

from actors.character_animation_family_recipe import CLASS_LOCALIZATION_FILE_TEMPLATE, section_family_assignments
from native_animation_families import decode_localization111, effective_records, imported_localized_name, section_records_when_present
from native_assets_lib.sha256_identity import sha256_hex_digest
from native_catalog.ue2 import FormatError

LOCALIZATION_FOOTER_BYTES = 20
REVIEWED_LOCALIZATION_FOOTER_WORDS = (8, 71)
NPC_CLASS_LOCALIZATION_FOOTER_WORDS_BY_SHA256 = {
    '2f026530e5b7f3d6ba43bbc208252cc665c965cec4d16a1a84d11e48192eb432': (9, 97),
    '4b00c3462fa724ecd6d3eb7a6fa5ea5aaae651da4aab5b029b985bb12a2093b9': (14, 90),
    'e012c859d1ef01aab1aadbe7c35af06b09f5c51d14cd58b50e9d01e6ea8c6377': (4, 71),
    '079fea46921b9521baf398116f2fa91b62c0f9503f542c39f6e4dfeecb01bd63': (2, 90),
}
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
    'a row outside the family recipe, such as SpAtk01AnimName to SpAtk06AnimName, NpcSocialAnimName, SitDeathAnimName, FallAnimName, SwimAnimName '
    'or an AnimRate, is not served; a family row past the weapon types, without an index or with an empty value is not served either.')


class NpcAnimationFamilyError(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise NpcAnimationFamilyError(message)


def decoded_npc_class_localization(encoded, sha256):
    observed_footer_words = NPC_CLASS_LOCALIZATION_FOOTER_WORDS_BY_SHA256.get(sha256)
    if observed_footer_words is None:
        return decode_localization111(encoded)
    require(len(encoded) > LOCALIZATION_FOOTER_BYTES, f'class localization {sha256} is shorter than its Lineage2Ver111 footer')
    footer_offset = len(encoded) - LOCALIZATION_FOOTER_BYTES
    first_word, *footer_words, crc32_word, last_word = struct.unpack('<5I', encoded[footer_offset:])
    require((first_word, tuple(footer_words), last_word) == (0, observed_footer_words, 0),
            f'class localization {sha256} differs from its observed Lineage2Ver111 footer words')
    reviewed_footer = struct.pack('<5I', 0, *REVIEWED_LOCALIZATION_FOOTER_WORDS, crc32_word, 0)
    return decode_localization111(encoded[:footer_offset] + reviewed_footer)


class NpcAnimationFamilyReader:
    def __init__(self, client_access, animation_families):
        self.client_access = client_access
        self.families = list(animation_families['getters'])
        self.folded_families = {family.casefold() for family in self.families}
        self.weapon_type_count = len(animation_families['weaponTypes'])
        self.recipe_identity = {'recipe': animation_families['path'], 'recipeSha256': animation_families['sha256'],
                                'weaponTypes': list(animation_families['weaponTypes']), 'families': list(self.families)}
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
        return {'path': relative_path, 'bytes': len(encoded), 'sha256': sha256, 'payload': decoded_npc_class_localization(encoded, sha256)}

    def read_localization_sources(self):
        return [{'path': localization['path'], 'bytes': localization['bytes'], 'sha256': localization['sha256']}
                for localization in self.localization_by_folded_path.values() if localization is not None]

    def every_family_gap(self, section, source, reason):
        return {'source': source, 'section': section, 'families': {},
                'gaps': [{'family': family, 'reason': reason} for family in self.families]}

    def class_animation_families(self, actor_class):
        package, section = actor_class.split('.', 1)
        localization = self.class_localization(package)
        if localization is None:
            return self.every_family_gap(section, None, ANIMATION_FAMILY_LOCALIZATION_ABSENT_REASON)
        source = {'path': localization['path'], 'sha256': localization['sha256']}
        try:
            records = section_records_when_present(localization['payload'], section)
        except FormatError as error:
            return self.every_family_gap(section, source, ANIMATION_FAMILY_SECTION_REFUSED_REASON_PREFIX + str(error))
        if records is None:
            return self.every_family_gap(section, source, ANIMATION_FAMILY_SECTION_MISSING_REASON)
        assignments = section_family_assignments(records, self.families)
        families = {family: [{'index': index, 'value': name, 'line': line}
                             for (assigned_family, index), (name, line) in sorted(assignments.items(), key=lambda item: item[0][1])
                             if assigned_family == family and index < self.weapon_type_count]
                    for family in self.families}
        served = {'source': source, 'section': section, 'families': {family: slots for family, slots in families.items() if slots},
                  'gaps': [{'family': family, 'reason': ANIMATION_FAMILY_KEY_ABSENT_REASON} for family, slots in families.items() if not slots]}
        served_lines = {slot['line'] for slots in families.values() for slot in slots}
        unread_rows = [{'key': row['key'], 'line': row['line'], 'reason': self.unread_row_reason(row)}
                       for row in effective_records(records) if row['line'] not in served_lines]
        if unread_rows:
            served['unreadRows'] = unread_rows
        return served

    def unread_row_reason(self, row):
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
