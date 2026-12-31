from dataclasses import dataclass
import struct

REGISTER_NAMES = ('eax', 'ecx', 'edx', 'ebx', 'esp', 'ebp', 'esi', 'edi')
LOW_BYTE_REGISTER_NAMES = ('al', 'cl', 'dl', 'bl')
WIDTH_NAMES = {1: 'byte', 4: 'dword', 8: 'qword'}
REGISTER_MODE = 0b11
DISPLACEMENT8_MODE = 0b01
DISPLACEMENT32_MODE = 0b10
INDIRECT_MODE = 0b00
SCALE_INDEX_BASE_REGISTER_FIELD = 0b100
ABSOLUTE_ADDRESS_REGISTER_FIELD = 0b101
FPU_LITERAL_FORMS = {0xd9: ('float32', '<f'), 0xdd: ('float64', '<d')}
FPU_LOAD_OPERATION = 0
FPU_STORE_AND_POP_OPERATION = 3
COMPARE_OPERATION = 7
AND_OPERATION = 4
SHIFT_RIGHT_OPERATION = 5
TEST_OPERATION = 0
SHORT_CONDITIONAL_JUMPS = {0x74: 'equal', 0x75: 'not-equal'}
NEAR_CONDITIONAL_JUMPS = {0x84: 'equal', 0x85: 'not-equal'}
TWO_BYTE_OPCODE_PREFIX = 0x0f
SHORT_JUMP = 0xeb
NEAR_JUMP = 0xe9
STORE_REGISTER = 0x89
LOAD_REGISTER = 0x8b
GROUP_IMMEDIATE8_DWORD = 0x83
GROUP_IMMEDIATE8_BYTE = 0x80
GROUP_SHIFT_IMMEDIATE8 = 0xc1
GROUP_TEST_BYTE_IMMEDIATE8 = 0xf6
TEST_REGISTER = 0x85
COMPARE_REGISTER_WITH_OPERAND = 0x3b
COMPARE_OPERAND_WITH_REGISTER = 0x39
LOAD_REGISTER_IMMEDIATE32_FIRST = 0xb8
LOAD_REGISTER_IMMEDIATE32_OPCODES = tuple(range(LOAD_REGISTER_IMMEDIATE32_FIRST, LOAD_REGISTER_IMMEDIATE32_FIRST + len(REGISTER_NAMES)))
DWORD_WIDTH = 4
BYTE_WIDTH = 1


class X86InstructionError(ValueError):
    pass


def memory_operand_text(width, base_text, displacement):
    return f'{WIDTH_NAMES[width]} [{base_text}+0x{displacement:x}]'


@dataclass(frozen=True)
class MemoryOperand:
    base: str | None
    displacement: int
    width: int

    def text(self):
        return memory_operand_text(self.width, self.base, self.displacement)


@dataclass(frozen=True)
class DecodedInstruction:
    va: int
    instruction_bytes: bytes
    kind: str
    register: str | None = None
    source_register: str | None = None
    memory: MemoryOperand | None = None
    immediate: int | None = None
    condition: str | None = None
    target: int | None = None
    literal_type: str | None = None
    literal_format: str | None = None

    @property
    def next_va(self):
        return self.va + len(self.instruction_bytes)


def hex_address(virtual_address):
    return f'0x{virtual_address:08x}'


def split_operand_byte(operand_byte):
    return operand_byte >> 6, (operand_byte >> 3) & 0b111, operand_byte & 0b111


class InstructionReader:
    def __init__(self, read_bytes, va):
        self.read_bytes = read_bytes
        self.va = va
        self.length = 0

    def take(self, size, unpack_format=None):
        payload = self.read_bytes(self.va + self.length, size)
        self.length += size
        return payload if unpack_format is None else struct.unpack(unpack_format, payload)[0]

    def operand(self, width):
        mode, register_field, memory_field = split_operand_byte(self.take(1)[0])
        if mode == REGISTER_MODE:
            return register_field, memory_field, None
        if memory_field == SCALE_INDEX_BASE_REGISTER_FIELD:
            raise X86InstructionError(f'{hex_address(self.va)} addresses memory through a scale-index byte')
        if mode == INDIRECT_MODE and memory_field == ABSOLUTE_ADDRESS_REGISTER_FIELD:
            return register_field, None, MemoryOperand(None, self.take(4, '<I'), width)
        if mode == DISPLACEMENT8_MODE:
            return register_field, None, MemoryOperand(REGISTER_NAMES[memory_field], self.take(1, '<b'), width)
        if mode == DISPLACEMENT32_MODE:
            return register_field, None, MemoryOperand(REGISTER_NAMES[memory_field], self.take(4, '<i'), width)
        raise X86InstructionError(f'{hex_address(self.va)} addresses memory through a register without a displacement')

    def decoded(self, kind, **fields):
        return DecodedInstruction(self.va, self.read_bytes(self.va, self.length), kind, **fields)

    def unsupported(self):
        return X86InstructionError(f'{hex_address(self.va)} holds {self.read_bytes(self.va, self.length).hex()}, an instruction form this '
                                   'decoder does not read')


def decode_register_moves(reader, opcode):
    register_field, register_operand, memory = reader.operand(DWORD_WIDTH)
    register = REGISTER_NAMES[register_field]
    if memory is None and opcode == LOAD_REGISTER:
        return reader.decoded('copy-register', register=register, source_register=REGISTER_NAMES[register_operand])
    if memory is None or memory.base is None:
        raise reader.unsupported()
    return reader.decoded('load-register' if opcode == LOAD_REGISTER else 'store-register', register=register, memory=memory)


def decode_register_compare(reader, opcode):
    register_field, register_operand, memory = reader.operand(DWORD_WIDTH)
    if memory is not None:
        raise reader.unsupported()
    first, second = (register_field, register_operand) if opcode == COMPARE_REGISTER_WITH_OPERAND else (register_operand, register_field)
    return reader.decoded('compare-registers', register=REGISTER_NAMES[first], source_register=REGISTER_NAMES[second])


def decode_register_immediate32_load(reader, opcode):
    return reader.decoded('load-register-immediate', register=REGISTER_NAMES[opcode - LOAD_REGISTER_IMMEDIATE32_FIRST],
                          immediate=reader.take(4, '<i'))


def decode_immediate8_group(reader, opcode):
    width = DWORD_WIDTH if opcode == GROUP_IMMEDIATE8_DWORD else BYTE_WIDTH
    operation, register_operand, memory = reader.operand(width)
    immediate = reader.take(1, '<b' if opcode == GROUP_IMMEDIATE8_DWORD else '<B')
    if operation == COMPARE_OPERATION and memory is not None and memory.base is not None:
        return reader.decoded('compare-memory-immediate', memory=memory, immediate=immediate)
    if operation == AND_OPERATION and memory is None and opcode == GROUP_IMMEDIATE8_DWORD:
        return reader.decoded('and-register-immediate', register=REGISTER_NAMES[register_operand], immediate=immediate)
    raise reader.unsupported()


def decode_register_only(reader, opcode):
    operation, register_operand, memory = reader.operand(DWORD_WIDTH)
    if memory is not None:
        raise reader.unsupported()
    if opcode == GROUP_SHIFT_IMMEDIATE8 and operation == SHIFT_RIGHT_OPERATION:
        return reader.decoded('shift-right-register-immediate', register=REGISTER_NAMES[register_operand], immediate=reader.take(1, '<B'))
    if opcode == GROUP_TEST_BYTE_IMMEDIATE8 and operation == TEST_OPERATION and register_operand < len(LOW_BYTE_REGISTER_NAMES):
        return reader.decoded('test-low-byte-immediate', register=REGISTER_NAMES[register_operand], immediate=reader.take(1, '<B'))
    if opcode == TEST_REGISTER and operation == register_operand:
        return reader.decoded('test-register-itself', register=REGISTER_NAMES[register_operand])
    raise reader.unsupported()


def decode_fpu_literal_or_store(reader, opcode):
    literal_type, literal_format = FPU_LITERAL_FORMS[opcode]
    operation, _, memory = reader.operand(struct.calcsize(literal_format))
    if memory is None:
        raise reader.unsupported()
    if operation == FPU_LOAD_OPERATION and memory.base is None:
        return reader.decoded('fpu-literal-load', memory=memory, literal_type=literal_type, literal_format=literal_format)
    if operation == FPU_STORE_AND_POP_OPERATION and memory.base is not None:
        return reader.decoded('fpu-store-and-pop', memory=memory, literal_type=literal_type, literal_format=literal_format)
    raise reader.unsupported()


def decode_jump(reader, opcode):
    if opcode in SHORT_CONDITIONAL_JUMPS or opcode == SHORT_JUMP:
        relative = reader.take(1, '<b')
        condition = SHORT_CONDITIONAL_JUMPS.get(opcode)
    elif opcode == NEAR_JUMP:
        relative, condition = reader.take(4, '<i'), None
    else:
        second = reader.take(1)[0]
        if second not in NEAR_CONDITIONAL_JUMPS:
            raise reader.unsupported()
        relative, condition = reader.take(4, '<i'), NEAR_CONDITIONAL_JUMPS[second]
    target = reader.va + reader.length + relative
    return reader.decoded('jump' if condition is None else 'conditional-jump', condition=condition, target=target)


INSTRUCTION_DECODERS = {
    STORE_REGISTER: decode_register_moves, LOAD_REGISTER: decode_register_moves,
    GROUP_IMMEDIATE8_DWORD: decode_immediate8_group, GROUP_IMMEDIATE8_BYTE: decode_immediate8_group,
    GROUP_SHIFT_IMMEDIATE8: decode_register_only, GROUP_TEST_BYTE_IMMEDIATE8: decode_register_only, TEST_REGISTER: decode_register_only,
    COMPARE_REGISTER_WITH_OPERAND: decode_register_compare, COMPARE_OPERAND_WITH_REGISTER: decode_register_compare,
    **{opcode: decode_register_immediate32_load for opcode in LOAD_REGISTER_IMMEDIATE32_OPCODES},
    **{opcode: decode_fpu_literal_or_store for opcode in FPU_LITERAL_FORMS},
    **{opcode: decode_jump for opcode in (*SHORT_CONDITIONAL_JUMPS, SHORT_JUMP, NEAR_JUMP, TWO_BYTE_OPCODE_PREFIX)},
}


def decode_instruction(read_bytes, va):
    reader = InstructionReader(read_bytes, va)
    opcode = reader.take(1)[0]
    if opcode not in INSTRUCTION_DECODERS:
        raise reader.unsupported()
    return INSTRUCTION_DECODERS[opcode](reader, opcode)
