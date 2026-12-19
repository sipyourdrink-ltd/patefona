"""Exercise the v5 licence gate through the normal strict stage builder."""
import copy
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from tools import stage_radio_literary_batch as stage


REF = "c0000000001"
FILE_PAGE = "https://commons.wikimedia.org/wiki/File:Selected_movement.ogg"
GRANT_PAGE = "https://commons.wikimedia.org/w/index.php?title=File:Selected_movement.ogg&oldid=731"
AUDIO = b"selected original recording fixture"
ROOT = Path(__file__).resolve().parents[1]


def sha(data):
    return hashlib.sha256(data).hexdigest()


def source(kind, url):
    return {"kind": kind, "url": url, "title": "Reviewed source", "claim": "Fixture evidence",
            "retrieved": "2026-12-19"}


class ReleaseFixture:
    def __init__(self, root, licence="CC BY-SA 2.5", version=5):
        self.root = root
        self.radio = root / "radio"
        self.audio = self.radio / "library" / f"{REF}.ogg"
        self.evidence = root / "licence-evidence"
        self.audio.parent.mkdir(parents=True)
        self.evidence.mkdir()
        self.audio.write_bytes(AUDIO)
        self.manifest_path = root / "manifest.json"
        self.catalogue_path = root / "catalogue.json"
        self.batch_path = root / "batch.json"
        canonical = (stage.CC_ATTRIBUTION_URLS[licence] if licence != "CC0"
                     else "https://creativecommons.org/publicdomain/zero/1.0")
        credit = f"{licence}: Reviewed Pianist"
        self.video = {
            "src": f"library/{REF}.ogg", "title": "A reviewed movement.ogg",
            "artist": "Reviewed Pianist", "writers": "Reviewed Composer", "music": "A reviewed movement",
            "work_year": 2012, "max_writer_died": 1896, "page": FILE_PAGE,
            "licence": licence, "licence_url": canonical, "rights_scope": "world",
            "playable": True, "association": True, "title_suffix": "association · " + credit,
        }
        self.approval = {
            "rights_source": FILE_PAGE, "audio_sha256": sha(AUDIO), "licence": licence,
            "licence_url": canonical, "credit": credit, "arrangement": "composer_original",
            "last_writer_death": 1896, "source_page_sha256": sha(b"current file page"),
        }
        if version == 5 and licence != "CC0":
            token = licence.lower().replace(" ", "-")
            self.approval["original_grant"] = {
                "licence": licence, "licence_url": canonical + "/", "url": GRANT_PAGE,
                "revision": 731, "declaration": token,
                "snapshot_sha256": self.store_evidence(f"Creator upload: {{{{self|{token}}}}}\n".encode()),
            }
        self.reference = {
            "group_id": "w-0000000000000001", "kind": "work_named", "confidence": "high",
            "evidence_status": "verified", "scope": "composition", "scene_ids": [],
            "recording_ids": [REF],
            **{field: "Reviewed book and composition" for field in stage.compiler.literary.TEXT_LIMITS},
            "sources": [
                source("primary", "https://example.org/work#scene"), source("catalog", FILE_PAGE),
                source("catalog", GRANT_PAGE), source("institution", canonical + "/"),
            ],
        }
        self.manifest = {"schema_version": version, "mode": "reviewed_subset",
                         "recordings": {REF: self.approval}}

    def store_evidence(self, data):
        digest = sha(data)
        (self.evidence / digest).write_bytes(data)
        return digest

    def bind(self):
        compiler = stage.compiler
        catalogue = {"videos": {REF: self.video}}
        batch = {
            "schema_version": 1, "batch_id": "reviewed-v5-fixture", "results": [self.reference],
            "recording_identities": {REF: compiler.literary.identity(REF, self.video)},
        }
        compiler.write_json(self.catalogue_path, catalogue)
        compiler.write_json(self.batch_path, batch)
        self.manifest.update(
            catalog_sha256=sha(self.catalogue_path.read_bytes()),
            batch_sha256=sha(self.batch_path.read_bytes()),
            revision=compiler.compile_subset(catalogue, batch, {REF})["revision"],
        )
        compiler.write_json(self.manifest_path, self.manifest)

    def build(self):
        self.bind()
        return stage.build(self.manifest, self.catalogue_path, self.batch_path,
                           self.radio, licence_evidence=self.evidence)


class TestOriginalGrants(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()

    def test_each_explicit_attribution_family_and_version(self):
        expected = (
            "CC BY-SA 1.0", "CC BY-SA 2.0", "CC BY-SA 2.5", "CC BY-SA 3.0", "CC BY-SA 4.0",
            "CC BY 2.0", "CC BY 2.5", "CC BY 3.0", "CC BY 4.0",
        )
        for i, licence in enumerate(expected):
            with self.subTest(licence=licence):
                fixture = ReleaseFixture(self.root / str(i), licence)
                title = stage.compiler.literary.attributed_title(fixture.video, fixture.reference)
                self.assertTrue(title.endswith(f" · credits / attribution · {licence}: Reviewed Pianist"))
                self.assertEqual(fixture.build()["coverage"]["recordings"], 1)

    def test_cli_stages_and_reverifies_the_exact_grant(self):
        fixture = ReleaseFixture(self.root / "cli", "CC BY 2.0")
        fixture.bind()
        output = self.root / "fresh-stage"
        command = [
            sys.executable, "-B", str(ROOT / "tools/stage_radio_literary_batch.py"),
            "--catalog", str(fixture.catalogue_path), "--batch", str(fixture.batch_path),
            "--radio-root", str(fixture.radio), "--manifest", str(fixture.manifest_path),
            "--manifest-sha256", sha(fixture.manifest_path.read_bytes()),
            "--licence-evidence", str(fixture.evidence),
        ]
        for action in ("--output", "--verify"):
            result = subprocess.run([*command, action, str(output)], check=True, capture_output=True, text=True)
            self.assertEqual(json.loads(result.stdout)["files"], 66)
        grant = fixture.approval["original_grant"]
        (fixture.evidence / grant["snapshot_sha256"]).write_bytes(b"altered grant")
        result = subprocess.run([*command, "--verify", str(output)], capture_output=True, text=True)
        self.assertEqual(result.returncode, 1)
        self.assertIn("licence evidence SHA-256 mismatch", result.stderr)

    def test_mismatched_grant_version_or_family_is_rejected(self):
        cases = (
            ("CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0/"),
            ("CC BY 4.0", "https://creativecommons.org/licenses/by/4.0/"),
        )
        for i, (licence, url) in enumerate(cases):
            with self.subTest(licence=licence):
                fixture = ReleaseFixture(self.root / str(i), "CC BY-SA 4.0")
                fixture.approval["original_grant"].update(licence=licence, licence_url=url)
                with self.assertRaisesRegex(ValueError, "mismatched original licence grant"):
                    fixture.build()

    def test_relabeled_original_snapshot_cannot_supply_an_upgrade(self):
        fixture = ReleaseFixture(self.root, "CC BY-SA 4.0")
        grant = fixture.approval["original_grant"]
        grant["snapshot_sha256"] = fixture.store_evidence(b"Creator upload: {{self|cc-by-sa-3.0}}")
        with self.assertRaisesRegex(ValueError, "declaration absent from pinned snapshot"):
            fixture.build()
        del fixture.approval["original_grant"]
        with self.assertRaisesRegex(ValueError, "missing or mismatched original licence grant"):
            fixture.build()

    def test_ported_license_uri_and_ported_snapshot_token_are_not_generic(self):
        fixture = ReleaseFixture(self.root, "CC BY-SA 3.0")
        canonical = fixture.video["licence_url"]
        fixture.video["licence_url"] = canonical + "/de/deed.en"
        fixture.approval["licence_url"] = fixture.video["licence_url"]
        with self.assertRaisesRegex(ValueError, "unexpected attribution licence URL"):
            fixture.build()
        fixture.video["licence_url"] = fixture.approval["licence_url"] = canonical
        grant = fixture.approval["original_grant"]
        grant["snapshot_sha256"] = fixture.store_evidence(b"Creator upload: {{self|cc-by-sa-3.0-de}}")
        with self.assertRaisesRegex(ValueError, "declaration absent from pinned snapshot"):
            fixture.build()
        grant["declaration"] = "CC BY-SA 3.0"
        grant["snapshot_sha256"] = fixture.store_evidence(b"<span>CC BY-SA 3.0 DE</span>")
        with self.assertRaisesRegex(ValueError, "declaration absent from pinned snapshot"):
            fixture.build()
        grant["snapshot_sha256"] = fixture.store_evidence(b"<span>CC BY-SA 3.0</span>")
        self.assertEqual(fixture.build()["coverage"]["recordings"], 1)

    def test_missing_snapshot_and_uncited_or_unpinned_revisions(self):
        fixture = ReleaseFixture(self.root)
        grant = fixture.approval["original_grant"]
        snapshot = fixture.evidence / grant["snapshot_sha256"]
        data = snapshot.read_bytes()
        snapshot.unlink()
        with self.assertRaisesRegex(ValueError, "missing regular licence evidence"):
            fixture.build()
        snapshot.write_bytes(data)
        grant["url"] = GRANT_PAGE + "&additional=uncited"
        with self.assertRaisesRegex(ValueError, "unverified original grant source"):
            fixture.build()
        grant.update(url=GRANT_PAGE, revision=732)
        with self.assertRaisesRegex(ValueError, "source URL does not pin its revision"):
            fixture.build()

    def test_licence_record_must_match_the_original_grant_uri(self):
        fixture = ReleaseFixture(self.root, "CC BY 3.0")
        fixture.approval["original_grant"]["licence_url"] = "https://creativecommons.org/licenses/by/4.0/"
        with self.assertRaisesRegex(ValueError, "mismatched original licence grant"):
            fixture.build()

    def test_v5_keeps_territory_composition_and_attribution_gates(self):
        cases = (
            ({"rights_scope": "eu"}, {}, "mismatched recording rights"),
            ({}, {"arrangement": "modern_transcription"}, "underlying work"),
            ({"max_writer_died": 1901}, {"last_writer_death": 1901}, "underlying work"),
            ({"title_suffix": "association · Reviewed Pianist"}, {}, "underlying work"),
            ({}, {"source_page_sha256": "missing"}, "underlying work"),
        )
        for i, (video, approval, message) in enumerate(cases):
            with self.subTest(video=video, approval=approval):
                fixture = ReleaseFixture(self.root / str(i), "CC BY 4.0")
                fixture.video.update(video)
                fixture.approval.update(approval)
                with self.assertRaisesRegex(ValueError, message):
                    fixture.build()

    def test_v5_requires_the_selected_original_audio_and_exact_sha(self):
        fixture = ReleaseFixture(self.root)
        fixture.audio.write_bytes(b"different audio")
        with self.assertRaisesRegex(ValueError, "audio SHA-256 mismatch"):
            fixture.build()
        fixture.audio.write_bytes(AUDIO)
        master = fixture.radio / "mastered" / f"{REF}.ogg"
        master.parent.mkdir()
        master.write_bytes(AUDIO)
        with self.assertRaisesRegex(ValueError, "expected reviewed original audio"):
            fixture.build()

    def test_old_profile_acceptance_does_not_expand(self):
        v1 = ReleaseFixture(self.root / "cc0", "CC0", 1)
        v2 = ReleaseFixture(self.root / "attributed", stage.BY_SA_4, 2)
        v3 = ReleaseFixture(self.root / "deed", stage.BY_SA_4, 3)
        v3.video["licence_url"] = stage.BY_SA_4_EN
        v3.approval.update(licence_url=stage.BY_SA_4_EN, commons_revision=731,
                           rights_text_sha256=sha(b"recording and deed statement"))
        v3.reference["sources"].append(source("institution", stage.BY_SA_4_EN))
        for fixture in (v1, v2, v3):
            self.assertEqual(fixture.build()["coverage"]["recordings"], 1)
        v3.manifest["schema_version"] = 4
        self.assertEqual(v3.build()["coverage"]["recordings"], 1)
        v3.approval.pop("rights_text_sha256")
        with self.assertRaisesRegex(ValueError, "missing deed evidence"):
            v3.build()
        v4 = ReleaseFixture(self.root / "older", "CC BY-SA 3.0", 4)
        with self.assertRaisesRegex(ValueError, "mismatched recording rights"):
            v4.build()

    def test_v5_can_carry_an_exact_previously_reviewed_approval(self):
        fixture = ReleaseFixture(self.root, stage.BY_SA_4, 4)
        prior_index = fixture.build()
        prior = copy.deepcopy(fixture.manifest)
        fixture.manifest["schema_version"] = 5
        fixture.manifest["previous_manifest_sha256"] = fixture.store_evidence(
            stage.compiler.literary.canonical(prior) + b"\n",
        )
        self.assertEqual(fixture.build(), prior_index)
        fixture.approval["source_page_sha256"] = sha(b"a different file-page review")
        with self.assertRaisesRegex(ValueError, "missing or mismatched original licence grant"):
            fixture.build()

    def test_v5_archives_still_require_the_v4_documentary_evidence(self):
        fixture = ReleaseFixture(self.root, "CC0", 4)
        fixture.video.update(licence=stage.PUBLIC_DOMAIN, licence_url=stage.PUBLIC_DOMAIN_MARK,
                             label="Example Records", catalog_no="123", matrix="A123", work_year=1925)
        evidence = {}
        for role in stage.ARCHIVE_EVIDENCE_KINDS:
            url = f"https://example.org/archive/{role}"
            evidence[role] = {"url": url, "sha256": fixture.store_evidence(role.encode())}
            fixture.reference["sources"].append(source("institution", url))
        fixture.approval.update(licence=stage.PUBLIC_DOMAIN, archive={
            "scope": "world", "artist": fixture.video["artist"], "label": fixture.video["label"],
            "catalog_no": fixture.video["catalog_no"], "matrix": fixture.video["matrix"],
            "regional_basis": "Reviewed worldwide eligibility",
            "arrangement_basis": "Reviewed original score",
            "reviewed_on": "2025-12-19", "first_publication_year": 1925,
            "original_sha256": sha(AUDIO), "selected_path": fixture.video["src"], "evidence": evidence,
        })
        results = []
        for version in (4, 5):
            fixture.manifest["schema_version"] = version
            fixture.bind()
            results.append(stage.build(fixture.manifest, fixture.catalogue_path, fixture.batch_path,
                                       fixture.radio, archive_evidence=fixture.evidence))
        self.assertEqual(*results)
        (fixture.evidence / evidence["pressing"]["sha256"]).unlink()
        with self.assertRaisesRegex(ValueError, "missing archive evidence snapshot pressing"):
            stage.build(fixture.manifest, fixture.catalogue_path, fixture.batch_path,
                        fixture.radio, archive_evidence=fixture.evidence)
