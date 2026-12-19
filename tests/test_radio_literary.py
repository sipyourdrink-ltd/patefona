"""Coverage, provenance and receiver contracts for reviewed literary metadata."""
import copy
import importlib.util
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("compile_radio_literary", ROOT / "tools/compile_radio_literary.py")
compiler = importlib.util.module_from_spec(spec)
spec.loader.exec_module(compiler)
lit = compiler.literary
spec = importlib.util.spec_from_file_location("literary_playout", ROOT / "app/radio/playout.py")
playout = importlib.util.module_from_spec(spec)
spec.loader.exec_module(playout)
spec = importlib.util.spec_from_file_location("literary_receiver", ROOT / "app/deploy/receiver_text.py")
receiver = importlib.util.module_from_spec(spec)
spec.loader.exec_module(receiver)


@pytest.fixture
def source():
    row = json.loads((ROOT / "tests/fixtures/literary-reference.json").read_text())
    video = {"title": "Example performer - Example aria.ogg", "music": "Example aria", "writers": "Example composer",
             "page": "https://example.org/fixture-record", "artist": "Example performer", "work_year": 1920,
             "playable": True, "association": True, "rights_scope": "world",
             "title_suffix": "ассоциация / association · CC BY-SA 4.0: Example performer"}
    return row, {"videos": {"gfixture001": video}, "scenes": []}


def batch(row, catalog):
    return {"schema_version": 1, "batch_id": "fixture", "results": [row],
            "recording_identities": {ref: lit.identity(ref, catalog["videos"][ref])
                                     for ref in row["recording_ids"] if ref in catalog["videos"]}}


def test_every_playable_record_needs_a_resolved_specific_reference(source):
    row, catalog = source
    before = copy.deepcopy(catalog)
    index = compiler.compile_index(catalog, [batch(row, catalog)])
    assert index["coverage"]["complete"] is True
    assert index["coverage"]["playable_tombstones"] == []
    assert catalog == before
    catalog["videos"]["new-recording"] = dict(catalog["videos"]["gfixture001"])
    with pytest.raises(ValueError, match="1 missing"):
        compiler.compile_index(catalog, [batch(row, catalog)])
    partial = compiler.compile_index(catalog, [batch(row, catalog)], allow_incomplete=True)
    assert partial["coverage"]["missing"] == ["new-recording"]
    row.update(kind="unknown", evidence_status="unresolved")
    with pytest.raises(ValueError, match="1 unresolved"):
        compiler.compile_index(catalog, [batch(row, catalog)])


def test_coverage_uses_both_adult_mounts_and_rechecks_reinstatements(source, tmp_path):
    row, catalog = source
    videos = catalog["videos"]
    for ref, flags in {
        "withdrawn": {"tombstone": True},
        "held": {"hold": "pending"},
        "restricted": {"rights_scope": "review"},
        "europe": {"rights_scope": "eu"},
        "inactive": {"playable": False},
    }.items():
        videos[ref] = {**videos["gfixture001"], **flags}
    before = copy.deepcopy(catalog)
    approved = batch(row, catalog)
    with pytest.raises(ValueError, match="1 missing.*europe"):
        compiler.compile_index(catalog, [approved])
    row["recording_ids"].append("europe")
    approved = batch(row, catalog)
    index = compiler.compile_index(catalog, [approved])
    eligible = {ref for ref in videos if any(playout.music_denial(ref, catalog, region) is None
                                              for region in ("eu", "world"))}
    assert set(index["records"]) == eligible == {"gfixture001", "europe"}
    coverage = index["coverage"]
    assert coverage["playable"] == coverage["covered_playable"] == 2
    assert coverage["flagged_playable"] == 5
    assert coverage["playable_tombstones"] == ["withdrawn"]
    assert coverage["excluded"] == {"withdrawn": "tombstone", "held": "hold", "restricted": "unreviewed_rights"}
    assert coverage["complete"] and before == catalog
    receipt = compiler.write_outputs(index, tmp_path)
    assert receipt["coverage"]["excluded"] == coverage["excluded"]
    assert "withdrawn" not in (tmp_path / "site/data/literary/index.json").read_text()
    for ref, change in (("withdrawn", {"tombstone": False}), ("held", {"hold": False}),
                        ("restricted", {"rights_scope": "eu"}), ("inactive", {"playable": True})):
        restored = copy.deepcopy(catalog)
        restored["videos"][ref].update(change)
        with pytest.raises(ValueError, match="1 missing.*" + ref):
            compiler.compile_index(restored, [approved])


def test_approved_then_withdrawn_rows_are_checked_but_not_published(source, tmp_path):
    row, catalog = source
    videos = catalog["videos"]
    videos["former"] = {**videos["gfixture001"], "title": "Former.ogg"}
    earlier = {**row, "group_id": "w-1111111111111111", "recording_ids": ["former"]}
    initial = batch(row, catalog)
    historical = {**batch(earlier, catalog), "batch_id": "older"}
    videos["former"]["tombstone"] = True
    index = compiler.compile_index(catalog, [initial, historical])
    assert set(index["records"]) == {"gfixture001"}
    assert set(index["works"]) == {row["group_id"]}
    compiler.write_outputs(index, tmp_path)
    assert all('"former"' not in path.read_text() for path in (tmp_path / "site").rglob("*.json"))
    videos["former"]["matrix"] = "changed"
    with pytest.raises(ValueError, match="identity changed"):
        compiler.compile_index(catalog, [initial, historical])


def test_empty_eligibility_cannot_be_released(source):
    row, catalog = source
    catalog["videos"]["gfixture001"].pop("rights_scope")
    with pytest.raises(ValueError, match="no eligible"):
        compiler.compile_index(catalog, [batch(row, catalog)])


def test_recording_identity_is_exact_but_flags_do_not_change_the_reference(source, tmp_path):
    row, catalog = source
    index = compiler.compile_index(catalog, [batch(row, catalog)])
    path = tmp_path / "literary.json"
    compiler.write_json(path, index)
    reader = lit.ReferenceIndex(path)
    recording = catalog["videos"]["gfixture001"]
    reference, status = reader.resolve("gfixture001", recording)
    assert status == "matched" and reference["book_title_en"] == "Example Play"
    assert reader.resolve("other-id", recording) == (None, "unreviewed")
    for field in lit.IDENTITY_FIELDS:
        changed = {**recording, field: "A different identity"}
        assert reader.resolve("gfixture001", changed) == (None, "identity_changed")
    assert reader.resolve("gfixture001", {**recording, "playable": False, "tombstone": False})[1] == "matched"


def test_rebuilding_cannot_approve_a_changed_identity_with_an_old_review(source):
    row, catalog = source
    approved = copy.deepcopy(batch(row, catalog))
    for field in lit.IDENTITY_FIELDS:
        changed = copy.deepcopy(catalog)
        changed["videos"]["gfixture001"][field] = "A different identity"
        for preview in (False, True):
            with pytest.raises(ValueError, match="reviewed recording identity changed"):
                compiler.compile_index(changed, [approved], allow_incomplete=preview)
    # A reviewer must explicitly approve both the changed recording identity and
    # its connection. Compilation itself never renews the previous approval.
    reviewed_again = copy.deepcopy(approved)
    reviewed_again["results"][0]["book_title_en"] = "Newly reviewed source"
    reviewed_again["recording_identities"]["gfixture001"] = lit.identity("gfixture001", changed["videos"]["gfixture001"])
    rebuilt = compiler.compile_index(changed, [reviewed_again])
    assert rebuilt["works"][row["group_id"]]["book_title_en"] == "Newly reviewed source"
    del approved["recording_identities"]
    with pytest.raises(ValueError, match="lacks reviewed recording identities"):
        compiler.compile_index(catalog, [approved])


def test_bad_replacement_keeps_last_good_data_and_valid_replacement_reloads(source, tmp_path):
    row, catalog = source
    path = tmp_path / "literary.json"
    compiler.write_json(path, compiler.compile_index(catalog, [batch(row, catalog)]))
    reader = lit.ReferenceIndex(path)
    recording = catalog["videos"]["gfixture001"]
    first, _ = reader.resolve("gfixture001", recording)
    path.write_text("{bad replacement")
    assert reader.resolve("gfixture001", recording)[0] == first
    row["book_title_en"] = "Corrected Example Play"
    compiler.write_json(path, compiler.compile_index(catalog, [batch(row, catalog)]))
    assert reader.resolve("gfixture001", recording)[0]["book_title_en"] == "Corrected Example Play"


def test_strength_cannot_be_upgraded_by_status_or_duplicate_assignment(source):
    row, catalog = source
    row.update(kind="editorial_theme", scope="editorial")
    with pytest.raises(ValueError, match="strength/status"):
        compiler.compile_index(catalog, [batch(row, catalog)])
    row["evidence_status"] = "editorial"
    assert compiler.compile_index(catalog, [batch(row, catalog)])["coverage"]["complete"]
    other = copy.deepcopy(row)
    other["group_id"] = "w-fedcba9876543210"
    with pytest.raises(ValueError, match="assigned twice"):
        compiler.compile_index(catalog, [{**batch(row, catalog), "results": [row, other]}])


def test_source_and_recording_evidence_cannot_be_silently_substituted(source):
    row, catalog = source
    row["sources"][0]["url"] = "javascript:alert(1)"
    with pytest.raises(ValueError, match="HTTPS"):
        compiler.compile_index(catalog, [batch(row, catalog)])
    row["sources"][0]["url"] = "https://example.org/fixture-play"
    row["recording_ids"] = ["nonexistent-recording"]
    with pytest.raises(ValueError, match="unknown recording"):
        compiler.compile_index(catalog, [batch(row, catalog)])


def test_generated_site_shard_and_runtime_share_one_revision(source, tmp_path):
    row, catalog = source
    index = compiler.compile_index(catalog, [batch(row, catalog)])
    receipt = compiler.write_outputs(index, tmp_path)
    assert len(receipt["files"]) == 66  # one runtime, one summary, 64 on-demand shards
    summary = json.loads((tmp_path / "site/data/literary/index.json").read_text())
    shard = json.loads((tmp_path / f"site/data/literary/{lit.shard('gfixture001')}.json").read_text())
    assert summary["records"]["gfixture001"] == row["group_id"]
    assert shard["revision"] == index["revision"] == summary["revision"]
    assert shard["records"]["gfixture001"]["editorial_en"] == row["editorial_en"]
    assert lit.shard("gfixture001") == "16"  # shared browser/server fixture vector


def test_book_and_degree_reach_ascii_receiver_without_losing_required_credit(source):
    row, catalog = source
    recording = catalog["videos"]["gfixture001"]
    title = playout.title_of({"k": "music", "ref": "gfixture001"}, catalog, row)
    assert title == "Example performer - Example aria · [adaptation] Example Play · credits / attribution · CC BY-SA 4.0: Example performer"
    rendered = receiver.format_title(title, "ascii")
    assert rendered == "[adaptation] Example Play | Example performer - Example aria | CC BY-SA 4.0: Example performer"
    recording["title"] = "🎵" * 1200 + ".ogg"
    title = lit.attributed_title(recording, row)
    assert len(f"StreamTitle='{title}';".encode()) <= 4080
    compact = receiver.format_title(title, "compact")
    assert compact.startswith("[adaptation] Example Play | ")
    assert compact.endswith(" | CC BY-SA 4.0: Example performer")


def test_kids_and_interstitials_never_resolve_adult_books(source, monkeypatch):
    _, catalog = source
    class RefuseLookup:
        def resolve(self, *args):
            raise AssertionError("adult index used for a child or ident")
    monkeypatch.setattr(playout, "LITERARY", RefuseLookup())
    assert playout.literary_of({"k": "music", "ref": "gfixture001"}, {**catalog, "station_mode": "kids"}) == (None, None)
    assert playout.literary_of({"k": "jingle"}, catalog) == (None, None)
    assert playout.literary_of({"k": "lost"}, catalog) == (None, None)


def test_a_new_or_changed_recording_exposes_its_unverified_degree_on_receivers(source):
    _, catalog = source
    catalog["scenes"] = [{"vid": "gfixture001", "book": "A previously associated book"}]
    title = playout.title_of({"k": "music", "ref": "gfixture001"}, catalog, None, "identity_changed")
    rendered = receiver.format_title(title, "compact")
    assert rendered.startswith("[unverified] Reference pending | ")
    assert "previously associated" not in rendered
    assert rendered.endswith(" | CC BY-SA 4.0: Example performer")


@pytest.mark.parametrize("kind", ["work_heard", "comparison", "same_recording"])
def test_degree_reaches_the_receiver_without_upgrading_the_composition(source, kind):
    row, catalog = source
    row["kind"] = kind
    if kind == "same_recording":
        with pytest.raises(ValueError, match="recording evidence"):
            lit.validate_reference(row)
        row["scope"] = "recording"
        with pytest.raises(ValueError, match="primary and catalog"):
            lit.validate_reference(row)
        row["sources"].append({**row["sources"][0], "kind": "catalog", "url": "https://example.org/record"})
    index = compiler.compile_index(catalog, [batch(row, catalog)])
    work = index["works"][row["group_id"]]
    title = lit.attributed_title(catalog["videos"]["gfixture001"], work)
    assert receiver.format_title(title, "compact").startswith("[" + lit.LABELS[kind] + "]")
    assert "CC BY-SA 4.0" in receiver.format_title(title, "compact")


def test_removed_index_retracts_the_previously_loaded_reference(source, tmp_path):
    row, catalog = source
    path = tmp_path / "literary.json"
    compiler.write_json(path, compiler.compile_index(catalog, [batch(row, catalog)]))
    reader = lit.ReferenceIndex(path)
    recording = catalog["videos"]["gfixture001"]
    assert reader.resolve("gfixture001", recording)[1] == "matched"
    path.unlink()
    assert reader.resolve("gfixture001", recording) == (None, "unreviewed")


def test_search_credit_tracks_the_public_music_and_composer(source):
    row, catalog = source
    video = catalog["videos"]["gfixture001"]
    for music in ("Example aria", None):
        video["music"] = music
        idx = compiler.compile_index(catalog, [batch(row, catalog)])
        assert idx["records"]["gfixture001"]["credit"][-2:] == [
            music or Path(video["title"]).stem, video["writers"]]


@pytest.mark.parametrize("status", ["unreviewed", "identity_changed"])
def test_oversized_attribution_cannot_restore_a_previous_book(source, status):
    _, catalog = source
    catalog["scenes"] = [{"vid": "gfixture001", "book": "A previously associated book"}]
    credit = "CC BY-SA 4.0: " + "Musician " * 110 + "Ensemble"
    catalog["videos"]["gfixture001"]["title_suffix"] = "ассоциация / association · " + credit
    title = playout.title_of({"k": "music", "ref": "gfixture001"}, catalog, None, status)
    assert "previously associated" not in title
    assert title.endswith(credit)
    assert len(title.encode()) <= 4064
    assert receiver.format_title(title, "compact").endswith(credit)
