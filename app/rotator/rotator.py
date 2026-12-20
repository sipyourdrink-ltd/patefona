"""Deterministic clock-based rotator for Patefona.

Same catalog + station + jingle manifest -> byte-identical day files, hash-chained item by item
and day by day. Anyone can recompute the chain from the epoch and compare heads.

    python3 -I rotator/rotator.py build --days 14 [--from 2026-11-30]   # writes site/data/schedule/
    python3 -I rotator/rotator.py verify                                # recompute and compare every file
    python3 -I rotator/rotator.py now [--at 2026-11-30T12:00:00Z]       # what is on air
    python3 -I rotator/rotator.py explain 2026-11-30 [--limit 30]       # human-readable log
    python3 -I rotator/rotator.py audit [--json]                        # pool maths + habitual-listener KPIs of a built dir

Selection (station.json, all optional; absent = defaults below)
- candidates that pass the rules (rest / book / author, relaxed in a fixed ladder) are DRAWN, not taken in
  strict LRU order: key = -ln(u)/w with u = sha(seed|vid), smallest key wins, so P(vid) ~ w. Same inputs ->
  same draw. w grows with the time since the last play (never played = highest, capped at 7 days) and is cut
  by daypart hits (plays within ±1.5 h of this time of day, 14 days) and plays in the last 7/14 days (burn).
  hour "hard": a track that aired around this time yesterday is drawn only when nothing else passes;
  "soft": it just weighs hour_pen (0.1) times less.
  "select": {"mode": "weighted"|"lru", "age_pow": 2, "hour": "hard"|"soft", "hour_pen", "daypart", "burn7", "burn14"}
  mode "lru" is the legacy ordering (reproduces chains built before the draw existed).
- tiers: a program may add a "wide" pool: "wide": {"share": 0.4 | "auto", "pools": ["*"], "max": 0.5,
  "week_days": 7}. Each music slot draws wide with probability `share` (wide tracks = wide pools minus the
  core pools); "auto" derives share from the coverage c = music h/day / core pool h so that the core part
  alone would sustain `week_days` days without a repeat (c <= 1/week_days -> 0), capped at `max`.
  No "wide" key = off (the default in both station files).
  "epoch": N (years) keeps the wide tier in the core pool's sound era: wide tracks whose estimated recording
  year (rec_year) is within ±N of the core median; the window grows by EPOCH_STEP until at least
  max(len(core), EPOCH_MIN_N) wide tracks pass (or it covers everything). Unknown year = passes.
- length cap: a program may carry its own "max_track_s" / "min_track_s"; they override `rules` for that
  program's core and wide pools (radio: short works by day, long ones at night). Absent = the station rule.

Crossfade (station "xfade", optional; absent = every item starts exactly where the previous one ends)
- "xfade": {"music_music": 1.5, "music_jingle": 0.6, "jingle_music": 0.6, "default": 0.5, "curve": "qsin"}
  keys "<prev>_<next>" over music | jingle | lost, else "default". The overlap X is written into the
  schedule: item i+1 gets "x": X and starts at t_i + d_i - X, so the clock itself carries the overlap
  (playout mixes the tail of i into the head of i+1). A jingle's slot is rounded up past its file
  (d = ceil(dur)); that padding is added to the jingle's outgoing overlap, so no dead air follows it.
  X is clamped to a third of either item, floored to 1/16 s (start times stay exact binary fractions),
  and an hourly ID / program intro never starts before its minute (top-of-hour alignment holds).

Concepts
- grid: station-local time blocks -> program; later rows override earlier ones; rows may name
  weekdays ("mon".."sun" or "*") or exact dates ("2026-12-31").
- program: pools (playlist keys, "*" = all) + clock.
- clock: cyclic list of slot kinds: music | lost | station_id | sweeper | liner | program_intro.
- rules: rest times and separation; when no candidate passes, rules relax in a fixed order
  and the item records which rule was relaxed.
- tracks never get cut: a block boundary or the top of the hour is honoured after the
  running item ends (soft boundaries).

Time marks (station "time_marks", optional; the radio overlay sets it, the site station does not)
- "time_marks": {"every_s": 1800, "manifest": "jingles/time/time.json", "gaps": [20, 45], "min_left_s": 150,
  "late_s": 2}: a bell item (jk time_hour on :00 local, time_half otherwise) starts exactly on every mark. Every music
  pick must end lead_s .. lead_s + gaps[i] s before the next mark (lead_s = that mark's tick lead-in, from the
  manifest; gaps tried tightest first, within the rest rule first), or leave >= min_left_s. The seconds left are a
  clock tick (jk time_tick, d = the gap, no overlap; playout plays the tick file's last d s). Before :00 the tick is
  the manifest's optional time_tick_hour (its lead-in carries the five short pips), otherwise time_tick. A bell
  that cannot ring within late_s of its mark is skipped and counted in state "mark_miss". Inputs gain a
  "time_marks" hash only when the key is present.
- rules "imaging_gap_s": a sweeper/liner (alternating) is inserted once this long passed without a jingle (not in
  the last stretch before a mark); "imaging_min_gap_s": a clock sweeper/liner closer than this to the last jingle
  is skipped.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import sys
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

APP = Path(__file__).resolve().parents[1]
DEFAULT_STATION = APP / "rotator/station.json"
DEFAULT_CATALOG = APP / "site/data/catalog.json"
DEFAULT_OUT = APP / "site/data/schedule"
SCHEMA = "readaudiotistia.schedule/1"

# Keep the established draws when the public station IDs change. The real
# config digest and genesis still bind the station ID in the supplied input.
ROTATION_SEED_ALIASES = {
    "patefona": "readaudiotistia",
    "patefona-radio": "readaudiotistia-radio",
    "patefona-radio-kids": "readaudiotistia-radio-kids",
}
WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
JINGLE_KINDS = {"station_id", "sweeper", "liner", "program_intro"}
IMAGING_KINDS = ("sweeper", "liner")  # rules.imaging_gap_s inserts these, alternating
MARK_EARLY_S = 0.5  # a slot ending this close before a time mark strikes the bell at once
HOUR_SEP_S = 3600  # window around "this time yesterday" for hour separation
DAYPART_S = 5400  # daypart separation: plays within ±1.5 h of this time of day count as "same daypart"
DAYPART_DAYS = 14  # ...over this many past days (a habitual listener tunes in at the same time every day)
SYNTH_DUR = {"station_id": 6, "sweeper": 4, "liner": 8, "program_intro": 7}
# tried in this order; the first set that leaves a candidate wins (least severe first)
RELAX_SETS = ((), ("author",), ("book",), ("author", "book"), ("video_rest",),
              ("author", "video_rest"), ("book", "video_rest"), ("author", "book", "video_rest"))


def canon(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def sha(s: str | bytes) -> str:
    return hashlib.sha256(s.encode() if isinstance(s, str) else s).hexdigest()


def file_sha(p: Path) -> str:
    return sha(p.read_bytes()) if p.exists() else sha(b"")


# --------------------------------------------------------------------------- inputs

@dataclass
class Inputs:
    station: dict
    catalog: dict
    jingles: list
    hashes: dict
    marks: dict = field(default_factory=dict)  # time marks: kind ("time_hour" | "time_half" | "time_tick") -> entry
    tz: ZoneInfo = field(init=False)
    track_scenes: dict = field(init=False)   # vid -> [scene]
    pools: dict = field(init=False)          # playlist key -> [vid]
    lost: list = field(init=False)
    cache: dict = field(init=False, default_factory=dict)  # derived per-program data (tiers, airtime)

    def __post_init__(self):
        self.tz = ZoneInfo(self.station.get("tz", "UTC"))
        self.track_scenes = {}
        self.lost = []
        for s in self.catalog["scenes"]:
            if s.get("vid"):
                self.track_scenes.setdefault(s["vid"], []).append(s)
            else:
                self.lost.append(s)
        self.pools = {p["key"]: p["ids"] for p in self.catalog["playlists"]}


def load_inputs(station_path: Path, catalog_path: Path, rights_scope: str = "all") -> Inputs:
    station = json.loads(station_path.read_text())
    catalog = json.loads(catalog_path.read_text())
    if rights_scope not in ("all", "world"):
        raise SystemExit(f"unknown rights_scope: {rights_scope!r}")
    if rights_scope == "world":
        videos = {k: v for k, v in catalog["videos"].items() if v.get("rights_scope", "world") == "world"}
        playlists = [{**p, "ids": [i for i in p["ids"] if i in videos]} for p in catalog["playlists"]]
        catalog = {**catalog, "videos": videos, "playlists": playlists}
    jpath = (station_path.parent / station.get("jingles", "")).resolve()
    jingles = json.loads(jpath.read_text()).get("jingles", []) if jpath.is_file() else []
    hashes = {
        "catalog": catalog.get("inputs_sha256") or file_sha(catalog_path),
        "station": sha(canon(station)),
        "jingles": sha(canon(jingles)),
    }
    if rights_scope != "all":
        hashes["rights_scope"] = rights_scope
    marks = {}
    tm = station.get("time_marks")
    if tm:  # a station without time marks keeps its inputs (and so every hash) exactly as before
        mpath = (station_path.parent / tm["manifest"]).resolve()
        if not mpath.is_file():
            raise SystemExit(f"time_marks manifest missing: {mpath}")
        entries = json.loads(mpath.read_text())["marks"]
        marks = {m["kind"]: m for m in entries}
        missing = {"time_hour", "time_half", "time_tick"} - set(marks)
        if missing:
            raise SystemExit(f"time_marks manifest lacks {sorted(missing)}")
        hashes["time_marks"] = sha(canon(entries))
    return Inputs(station, catalog, jingles, hashes, marks)


# --------------------------------------------------------------------------- state

def fresh_state() -> dict:
    return {
        "last": {},          # "v:<vid>" / "j:<id>" / "l:<scene>" -> last start (epoch s)
        "recent_books": [],  # newest last
        "recent_authors": [],
        "clock_pos": 0,
        "program": None,
        "hour": None,        # station-local hour of the last top-of-hour ID
        "n": 0,              # global slot counter (tie-break seed)
        "hist": {},         # vid -> start times within the last DAYPART_DAYS days (hour + daypart separation)
    }


def genesis(inp: Inputs) -> str:
    return sha(canon({"genesis": inp.station["station"], "epoch": inp.station["epoch"], "inputs": inp.hashes}))


# --------------------------------------------------------------------------- grid

def hm(s: str) -> int:
    h, m = s.split(":")
    return int(h) * 60 + int(m)


def program_at(inp: Inputs, local: datetime) -> str:
    minute = local.hour * 60 + local.minute
    wd = WEEKDAYS[local.weekday()]
    iso = local.date().isoformat()
    chosen = None
    for row in inp.station["grid"]:
        days = row.get("days")
        dates = row.get("dates")
        if dates is not None:
            if iso not in dates:
                continue
        elif days != "*" and wd not in (days or []):
            continue
        if hm(row["from"]) <= minute < hm(row["to"]):
            chosen = row["program"]
    if chosen is None:
        raise SystemExit(f"grid has a hole at {local.isoformat()}")
    return chosen


# --------------------------------------------------------------------------- selection

def tiebreak(seed: str, ref: str) -> str:
    return sha(seed + "|" + ref)


def pool_vids(inp: Inputs, program: dict) -> list[str]:
    keys = program["pools"]
    if keys == ["*"]:
        keys = list(inp.pools)
    seen, out = set(), []
    for k in keys:
        for vid in inp.pools.get(k, []):
            if vid not in seen:
                seen.add(vid)
                out.append(vid)
    return out


def scene_for(inp: Inputs, vid: str, program: dict) -> dict:
    scenes = inp.track_scenes.get(vid) or [{}]
    # prefer a scene whose book belongs to one of the program's OST pools
    return sorted(scenes, key=lambda s: s.get("id", 0))[0]


# Tuned on 21-day builds of both stations (habitual-listener KPIs, see `audit`): `daypart` is the lever that keeps
# 7-day repeats at LRU level while the draw breaks the order; `hour: hard` beats soft on day-over-day overlap;
# age_pow 2 pulls the 10 h background overlap down. Integer exponents only (no libm pow in the weight).
SELECT_DEFAULTS = {"mode": "weighted", "age_pow": 2, "hour": "hard", "hour_pen": 0.1, "burn7": 0.5, "burn14": 0.25,
                   "daypart": 30.0}
AGE_CAP_S = 7 * 86400  # a never-played track weighs like one last heard a week ago, and nothing weighs more


def select_cfg(inp: Inputs) -> dict:
    return {**SELECT_DEFAULTS, **inp.station.get("select", {})}


def track_limits(inp: Inputs, program: dict | None = None) -> tuple[int, int]:
    """(min_track_s, max_track_s) for one program: its own keys override the station rules."""
    rules, program = inp.station["rules"], program or {}
    return program.get("min_track_s", rules["min_track_s"]), program.get("max_track_s", rules["max_track_s"])


NIGHT_HARD_DENY_RE = re.compile(
    r"\b("
    r"march(?:es|ing)?|\w*marsch|marcia|marche|марш|"
    r"(?:military|marine|navy|guards|regimental)\s+bands?|sousa|"
    r"hungarian\s+rhapsod\w*|rapsodie\s+hongroise|ungarische\s+rhapsod\w*|friska|"
    r"dies\s+irae|rex\s+tremend\w*|tuba\s+mirum|walk[uü]re|valkyrie|1812|"
    r"semper\s+fidelis|stars\s+and\s+stripes|washington\s+post|el\s+capitan|"
    r"radetzky|r[aá]k[oó]czy|gladiators|festival\s+at\s+baghdad|"
    r"fanfare|bugle|galop|gallop|polka|stomp|quickstep|ragtime|cakewalk|cancan|can-can"
    r")\b",
    re.I,
)
NIGHT_SOFT_DENY_RE = re.compile(
    r"\b("
    r"presto|prestissimo|vivace|allegro\s+con\s+fuoco|allegro\s+con\s+brio|allegro\s+assai|"
    r"molto\s+allegro|allegro\s+molto|allegro\s+vivace|furioso|feroce|con\s+fuoco|"
    r"brass\s+band|cs[aá]rd[aá]s|czardas|sabre\s+dance|bacchanale|totentanz|"
    r"mountain\s+king|william\s+tell\s+overture|light\s+cavalry"
    r")\b",
    re.I,
)
NIGHT_CALM_RE = re.compile(
    r"\b("
    r"adagio|largo|larghetto|lento|grave|andante|andantino|"
    r"nocturne|notturno|berceuse|lullaby|wiegenlied|pavane|gymnop\w*|"
    r"elegy|[eé]l[eé]gie|reverie|r[eê]verie|meditation|clair\s+de\s+lune"
    r")\b",
    re.I,
)
# Strict 'nocturne' mode (00:00-06:00 radio): positive nocturnal repertoire + strict vocal/brass/band/allegro/LRA gate
NOCTURNE_DENY_RE = re.compile(
    r"("
    r"\bmarch(?:es|ing)?\b|\w*marsch\b|\bmarcia\b|\bmarche\b|марш|\bpatrol\b|\bparade\b|"
    r"\bbands?\b|\bcorps\b|\bregiment\w*|\bmilitary\b|\bnavy\b|\bmarine\b|\bair\s+force\b|\busareur\b|\bsousa\b|"
    r"\bdance\s+orchestra\b|\bclub\s+orchestra\b|\bnovelty\b|\w*tanzorchester\b|\w*danseorkester\b|\bbarn\s+dance\b|"
    r"\bsyncopators\b|\blanin\b|\bhylton\b|\bpryor\b|\bwhiteman\b|\bgarber\b|\bmerry\s+melody\b|\bwiedoeft\b|\bd'amico\b|\bcozy\s+cole\b|\bjoe\s+loco\b|\beddie\b.*\bmiller\b|"
    r"\bjazz\b|\bblues\b|\bfox[\s-]*trot\b|\bone[\s-]*step\b|\btwo[\s-]*step\b|\bnola\b|\bfascinating\s+rhythm\b|"
    r"\bragtime\b|\brag\b|\bcakewalk\b|\bcharleston\b|\bshimmy\b|\bstomp\b|\bpolka\w*|\bgalop\w*|\bgallop\w*|"
    r"\bcancan\b|\bcan-can\b|\borpheus\s+in\s+the\s+underworld\b|\boffenbach\b|\btipperary\b|\bcucaracha\b|"
    r"\banthem\w*|\bstar[\s-]*spangled\b|\bdeutschlandlied\b|\bmarsellaise\b|\bmarseillaise\b|\bamerica\b|"
    r"\bhillbilly\b|\baccordeon\b|\baccordion\b|\bbagpipe\w*|\bxylophone\b|\bcalliope\b|\bbanjo\b|\bpiccolo\b|\bwhistl\w*|\bmckee\b|"
    r"\bchoir\w*|\bchorus\w*|\bchoral\b|\bchor\b|\bgesang\w*|\bkarlak[oó]r\w*|\boratorio\w*|\bcantata\w*|\brequiem\b|\bmass\b|\bmesse\b|\bmis[ae]\b|"
    r"\bjauchzet\b|\bfrohlocket\b|\bfrohlokket\b|\bhallelujah\b|\balleluia\b|\bgloria\b|\bkyrie\b|\bsanctus\b|"
    r"\bdies\s+irae\b|\btuba\s+mirum\b|\brex\s+tremend\w*|\badeste\s+fideles\b|\bwachet\s+auf\b|"
    r"\bopera\b|\boperetta\b|\bstaatsoper\b|\bopernhaus\w*|\bwaltz\s+song\b|\brecitativ\w*|\bcavatina\b|\bcabaletta\b|\bnon[\s-]*pi[uù]\b|\bnon[\s-]*pui\b|\bfarfallone\b|"
    r"\bcaruso\b|\btamagno\b|\bgalli[\s-]*curci\b|\bponselle\b|\bchaliapin\b|шаляпин|пирогов|\bpirogov\b|"
    r"\bruffo\b|\bgaleffi\b|\bscotti\b|\bjournet\b|\bsembrich\b|\btetrazzini\b|\bmelba\b|\bmccormack\b|\bdidur\b|"
    r"\bgigli\b|\bschipa\b|\btauber\b|\bkorsoff\b|\bhempel\b|\bhomer\b|\bdestinn\b|\bfarrar\b|"
    r"\berna\s+sack\b|\bjeanette\s+macdonald\b|\bconsuelo\s+escobar\b|\barthur\s+fields\b|\bfrank\s+kamplain\b|\birving\s+post\b|\bmary\s+carson\b|"
    r"\bpagliacci\b|\bvesti\s+la\s+giubba\b|\brigoletto\b|\btosca\b|\bcarmen\b|\btoreador\b|\bfaust\b|"
    r"\bboris\s+godunov\b|\bnerone\b|\botello\b|\baida\b|\btraviata\b|\btrovatore\b|\blohengrin\b|\btannh[aä]user\b|"
    r"\bwalk[uü]re\b|\bvalkyrie\w*|\bwalhalla\b|\bsiegfried\b|\bg[oö]tterd[aä]mmerung\b|\bwagner\b|\bmahler\b|"
    r"\b1812\b|\bhungarian\s+(?:rhapsod|dance)\w*|\bslavonic\s+dance\w*|\brapsodie\s+hongroise\b|\bungarische\w*|\bfriska\b|"
    r"\bcs[aá]rd[aá]s\b|\bczardas\b|\bsabre\s+dance\b|\bbacchanale\b|\btotentanz\b|\bfun[eé]railles\b|\bmountain\s+king\b|"
    r"\bwilliam\s+tell\b|\blight\s+cavalry\b|\bpoet\s+and\s+peasant\b|\brade[tz]+ky\b|\br[aá]k[oó]czy\b|"
    r"\btill\s+eulenspiegel\b|\bsymphonie\s+fantastique\b|\bpolovtsian\b|\bprince\s+igor\b|"
    r"\btrumpet\w*|\btrombone\w*|\bcornet\w*|\bbugle\w*|\btuba\b|\bbrass\b|\btimpani\b|\bfanfare\w*|"
    r"\borgan\b|\borgel\b|\btoccata\b|\bfugue\b|[0-9a-z]*fuge\b|\bfuga\b|\bvespri\b|\bczardasfurstin\b|\bpotpourri\b|"
    r"\ballegro\b|\bpresto\b|\bprestissimo\b|\bvivace\b|\bscherzo\w*|\boverture\w*|\bouverture\w*|\bfinale\b|"
    r"\brondo\b|\bcapriccio\b|\bfurioso\b|\bferoce\b|\bagitato\b|\bappassionato\b|\banim[eé]\b|\bcon\s+fuoco\b|\bcon\s+brio\b|"
    r"\b[eé]tudes?\b|\bpolonaise\w*|\btarantell\w*|\bbolero\b|\bmalague[nñ]a\b|\bhulanka\b|\bgoldenberg\b|\bbaba[\s-]*yaga\b|\bgwine\b|"
    r"\bhonky[\s-]*tonk\b|\bmambo\b|\brascals\b|\bharmonica\b|\bbrill?i?ante?\b|\bpaganini\b|"
    r"\bspinning\s+song\b|\bminute\s+waltz\b|op\.\s*64,?\s*no\.\s*1\b|op\.\s*70,?\s*no\.\s*1\b|op\.\s*34,?\s*no\.\s*1\b|\bmark\s+hambourg\b|"
    r"op\s*17,?\s*no\.\s*1\b|b\.\s*16\s*no\.\s*1\b|op\.\s*7,?\s*no\.\s*1\b|\bintermezzo\s+after\s+act\s+ii\b|"
    r"\bhot\b|\bboogie\b|\bswing\b|\brevellers\b|\bsinging\b|\bsings\b|\bvocal\w*|\btenor\b|\bsoprano\b|\bbaritone\b|\bcontralto\b|"
    r"\bcomic\b|\bcomedy\b|\bmedley\b|\bmusical\b|"
    r"\bpoem\s+by\b|\blyrics\s+by\b|\bsung\s+by\b|"
    r"3\s+preludes\s*\(gershwin\).*no\.\s*[13]\b|"
    r"goldberg\s+variations.*\bvariatio(?:n)?\s*0?(?:5|8|11|14|17|20|23|26|28|29)\b|"
    r"\bljungberg\b|\banna\s+case\b|\bmarie\s+rappol\w*|\bastra\s+desmond\b|\bgladys\s+rice\b|\belizabeth\s+lennox\b|"
    r"\balbert\s+campbell\b|\bhenry\s+burr\b|\bhart\s+and\s+shaw\b|\bcharles\s+harrison\b|\bherbert\s+stuart\b|"
    r"\balfred\s+apaka\b|\bbill\s+aliiloa\b|\bkarin\s+juel\b|\bharry\s+brandelius\b|\ballan\s+werner\b|\bdragspelsorkester\b|"
    r"\bmetropolitan\s+quartet\b|\b[oø]ivind\s+lunde\b|\bspecialorkester\b|\bsanderson\s+fagan\b|\bpaul\s+henneberg\b|"
    r"\bhazel\s+scott\b|\bed\.?\s+lang\b|\beddie\s+lang\b|\bjoe\s+roberts\b|\bburckhardt\b|"
    r"\bgolden\s+gate\s+orchestra\b|\bvincent\s+lopez\b|\bvelvetone\b|\bbob\s+haring\b|\bhaole\s+hula\b|\bhula\s+lou\b|"
    r"\bfernando\s+germani\b|\bthalben[\s-]*ball\b|\bcarl\s+weinrich\b|\bedwin\s+h\.\s+lemare\b|\bken\s+griffin\b|"
    r"\bgaylord\s+carter\b|\barthur\s+meale\b|\bfrederick\s+kinsley\b|\bwhitaker[\s-]*wilson\b|\brobinson\s+cleaver\b|"
    r"\bglenn\s+davis\b|\bskating\s+rhythms\b|\broland\s+blair\b|\bairlane\s+trio\b|"
    r"\bpietro\s+deiro\b|\bdeiro\b|\bthree\s+vagrants\b|\bpeppino\b|\bm\.\s*vola\b|\bappennini\b|"
    r"\bjames\s+shand\b|\bjoe\s+mooney\b|\bsundquist\w*|\butst[aä]llnings\b|\balexander\s+prince\b|\bconcertina\b|"
    r"\bespa[nñ]a\b|\bcrescendo\b|\becossaises?\b|\bmazurka\s+de\s+concert\b|\bruins\s+of\s+athens\b|"
    r"\bdance\s+of\s+the\s+automatons\b|\bsun\s+chariot\b|\bestudiantina\b|\bnutcracker\s+suite\s*\(part\s+four\)|"
    r"\bfrightening\b|\bhobby[\s-]*horse\b|\bblind\s+man'?s\s+buff\b|\ban\s+important\s+event\b|\bcurious\s+story\b"
    r")",
    re.I,
)
NOCTURNE_WORK_ALLOW_RE = re.compile(
    r"("
    r"\badagio\b|\badagietto\b|\blargo\b|\blarghetto\b|\blento\b|\bgrave\b|\bandante\b|\bandantino\b|"
    r"\bnocturne\w*|\bnotturno\w*|\bberceuse\w*|\blullaby\b|\bwiegenlied\b|\bcradle\s+song\b|\bpavane\b|\bgymnop\w*|\bgnossienne\w*|"
    r"\belegy\b|\b[eé]l[eé]gie\b|\breverie\b|\br[eê]verie\b|\btr[aä]umerei\b|\bdreaming\b|\bmeditation\b|\bm[eé]ditation\b|"
    r"\bclair\s+de\s+lune\b|\bconsolation\w*|\barabesque\w*|\bromance\b|\bromanza\b|\bpastorale\b|\bintermezzo\b|"
    r"\bsarabande\b|\ballemande\b|\bmenuet\w*|\bminuet\w*|\bgavotte\b|\bmazurka\b|\bpr[eé]ludes?\b|\binvention\b|"
    r"\bsicilienne\b|\bsiciliano\b|\bbarcarolle\b|\bbacarolle\b|\bsongs\s+without\s+words\b|\blieder\s+ohne\s+worte\b|"
    r"\bave\s+maria\b|\ble\s+cygne\b|\bthe\s+swan\b|\baquarium\b|\bgoldberg\s+variations\b|\baria\s+variata\b|\bwell-tempered\s+clavier\b|"
    r"\bcello\s+suite\b|\bvecchio\s+castello\b|\bfille\s+aux\s+cheveux\s+de\s+lin\b|\bmani[eè]re\s+de\s+borodine\b|"
    r"\bof\s+foreign\s+lands\b|\bkinderszenen\s*1\b|\bat\s+the\s+fireside\b|\balmost\s+too\s+serious\b|\bfalling\s+asleep\b|"
    r"\bcath[eé]drale\s+engloutie\b|\bdes\s+pas\s+sur\s+la\s+neige\b|\bvalse\s+triste\b|\bchanson\s+triste\b|"
    r"\bserenade\b|\bs[eé]r[eé]nade\b|\bmelody\b|\bm[eé]lodie\b|\bliebestraum\b|\bmoonlight\b"
    r")",
    re.I,
)
NOCTURNE_S78_GENRE_RE = re.compile(
    r"^(?:waltz|hawaiian|instrumental|classical|minuet|lullaby)"
    r"(?:\s+lp|\s+waltz|\s+hawaiian|\s+instrumental|\s+classical|\s+minuet|\s+lullaby|\s+acoustic)*$",
    re.I,
)
NOCTURNE_S78_WORK_INST_RE = re.compile(
    r"\b(serenade|dream\w*|moonlight|lullaby|cradle\s+song|nocturne|notturno|barcarolle|bacarolle|melody|m[eé]lodie|"
    r"meditation|m[eé]ditation|swan|le\s+cygne|reverie|r[eê]verie|adagio|andante|andantino|largo|larghetto|lento|"
    r"ave\s+maria|minuet|gavotte|mazurka|waltz|valse|berceuse|elegy|romance|intermezzo|pastorale|siciliano|simple\s+aveu|"
    r"chanson\s+sans\s+paroles|chanson\s+villageoise|impromptu|arabischer\s+tanz|ases\s+tod)\b",
    re.I,
)


def night_allowed(inp: Inputs, vid: str, v: dict, mode: str) -> bool:
    """Night guards:
    - 'anti_jolt': block marches, galops/polkas/stomps, Hungarian Rhapsodies, extreme fortissimo jumps (LRA > 16.5),
      and brickwall masters (I > -13.5 LUFS & LRA < 6).
    - 'nocturne': strict nocturnal curation for 00:00-06:00 — positive slow/chamber/nocturne forms, no opera/choirs/
      bands/allegros/scherzos/overtures, LRA <= 13.5 LU, and I <= -14.0 LUFS."""
    if not mode:
        return True
    lra = v.get("lra")
    lufs = v.get("lufs")
    sc_music = " ".join(str(s.get("music") or "") for s in (inp.track_scenes.get(vid) or ()))
    if mode == "nocturne":
        if lra is not None and float(lra) > 13.5:
            return False
        if lufs is not None and float(lufs) > -14.0:
            return False
        if lufs is not None and lra is not None and float(lufs) > -15.5 and float(lra) < 6.0:
            return False
        full_txt = f"{v.get('title') or ''} {v.get('music') or ''} {v.get('artist') or ''} {v.get('genre') or ''} {v.get('credit') or ''} {v.get('label') or ''} {sc_music}"
        if NOCTURNE_DENY_RE.search(full_txt):
            return False
        work_only = str(v.get("music") or "")
        if not work_only:
            # Strip leading 'ARTIST - ' prefix from 78 RPM title when checking work-level calm keywords
            raw_t = str(v.get("title") or "")
            work_only = raw_t.split(" - ", 1)[1] if " - " in raw_t else raw_t
        if v.get("match") == "shellac78":
            genre = (v.get("genre") or "").strip()
            if not NOCTURNE_S78_GENRE_RE.match(genre):
                return False
            genre_l = genre.lower()
            if ("instrumental" in genre_l or "classical" in genre_l) and not NOCTURNE_S78_WORK_INST_RE.search(work_only):
                return False
            return True
        return bool(NOCTURNE_WORK_ALLOW_RE.search(f"{v.get('title') or ''} {v.get('music') or ''}"))
    if lra is not None and float(lra) > 16.5:
        return False
    if lufs is not None and lra is not None and float(lufs) > -13.5 and float(lra) < 6.0:
        return False
    # Forward-compatible with autotag sidecar fields when populated
    energy = v.get("energy")
    if energy is not None and float(energy) > 0.65:
        return False
    if v.get("tempo") == "Up" and v.get("mood") in ("Upbeat", "Dramatic"):
        return False
    sc_music = " ".join(str(s.get("music") or "") for s in (inp.track_scenes.get(vid) or ()))
    txt = f"{v.get('title') or ''} {v.get('music') or ''} {v.get('artist') or ''} {v.get('genre') or ''} {sc_music}"
    if NIGHT_HARD_DENY_RE.search(txt):
        return False
    if NIGHT_SOFT_DENY_RE.search(txt) and not NIGHT_CALM_RE.search(txt):
        return False
    return True


def eligible(inp: Inputs, vids, program: dict | None = None) -> list[str]:
    lo, hi = track_limits(inp, program)
    ng = (program or {}).get("night_guard")
    videos = inp.catalog["videos"]
    out = []
    for vid in vids:
        v = videos.get(vid)
        if not v or not v.get("playable", v.get("embeddable")) or not (lo <= v["dur"] <= hi):
            continue
        if ng and not night_allowed(inp, vid, v, ng):
            continue
        out.append(vid)
    return out


def airtime(inp: Inputs) -> dict:
    """pid -> (minutes on air per week, airing days per week), from the grid (date overrides ignored)."""
    if "airtime" not in inp.cache:
        mins, days = defaultdict(int), defaultdict(set)
        ref = date(2001, 1, 1)  # a Monday
        for wd in range(7):
            for m in range(0, 1440):
                pid = program_at(inp, datetime.combine(ref + timedelta(days=wd), time(m // 60, m % 60), inp.tz))
                mins[pid] += 1
                days[pid].add(wd)
        inp.cache["airtime"] = {p: (mins[p], len(days[p])) for p in mins}
    return inp.cache["airtime"]


def music_hours_per_day(inp: Inputs, pid: str, mean_dur: float) -> float:
    """Estimated music hours per airing day of a program (clock overhead from jingle/lost durations)."""
    wk_min, n_days = airtime(inp).get(pid, (0, 1))
    clock = inp.station["clocks"][inp.station["programs"][pid]["clock"]]
    other = sum(inp.station["rules"]["lost_dur_s"] if k == "lost" else SYNTH_DUR.get(k, 0) for k in clock)
    nm = clock.count("music")
    frac = nm * mean_dur / (nm * mean_dur + other) if nm else 0.0
    return wk_min / max(n_days, 1) / 60 * frac


YEAR_RE = re.compile(r"(?<!\d)(18[89]\d|19\d\d|20[0-2]\d)(?!\d)")
EPOCH_STEP = 10
EPOCH_MIN_N = 30
MONO_ERA_YEAR = 1930  # a mono transfer without a usable year: Commons dates it by upload, the sound is 78-rpm era


def rec_year(v: dict) -> int | None:
    """Best guess of a track's recording year for the epoch filter.

    A year in the title wins (shellac transfers carry it); then work_year before 1990 (later ones are mostly
    upload or digitisation dates); then a mono file counts as the 78-rpm era; then work_year as is."""
    m = YEAR_RE.search(v.get("title") or "")
    if m:
        return int(m.group(1))
    y = v.get("work_year")
    y = y if isinstance(y, int) else None
    if y is not None and y < 1990:
        return y
    if v.get("layout") == "mono" or v.get("ch") == 1:
        return MONO_ERA_YEAR
    return y


def epoch_filter(videos: dict, core: list[str], wide: list[str], years: int) -> tuple[list[str], int | None, int | None]:
    """(wide tracks in the core's era, core median year, window used); see "epoch" in the module doc."""
    ys = sorted(y for y in (rec_year(videos[v]) for v in core) if y is not None)
    if not ys or not wide:
        return wide, None, None
    mid = ys[len(ys) // 2]
    wy = {v: rec_year(videos[v]) for v in wide}
    need = min(len(wide), max(len(core), EPOCH_MIN_N))
    win = years
    while True:
        out = [v for v in wide if wy[v] is None or abs(wy[v] - mid) <= win]
        if len(out) >= need or win >= 200:
            return out, mid, win
        win += EPOCH_STEP


def program_tiers(inp: Inputs, program: dict, pid: str | None = None) -> dict:
    """core / wide candidate lists and the wide share of one program (cached; pure function of the inputs)."""
    key = ("tiers", id(program))
    if key in inp.cache:
        return inp.cache[key]
    if pid is None:
        pid = next((k for k, p in inp.station["programs"].items() if p is program), None)
    videos = inp.catalog["videos"]
    core = eligible(inp, pool_vids(inp, program), program)
    wide, share, cov = [], 0.0, None
    era_mid = era_win = None
    cfg = program.get("wide")
    if core and pid is not None:
        mean_dur = sum(videos[v]["dur"] for v in core) / len(core)
        cov = music_hours_per_day(inp, pid, mean_dur) / (sum(videos[v]["dur"] for v in core) / 3600)
    if cfg and core:
        cs = set(core)
        wide = [v for v in eligible(inp, pool_vids(inp, {"pools": cfg.get("pools", ["*"])}), program) if v not in cs]
        if cfg.get("epoch"):
            wide, era_mid, era_win = epoch_filter(videos, core, wide, int(cfg["epoch"]))
        s = cfg.get("share", 0)
        if s == "auto":
            wk = cfg.get("week_days", 7)
            s = 0.0 if cov is None or cov * wk <= 1 else min(cfg.get("max", 0.5), 1 - 1 / (wk * cov))
        share = round(float(s), 3) if wide else 0.0
    out = {"core": core, "wide": wide, "share": share, "coverage": cov, "era_mid": era_mid, "era_win": era_win}
    inp.cache[key] = out
    return out


def rule_scale(inp: Inputs, cands: list[str], scenes: dict) -> dict:
    """Rules scale to the pool: a small pool cannot rest a track for 5 hours, and a one-author pool cannot
    separate authors. The effective values are part of the deterministic output."""
    rules = inp.station["rules"]
    videos = inp.catalog["videos"]
    pool_dur = sum(videos[v]["dur"] for v in cands)
    n_books = len({s.get("book") for s in scenes.values()})
    n_authors = len({s.get("author") for s in scenes.values()})
    return {
        "video_rest": min(rules["video_rest_min"] * 60, int(pool_dur * 0.7)),
        "book_slots": rules["book_rest_slots"] if n_books > rules["book_rest_slots"] + 1 else 0,
        "author_slots": rules["author_rest_slots"] if n_authors > rules["author_rest_slots"] + 1 else 0,
    }


def unit(seed: str, ref: str) -> float:
    """Deterministic u in (0, 1) from sha(seed|ref)."""
    return (int(tiebreak(seed, ref)[:13], 16) + 1) / (16 ** 13 + 1)


def rank_ladder(inp, st, cands, scenes, t, scale: dict | None = None):
    """Apply the rules to `cands`, relaxing in RELAX_SETS order until something passes: (ok, relaxed)."""
    sc = scale if scale is not None else rule_scale(inp, cands, scenes)
    recent_books = st["recent_books"][-sc["book_slots"]:] if sc["book_slots"] else []
    recent_authors = st["recent_authors"][-sc["author_slots"]:] if sc["author_slots"] else []

    def passes(vid, relaxed):
        s = scenes[vid]
        last = st["last"].get("v:" + vid)
        if "video_rest" not in relaxed and last is not None and t - last < sc["video_rest"]:
            return False
        if "book" not in relaxed and s.get("book") in recent_books:
            return False
        if "author" not in relaxed and s.get("author") in recent_authors:
            return False
        return True

    ok: list[str] = []
    relaxed: tuple = ()
    for relaxed in RELAX_SETS:
        ok = [v for v in cands if passes(v, relaxed)]
        if ok:
            break
    return ok, list(relaxed)


def is_daytime(inp: Inputs, t: float) -> bool:
    """Morning/day (06:00-20:00 station-local) vs evening/night (20:00-06:00)."""
    return 6 <= datetime.fromtimestamp(t, inp.tz).hour < 20


def effective_dur(inp: Inputs, vid: str, program: dict | None, is_day: bool) -> int:
    """Scheduled slot length for `vid`: trims near-silent long fades / applause tails when xfade.outro is enabled."""
    v = inp.catalog["videos"][vid]
    dur = int(v["dur"])
    xf = inp.station.get("xfade") or {}
    if not xf.get("outro"):
        return dur
    ot, fs = v.get("outro_type"), v.get("fade_start")
    if ot in ("long_fade", "applause_or_tail") and fs is not None:
        lo, _ = track_limits(inp, program)
        keep = (3.0 if is_day else 5.0) if ot == "long_fade" else (3.5 if is_day else 5.0)
        return min(dur, max(lo, int(round(float(fs) + keep))))
    return dur


def fits_mark(d: float, fit: dict, gap: float) -> bool:
    """A track of d s starting `fit["r"]` s before the next time mark: it must end `lead` to `lead + gap` s before
    the mark (the clock tick fills that, its lead-in always whole) or leave at least `min_left` s for the tracks
    after it. Never cross it."""
    res = fit["r"] - d
    return fit["lead"] <= res <= fit["lead"] + gap or res >= fit["min_left"]


def pick_music(inp: Inputs, st: dict, program: dict, t: int, seed: str, pid: str | None = None,
               fit: dict | None = None):
    """fit (time marks): {"r": s to the next mark, "gaps": [tick tolerances, tightest first], "min_left": s}.
    Each tolerance is tried within the rest rule; else the tightest one with any candidate, rest relaxed.
    None = no track fits at all."""
    tiers = program_tiers(inp, program, pid)
    if not tiers["core"]:
        raise SystemExit(f"program has no playable tracks: {program}")
    order = [tiers["core"]]
    if tiers["wide"] and tiers["share"] > 0:
        order = [tiers["wide"], tiers["core"]] if unit(seed, "tier") < tiers["share"] else [tiers["core"], tiers["wide"]]
    is_day = is_daytime(inp, t)

    def tier_best(gap):
        best = None
        for tier_cands in order:
            cands = tier_cands
            if gap is not None:
                cands = [v for v in tier_cands if fits_mark(effective_dur(inp, v, program, is_day), fit, gap)]
                if not cands:
                    continue
            tier_scenes = {v: scene_for(inp, v, program) for v in tier_cands}
            scenes = {v: tier_scenes[v] for v in cands}
            ok, relaxed = rank_ladder(inp, st, cands, scenes, t, scale=rule_scale(inp, tier_cands, tier_scenes))
            rank = RELAX_SETS.index(tuple(relaxed))
            if best is None or rank < best[0]:
                best = (rank, ok, relaxed)
            if "video_rest" not in relaxed:  # this tier works within the rest rule: no need to look at the other
                break
        return best

    if fit is None:
        best = tier_best(None)
    else:
        best = None
        for gap in fit["gaps"]:
            b = tier_best(gap)
            if b is not None and "video_rest" not in b[2]:
                best = b
                break
            best = best or b
        if best is None:
            return None
    _, ok, relaxed = best
    # hour separation (turnover): a track that played around this time yesterday goes to the back,
    # so tracks travel through the dayparts instead of sticking to one hour
    hist = st.setdefault("hist", {})
    yday = t - 86400
    cfg = select_cfg(inp)

    def recent(v):  # hist is pruned only when a track is picked again: never count plays older than the window
        return [x for x in hist.get(v, ()) if t - x < DAYPART_DAYS * 86400]

    def same_hour_yesterday(v):
        return any(abs(x - yday) < HOUR_SEP_S for x in hist.get(v, ()))

    def daypart_hits(v):
        # how often this track already aired around this time of day in the last DAYPART_DAYS days:
        # play it in every other daypart before it comes back to this one (radio "daypart rest")
        n = 0
        for x in recent(v):
            d = (t - x) % 86400
            if min(d, 86400 - d) < DAYPART_S:
                n += 1
        return n

    if cfg["mode"] == "lru":  # legacy: least recently played first, never-played first of all
        ok.sort(key=lambda v: (same_hour_yesterday(v), daypart_hits(v), st["last"].get("v:" + v, -1), tiebreak(seed, v)))
        vid = ok[0]
        return vid, scene_for(inp, vid, program), relaxed

    # weighted draw: P(v) ~ w(v), realised by the deterministic key -ln(u)/w (smallest wins)
    hours = {v: same_hour_yesterday(v) for v in ok}
    if cfg["hour"] == "hard" and not all(hours.values()):
        ok = [v for v in ok if not hours[v]]
    best_key, vid = None, None
    for v in sorted(ok):
        last = st["last"].get("v:" + v)
        age_h = (AGE_CAP_S if last is None else min(t - last, AGE_CAP_S)) / 3600
        w = 1.0
        for _ in range(int(cfg["age_pow"])):
            w *= age_h
        if hours[v]:
            w *= cfg["hour_pen"]
        hv = recent(v)
        n7 = sum(1 for x in hv if t - x < 7 * 86400)
        w /= 1 + cfg["daypart"] * daypart_hits(v) + cfg["burn7"] * n7 + cfg["burn14"] * (len(hv) - n7)
        key = -math.log(unit(seed, v)) / max(w, 1e-9)
        if best_key is None or key < best_key:
            best_key, vid = key, v
    return vid, scene_for(inp, vid, program), relaxed


def pick_jingle(inp: Inputs, st: dict, kind: str, program_id: str, t: int, seed: str):
    rules = inp.station["rules"]
    pool = [j for j in inp.jingles if j["kind"] == kind and (kind != "program_intro" or j.get("program") in (None, program_id))]
    if not pool and kind == "program_intro":
        # a program without its own intro yet opens with a station ID, not a synthetic placeholder
        return pick_jingle(inp, st, "station_id", program_id, t, seed)
    if not pool:
        return {"ref": f"synthetic:{kind}", "d": SYNTH_DUR[kind], "pad": 0.0}
    fresh = [j for j in pool if t - st["last"].get("j:" + j["id"], -10**12) >= rules["jingle_rest_min"] * 60] or pool
    fresh.sort(key=lambda j: (st["last"].get("j:" + j["id"], -1), tiebreak(seed, j["id"])))
    j = fresh[0]
    d = max(1, math.ceil(j["dur"] - 0.05))  # never cut a jingle tail
    return {"ref": j["id"], "d": d, "pad": max(0.0, math.floor((d - j["dur"]) * 16) / 16)}  # 1/16 s, like XFADE_Q


def pick_lost(inp: Inputs, st: dict, t: int, seed: str):
    if not inp.lost:
        return None
    rules = inp.station["rules"]
    fresh = [s for s in inp.lost if t - st["last"].get(f"l:{s['id']}", -10**12) >= rules["lost_rest_min"] * 60]
    if not fresh:
        return None
    fresh.sort(key=lambda s: (st["last"].get(f"l:{s['id']}", -1), tiebreak(seed, str(s["id"]))))
    return fresh[0]


# --------------------------------------------------------------------------- crossfade (overlap in the schedule)

XFADE_Q = 16  # overlaps are floored to 1/16 s: t stays an exact binary fraction, so replays are byte-identical


def xfade_cfg(inp: Inputs) -> dict | None:
    return inp.station.get("xfade") or None


def num(x: float):
    """Whole seconds stay ints in the JSON (a station without xfade writes exactly what it wrote before)."""
    return int(x) if float(x).is_integer() else x


def q16(x: float) -> float:
    return math.floor(x * XFADE_Q) / XFADE_Q


def outro_overlap_s(prev: dict, kind: str, is_day: bool, fallback: float) -> float:
    """Daypart-aware outgoing crossfade for music tracks with precomputed `outro_type` / `fade_start`."""
    ot = prev.get("outro_type")
    if not ot or kind not in ("music", "jingle", "tick"):
        return fallback
    fs = prev.get("fade_start")
    tail = max(0.0, float(prev["d"]) - float(fs)) if fs is not None else fallback
    if ot == "cold":
        x = 0.4 if is_day else 0.625
    elif ot == "short_fade":
        x = min(3.0, max(1.0, tail)) if is_day else min(2.5, max(1.25, tail * 0.85))
    elif ot == "long_fade":
        x = min(3.0, max(2.5, tail)) if is_day else min(3.0, max(2.0, tail))
    elif ot == "applause_or_tail":
        x = 2.0 if is_day else 2.5
    else:
        x = fallback
    if kind == "jingle":
        x = min(x, 1.75)
    elif kind == "tick":
        x = min(x, fallback)
    return x


def overlap(cfg: dict, prev: dict, kind: str, d: float, t: float, boundary: bool,
            is_day: bool = True) -> tuple[float, float]:
    """(x, xf): item (kind, d) starts x s before the previous item ends; the audible crossfade is the first xf s
    of that overlap (xf < x only after a jingle, whose slot ends in padding). prev = {"k", "d", "pad"}."""
    x = float(cfg.get(f"{prev['k']}_{kind}", cfg.get("default", 0.0)) or 0.0)
    if cfg.get("outro") and prev["k"] == "music" and prev.get("outro_type"):
        x = outro_overlap_s(prev, kind, is_day, x)
    if x <= 0:
        return 0.0, 0.0
    pad = prev.get("pad", 0.0) if prev["k"] == "jingle" else 0.0
    x += pad  # the slot runs past the jingle file: overlap the dead padding too
    x = min(x, prev["d"] / 3, d / 3)
    if boundary:  # hourly ID / program intro: never back into the previous minute (hour and grid stay aligned)
        x = min(x, t - math.floor(t / 60) * 60)
    x = q16(x)
    xf = q16(x - pad) if x - pad >= 1 / XFADE_Q else x
    return x, xf


# --------------------------------------------------------------------------- day build

def day_bounds(inp: Inputs, d: date) -> tuple[int, int]:
    start = datetime.combine(d, time(0), inp.tz)
    end = datetime.combine(d + timedelta(days=1), time(0), inp.tz)
    return int(start.timestamp()), int(end.timestamp())


def mark_tick(inp: Inputs, mark_t: float) -> dict:
    """The clock tick that leads into the mark at mark_t: before :00 local the hour's own lead-in (the pips) when
    the manifest has one, otherwise the plain tick."""
    if "time_tick_hour" in inp.marks and datetime.fromtimestamp(mark_t, inp.tz).minute == 0:
        return inp.marks["time_tick_hour"]
    return inp.marks["time_tick"]


def build_day(inp: Inputs, d: date, st: dict, prev_head: str, t: int) -> dict:
    """Fill items from t until the first item that starts at/after local midnight of d+1."""
    rules = inp.station["rules"]
    xf = xfade_cfg(inp)
    _, day_end = day_bounds(inp, d)
    items, h = [], prev_head
    station_name = inp.station["station"]
    seed_station = ROTATION_SEED_ALIASES.get(station_name, station_name)
    tm = inp.station.get("time_marks")
    period = int(tm.get("every_s", 1800)) if tm else 0
    lead, tick = 0.0, None  # the next mark's clock tick and its lead-in (set per slot below)
    gap_s = rules.get("imaging_gap_s")  # longest stretch without imaging before a sweeper/liner is inserted
    gap_min = rules.get("imaging_min_gap_s")  # clock sweepers/liners closer than this to other imaging are skipped
    while t < day_end:
        local = datetime.fromtimestamp(t, inp.tz)
        pid = program_at(inp, local)
        program = inp.station["programs"][pid]
        clock = inp.station["clocks"][program["clock"]]
        seed = f"{seed_station}|{st['n']}"
        boundary = True  # hourly ID / program intro: the overlap must not move it before its minute
        kind, fit, forced, mark_t = None, None, False, None
        if tm:
            # time marks: a bell exactly on every mark (:00 / :30), so the slots before a mark are fitted to it
            mprev = math.floor(t / period) * period
            r = mprev + period - t
            tick = mark_tick(inp, mprev + period)
            lead = float(tick.get("lead_s", 0.0))
            if mprev > st.get("mark", -1):
                st["mark"] = mprev
                if t - mprev <= tm.get("late_s", 2):
                    kind, mark_t = "time_mark", mprev
                else:  # a late bell would tell the wrong time: count the miss, ring the next one
                    st["mark_miss"] = st.get("mark_miss", 0) + 1
            if kind is None and r < MARK_EARLY_S:  # a hair before the mark: strike now
                kind, mark_t = "time_mark", mprev + period
                st["mark"] = mark_t
            elif kind is None and r <= lead + tm["gaps"][0]:
                kind = "time_tick"
            elif kind is None:
                fit = {"r": r, "gaps": tm["gaps"], "min_left": tm["min_left_s"], "lead": lead}
        final = fit is not None and fit["r"] < fit["min_left"] + 30  # the last stretch before a mark
        if kind is not None:
            pass
        elif pid != st["program"]:
            kind = "program_intro"
            st["program"] = pid
            st["clock_pos"] = 0
            st["hour"] = local.hour  # the intro doubles as the hourly ID
        elif rules.get("top_of_hour") and local.hour != st["hour"]:
            kind = "station_id"
            st["hour"] = local.hour
        elif gap_s and not final and t - st.get("jend", t) >= gap_s:
            # imaging: no stretch of music longer than gap_s without the station's voice (long tracks included)
            boundary, forced = False, True
            kind = IMAGING_KINDS[st.get("imgn", 0) % len(IMAGING_KINDS)]
            st["imgn"] = st.get("imgn", 0) + 1
        else:
            boundary = False
            kind = clock[st["clock_pos"] % len(clock)]
            st["clock_pos"] += 1
            if kind == "station_id":  # the hourly ID already covers the clock's own ID slot
                kind = clock[st["clock_pos"] % len(clock)]
                st["clock_pos"] += 1
        item = {"t": t, "p": pid}
        pad = 0.0
        if kind == "music":
            picked = pick_music(inp, st, program, t, seed, pid, fit)
            if picked is None and fit["r"] <= lead + fit["gaps"][-1]:
                kind = "time_tick"  # nothing fits the last seconds: the clock ticks up to the mark
            elif picked is None:
                picked = pick_music(inp, st, program, t, seed, pid)  # crosses the mark: that bell is missed
        if kind == "music":
            vid, scene, relaxed = picked
            vmeta = inp.catalog["videos"][vid]
            is_day = is_daytime(inp, t)
            item.update(k="music", ref=vid, d=effective_dur(inp, vid, program, is_day), s=scene.get("id"))
            if relaxed:
                item["relaxed"] = relaxed
            st["last"]["v:" + vid] = t
            hist = st.setdefault("hist", {})
            hist[vid] = [x for x in hist.get(vid, []) if t - x < DAYPART_DAYS * 86400] + [t]
            if scene.get("book"):
                st["recent_books"] = (st["recent_books"] + [scene["book"]])[-8:]
            if scene.get("author"):
                st["recent_authors"] = (st["recent_authors"] + [scene["author"]])[-8:]
        elif kind == "lost":
            if rules.get("lost_dur_s", 0) <= 0:
                continue  # lost slots disabled on audio-only radio
            if fit is not None and not fits_mark(rules["lost_dur_s"], fit, fit["gaps"][0]):
                continue  # would cross the mark or leave an unfillable gap: take the next clock slot
            s = pick_lost(inp, st, t, seed)
            st["n"] += 1
            if s is None:
                continue  # nothing rested enough: skip the slot, take the next clock slot
            item.update(k="lost", ref=str(s["id"]), d=rules["lost_dur_s"], s=s["id"])
            st["last"][f"l:{s['id']}"] = t
        elif kind in JINGLE_KINDS:
            if not boundary and not forced and gap_min and t - st.get("jend", -gap_min) < gap_min:
                continue  # a clock sweeper/liner right after other imaging (a bell, the ID): spread them out
            j = pick_jingle(inp, st, kind, pid, t, seed)
            if fit is not None and not boundary and not forced and not fits_mark(j["d"], fit, fit["gaps"][0]):
                continue  # a clock jingle that would cross the mark: take the next clock slot
            item.update(k="jingle", jk=kind, ref=j["ref"], d=j["d"])
            pad = j["pad"]
            if not j["ref"].startswith("synthetic:"):
                st["last"]["j:" + j["ref"]] = t
        elif kind == "time_mark":
            mk = "time_hour" if datetime.fromtimestamp(mark_t, inp.tz).minute == 0 else "time_half"
            m = inp.marks[mk]
            dd = max(1, math.ceil(m["dur"] - 0.05))
            item.update(k="jingle", jk=mk, ref=m["id"], d=dd)
            pad = max(0.0, math.floor((dd - m["dur"]) * 16) / 16)
        elif kind == "time_tick":
            r = mprev + period - t
            item.update(k="jingle", jk="time_tick", ref=tick["id"], d=num(r))
        else:
            raise SystemExit(f"unknown clock slot {kind!r}")
        st["n"] += 1
        oal = item["k"] == "music" and vmeta.get("licence") == "EFF Open Audio License 1.0.1"
        standalone_cc_sa = (item["k"] == "music" and vmeta.get("licence") == "CC BY-SA 2.0"
                            and isinstance(vmeta.get("cc_sa_notice"), dict))
        if xf is not None:  # the clock carries the overlap: this item starts x before the previous one ends
            prev = st.get("tail")
            if oal or standalone_cc_sa or (prev and (prev.get("oal") or prev.get("standalone_cc_sa"))):
                prev = None
            is_day = is_daytime(inp, t)
            if kind == "time_tick" and prev and xf.get("music_tick"):
                # overlap into the clock tick while keeping item["t"] + item["d"] == mprev + period exact
                xt, xta = overlap(xf, prev, "tick", item["d"], t, False, is_day)
                max_extra = max(0.0, min(t - mprev, float(tick.get("dur", item["d"] + xt)) - item["d"]))
                xt = q16(min(xt, max_extra))
                xta = min(xta, xt)
                if xt > 0:
                    item["t"] = num(t - xt)
                    item["d"] = num(item["d"] + xt)
                    item["x"] = num(xt)
                    if xta != xt:
                        item["xf"] = num(xta)
            elif kind != "time_mark" and kind != "time_tick" and prev:
                x, xa = overlap(xf, prev, item["k"], item["d"], t, boundary, is_day)
                if x > 0:
                    item["t"] = num(t - x)
                    item["x"] = num(x)
                    if xa != x:
                        item["xf"] = num(xa)
            tail = {"k": item["k"], "d": item["d"], "pad": pad}
            if oal:
                tail["oal"] = True
            if standalone_cc_sa:
                tail["standalone_cc_sa"] = True
            if xf.get("outro") and item["k"] == "music":
                if vmeta.get("outro_type"):
                    tail["outro_type"] = vmeta["outro_type"]
                if vmeta.get("fade_start") is not None:
                    tail["fade_start"] = vmeta["fade_start"]
            st["tail"] = tail
        item["i"] = len(items)
        h = sha(h + canon(item))
        item["h"] = h
        items.append(item)
        t = num(item["t"] + item["d"])
        if (gap_s or gap_min) and item["k"] == "jingle" and item.get("jk") != "time_tick":
            st["jend"] = t
    return {
        "schema": SCHEMA,
        "station": inp.station["station"],
        "date": d.isoformat(),
        "tz": inp.station.get("tz", "UTC"),
        "inputs": inp.hashes,
        "prev_head": prev_head,
        "start": items[0]["t"] if items else t,
        "end": t,
        "items": items,
        "head": h,
        "state": json.loads(canon(st)),
    }


def replay(inp: Inputs, until: date):
    """Yield day files from the epoch through `until`, inclusive."""
    d = date.fromisoformat(inp.station["epoch"])
    st, head = fresh_state(), genesis(inp)
    t, _ = day_bounds(inp, d)
    while d <= until:
        day = build_day(inp, d, st, head, t)
        st = json.loads(canon(day["state"]))
        head, t = day["head"], day["end"]
        yield day
        d += timedelta(days=1)


def atomic_write(p: Path, text: str) -> None:
    """Readers (playout, the site) never see a half-written day: write a sibling, then rename over it."""
    tmp = p.with_name(f".{p.name}.tmp")
    tmp.write_text(text)
    tmp.replace(p)


def write_day(out: Path, day: dict) -> Path:
    out.mkdir(parents=True, exist_ok=True)
    p = out / f"{day['date']}.json"
    atomic_write(p, canon(day) + "\n")
    return p


def write_index(out: Path, days: list[dict]) -> None:
    idx = {
        "schema": SCHEMA + "+index",
        "days": [{"date": d["date"], "start": d["start"], "end": d["end"], "head": d["head"]} for d in days],
    }
    atomic_write(out / "index.json", canon(idx) + "\n")


# --------------------------------------------------------------------------- audit / habitual-listener KPIs

WARM_DAYS = 7           # listener simulation: days heard before counting starts
WINDOWS_3H = [(h, h + 3) for h in range(0, 24, 3)]
BACKGROUND = (8, 18)    # a 10 h background listener
COVERAGE_WARN = 0.5


def music_plays(days: list[dict], tz) -> list[tuple]:
    """(t, local day ordinal, local hour as float, vid, program, dur) of every music item, in air order."""
    out = []
    for d in days:
        for it in d["items"]:
            if it["k"] == "music":
                lt = datetime.fromtimestamp(it["t"], tz)
                out.append((it["t"], lt.date().toordinal(), lt.hour + lt.minute / 60, it["ref"], it["p"], it["d"]))
    out.sort()
    return out


def pair_repeat(plays: list[tuple]) -> tuple[int, float]:
    """Adjacent music pairs inside one program: (pairs, share of pairs that occur >= 2 times).
    A listener who knows 'A is followed by B' hears the order, not just the tracks."""
    pairs = defaultdict(int)
    for a, b in zip(plays, plays[1:]):
        if a[4] == b[4]:
            pairs[(a[3], b[3])] += 1
    tot = sum(pairs.values())
    return tot, (sum(c for c in pairs.values() if c > 1) / tot if tot else 0.0)


def window_stats(plays: list[tuple], lo: float, hi: float, warm: int = WARM_DAYS) -> dict:
    """A listener tuning in at the same local time every day, window [lo, hi) hours:
    overlap = mean share of a day's tracks that also aired in the same window the day before;
    rep7 = share of heard tracks (after `warm` days) already heard in this window within the last 7 days."""
    by_day: dict[int, set] = defaultdict(set)
    seq = []
    for _, day, hour, vid, _, _ in plays:
        if lo <= hour < hi:
            by_day[day].add(vid)
            seq.append((day, vid))
    ov = [len(by_day[d] & by_day[d + 1]) / len(by_day[d + 1]) for d in sorted(by_day) if d + 1 in by_day]
    days = sorted({p[1] for p in plays})
    first = days[0] if days else 0
    heard: dict[str, list[int]] = defaultdict(list)
    tot = rep = 0
    for day, vid in seq:
        if day - first < warm:
            heard[vid].append(day)
            continue
        tot += 1
        rep += any(day - d <= 7 for d in heard[vid])
        heard[vid].append(day)
    return {"tracks_per_day": len(seq) / max(len(days), 1), "overlap": sum(ov) / len(ov) if ov else None,
            "rep7": rep / tot if tot else None, "n": tot, "rep": rep}


def habitual(plays: list[tuple], warm: int | None = None) -> dict:
    ndays = len({p[1] for p in plays})
    warm = min(WARM_DAYS, max(1, ndays // 2)) if warm is None else warm
    per = [window_stats(plays, a, b, warm) for a, b in WINDOWS_3H]
    ovs = [w["overlap"] for w in per if w["overlap"] is not None]
    n, rep = sum(w["n"] for w in per), sum(w["rep"] for w in per)
    bg = window_stats(plays, *BACKGROUND, warm)
    return {"h3": per, "h3_overlap": sum(ovs) / len(ovs) if ovs else None, "h3_overlap_max": max(ovs) if ovs else None,
            "h3_rep7": rep / n if n else None, "h3_rep7_max": max((w["rep7"] for w in per if w["rep7"] is not None), default=None),
            "bg_overlap": bg["overlap"], "bg_rep7": bg["rep7"], "warm": warm, "days": ndays}


def distinct_tracks(plays: list[tuple]) -> int:
    return len({p[3] for p in plays})


def audit(inp: Inputs, days: list[dict]) -> dict:
    """Pool maths per program + habitual-listener KPIs of a built schedule."""
    videos = inp.catalog["videos"]
    plays = music_plays(days, inp.tz)
    n_pairs, pr = pair_repeat(plays)
    out = {"station": inp.station["station"], "days": len(days), "music_plays": len(plays),
           "distinct_tracks": distinct_tracks(plays), "pairs": n_pairs, "pair_repeat": pr,
           "habitual": habitual(plays), "programs": {}, "warnings": []}
    for pid, program in inp.station["programs"].items():
        tiers = program_tiers(inp, program, pid)
        core = tiers["core"]
        mine = [p for p in plays if p[4] == pid]
        if not core:
            continue
        scenes = {v: scene_for(inp, v, program) for v in core}
        sc = rule_scale(inp, core, scenes)
        pool_s = sum(videos[v]["dur"] for v in core)
        cs = set(core)
        air_days = len({p[1] for p in mine})
        core_h = sum(p[5] for p in mine if p[3] in cs) / 3600 / max(air_days, 1)
        all_h = sum(p[5] for p in mine) / 3600 / max(air_days, 1)
        books, authors = defaultdict(int), defaultdict(int)
        for s in scenes.values():
            books[s.get("book")] += 1
            authors[s.get("author")] += 1
        _, ppr = pair_repeat(mine)
        by_day = defaultdict(set)
        for p in mine:
            by_day[p[1]].add(p[3])
        ov = [len(by_day[d] & by_day[d + 1]) / len(by_day[d + 1]) for d in sorted(by_day) if d + 1 in by_day]
        row = {"pool": len(core), "pool_h": pool_s / 3600, "wide": len(tiers["wide"]), "share_cfg": tiers["share"],
               "share_air": 1 - core_h / all_h if all_h else 0.0, "music_h_day": all_h,
               "c": core_h / (pool_s / 3600), "rest_min": sc["video_rest"] / 60,
               "book_slots": sc["book_slots"], "author_slots": sc["author_slots"],
               "max_book": max(books.values()) / len(core), "max_author": max(authors.values()) / len(core),
               "pair_repeat": ppr, "dod_overlap": sum(ov) / len(ov) if ov else None, "plays": len(mine)}
        out["programs"][pid] = row
        if mine and row["c"] > COVERAGE_WARN:
            out["warnings"].append(f"{pid}: c={row['c']:.2f} > {COVERAGE_WARN}"
                                   + (" (whole core pool airs every day)" if row["c"] >= 1 else ""))
    return out


def pct(x) -> str:
    return "  –" if x is None else f"{100 * x:.0f}%"


def print_audit(r: dict) -> None:
    print(f"audit {r['station']}: {r['days']} days, {r['music_plays']} music plays, {r['distinct_tracks']} distinct tracks, "
          f"pair-repeat {pct(r['pair_repeat'])} of {r['pairs']} adjacent pairs")
    print(f"{'program':9} {'pool':>4} {'pool_h':>6} {'wide':>4} {'share':>5} {'mus_h/d':>7} {'c':>5} {'rest_m':>6} {'b/a':>4} "
          f"{'maxbook':>7} {'maxauth':>7} {'pairrep':>7} {'dod':>4}")
    for pid, x in r["programs"].items():
        flag = " ⚠️" if x["plays"] and x["c"] > COVERAGE_WARN else ""
        print(f"{pid:9} {x['pool']:4d} {x['pool_h']:6.1f} {x['wide']:4d} {pct(x['share_air']):>5} {x['music_h_day']:7.1f} "
              f"{x['c']:5.2f} {x['rest_min']:6.0f} {x['book_slots']}/{x['author_slots']} {pct(x['max_book']):>7} "
              f"{pct(x['max_author']):>7} {pct(x['pair_repeat']):>7} {pct(x['dod_overlap']):>4}{flag}")
    h = r["habitual"]
    print(f"habitual listener ({h['days']} days, {h['warm']} warm-up): window  tracks/d  day-over-day overlap  repeats within 7 d")
    for (a, b), w in zip(WINDOWS_3H, h["h3"]):
        print(f"  {a:02d}-{b:02d}                                 {w['tracks_per_day']:6.1f}  {pct(w['overlap']):>19}  {pct(w['rep7']):>17}")
    print(f"  3 h mean/worst: overlap {pct(h['h3_overlap'])}/{pct(h['h3_overlap_max'])}, "
          f"repeats<=7d {pct(h['h3_rep7'])}/{pct(h['h3_rep7_max'])}; "
          f"10 h background {BACKGROUND[0]:02d}-{BACKGROUND[1]:02d}: overlap {pct(h['bg_overlap'])}, repeats<=7d {pct(h['bg_rep7'])}")
    for w in r["warnings"]:
        print(f"⚠️ WARN {w}")
    if not r["warnings"]:
        print("✅ no coverage warnings")


def load_days(out: Path) -> list[dict]:
    files = sorted(out.glob("20*.json"))
    if not files:
        raise SystemExit("no schedule files")
    return [json.loads(f.read_text()) for f in files]


def cmd_audit(a, inp):
    r = audit(inp, load_days(a.out))
    if a.json:
        print(json.dumps(r, ensure_ascii=False, indent=1, sort_keys=True))
    else:
        print_audit(r)


# --------------------------------------------------------------------------- verify

def verify_chain(day: dict) -> str | None:
    h = day["prev_head"]
    for it in day["items"]:
        body = {k: v for k, v in it.items() if k != "h"}
        h = sha(h + canon(body))
        if h != it["h"]:
            return f"item {it['i']} hash mismatch"
    if h != day["head"]:
        return "head mismatch"
    return None


# --------------------------------------------------------------------------- CLI

def cmd_build(a, inp):
    start = date.fromisoformat(a.from_) if a.from_ else date.fromisoformat(inp.station["epoch"])
    last = start + timedelta(days=a.days - 1)
    kept = []
    for day in replay(inp, last):
        if date.fromisoformat(day["date"]) >= start:
            write_day(a.out, day)
            kept.append(day)
    write_index(a.out, kept)
    n = sum(len(d["items"]) for d in kept)
    relaxed = sum(1 for d in kept for it in d["items"] if it.get("relaxed"))
    print(f"built {len(kept)} days ({kept[0]['date']}..{kept[-1]['date']}), {n} items, "
          f"{relaxed} with relaxed rules; head {kept[-1]['head'][:16]}")


def cmd_verify(a, inp):
    files = sorted(a.out.glob("20*.json"))
    if not files:
        raise SystemExit("no schedule files")
    days = {f.stem: json.loads(f.read_text()) for f in files}
    bad = 0
    for name, day in days.items():
        err = verify_chain(day)
        if err:
            print(f"❌ {name}: {err}")
            bad += 1
    # recompute from the epoch and compare byte for byte
    last = date.fromisoformat(max(days))
    for day in replay(inp, last):
        f = a.out / f"{day['date']}.json"
        if day["date"] in days and f.read_text() != canon(day) + "\n":
            print(f"❌ {day['date']}: differs from a fresh replay (inputs changed or file edited)")
            bad += 1
    print("✅ verified" if not bad else f"❌ {bad} problem(s)", f"{len(days)} files")
    sys.exit(1 if bad else 0)


def find_now(out: Path, at: int):
    idx = json.loads((out / "index.json").read_text())
    for d in idx["days"]:
        if d["start"] <= at < d["end"]:
            day = json.loads((out / f"{d['date']}.json").read_text())
            for it in day["items"]:
                if it["t"] <= at < it["t"] + it["d"]:
                    return day, it
    return None, None


def describe(inp: Inputs, it: dict) -> str:
    if it["k"] == "music":
        v = inp.catalog["videos"][it["ref"]]
        return f"♪ {v['title'][:70]}"
    if it["k"] == "lost":
        s = next(s for s in inp.lost if s["id"] == it["s"])
        return f"∅ lost: {s['music'][:70]}"
    return f"⚑ {it['jk']} {it['ref']}"


def cmd_now(a, inp):
    at = int(datetime.fromisoformat(a.at.replace("Z", "+00:00")).timestamp()) if a.at else int(datetime.now(timezone.utc).timestamp())
    day, it = find_now(a.out, at)
    if not it:
        raise SystemExit("nothing scheduled at that time; run build")
    print(day["date"], it["p"], f"+{at - it['t']}s/{it['d']}s", describe(inp, it))


def cmd_explain(a, inp):
    day = json.loads((a.out / f"{a.date}.json").read_text())
    for it in day["items"][: a.limit]:
        local = datetime.fromtimestamp(it["t"], inp.tz).strftime("%H:%M:%S")
        rel = f"  [relaxed: {','.join(it['relaxed'])}]" if it.get("relaxed") else ""
        print(f"{local} {it['p']:9} {it['d']:5}s {describe(inp, it)}{rel}")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--station", type=Path, default=DEFAULT_STATION)
    ap.add_argument("--catalog", type=Path, default=DEFAULT_CATALOG)
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--rights-scope", choices=["all", "world"], default="all",
                    help="filter catalog videos by rights_scope ('world' = US/global PD+CC; 'all' = EU full)")
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build")
    b.add_argument("--days", type=int, default=14)
    b.add_argument("--from", dest="from_")
    sub.add_parser("verify")
    au = sub.add_parser("audit")
    au.add_argument("--json", action="store_true")
    n = sub.add_parser("now")
    n.add_argument("--at")
    e = sub.add_parser("explain")
    e.add_argument("date")
    e.add_argument("--limit", type=int, default=40)
    a = ap.parse_args(argv)
    inp = load_inputs(a.station, a.catalog, rights_scope=a.rights_scope)
    {"build": cmd_build, "verify": cmd_verify, "now": cmd_now, "explain": cmd_explain, "audit": cmd_audit}[a.cmd](a, inp)


if __name__ == "__main__":
    main()
