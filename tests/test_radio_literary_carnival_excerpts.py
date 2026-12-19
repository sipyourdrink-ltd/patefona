"""Check the opt-in historical excerpt case through the ordinary strict builder."""

from hashlib import sha1
import json
import unittest
from unittest.mock import patch

import test_radio_literary_v5 as v5
import test_radio_literary_v6 as v6
from tools import stage_radio_literary_batch as stage


REF = "c0c6eadfe88"
DONOR = b"complete publisher original fixture"
SCORE = b"complete original 1922 plate scan fixture"
PUBLISHER_CREDITS = (b"Artists: Neal and Nancy O'Doan\n\n"
                     b"Pan116e St-Saens,Poulenc,Korsakov,Tufts and Warner. Played with the\n"
                     b"Seattle Youth Symphony conducted by Vilem Sokol.\n")


class TestCarnivalExcerpt(unittest.TestCase):
    def setUp(self):
        for module in (v5, v6):
            changed = patch.object(module, "REF", REF)
            changed.start()
            self.addCleanup(changed.stop)
        self.base = v6.TestPandoraOAL()
        self.base.setUp()
        self.addCleanup(self.base.doCleanups)
        f = self.release = self.base.release
        self.grant = f.approval["pandora_oal"]
        self.grant["copy"].update(sha256=v5.sha(DONOR), sha1=sha1(DONOR).hexdigest(), bytes=len(DONOR))
        self.donor = dict(self.grant["copy"])
        self.selected = {"url": "https://upload.wikimedia.org/wikipedia/commons/b/b3/Example.ogg",
                         "sha1": sha1(v5.AUDIO).hexdigest(), "sha256": v5.sha(v5.AUDIO), "bytes": len(v5.AUDIO)}
        self.full_score = {"url": "https://example.org/1922-score.pdf", "sha256": v5.sha(SCORE), "bytes": len(SCORE)}
        self.expiry = {"work_by": "Camille Saint-Saëns", "writer_death": 1921, "first_score_publication": 1922,
                       "original_score_custody": {"Toronto_1922_plate_scan": dict(self.full_score)}}
        self.binding = {
            "source_download": {**self.donor, "status": 200, "final_url": self.donor["url"]},
            "source_format": {"format": {"duration": "200.000000"}},
            "excerpts": {REF: {"exact_vps": {k: self.selected[k] for k in ("bytes", "sha1", "sha256")}
                                         | {"path": f.video["src"]},
                                "pcm_proof": {"donor_in_seconds": 22.0, "donor_out_seconds": 26.0, "excerpt_seconds": 4.0}}},
        }
        self.excerpt = {"binding_receipt_sha256": self.store(self.binding), "contributor": "Intforce",
                        "donor_sha256": self.donor["sha256"], "operations": ["trim to movement", "re-encode as Ogg Vorbis"],
                        "sample_rate": 8000, "source_start_sample": 176000, "source_end_sample": 208000,
                        "selected_copy": dict(self.selected)}
        self.credit = f"(O) Reviewed Pianist, Pandora Records. {stage.CARNIVAL_DERIVATION_NOTICE} {stage.OAL_1}."
        f.video.update(max_writer_died=1921, title_suffix=f"association · {self.credit} {stage.OAL_RENDITIONS}",
                       oal_notice={"original": self.donor["url"], "credit": self.credit, "renditions": stage.OAL_RENDITIONS})
        expiry_sha = self.store(self.expiry)
        f.approval.update(last_writer_death=1921, credit=self.credit, pandora_oal_excerpt=self.excerpt,
                          underlying_work_expiry_sha256=expiry_sha)
        self.stereo = {"decision": "PASS independent complete stereo interval correspondence",
                       "donor_sha256": self.donor["sha256"], "rows": {REF: {"donor_sha256": self.donor["sha256"],
                         "selected_sha256": self.selected["sha256"], "source_samples": [176000, 208000],
                         "sample_rate": 8000, "samples": 32000}}}
        self.case = {"schema": "patefona.oal-excerpt-review/1", "decision": "approved", "scope": "world",
                     "profile": stage.CARNIVAL_PROFILE, "writer_death": 1921, "first_score_publication": 1922,
                     "original_score": self.full_score, "donor_copy": self.donor,
                     "underlying_work_expiry_sha256": expiry_sha, "binding_receipt_sha256": self.excerpt["binding_receipt_sha256"],
                     "independent_stereo_review_sha256": self.store(self.stereo),
                     "publisher_credits_source": {"url": stage.CARNIVAL_PUBLISHER_CREDITS_URL,
                       "sha256": f.store_evidence(PUBLISHER_CREDITS), "bytes": len(PUBLISHER_CREDITS)}}
        self.review_ids = [REF]
        f.manifest.update(schema_version=stage.CARNIVAL_SCHEMA_VERSION, pandora_oal_excerpt_profile=stage.CARNIVAL_PROFILE,
                          underlying_work_expiry_sha256=expiry_sha)

    def store(self, value):
        return self.release.store_evidence(stage.compiler.literary.canonical(value))

    def certificate(self):
        f = self.release
        raw = stage.compiler.literary.canonical
        index = stage.compiler.compile_subset({"videos": {REF: f.video}}, json.loads(f.batch_path.read_bytes()), {REF})
        work = index["works"][index["records"][REF]["group_id"]]
        review = {"schema": "patefona.independent-source-review/1", "ids": self.review_ids,
                  "credits_review": {"primary_source": self.case["publisher_credits_source"]},
                  "rights_review": {"underlying_expiry_sha256": self.case["underlying_work_expiry_sha256"]},
                  "master_review": {"independent_stereo_receipt_sha256": self.case["independent_stereo_review_sha256"]}}
        case = {**self.case, "independent_source_review_sha256": self.store(review),
                "recordings": {REF: {"approval_sha256": v5.sha(raw(f.approval)), "work_sha256": v5.sha(raw(work))}}}
        return self.store(case)

    def build(self, *, trusted=True, reviewed_sha=None):
        f = self.release
        f.bind()
        digest = reviewed_sha or self.certificate()
        f.manifest["pandora_oal_excerpt_review_sha256"] = digest
        with patch.object(stage, "CARNIVAL_APPROVED_REVIEW_SHA256", digest if trusted else None):
            return self.base.build()

    def test_approved_case_keeps_distinct_donor_and_selected_original(self):
        self.assertEqual(set(self.build()["records"]), {REF})
        self.assertNotEqual(self.donor["sha256"], self.selected["sha256"])

    def test_proposal_alone_or_wrong_profile_never_admits(self):
        with self.assertRaisesRegex(ValueError, "awaits an independent pinned approval"):
            self.build(trusted=False)
        self.release.manifest["pandora_oal_excerpt_profile"] = "another-historical-work"
        with self.assertRaisesRegex(ValueError, "unknown Pandora OAL excerpt profile"):
            self.build()
        self.release.manifest["schema_version"] = 6
        with self.assertRaisesRegex(ValueError, "requires the explicit Carnival v8 case"):
            self.build()

    def test_wrong_donor_or_substituted_reported_score(self):
        self.grant["copy"]["sha256"] = v5.sha(b"substitute publisher original")
        with self.assertRaisesRegex(ValueError, "Carnival publisher donor differs"):
            self.build()
        self.grant["copy"] = dict(self.donor)
        self.expiry["original_score_custody"]["Toronto_1922_plate_scan"]["sha256"] = v5.sha(b"other score")
        digest = self.store(self.expiry)
        self.case["underlying_work_expiry_sha256"] = digest
        self.release.manifest["underlying_work_expiry_sha256"] = digest
        self.release.approval["underlying_work_expiry_sha256"] = digest
        with self.assertRaisesRegex(ValueError, "wrong independently reviewed Carnival original score"):
            self.build()

    def test_actual_score_authority_snapshot_is_hash_pinned(self):
        (self.release.evidence / self.grant["score"]["sha256"]).write_bytes(b"modified score catalogue record")
        with self.assertRaisesRegex(ValueError, "OAL source snapshot mismatch"):
            self.build()

    def test_publisher_full_credits_require_the_exact_original_witness(self):
        case_credit = self.case["publisher_credits_source"]
        snapshot = self.release.evidence / case_credit["sha256"]
        snapshot.write_bytes(PUBLISHER_CREDITS.replace(b"Vilem Sokol", b"Paul Freeman"))
        with self.assertRaisesRegex(ValueError, "publisher credits witness differs"):
            self.build()
        snapshot.write_bytes(PUBLISHER_CREDITS)
        case_credit["url"] = "https://example.org/secondary-copy"
        with self.assertRaisesRegex(ValueError, "missing Carnival publisher credits witness"):
            self.build()

    def test_independent_source_review_must_cover_same_ids(self):
        self.review_ids = []
        with self.assertRaisesRegex(ValueError, "source review does not bind"):
            self.build()

    def test_underlying_work_or_immutable_binding_snapshot_changes_fail(self):
        self.release.manifest["underlying_work_expiry_sha256"] = v5.sha(b"different historical assessment")
        with self.assertRaisesRegex(ValueError, "wrong independently reviewed Carnival underlying-work evidence"):
            self.build()
        self.release.manifest["underlying_work_expiry_sha256"] = self.case["underlying_work_expiry_sha256"]
        (self.release.evidence / self.case["binding_receipt_sha256"]).write_bytes(b"modified waveform witness")
        with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
            self.build()

    def test_changed_or_out_of_bounds_interval_fails_the_contiguous_binding(self):
        for start, end in ((176001, 208000), (-1, 208000), (176000, 1600001)):
            with self.subTest(start=start, end=end):
                self.excerpt.update(source_start_sample=start, source_end_sample=end)
                with self.assertRaisesRegex(ValueError, "interval differs from the pinned contiguous donor binding"):
                    self.build()

    def test_independent_stereo_proof_must_correspond_to_the_same_excerpt(self):
        self.stereo["rows"][REF]["source_samples"] = [176010, 208010]
        self.case["independent_stereo_review_sha256"] = self.store(self.stereo)
        with self.assertRaisesRegex(ValueError, "differs from the independent stereo interval review"):
            self.build()

    def test_contributor_and_changes_must_be_present_in_the_public_notice(self):
        self.excerpt["contributor"] = "Different contributor"
        with self.assertRaisesRegex(ValueError, "missing Carnival excerpt contributor or changes notice"):
            self.build()
        self.excerpt["contributor"] = "Intforce"
        self.release.approval["credit"] = self.credit.replace(stage.CARNIVAL_DERIVATION_NOTICE, "")
        with self.assertRaisesRegex(ValueError, "missing Carnival excerpt contributor or changes notice"):
            self.build()

    def test_reviewed_work_and_recording_are_immutable(self):
        self.release.bind()
        digest = self.certificate()
        self.release.reference["basis_en"] = "A different novel and work identification"
        with self.assertRaisesRegex(ValueError, "approval or reviewed work changed"):
            self.build(reviewed_sha=digest)
        self.case["decision"] = "proposed"
        with self.assertRaisesRegex(ValueError, "unapproved or invalid Carnival OAL excerpt case"):
            self.build()

    def test_selected_binary_matches_actual_excerpt_and_alternates_remain_rejected(self):
        self.release.audio.write_bytes(b"different selected performance")
        with self.assertRaisesRegex(ValueError, "audio SHA-256 mismatch"):
            self.build()
        self.release.audio.write_bytes(v5.AUDIO)
        alternate = self.release.radio / "mastered" / (REF + ".flac")
        alternate.parent.mkdir()
        alternate.write_bytes(v5.AUDIO)
        with self.assertRaisesRegex(ValueError, "expected reviewed original audio"):
            self.build()

    def test_selected_cannot_equal_donor(self):
        self.excerpt["selected_copy"] = {**self.selected, "sha256": self.donor["sha256"]}
        self.release.approval["audio_sha256"] = self.donor["sha256"]
        with self.assertRaisesRegex(ValueError, "selected excerpt differs from independently reviewed bytes"):
            self.build()

    def test_excerpt_does_not_bypass_per_scope_coverage_or_other_death_years(self):
        saved = self.base.schedule["scopes"]["world"]["candidate_ids_seen"]
        self.base.schedule["scopes"]["world"]["candidate_ids_seen"] = []
        with self.assertRaisesRegex(ValueError, "OAL schedule evidence is incomplete for world"):
            self.build()
        self.base.schedule["scopes"]["world"]["candidate_ids_seen"] = saved
        self.release.video["max_writer_died"] = 1922
        self.release.approval["last_writer_death"] = 1922
        with self.assertRaisesRegex(ValueError, "missing original author, score, copy or standard/warm OAL terms"):
            self.build()
