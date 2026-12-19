"""A reviewed subset is a pinned release with neutral fallbacks, never a preview."""
from datetime import date, timedelta
import hashlib
import json
from pathlib import Path
import sys

import pytest

import icy_proxy
from tools import stage_radio_literary_batch as stage

compiler = stage.compiler
lit = compiler.literary
ROOT = Path(__file__).resolve().parents[1]
REF = "gfixture001"


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


@pytest.fixture
def candidate(tmp_path):
    row = json.loads((ROOT / "tests/fixtures/literary-reference.json").read_text())
    row["kind"] = "cycle_heard"
    page = "https://example.org/disc"
    row["sources"].append({**row["sources"][0], "kind": "catalog", "url": page})
    video = {"title": "Variation 2.ogg", "src": f"library/{REF}.ogg", "page": page,
             "artist": "Fixture Pianist", "playable": True, "rights_scope": "world",
             "licence": "CC0", "licence_url": "https://creativecommons.org/publicdomain/zero/1.0/"}
    catalog = {"videos": {REF: video, "unchecked": video.copy(), "retired": {**video, "tombstone": True}}}
    batch = {"batch_id": "one", "schema_version": 1, "results": [row],
             "recording_identities": {REF: lit.identity(REF, video)}}
    audio = tmp_path / video["src"]
    audio.parent.mkdir()
    audio.write_bytes(b"reviewed")
    index = compiler.compile_subset(catalog, batch, {REF})
    manifest = {"schema_version": 1, "mode": "reviewed_subset", "revision": index["revision"],
                "recordings": {REF: {"licence": "CC0", "rights_source": page, "audio_sha256": digest(audio)}}}
    return catalog, batch, manifest


def invoke(tmp_path, monkeypatch, inputs, *action):
    catalog, batch, manifest = inputs
    args = ["stage", "--radio-root", str(tmp_path)]
    for key, item in (("catalog", catalog), ("batch", batch), ("manifest", manifest)):
        path = tmp_path / (key + ".json")
        compiler.write_json(path, item)
        args.extend(["--" + key, str(path)])
        if key != "manifest":
            manifest.setdefault(key + "_sha256", digest(path))
        else:
            args.extend(["--manifest-sha256", digest(path)])
    monkeypatch.setattr(sys, "argv", args + list(map(str, action)))
    return stage.main()


def test_build_verify_receiver_and_retraction(tmp_path, monkeypatch, candidate):
    catalog, batch, manifest = candidate
    with pytest.raises(ValueError, match="1 missing"):
        compiler.compile_index(catalog, [batch])
    dest = tmp_path / "stage"
    assert invoke(tmp_path, monkeypatch, candidate, "--dry-run") == 0 and not dest.exists()
    assert invoke(tmp_path, monkeypatch, candidate, "--output", dest) == 0
    assert invoke(tmp_path, monkeypatch, candidate, "--output", dest) == 1
    assert invoke(tmp_path, monkeypatch, candidate, "--verify", dest) == 0
    receipt = json.loads((dest / "build-receipt.json").read_text())
    assert receipt["mode"] == "reviewed_subset" and len(receipt["files"]) == 66
    assert receipt["coverage"]["complete"] is False and receipt["coverage"]["missing_count"] == 1
    assert receipt["coverage"]["unresolved"] == [] and receipt["coverage"]["excluded_count"] == 1
    for path, meta in receipt["files"].items():
        data = (dest / path).read_text()
        assert digest(dest / path) == meta["sha256"]
        assert "unchecked" not in data and "retired" not in data
        assert json.loads(data)["revision"] == manifest["revision"]
    path = dest / "radio/literary.json"
    reader = lit.ReferenceIndex(path)
    video = catalog["videos"][REF]
    assert reader.resolve("unchecked", video) == (None, "unreviewed")
    reference, status = reader.resolve(REF, video)
    assert status == "matched"
    song = lit.attributed_title(video, reference)
    payload = f"StreamTitle='{song}';".encode()
    block = payload.ljust((len(payload) + 15) // 16 * 16, b"\x00")
    for profile in ("compact", "ascii", "unicode"):
        wire = icy_proxy.rewrite_metadata(block, profile, kids=False)
        assert wire[0] * 16 + 1 == len(wire)
        assert b"[cycle heard] Example Play" in wire and b"Fixture Pianist" in wire
        assert b"Variation 2" in wire
    path.rename(tmp_path / "withdrawn.json")
    assert reader.resolve(REF, video) == (None, "unreviewed")
    assert invoke(tmp_path, monkeypatch, candidate, "--verify", dest) == 1
    path.write_bytes(b"{}")
    assert invoke(tmp_path, monkeypatch, candidate, "--verify", dest) == 1


@pytest.mark.parametrize("case", ["empty", "extra", "unknown", "inactive", "held", "changed", "rights",
                                  "audio", "master", "version", "page", "catalog_hash", "batch_hash", "preview"])
def test_fail_closed_before_output(tmp_path, monkeypatch, candidate, case):
    catalog, batch, manifest = candidate
    video = catalog["videos"][REF]
    allowed = manifest["recordings"]
    if case == "empty":
        allowed.clear()
    elif case == "extra":
        allowed["unchecked"] = allowed[REF]
    elif case == "unknown":
        batch["results"][0].update(kind="unknown", evidence_status="unresolved")
    elif case == "inactive":
        video["tombstone"] = True
    elif case == "held":
        video["hold"] = "review"
    elif case == "changed":
        video["artist"] = "Different artist"
    elif case == "rights":
        video["licence"] = "CC BY"
    elif case == "audio":
        (tmp_path / video["src"]).write_bytes(b"replacement")
    elif case == "master":
        (tmp_path / "mastered").mkdir()
        (tmp_path / f"mastered/{REF}.ogg").write_bytes(b"master")
    elif case == "version":
        manifest["revision"] = "0" * 64
    elif case == "page":
        allowed[REF]["rights_source"] = "https://example.org/other"
    elif case == "catalog_hash":
        manifest["catalog_sha256"] = "0" * 64
        catalog["source_sha256"] = "0" * 64
    elif case == "batch_hash":
        manifest["batch_sha256"] = "0" * 64
    elif case == "preview":
        manifest["mode"] = "preview"
    dest = tmp_path / "new"
    assert invoke(tmp_path, monkeypatch, candidate, "--output", dest) == 1
    assert not dest.exists()


def test_approved_manifest_and_batch_are_consistent():
    base = ROOT / "data/radio-literary"
    name = "bach-bwv988-bernhard-01.json"
    manifest = stage.pinned(base / "releases" / name, "1aaa1ef65e9450e4e31d53d4a43dc6ac8f81c0e2eb0ff5de15ecb6c2e83c134d")
    batch = stage.pinned(base / "batches" / name, manifest["batch_sha256"])
    row, = batch["results"]
    lit.validate_reference(row)
    assert row["kind"] == "cycle_heard" and row["scope"] == "composition"
    assert set(row["recording_ids"]) == manifest["recordings"].keys() == batch["recording_identities"].keys()
    assert len(manifest["recordings"]) == 7
    with pytest.raises(ValueError, match="duplicate"):
        json.loads('{"id": 1, "id": 2}', object_pairs_hook=stage.unique)


def test_cumulative_subset_is_pinned_and_explicit(tmp_path, candidate):
    catalog, batch, manifest = candidate
    another = "gfixture002"
    video = catalog["videos"].pop("unchecked")
    video["src"] = f"library/{another}.ogg"
    catalog["videos"][another] = video
    sound = tmp_path / video["src"]
    sound.write_bytes(b"second recording")
    second = json.loads(json.dumps(batch))
    second["batch_id"] = "two"
    second["recording_identities"] = {another: lit.identity(another, video)}
    second["results"][0].update(group_id="w-1122334455667788", recording_ids=[another])
    manifest["recordings"][another] = {**manifest["recordings"][REF], "audio_sha256": digest(sound)}
    manifest["revision"] = compiler.compile_index(catalog, [batch, second])["revision"]
    cat = tmp_path / "catalog.json"
    compiler.write_json(cat, catalog)
    manifest["catalog_sha256"] = digest(cat)
    parts = tmp_path / "batches"
    parts.mkdir()
    compiler.write_json(parts / "one.json", batch)
    compiler.write_json(parts / "two.json", second)
    (parts / "draft.json").write_bytes(b"never include me")
    components = {"two": digest(parts / "two.json"), "one": digest(parts / "one.json")}

    def approve(names):
        manifest.update(components=names, batch_sha256=hashlib.sha256(lit.canonical(names)).hexdigest())

    approve(components)
    combined = stage.build(manifest, cat, parts, tmp_path)
    assert set(combined["records"]) == {REF, another}
    assert combined["revision"] == manifest["revision"]
    manifest["batch_sha256"] = "0" * 64
    with pytest.raises(ValueError, match="roster"):
        stage.build(manifest, cat, parts, tmp_path)
    approve({"one": components["one"]})
    with pytest.raises(ValueError, match="allowlist"):
        stage.build(manifest, cat, parts, tmp_path)
    approve({"../one": components["one"]})
    with pytest.raises(ValueError, match="batch name"):
        stage.build(manifest, cat, parts, tmp_path)
    approve(components)
    (parts / "two.json").write_bytes(b"{}")
    with pytest.raises(ValueError, match="SHA-256"):
        stage.build(manifest, cat, parts, tmp_path)
    compiler.write_json(parts / "two.json", batch)
    approve({**components, "two": digest(parts / "two.json")})
    with pytest.raises(ValueError, match="mismatched"):
        stage.build(manifest, cat, parts, tmp_path)
    with pytest.raises(ValueError, match="duplicate"):
        compiler.compile_subsets(catalog, [batch, batch], {REF})


@pytest.mark.parametrize("fault", ["none", "v1", "other_licence", "missing_credit", "wrong_credit",
                                   "wrong_artist", "score", "death", "url", "evidence", "source", "eu",
                                   "deed_ok", "deed_v2", "deed_no_source", "deed_approval",
                                   "deed_other", "deed_text", "deed_revision", "deed_no_canonical"])
def test_attributed_originals_have_their_own_profile(tmp_path, candidate, fault):
    catalog, batch, manifest = candidate
    video = catalog["videos"][REF]
    work = batch["results"][0]
    approval = manifest["recordings"][REF]
    url = "https://commons.wikimedia.org/wiki/File:Performance.ogg"
    credit = "CC BY-SA 4.0: Fixture Pianist"
    video.update(association=True, licence=stage.BY_SA_4, licence_url=stage.BY_SA_4_URL, max_writer_died=1750,
                 title_suffix="association · " + credit, page=url)
    approval.update(licence=stage.BY_SA_4, licence_url=stage.BY_SA_4_URL, credit=credit,
                    rights_source=url, last_writer_death=1750, arrangement="composer_original",
                    source_page_sha256="a" * 64)
    work["sources"][-1].update(url=url)
    work["sources"].append({**work["sources"][0], "kind": "institution", "url": stage.BY_SA_4_URL + "/"})
    manifest["schema_version"] = 1 if fault == "v1" else 2
    if fault.startswith("deed_"):
        manifest["schema_version"] = 2 if fault == "deed_v2" else 3
        video["artist"] = "Composer credit; Recording copyright Fixture Pianist"
        credit = stage.BY_SA_4 + ": " + video["artist"]
        video["title_suffix"] = "association · " + credit
        video["licence_url"] = stage.BY_SA_4_EN
        approval.update(credit=credit, licence_url=stage.BY_SA_4_EN, commons_revision="3421",
                        rights_text_sha256="c" * 64)
        if fault == "deed_no_canonical":
            work["sources"].pop()
        if fault != "deed_no_source":
            work["sources"].append({**work["sources"][0], "kind": "institution", "url": stage.BY_SA_4_EN})
        if fault == "deed_approval":
            approval["licence_url"] = stage.BY_SA_4_URL
        if fault == "deed_other":
            video["licence_url"] = approval["licence_url"] = stage.BY_SA_4_EN + "?other"
        if fault == "deed_text":
            approval.pop("rights_text_sha256")
        if fault == "deed_revision":
            approval["commons_revision"] = "0"
    if fault == "other_licence":
        video["licence"] = approval["licence"] = "CC BY-SA 3.0"
    elif fault == "missing_credit":
        video.pop("title_suffix")
    elif fault == "wrong_credit":
        approval["credit"] = "Another performer"
    elif fault == "wrong_artist":
        video["artist"] = "Another performer"
    elif fault == "score":
        approval["arrangement"] = "unknown"
    elif fault == "death":
        video["max_writer_died"] = approval["last_writer_death"] = 2005
    elif fault == "url":
        video["licence_url"] = "https://creativecommons.org/licenses/by/4.0"
    elif fault == "evidence":
        approval.pop("source_page_sha256")
    elif fault == "source":
        work["sources"].pop()
    elif fault == "eu":
        video["rights_scope"] = "eu"
    batch["recording_identities"][REF] = lit.identity(REF, video)
    manifest["revision"] = compiler.compile_subset(catalog, batch, {REF})["revision"]
    paths = tmp_path / "catalog.json", tmp_path / "batch.json"
    for path, data in zip(paths, [catalog, batch]):
        compiler.write_json(path, data)
        manifest[path.stem + "_sha256"] = digest(path)
    if fault not in ("none", "deed_ok"):
        with pytest.raises(ValueError, match="rights|attribution"):
            stage.build(manifest, *paths, tmp_path)
        return
    index = stage.build(manifest, *paths, tmp_path)
    assert index["coverage"]["unresolved"] == []
    title = lit.attributed_title(video, work)
    block = f"StreamTitle='{title}';".encode()
    for profile in ("compact", "ascii", "unicode"):
        assert credit.encode() in icy_proxy.rewrite_metadata(block, profile, kids=False)


@pytest.mark.parametrize("fault", [
    "none", "original_only", "legacy_profile", "territorial", "kids", "wrong_matrix", "missing_catalog_number",
    "placeholder_catalog_no", "placeholder_matrix", "placeholder_label", "placeholder_artist", "future_publication",
    "future_review", "missing_arrangement", "unlinked_evidence", "invalid_proof_digest",
    "no_snapshot_dir", "missing_snapshot", "changed_snapshot", "linked_snapshot", "original_bytes",
    "linked_original", "master_bytes", "master_selection", "linked_master",
])
def test_archival_recordings_pin_edition_rights_and_both_audio_files(tmp_path, monkeypatch, candidate, fault):
    catalog, batch, manifest = candidate
    video = catalog["videos"][REF]
    work = batch["results"][0]
    original = tmp_path / "library78" / f"{REF}.mp3"
    original.parent.mkdir()
    original.write_bytes(b"source transfer")
    master = tmp_path / "mastered" / f"{REF}.ogg"
    master.parent.mkdir()
    master.write_bytes(b"current playout master")
    selected = original if fault == "original_only" else master
    if selected == original:
        master.unlink()

    video.update(src=original.relative_to(tmp_path).as_posix(), licence=stage.PUBLIC_DOMAIN,
                 licence_url=stage.PUBLIC_DOMAIN_MARK, label="Fixture Records",
                 catalog_no="42-B", matrix="4103-1")
    evidence = {}
    snapshots = tmp_path / "evidence"
    snapshots.mkdir()
    for role in ("pressing", "publication", "composition", "arrangement", "regional_rights"):
        source = {"kind": "institution", "url": f"https://example.org/{role}", "title": role,
                  "claim": f"Fixture claim for {role}", "retrieved": "2026-12-19"}
        work["sources"].append(source)
        payload = f"Source snapshot for {source['url']}".encode()
        sha256 = hashlib.sha256(payload).hexdigest()
        (snapshots / sha256).write_bytes(payload)
        evidence[role] = {"url": source["url"], "sha256": sha256}
    approval = manifest["recordings"][REF]
    review = {"scope": "world", "artist": video["artist"], "label": video["label"], "catalog_no": video["catalog_no"],
              "matrix": video["matrix"], "first_publication_year": 1917, "reviewed_on": date.today().isoformat(),
              "regional_basis": "Fixture for worldwide clearance", "arrangement_basis": "Fixture for the reviewed arrangement",
              "selected_path": selected.relative_to(tmp_path).as_posix(), "original_sha256": digest(original),
              "evidence": evidence}
    approval.update(licence=stage.PUBLIC_DOMAIN, archive=review, audio_sha256=digest(selected))
    manifest["schema_version"] = 3 if fault == "legacy_profile" else 4
    if fault == "territorial":
        video["rights_scope"] = review["scope"] = "eu"
    elif fault == "kids":
        video["kids_display"] = {"title": "For children"}
    elif fault == "wrong_matrix":
        review["matrix"] = "4103-2"
    elif fault == "missing_catalog_number":
        video.pop("catalog_no")
    elif fault.startswith("placeholder_"):
        field = fault.removeprefix("placeholder_")
        video[field] = review[field] = "None listed"
    elif fault == "future_publication":
        review["first_publication_year"] = date.today().year + 1
    elif fault == "future_review":
        review["reviewed_on"] = (date.today() + timedelta(days=1)).isoformat()
    elif fault == "missing_arrangement":
        review.pop("arrangement_basis")
    elif fault == "unlinked_evidence":
        evidence["publication"]["url"] = "https://example.org/other"
    elif fault == "invalid_proof_digest":
        evidence["pressing"]["sha256"] = "unknown"
    elif fault == "missing_snapshot":
        (snapshots / evidence["pressing"]["sha256"]).unlink()
    elif fault == "changed_snapshot":
        (snapshots / evidence["pressing"]["sha256"]).write_bytes(b"changed proof")
    elif fault in {"linked_snapshot", "linked_original"}:
        path = snapshots / evidence["pressing"]["sha256"] if fault == "linked_snapshot" else original
        target = tmp_path / "external-proof"
        path.rename(target)
        path.symlink_to(target)
    elif fault == "original_bytes":
        original.write_bytes(b"new source transfer")
    elif fault == "master_bytes":
        master.write_bytes(b"new playout master")
    elif fault == "master_selection":
        review["selected_path"] = original.relative_to(tmp_path).as_posix()
    elif fault == "linked_master":
        raw = master.read_bytes()
        master.unlink()
        target = tmp_path / "elsewhere.ogg"
        target.write_bytes(raw)
        master.symlink_to(target)

    batch["recording_identities"][REF] = lit.identity(REF, video)
    manifest["revision"] = compiler.compile_subset(catalog, batch, {REF})["revision"]
    dest = tmp_path / "archive-stage"
    evidence_args = [] if fault == "no_snapshot_dir" else ["--archive-evidence", snapshots]
    if fault in {"none", "original_only"}:
        assert invoke(tmp_path, monkeypatch, candidate, *evidence_args, "--output", dest) == 0
        assert invoke(tmp_path, monkeypatch, candidate, *evidence_args, "--verify", dest) == 0
        result = json.loads((dest / "radio/literary.json").read_text())
        assert set(result["records"]) == {REF}
    else:
        assert invoke(tmp_path, monkeypatch, candidate, *evidence_args, "--output", dest) == 1
        assert not dest.exists()
