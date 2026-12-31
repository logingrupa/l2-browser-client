import hashlib
import math
import struct

from native_catalog.ue2 import FormatError
from native_effect_recipe import pe32_file_section_reader
from reference_client_guard import ENGINE_LIBRARY_RELATIVE_PATH

FPU_LITERAL_LOAD_FORMS = {bytes.fromhex('d905'): ('float32', '<f'), bytes.fromhex('dd05'): ('float64', '<d')}
FPU_LITERAL_LOAD_OPCODE_LENGTH = 2
ABSOLUTE_ADDRESS_FORMAT = '<I'
FPU_LITERAL_LOAD_INSTRUCTION_LENGTH = FPU_LITERAL_LOAD_OPCODE_LENGTH + struct.calcsize(ABSOLUTE_ADDRESS_FORMAT)


class LoadSiteValueError(ValueError):
    pass


def hex_address(virtual_address):
    return f'0x{virtual_address:08x}'


def engine_library_reader(client_access):
    path, sha256 = client_access.require_equal_file_with_sha256(ENGINE_LIBRARY_RELATIVE_PATH)
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != sha256:
        raise LoadSiteValueError(f'{ENGINE_LIBRARY_RELATIVE_PATH} changed while it was read')
    try:
        return pe32_file_section_reader(data), sha256
    except FormatError as error:
        raise LoadSiteValueError(f'{ENGINE_LIBRARY_RELATIVE_PATH}: {error}') from error


def replayed_byte_ranges(claim, file_sha256):
    ranges = []
    for entry in claim['replay']:
        if entry.get('fileSha256') != file_sha256:
            continue
        located = entry.get('decodedValues', entry)
        if 'va' in located and 'bytesHex' in located:
            ranges.append((int(located['va'], 16), bytes.fromhex(located['bytesHex'])))
    if not ranges:
        raise LoadSiteValueError(f'claim {claim["id"]} replays no addressed bytes of the file {file_sha256}')
    return tuple(ranges)


def replayed_bytes(replay_ranges, virtual_address, size):
    for start, payload in replay_ranges:
        if start <= virtual_address and virtual_address + size <= start + len(payload):
            return payload[virtual_address - start:virtual_address - start + size]
    raise LoadSiteValueError(f'{size} bytes at {hex_address(virtual_address)} lie outside every REA replay range')


def client_bytes_equal_to_replay(read_virtual_address, replay_ranges, virtual_address, size):
    replayed = replayed_bytes(replay_ranges, virtual_address, size)
    try:
        client_bytes = read_virtual_address(virtual_address, size)
    except FormatError as error:
        raise LoadSiteValueError(f'{hex_address(virtual_address)}: {error}') from error
    if client_bytes != replayed:
        raise LoadSiteValueError(f'client bytes {client_bytes.hex()} at {hex_address(virtual_address)} differ from the REA replay bytes '
                                 f'{replayed.hex()}')
    return client_bytes


def fpu_literal_load_site_value(read_virtual_address, replay_ranges, load_site_address):
    instruction = client_bytes_equal_to_replay(read_virtual_address, replay_ranges, load_site_address, FPU_LITERAL_LOAD_INSTRUCTION_LENGTH)
    form = FPU_LITERAL_LOAD_FORMS.get(instruction[:FPU_LITERAL_LOAD_OPCODE_LENGTH])
    if form is None:
        raise LoadSiteValueError(f'{hex_address(load_site_address)} holds {instruction.hex()}, not an fld of an absolute float or double literal')
    literal_type, literal_format = form
    literal_address = struct.unpack_from(ABSOLUTE_ADDRESS_FORMAT, instruction, FPU_LITERAL_LOAD_OPCODE_LENGTH)[0]
    literal = client_bytes_equal_to_replay(read_virtual_address, replay_ranges, literal_address, struct.calcsize(literal_format))
    value = struct.unpack(literal_format, literal)[0]
    if not math.isfinite(value):
        raise LoadSiteValueError(f'the {literal_type} literal {literal.hex()} at {hex_address(literal_address)} is not finite')
    return {'va': hex_address(load_site_address), 'instructionBytes': instruction.hex(), 'literalVa': hex_address(literal_address),
            'literalType': literal_type, 'literalBytes': literal.hex(), 'value': value}
