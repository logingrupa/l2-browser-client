from dataclasses import dataclass

from native_x86_instructions import REGISTER_NAMES, decode_instruction, hex_address

MAXIMUM_PATH_INSTRUCTIONS = 256
SINGLE_BIT_MASK = 1
REGISTER_EFFECT_KINDS = frozenset({'load-register', 'copy-register', 'shift-right-register-immediate', 'and-register-immediate'})
FLAG_SETTING_KINDS = frozenset({'compare-memory-immediate', 'test-low-byte-immediate', 'test-register-itself', 'and-register-immediate',
                                'shift-right-register-immediate'})
FLAG_NEUTRAL_KINDS = frozenset({'load-register', 'copy-register', 'store-register', 'fpu-literal-load', 'fpu-store-and-pop', 'jump',
                                'conditional-jump'})
WIDTH_NAMES = {1: 'byte', 4: 'dword'}


class BranchConditionError(ValueError):
    pass


@dataclass(frozen=True)
class RegisterAtStart:
    name: str

    def text(self):
        return self.name


@dataclass(frozen=True)
class MemoryValue:
    base: object
    displacement: int
    width: int
    load_site: int

    def text(self):
        return f'{WIDTH_NAMES[self.width]} [{self.base.text()}+0x{self.displacement:x}]'


@dataclass(frozen=True)
class ShiftedValue:
    value: object
    shift: int


@dataclass(frozen=True)
class BitValue:
    value: object
    bit: int


@dataclass(frozen=True)
class EqualsPredicate:
    operand: object
    immediate: int

    def text(self):
        return f'{self.operand.text()} == {self.immediate}'

    def holds_when_zero(self):
        return True


@dataclass(frozen=True)
class BitPredicate:
    operand: object
    bit: int

    def text(self):
        return f'{self.operand.text()} & 0x{self.bit:x}'

    def holds_when_zero(self):
        return False


def is_single_bit(mask):
    return mask > 0 and mask & (mask - 1) == 0


def memory_value(registers, instruction):
    return MemoryValue(registers[instruction.memory.base], instruction.memory.displacement, instruction.memory.width, instruction.va)


def register_effect(instruction, registers):
    if instruction.kind == 'load-register':
        return memory_value(registers, instruction)
    if instruction.kind == 'copy-register':
        return registers[instruction.source_register]
    if instruction.kind == 'shift-right-register-immediate':
        return ShiftedValue(registers[instruction.register], instruction.immediate)
    shifted = registers[instruction.register]
    if instruction.immediate != SINGLE_BIT_MASK or not isinstance(shifted, ShiftedValue):
        raise BranchConditionError(f'{hex_address(instruction.va)} masks {instruction.immediate} of a value that is not one shifted flag bit')
    return BitValue(shifted.value, SINGLE_BIT_MASK << shifted.shift)


def flag_predicate(instruction, registers):
    if instruction.kind == 'compare-memory-immediate':
        return EqualsPredicate(memory_value(registers, instruction), instruction.immediate)
    if instruction.kind == 'test-low-byte-immediate':
        if not is_single_bit(instruction.immediate):
            raise BranchConditionError(f'{hex_address(instruction.va)} tests the mask 0x{instruction.immediate:x}, not one bit')
        return BitPredicate(registers[instruction.register], instruction.immediate)
    if instruction.kind == 'shift-right-register-immediate':
        return None
    tested = registers[instruction.register]
    if not isinstance(tested, BitValue):
        raise BranchConditionError(f'{hex_address(instruction.va)} tests a register that holds no single flag bit')
    return BitPredicate(tested.value, tested.bit)


@dataclass(frozen=True)
class WalkState:
    va: int
    registers: dict
    predicate: object
    conditions: tuple
    steps: int


def following_states(instruction, state):
    registers = dict(state.registers)
    if instruction.kind in REGISTER_EFFECT_KINDS:
        registers[instruction.register] = register_effect(instruction, state.registers)
    predicate = flag_predicate(instruction, registers) if instruction.kind in FLAG_SETTING_KINDS else state.predicate
    if instruction.kind not in FLAG_SETTING_KINDS | FLAG_NEUTRAL_KINDS:
        raise BranchConditionError(f'{hex_address(instruction.va)} is a {instruction.kind} the condition walk does not follow')
    steps = state.steps + 1
    if instruction.kind == 'jump':
        return (WalkState(instruction.target, registers, predicate, state.conditions, steps),)
    if instruction.kind != 'conditional-jump':
        return (WalkState(instruction.next_va, registers, predicate, state.conditions, steps),)
    if predicate is None:
        raise BranchConditionError(f'{hex_address(instruction.va)} branches on flags no decoded compare or test set')
    zero_when_taken = instruction.condition == 'equal'
    branches = ((instruction.target, zero_when_taken), (instruction.next_va, not zero_when_taken))
    return tuple(WalkState(va, registers, predicate, state.conditions + ((predicate, holds, instruction.va),), steps)
                 for va, holds in ((va, predicate.holds_when_zero() == zero_flag) for va, zero_flag in branches)
                 if not contradicts_path(state.conditions, predicate, holds))


def contradicts_path(conditions, predicate, holds):
    return any(known == predicate and known_holds != holds for known, known_holds, _ in conditions)


def collapsed_conditions(conditions):
    holds_by_text, sites_by_text = {}, {}
    for predicate, holds, jump_site in conditions:
        text = predicate.text()
        if holds_by_text.setdefault(text, holds) != holds:
            raise BranchConditionError(f'the path needs {text} both to hold and not to hold')
        sites_by_text.setdefault(text, []).append(hex_address(jump_site))
    return [{'predicate': text, 'holds': holds_by_text[text], 'jumpSites': sites_by_text[text]} for text in holds_by_text]


def conditions_reaching(read_bytes, holds_address, start_va, end_va):
    states = [WalkState(start_va, {name: RegisterAtStart(name) for name in REGISTER_NAMES}, None, (), 0)]
    reaching = []
    while states:
        state = states.pop()
        if state.va == end_va:
            reaching.append(state.conditions)
            continue
        if not holds_address(state.va):
            continue
        if state.steps >= MAXIMUM_PATH_INSTRUCTIONS:
            raise BranchConditionError(f'the walk from {hex_address(start_va)} passes {MAXIMUM_PATH_INSTRUCTIONS} instructions')
        states.extend(following_states(decode_instruction(read_bytes, state.va), state))
    if len(reaching) != 1:
        raise BranchConditionError(f'{len(reaching)} decoded paths lead from {hex_address(start_va)} to {hex_address(end_va)}, not one')
    return collapsed_conditions(reaching[0])


def register_memory_text(memory):
    return f'{WIDTH_NAMES[memory.width]} [{memory.base}+0x{memory.displacement:x}]'
