"""Build site/data/catalog.json from the curated sheet export.

Inputs (read-only): the supplied export directory (soundtracks.json, video_meta.json, playlists_src.py, launch_state.json)
Optional: catalog/scenes_en.json (machine translation of scene/music text, keyed by scene id).
Reviewed title repairs: catalog/book_overrides.json (exact scene/id guards, no evidence-grade changes).
Output is deterministic: same inputs -> byte-identical file (sorted keys, no timestamps).

    python3 -I catalog/build_catalog.py --src /path/to/sheet-export [--out site/data/catalog.json]
"""
import argparse
import hashlib
import importlib.util
import json
import re
import subprocess
from pathlib import Path

APP = Path(__file__).resolve().parents[1]

# Editorial decisions are independent of YouTube's current embed status.
WITHDRAWN_VIDEO_IDS = frozenset({"IlSKZAXVtsE"})

GRADE = {  # sheet «Тип» -> evidence grade (strongest first)
    "названо": "named",
    "по цитате": "quoted",
    "экранизация": "adaptation",
    "камео": "cameo",
    "вероятно": "likely",
    "ассоциация": "association",
}

ISO = re.compile(r"^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$")
YEAR = re.compile(r"\b(1[5-9]\d\d|20[0-2]\d)\b")


def apply_withdrawals(videos: dict, source_digest: str) -> str:
    """Keep the archive intact and give the resulting scheduler inputs a distinct identity."""
    withdrawn = sorted(WITHDRAWN_VIDEO_IDS.intersection(videos))
    if not withdrawn:
        return source_digest
    for vid in withdrawn:
        videos[vid]["playable"] = False
    effective = {"inputs_sha256": source_digest, "withdrawn_video_ids": withdrawn}
    return hashlib.sha256(json.dumps(effective, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def apply_book_overrides(scenes: list[dict], overrides: list[dict], source_digest: str) -> str:
    """Repair reviewed display fields; reject changed preimages and preserve every other field."""
    ids = [item["id"] for item in overrides]
    if len(ids) != len(set(ids)):
        raise ValueError("Duplicate reviewed book override id")
    changes = []
    for item in overrides:
        matches = [scene for scene in scenes if scene["id"] == item["id"]]
        if not matches:
            continue  # A partial export need not contain every reviewed scene.
        if len(matches) != 1:
            raise ValueError(f"Book override {item['id']}: duplicate scene id")
        scene = matches[0]
        before = (item["from_author"], item.get("from_book", ""))
        after = (item["author"], item["book"])
        current = (scene.get("author"), scene.get("book"))
        en = scene.get("en") or {}
        allowed_en = ((item["from_book_en"], item["book_en"]) if "from_book_en" in item
                      else (None, "", item["book_en"]))
        if (scene.get("scene") != item["scene"] or current not in (before, after)
                or en.get("book") not in allowed_en):
            raise ValueError(f"Book override {item['id']}: preimage changed; review the source again")
        if current != after or en.get("book") != item["book_en"]:
            changes.append((scene, item))
    # Validate every target before mutating any of them.
    for scene, item in changes:
        scene["author"], scene["book"] = item["author"], item["book"]
        scene["en"] = {**(scene.get("en") or {}), "book": item["book_en"]}
    if not changes:
        return source_digest
    effective = {"inputs_sha256": source_digest, "book_overrides": [
        {key: item[key] for key in ("id", "author", "book", "book_en")}
        for _, item in sorted(changes, key=lambda pair: pair[1]["id"])
    ]}
    return hashlib.sha256(json.dumps(effective, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def iso_seconds(s: str) -> int:
    m = ISO.match(s or "")
    if not m:
        return 0
    d, h, mi, se = (int(x) if x else 0 for x in m.groups())
    return ((d * 24 + h) * 60 + mi) * 60 + se


def parse_book(cell: str) -> dict:
    # 'Ильф и Петров — «Двенадцать стульев» (1928)' -> author, title, year
    author, sep, rest = cell.partition(" — ")
    if not sep:
        return {"author": cell.strip(), "title": "", "year": None}
    title = rest
    year = None
    m = re.search(r"\((\d{4})\)\s*$", rest)
    if m:
        year = int(m.group(1))
        title = rest[: m.start()].strip()
    return {"author": author.strip(), "title": title.strip(), "year": year}


def chapter_of(scene: str) -> str:
    m = re.match(r"^((?:гл\.|ч\.|глава|часть|рассказ|эпизод)[^.]*?\.)\s", scene, re.I)
    return m.group(1).strip() if m else ""


def recording_year(music: str, title: str) -> int | None:
    # «запись 1941», «gravação de 1941», «(1913)» — earliest plausible recording year mentioned
    for src in (music, title):
        m = re.search(r"(?:запись|записи|recorded|recording|gravação de|rec\.)\D{0,6}(1[89]\d\d|20[0-2]\d)", src, re.I)
        if m:
            return int(m.group(1))
    years = [int(y) for y in YEAR.findall(title)]
    return min(years) if years else None


def load_module(path: Path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def cover_file(kind: str, n: int) -> str:
    return f"covers/{kind.lower()}-{n:02d}.webp"


def make_covers(src: Path, out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    for png in sorted((src / "branding/covers").glob("*.png")):
        dst = out / (png.stem + ".webp")
        if dst.exists() and dst.stat().st_mtime >= png.stat().st_mtime:
            continue
        subprocess.run(["cwebp", "-quiet", "-q", "82", "-resize", "600", "0", str(png), "-o", str(dst)], check=True)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True, help="directory containing the curated sheet export")
    ap.add_argument("--out", default=str(APP / "site/data/catalog.json"))
    ap.add_argument("--no-covers", action="store_true")
    ap.add_argument("--no-extra", action="store_true", help="sheet rows only (ignore catalog/extra.json)")
    a = ap.parse_args()
    src, out = Path(a.src), Path(a.out)

    rows = json.loads((src / "soundtracks.json").read_text())
    meta = json.loads((src / "video_meta.json").read_text())
    pl = load_module(src / "playlists_src.py")
    state = json.loads((src / "launch_state.json").read_text()).get("playlists", {})
    en_path = APP / "catalog/scenes_en.json"
    en = json.loads(en_path.read_text()) if en_path.exists() else {}

    probe_path = APP / "catalog/embed_probe.json"
    probe = json.loads(probe_path.read_text()) if probe_path.exists() else {}
    books_path = APP / "catalog/book_overrides.json"
    books = json.loads(books_path.read_text())["overrides"] if books_path.exists() else []

    videos = {}
    for vid, m in sorted(meta.items()):
        videos[vid] = {
            "title": m.get("title", ""),
            "channel": m.get("channelTitle", ""),
            "dur": iso_seconds(m.get("duration", "")),
            "embeddable": bool(m.get("embeddable")),
            # the API flag says nothing about rights-holder blocks; the probe does (tools/embed_probe.py)
            "playable": bool(m.get("embeddable")) and probe.get(vid, {}).get("ok", True),
        }

    scenes = []
    for _n, r in rows[1:]:
        if len(r) < 6:
            continue
        sid, book_cell, scene, music, grade_ru, link = r[:6]
        # rows without a recording stay in: music that exists only in the book ("lost" scenes)
        vid = link.rsplit("/", 1)[1] if link.startswith("https://youtu.be/") else None
        b = parse_book(book_cell)
        s = {
            "id": int(sid),
            "author": b["author"],
            "book": b["title"],
            "year": b["year"],
            "chapter": chapter_of(scene),
            "scene": scene,
            "music": music,
            "grade": GRADE.get(grade_ru.strip(), "association"),
            "vid": vid,
            "rec": recording_year(music, videos.get(vid, {}).get("title", "")) if vid else None,
        }
        if vid is None:
            s["lost"] = True
        t = en.get(str(sid))
        if t:
            s["en"] = {k: t[k] for k in ("book", "scene", "music") if t.get(k)}
        scenes.append(s)

    playlists = []
    for n, name, about, cnt, status, ids in pl.OST:
        key = f"OST{n}"
        playlists.append({"key": key, "kind": "OST", "n": n, "name": name, "about": about, "authors": "",
                          "ids": ids.split(","), "cover": cover_file("ost", n)})
    for n, name, about, authors, cnt, status, ids in pl.MIX:
        key = f"MIX{n}"
        playlists.append({"key": key, "kind": "MIX", "n": n, "name": name, "about": about, "authors": authors,
                          "ids": ids.split(","), "cover": cover_file("mix", n)})
    # accepted proposal rows (catalog/ingest_proposals.py): new scenes, their videos and their shelf playlists
    extra_path = APP / "catalog/extra.json"
    extra = json.loads(extra_path.read_text()) if extra_path.exists() and not a.no_extra else {}
    if extra:
        taken = {p["key"] for p in playlists}
        for v_id, v in extra["videos"].items():
            v = dict(v)
            v["playable"] = v["playable"] and probe.get(v_id, {}).get("ok", True)
            videos.setdefault(v_id, v)
        scenes.extend(extra["scenes"])
        for p in extra["playlists"]:
            key = f"{p['kind']}{p['n']}"
            if key in taken:
                raise SystemExit(f"extra.json playlist {key} clashes with the sheet")
            playlists.append(p | {"key": key, "cover": cover_file(p["kind"], p["n"])})
    for p in playlists:
        st = state.get(p["key"], {})
        p["yt"] = st.get("id") if st.get("public") else None
        p["dur"] = sum(videos.get(i, {}).get("dur", 0) for i in p["ids"])

    inputs = hashlib.sha256()
    for f in ("soundtracks.json", "video_meta.json", "playlists_src.py"):
        inputs.update((src / f).read_bytes())
    if en:
        inputs.update(en_path.read_bytes())
    if extra:
        inputs.update(extra_path.read_bytes())
    if probe:
        inputs.update(json.dumps({k: v["ok"] for k, v in probe.items() if k != "_meta"}, sort_keys=True).encode())

    source_digest = apply_withdrawals(videos, inputs.hexdigest())
    source_digest = apply_book_overrides(scenes, books, source_digest)
    catalog = {
        "schema": "readaudiotistia.catalog/1",
        "inputs_sha256": source_digest,
        "playlists": playlists,
        "scenes": scenes,
        "videos": videos,
    }
    covers = out.parent.parent / "covers"
    if not a.no_covers:
        make_covers(src, covers)
    # ?v=<content hash>: a browser that once got a 404 or an old picture for this URL fetches the new one
    for p in playlists:
        f = covers / Path(p["cover"]).name
        if f.exists():
            p["cover"] += "?v=" + hashlib.sha256(f.read_bytes()).hexdigest()[:10]
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(catalog, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n")
    print(f"catalog: {len(playlists)} playlists, {len(scenes)} scenes, {len(videos)} videos, "
          f"{sum(v['dur'] for v in videos.values()) / 3600:.1f} h -> {out}")


if __name__ == "__main__":
    main()
