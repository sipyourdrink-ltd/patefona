"""TV availability is a live overlay on the published literary clock."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path

import pytest

import mcp_server

DATA = Path(__file__).resolve().parents[2] / "public/data"
WITHDRAWN = "IlSKZAXVtsE"


def now(ts):
    def feeds(url):
        if "tv/now.json" in url:
            return {"id": "film", "title": "Independent film", "duration": 300}
        return {"title": "Independent radio", "scope": "eu"}

    return mcp_server.tool_now_playing({}, fetcher=feeds, now_ts=ts)


def schedule(ts):
    return mcp_server.tool_get_schedule({"hours": 1}, now_ts=ts)["upcoming"]


def utc(ts):
    return datetime.fromtimestamp(ts, timezone.utc).isoformat()


@pytest.mark.parametrize("day", [14, 15, 17, 19, 21, 22, 25])
def test_withdrawn_music_is_not_live_or_upcoming(monkeypatch, day):
    monkeypatch.setattr(mcp_server, "STORE", mcp_server.ArchiveStore(DATA.parent))
    items = json.loads((DATA / f"schedule/2026-12-{day}.json").read_bytes())["items"]
    slot = next(item for item in items if item["ref"] == WITHDRAWN)
    following = next(item for item in items if item["t"] > slot["t"] and item["k"] == "music")
    start = slot["t"]
    clock = now(start + 1)["literaryClock"]
    assert clock["slotKind"] == "unavailable"
    assert clock["programId"] == slot["p"]
    assert clock["remainingSeconds"] == slot["d"] - 1
    assert clock["music"] is clock["quote"] is clock["book"] is None
    assert clock["nextMusicStartsAtUtc"] == utc(following["t"])
    assert all(row["startsAtUtc"] != utc(start) for row in schedule(start - 1))
    next_music = next(row for row in schedule(start + 1) if row["kind"] == "music")
    assert next_music["startsAtUtc"] == utc(following["t"])
    assert now(following["t"] - 1)["literaryClock"]["slotKind"] != "music"
    resumed = now(following["t"])["literaryClock"]
    assert resumed["slotKind"] == "music"
    assert resumed["music"] == next_music["music"]
    assert resumed["remainingSeconds"] == following["d"]


def test_cached_store_observes_atomic_replacement_and_retains_archive(tmp_path, monkeypatch):
    root = tmp_path / "data"
    (root / "schedule").mkdir(parents=True)
    path = root / "catalog.json"
    catalog = {
        "inputs_sha256": "unchanged",
        "videos": {"a": {"playable": True}, "b": {"embeddable": False}, "8HLUpWIW860": {"playable": True}},
        "scenes": [{"id": 1, "vid": "a", "music": "Archived music"}],
    }
    path.write_text(json.dumps(catalog) + " ")
    day = {"date": "2026-01-01", "start": 0, "end": 120}
    (root / "schedule/index.json").write_text(json.dumps({"days": [day]}))
    items = [
        {"t": 0, "d": 5, "k": "jingle"},
        {"t": 5, "d": 55, "k": "music", "ref": "a", "s": 1},
        {"t": 60, "d": 30, "k": "music", "ref": "b", "s": 1},
        {"t": 90, "d": 15, "k": "music", "ref": "missing", "s": 1},
        {"t": 105, "d": 15, "k": "music", "ref": "8HLUpWIW860", "s": 1},
    ]
    (root / "schedule/2026-01-01.json").write_text(json.dumps(dict(day, items=items)))
    monkeypatch.setattr(mcp_server, "STORE", mcp_server.ArchiveStore(tmp_path))
    before = now(10)
    assert before["literaryClock"]["music"] == "Archived music"
    assert schedule(0)[0]["music"] == "Archived music"
    archive = mcp_server.tool_search_archive({"query": "Archived"})
    assert archive["scenes"][0]["youtubeId"] == "a"

    # An atomic editorial correction can keep the digest, size and mtime.
    catalog["videos"]["a"]["playable"] = False
    new = root / "new.json"
    new.write_text(json.dumps(catalog))
    assert new.stat().st_size == path.stat().st_size
    os.utime(new, ns=(path.stat().st_atime_ns, path.stat().st_mtime_ns))
    new.replace(path)
    assert schedule(0) == []
    assert now(1)["literaryClock"]["music"] is None
    after = now(10)
    assert after["literaryClock"]["slotKind"] == "unavailable"
    assert after["literaryClock"]["nextMusicStartsAtUtc"] is None
    assert after["radioI"] == before["radioI"]
    assert after["tv1948AndRadioII"] == before["tv1948AndRadioII"]
    assert mcp_server.tool_search_archive({"query": "Archived"}) == archive
