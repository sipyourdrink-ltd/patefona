"""Verify the shipped MIT Handel v9 evidence and independent no-overlap policy."""
from copy import deepcopy
from datetime import timedelta
from pathlib import Path
import unittest
from unittest.mock import patch

import test_radio_literary_v6 as v6
from app.rotator import rotator
from tools import mit_archive_witness as archive
from tools import mit_handel_case as mit
from tools import stage_radio_literary_batch as stage

ROOT = Path(__file__).resolve().parents[1] / 'data/radio-literary'
EVIDENCE = ROOT / 'licence-evidence'
RELEASE = ROOT / 'releases/mit-handel-seven-118.json'
RELEASE_SHA = '98e31d4a609122b5433b116d9d635e87023111293b2dca8e2f8a5ff8921e6270'
BATCH = 'mit-handel-2001-first-seven-rights16'
HELD = 'c35eb9efd57'


class TestMITHandelEvidence(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.manifest = stage.pinned(RELEASE, RELEASE_SHA)
        cls.case = mit.reviewed_case(cls.manifest, EVIDENCE, stage.pinned, stage.licence_evidence_path)
        cls.refs = set(cls.case[0]['recordings'])
        cls.batch = stage.pinned(ROOT / 'batches' / (BATCH + '.json'), cls.manifest['components'][BATCH])

    def joined(self, ref):
        approval = self.manifest['recordings'][ref]
        raw, = (row for row in self.batch['results'] if row['recording_ids'] == [ref])
        included = ('group_id', 'kind', 'confidence', 'evidence_status', 'scope', 'scene_ids', 'sources',
                    *stage.compiler.literary.TEXT_LIMITS)
        work = {key: raw[key] for key in included}
        artist = approval['credit'].removeprefix(archive.LICENCE + ': ')
        video = {'artist': artist, 'licence': archive.LICENCE, 'licence_url': archive.PUBLIC_URI,
                 'src': f'library/{ref}.ogg', 'cc_sa_notice': approval['cc_sa_notice']}
        return video, work, approval

    def check(self, ref, video, work, approval):
        return mit.check_recording(ref, video, work, approval, EVIDENCE, self.case, stage.compiler.literary.canonical)

    def test_exact_source_admission_and_standalone_evidence_for_seven(self):
        self.assertEqual(len(self.refs), 7)
        self.assertNotIn(HELD, self.refs)
        self.assertEqual({ref for ref, row in self.manifest['recordings'].items()
                          if row.get('original_grant', {}).get('witness_kind') == archive.KIND}, self.refs)
        mit.require_schedule(self.manifest, self.refs, EVIDENCE, stage.pinned, stage.licence_evidence_path)
        for ref in self.refs:
            with self.subTest(ref=ref):
                video, work, approval = self.joined(ref)
                self.assertEqual(self.check(ref, video, work, approval)['sha256'], approval['audio_sha256'])

    def test_unknown_case_or_missing_stereo_is_rejected(self):
        unknown = {**self.manifest, 'mit_freemusic_handel_review_sha256': '0' * 64}
        with self.assertRaisesRegex(ValueError, 'awaits independent pinned approval'):
            mit.reviewed_case(unknown, EVIDENCE, stage.pinned, stage.licence_evidence_path)
        missing = {**self.manifest, 'mit_freemusic_handel_profile': 'unspecified-label'}
        with self.assertRaisesRegex(ValueError, 'unknown MIT Handel recording profile'):
            mit.reviewed_case(missing, EVIDENCE, stage.pinned, stage.licence_evidence_path)

    def test_forbids_an_original_relabel(self):
        ref = sorted(self.refs)[0]
        _, work, approval = self.joined(ref)
        forged = {**approval['original_grant'], 'licence': 'CC BY-SA 4.0'}
        with self.assertRaisesRegex(ValueError, 'exact CC BY-SA 2.0 Generic'):
            archive.validate_source(forged, work['sources'], EVIDENCE)

    def test_approved_audio_digest_and_original_tags_are_bound(self):
        ref = sorted(self.refs)[0]
        video, work, approval = self.joined(ref)
        with self.assertRaisesRegex(ValueError, 'reviewed recording, programme or work changed'):
            self.check(ref, video, work, {**approval, 'audio_sha256': '0' * 64})
        public = deepcopy(video)
        public['cc_sa_notice']['original_tags']['COMMENT'] = 'unpublished replacement comment'
        with self.assertRaisesRegex(ValueError, 'complete original tags'):
            self.check(ref, public, work, approval)

    def test_case_cannot_be_extended_to_an_unreviewed_or_incomplete_programme(self):
        with self.assertRaisesRegex(ValueError, 'corresponding standalone'):
            mit.require_schedule(self.manifest, self.refs | {HELD}, EVIDENCE, stage.pinned, stage.licence_evidence_path)
        with self.assertRaisesRegex(ValueError, 'corresponding standalone'):
            mit.require_schedule({**self.manifest, 'catalog_sha256': '0' * 64}, self.refs, EVIDENCE,
                                 stage.pinned, stage.licence_evidence_path)


class TestStandaloneCCSA(unittest.TestCase):
    def setUp(self):
        self.fixture = v6.TestOALRotator()
        self.fixture.setUp()
        self.fixture.inputs.catalog['videos']['cc'] = {'licence': archive.LICENCE, 'dur': 12, 'cc_sa_notice': {'track': 1}}
        self.fixture.inputs.catalog['videos']['old-cc'] = {'licence': archive.LICENCE, 'dur': 12}

    def test_incoming_outgoing_and_unreviewed_cc2_control(self):
        f = self.fixture
        items = f.build_day(f.day, f.state, 'head', 0, 43, 'ordinary-0', 'old-cc', 'cc', 'ordinary-2')['items']
        self.assertEqual(items[1]['x'], 2)
        f.assert_edge_isolated(items[1], items[2])
        f.assert_edge_isolated(items[2], items[3])

    def test_distinct_tail_policy_crosses_checkpoint(self):
        f = self.fixture
        yesterday = f.build_day(f.day, f.state, 'head', 0, 12, 'cc')
        tail = yesterday['state']['tail']
        self.assertIs(tail['standalone_cc_sa'], True)
        self.assertNotIn('oal', tail)
        today = f.build_day(f.day + timedelta(days=1), yesterday['state'], yesterday['head'], yesterday['end'], 22, 'ordinary-0')
        f.assert_edge_isolated(yesterday['items'][-1], today['items'][0])

    def test_mit_metadata_cannot_bypass_existing_author_endpoint(self):
        import test_radio_literary_v5 as v5
        from tempfile import TemporaryDirectory

        with TemporaryDirectory() as scratch, patch.object(v5, 'REF', 'cc148b09fec'):
            release = v5.ReleaseFixture(Path(scratch).resolve(), archive.LICENCE, mit.SCHEMA_VERSION)
            release.video['max_writer_died'] = None
            release.approval['last_writer_death'] = None
            with self.assertRaisesRegex(ValueError, 'unverified attribution or underlying work'):
                stage.attributed_original('cc148b09fec', release.video, release.reference, release.approval, mit.SCHEMA_VERSION)
