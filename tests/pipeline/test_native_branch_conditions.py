from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from native_branch_conditions import BranchConditionError, conditions_reaching

CODE_ADDRESS = 0x10002000
FLAGS = 'dword [dword [ebp+0x6c]+0x634]'


def walk(code_hex, end_offset):
    code = bytes.fromhex(code_hex)

    def read_bytes(virtual_address, size):
        return code[virtual_address - CODE_ADDRESS:virtual_address - CODE_ADDRESS + size]

    def holds_address(virtual_address):
        return CODE_ADDRESS <= virtual_address < CODE_ADDRESS + len(code)
    return conditions_reaching(read_bytes, holds_address, CODE_ADDRESS, CODE_ADDRESS + end_offset)


def predicates(conditions):
    return [(condition['predicate'], condition['holds']) for condition in conditions]


FLAG_BLOCK = '8b5d6c' '8b8b34060000' 'f6c108' '747f' '8bc1' 'c1e802' '83e001' '7402' 'eb7f'


class BranchConditionWalkTests(unittest.TestCase):
    def test_a_taken_and_a_fallen_through_jump_give_the_flag_bits_the_path_needs(self):
        self.assertEqual(predicates(walk(FLAG_BLOCK, 0x18)), [(f'{FLAGS} & 0x8', True), (f'{FLAGS} & 0x4', True)])
        self.assertEqual(predicates(walk(FLAG_BLOCK, 0x1a)), [(f'{FLAGS} & 0x8', True), (f'{FLAGS} & 0x4', False)])

    def test_a_compare_of_a_field_with_an_immediate_holds_on_the_equal_branch(self):
        code = '83b82c06000007' '7402' 'eb7f'
        self.assertEqual(predicates(walk(code, 0x0b)), [('dword [eax+0x62c] == 7', True)])
        self.assertEqual(predicates(walk(code, 0x09)), [('dword [eax+0x62c] == 7', False)])
        self.assertEqual(walk(code, 0x09)[0]['jumpSites'], ['0x10002007'])

    def test_a_branch_that_contradicts_an_earlier_test_of_the_same_load_is_not_a_path(self):
        code = '8b4d6c' 'f6c104' '7403' 'eb7f' '90' 'f6c104' '7502' 'eb00'
        self.assertEqual(predicates(walk(code, 0x12)), [('dword [ebp+0x6c] & 0x4', False)])
        self.assertEqual(walk(code, 0x12)[0]['jumpSites'], ['0x10002006', '0x1000200e'])

    def test_two_paths_to_the_end_and_none_are_refused(self):
        with self.assertRaisesRegex(BranchConditionError, '2 decoded paths lead from 0x10002000 to 0x10002006, not one'):
            walk('837d6c007400', 0x06)
        with self.assertRaisesRegex(BranchConditionError, '0 decoded paths'):
            walk('837d6c00eb10', 0x06)

    def test_a_branch_on_flags_no_decoded_test_set_and_a_mask_of_two_bits_are_refused(self):
        with self.assertRaisesRegex(BranchConditionError, 'branches on flags no decoded compare or test set'):
            walk('7402' '9090', 0x04)
        with self.assertRaisesRegex(BranchConditionError, 'tests the mask 0x6, not one bit'):
            walk('f6c1067402' '9090', 0x07)
        with self.assertRaisesRegex(BranchConditionError, 'tests a register that holds no single flag bit'):
            walk('85c07402' '9090', 0x06)

    def test_a_shift_leaves_the_flags_unread_and_a_mask_of_an_unshifted_value_is_refused(self):
        with self.assertRaisesRegex(BranchConditionError, 'branches on flags no decoded compare or test set'):
            walk('c1e8027402' '9090', 0x07)
        with self.assertRaisesRegex(BranchConditionError, 'masks 1 of a value that is not one shifted flag bit'):
            walk('83e0017402' '9090', 0x07)

    def test_a_loop_is_stopped_at_the_instruction_bound(self):
        with self.assertRaisesRegex(BranchConditionError, 'passes 256 instructions'):
            walk('ebfe', 0x02)


if __name__ == '__main__':
    unittest.main()
