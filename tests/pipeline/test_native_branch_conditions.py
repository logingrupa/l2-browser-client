from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

from native_branch_conditions import BranchConditionError, condition_routes_reaching

CODE_ADDRESS = 0x10002000
FLAGS = 'dword [dword [ebp+0x6c]+0x634]'


def walk(code_hex, end_offset):
    code = bytes.fromhex(code_hex)

    def read_bytes(virtual_address, size):
        return code[virtual_address - CODE_ADDRESS:virtual_address - CODE_ADDRESS + size]

    def holds_address(virtual_address):
        return CODE_ADDRESS <= virtual_address < CODE_ADDRESS + len(code)
    return condition_routes_reaching(read_bytes, holds_address, CODE_ADDRESS, CODE_ADDRESS + end_offset)


def predicates_of_routes(routes):
    return [[(condition['predicate'], condition['holds']) for condition in route] for route in routes]


def predicates(routes):
    [route] = predicates_of_routes(routes)
    return route


FLAG_BLOCK = '8b5d6c' '8b8b34060000' 'f6c108' '747f' '8bc1' 'c1e802' '83e001' '7402' 'eb7f'


class BranchConditionWalkTests(unittest.TestCase):
    def test_a_taken_and_a_fallen_through_jump_give_the_flag_bits_the_path_needs(self):
        self.assertEqual(predicates(walk(FLAG_BLOCK, 0x18)), [(f'{FLAGS} & 0x8', True), (f'{FLAGS} & 0x4', True)])
        self.assertEqual(predicates(walk(FLAG_BLOCK, 0x1a)), [(f'{FLAGS} & 0x8', True), (f'{FLAGS} & 0x4', False)])

    def test_a_compare_of_a_field_with_an_immediate_holds_on_the_equal_branch(self):
        code = '83b82c06000007' '7402' 'eb7f'
        self.assertEqual(predicates(walk(code, 0x0b)), [('dword [eax+0x62c] == 7', True)])
        self.assertEqual(predicates(walk(code, 0x09)), [('dword [eax+0x62c] == 7', False)])
        self.assertEqual(walk(code, 0x09)[0][0]['jumpSites'], ['0x10002007'])

    def test_a_branch_that_contradicts_an_earlier_test_of_the_same_load_is_not_a_path(self):
        code = '8b4d6c' 'f6c104' '7403' 'eb7f' '90' 'f6c104' '7502' 'eb00'
        self.assertEqual(predicates(walk(code, 0x12)), [('dword [ebp+0x6c] & 0x4', False)])
        self.assertEqual(walk(code, 0x12)[0][0]['jumpSites'], ['0x10002006', '0x1000200e'])

    def test_every_path_to_the_end_is_its_own_route_and_no_path_is_refused(self):
        self.assertEqual(predicates_of_routes(walk('837d6c007400', 0x06)), [[('dword [ebp+0x6c] == 0', False)],
                                                                           [('dword [ebp+0x6c] == 0', True)]])
        with self.assertRaisesRegex(BranchConditionError, '^no decoded path leads from 0x10002000 to 0x10002006$'):
            walk('837d6c00eb10', 0x06)

    def test_a_register_compare_names_a_register_set_before_the_replay_as_an_unknown_and_an_immediate_load_by_its_value(self):
        code = 'b901000000' '3bc1' '7570' '8b456c' '3bc7' '740b' '83b82c06000007' '7402' 'eb7f'
        kind, attacker = 'eax-set-before-replay == 1', 'dword [ebp+0x6c] == edi-set-before-replay'
        action = 'dword [dword [ebp+0x6c]+0x62c] == 7'
        self.assertEqual(predicates(walk(code, 0x19)), [(kind, True), (attacker, False), (action, False)])
        self.assertEqual(predicates_of_routes(walk(code, 0x1b)),
                         [[(kind, True), (attacker, False), (action, True)], [(kind, True), (attacker, True)]])

    def test_a_compare_of_two_registers_is_one_predicate_whichever_register_comes_first(self):
        same_branch = '3bc1' '7470' '3bc8' '7470'
        self.assertEqual(predicates(walk(same_branch, 0x08)), [('eax-set-before-replay == ecx-set-before-replay', False)])
        self.assertEqual(walk(same_branch, 0x08)[0][0]['jumpSites'], ['0x10002002', '0x10002006'])
        with self.assertRaisesRegex(BranchConditionError, '^no decoded path leads from 0x10002000 to 0x10002008$'):
            walk('3bc1' '7470' '3bc8' '7570', 0x08)

    def test_a_compare_of_a_register_with_itself_always_holds_and_serves_only_the_equal_branch(self):
        immediate_compared_with_itself = 'b901000000' '3bc9' '7402' 'eb7f'
        self.assertEqual(predicates_of_routes(walk(immediate_compared_with_itself + '90', 0x0b)), [[]])
        with self.assertRaisesRegex(BranchConditionError, '^no decoded path leads from 0x10002000 to 0x10002009$'):
            walk(immediate_compared_with_itself, 0x09)
        self.assertEqual(predicates_of_routes(walk('3bd2' '7402' 'eb7f' '90', 0x06)), [[]])

    def test_a_compare_of_two_different_immediates_never_holds_and_serves_only_the_unequal_branch(self):
        different_immediates = 'b801000000' 'b902000000' '3bc1' '7402' 'eb7f'
        self.assertEqual(predicates_of_routes(walk(different_immediates, 0x0e)), [[]])
        with self.assertRaisesRegex(BranchConditionError, '^no decoded path leads from 0x10002000 to 0x10002010$'):
            walk(different_immediates + '90', 0x10)

    def test_a_bit_test_of_an_immediate_is_decided_by_the_immediate(self):
        bit_set = 'b905000000' 'f6c104' '7402' 'eb7f'
        self.assertEqual(predicates_of_routes(walk(bit_set, 0x0a)), [[]])
        with self.assertRaisesRegex(BranchConditionError, '^no decoded path leads from 0x10002000 to 0x1000200c$'):
            walk(bit_set + '90', 0x0c)

    def test_a_compare_of_a_masked_flag_and_a_memory_read_through_an_immediate_are_refused(self):
        with self.assertRaisesRegex(BranchConditionError, '0x10002006 compares eax, which holds a shifted or masked flag value'):
            walk('c1e802' '83e001' '3bc1' '7400', 0x0a)
        with self.assertRaisesRegex(BranchConditionError, '0x10002005 addresses memory through eax, which holds no loaded address'):
            walk('b801000000' '83b82c06000007' '7400', 0x0e)

    def test_a_path_that_needs_one_read_both_to_hold_and_not_to_hold_is_refused(self):
        code = '8b4d6c' 'f6c104' '7470' '8b4d6c' 'f6c104' '7402' 'eb00'
        with self.assertRaisesRegex(BranchConditionError, 'the path needs dword \\[ebp\\+0x6c\\] & 0x4 both to hold and not to hold'):
            walk(code, 0x12)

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
