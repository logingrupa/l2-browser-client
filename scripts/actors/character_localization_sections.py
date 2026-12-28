from native_animation_families import section_records
from native_assets_lib.sha256_identity import sha256_hex_digest
from native_catalog.lineage2_ver111_text import decode_lineage2_ver111_text
from native_catalog.ue2 import FormatError


class CharacterLocalizationSourceError(ValueError):
    pass


class LocalizationSectionRefusals:
    def __init__(self, client_access, localization_source):
        self.client_access, self.localization_source = client_access, localization_source
        self.decoded_payload, self.refusal_by_section = None, {}

    def decoded_localization(self):
        if self.decoded_payload is None:
            relative_path = self.localization_source['path']
            encoded = self.client_access.require_equal_file(relative_path).read_bytes()
            if sha256_hex_digest(encoded) != self.localization_source['sha256']:
                raise CharacterLocalizationSourceError(f'{relative_path} differs from the sha256 the animation family recipe pins')
            self.decoded_payload, _ = decode_lineage2_ver111_text(encoded)
        return self.decoded_payload

    def __call__(self, section):
        if section not in self.refusal_by_section:
            payload = self.decoded_localization()
            try:
                section_records(payload, section)
                self.refusal_by_section[section] = None
            except FormatError as error:
                self.refusal_by_section[section] = str(error)
        return self.refusal_by_section[section]
