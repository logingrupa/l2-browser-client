import hashlib
import math
import struct

from native_branch_conditions import BranchConditionError, condition_routes_reaching
from native_catalog.ue2 import FormatError
from native_effect_recipe import pe32_file_section_reader
from native_x86_instructions import X86InstructionError, decode_instruction, hex_address
from reference_client_guard import ENGINE_LIBRARY_RELATIVE_PATH

FPU_STACK_NEUTRAL_KINDS = frozenset({'load-register', 'copy-register', 'store-register'})


class LoadSiteValueError(ValueError):
    pass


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


def replay_holds_address(replay_ranges, virtual_address):
    return any(start <= virtual_address < start + len(payload) for start, payload in replay_ranges)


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


def replay_checked_reader(read_virtual_address, replay_ranges):
    return lambda virtual_address, size: client_bytes_equal_to_replay(read_virtual_address, replay_ranges, virtual_address, size)


def decoded_replay_instruction(read_virtual_address, replay_ranges, virtual_address):
    try:
        return decode_instruction(replay_checked_reader(read_virtual_address, replay_ranges), virtual_address)
    except X86InstructionError as error:
        raise LoadSiteValueError(str(error)) from error


def fpu_literal_load_instruction(read_virtual_address, replay_ranges, load_site_address):
    instruction = decoded_replay_instruction(read_virtual_address, replay_ranges, load_site_address)
    if instruction.kind != 'fpu-literal-load':
        raise LoadSiteValueError(f'{hex_address(load_site_address)} holds {instruction.instruction_bytes.hex()}, not an fld of an absolute '
                                 'float or double literal')
    return instruction


def fpu_literal_load_site_value(read_virtual_address, replay_ranges, load_site_address):
    instruction = fpu_literal_load_instruction(read_virtual_address, replay_ranges, load_site_address)
    literal_address = instruction.memory.displacement
    literal = client_bytes_equal_to_replay(read_virtual_address, replay_ranges, literal_address, struct.calcsize(instruction.literal_format))
    value = struct.unpack(instruction.literal_format, literal)[0]
    if not math.isfinite(value):
        raise LoadSiteValueError(f'the {instruction.literal_type} literal {literal.hex()} at {hex_address(literal_address)} is not finite')
    return {'va': hex_address(load_site_address), 'instructionBytes': instruction.instruction_bytes.hex(),
            'literalVa': hex_address(literal_address), 'literalType': instruction.literal_type, 'literalBytes': literal.hex(),
            'value': value}


def fpu_store_after_literal_load(read_virtual_address, replay_ranges, load_site_address):
    load_instruction = fpu_literal_load_instruction(read_virtual_address, replay_ranges, load_site_address)
    instruction = decoded_replay_instruction(read_virtual_address, replay_ranges, load_instruction.next_va)
    while instruction.kind in FPU_STACK_NEUTRAL_KINDS:
        instruction = decoded_replay_instruction(read_virtual_address, replay_ranges, instruction.next_va)
    if instruction.kind != 'fpu-store-and-pop' or instruction.literal_type != load_instruction.literal_type:
        raise LoadSiteValueError(f'the {load_instruction.literal_type} loaded at {hex_address(load_instruction.va)} is not stored by an fstp '
                                 f'of the same width; {hex_address(instruction.va)} holds {instruction.instruction_bytes.hex()}')
    return {'va': hex_address(instruction.va), 'instructionBytes': instruction.instruction_bytes.hex(),
            'operand': instruction.memory.text(), 'displacement': f'0x{instruction.memory.displacement:x}'}


def require_replay_range_start(replay_ranges, virtual_address):
    if virtual_address not in {start for start, _ in replay_ranges}:
        raise LoadSiteValueError(f'{hex_address(virtual_address)} starts no REA replay range')
    return virtual_address


def replayed_condition_routes_reaching(read_virtual_address, replay_ranges, start_address, end_address):
    try:
        return condition_routes_reaching(replay_checked_reader(read_virtual_address, replay_ranges),
                                         lambda virtual_address: replay_holds_address(replay_ranges, virtual_address),
                                         require_replay_range_start(replay_ranges, start_address), end_address)
    except (BranchConditionError, X86InstructionError) as error:
        raise LoadSiteValueError(str(error)) from error
