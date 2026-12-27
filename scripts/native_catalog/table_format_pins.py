DESCRIPTOR_FILE = '06_interlude.xml'
DESCRIPTOR_SHA256 = '5df8b7af1b510daa26008fa4fe91e100253f40161f1f1f9560e3569d539cdef6'
CRYPTO_HASH = '600cc9d556c50fb3640075f65a4783bd66e0bd8f7a790b72391b4a2a59004c5b'
CLIENT_DERIVED_LAYOUT_FOLDER = 'recipes/data/table-layouts/'
ENGINE_LIBRARY_EVIDENCE = {
    'binary': 'system/Engine.dll',
    'binarySha256': '4dd2f63c606df5671702911fa1f8ddcc4099bf2b98b81e8aa88eed47f5405b08',
}
MTX_DEFINITION_EVIDENCE = {
    'revision': 'f2a2cc16120dd8ffabd60255aaad59fa4d6b6f53',
    'file': 'dat_engine/data/definitions.xml',
    'sha256': 'ac56b72cbec18200b232557623bd9830f176b8819398a8d31d9f84c73daa6076',
    'definition': 'MTX',
}
RGBA_DEFINITION_EVIDENCE = {
    'revision': 'f2a2cc16120dd8ffabd60255aaad59fa4d6b6f53',
    'definition': 'RGBA',
    'files': {
        'dat_engine/src/schema.rs': '3104e3795a7327e98c5a21cc1429b4496fe42d1dedb321376288f3ba3ccb89ac',
        'dat_engine/src/reader.rs': '3b73a029df9ddef76ac3d775da2c2fa03dcce8105189a74d4c0191627f2bde73',
        'dat_engine/src/bytes.rs': '2c20aeccf0dc28d107998be8e27d4281140d5ccbd572c76d6bfcee1abf7038b2',
    },
    'representation': 'Four source-order bytes as eight uppercase hexadecimal characters; no channel reordering or CSS interpretation.',
}


class TableLayoutPin:
    __slots__ = ('name', 'layout_file', 'layout_sha256', 'client_layout_evidence', 'in_use_slots', 'record_identifier_fields')

    def __init__(self, name, layout_file, layout_sha256, *, client_layout_evidence=None, in_use_slots=None, record_identifier_fields=None):
        self.name = name
        self.layout_file = layout_file
        self.layout_sha256 = layout_sha256
        self.client_layout_evidence = client_layout_evidence
        self.in_use_slots = in_use_slots
        self.record_identifier_fields = record_identifier_fields

    @property
    def is_client_derived(self):
        return self.layout_file.startswith(CLIENT_DERIVED_LAYOUT_FOLDER)

    def __repr__(self):
        return f'TableLayoutPin({self.name!r}, {self.layout_file!r})'
