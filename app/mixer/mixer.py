"""AI mixer core: request -> validated {picks, wider, clarify}.

    MIXER_LLM_API_KEY=… python3 -I mixer/mixer.py "Мастер и Маргарита" [--lang ru]
"""
import argparse
import hashlib
import html
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from llm_client import DEFAULT_MODEL, BadOutput, chat, parse_json  # noqa: E402,F401  (BadOutput is re-exported)

APP = Path(__file__).resolve().parents[1]
PROMPT = APP / "prompts/mixer/system.md"
_SITE_CATALOG = APP / "site/data/catalog.json"
_EXAMPLE_CATALOG = APP.parent / "examples/catalog.json"
CATALOG = _SITE_CATALOG if _SITE_CATALOG.is_file() else _EXAMPLE_CATALOG
GRADES = {"named", "quoted", "adaptation", "cameo", "likely", "association"}
WIDER_GRADES = {"named", "quoted", "adaptation", "association"}


def clip(s, n):
    s = re.sub(r"\s+", " ", str(s or "")).strip()
    return s if len(s) <= n else s[: n - 1] + "…"


class Mixer:
    def __init__(self, model=DEFAULT_MODEL):
        self.model = model
        self.catalog = json.loads(CATALOG.read_text())
        self.scenes = {s["id"]: s for s in self.catalog["scenes"]}
        self.playable = {s["id"] for s in self.catalog["scenes"]
                         if s.get("vid") and self.catalog["videos"].get(s["vid"], {}).get("playable", True)}
        lines = [f"{s['id']} | {s['author']} | {clip(s['book'], 60)} | {clip(s['scene'], 110)} | {clip(s['music'], 90)} | {s['grade']}"
                 for s in self.catalog["scenes"] if s["id"] in self.playable]
        self.catalog_block = "\n".join(lines)
        self.template = PROMPT.read_text()
        self.version = hashlib.sha256((self.template + self.catalog_block + model).encode()).hexdigest()[:16]

    def messages(self, q, lang):
        system = self.template.replace("{lang}", "Russian" if lang == "ru" else "English")
        user = f"CATALOG:\n{self.catalog_block}\n\n<request>{html.escape(clip(q, 200), quote=False)}</request>"
        return [{"role": "system", "content": system}, {"role": "user", "content": user}]

    def validate(self, raw):
        if not isinstance(raw, dict):
            raise BadOutput("model JSON is not an object")
        raw_picks, raw_wider = raw.get("picks"), raw.get("wider")
        raw_picks = [] if raw_picks is None else raw_picks
        raw_wider = [] if raw_wider is None else raw_wider
        if not isinstance(raw_picks, list) or not isinstance(raw_wider, list):
            raise BadOutput("picks/wider are not lists")
        picks, seen = [], set()
        for p in raw_picks:
            if not isinstance(p, dict):
                continue
            try:
                i = int(p.get("id"))
            except (TypeError, ValueError, OverflowError):
                continue
            if i in self.playable and i not in seen:
                seen.add(i)
                picks.append({"id": i, "why": clip(p.get("why"), 120)})
        wider = []
        for w in raw_wider:
            if not isinstance(w, dict) or not w.get("artist") or not w.get("work"):
                continue
            # the model's grade claim is not checked against the text: keep it as a claim, flag it
            g = w.get("grade") if w.get("grade") in WIDER_GRADES else "association"
            wider.append({"artist": clip(w["artist"], 80), "work": clip(w["work"], 100), "why": clip(w.get("why"), 120),
                          "claimed_grade": g, "verified": False})
        clarify = raw.get("clarify")
        if isinstance(clarify, list):
            clarify = [c for c in (clip(x, 60) for x in clarify if isinstance(x, str)) if c][:2] or None
        else:
            clarify = None
        return {"picks": picks[:8], "wider": wider[:5], "clarify": clarify}

    def mix(self, q, lang="ru"):
        content, meta = chat(self.messages(q, lang), model=self.model)
        try:
            raw = parse_json(content)
        except ValueError:
            raise BadOutput(f"no JSON in {len(content)} chars") from None
        out = self.validate(raw)
        out["model"] = meta.get("model")
        return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("q")
    ap.add_argument("--lang", default="ru")
    a = ap.parse_args()
    m = Mixer()
    out = m.mix(a.q, a.lang)
    for p in out["picks"]:
        s = m.scenes[p["id"]]
        print(f"#{p['id']:3} {s['author']} {clip(s['book'], 40)} | {clip(s['music'], 60)} — {p['why']}")
    for w in out["wider"]:
        print(f"  ↗ {w['artist']} — {w['work']} [claims {w['claimed_grade']}, unverified] {w['why']}")
    if out["clarify"]:
        print("  ? ", out["clarify"])


if __name__ == "__main__":
    main()
