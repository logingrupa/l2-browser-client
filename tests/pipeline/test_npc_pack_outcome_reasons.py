from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests' / 'pipeline'))

from actors import npc_batch
from actors.npc_requests import EVERY_PROFILE_ACTOR_DEFAULT_UNRESOLVED_REASON, MEMBER_MODEL_UNITS_ARE_GAPS_REASON
from support.npc_batch_fixture import NpcBatchFixture, migrate_excluding

EVERY_FIXTURE_NPC_ID = frozenset({11, 12, 20, 30})


def refuse_every_pack(client_root, recipe, bundle_root, clip_names_files_by_model_catalog_id):
    raise ValueError('Synthetic pack refusal')


class NpcPackOutcomeReasonTests(NpcBatchFixture):
    def pack_reasons_and_cache_hits(self, result):
        return [(outcome['status'], outcome['reason'], outcome['cacheHit']) for outcome in result['packOutcomes']]

    def test_a_pack_whose_every_member_model_unit_is_a_gap_seals_with_a_named_reason_fresh_and_cached(self):
        self.converter.failure = ValueError('Synthetic model refusal')
        fresh = self.run_slice()
        cached = self.run_slice()
        self.assertEqual(self.pack_reasons_and_cache_hits(fresh), [('gap', MEMBER_MODEL_UNITS_ARE_GAPS_REASON, False)])
        self.assertEqual(self.pack_reasons_and_cache_hits(cached), [('gap', MEMBER_MODEL_UNITS_ARE_GAPS_REASON, True)])

    def test_a_converter_refused_pack_keeps_its_refusal_reason_on_a_cache_hit(self):
        with patch.object(npc_batch, 'migrate_npc_profiles', side_effect=refuse_every_pack):
            fresh = self.run_slice()
            cached = self.run_slice()
        refusal_reason = 'converter-refused:Synthetic pack refusal'
        self.assertEqual(self.pack_reasons_and_cache_hits(fresh), [('gap', refusal_reason, False)])
        self.assertEqual(self.pack_reasons_and_cache_hits(cached), [('gap', refusal_reason, True)])

    def test_a_pack_whose_every_profile_is_excluded_seals_with_a_named_reason_fresh_and_cached(self):
        with patch.object(npc_batch, 'migrate_npc_profiles', side_effect=migrate_excluding(EVERY_FIXTURE_NPC_ID)):
            fresh = self.run_slice()
            cached = self.run_slice()
        self.assertEqual(self.pack_reasons_and_cache_hits(fresh), [('gap', EVERY_PROFILE_ACTOR_DEFAULT_UNRESOLVED_REASON, False)])
        self.assertEqual(self.pack_reasons_and_cache_hits(cached), [('gap', EVERY_PROFILE_ACTOR_DEFAULT_UNRESOLVED_REASON, True)])

    def test_a_pack_with_a_written_bundle_passes_without_a_reason_fresh_and_cached(self):
        with patch.object(npc_batch, 'migrate_npc_profiles', side_effect=migrate_excluding({11})):
            fresh = self.run_slice()
            cached = self.run_slice()
        self.assertEqual(self.pack_reasons_and_cache_hits(fresh), [('pass', None, False)])
        self.assertEqual(self.pack_reasons_and_cache_hits(cached), [('pass', None, True)])


if __name__ == '__main__':
    unittest.main()
