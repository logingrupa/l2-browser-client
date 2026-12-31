from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from native_x86_instructions import MemoryOperand, X86InstructionError, decode_instruction, memory_operand_text

CODE_ADDRESS = 0x10001000


def decoded(instruction_hex):
    code = bytes.fromhex(instruction_hex)

    def read_bytes(virtual_address, size):
        offset = virtual_address - CODE_ADDRESS
        if offset < 0 or offset + size > len(code):
            raise X86InstructionError(f'read past the {len(code)} code bytes')
        return code[offset:offset + size]
    return decode_instruction(read_bytes, CODE_ADDRESS)


def summary(instruction):
    return (instruction.kind, instruction.register, instruction.source_register, instruction.memory, instruction.immediate,
            instruction.condition, instruction.target, len(instruction.instruction_bytes))


class X86InstructionDecodeTests(unittest.TestCase):
    def test_register_loads_stores_and_copies_decode_their_registers_and_memory_operands(self):
        self.assertEqual(summary(decoded('8b7d70')), ('load-register', 'edi', None, MemoryOperand('ebp', 0x70, 4), None, None, None, 3))
        self.assertEqual(summary(decoded('8b8b34060000')),
                         ('load-register', 'ecx', None, MemoryOperand('ebx', 0x634, 4), None, None, None, 6))
        self.assertEqual(summary(decoded('897d34')), ('store-register', 'edi', None, MemoryOperand('ebp', 0x34, 4), None, None, None, 3))
        self.assertEqual(summary(decoded('8bc1')), ('copy-register', 'eax', 'ecx', None, None, None, None, 2))

    def test_a_register_immediate_load_decodes_the_register_from_the_opcode_and_the_signed_dword(self):
        self.assertEqual(summary(decoded('b901000000')), ('load-register-immediate', 'ecx', None, None, 1, None, None, 5))
        self.assertEqual(summary(decoded('bfffffffff')), ('load-register-immediate', 'edi', None, None, -1, None, None, 5))

    def test_both_register_compare_opcodes_name_the_first_and_the_second_operand_in_intel_order(self):
        self.assertEqual(summary(decoded('3bc1')), ('compare-registers', 'eax', 'ecx', None, None, None, None, 2))
        self.assertEqual(summary(decoded('3bc7')), ('compare-registers', 'eax', 'edi', None, None, None, None, 2))
        self.assertEqual(summary(decoded('39c1')), ('compare-registers', 'ecx', 'eax', None, None, None, None, 2))

    def test_compares_tests_shifts_and_masks_decode_their_operands_and_immediates(self):
        self.assertEqual(summary(decoded('83b82c06000007')),
                         ('compare-memory-immediate', None, None, MemoryOperand('eax', 0x62c, 4), 7, None, None, 7))
        self.assertEqual(summary(decoded('807f3502')), ('compare-memory-immediate', None, None, MemoryOperand('edi', 0x35, 1), 2, None, None, 4))
        self.assertEqual(summary(decoded('837d6c00')), ('compare-memory-immediate', None, None, MemoryOperand('ebp', 0x6c, 4), 0, None, None, 4))
        self.assertEqual(summary(decoded('f6c108')), ('test-low-byte-immediate', 'ecx', None, None, 8, None, None, 3))
        self.assertEqual(summary(decoded('85c0')), ('test-register-itself', 'eax', None, None, None, None, None, 2))
        self.assertEqual(summary(decoded('c1e802')), ('shift-right-register-immediate', 'eax', None, None, 2, None, None, 3))
        self.assertEqual(summary(decoded('83e001')), ('and-register-immediate', 'eax', None, None, 1, None, None, 3))

    def test_short_and_near_jumps_decode_their_condition_and_target(self):
        self.assertEqual(summary(decoded('740c')), ('conditional-jump', None, None, None, None, 'equal', CODE_ADDRESS + 0x0e, 2))
        self.assertEqual(summary(decoded('75f0')), ('conditional-jump', None, None, None, None, 'not-equal', CODE_ADDRESS + 2 - 0x10, 2))
        self.assertEqual(summary(decoded('0f8427020000')), ('conditional-jump', None, None, None, None, 'equal', CODE_ADDRESS + 6 + 0x227, 6))
        self.assertEqual(summary(decoded('eb1a')), ('jump', None, None, None, None, None, CODE_ADDRESS + 0x1c, 2))
        self.assertEqual(summary(decoded('e9fe010000')), ('jump', None, None, None, None, None, CODE_ADDRESS + 5 + 0x1fe, 5))

    def test_fpu_literal_loads_and_stores_decode_their_width_and_address(self):
        load = decoded('d90510848b10')
        self.assertEqual((load.kind, load.memory, load.literal_type, load.literal_format), ('fpu-literal-load', MemoryOperand(None, 0x108b8410, 4),
                                                                                           'float32', '<f'))
        self.assertEqual((decoded('dd0510848b10').literal_type, decoded('dd0510848b10').memory.width), ('float64', 8))
        store = decoded('d99fe8000000')
        self.assertEqual((store.kind, store.memory, store.literal_type, store.next_va), ('fpu-store-and-pop', MemoryOperand('edi', 0xe8, 4),
                                                                                       'float32', CODE_ADDRESS + 6))

    def test_a_memory_operand_and_a_wider_operand_share_the_one_text_form(self):
        self.assertEqual(MemoryOperand('edi', 0xe8, 4).text(), 'dword [edi+0xe8]')
        self.assertEqual(memory_operand_text(1, 'dword [ebp+0x70]', 0x35), 'byte [dword [ebp+0x70]+0x35]')
        self.assertEqual(MemoryOperand('esi', 0x10, 8).text(), 'qword [esi+0x10]')

    def test_forms_the_decoder_does_not_read_are_refused_with_their_bytes(self):
        for instruction_hex in ('90', '8b0424', '8b07', 'f6c403', '85c1', 'd9c0', 'd91d10848b10', '0f8c00000000', '83c001', '3b4508',
                                '39481c'):
            with self.subTest(instruction_hex=instruction_hex):
                with self.assertRaisesRegex(X86InstructionError, '0x10001000 '):
                    decoded(instruction_hex)


if __name__ == '__main__':
    unittest.main()
