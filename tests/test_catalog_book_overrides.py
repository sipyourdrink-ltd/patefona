"""Reviewed book titles survive rebuilds without upgrading evidence or reviving recordings."""
import copy
import json
import re
import sys
from pathlib import Path

import pytest

from app.catalog import build_catalog


ROOT = Path(__file__).resolve().parents[1]
REVIEWED = json.loads((ROOT / "app/catalog/book_overrides.json").read_text())
OVERRIDES = REVIEWED["overrides"]


def source_scene(item):
    return {"id": item["id"], "author": item["from_author"], "book": item.get("from_book", ""), "scene": item["scene"],
            "grade": "association", "music": "unchanged music", "vid": None, "lost": True,
            "hold": True, "tombstone": True, "year": None, "chapter": "unchanged chapter",
            "en": {"scene": "unchanged scene", "music": "unchanged music",
                   **({"book": item["from_book_en"]} if "from_book_en" in item else {})}}


def test_all_reviewed_repairs_change_only_display_fields_and_are_idempotent():
    scenes = [source_scene(item) for item in OVERRIDES]
    # An unreviewed id with identical prose must not inherit an override.
    scenes.append(source_scene(OVERRIDES[0]) | {"id": 999999})
    original = copy.deepcopy(scenes)
    digest = build_catalog.apply_book_overrides(scenes, OVERRIDES, "source-digest")
    assert digest != "source-digest"
    assert scenes[-1] == original[-1]
    for old, new, item in zip(original, scenes, OVERRIDES):
        assert new == old | {"author": item["author"], "book": item["book"],
                             "en": old["en"] | {"book": item["book_en"]}}
    repaired = copy.deepcopy(scenes)
    assert build_catalog.apply_book_overrides(scenes, OVERRIDES, digest) == digest
    assert scenes == repaired


@pytest.mark.parametrize("field,value", [("scene", "different scene"), ("author", "different author"),
                                         ("book", "a later reviewed book"), ("en", {"book": "a later translation"})])
def test_changed_preimage_fails_before_any_mutation(field, value):
    scenes = [source_scene(item) for item in OVERRIDES[:2]]
    scenes[1][field] = value
    original = copy.deepcopy(scenes)
    with pytest.raises(ValueError, match="preimage changed"):
        build_catalog.apply_book_overrides(scenes, OVERRIDES, "source-digest")
    assert scenes == original


def test_duplicate_ids_are_rejected():
    scene = source_scene(OVERRIDES[0])
    with pytest.raises(ValueError, match="duplicate scene id"):
        build_catalog.apply_book_overrides([scene, copy.deepcopy(scene)], OVERRIDES, "source-digest")
    with pytest.raises(ValueError, match="Duplicate reviewed"):
        build_catalog.apply_book_overrides([scene], [OVERRIDES[0], OVERRIDES[0]], "source-digest")


@pytest.mark.parametrize("old_title", [None, "", "A newer reviewed title"])
def test_translation_repair_requires_the_exact_reviewed_english_preimage(old_title):
    item = next(row for row in OVERRIDES if row["id"] == 1292)
    scene = source_scene(item)
    scene["en"]["book"] = old_title
    original = copy.deepcopy(scene)
    with pytest.raises(ValueError, match="preimage changed"):
        build_catalog.apply_book_overrides([scene], OVERRIDES, "source-digest")
    assert scene == original


@pytest.mark.parametrize("from_extra", [False, True])
@pytest.mark.parametrize("scene_id", [132, 1292, 1146, 1250])
def test_rebuild_keeps_titles_translations_withdrawals_and_playlists(tmp_path, monkeypatch, from_extra, scene_id):
    item = next(row for row in OVERRIDES if row["id"] == scene_id)
    withdrawn, blocked = "IlSKZAXVtsE", "blocked-test"
    monkeypatch.setattr(build_catalog, "APP", tmp_path)
    out = tmp_path / "data/catalog.json"
    monkeypatch.setattr(sys, "argv", ["build_catalog", "--src", str(tmp_path), "--out", str(out), "--no-covers"])
    directory = tmp_path / "catalog"
    directory.mkdir()
    (directory / "book_overrides.json").write_text(json.dumps(REVIEWED))
    translation = {"scene": "kept scene", "music": "kept music",
                   **({"book": item["from_book_en"]} if "from_book_en" in item else {})}
    (directory / "scenes_en.json").write_text(json.dumps({str(scene_id): translation}))
    (directory / "embed_probe.json").write_text(json.dumps({withdrawn: {"ok": True}, blocked: {"ok": False}}))
    (tmp_path / "launch_state.json").write_text("{}")
    (tmp_path / "playlists_src.py").write_text(f"OST = [(1, 'test', '', 2, '', '{withdrawn},{blocked}')]\nMIX = []\n")
    (tmp_path / "video_meta.json").write_text(json.dumps({
        vid: {"embeddable": True, "duration": "PT12S"} for vid in (withdrawn, blocked)}))
    rows = [[]]
    if from_extra:
        scene = source_scene(item) | {"vid": withdrawn, "lost": False, "en": translation}
        (directory / "extra.json").write_text(json.dumps({"videos": {}, "scenes": [scene], "playlists": []}))
    else:
        book_cell = item["from_author"] + (" — " + item["from_book"] if item.get("from_book") else "")
        rows.append([2, [item["id"], book_cell, item["scene"], "kept music", "ассоциация", f"https://youtu.be/{withdrawn}"]])
    (tmp_path / "soundtracks.json").write_text(json.dumps(rows))

    build_catalog.main()
    first = out.read_bytes()
    data = json.loads(first)
    scene = data["scenes"][0]
    assert (scene["author"], scene["book"]) == (item["author"], item["book"])
    assert scene["en"] == {"book": item["book_en"], "scene": "kept scene", "music": "kept music"}
    assert scene["grade"] == "association"
    assert scene["scene"] == item["scene"] and scene["vid"] == withdrawn
    assert all(not data["videos"][vid]["playable"] for vid in (withdrawn, blocked))
    assert data["playlists"][0]["ids"] == [withdrawn, blocked]
    if from_extra:
        assert scene["hold"] is True and scene["tombstone"] is True and scene["lost"] is False
    build_catalog.main()
    assert out.read_bytes() == first


def test_published_catalog_has_all_titles_and_existing_author_localization_keys():
    data = json.loads((ROOT / "public/data/catalog.json").read_text())
    scenes = {scene["id"]: scene for scene in data["scenes"]}
    assert len(OVERRIDES) == 43
    assert all(scene.get("book") for scene in data["scenes"])
    localization = (ROOT / "src/lib/i18nCatalog.ts").read_text().split("export const AUTHORS_EN:", 1)[1].split("export const BOOKS_EN:", 1)[0]
    author_keys = set(re.findall(r'^  "([^"\n]+)":', localization, re.M))
    for item in OVERRIDES:
        scene = scenes[item["id"]]
        assert scene["scene"] == item["scene"]
        assert (scene["author"], scene["book"], scene["en"]["book"]) == (item["author"], item["book"], item["book_en"])
        assert item["author"] in author_keys
        assert not re.search("[А-Яа-яЁё]", item["book_en"])
    for sid in (173, 174, 175):
        item = next(row for row in OVERRIDES if row["id"] == sid)
        assert item["source"] == "keret-playlist-2012"
        assert scenes[sid]["grade"] == "cameo"
    assert REVIEWED["sources"]["keret-playlist-2012"]["url"].endswith("/2012/03/book_notes_etga.html")
