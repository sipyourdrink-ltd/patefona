"""Radio evidence must retain its degree and regional/recording identity in MCP."""
import copy
import time
import json
from pathlib import Path

import mcp_server

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = json.loads((ROOT / "tests/fixtures/literary-reference.json").read_text())


def test_now_playing_exposes_book_evidence_without_borrowing_a_quote():
    reference = {**FIXTURE, "recording_id": "gfixture001", "revision": "a" * 64}
    feeds = {"https://patefona.com/nowplaying-eu.json": {
        "t": time.time(), "d": 180, "k": "music", "title": "Example aria · [adaptation] Example Play", "ref": "gfixture001", "scope": "eu",
        "literary_status": "matched", "literary": reference}}
    radio = mcp_server.tool_now_playing({}, fetcher=feeds.get)["radioI"]
    assert radio["book"] == "Example Play"
    assert radio["grade"] == "adaptation"
    assert radio["quote"] is None
    assert radio["literaryReference"]["editorialNote"]["ru"] == FIXTURE["editorial_ru"]
    assert radio["literaryReference"]["basis"]["en"] == FIXTURE["basis_en"]
    assert radio["literaryReference"]["sources"][0]["url"] == FIXTURE["sources"][0]["url"]


def test_changed_or_wrong_recording_never_keeps_an_old_literary_link():
    now = {"title": "Changed record · Old Book", "ref": "gfixture001", "scope": "eu",
           "literary_status": "identity_changed", "literary": {**FIXTURE, "recording_id": "gfixture001"}}
    for changed in (now, {**now, "literary_status": "matched", "literary": {**now["literary"], "recording_id": "other"}}):
        radio = mcp_server.tool_now_playing({}, fetcher={"https://patefona.com/nowplaying-eu.json": changed}.get)["radioI"]
        assert radio["book"] is None and radio["grade"] == "unknown"
        assert "literaryReference" not in radio


def test_wrong_region_and_unsupported_strength_cannot_supply_evidence():
    reference = {**FIXTURE, "recording_id": "gfixture001"}
    now = {"title": "EU record", "ref": "gfixture001", "scope": "eu", "literary_status": "matched", "literary": reference}
    feeds = {"https://patefona.com/nowplaying-world.json": now}
    radio = mcp_server.tool_now_playing({"region": "world"}, fetcher=feeds.get)["radioI"]
    assert "literaryReference" not in radio and radio["book"] is None
    forged = copy.deepcopy(now)
    forged["literary"]["kind"] = "editorial_theme"
    assert mcp_server._radio_literary_reference(forged) is None


def test_legacy_and_icecast_fallbacks_never_borrow_a_book_or_quote(monkeypatch):
    title = "Example performer - Example aria"
    credit = {"id": "gfixture001", "music": title, "book": "Old unrelated book", "scene": 7}
    monkeypatch.setattr(mcp_server.STORE, "ensure", lambda: None)
    monkeypatch.setattr(mcp_server.STORE, "schedule_at", lambda _: (None, []))
    monkeypatch.setattr(mcp_server.STORE, "credits", [credit])
    monkeypatch.setattr(mcp_server.STORE, "credit_by_norm", {mcp_server.STORE.norm_rec(title): credit})
    monkeypatch.setattr(mcp_server.STORE, "scene_by_id", {7: {"chapter": "Old chapter", "scene": "An unrelated scene"}})
    raw_title = title + " · [adaptation] A book named in the wire title"
    for primary in (None, {"title": raw_title, "ref": "gfixture001", "scope": "eu"}):
        feeds = {"https://patefona.com/status-json.xsl": {"icestats": {"source": {
            "title": raw_title, "listenurl": "/radio-eu.mp3"}}}}
        if primary:
            feeds["https://patefona.com/nowplaying-eu.json"] = primary
        radio = mcp_server.tool_now_playing({}, fetcher=feeds.get)["radioI"]
        assert radio["rawTitle"] == raw_title
        assert radio["book"] is None and radio["chapter"] is None and radio["quote"] is None
        assert radio["grade"] == "unknown" and radio["literaryStatus"] == "unreviewed"
        assert "literaryReference" not in radio


def test_unscoped_replacement_and_interstitial_cannot_supply_evidence():
    wire = {**FIXTURE, "kind": "work_heard", "recording_id": "gfixture001", "revision": "b" * 64}
    now = {"t": time.time(), "d": 180, "k": "music", "ref": "gfixture001", "scope": "world", "literary_status": "matched", "literary": wire}
    assert mcp_server._radio_literary_reference(now)["kind"] == "work_heard"
    cycle = {**wire, "kind": "cycle_heard"}
    assert mcp_server._radio_literary_reference({**now, "literary": cycle})["kind"] == "cycle_heard"
    assert mcp_server._radio_literary_reference({**now, "literary": {**cycle, "scope": "recording"}}) is None
    for patch in ({"t": time.time() - 191}, {"t": None}, {"t": time.time() + 60}, {"k": "ident"}, {"k": None}, {"scope": None}, {"scope": "kids"}, {"replacement_reason": "hold"},
                  {"literary": {**wire, "kind": "same_recording"}}, {"literary": {**wire, "revision": "bad"}}):
        assert mcp_server._radio_literary_reference({**now, **patch}) is None


def test_search_uses_only_the_index_for_the_matching_pressing(tmp_path, monkeypatch):
    store = mcp_server.STORE
    monkeypatch.setattr(store, "ensure", lambda: None)
    monkeypatch.setattr(store, "site_dir", tmp_path)
    credit = {"id": "gfixture001", "file": "aria.mp3", "music": "Aria", "composer": "Writer", "matrix": "B", "book": "Old Book", "scene": 7}
    monkeypatch.setattr(store, "credits", [credit])
    directory = tmp_path / "data/literary"
    directory.mkdir(parents=True)
    (directory / "index.json").write_text(json.dumps({
        "schema_version": 1, "revision": "a" * 64,
        "credits": {"gfixture001": ["aria.mp3", None, None, None, None, None, "B", "Aria", "Writer"]},
        "records": {"gfixture001": FIXTURE["group_id"]}, "works": {FIXTURE["group_id"]: FIXTURE},
    }))
    search = lambda q: mcp_server.tool_search_archive({"query": q})["radioRecordings"]
    assert search("Example Play")[0]["grade"] == "adaptation"
    assert not search("Old Book")
    for field in ("music", "composer"):
        before = credit[field]
        credit[field] = "Changed"
        assert not search("Example Play")
        credit[field] = before
    credit["matrix"] = "C"
    assert not search("Example Play")
    assert search("aria")[0]["book"] is None


def test_expired_book_cannot_reappear_in_the_raw_title():
    old = "Example aria · [adaptation] Example Play"
    source = {"title": old, "listenurl": "/radio-eu.mp3"}
    feeds = {"https://patefona.com/nowplaying-eu.json": {"t": 100, "d": 10, "title": old, "scope": "eu"},
             "https://patefona.com/status-json.xsl": {"icestats": {"source": source}}}
    assert mcp_server.tool_now_playing({}, fetcher=feeds.get, now_ts=121)["radioI"]["rawTitle"] is None
    source["title"] = "Next recording"
    assert mcp_server.tool_now_playing({}, fetcher=feeds.get, now_ts=121)["radioI"]["rawTitle"] == "Next recording"


def test_start_only_legacy_title_expires_without_book():
    for age, expected in [(5, "Legacy"), (31, None)]:
        now = {"title": "Legacy", "t": time.time() - age, "scope": "eu"}
        radio = mcp_server.tool_now_playing({}, fetcher={"https://patefona.com/nowplaying-eu.json": now}.get)["radioI"]
        assert radio["rawTitle"] == expected and radio["book"] is None


def test_mixer_keeps_current_credits_instead_of_the_legacy_artist_fixup(tmp_path):
    credit = {"id": "c6578d3e4cd", "artist": "Rosa Ponselle (soprano), with orchestra",
              "music": "Giacomo Puccini — Madama Butterfly: Un bel dì vedremo",
              "work_year": 1919, "licence_url": ""}
    (tmp_path / "data").mkdir()
    (tmp_path / "data/radio-credits.json").write_text(json.dumps({"credits": [credit]}))
    store = mcp_server.ArchiveStore(site_dir=tmp_path)
    store.ensure()
    assert store.credits == [credit]
