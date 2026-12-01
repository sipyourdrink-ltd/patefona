"""Turn accepted proposal tables into catalog/extra.json, which build_catalog.py appends to the sheet catalog.

    python3 -I catalog/ingest_proposals.py [--shelf catalog/proposals/shelf.json] [--out catalog/extra.json]

Inputs: the TSVs named in shelf.json "sources" (coordinator merges; both the foreign and the RU column sets are read),
the playlist plan in shelf.json, and the current sheet catalog (so a scene already on the shelf is not added twice).
Rows without a video id are skipped: a "lost" scene is music that exists only in the book, and only the sheet marks those.
Output is deterministic: same inputs -> byte-identical file.
"""
import argparse
import csv
import json
import re
import sys
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(APP / "catalog"))
from build_catalog import recording_year  # noqa: E402

GRADES = {"named", "quoted", "adaptation", "cameo", "likely", "association"}
ALIAS = {  # canonical -> accepted header names
    "id": ["id"], "author": ["author"], "book": ["book_ru", "book"], "book_orig": ["book_orig"],
    "chapter": ["chapter"], "scene": ["scene_ru", "scene"], "music": ["music"], "grade": ["grade"],
    "vid": ["video_id", "yt_id"], "vtitle": ["video_title", "yt_title"], "channel": ["channel", "yt_channel"],
    "dur": ["duration_s", "yt_duration_s"], "embeddable": ["embeddable"],
}
SAME_SURNAME = {"А. Н. Толстой": "А. Толстой", "Алексей Толстой": "А. Толстой", "Алексей Николаевич Толстой": "А. Толстой"}
VID = re.compile(r"^[A-Za-z0-9_-]{11}$")


def short_author(name: str) -> str:
    # «Харуки Мураками» -> «Мураками», «Ф. Скотт Фицджеральд» -> «Фицджеральд»; the sheet uses surnames
    name = name.strip().strip("«»")
    if name in SAME_SURNAME:
        return SAME_SURNAME[name]
    return name.split()[-1] if " " in name and " и " not in name else name


def year_of(book: str, orig: str) -> int | None:
    for s in (book, orig):
        ys = re.findall(r"\b(1[5-9]\d\d|20[0-2]\d)\b", s or "")
        if ys:
            return int(ys[-1])
    return None


def clean_book(book: str) -> str:
    return re.sub(r"\s*\([^()]*\b(1[5-9]\d\d|20[0-2]\d)[^()]*\)\s*$", "", book.strip())


def unquote(cell: str) -> str:
    # some merges write CSV-style quoting into the TSV: "a ""b"" c" -> a "b" c
    cell = cell.strip()
    if len(cell) >= 2 and cell[0] == cell[-1] == '"':
        cell = cell[1:-1].replace('""', '"')
    return cell


def read_tsv(path: Path) -> list[dict]:
    lines = path.read_text().splitlines()
    head = lines[0].split("\t")
    col = {}
    for k, names in ALIAS.items():
        for n in names:
            if n in head:
                col[k] = head.index(n)
                break
    missing = {"author", "book", "scene", "music", "grade", "vid"} - set(col)
    if missing:
        raise SystemExit(f"{path.name}: missing columns {sorted(missing)}")
    out = []
    for i, line in enumerate(lines[1:], 2):
        if not line.strip():
            continue
        f = line.split("\t")
        if len(f) != len(head):
            raise SystemExit(f"{path.name}:{i}: {len(f)} fields, header has {len(head)}")
        out.append({k: unquote(f[j]) for k, j in col.items()} | {"_src": f"{path.name}:{i}"})
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--shelf", default=str(APP / "catalog/proposals/shelf.json"))
    ap.add_argument("--sheet", default=str(APP / "site/data/catalog.json"),
                    help="catalog built from the sheet alone (used only to skip scenes already there)")
    ap.add_argument("--out", default=str(APP / "catalog/extra.json"))
    a = ap.parse_args()
    shelf_path = Path(a.shelf)
    shelf = json.loads(shelf_path.read_text())
    sheet = json.loads(Path(a.sheet).read_text())
    known = {(s["vid"], s["book"]) for s in sheet["scenes"] if s.get("vid") and s["id"] < 1000}

    plans = []
    for p in shelf["playlists"]:
        plans.append(p | {"ids": [], "_books": set(p.get("books", [])), "_authors": set(p.get("authors", []))})

    scenes, videos, seen, skipped = [], {}, set(), {"no video": 0, "duplicate": 0, "on shelf": 0}
    counters = {}
    for src in shelf["sources"]:
        for r in read_tsv(shelf_path.parent / src):
            prefix = "INT" if (r.get("id") or "").startswith("INT") else "RU"
            counters[prefix] = counters.get(prefix, 0) + 1
            num = int(re.sub(r"\D", "", r["id"])) if r.get("id") else counters[prefix]
            sid = shelf["id_base"][prefix] + num
            vid = r["vid"]
            if not VID.match(vid):
                skipped["no video"] += 1
                continue
            author, book = short_author(r["author"]), clean_book(r["book"])
            if (vid, book) in known:
                skipped["on shelf"] += 1
                continue
            if (vid, book) in seen:
                skipped["duplicate"] += 1
                continue
            seen.add((vid, book))
            grade = r["grade"].lower()
            if grade not in GRADES:
                raise SystemExit(f"{r['_src']}: unknown grade {grade!r}")
            chapter = r.get("chapter", "")
            s = {
                "id": sid, "author": author, "book": book, "year": year_of(r["book"], r.get("book_orig", "")),
                "chapter": chapter, "scene": (f"{chapter}. " if chapter and not chapter.endswith(".") else
                                              f"{chapter} " if chapter else "") + r["scene"],
                "music": r["music"], "grade": grade, "vid": vid,
                "rec": recording_year(r["music"], r.get("vtitle", "")),
            }
            orig = r.get("book_orig", "").split(",")[0].strip()
            if orig and re.search(r"[A-Za-z]", orig):
                s["en"] = {"book": orig}
            scenes.append(s)
            emb = r.get("embeddable", "").lower() in ("yes", "true", "1")
            if vid not in videos:
                videos[vid] = {"title": r.get("vtitle", ""), "channel": r.get("channel", ""),
                               "dur": int(float(r.get("dur") or 0)), "embeddable": emb, "playable": emb}
            key = f"{author}|{book}"
            home = next((p for p in plans if key in p["_books"]), None) or \
                next((p for p in plans if author in p["_authors"]), None) or \
                next((p for p in plans if "*" in p["_authors"]), None)
            if home is None:
                raise SystemExit(f"{r['_src']}: no playlist for {key}")
            if vid not in home["ids"]:
                home["ids"].append(vid)

    playlists = []
    for p in plans:
        if not p["ids"]:
            continue
        authors = sorted({s["author"] for s in scenes if s["vid"] in p["ids"]})
        playlists.append({"kind": p["kind"], "n": p["n"], "name": p["name"], "about": p["about"],
                          "authors": ", ".join(authors), "ids": p["ids"]})
    extra = {"schema": "readaudiotistia.catalog-extra/1", "sources": shelf["sources"],
             "playlists": playlists, "scenes": sorted(scenes, key=lambda s: s["id"]), "videos": dict(sorted(videos.items()))}
    Path(a.out).write_text(json.dumps(extra, ensure_ascii=False, sort_keys=True, indent=0) + "\n")
    print(f"extra: {len(scenes)} scenes, {len(videos)} videos "
          f"({sum(v['playable'] for v in videos.values())} playable), "
          f"{len(playlists)} playlists {[(p['kind'] + str(p['n']), len(p['ids'])) for p in playlists]}; skipped {skipped}")


if __name__ == "__main__":
    main()
