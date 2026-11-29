"""Falsifier for the mixer: 50 real queries, top-3 each; the mixer stays in v1 only if
at least 30 of 50 queries get a top-3 result rated "fits".

    python3 -I mixer/eval.py run --mode local            # closed-world ranker (site/rank.js via node)
    MIXER_LLM_API_KEY=… python3 -I mixer/eval.py run --mode ai
    MIXER_LLM_API_KEY=… python3 -I mixer/eval.py judge mixer/eval/ratings-ai.csv   # proxy only
    python3 -I mixer/eval.py score mixer/eval/ratings-ai.csv [--col fits|proxy]

ratings-*.csv has one row per (query, rank) and an empty `fits` column for human raters (y/n).
The `proxy` column is a free-model judge: a cheap early read, never the verdict.
"""
import argparse
import csv
import json
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

APP = Path(__file__).resolve().parents[1]
DIR = APP / "mixer/eval"
QUERIES = DIR / "queries.tsv"
THRESHOLD, TOTAL = 30, 50
COLS = ["source", "query", "rank", "scene_id", "author", "book", "music", "fits", "proxy"]


def load_queries():
    rows = [line.split("\t") for line in QUERIES.read_text().splitlines()[1:] if line.strip()]
    return [(src.strip(), q.strip()) for src, q in rows]


def catalog():
    return json.loads((APP / "site/data/catalog.json").read_text())


def run(mode):
    qs = load_queries()
    scenes = {s["id"]: s for s in catalog()["scenes"]}
    tops = {}
    if mode == "local":
        tmp = DIR / ".queries.txt"
        tmp.write_text("\n".join(q for _, q in qs) + "\n")
        out = subprocess.run(["node", str(APP / "mixer/rank_cli.mjs"), "--batch", str(tmp), "3"],
                             capture_output=True, text=True, check=True).stdout
        tmp.unlink()
        for line in out.splitlines():
            r = json.loads(line)
            tops[r["q"]] = [x["id"] for x in r["top"]]
    else:
        from llm_client import Busy
        from mixer import BadOutput, Mixer
        m = Mixer()
        for i, (_, q) in enumerate(qs, 1):
            for attempt in range(2):  # one manual re-ask after a pause on a busy upstream, same model
                try:
                    tops[q] = [p["id"] for p in m.mix(q, "en" if q.isascii() else "ru")["picks"][:3]]
                    break
                except (Busy, BadOutput) as e:
                    print(f"  {i} busy/bad ({e}); pause", file=sys.stderr)
                    tops[q] = []
                    time.sleep(20)
            print(f"{i}/{len(qs)} {q[:40]!r}: {tops[q]}", flush=True)
            time.sleep(3.5)  # stay under 20 requests/minute
    path = DIR / f"ratings-{mode}.csv"
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=COLS)
        w.writeheader()
        for src, q in qs:
            ids = tops.get(q, [])
            if not ids:
                w.writerow({"source": src, "query": q, "rank": 0, "music": "(no result)"})
            for rank, sid in enumerate(ids, 1):
                s = scenes[sid]
                w.writerow({"source": src, "query": q, "rank": rank, "scene_id": sid, "author": s["author"],
                            "book": s["book"], "music": s["music"], "fits": "", "proxy": ""})
    print(f"-> {path}")


JUDGE = """You rate a music recommender for book lovers. A listener typed a request; the system returned up to three
recordings, each linked to a scene in a book. For each candidate answer true if a listener who typed this request would
reasonably say it fits (same book or author, the era, the theme or the mood they asked for), else false.
Answer only JSON: {"fits": [true, false, ...]} in the candidates' order."""


def judge(path):
    from llm_client import Busy, chat, parse_json
    scenes = {s["id"]: s for s in catalog()["scenes"]}
    rows = list(csv.DictReader(path.open(encoding="utf-8")))
    by_q = {}
    for r in rows:
        by_q.setdefault(r["query"], []).append(r)
    for i, (q, rs) in enumerate(by_q.items(), 1):
        cands = [r for r in rs if r["scene_id"]]
        if not cands:
            continue
        lines = [f"{k}. {scenes[int(r['scene_id'])]['author']} — {r['book']} — scene: {scenes[int(r['scene_id'])]['scene'][:160]} — music: {r['music'][:120]}"
                 for k, r in enumerate(cands, 1)]
        msg = [{"role": "system", "content": JUDGE},
               {"role": "user", "content": f"Request: <request>{q}</request>\nCandidates:\n" + "\n".join(lines)}]
        try:
            content, _ = chat(msg, max_tokens=2500)
            fits = parse_json(content).get("fits", [])
        except (Busy, ValueError) as e:
            print(f"  {i} judge failed: {e}", file=sys.stderr)
            fits = []
        for r, ok in zip(cands, fits):
            r["proxy"] = "y" if ok is True else "n"
        print(f"{i}/{len(by_q)} {q[:40]!r}: {[r['proxy'] for r in cands]}", flush=True)
        time.sleep(3.5)
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=COLS)
        w.writeheader()
        w.writerows(rows)


def score(path, col):
    rows = list(csv.DictReader(path.open(encoding="utf-8")))
    by_q = {}
    for r in rows:
        by_q.setdefault(r["query"], []).append(r[col].strip().lower())
    rated = {q: v for q, v in by_q.items() if any(x in ("y", "n") for x in v) or v == [""]}
    hits = sum(1 for v in by_q.values() if "y" in v)
    unrated = sum(1 for v in by_q.values() if not any(x in ("y", "n") for x in v))
    n = len(by_q)
    need = THRESHOLD * n / TOTAL
    verdict = "KEEP mixer in v1" if hits >= need else "CUT mixer from v1 (grow the corpus first)"
    print(f"{path.name} [{col}]: {hits}/{n} queries with a fitting top-3 result; threshold {need:.0f}; "
          f"unrated {unrated} -> {verdict if unrated == 0 else 'incomplete'}")
    by_src = {}
    for r in rows:
        by_src.setdefault(r["source"], {}).setdefault(r["query"], []).append(r[col].strip().lower())
    for src, qs in sorted(by_src.items()):
        print(f"  {src}: {sum(1 for v in qs.values() if 'y' in v)}/{len(qs)}")
    del rated


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run")
    r.add_argument("--mode", choices=["local", "ai"], default="local")
    j = sub.add_parser("judge")
    j.add_argument("file", type=Path)
    s = sub.add_parser("score")
    s.add_argument("file", type=Path)
    s.add_argument("--col", default="fits", choices=["fits", "proxy"])
    a = ap.parse_args()
    if a.cmd == "run":
        run(a.mode)
    elif a.cmd == "judge":
        judge(a.file)
    else:
        score(a.file, a.col)


if __name__ == "__main__":
    main()
