"""Public-domain / free-licence audio for Patefona Radio (v2).

The radio plays the sheet's own pieces in recordings it may broadcast without a licence:
the composition is in the public domain under the EU life+70 rule (every composer and
lyricist died <= PD_DEATH_YEAR, life + 70, or a traditional / anonymous work published <=
PD_DEATH_YEAR; the US "written <= CUTOFF_YEAR" test alone admits nothing) and the recording is PD
or carries a free licence (PD, CC0, CC BY, CC BY-SA). Everything else stays on the video broadcast.
Sources are Wikimedia Commons files, found through Wikidata (the work's P51 "audio") or
Commons search. Every file keeps its licence, author and source page for attribution.

    python3 -I radio/sources.py find [--only 12,37]   # -> radio/data/candidates.json
    python3 -I radio/sources.py review                # list candidates for a human check
    python3 -I radio/sources.py accept ID [ID ...]    # mark reviewed candidates as accepted
    python3 -I radio/sources.py fetch                 # download accepted files -> radio/library/
    python3 -I radio/sources.py catalog               # -> radio/data/catalog.json + radio/station.json

Admission (deterministic, recorded per candidate):
- licence: Public domain / PD-* / CC0 / CC BY n / CC BY-SA n. NC, ND, GFDL-only: rejected.
- work (EU rule): every composer (P86) and lyricist (P676) died <= PD_DEATH_YEAR, or the work is
  traditional; a curated radio/data/work-authors.json entry (human-checked authors) wins. A date alone
  never admits. Unknown composer or lyricist -> review (not admitted).
- match: "wikidata-p51" (the work's own audio file) is accepted automatically when licence and
  age pass; "commons-search" hits always need review.
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import math
import re
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from datetime import UTC, date
from email.utils import parsedate_to_datetime
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
RADIO = APP / "radio"
DATA = RADIO / "data"
LIBRARY = RADIO / "library"          # downloaded files only: untrusted data, nothing executes here
SITE_CATALOG = APP / "site/data/catalog.json"
ROT_STATION = APP / "rotator/station.json"
RADIO_OVERLAY = RADIO / "station.overlay.json"   # radio-only settings layered onto the rebuilt radio/station.json
CANDIDATES = DATA / "candidates.json"
REVIEW = DATA / "review.json"
FETCHED = DATA / "fetched.json"
CUTOFF_YEAR = date.today().year - 100   # site / catalog display cutoff ("100 years old"); admits nothing by itself
US_RECORDING_YEAR = date.today().year - 101   # US (17 USC 1401, MMA 2018): a recording first published in year Y is
                           # protected through Dec 31 of Y + 100, so on 2026-11-30 "published <= 1925" is PD: rights_scope "world"
PD_DEATH_YEAR = date.today().year - 71   # life + 70: authors who died in or before this year
EU_RECORDING_YEAR = 1962   # EU: recordings published <= 1962 had lost protection (50 y) before 2011/77 took effect on
                           # 2013-11-01 and were not revived (art. 10(5)); 1963+ got 70 y. rights_scope "eu"
WORK_AUTHORS = DATA / "work-authors.json"   # human-checked composers / lyricists per candidate id (EU rule input)
SHELLAC78 = DATA / "shellac78.json"          # archival 78 RPM sides; files live on the host only
SHELLAC78_AUDIO = DATA / "audio-shellac78.json"  # their analyze.py rows, measured on the host (keyed by src path)
SHELLAC78_POOL = "S78-"                      # playlist key prefix: S78-<program>, added to that program's pools
PDM_URL = "https://creativecommons.org/publicdomain/mark/1.0/"
MIN_POOL_S = 12 * 3600  # a 2 h program needs ~a week of its own music before it stops repeating daily
ASSOC_SCENE_BASE = 10000   # synthetic radio-catalog scene ids for association recordings
UA = "patefona-radio/1.0 (open-source station builder; https://www.mediawiki.org/wiki/API:Etiquette)"
WD_API = "https://www.wikidata.org/w/api.php"
CM_API = "https://commons.wikimedia.org/w/api.php"
AUDIO_EXT = (".ogg", ".oga", ".opus", ".flac", ".wav", ".mp3", ".webm")
LICENCE_OK = re.compile(r"^(public domain|pd\b|pd-|cc0|cc[ -]by(-sa)?[ -]\d)", re.I)
LICENCE_BAD = re.compile(r"\b(nc|nd)\b|non-?commercial|no ?deriv|gfdl", re.I)


# --------------------------------------------------------------------------- http

def get(api: str, **params) -> dict:
    params.setdefault("format", "json")
    params.setdefault("formatversion", "2")
    url = api + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    for attempt in range(6):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                time.sleep(PACE)  # polite pacing
                return json.loads(r.read())
        except Exception as e:  # noqa: BLE001 - network errors are retried then surfaced
            if attempt == 5:
                raise SystemExit(f"API error {api}: {e}")
            time.sleep(backoff(e, attempt))
    return {}


PACE = 0.2


def _retry_after_seconds(value: str | None) -> float:
    """Read a delay or HTTP date. Unusable hints leave the local backoff in charge."""
    if not value:
        return 0
    try:
        seconds = float(value)
    except ValueError:
        try:
            when = parsedate_to_datetime(value)
            if when.tzinfo is None:  # The asctime HTTP date format omits GMT.
                when = when.replace(tzinfo=UTC)
            return when.timestamp() - time.time()
        except (ValueError, OverflowError):
            return 0
    return seconds if math.isfinite(seconds) else 0


def backoff(err: Exception, attempt: int) -> float:
    """On 429/503, combine Retry-After with exponential backoff, capped at five minutes."""
    if getattr(err, "code", None) in (429, 503):
        headers = getattr(err, "headers", None) or {}
        retry = _retry_after_seconds(headers.get("Retry-After"))
        return min(max(retry, 10 * 2 ** attempt), 300)
    return min(2 * (attempt + 1), 30)


# --------------------------------------------------------------------------- parsing scene text

def parse_music(text: str) -> dict:
    """Title in «» (or before the first dash), composer surname from an initialled name."""
    titles = re.findall(r"«([^»]+)»", text)
    if not titles:
        head = re.split(r"\s[—–-]\s", text)[0]
        titles = [head.strip(" ;,.")] if head else []
    names = re.findall(r"(?:[А-ЯЁA-Z]\.\s?){1,2}\s?([А-ЯЁA-Z][а-яёa-z\-]+)", text)
    years = [int(y) for y in re.findall(r"\b(1[5-9]\d\d|20[0-2]\d)\b", text)]
    return {"titles": titles[:2], "composers": names[:2], "years": years}


# --------------------------------------------------------------------------- licence / age

def licence_ok(short: str) -> bool:
    s = (short or "").strip()
    return bool(s) and bool(LICENCE_OK.search(s)) and not LICENCE_BAD.search(s)


def strip_html(s: str) -> str:
    return re.sub(r"<[^>]+>", "", s or "").strip()


def wd_year(claims: dict) -> int | None:
    years = []
    for prop in ("P571", "P577", "P1191"):
        for c in claims.get(prop, []):
            v = (c.get("mainsnak", {}).get("datavalue") or {}).get("value") or {}
            m = re.match(r"[+-](\d{4})", v.get("time", ""))
            if m:
                years.append(int(m.group(1)))
    return min(years) if years else None


# --------------------------------------------------------------------------- search

_DEATHS: dict[str, int | None] = {}


def death_years(qids: list[str]) -> dict[str, int | None]:
    """Composer QID -> year of death (P570), cached; None when unknown or alive."""
    todo = [q for q in dict.fromkeys(qids) if q not in _DEATHS]
    for i in range(0, len(todo), 50):
        ents = get(WD_API, action="wbgetentities", ids="|".join(todo[i:i + 50]), props="claims").get("entities", {})
        for q in todo[i:i + 50]:
            claims = (ents.get(q) or {}).get("claims", {})
            years = []
            for c in claims.get("P570", []):
                m = re.match(r"[+-](\d{4})", ((c.get("mainsnak", {}).get("datavalue") or {}).get("value") or {}).get("time", ""))
                if m:
                    years.append(int(m.group(1)))
            _DEATHS[q] = max(years) if years else None
    return {q: _DEATHS.get(q) for q in qids}


def authors_pd(deaths: list, traditional: bool = False, published: int | None = None) -> bool | None:
    """EU rule: True when every author (composer, lyricist, credited arranger) died <= PD_DEATH_YEAR, or no author is
    named and the work is traditional / anonymous, published <= PD_DEATH_YEAR (None = old, date unknown).
    False when an author died later; None (review, not admitted) when an author is unknown, alive or unresolved."""
    if any(d is not None and d > PD_DEATH_YEAR for d in deaths):
        return False
    if deaths:
        return True if all(d is not None for d in deaths) else None
    if traditional and (published is None or published <= PD_DEATH_YEAR):
        return True
    return None


def work_pd(year: int | None, composer_died: int | None, lyricist_died: tuple | list = (),
            traditional: bool = False) -> bool | None:
    """Composition PD under the EU life+70 rule. `year` (written / published) no longer admits by itself;
    it only bounds a traditional work. A missing composer death is unknown unless the work is traditional."""
    deaths = ([] if composer_died is None and traditional else [composer_died]) + list(lyricist_died)
    return authors_pd(deaths, traditional, year)


def wikidata_hits(title: str) -> list[dict]:
    found = get(WD_API, action="wbsearchentities", search=title, language="ru", uselang="ru",
                type="item", limit=7).get("search", [])
    ids = [h["id"] for h in found]
    if not ids:
        return []
    ents = get(WD_API, action="wbgetentities", ids="|".join(ids), props="claims|labels",
               languages="ru|en").get("entities", {})
    out = []
    for qid in ids:
        e = ents.get(qid) or {}
        claims = e.get("claims", {})
        audio = [((c.get("mainsnak", {}).get("datavalue") or {}).get("value")) for c in claims.get("P51", [])]
        out.append({
            "qid": qid,
            "label_ru": (e.get("labels", {}).get("ru") or {}).get("value"),
            "label_en": (e.get("labels", {}).get("en") or {}).get("value"),
            "year": wd_year(claims),
            "composers": [((c.get("mainsnak", {}).get("datavalue") or {}).get("value") or {}).get("id")
                          for c in claims.get("P86", [])],
            "lyricists": [((c.get("mainsnak", {}).get("datavalue") or {}).get("value") or {}).get("id")
                          for c in claims.get("P676", [])],
            "audio": [a for a in audio if a],
        })
    return out


def commons_search(query: str, limit: int = 5) -> list[str]:
    res = get(CM_API, action="query", list="search", srnamespace=6, srlimit=limit,
              srsearch=f"{query} filetype:audio").get("query", {}).get("search", [])
    return [r["title"].removeprefix("File:") for r in res]


def commons_info(files: list[str]) -> dict[str, dict]:
    out = {}
    for i in range(0, len(files), 40):
        chunk = files[i:i + 40]
        pages = get(CM_API, action="query", prop="imageinfo", iiprop="url|sha1|size|mime|extmetadata",
                    titles="|".join("File:" + f for f in chunk)).get("query", {}).get("pages", [])
        for p in pages:
            ii = (p.get("imageinfo") or [{}])[0]
            md = ii.get("extmetadata", {})
            val = lambda k: strip_html((md.get(k) or {}).get("value", ""))  # noqa: E731
            out[p["title"].removeprefix("File:")] = {
                "url": ii.get("url"), "page": ii.get("descriptionurl"), "sha1": ii.get("sha1"),
                "size": ii.get("size"), "mime": ii.get("mime"),
                "licence": val("LicenseShortName"), "licence_url": val("LicenseUrl"),
                "artist": val("Artist")[:200], "credit": val("Credit")[:200],
                "attribution_required": val("AttributionRequired") == "true",
                "date": val("DateTimeOriginal")[:40],
                "desc": (val("ImageDescription") + " " + val("ObjectName"))[:300],
            }
    return out


TRANSLIT = dict(zip("абвгдеёжзийклмнопрстуфхцчшщъыьэюя",
                    ["a", "b", "v", "g", "d", "e", "e", "zh", "z", "i", "y", "k", "l", "m", "n", "o", "p",
                     "r", "s", "t", "u", "f", "kh", "ts", "ch", "sh", "shch", "", "y", "", "e", "yu", "ya"]))
# word-pronunciation recordings ("LL-Q1860 (eng)-…", "Ru-…", "De-at-…") are not music
PRONUNCIATION = re.compile(r"^(LL-Q\d+|[A-Z][a-z]{1,2}(-[A-Za-z]{2,4})?-)")
LANG_SUFFIX = re.compile(r"[-_ (]([a-z]{2,3})\)?(?: \([^)]*\))?\.\w+$")


def translit(s: str) -> str:
    return "".join(TRANSLIT.get(ch, ch) for ch in s.lower())


def tokens(s: str) -> set[str]:
    raw = set(re.findall(r"[a-zа-яё0-9]{3,}", (s or "").lower()))
    return raw | {translit(t) for t in raw}


def preference(fname: str) -> float:
    """Prefer Russian or instrumental versions of a multilingual work."""
    low = fname.lower()
    score = 0.0
    if re.search(r"\b(ru|rus|russian)\b|русск", low):
        score += 0.6
    if re.search(r"orchestr|instrument|piano|band|оркестр", low):
        score += 0.4
    m = LANG_SUFFIX.search(low)
    if m and m.group(1) not in ("ru", "rus"):
        score -= 0.5
    return score


# --------------------------------------------------------------------------- find

def cmd_find(a) -> None:
    cat = json.loads(SITE_CATALOG.read_text())
    only = {int(x) for x in a.only.split(",")} if a.only else None
    prev = json.loads(CANDIDATES.read_text()) if CANDIDATES.exists() else {"scenes": {}}
    scenes_out = prev.get("scenes", {})
    for s in cat["scenes"]:
        if only and s["id"] not in only:
            continue
        pm = parse_music(s.get("music", ""))
        cands: dict[str, dict] = {}
        wd_seen = []
        for title in pm["titles"]:
            for h in wikidata_hits(title):
                wd_seen.append(h)
                for f in h["audio"]:
                    cands.setdefault(f, {"file": f, "match": "wikidata-p51", "qid": h["qid"],
                                         "work_year": h["year"], "work_label": h["label_en"] or h["label_ru"]})
        queries = []
        for title in pm["titles"]:
            queries.append(" ".join([title] + pm["composers"][:1]))
        for h in wd_seen[:2]:
            if h["label_en"]:
                queries.append(h["label_en"])
        queries += pm["titles"]  # without the (Cyrillic) composer too
        for q in dict.fromkeys(queries):
            for f in commons_search(q):
                if f.lower().endswith(AUDIO_EXT) and not PRONUNCIATION.match(f):
                    cands.setdefault(f, {"file": f, "match": "commons-search", "query": q})
        info = commons_info(list(cands)) if cands else {}
        rows = []
        want = set().union(*(tokens(t) for t in pm["titles"])) if pm["titles"] else set()
        died = death_years([q for h in wd_seen for q in h["composers"] + h.get("lyricists", []) if q])
        for f, c in cands.items():
            meta = info.get(f) or {}
            c.update(meta)
            year = c.get("work_year") or (min(pm["years"]) if pm["years"] else None)
            c["age_year"] = year
            c["licence_pass"] = licence_ok(meta.get("licence", ""))
            if c["match"] == "wikidata-p51":
                hit = next(h for h in wd_seen if h["qid"] == c["qid"])
                ds = [died.get(q) for q in hit["composers"] if q]
                ls = [died.get(q) for q in hit.get("lyricists", []) if q]
                c["composer_died"] = max(ds) if ds and all(ds) else None
                c["lyricists_died"] = ls
                c["work_pd"] = work_pd(c.get("work_year"), c["composer_died"], ls)
            else:
                # EU rule: a scene-text year proves nothing about the authors; a human names them (work-authors.json)
                c["work_pd"] = None
            c["age_pass"] = c["work_pd"]
            want_all = want | tokens(c.get("work_label") or "")
            c["title_overlap"] = round(len(want_all & tokens(f)) / len(want_all), 2) if want_all else 0.0
            c["pref"] = preference(f)
            if (c.get("size") or 0) < 300_000:
                c["status"] = "rejected-short"
            elif not c["licence_pass"]:
                c["status"] = "rejected-licence"
            elif c["age_pass"] is False:
                c["status"] = "rejected-age"
            elif c["match"] == "wikidata-p51" and c["age_pass"]:
                c["status"] = "auto"
            else:
                c["status"] = "needs-review"
            c["id"] = "c" + hashlib.sha1(f.encode()).hexdigest()[:10]
            rows.append(c)
        rows.sort(key=lambda r: ({"auto": 0, "needs-review": 1}.get(r["status"], 2),
                                 -(r["title_overlap"] + r["pref"]), r["file"]))
        scenes_out[str(s["id"])] = {"music": s.get("music"), "parsed": pm, "candidates": rows}
        best = rows[0]["status"] if rows else "none"
        print(f"#{s['id']:>3} {best:<16} {len(rows):>2} cand  {s.get('music', '')[:70]}", file=sys.stderr)
    DATA.mkdir(parents=True, exist_ok=True)
    keep = {k: v for k, v in prev.items() if k not in ("cutoff_year", "scenes")}  # e.g. "associations"
    CANDIDATES.write_text(json.dumps({"cutoff_year": CUTOFF_YEAR, "scenes": scenes_out, **keep},
                                     ensure_ascii=False, indent=1, sort_keys=True) + "\n")
    print(CANDIDATES)


def accepted() -> dict[str, dict]:
    """scene id -> the accepted candidate.

    review.json entries are either "<cid>" (any scene that lists the file) or "<scene>:<cid>"
    (that scene only). A scene-scoped accept beats the automatic pick; a scoped reject hides the
    file in that scene only.
    """
    cands = json.loads(CANDIDATES.read_text())["scenes"]
    manual = json.loads(REVIEW.read_text()) if REVIEW.exists() else {"accept": [], "reject": []}
    acc, rej = set(manual.get("accept", [])), set(manual.get("reject", []))
    index = {c["id"]: c for row in cands.values() for c in row["candidates"]}
    out = {}
    for sid, row in cands.items():
        ok = [c for c in row["candidates"] if c["id"] not in rej and f"{sid}:{c['id']}" not in rej]
        # a scoped accept may name a file found under another scene (the same work, listed elsewhere)
        scoped = [index[k.split(":", 1)[1]] for k in sorted(acc) if k.startswith(f"{sid}:")
                  and k.split(":", 1)[1] in index and index[k.split(":", 1)[1]].get("licence_pass")
                  and direct_work_pd(index[k.split(":", 1)[1]])[0] is True]
        if scoped:
            out[sid] = scoped[0]
            continue
        for c in ok:
            if (c["status"] == "auto" or (c["id"] in acc and c.get("licence_pass"))) and direct_work_pd(c)[0] is True:
                out[sid] = c
                break
    return out


# --------------------------------------------------------------------------- EU composition rule

_WORK_AUTHORS: dict | None = None


def work_authors() -> dict:
    """radio/data/work-authors.json "works": candidate id -> human-checked authors (EU rule input)."""
    global _WORK_AUTHORS
    if _WORK_AUTHORS is None:
        _WORK_AUTHORS = json.loads(WORK_AUTHORS.read_text()).get("works", {}) if WORK_AUTHORS.exists() else {}
    return _WORK_AUTHORS


def curated_pd(entry: dict) -> tuple[bool | None, str]:
    """{"composers": [[name, died]], "lyricists": [[name, died]], "arrangers": [...], "traditional": bool,
    "published": year, "note": str}; died None = alive / unknown."""
    people = [*entry.get("composers", []), *entry.get("lyricists", []), *entry.get("arrangers", [])]
    v = authors_pd([d for _, d in people], entry.get("traditional", False), entry.get("published"))
    who = ", ".join(f"{n} d.{d}" for n, d in people) or ("traditional" if entry.get("traditional") else "no author")
    return v, who + (f"; {entry['note']}" if entry.get("note") else "")


def direct_work_pd(c: dict) -> tuple[bool | None, str]:
    """EU verdict for a direct (scene) match: the curated entry, else Wikidata composers + lyricists from `find`."""
    e = work_authors().get(c["id"])
    if e:
        return curated_pd(e)
    if c.get("match") == "wikidata-p51" and "lyricists_died" in c:
        v = work_pd(c.get("work_year"), c.get("composer_died"), c["lyricists_died"])
        return v, f"Wikidata: composer d.{c.get('composer_died')}, lyricists d.{c['lyricists_died']}"
    return None, "authors not verified (EU rule)"


def people_from_block(block: dict) -> list[dict]:
    """candidates.json association people -> person dicts with name variants (person_mentioned input)."""
    out = []
    for name, p in sorted((block.get("people") or {}).items()):
        cfg = COLLECTIONS.get(name, {})
        labels = [name, p.get("label"), p.get("label_ru"), *cfg.get("terms", []), *cfg.get("aliases", [])]
        out.append({**p, "name": name, "died": DEATH_PIN.get(name, p.get("died")),
                    "variants": [v for v in (name_tokens(x) for x in labels if x) if v]})
    return out


def assoc_verdict(row: dict, persons: list[dict]) -> tuple[bool | None, str]:
    e = work_authors().get(row["id"])
    return curated_pd(e) if e else assoc_work_pd(row, persons)


def cmd_review(a) -> None:
    cands = json.loads(CANDIDATES.read_text())["scenes"]
    acc = accepted()
    for sid in sorted(cands, key=int):
        row = cands[sid]
        flag = "✅" if sid in acc else "  "
        print(f"{flag} #{sid} {row['music'][:90]}")
        for c in row["candidates"][: a.top]:
            if c["status"].startswith("rejected") and not a.all:
                continue
            print(f"     {c['id']} {c['status']:<14} {c.get('licence', '?')[:18]:<18} y={c.get('age_year')} "
                  f"ov={c['title_overlap']:.2f} {c['file'][:70]}")


def cmd_accept(a) -> None:
    manual = json.loads(REVIEW.read_text()) if REVIEW.exists() else {"accept": [], "reject": []}
    target = "reject" if a.reject else "accept"
    for cid in a.ids:
        key = f"{a.scene}:{cid}" if a.scene is not None else cid
        if key not in manual[target]:
            manual[target].append(key)
    REVIEW.write_text(json.dumps(manual, indent=1, sort_keys=True) + "\n")
    print(REVIEW)


# --------------------------------------------------------------------------- association

# Association rule: the radio may also play other free recordings of a composer or performer that
# a book scene names; they are labelled "association" (RU «ассоциация») in credits and stream title.
# The scene texts name people in Russian free text, so the people are a curated seed (scene ids from
# site/data/catalog.json); each is resolved on Wikidata (QID, labels, aliases, P570 death) at run time.
ASSOC_LABEL = {"ru": "ассоциация", "en": "association"}
ASSOC_MAX_MB = 80          # hard limit: bigger files are never downloaded
ASSOC_PICK_MB = 30         # association candidates above this are not selected: keeps the library and the sync small
NAMED: list[tuple[str, str, list[int]]] = [
    # composers (the composition rule is checked per file: composer died <= PD_DEATH_YEAR, or recorded <= CUTOFF_YEAR)
    ("Imre Kálmán", "composer", [4, 10, 21]), ("Modest Mussorgsky", "composer", [44, 86, 139]),
    ("Mikhail Glinka", "composer", [16, 111]),
    ("Pyotr Ilyich Tchaikovsky", "composer", [15, 141, 147, 151, 152, 155, 178]),
    ("Georges Bizet", "composer", [52, 66, 80]), ("Charles Gounod", "composer", [65]),
    ("Franz Schubert", "composer", [58]), ("Niccolò Paganini", "composer", [59]),
    ("Richard Wagner", "composer", [71, 72, 150]), ("Anton Rubinstein", "composer", [35]),
    ("Giacomo Puccini", "composer", [23]), ("Giuseppe Verdi", "composer", [28, 148]),
    ("Alexander Scriabin", "composer", [24]), ("Sergei Rachmaninoff", "composer", [34, 70]),
    ("Nikolai Rimsky-Korsakov", "composer", [140]), ("Frédéric Chopin", "composer", [112, 143]),
    ("Ludwig van Beethoven", "composer", [125, 126, 129]),
    ("Wolfgang Amadeus Mozart", "composer", [123, 130, 190]),
    ("Johann Sebastian Bach", "composer", [124, 135, 159, 182]), ("Joseph Haydn", "composer", [93]),
    ("Giacomo Meyerbeer", "composer", [88]), ("Gioachino Rossini", "composer", [142, 176, 188]),
    ("Hector Berlioz", "composer", [177]), ("Arnold Schoenberg", "composer", [183]),
    ("Anton Bruckner", "composer", [184]), ("Maurice Ravel", "composer", [185]),
    ("Robert Schumann", "composer", [189]), ("Gustav Mahler", "composer", [191]),
    ("Béla Bartók", "composer", [160]), ("George Gershwin", "composer", [137]),
    ("Henry Purcell", "composer", [128]), ("John Dowland", "composer", [170]),
    ("Camille Saint-Saëns", "composer", [132]), ("Anatoly Lyadov", "composer", [33]),
    ("Alexander Alyabyev", "composer", [37]), ("Alexander Dargomyzhsky", "composer", [19]),
    ("Dmitry Bortniansky", "composer", [8]), ("Alexey Lvov", "composer", [29]),
    ("Isaak Dunayevsky", "composer", [85, 144]), ("Rudolf Eilenberg", "composer", [82]),
    ("Fritz Kreisler", "composer", [69]),
    # composers named in the scene texts but missing above (29.11 collection walk; ids from site/data/catalog.json)
    ("Johann Strauss II", "composer", [1085]), ("Richard Strauss", "composer", [1100, 1159]),
    ("Franz Liszt", "composer", [1015, 1022, 1082, 2009, 2056, 2129]), ("Domenico Scarlatti", "composer", [1163, 1164, 1165, 1166, 1167]),
    ("Johannes Brahms", "composer", [1014, 1054, 1083, 1207]), ("George Frideric Handel", "composer", [1113]),
    ("Antonio Vivaldi", "composer", [1229, 2107]), ("Felix Mendelssohn", "composer", [1246]),
    ("Claude Debussy", "composer", [1221]), ("Jacques Offenbach", "composer", [1176]),
    ("Christoph Willibald Gluck", "composer", [1285]), ("Carl Maria von Weber", "composer", [2004]),
    ("Gaetano Donizetti", "composer", [2005]), ("Vincenzo Bellini", "composer", [1122, 2126]),
    ("César Franck", "composer", [1183]), ("Leoš Janáček", "composer", [1001, 1005]),
    ("Alexander Borodin", "composer", [2158]), ("Vasily Kalinnikov", "composer", [2161]),
    ("Alban Berg", "composer", [1240]), ("Carl Ditters von Dittersdorf", "composer", [1208]),
    ("Stephen Foster", "composer", [1212]),
    # Sousa is not named in a scene text; the march / military-band scenes carry him
    ("John Philip Sousa", "composer", [153, 2067, 2068]),
    # performers (the composition must be proved PD from the file: recorded <= CUTOFF_YEAR, or a PD composer named)
    ("Feodor Chaliapin", "performer", [44, 53, 56, 65, 73]), ("Maria Callas", "performer", [23, 66]),
    ("Ivan Kozlovsky", "performer", [28, 58, 141]), ("Vladimir Horowitz", "performer", [24]),
    ("Jascha Heifetz", "performer", [59]), ("Leonid Sobinov", "performer", [63]),
    ("Enrico Caruso", "performer", [134]), ("Marian Anderson", "performer", [79]),
    ("Leopold Stokowski", "performer", [71]), ("Wilhelm Furtwängler", "performer", [125]),
    ("Nadezhda Plevitskaya", "performer", [46]), ("Lidia Ruslanova", "performer", [55]),
    ("Alexandrov Ensemble", "performer", [14, 60, 87]), ("Pyatnitsky Choir", "performer", [62]),
    ("Don Cossack Choir Serge Jaroff", "performer", [37]), ("Leonid Utyosov", "performer", [85]),
    ("Lyubov Orlova", "performer", [144]), ("Yuri Morfessi", "performer", [7, 32]),
    ("Emil Gilels", "performer", [112]), ("Sviatoslav Richter", "performer", [189]),
    ("Mstislav Rostropovich", "performer", [159]), ("Georg Ots", "performer", [4, 52]),
    ("Dmitri Hvorostovsky", "performer", [15, 19, 34]), ("Pavel Lisitsian", "performer", [147]),
    ("Boris Christoff", "performer", [111]), ("Herbert von Karajan", "performer", [129, 148, 183, 184]),
    ("Leonard Bernstein", "performer", [130, 191]), ("Valery Gergiev", "performer", [139, 185]),
    ("Claudio Abbado", "performer", [142]), ("Bing Crosby", "performer", [180]),
    ("Bessie Smith", "performer", [169]), ("Ella Fitzgerald", "performer", [137]),
    ("Louis Armstrong", "performer", [137]), ("Original Dixieland Jass Band", "performer", [42, 166]),
    ("Billy Murray", "performer", [120]), ("John McCormack", "performer", [108]),
    ("Mattia Battistini", "performer", [9]), ("Alla Bayanova", "performer", [45]),
    ("Oscar Peterson", "performer", [136]), ("Clara Rockmore", "performer", [132]),
    ("Julian Bream", "performer", [170]), ("Nikolaus Harnoncourt", "performer", [123]),
    ("Carlos Kleiber", "performer", [126]), ("Georg Solti", "performer", [150, 160]),
    ("Wendy Carlos", "performer", [128]), ("Lucien Boyer", "performer", [64]),
    # free collections on Commons walked as ensembles / performers (the composition is still proved per file;
    # scene ids only choose the host book, the ensembles are not named in a scene text)
    ("United States Marine Band", "performer", [153, 2067, 2068]), ("United States Navy Band", "performer", [153, 2067, 2068]),
    ("Skidmore College Orchestra", "performer", [129, 125]), ("Czech National Symphony Orchestra", "performer", [15, 141]),
    ("Advent Chamber Orchestra", "performer", [123, 130]), ("Kimiko Ishizaka", "performer", [124, 135, 159, 182]),
    ("Paul Pitman", "performer", [112, 143]),
]
NON_MUSIC = re.compile(r"pronunciation|interview|speech|lecture|interviu|xeno-canto|\bXC\d+|podcast|spoken|"
                       r"\bLL-Q|birdsong|audiobook|librivox|inleiding|introduction|\btalk\b|\brede\b|vortrag|trailer", re.I)
STOP = set("op no bwv the and for des der die von van con fur aus mit part ogg oga opus flac mp3 wav webm "
           "performed by version recording audio excerpt extract movement mvt from with in of de la le".split())
NAME_PARTICLES = {"van", "von", "de", "di", "da", "the", "of", "la", "le", "und", "and"}


def fold(s: str) -> str:
    """Lower case, accents stripped: 'Kálmán' -> 'kalman'."""
    import unicodedata
    return "".join(ch for ch in unicodedata.normalize("NFKD", (s or "").lower()) if not unicodedata.combining(ch))


def name_tokens(label: str) -> list[str]:
    return [t for t in re.findall(r"[a-zа-яё0-9]{2,}", fold(label)) if t not in NAME_PARTICLES]


def person_mentioned(p: dict, text: str) -> bool:
    """True when the file text names the person: the family name (long or composer) or every name token."""
    have = tokens(fold(text))
    for variant in p["variants"]:  # each variant is the token list of one label or alias
        if not variant:
            continue
        family = variant[-1]
        fam = {family} | {translit(family)}
        if fam & have and (len(family) >= 7 or p["role"] == "composer" and len(family) >= 4):
            return True
        if all(({t} | {translit(t)}) & have for t in variant) and len(variant) >= 2:
            return True
    return False


def year_of(date: str) -> int | None:
    m = re.search(r"\b(1[5-9]\d\d|20[0-2]\d)\b", date or "")
    return int(m.group(1)) if m else None


TRAD_RE = re.compile(r"\b(traditional|trad\.|folk[ -]?(song|tune|melody|air)s?|volkslied\w*|volksweise|anonymous|"
                     r"anon\.|spiritual|chanson populaire|canci[oó]n popular|народн\w+|духовн\w+ стих)", re.I)
ARR_RE = re.compile(r"\b(arr\.|arranged|arrangement|arrangiert|bearb\.|transcr\w*|обр\.|аранжир\w+|переложени\w+)", re.I)
# Named PD composers with works whose words are by authors who died after PD_DEATH_YEAR. A song is one work with its
# words (2011/77 art. 1(7): the term runs from the last of composer and lyricist), so an instrumental cover of such a
# song is out too. "only": the file name must name a work known to be clear; "bad": these works are out. File name only
# (descriptions carry upload dates such as "September").
LATE_TEXTS = {
    # Ira Gershwin d.1983, Irving Caesar d.1996, Buddy DeSylva d.1950: only the instrumental concert works are clear
    "George Gershwin": {"only": r"rhapsody|prelude|concerto|american in paris|cuban overture|lullaby"},
    # Isakovsky d.1973, Matusovsky d.1990, Dykhovichny d.1963; Lebedev-Kumach d.1949 and D'Aktil d.1950 clear
    "Isaak Dunayevsky": {"only": r"lebedev|лебедев|aktil|актил|overture|увертюр|suite|сюит"},
    "Richard Strauss": {"bad": r"vier letzte|four last|beim schlafengehen|daphne|danae|friedenstag"},  # Hesse 1962, Gregor 1960
    "Maurice Ravel": {"bad": r"don quichotte|sh[eé]h[eé]razade.*(asie|fl[uû]te|indiff[eé]rent)"},      # Morand 1976, Klingsor 1966
}
# Wikidata search resolved these names to someone else (2026-11-29 run: "Mikhail Glinka" -> a person who died 2022)
DEATH_PIN = {"Mikhail Glinka": 1857}


def late_text(p: dict, fname: str) -> bool:
    """True when the file is a work of p whose words are by an author who died after PD_DEATH_YEAR (LATE_TEXTS)."""
    rule = LATE_TEXTS.get(p.get("name") or p.get("label"))
    if not rule:
        return False
    f = fold(fname)
    if "only" in rule:
        return not re.search(rule["only"], f, re.I)
    return bool(re.search(rule["bad"], f, re.I))


def assoc_work_pd(meta: dict, composers: list[dict]) -> tuple[bool | None, str]:
    """Composition PD for an association candidate under the EU rule, proved from the file itself.

    - every composer-role person the file names died <= PD_DEATH_YEAR, and none of them is known for texts by a later
      author in this work (LATE_TEXTS) -> True "composer X d.Y";
    - a named composer who died later -> False;
    - no composer named, but the file says traditional / folk / spiritual (and no unverified arranger) -> True;
    - else None: the composer is not identified (a recording date no longer proves anything).
    """
    text = " ".join([meta.get("file", ""), meta.get("desc", ""), meta.get("artist", "")])
    named = [p for p in composers if p["role"] == "composer" and person_mentioned(p, text)]
    late = [p for p in named if p.get("died") is not None and p["died"] > PD_DEATH_YEAR]
    dead = [p for p in named if p.get("died") is not None and p["died"] <= PD_DEATH_YEAR]
    if late:
        # a late composer next to a PD one may be the performer or the arranger (Kreisler plays Bach / arranges Weber)
        why = f"composer {late[0]['label']} d.{late[0]['died']} > {PD_DEATH_YEAR}"
        return (None, why + " (also named: " + dead[0]["label"] + ")") if dead else (False, why)
    if dead:
        risky = [p for p in dead if late_text(p, meta.get("file", ""))]
        if risky:
            return None, f"words of this {risky[0]['label']} work by an author who died after {PD_DEATH_YEAR}"
        return True, "composer " + ", ".join(f"{p['label']} d.{p['died']}" for p in dead)
    if TRAD_RE.search(text):
        if ARR_RE.search(text):
            return None, "traditional, arranger not verified"
        return True, "traditional"
    return None, "composer not identified"


def assoc_check(meta: dict, person: dict, composers: list[dict]) -> dict | None:
    """Decide one Commons file for one named person; None = not eligible (reason in 'why' when returned as dict)."""
    f = meta["file"]
    if not f.lower().endswith(AUDIO_EXT) or PRONUNCIATION.match(f) or NON_MUSIC.search(f + " " + meta.get("credit", "")):
        return None
    if (meta.get("size") or 0) < 300_000 or (meta.get("size") or 0) > ASSOC_PICK_MB * 1_000_000:
        return None
    if not licence_ok(meta.get("licence", "")):
        return None
    if not person_mentioned(person, " ".join([f, meta.get("desc", ""), meta.get("artist", "")])):
        return None
    ok, basis = assoc_work_pd(meta, composers)
    if ok is not True:
        return None
    return {"work_pd": True, "work_pd_basis": basis}


def work_key(fname: str, names: set[str]) -> str:
    base = fold(re.sub(r"\.\w{2,4}$", "", fname))
    toks = [t for t in re.findall(r"[a-zа-яё0-9]+", base) if not re.fullmatch(r"1[5-9]\d\d|20[0-2]\d", t)
            and t not in STOP and t not in names and translit(t) not in names]
    return " ".join(sorted(set(toks)))


def dup_key(fname: str) -> str:
    return " ".join(sorted(set(re.findall(r"[a-zа-яё0-9]+", fold(re.sub(r"\.\w{2,4}$", "", fname))))))


def select_variety(rows: list[dict], cap: int, per_work: int = 2) -> list[dict]:
    """Round-robin over distinct works: one recording per work first, then a second (per_work) if room remains."""
    buckets: dict[str, list[dict]] = {}
    for r in rows:
        buckets.setdefault(r["work_key"], []).append(r)
    out: list[dict] = []
    for rnd in range(per_work):
        for k in sorted(buckets):
            if len(out) >= cap:
                return out
            if rnd < len(buckets[k]):
                out.append(buckets[k][rnd])
    return out


FORMAT_RANK = {".ogg": 0, ".oga": 0, ".opus": 0, ".mp3": 1, ".webm": 2, ".flac": 3, ".wav": 4}


def resolve_person(name: str, role: str, scenes: list[int]) -> dict | None:
    hits = get(WD_API, action="wbsearchentities", search=name, language="en", uselang="en",
               type="item", limit=6).get("search", [])
    if not hits:
        return None
    ents = get(WD_API, action="wbgetentities", ids="|".join(h["id"] for h in hits),
               props="claims|labels|aliases", languages="ru|en").get("entities", {})
    for h in hits:
        e = ents.get(h["id"]) or {}
        claims = e.get("claims", {})
        kinds = {((c.get("mainsnak", {}).get("datavalue") or {}).get("value") or {}).get("id") for c in claims.get("P31", [])}
        if "Q5" not in kinds and not (kinds & {"Q215380", "Q2088357", "Q9248094", "Q5741069", "Q56850545", "Q1076486"}):
            continue  # a human, or a musical group / choir / ensemble
        lab = {k: (e.get("labels", {}).get(k) or {}).get("value") for k in ("en", "ru")}
        aliases = [a["value"] for a in (e.get("aliases", {}).get("en") or [])[:6]]
        variants = [name_tokens(x) for x in [name, lab["en"], lab["ru"], *aliases] if x]
        died = DEATH_PIN.get(name, death_years([h["id"]]).get(h["id"]))
        return {"name": name, "role": role, "qid": h["id"], "label": lab["en"] or name, "label_ru": lab["ru"],
                "died": died, "scenes": scenes, "variants": [v for v in variants if v],
                "terms": list(dict.fromkeys(x for x in [lab["en"] or name, lab["ru"]] if x))}
    return None


# Free collections that Wikidata does not type as a person / music group (or does not have at all) are listed
# explicitly: extra search terms and name variants. Only these names get the synthetic record (no QID, no death
# year), so a typo in NAMED still shows up as "unresolved" instead of being admitted silently.
COLLECTIONS: dict[str, dict] = {
    "United States Marine Band": {"terms": ["U.S. Marine Band"], "aliases": ["The President's Own"]},
    "United States Navy Band": {"terms": ["U.S. Navy Band"], "aliases": ["Navy Band"]},
    "Skidmore College Orchestra": {},
    "Czech National Symphony Orchestra": {},
    "Advent Chamber Orchestra": {},
    "Paul Pitman": {},
}


def collection_person(name: str, role: str, scenes: list[int]) -> dict | None:
    cfg = COLLECTIONS.get(name)
    if cfg is None:
        return None
    names = [name, *cfg.get("terms", []), *cfg.get("aliases", [])]
    return {"name": name, "role": role, "qid": None, "label": name, "label_ru": None, "died": None,
            "scenes": scenes, "variants": [v for v in (name_tokens(x) for x in names) if v],
            "terms": list(dict.fromkeys([name, *cfg.get("terms", [])]))}


def search_terms(p: dict) -> list[str]:
    """Commons search terms of a person: the seed name first (files carry it even when the Wikidata label differs,
    e.g. 'Kimiko Ishizaka' vs 'Kimiko Douglass-Ishizaka'), then the resolved labels."""
    return list(dict.fromkeys([p["name"], *p["terms"]]))


def search_files(term: str, pages: int, cache: dict) -> list[str]:
    out = []
    for i in range(pages):
        key = f"{term}|{i}"
        if key not in cache:
            res = get(CM_API, action="query", list="search", srnamespace=6, srlimit=50, sroffset=i * 50,
                      srsearch=f"{term} filetype:audio")
            cache[key] = [r["title"].removeprefix("File:") for r in res.get("query", {}).get("search", [])]
        out += cache[key]
        if len(cache[key]) < 50:
            break
    return out


def cmd_associate(a) -> None:
    global PACE
    PACE = max(PACE, a.pace)
    cat = json.loads(SITE_CATALOG.read_text())
    scenes = {s["id"]: s for s in cat["scenes"]}
    cache_path = Path(a.cache) if a.cache else None
    cache: dict = json.loads(cache_path.read_text()) if cache_path and cache_path.exists() else {}
    people_path = Path(a.cache + ".people") if a.cache else None
    people: dict = json.loads(people_path.read_text()) if people_path and people_path.exists() else {}
    for name, role, sc in NAMED:
        if name not in people:
            people[name] = resolve_person(name, role, sc)
            if people_path:
                people_path.write_text(json.dumps(people, ensure_ascii=False))
    for name, role, sc in NAMED:
        if not people.get(name):
            people[name] = collection_person(name, role, sc)
    unresolved = [n for n, p in people.items() if not p]
    persons = [p for p in people.values() if p]
    for p in persons:
        print(f"  {p['name']:<32} {p['qid'] or '-':<10} {p['label_ru'] or '-':<28} d.{p['died']}", file=sys.stderr)
    if unresolved:
        print("unresolved on Wikidata:", unresolved, file=sys.stderr)
    files: dict[str, set[str]] = {}
    for p in persons:
        found = []
        for term in search_terms(p):
            found += search_files(term, a.pages, cache)
        if cache_path:
            cache_path.write_text(json.dumps(cache, ensure_ascii=False))
        for f in dict.fromkeys(found):
            if f.lower().endswith(AUDIO_EXT) and not PRONUNCIATION.match(f):
                files.setdefault(f, set()).add(p["name"])
        print(f"{p['name']}: {len(set(found))} search hits", file=sys.stderr)
    info = {}
    names = sorted(files)
    for i in range(0, len(names), 40):
        info.update(commons_info(names[i:i + 40]))
    by_name = {p["name"]: p for p in persons}
    direct = {c["id"] for row in json.loads(CANDIDATES.read_text())["scenes"].values()
              for c in row["candidates"] if c.get("licence_pass")} if CANDIDATES.exists() else set()
    eligible: dict[str, dict] = {}
    for f, who in files.items():
        meta = {"file": f, **(info.get(f) or {})}
        for n in sorted(who):
            chk = assoc_check(meta, by_name[n], persons)
            if not chk:
                continue
            cid = "c" + hashlib.sha1(f.encode()).hexdigest()[:10]
            row = eligible.setdefault(f, {**meta, **chk, "id": cid, "grade": "association", "rank": 1,
                                          "licence_pass": True, "sources": []})
            row["sources"].append({"name": n, "role": by_name[n]["role"], "qid": by_name[n]["qid"],
                                   "scenes": by_name[n]["scenes"]})
    # near-duplicates: same sha1 or the same normalised title; keep the better format
    seen: dict[str, dict] = {}
    for r in sorted(eligible.values(), key=lambda r: (FORMAT_RANK.get(Path(r["file"]).suffix.lower(), 9), r["size"], r["file"])):
        k = r.get("sha1") or ""
        d = dup_key(r["file"])
        if r["id"] in direct or (k and k in seen) or d in seen:
            continue
        seen[d] = r
        if k:
            seen[k] = r
    uniq = {id(r): r for r in seen.values()}.values()
    # per person: variety across works, capped; a file linked to several people counts for each
    chosen: dict[str, dict] = {}
    per_person: dict[str, int] = {}
    for p in persons:
        mine = [r for r in uniq if any(s["name"] == p["name"] for s in r["sources"])]
        nm = {t for v in p["variants"] for t in v}
        for r in mine:
            r["work_key"] = work_key(r["file"], nm)
        mine.sort(key=lambda r: (FORMAT_RANK.get(Path(r["file"]).suffix.lower(), 9), r["file"]))
        pick = select_variety(mine, a.per_composer if p["role"] == "composer" else a.per_performer)
        per_person[p["name"]] = len(pick)
        for r in pick:
            chosen[r["id"]] = r
    rows = sorted(chosen.values(), key=lambda r: (r["sources"][0]["name"], r["file"]))
    for r in rows:
        r.pop("work_key", None)
        r["status"] = "association-auto"
        r["match"] = "association"
        # link each file to its source scenes; the first scene whose book is least used so far carries it
    prev = json.loads(CANDIDATES.read_text())
    prev["associations"] = {"label": ASSOC_LABEL, "people": {p["name"]: {k: p[k] for k in
                            ("role", "qid", "label", "label_ru", "died", "scenes")} for p in persons},
                            "rows": rows}
    CANDIDATES.write_text(json.dumps(prev, ensure_ascii=False, indent=1, sort_keys=True) + "\n")
    manual = json.loads(REVIEW.read_text()) if REVIEW.exists() else {"accept": [], "reject": []}
    auto = set(manual.get("auto_association", []))
    manual["auto_association"] = sorted(r["id"] for r in rows)   # regenerated each run; manual overrides use accept/reject
    REVIEW.write_text(json.dumps(manual, indent=1, sort_keys=True) + "\n")
    print(f"{len(rows)} association recordings for {sum(1 for v in per_person.values() if v)}/{len(persons)} people; "
          f"{sum(1 for r in rows if r['id'] not in auto)} newly auto-accepted", file=sys.stderr)
    print(CANDIDATES)


def accepted_associations() -> list[dict]:
    """Association rows that are auto-accepted (review.json 'auto_association') or accepted by id, and not rejected.

    Licence and composition checks are re-applied here (the composition under the EU rule, so rows found under the
    older US date test drop out), so a hand-edited review.json cannot admit an ineligible file.
    """
    if not CANDIDATES.exists():
        return []
    block = json.loads(CANDIDATES.read_text()).get("associations") or {}
    manual = json.loads(REVIEW.read_text()) if REVIEW.exists() else {}
    ok_ids = set(manual.get("auto_association", [])) | {k for k in manual.get("accept", []) if ":" not in k}
    rej = set(manual.get("reject", []))
    persons = people_from_block(block)
    out = []
    for r in block.get("rows", []):
        if r["id"] in ok_ids and r["id"] not in rej and r.get("licence_pass") and licence_ok(r.get("licence", "")):
            v, basis = assoc_verdict(r, persons)
            if v is True:
                out.append({**r, "work_pd_basis": basis})
    return out


def assoc_title_suffix(c: dict) -> str:
    """Stream-title / credits suffix: the association label, plus attribution for BY / BY-SA."""
    lic = c.get("licence") or ""
    s = f"{ASSOC_LABEL['ru']} / {ASSOC_LABEL['en']}"
    if re.search(r"\bby\b", lic, re.I) and not re.match(r"pd|public|cc0", lic, re.I):
        who = first_line(c.get("artist")) or first_line(c.get("credit"))
        s += f" · {lic}" + (f": {who}" if who else " (see credits)")
    return s


def first_line(s: str | None) -> str:
    return (s or "").strip().splitlines()[0].strip() if (s or "").strip() else ""


# --------------------------------------------------------------------------- fetch

def ffprobe_dur(p: Path) -> float | None:
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(p)],
                       capture_output=True, text=True)
    try:
        return float(r.stdout.strip())
    except ValueError:
        return None


def _same_revision(c: dict, record: dict) -> bool:
    # Candidate IDs come from filenames. A new Commons upload can keep the same name.
    return bool(c.get("sha1")) and c["sha1"] == record.get("sha1")


def cmd_fetch(a) -> None:
    LIBRARY.mkdir(parents=True, exist_ok=True)
    fetched = json.loads(FETCHED.read_text()) if FETCHED.exists() else {}
    todo = [(int(sid), c) for sid, c in accepted().items()]
    direct_ids = {c["id"] for _, c in todo}
    todo += [(assoc_scene(c), c) for c in accepted_associations() if c["id"] not in direct_ids]
    todo.sort(key=lambda t: (t[1].get("match") == "association", t[0], t[1]["id"]))  # direct matches first
    for n, (sid, c) in enumerate(todo):
        ext = Path(c["file"]).suffix.lower()
        dst = LIBRARY / f"{c['id']}{ext}"
        cached = fetched.get(c["id"], {})
        if cached.get("skip") or (_same_revision(c, cached) and dst.exists()):
            continue
        if (c.get("size") or 0) > a.max_mb * 1_000_000:
            print(f"skip #{sid} {c['file']}: {c['size'] / 1e6:.0f} MB > {a.max_mb} MB", file=sys.stderr)
            fetched[c["id"]] = {"scene": sid, "skip": f"size {c['size'] / 1e6:.0f} MB > {a.max_mb} MB"}
            continue
        body = download(c["url"])
        if body is None:
            print(f"download failed #{sid} {c['file']}", file=sys.stderr)
            continue
        got = hashlib.sha1(body).hexdigest()
        if got != c["sha1"]:
            print(f"sha1 mismatch #{sid} {c['file']}: {got} != {c['sha1']}", file=sys.stderr)
            continue
        # Keep the previous recording intact until its replacement is ready.
        with tempfile.TemporaryDirectory(dir=LIBRARY) as staging:
            pending = Path(staging) / dst.name
            pending.write_bytes(body)
            dur = ffprobe_dur(pending)
            if c.get("match") == "association" and not (MIN_TRACK_S <= (dur or 0) <= MAX_TRACK_S):
                fetched[c["id"]] = {"scene": sid, "skip": f"duration {dur and round(dur)} s outside {MIN_TRACK_S}-{MAX_TRACK_S} s"}
                print(f"skip #{sid} {c['file']}: duration {dur and round(dur)} s", file=sys.stderr)
                continue
            pending.replace(dst)
        fetched[c["id"]] = {"scene": sid, "path": str(dst.relative_to(RADIO)), "dur": dur, "sha1": got}
        print(f"[{n + 1}/{len(todo)}] #{sid} {dst.name} {dur and round(dur)} s", file=sys.stderr)
        if n % 20 == 0:
            FETCHED.write_text(json.dumps(fetched, indent=1, sort_keys=True) + "\n")
        time.sleep(1.0)
    FETCHED.write_text(json.dumps(fetched, indent=1, sort_keys=True) + "\n")
    print(FETCHED)


MIN_TRACK_S, MAX_TRACK_S = 40, 1200   # station.json rules min_track_s / max_track_s


def download(url: str) -> bytes | None:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    for attempt in range(6):
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001 - 429 etc.: back off, then give up on this file
            time.sleep(backoff(e, attempt))
    return None


def assoc_scene(c: dict) -> int:
    """The source scene that carries an association file: the first one of its first source."""
    return int(c["sources"][0]["scenes"][0])


# --------------------------------------------------------------------------- catalog

_AUDIO: dict | None = None


def timing(f: dict) -> dict:
    """Slot length and audio facts for a fetched file. With radio/analyze.py data the slot is the cued span
    (leading/trailing silence trimmed) and the playout gets static gain + channel-layout repair."""
    global _AUDIO
    if _AUDIO is None:
        _AUDIO = {}
        for p in (DATA / "audio.json", SHELLAC78_AUDIO):   # local library + host-measured 78 RPM sides
            if p.exists():
                _AUDIO.update(json.loads(p.read_text()))
    a = _AUDIO.get(f["path"]) or {}
    fallback = {"dur": int(round(f["dur"]))}
    if not a.get("ok") or a.get("cue_out") is None:
        return fallback
    if f.get("sha1"):  # Local Commons files use analyze.py's cache key. Archival sides live on the host.
        try:
            st = (RADIO / f["path"]).stat()
        except OSError:
            return fallback
        if a.get("size") != st.st_size or a.get("mtime") != st.st_mtime_ns:
            return fallback
    out = {"dur": max(1, int(round(a["cue_out"] - a["cue_in"]))), "cue_in": a["cue_in"],
           "lufs": a["I"], "tp": a["TP"], "lra": a.get("LRA"), "layout": a["layout"], "ch": a.get("ch")}
    if a.get("outro_type"):
        out["outro_type"] = a["outro_type"]
    if a.get("fade_start") is not None:
        out["fade_start"] = round(max(0.0, float(a["fade_start"]) - float(a["cue_in"])), 2)
    return out


_REC_YEAR_RE = re.compile(r"(?<!\d)(19[2-9]\d|20[0-2]\d)(?!\d)")
_US_GOV_RE = re.compile(r"navy|marine|army|air force|coast guard|military|usaf|united states", re.I)


def commons_rights_scope(c: dict, rec_year_hint: int | None = None) -> str:
    """17 USC 1401 guard for Commons files: CC0/CC-BY/CC-BY-SA and US-Gov works are 'world'; non-CC 'Public domain'
    transfers carrying an explicit post-US_RECORDING_YEAR (1926..1995) recording date are EU-PD ('eu') only."""
    lic = str(c.get("licence") or "")
    if re.search(r"cc0|cc[ -]by", lic, re.I):
        return "world"
    who = f"{c.get('artist') or ''} {c.get('credit') or ''} {c.get('file') or ''}"
    if _US_GOV_RE.search(who):
        return "world"
    ty = [int(y) for y in _REC_YEAR_RE.findall(c.get("file") or "") if US_RECORDING_YEAR < int(y) <= 1995]
    if ty or (rec_year_hint is not None and US_RECORDING_YEAR < rec_year_hint <= 1995):
        return "eu"
    return "world"


def merge_overlay(base: dict, over: dict) -> dict:
    """JSON Merge Patch (RFC 7396): dicts merge key by key, null deletes the key, any other value replaces it."""
    out = dict(base)
    for k, v in over.items():
        if v is None:
            out.pop(k, None)
        elif isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = merge_overlay(out[k], v)
        else:
            out[k] = v
    return out


def radio_station(playlists: list, audio: dict) -> dict:
    """radio/station.json = rotator/station.json with thin pools widened to "*", then radio/station.overlay.json.
    The overlay holds every radio-only setting (dsp, xfade, per-program wide / max_track_s): edit it, not
    station.json, which `catalog` rebuilds. An overlay program the rotator station lacks is an error."""
    st = json.loads(ROT_STATION.read_text())
    st["station"] = st["station"] + "-radio"
    # a program whose own pools hold under MIN_POOL_S of audio would repeat within the hour: widen it
    pool_ids = {p["key"]: p["ids"] for p in playlists}
    for key, prog in st["programs"].items():   # a program's 78 RPM shelf is its own music
        if prog["pools"] != ["*"] and SHELLAC78_POOL + key in pool_ids:
            prog["pools"] = prog["pools"] + [SHELLAC78_POOL + key]
    for prog in st["programs"].values():
        if prog["pools"] == ["*"]:
            continue
        ids = {i for k in prog["pools"] for i in pool_ids.get(k, [])}
        if sum(audio[i]["dur"] for i in ids) < MIN_POOL_S:
            prog["pools"] = ["*"]
    if RADIO_OVERLAY.is_file():
        over = json.loads(RADIO_OVERLAY.read_text())
        unknown = sorted(set(over.get("programs", {})) - set(st["programs"]))
        if unknown:
            sys.exit(f"{RADIO_OVERLAY.name}: programs not in {ROT_STATION.name}: {unknown}")
        st = merge_overlay(st, over)
    # the rotator draws "wide" from its pools minus the core, so over a "*" core it is empty: drop it, and a
    # program whose own pools grow past MIN_POOL_S later gets its overlay wide share back by itself
    for prog in st["programs"].values():
        if prog["pools"] == ["*"]:
            prog.pop("wide", None)
    return st


def shellac78_audio() -> dict:
    """radio/data/shellac78.json rows -> catalog "videos" entries (credits, licence basis, rights_scope, program)."""
    if not SHELLAC78.exists():
        return {}
    out = {}
    for gid, r in json.loads(SHELLAC78.read_text())["rows"].items():
        if not r.get("dur"):
            continue
        ext = Path(r["src"]).suffix or ".mp3"
        stream_title = (f"{r['performer']} - {r['title']}" if r.get("performer") else r["title"]) + ext
        out[gid] = {
            **timing({"path": r["src"], "dur": r["dur"]}), "playable": True, "src": r["src"], "title": stream_title,
            "music": r.get("work_title") or r["title"],
            "licence": "Public domain", "licence_url": PDM_URL, "artist": r["performer"],
            "credit": r["writers_credit"] or r["writers"], "page": r["page"], "work_year": r["year"],
            "match": "shellac78", "program": r["program"], "rights_scope": r["rights_scope"],
            "licence_basis": r["licence_basis"], "writers": r["writers"], "label": r["label"],
            "matrix": r["matrix"], "catalog_no": r.get("catalog_no", ""),
            "genre": r.get("genre", ""), "language": r.get("language", ""), "host_only": True,
            **({"source": r["source"]} if r.get("source") else {}),
        }
    return out


def cmd_catalog(a) -> None:
    site = json.loads(SITE_CATALOG.read_text())
    fetched = json.loads(FETCHED.read_text()) if FETCHED.exists() else {}
    acc = accepted()
    audio, scene_audio = {}, {}
    for sid, c in acc.items():
        f = fetched.get(c["id"])
        if not f or not f.get("dur") or not _same_revision(c, f):
            continue
        audio[c["id"]] = {
            **timing(f), "playable": True, "src": f["path"], "title": c["file"],
            "licence": c.get("licence"), "licence_url": c.get("licence_url"), "artist": c.get("artist"),
            "credit": c.get("credit"), "page": c.get("page"), "work_year": c.get("age_year"),
            "match": c["match"], "rights_scope": commons_rights_scope(c),
        }
        scene_audio[int(sid)] = c["id"]
    # association recordings: one synthetic scene each (id >= ASSOC_SCENE_BASE), linked to its source scenes.
    # The source scene whose book carries the fewest association files so far hosts it, which spreads the
    # books the rotator separates on; direct matches keep their own scenes and are never displaced.
    assoc_scenes, assoc_by_scene = [], {}
    site_by_id = {s["id"]: s for s in site["scenes"]}
    book_load: dict = {}
    for c in sorted(accepted_associations(), key=lambda c: c["id"]):
        f = fetched.get(c["id"])
        if not f or not f.get("dur") or not _same_revision(c, f) or c["id"] in audio:
            continue
        linked = sorted({sc for src in c["sources"] for sc in src["scenes"] if sc in site_by_id})
        if not linked:
            continue
        host = min(linked, key=lambda sc: (book_load.get(site_by_id[sc].get("book"), 0), sc))
        book_load[site_by_id[host].get("book")] = book_load.get(site_by_id[host].get("book"), 0) + 1
        who = ", ".join(dict.fromkeys(src["name"] for src in c["sources"]))
        wy = year_of(c.get("date", ""))
        audio[c["id"]] = {
            **timing(f), "playable": True, "src": f["path"], "title": c["file"],
            "licence": c.get("licence"), "licence_url": c.get("licence_url"), "artist": c.get("artist"),
            "credit": c.get("credit"), "page": c.get("page"), "work_year": wy,
            "match": "association", "association": True, "of_names": who, "of_scenes": linked,
            "title_suffix": assoc_title_suffix(c), "rights_scope": commons_rights_scope(c, wy),
        }
        h = site_by_id[host]
        assoc_scenes.append({
            "id": ASSOC_SCENE_BASE + len(assoc_scenes), "author": h.get("author"), "book": h.get("book"),
            "chapter": h.get("chapter"), "grade": "association", "assoc": True, "of": linked, "host": host,
            "music": Path(c["file"]).stem, "scene": f"{ASSOC_LABEL['ru']}: {who}", "rec": None,
            "year": h.get("year"), "vid": c["id"]})
        assoc_by_scene.setdefault(h.get("book"), []).append(c["id"])
    scenes = []
    for s in site["scenes"]:
        s2 = {k: v for k, v in s.items() if k != "vid"}
        s2["vid"] = scene_audio.get(s["id"])
        scenes.append(s2)
    scenes += assoc_scenes
    by_vid = {}
    for s in site["scenes"]:
        if s.get("vid"):
            by_vid.setdefault(s["vid"], []).append(s["id"])
    playlists = []
    for p in site["playlists"]:
        ids = []
        for vid in p["ids"]:
            for sid in by_vid.get(vid, []):
                aid = scene_audio.get(sid)
                if aid and aid not in ids:
                    ids.append(aid)
        for s in site["scenes"]:  # scenes lost on video but found as audio, matched by book
            if not s.get("vid") and s.get("book") == p.get("about") and scene_audio.get(s["id"]) not in (None, *ids):
                ids.append(scene_audio[s["id"]])
        for aid in assoc_by_scene.get(p.get("about"), []):  # associations ride in the playlist of their host book
            if aid not in ids:
                ids.append(aid)
        playlists.append({k: v for k, v in p.items() if k not in ("ids", "dur")} | {
            "ids": ids, "dur": sum(audio[i]["dur"] for i in ids)})
    # an association also rides in every playlist that holds one of the scenes it is associated with (the scene's
    # video is in the playlist), not only in the playlist about its host book: programs get their own repertoire
    for p, sp in zip(playlists, site["playlists"]):
        p_scenes = {sid for vid in sp["ids"] for sid in by_vid.get(vid, [])}
        for aid, a_ in audio.items():
            if a_.get("association") and aid not in p["ids"] and p_scenes.intersection(a_.get("of_scenes", [])):
                p["ids"].append(aid)
        p["dur"] = sum(audio[i]["dur"] for i in p["ids"])
    # Archival 78 RPM sides: one radio-only playlist per program (S78-<program>, joined to that program's pools by
    # radio_station); "shelf" sides fall through to the shelf below. Their files live on the host only.
    s78 = shellac78_audio()
    audio.update(s78)
    # Apply exact, source-backed identity corrections before catalogue and credits are emitted.
    correction_path = Path(__file__).with_name("recording_corrections.py")
    correction_spec = importlib.util.spec_from_file_location("radio_recording_corrections", correction_path)
    corrections = importlib.util.module_from_spec(correction_spec)
    correction_spec.loader.exec_module(corrections)
    correction_manifest = json.loads(corrections.MANIFEST.read_text())
    corrections.apply(audio, manifest=correction_manifest)
    # Public literary matching includes the corrected composer and work title.
    cc0_composer_credits = {
        entry['id'] for entry in correction_manifest['corrections']
        if entry['catalog']['after'].get('licence') == 'CC0'
        and entry['catalog']['after'].get('writers') and entry['catalog']['after'].get('music')
    }
    by_prog: dict = {}
    for gid, v in sorted(s78.items()):
        if v["program"] != "shelf":
            by_prog.setdefault(v["program"], []).append(gid)
    for prog, ids in sorted(by_prog.items()):
        playlists.append({"key": SHELLAC78_POOL + prog, "name": f"Shellac 78 · {prog}", "kind": "S78", "about": None,
                          "radio_only": True, "program": prog, "n": len(ids), "ids": ids,
                          "dur": sum(audio[i]["dur"] for i in ids)})
    # every recording no playlist holds (mostly associations of books without a playlist) goes to a radio-only
    # shelf, so "*" programs reach it; without this most of the library never airs
    held = {i for p in playlists for i in p["ids"]}
    orphans = sorted(i for i in audio if i not in held)
    if orphans:
        playlists.append({"key": "SHELF", "name": "Полка", "kind": "SHELF", "about": None, "radio_only": True,
                          "n": len(orphans), "ids": orphans, "dur": sum(audio[i]["dur"] for i in orphans)})
    body = {"schema": "readaudiotistia.radio-catalog/1", "cutoff_year": CUTOFF_YEAR,
            "playlists": playlists, "scenes": scenes, "videos": audio}
    body["inputs_sha256"] = hashlib.sha256(json.dumps(body, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    # --stage DIR: write catalog.json, station.json and radio-credits.json there (a dry build for review / audit);
    # the live radio/data/catalog.json, radio/station.json and site/data stay untouched
    stage = Path(a.stage) if getattr(a, "stage", None) else None
    cat_p = stage / "catalog.json" if stage else DATA / "catalog.json"
    st_p = stage / "station.json" if stage else RADIO / "station.json"
    cat_p.parent.mkdir(parents=True, exist_ok=True)
    cat_p.write_text(json.dumps(body, ensure_ascii=False, indent=1, sort_keys=True) + "\n")
    st_p.write_text(json.dumps(radio_station(playlists, audio), ensure_ascii=False, indent=1) + "\n")
    # public credits for the site: every file with its licence and source page
    by_audio = {v: k for k, v in scene_audio.items()}
    scene_by_id = {s["id"]: s for s in site["scenes"]}
    credits = []
    for aid, a_ in sorted(((k, v) for k, v in audio.items() if not v.get("association") and v["match"] != "shellac78"),
                          key=lambda kv: by_audio[kv[0]]):
        sc = scene_by_id.get(by_audio[aid], {})
        credits.append({"id": aid, "file": a_["title"], "artist": a_["artist"], "licence": a_["licence"],
                        "licence_url": a_["licence_url"], "page": a_["page"], "work_year": a_["work_year"],
                        "scene": sc.get("id"), "book": sc.get("book"),
                        "music": a_.get("music") or Path(a_["title"]).stem})
    for sc in assoc_scenes:  # associations come after every direct match
        a_ = audio[sc["vid"]]
        credits.append({"id": sc["vid"], "file": a_["title"], "artist": a_["artist"], "licence": a_["licence"],
                        "licence_url": a_["licence_url"], "page": a_["page"], "work_year": a_["work_year"],
                        "scene": sc["host"], "book": sc["book"],
                        "music": a_.get("music") or Path(a_["title"]).stem,
                        "association": True, "association_of": a_["of_names"], "association_scenes": sc["of"],
                        "attribution": a_["title_suffix"].split(" · ", 1)[1] if " · " in a_["title_suffix"] else None})
    for gid, a_ in sorted(s78.items()):  # Archival 78 RPM sides last: performer, writers, label / matrix, licence basis
        credits.append({"id": gid, "file": a_["title"], "music": a_["music"], "artist": a_["artist"],
                        "licence": a_["licence"], "licence_url": a_["licence_url"], "page": a_["page"],
                        "work_year": a_["work_year"], "writers": a_["credit"], "composer": a_["writers"],
                        "label": a_["label"], "matrix": a_["matrix"], "catalog_no": a_.get("catalog_no", ""),
                        "licence_basis": a_["licence_basis"], "rights_scope": a_["rights_scope"],
                        "source": a_.get("source") or "Archival 78 RPM Collection"})
    # Reviewed Commons credits keep contributor provenance separately from
    # performers, and retain a recording's regional/review classification.
    for row in credits:
        recording = audio[row["id"]]
        if row["id"].startswith("c") and recording.get("metadata_correction"):
            row["source_credit"] = recording.get("credit", "")
            row["rights_scope"] = recording["rights_scope"]
            if "licence_basis" in recording:
                row["licence_basis"] = recording["licence_basis"]
            if recording.get("licence") == "EFF Open Audio License 1.0.1" and "oal_notice" in recording:
                row["oal_notice"] = recording["oal_notice"]
            if (row['id'] in cc0_composer_credits and recording.get('licence') == 'CC0'):
                row['composer'] = recording['writers']
            if recording.get("licence") == "CC BY-SA 2.0" and "cc_sa_notice" in recording:
                row["composer"] = recording.get("writers")
                row["cc_sa_notice"] = recording["cc_sa_notice"]
    site_data = stage if stage else APP / "site/data"
    (site_data / "radio-credits.json").write_text(json.dumps(
        {"cutoff_year": CUTOFF_YEAR, "credits": credits}, ensure_ascii=False, indent=1) + "\n")
    radio_cfg = site_data / "radio.json"
    if not stage and not radio_cfg.exists():  # stream URL is set at deploy time; local default for testing
        radio_cfg.write_text(json.dumps({"stream": "/radio.mp3",
                                         "status": "/status-json.xsl",
                                         "cutoff_year": CUTOFF_YEAR}, indent=1) + "\n")
    print(f"{len(audio)} audio files, {sum(1 for p in playlists if p['ids'])}/{len(playlists)} playlists non-empty, "
          f"{sum(v['dur'] for v in audio.values()) / 3600:.1f} h", file=sys.stderr)
    print(cat_p)


def main(argv=None) -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("find")
    f.add_argument("--only")
    r = sub.add_parser("review")
    r.add_argument("--top", type=int, default=4)
    r.add_argument("--all", action="store_true")
    ac = sub.add_parser("accept")
    ac.add_argument("ids", nargs="+")
    ac.add_argument("--reject", action="store_true")
    ac.add_argument("--scene", type=int, help="limit the decision to one scene (recommended)")
    fe = sub.add_parser("fetch")
    fe.add_argument("--max-mb", type=int, default=ASSOC_MAX_MB)
    asc = sub.add_parser("associate", help="collect association recordings of the composers/performers the scenes name")
    asc.add_argument("--per-composer", type=int, default=16)
    asc.add_argument("--per-performer", type=int, default=10)
    asc.add_argument("--pages", type=int, default=3, help="Commons search pages (50 hits) per name")
    asc.add_argument("--pace", type=float, default=1.0, help="seconds between API calls")
    asc.add_argument("--cache", help="json file caching search results between runs")
    sub.add_parser("catalog").add_argument("--stage", help="write catalog/station/credits to this dir instead")
    a = ap.parse_args(argv)
    {"find": cmd_find, "review": cmd_review, "accept": cmd_accept, "fetch": cmd_fetch, "associate": cmd_associate,
     "catalog": cmd_catalog}[a.cmd](a)


if __name__ == "__main__":
    main()
