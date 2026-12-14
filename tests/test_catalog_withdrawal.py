"""An editorial withdrawal survives successful embed probes and catalog rebuilds."""
import json
import sys
from pathlib import Path

import pytest

from app.catalog import build_catalog


WITHDRAWN = "IlSKZAXVtsE"
OTHER = "IlSKZAXVtsF"


@pytest.mark.parametrize("from_extra", [False, True])
def test_rebuild_preserves_archive_but_withdraws_only_one_recording(tmp_path, monkeypatch, from_extra):
    monkeypatch.setattr(build_catalog, "APP", tmp_path)
    out = tmp_path / "data/catalog.json"
    monkeypatch.setattr(sys, "argv", ["build_catalog", "--src", str(tmp_path), "--out", str(out), "--no-covers"])
    catalog = tmp_path / "catalog"
    catalog.mkdir()
    (tmp_path / "soundtracks.json").write_text("[[]]")
    (tmp_path / "launch_state.json").write_text("{}")
    ids = f"{WITHDRAWN},{OTHER}"
    (tmp_path / "playlists_src.py").write_text(f"OST = [(1, 'test', '', 2, '', '{ids}')]\nMIX = []\n")
    video = {"embeddable": True, "duration": "PT12S"}
    meta = {OTHER: video}
    if from_extra:
        extra = {"videos": {WITHDRAWN: {"embeddable": True, "playable": True, "dur": 12}},
                 "scenes": [], "playlists": []}
        (catalog / "extra.json").write_text(json.dumps(extra))
    else:
        meta[WITHDRAWN] = video
    (tmp_path / "video_meta.json").write_text(json.dumps(meta))
    (catalog / "embed_probe.json").write_text(json.dumps({WITHDRAWN: {"ok": True}}))

    build_catalog.main()
    result = out.read_bytes()
    data = json.loads(result)
    assert data["videos"][WITHDRAWN]["embeddable"] is True
    assert data["videos"][WITHDRAWN]["playable"] is False
    assert data["videos"][OTHER]["playable"] is True
    assert data["playlists"][0]["ids"] == [WITHDRAWN, OTHER]
    build_catalog.main()
    assert out.read_bytes() == result

    monkeypatch.setattr(build_catalog, "WITHDRAWN_VIDEO_IDS", frozenset())
    build_catalog.main()
    before = json.loads(out.read_bytes())
    assert before["videos"][WITHDRAWN]["playable"] is True
    assert data["inputs_sha256"] != before["inputs_sha256"]


def test_unaffected_catalog_keeps_its_input_identity():
    videos = {OTHER: {"playable": True}}
    assert build_catalog.apply_withdrawals(videos, "abc") == "abc"
    assert videos == {OTHER: {"playable": True}}


def test_published_catalog_withdraws_recording_without_dropping_scene():
    catalog = json.loads((Path(__file__).resolve().parents[1] / "public/data/catalog.json").read_bytes())
    assert catalog["videos"][WITHDRAWN]["playable"] is False
    assert any(scene.get("vid") == WITHDRAWN for scene in catalog["scenes"])
