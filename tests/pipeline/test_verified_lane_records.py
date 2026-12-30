import unittest

from native_store.verified_lane_records import (ABSENT_BASE_RECORD, VerifiedLaneRecord, VerifiedLaneRecordsError, catalog_record_digest,
                                                require_lane_records_built_on_the_current_base)

LANE_NAME = 'actors'
RECORD_KEY = ('effectComponents', 'interlude:skill:synthetic:level:1:native-description-action')


def synthetic_record(revision):
    return {'id': RECORD_KEY[1], 'manifest': f'/l2/synthetic/{revision}.json'}


def lane_catalog(record):
    return {RECORD_KEY[0]: [record]}


class LaneRecordsBuiltOnTheCurrentBaseTests(unittest.TestCase):
    def require(self, lane_record, verified_record, base_digest, lane_is_on_the_current_base=False):
        require_lane_records_built_on_the_current_base(LANE_NAME, lane_catalog(lane_record), {RECORD_KEY: verified_record},
                                                       {RECORD_KEY: base_digest}, lane_is_on_the_current_base)

    def test_a_record_whose_base_is_unchanged_since_it_was_verified_passes(self):
        verified = VerifiedLaneRecord(catalog_record_digest(synthetic_record('verified')), catalog_record_digest(synthetic_record('old-base')))
        self.require(synthetic_record('reconverted'), verified, catalog_record_digest(synthetic_record('old-base')))

    def test_a_record_whose_restaged_base_is_its_own_last_verified_lane_record_passes(self):
        verified = VerifiedLaneRecord(catalog_record_digest(synthetic_record('verified')), catalog_record_digest(synthetic_record('old-base')))
        self.require(synthetic_record('reconverted'), verified, catalog_record_digest(synthetic_record('verified')))

    def test_a_foreign_newer_base_is_still_refused(self):
        verified = VerifiedLaneRecord(catalog_record_digest(synthetic_record('verified')), catalog_record_digest(synthetic_record('old-base')))
        with self.assertRaisesRegex(VerifiedLaneRecordsError, 'a restage would carry the older lane record back over it'):
            self.require(synthetic_record('reconverted'), verified, catalog_record_digest(synthetic_record('foreign-newer')))

    def test_a_base_absent_from_public_l2_after_a_verified_record_is_still_refused(self):
        verified = VerifiedLaneRecord(catalog_record_digest(synthetic_record('verified')), catalog_record_digest(synthetic_record('old-base')))
        with self.assertRaisesRegex(VerifiedLaneRecordsError, 'was written on the public/l2 record'):
            self.require(synthetic_record('reconverted'), verified, ABSENT_BASE_RECORD)


if __name__ == '__main__':
    unittest.main()
