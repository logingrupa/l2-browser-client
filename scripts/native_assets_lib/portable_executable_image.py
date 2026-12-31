import struct

from native_assets_lib.guard_clauses import require_condition

PE_SIGNATURE_OFFSET_POSITION = 0x3C
PE32_OPTIONAL_HEADER_MAGIC = 0x10B
COFF_HEADER_BYTES = 24
SECTION_HEADER_BYTES = 40
IMAGE_BASE_OFFSET_IN_OPTIONAL_HEADER = 28
EXPORT_DIRECTORY_OFFSET_IN_OPTIONAL_HEADER = 96


class PortableExecutableImage:
    def __init__(self, data):
        require_condition(data[:2] == b'MZ', 'Not a PE image')
        signature_offset = struct.unpack_from('<I', data, PE_SIGNATURE_OFFSET_POSITION)[0]
        require_condition(data[signature_offset:signature_offset + 4] == b'PE\0\0'
                          and struct.unpack_from('<H', data, signature_offset + COFF_HEADER_BYTES)[0] == PE32_OPTIONAL_HEADER_MAGIC, 'Not a PE32 image')
        section_count = struct.unpack_from('<H', data, signature_offset + 6)[0]
        optional_header_bytes = struct.unpack_from('<H', data, signature_offset + 20)[0]
        self.data = data
        self.optional_header_offset = signature_offset + COFF_HEADER_BYTES
        self.image_base = struct.unpack_from('<I', data, self.optional_header_offset + IMAGE_BASE_OFFSET_IN_OPTIONAL_HEADER)[0]
        self.sections = []
        for index in range(section_count):
            header_offset = self.optional_header_offset + optional_header_bytes + index * SECTION_HEADER_BYTES
            name = data[header_offset:header_offset + 8].rstrip(b'\0').decode('ascii', 'replace')
            virtual_size, virtual_address, raw_size, raw_offset = struct.unpack_from('<IIII', data, header_offset + 8)
            self.sections.append((name, virtual_address, virtual_size, raw_offset, raw_size))

    def export_directory_relative_address(self):
        return struct.unpack_from('<I', self.data, self.optional_header_offset + EXPORT_DIRECTORY_OFFSET_IN_OPTIONAL_HEADER)[0]

    def file_offset(self, relative_address, width=1):
        for name, virtual_address, _, raw_offset, raw_size in self.sections:
            if virtual_address <= relative_address and relative_address + width <= virtual_address + raw_size:
                return raw_offset + relative_address - virtual_address, name
        raise ValueError('RVA is outside initialized file data: ' + hex(relative_address))

    def initialized_bytes_at_virtual_address(self, virtual_address, width):
        require_condition(virtual_address >= self.image_base, f'Virtual address {virtual_address:#x} lies below the image base {self.image_base:#x}')
        offset, section = self.file_offset(virtual_address - self.image_base, width)
        return {'fileOffset': offset, 'section': section, 'bytes': self.data[offset:offset + width]}
