"""Stateless Streamable HTTP JSON-RPC 2.0 MCP Server for Patefona (`mcp.patefona.com` / `POST /mcp`).

Stdlib only, zero session state, zero open SSE sockets, zero auth required.
Follows the stateless Streamable HTTP MCP pattern (`sessionIdGenerator: undefined`,
`enableJsonResponse: true`, per-IP rate limit, 32 KB max body, `Cache-Control: no-store`, CORS `*`)
and a SEP-2127 Server Card v1 (`/.well-known/mcp.json`).

Supported JSON-RPC 2.0 methods:
  - server/discover          (2026-07-28, with per-request metadata)
  - initialize               (legacy protocol versions through 2025-11-25)
  - notifications/initialized (returns 202 Accepted empty body per Streamable HTTP spec)
  - ping
  - tools/list, tools/call   (8 tools: now_playing, list_streams, setup_device, search_archive, get_schedule, curate_for_activity, get_broadcast_receipt, verify_day_receipt)
  - resources/list, resources/read (patefona://skill, patefona://streams.m3u)
  - prompts/list, prompts/get      (tune_my_device, what_is_playing)
"""
from __future__ import annotations

import base64
import datetime
import hashlib
import html
import json
import math
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

APP_DIR = Path(__file__).resolve().parents[1]
SITE_DIR = APP_DIR / "site"
_SITE_CATALOG = SITE_DIR / "data" / "catalog.json"
_EXAMPLE_CATALOG = APP_DIR.parent / "examples" / "catalog.json"
CATALOG_PATH = _SITE_CATALOG if _SITE_CATALOG.is_file() else _EXAMPLE_CATALOG
CREDITS_PATH = SITE_DIR / "data" / "radio-credits.json"
SCHED_DIR = SITE_DIR / "data" / "schedule"
RECEIPTS_DIR = SCHED_DIR / "receipts"
JWKS_PATH = SITE_DIR / ".well-known" / "bernstein-keys.json"
SKILL_PATH = SITE_DIR / "SKILL.md"
BERNSTEIN_VERIFIER_ORIGIN = "https://mcp.bernstein.run"

SERVER_NAME = "com.patefona/mcp"
SERVER_TITLE = "Patefona Literary Broadcasting MCP"
SERVER_VERSION = "1.0.1"
MODERN_PROTOCOL = "2026-07-28"
LEGACY_PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]
SUPPORTED_PROTOCOLS = [MODERN_PROTOCOL, *LEGACY_PROTOCOLS]
META_PREFIX = "io.modelcontextprotocol/"
CACHEABLE_METHODS = {
    "server/discover", "tools/list", "resources/list", "resources/templates/list",
    "resources/read", "prompts/list",
}
MCP_MAX_BODY = 32 * 1024

PROGRAMS = {
    "nep": {"ru": "Граммофон нэпа", "en": "NEP Gramophone"},
    "road": {"ru": "Поезд дальше не идёт", "en": "End of the Line"},
    "fools": {"ru": "Идиот и горжусь", "en": "Proud to Be an Idiot"},
    "march": {"ru": "Не в ногу", "en": "Out of Step"},
    "jazz": {"ru": "Джаз на рёбрах", "en": "Jazz on Bones"},
    "kommunal": {"ru": "Классика в коммуналке", "en": "Classics in the Kommunalka"},
    "watched": {"ru": "Песни под надзором", "en": "Songs Under Surveillance"},
    "spooky": {"ru": "Чур меня", "en": "Keep Away"},
    "murakami": {"ru": "Кот, виски и пластинки", "en": "Cats, Whisky and Records"},
    "highway": {"ru": "Ночная трасса", "en": "Night Highway"},
    "mountain": {"ru": "Волшебная гора", "en": "The Magic Mountain"},
    "sheep": {"ru": "Электроовцы", "en": "Electric Sheep"},
    "shelf": {"ru": "Вся полка", "en": "The Whole Shelf"},
}

STREAMS = [
    {
        "key": "warm",
        "id": "radio-warm",
        "title": "Radio · Valve / Warm",
        "url": "https://patefona.com/radio-warm.mp3",
        "m3u": "https://tv.patefona.com/tv/patefona-streams.m3u",
        "codec": "MP3 128 kbps CBR, 44.1 kHz stereo",
        "loudness": "-16 LUFS integrated, -1.0 dBTP true-peak, tube tanh harmonic warmth + 6.5 kHz gentle shelf",
        "region": "eu+world",
        "use": "Default room & speaker stream — warm archival shellac & open-licensed literary recordings.",
    },
    {
        "key": "clean",
        "id": "radio-clean",
        "title": "Radio · Clean",
        "url": "https://patefona.com/radio.mp3",
        "m3u": "https://tv.patefona.com/tv/patefona-streams.m3u",
        "codec": "MP3 128 kbps CBR, 44.1 kHz stereo",
        "loudness": "-16 LUFS integrated, -1.0 dBTP true-peak, uncoloured transfer",
        "region": "eu+world",
        "use": "Reference uncoloured stream for hi-fi systems, headphones, or client-side DSP / FFmpeg Background Mode.",
    },
    {
        "key": "world_pd",
        "id": "radio-world",
        "title": "Radio (World) · Pre-1926 recordings",
        "url": "https://patefona.com/radio-world.mp3",
        "url_warm": "https://patefona.com/radio-world-warm.mp3",
        "m3u": "https://tv.patefona.com/tv/patefona-streams.m3u",
        "codec": "MP3 128 kbps CBR, 44.1 kHz stereo",
        "loudness": "-16 LUFS integrated, -1.0 dBTP true-peak",
        "region": "world",
        "use": "Pre-1926 archival recordings and open-licensed works (credits per recording on https://patefona.com/#credits) — ideal for cafés, bookshops & global venues.",
    },
    {
        "key": "tv_audio",
        "id": "tv-audio",
        "title": "EMPTY-V: 1948 · Audio only",
        "url": "https://tv.patefona.com/tv/audio.m3u8",
        "m3u": "https://tv.patefona.com/tv/patefona-tv-audio.m3u",
        "codec": "AAC-LC 128 kbps HLS",
        "loudness": "-18 LUFS integrated, frame-synced with EMPTY-V: 1948",
        "region": "global",
        "use": "Continuous early-cinema piano & orchestral accompaniment without video.",
    },
    {
        "key": "tv_video",
        "id": "tv-video",
        "title": "EMPTY-V: 1948 · KVN-49 Kinescope (Video + Audio)",
        "url": "https://tv.patefona.com/tv/live.m3u8",
        "m3u": "https://tv.patefona.com/tv/patefona-tv.m3u",
        "codec": "H.264 960x720 (4:3) @ 25 fps + AAC-LC 128 kbps HLS",
        "loudness": "-18 LUFS integrated, baked late-1940s KVN-49 scanlines, barrel curve & phosphor tint",
        "region": "global",
        "use": "24/7 public-domain silent cinema & early actualities for Android TVs, Apple TV, Chromecast, or wall projectors.",
    },
    {
        "key": "kids",
        "id": "radio-kids",
        "title": "Music Box 0+",
        "url": "https://patefona.com/radio-kids-warm.mp3",
        "url_clean": "https://patefona.com/radio-kids.mp3",
        "m3u": "https://patefona.com/patefona-kids.m3u",
        "codec": "MP3 128 kbps CBR, 44.1 kHz stereo",
        "loudness": "-18 LUFS integrated gentle bus",
        "region": "global",
        "use": "0+ child-safe instrumental classical, celesta & bedtime lullabies (zero ads, zero telemetry).",
    },
    {
        "key": "all_m3u",
        "id": "patefona-streams-m3u",
        "title": "Combined M3U Playlist (All Channels)",
        "url": "https://tv.patefona.com/tv/patefona-streams.m3u",
        "m3u": "https://tv.patefona.com/tv/patefona-streams.m3u",
        "codec": "audio/x-mpegurl",
        "loudness": "n/a",
        "region": "global",
        "use": "Drop-in multi-channel playlist for VLC, MPV, Foobar2000, Sonos, WiiM, or MPD.",
    },
]

# Real-time 6-stage FFmpeg psychoacoustic Background Mode `-af` chains matching `js/background-eq.js`
# Uses built-in `libavfilter` `crossfeed` (no optional `libbs2b` dependency) and calibrated distance step-down (~-2.2 / -3.9 / -5.4 LU).
FFMPEG_BG_FILTERS = {
    "off": "",
    "my_room": (
        "extrastereo=m=1.12,"
        "crossfeed=strength=0.22:range=0.6:level_in=0.92:level_out=1.0,"
        "equalizer=f=3000:t=q:w=1.0:g=-1.6,"
        "treble=g=-2.0:f=6500,"
        "aecho=0.88:0.88:14|21:0.12|0.08,"
        "acompressor=threshold=-20dB:ratio=1.8:attack=18:release=200:makeup=1,"
        "volume=2.1dB"
    ),
    "living_room": (
        "extrastereo=m=1.22,"
        "crossfeed=strength=0.32:range=0.5:level_in=0.90:level_out=1.0,"
        "equalizer=f=3000:t=q:w=1.0:g=-2.8,"
        "treble=g=-3.5:f=5200,"
        "aecho=0.84:0.86:19|31|44:0.15|0.11|0.08,"
        "acompressor=threshold=-20dB:ratio=1.8:attack=18:release=210:makeup=1,"
        "volume=1.4dB"
    ),
    "cafe": (
        "extrastereo=m=1.32,"
        "crossfeed=strength=0.42:range=0.45:level_in=0.88:level_out=1.0,"
        "highpass=f=85,"
        "equalizer=f=3000:t=q:w=0.95:g=-4.0,"
        "treble=g=-5.2:f=4400,"
        "aecho=0.80:0.84:24|39|58|79:0.18|0.14|0.10|0.07,"
        "acompressor=threshold=-20dB:ratio=1.8:attack=18:release=220:makeup=1,"
        "volume=0.4dB"
    ),
}


class McpLimiter:
    """Generous read-only rate limiter: 60 requests / 60s per normalized client IP."""

    def __init__(self, limit: int = 60, window_sec: int = 60):
        self.limit = limit
        self.window = window_sec
        self._lock = threading.Lock()
        self._hits: dict[str, list[float]] = {}

    def check(self, client_key: str, now: float | None = None) -> tuple[bool, int]:
        now = time.monotonic() if now is None else now
        cutoff = now - self.window
        with self._lock:
            if len(self._hits) > 4096:
                self._hits = {k: [t for t in ts if t > cutoff] for k, ts in self._hits.items() if ts and ts[-1] > cutoff}
            arr = [t for t in self._hits.get(client_key, []) if t > cutoff]
            if len(arr) >= self.limit:
                self._hits[client_key] = arr
                retry = max(1, int(self.window - (now - arr[0])))
                return False, retry
            arr.append(now)
            self._hits[client_key] = arr
            return True, 0


class ArchiveStore:
    """Lazy, memory-light loader over catalog.json (720 scenes, 31 playlists) and radio-credits.json (admitted recordings)."""

    def __init__(self, site_dir: Path = SITE_DIR):
        self.site_dir = site_dir
        self._lock = threading.Lock()
        self._loaded = False
        self.scenes: list[dict] = []
        self.scene_by_id: dict[int, dict] = {}
        self.playlists: list[dict] = []
        self.credits: list[dict] = []
        self.credit_by_norm: dict[str, dict] = {}
        self._example_days: list[dict] | None = None
        self._tv_catalog: tuple[tuple[int, ...], frozenset[str]] | None = None

    @staticmethod
    def norm_rec(s: str) -> str:
        s = re.sub(r"\.[a-z0-9]{2,4}$", "", str(s or ""), flags=re.I)
        return re.sub(r"\s+[—–-]\s+", " - ", s).strip().lower()

    @staticmethod
    def _disc_number(value) -> str:
        if not isinstance(value, (str, int)):
            return ""
        key = re.sub(r"[\s.()‐‑‒–—-]", "", str(value).casefold())
        return key if key.isalnum() and any(c.isdecimal() for c in key) else ""

    def disc_credits(self, query: str) -> list[dict] | None:
        """Exact local matches. None continues text search, [] is a field-specific miss."""
        prefix, colon, value = query.partition(":")
        fields = {"catalog": "catalog_no", "catalogue": "catalog_no", "matrix": "matrix"}
        field = fields.get(prefix.strip().casefold()) if colon else None
        key = self._disc_number(value if field else query)
        if not key:
            return [] if field else None
        names = (field,) if field else ("catalog_no", "matrix")
        hits = [c for c in self.credits if any(self._disc_number(c.get(name)) == key for name in names)]
        return hits if hits or field else None

    def ensure(self):
        if self._loaded:
            return
        with self._lock:
            if self._loaded:
                return
            cat_p = self.site_dir / "data" / "catalog.json"
            if not cat_p.exists() and _EXAMPLE_CATALOG.exists():
                cat_p = _EXAMPLE_CATALOG
            cat = {}
            if cat_p.exists():
                cat = json.loads(cat_p.read_text(encoding="utf-8"))
                self.scenes = cat.get("scenes", [])
                self.scene_by_id = {s["id"]: s for s in self.scenes if "id" in s}
                self.playlists = cat.get("playlists", [])
            cred_p = self.site_dir / "data" / "radio-credits.json"
            if cred_p.exists():
                cred = json.loads(cred_p.read_text(encoding="utf-8"))
                self.credits = cred.get("credits", [])
                for c in self.credits:
                    # Only the old bundled row mislabels this Columbia pressing as Callas.
                    if (c.get("id") == "c6578d3e4cd" and c.get("artist") == "" and c.get("work_year") == 1954
                            and str(c.get("file")).endswith("Columbia-7340-49571.flac")
                            and str(c.get("music")).endswith("Мария Каллас, 1954")):
                        c.update({
                            "artist": "Rosa Ponselle",
                            "work_year": 1919,
                            "music": "Дж. Пуччини, «Мадам Баттерфляй» — «Un bel dì vedremo» — Роза Понсель, 1919",
                        })
                    if c.get("file"):
                        self.credit_by_norm[self.norm_rec(c["file"])] = c
            elif cat.get("videos"):
                vid_scene = {s["vid"]: s for s in self.scenes if s.get("vid")}
                for vid, v in cat["videos"].items():
                    sc = vid_scene.get(vid, {})
                    row = {
                        "id": vid,
                        "file": v.get("title", vid),
                        "music": v.get("music") or sc.get("music") or v.get("title", vid),
                        "artist": v.get("artist", ""),
                        "licence": v.get("licence", "Public domain"),
                        "licence_url": v.get("licence_url", ""),
                        "work_year": v.get("work_year"),
                        "scene": sc.get("id"),
                        "book": sc.get("book"),
                        "rights_scope": v.get("rights_scope", "world"),
                    }
                    self.credits.append(row)
                    if row["file"]:
                        self.credit_by_norm[self.norm_rec(row["file"])] = row
                    if row["music"]:
                        self.credit_by_norm[self.norm_rec(row["music"])] = row
            self._loaded = True

    def _fallback_days(self) -> list[dict]:
        if self._example_days is not None:
            return self._example_days
        st_p = APP_DIR.parent / "examples" / "station.json"
        if not (st_p.is_file() and _EXAMPLE_CATALOG.is_file()):
            self._example_days = []
            return self._example_days
        import sys as _sys
        rot_dir = str(APP_DIR / "rotator")
        if rot_dir not in _sys.path:
            _sys.path.insert(0, rot_dir)
        import rotator as _rot
        inp = _rot.load_inputs(st_p, _EXAMPLE_CATALOG)
        ep = datetime.date.fromisoformat(inp.station["epoch"])
        self._example_days = list(_rot.replay(inp, ep + datetime.timedelta(days=1)))
        return self._example_days

    def _playable_ids(self, catalog: Path) -> frozenset[str]:
        # Availability can change without a new schedule, input digest or archive.
        # Read the identity and data from the same open file across atomic replacements.
        try:
            with self._lock, catalog.open("rb") as src:
                st = os.fstat(src.fileno())
                stamp = (st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns)
                if self._tv_catalog and self._tv_catalog[0] == stamp:
                    return self._tv_catalog[1]
                data = json.load(src)
                if not isinstance(data, dict) or not isinstance(data.get("videos"), dict):
                    return frozenset()
                playable = frozenset(
                    vid for vid, video in data["videos"].items()
                    if isinstance(video, dict) and vid != "8HLUpWIW860"  # also retired in the TV player's automatic queue
                    and video.get("playable") is not False and video.get("embeddable") is not False
                )
                self._tv_catalog = stamp, playable
                return playable
        except (OSError, ValueError):
            return frozenset()

    def _available_slots(self, catalog: Path, current: dict, upcoming: list[dict]) -> tuple[dict, list[dict]]:
        playable = self._playable_ids(catalog)

        def admitted(item: dict) -> bool:
            return item.get("k") != "music" or item.get("ref") in playable

        if not admitted(current):
            # The frozen slot still owns this time. Never advance the next recording.
            current = {"k": "unavailable", "t": current["t"], "d": current["d"], "p": current.get("p", "")}
        return current, [item for item in upcoming if admitted(item)]

    def schedule_at(self, ts: float) -> tuple[dict | None, list[dict]]:
        """Returns (current_slot_info, upcoming_items) around unix timestamp `ts`."""
        self.ensure()
        idx_p = self.site_dir / "data" / "schedule" / "index.json"
        if not idx_p.exists():
            fb_days = self._fallback_days()
            if not fb_days:
                return None, []
            day = next((d for d in fb_days if d["start"] <= ts < d["end"]), fb_days[0])
            items = day.get("items", [])
            if not items:
                return None, []
            ts_eff = ts if day["start"] <= ts < day["end"] else day["start"] + (int(ts) % 3600)
            lo, hi = 0, len(items) - 1
            while lo < hi:
                mid = (lo + hi + 1) >> 1
                if items[mid]["t"] <= ts_eff:
                    lo = mid
                else:
                    hi = mid - 1
            upcoming = list(items[lo + 1 :])
            if len(fb_days) > 1 and day is fb_days[0]:
                upcoming.extend(fb_days[1].get("items", []))
            return self._available_slots(_EXAMPLE_CATALOG, items[lo], upcoming)
        idx = json.loads(idx_p.read_text(encoding="utf-8"))
        days = idx.get("days", [])
        cur_day_meta = next((d for d in days if d["start"] <= ts < d["end"]), None)
        if not cur_day_meta and days:
            cur_day_meta = days[0]
        if not cur_day_meta:
            return None, []

        day_p = self.site_dir / "data" / "schedule" / f"{cur_day_meta['date']}.json"
        if not day_p.exists():
            return None, []
        day = json.loads(day_p.read_text(encoding="utf-8"))
        items = day.get("items", [])
        if not items:
            return None, []

        lo, hi = 0, len(items) - 1
        while lo < hi:
            mid = (lo + hi + 1) >> 1
            if items[mid]["t"] <= ts:
                lo = mid
            else:
                hi = mid - 1
        cur = items[lo]

        # Collect upcoming items across day boundary if needed
        upcoming = list(items[lo + 1 :])
        nx_meta = next((d for d in days if d["start"] == day["end"]), None)
        if nx_meta:
            nx_p = self.site_dir / "data" / "schedule" / f"{nx_meta['date']}.json"
            if nx_p.exists():
                upcoming.extend(json.loads(nx_p.read_text(encoding="utf-8")).get("items", []))
        return self._available_slots(self.site_dir / "data/catalog.json", cur, upcoming)


STORE = ArchiveStore()


def _fetch_json(url: str, timeout: float = 2.5) -> dict | None:
    req = urllib.request.Request(url, headers={"User-Agent": "patefona-mcp/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if resp.status == 200:
                return json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, ValueError, OSError):
        return None
    return None


def _stream_url_for(stream_key: str) -> dict:
    by_key = {
        "warm": STREAMS[0],
        "clean": STREAMS[1],
        "world": STREAMS[2],
        "world_pd": STREAMS[2],
        "tv_audio": STREAMS[3],
        "tv_video": STREAMS[4],
    }
    return by_key.get(stream_key, STREAMS[0])


def _current_radio_slot(now: dict, clock: float) -> bool:
    start, duration = now.get("t"), now.get("d")
    if any(type(x) not in (int, float) or abs(x) > 1e12 or not math.isfinite(x) for x in (start, duration)):
        return False
    return duration > 0 and start - 10 <= clock < start + duration + 10


def _radio_literary_reference(now: dict, now_ts: float | None = None) -> dict | None:
    """Pass reviewed recording-bound evidence through without inventing a quote."""
    if not _current_radio_slot(now, time.time() if now_ts is None else now_ts):
        return None
    value = now.get("literary")
    kinds = {"work_named", "work_heard", "cycle_heard", "same_recording", "comparison", "text_setting", "adaptation", "literary_response", "composer", "performer", "editorial_scene", "editorial_theme", "unknown"}
    if now.get("k") != "music" or now.get("scope") not in ("world", "eu") or now.get("replacement_reason"):
        return None
    if now.get("literary_status") != "matched" or not isinstance(value, dict):
        return None
    if not isinstance(now.get("ref"), str) or value.get("recording_id") != now["ref"] or value.get("kind") not in kinds:
        return None
    kind = value["kind"]
    if kind == "same_recording" and (value.get("scope") != "recording" or value.get("confidence") != "high"):
        return None
    if kind in {"work_heard", "cycle_heard", "comparison"} and value.get("scope") != "composition":
        return None
    if not re.fullmatch(r"[a-f0-9]{64}", str(value.get("revision", ""))):
        return None
    status = "unresolved" if kind == "unknown" else "editorial" if kind.startswith("editorial_") else "verified"
    if value.get("evidence_status") != status:
        return None
    payload = {"kind": kind, "evidenceStatus": status, "recordingId": now["ref"]}
    for name, field in (("book", "book_title"), ("author", "author"), ("chapter", "chapter"),
                        ("basis", "basis"), ("editorialNote", "editorial"), ("uncertainty", "uncertainty")):
        pair = {lang: value.get(f"{field}_{lang}") for lang in ("ru", "en")}
        if any(not isinstance(text, str) or len(text) > 900 for text in pair.values()):
            return None
        payload[name] = pair
    sources = value.get("sources")
    if not isinstance(sources, list) or not 1 <= len(sources) <= 12:
        return None
    if kind == "same_recording" and not {"primary", "catalog"} <= {
        s.get("kind") for s in sources if isinstance(s, dict) and isinstance(s.get("kind"), str)
    }:
        return None
    payload["sources"] = []
    for source in sources:
        if not isinstance(source, dict) or not isinstance(source.get("url"), str) or not isinstance(source.get("title"), str):
            return None
        try:
            url = urllib.parse.urlsplit(source["url"])
            if url.scheme != "https" or not url.netloc or url.username or url.password:
                return None
        except ValueError:
            return None
        payload["sources"].append({"url": source["url"], "title": source["title"]})
    return payload


def tool_now_playing(args: dict, fetcher=_fetch_json, now_ts: float | None = None) -> dict:
    STORE.ensure()
    region = "world" if str(args.get("region", "")).lower() == "world" else "eu"
    ts = time.time() if now_ts is None else now_ts

    # 1. Scheduled TV / Literary Broadcast Clock (deterministic 24/7)
    cur_it, upcoming = STORE.schedule_at(ts)
    sched_payload = None
    if cur_it:
        scene_id = cur_it.get("s")
        unavailable = cur_it.get("k") == "unavailable"
        if not unavailable and (cur_it.get("k") == "jingle" or scene_id not in STORE.scene_by_id) and upcoming:
            nxt_music = next((x for x in upcoming if x.get("k") != "jingle" and x.get("s") in STORE.scene_by_id), None)
            if nxt_music:
                scene_id = nxt_music.get("s")
        sc = STORE.scene_by_id.get(scene_id) if scene_id else None
        prog_id = cur_it.get("p", "")
        prog_names = PROGRAMS.get(prog_id, {"en": prog_id, "ru": prog_id})
        rem = max(0, round((cur_it["t"] + cur_it["d"]) - ts, 1))
        sched_payload = {
            "programId": prog_id,
            "program": prog_names["en"],
            "programRu": prog_names["ru"],
            "slotKind": cur_it.get("k"),
            "remainingSeconds": rem,
            "music": (sc.get("en", {}).get("music") or sc.get("music")) if sc else None,
            "book": (sc.get("en", {}).get("book") or sc.get("book")) if sc else None,
            "author": sc.get("author") if sc else None,
            "chapter": sc.get("chapter") if sc else None,
            "quote": (sc.get("en", {}).get("scene") or sc.get("scene")) if sc else None,
            "grade": sc.get("grade") if sc else None,
        }
        if unavailable:
            cue = next((it for it in upcoming if it.get("k") == "music"), None)
            sched_payload["nextMusicStartsAtUtc"] = (
                datetime.datetime.fromtimestamp(cue["t"], datetime.timezone.utc).isoformat() if cue else None
            )

    # The geo alias resolves for the mixer host, not the requested broadcast.
    np_url = os.environ.get("PATEFONA_NOWPLAYING_URL", f"https://patefona.com/nowplaying-{region}.json")
    ice_url = os.environ.get("PATEFONA_ICECAST_STATUS_URL", "https://patefona.com/status-json.xsl")
    radio_title = ""
    np_js = fetcher(np_url)
    start = np_js.get("t") if isinstance(np_js, dict) else None
    # Accept a start-only legacy title for two polls, never as evidence.
    legacy_start = (type(start) in (int, float) and ts - 30 < start <= ts + 10
                    and not {"d", "literary", "literary_status"}.intersection(np_js))
    stale = (isinstance(np_js, dict) and not legacy_start
             and ("t" in np_js or "d" in np_js or np_js.get("literary_status") == "matched")
             and not _current_radio_slot(np_js, ts))
    expired_title = np_js.get("title") if stale else None
    if isinstance(np_js, dict) and not stale and np_js.get("title") and np_js.get("scope", region) == region:
        radio_title = str(np_js["title"])
    else:
        np_js = {}  # A different region's JSON must not supply a book or recording ID.
        ice_js = fetcher(ice_url)
        sources = (ice_js or {}).get("icestats", {}).get("source") or []
        if isinstance(sources, dict):
            sources = [sources]
        for mount in (f"/radio-{region}.mp3", f"/radio-{region}-warm.mp3"):
            picked = next((s for s in sources if s.get("title") and s["title"] != expired_title and str(s.get("listenurl", "")).endswith(mount)), None)
            if picked:
                radio_title = str(picked["title"])
                break

    rec_part = radio_title.partition(" · ")[0]
    live_ref = np_js.get("ref") if isinstance(np_js, dict) else None
    cred = next((row for row in STORE.credits if row.get("id") == live_ref), None) if isinstance(live_ref, str) else STORE.credit_by_norm.get(STORE.norm_rec(rec_part)) if rec_part else None
    radio_payload = {
        "region": region,
        "streamUrl": f"https://patefona.com/radio-{region}-warm.mp3",
        "cleanStreamUrl": f"https://patefona.com/radio-{region}.mp3",
        "rawTitle": radio_title or None,
        "recording": (cred.get("music") if cred else rec_part) or None,
        "artist": (str(cred.get("artist", "")).splitlines()[0] if cred and cred.get("artist") else None),
        "year": cred.get("work_year") if cred else None,
        "licence": cred.get("licence") if cred else "Public domain / CC",
        "sourceUrl": cred.get("page") if cred else None,
        "book": None,
        "chapter": None,
        "quote": None,
    }
    reference = _radio_literary_reference(np_js, ts)
    if reference:
        radio_payload.update({"book": reference["book"]["en"], "author": reference["author"]["en"],
                              "chapter": reference["chapter"]["en"] or None, "quote": None,
                              "grade": reference["kind"], "literaryReference": reference})
    else:
        status = np_js.get("literary_status")
        radio_payload.update({"grade": "unknown",
                              "literaryStatus": "invalid" if status == "matched" else str(status or "unreviewed")})

    # 3. Live EMPTY-V: 1948 video and audio (`tv.patefona.com/tv/now.json`)
    tv_now_url = os.environ.get("PATEFONA_TV_NOW_URL", "https://tv.patefona.com/tv/now.json")
    tv_js = fetcher(tv_now_url) or {}
    tv_payload = {
        "id": tv_js.get("id"),
        "title": tv_js.get("title"),
        "durationSeconds": tv_js.get("duration"),
        "videoHlsUrl": "https://tv.patefona.com/tv/live.m3u8",
        "audioHlsUrl": "https://tv.patefona.com/tv/audio.m3u8",
    }

    return {
        "timestamp": datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).isoformat(),
        "radioI": radio_payload,
        "tv1948AndRadioII": tv_payload,
        "literaryClock": sched_payload,
    }


def tool_list_streams() -> dict:
    return {
        "station": "Patefona — Literary Broadcasting",
        "websiteUrl": "https://patefona.com",
        "combinedPlaylistM3u": "https://tv.patefona.com/tv/patefona-streams.m3u",
        "note": "Archival and open-licensed streams, zero ads, zero DRM; credits per recording on https://patefona.com/#credits. Venues should use world_pd (pre-1926 recordings and open-licensed works) or check local PRO rules where applicable.",
        "streams": STREAMS,
    }


def tool_setup_device(args: dict) -> dict:
    raw_dev = str(args.get("device") or "macos").strip().lower().replace("-", "_").replace(" ", "_")
    stream_key = str(args.get("stream") or ("tv_video" if "tv" in raw_dev else "warm")).strip().lower()
    bg_raw = str(args.get("background_mode") or "off").strip().lower().replace("-", "_").replace(" ", "_")
    if bg_raw == "room":
        bg_raw = "my_room"
    elif bg_raw == "living":
        bg_raw = "living_room"
    if bg_raw not in FFMPEG_BG_FILTERS:
        bg_raw = "off"

    st = _stream_url_for(stream_key)
    url = st["url"]
    sonos_uri = url.replace("https://", "x-rincon-mp3radio://", 1) if url.endswith(".mp3") else url
    af = FFMPEG_BG_FILTERS[bg_raw]
    mpv_af = f' --af="lavfi=[{af}]"' if af else ""
    ffplay_af = f' -af "{af}"' if af else ""

    aliases = {
        "google_tv": "android_tv",
        "fire_tv": "android_tv",
        "shield": "android_tv",
        "bravia": "android_tv",
        "nest_hub": "chromecast",
        "google_cast": "chromecast",
        "cast": "chromecast",
        "homepod": "apple_tv",
        "airplay": "apple_tv",
        "ios": "apple_tv",
        "iphone": "apple_tv",
        "ipad": "apple_tv",
        "wiim": "sonos",
        "dlna": "sonos",
        "upnp": "sonos",
        "ha": "home_assistant",
        "homeassistant": "home_assistant",
        "lg_webos": "samsung_tizen",
        "webos": "samsung_tizen",
        "tizen": "samsung_tizen",
        "smart_tv": "samsung_tizen",
        "mac": "macos",
        "osx": "macos",
        "ubuntu": "linux",
        "debian": "linux",
        "raspberry_pi": "linux",
        "win": "windows",
        "pc": "windows",
        "cli": "terminal",
    }
    dev = aliases.get(raw_dev, raw_dev)

    recipes = {
        "android_tv": {
            "platform": "Android TV / Google TV / Fire TV",
            "discovery": [
                "dns-sd -B _adb-tls-connect._tcp local.  # or check router / TV Settings -> About -> Status -> IP",
                "adb connect <TV_IP>:5555",
            ],
            "commands": [
                f'# Option A: Open 24/7 KVN-49 kinescope video or radio stream directly in VLC / system player',
                f'adb shell am start -a android.intent.action.VIEW -d "{url}"',
                f'# Option B: Launch full 10-foot D-pad station UI in TV browser',
                'adb shell am start -a android.intent.action.VIEW -d "https://patefona.com/?tv=1&channel=tv1948"',
            ],
            "notes": "Remote D-pad arrows, OK/Select (keyCode 23), Back, MediaPlayPause, and ChannelUp/ChannelDown work out of the box.",
        },
        "chromecast": {
            "platform": "Chromecast / Google Nest Hub / Cast Speakers",
            "discovery": [
                "pipx install catt && catt scan",
            ],
            "commands": [
                f'catt -d "<DEVICE_NAME>" cast "{url}"',
                '# Stop or adjust volume from terminal:',
                'catt -d "<DEVICE_NAME>" volume 65',
            ],
            "notes": "Use stream='tv_video' (live.m3u8) for TVs/Nest Hub displays, or stream='warm' (radio-warm.mp3) for audio-only Cast speakers.",
        },
        "apple_tv": {
            "platform": "Apple TV / HomePod / AirPlay (macOS & iOS)",
            "discovery": [
                "pipx install pyatv && atvremote scan",
            ],
            "commands": [
                f'# Stream directly to Apple TV / HomePod via pyatv:',
                f'atvremote --id <APPLE_TV_ID> play_url="{url}"',
                f'# Or open in QuickTime / Music / VLC on macOS and select AirPlay target:',
                f'open -a "QuickTime Player" "{url}"',
                '# iOS / macOS Shortcuts one-liner: Add action "Open URLs" -> https://tv.patefona.com/tv/patefona-streams.m3u (or tap AirPlay inside Safari on https://patefona.com)',
            ],
            "notes": "Safari on iOS/macOS supports native AirPlay directly from patefona.com's AirPlay button with zero extra apps.",
        },
        "sonos": {
            "platform": "Sonos / WiiM / UPnP-DLNA Speakers",
            "discovery": [
                'python3 -c "import soco; print([(z.player_name, z.ip_address) for z in soco.discover() or []])"',
            ],
            "commands": [
                "# Play immediately on Sonos speaker via Python SoCo:",
                f'python3 -c "import soco; z = soco.by_name(\'<ROOM_NAME>\') or next(iter(soco.discover())); z.play_uri(\'{sonos_uri}\', title=\'Patefona Radio\')"',
                f"# Or add custom radio URL in Sonos / WiiM Home App -> TuneIn / Open Network Stream: {url}",
            ],
            "notes": "Sonos MP3 radio streams use x-rincon-mp3radio://. Check device support before using HLS.",
        },
        "home_assistant": {
            "platform": "Home Assistant (`media_player.play_media`)",
            "discovery": [
                'curl -s -H "Authorization: Bearer $HA_TOKEN" "$HA_URL/api/states" | jq -r \'.[].entity_id | select(startswith("media_player."))\'',
            ],
            "commands": [
                f"""curl -X POST -H "Authorization: Bearer $HA_TOKEN" -H "Content-Type: application/json" \\
  -d '{{"entity_id": "media_player.living_room", "media_content_id": "{url}", "media_content_type": "{"video" if stream_key == "tv_video" else "music"}"}}' \\
  "$HA_URL/api/services/media_player/play_media" """,
            ],
            "yaml": (
                "action: media_player.play_media\n"
                "target:\n"
                "  entity_id: media_player.living_room\n"
                "data:\n"
                f"  media_content_id: {url}\n"
                f"  media_content_type: {'video' if stream_key == 'tv_video' else 'music'}\n"
            ),
            "notes": "Works across Sonos, Cast, Apple TV, Music Assistant, and MPD media_player entities.",
        },
        "samsung_tizen": {
            "platform": "Samsung Tizen / LG webOS Smart TVs",
            "discovery": [
                "ares-setup-device --search  # LG webOS CLI, or open TV Web Browser directly",
            ],
            "commands": [
                '# LG webOS (via @webos-tools/cli): open 10-foot TV UI in browser',
                'ares-launch com.webos.app.browser -p \'{"target":"https://patefona.com/?tv=1&channel=tv1948"}\'',
                f'# DLNA / Media Server push (dlnap):',
                f'dlnap --ip <TV_IP> --play "{url}"',
            ],
            "notes": "Opening `https://patefona.com` in the built-in Tizen or webOS browser automatically activates the 10-foot D-pad TV layout.",
        },
        "macos": {
            "platform": "macOS (Background CLI Player + Chrome Standalone App)",
            "discovery": ["which mpv ffplay vlc || brew install mpv"],
            "commands": [
                f'# Headless background playback with real-time Background Mode ({bg_raw}):',
                f'mpv --no-video{mpv_af} "{url}"',
                f'# Alternative via FFmpeg ffplay:',
                f'ffplay -nodisp -autoexit -loglevel warning{ffplay_af} "{url}"',
                '# Install standalone Google Chrome App (dock icon + media keys):',
                'open -a "Google Chrome" "https://patefona.com/?variant=atelier"  # then click "Install App" in the address bar / header',
            ],
            "notes": "When background_mode is my_room, living_room, or cafe, the FFmpeg -af chain applies M/S widening, Bauer BS2B crossfeed, 3 kHz presence dip, high-shelf roll-off, early reflections (aecho), and gentle bus compression right in terminal.",
        },
        "linux": {
            "platform": "Linux / PipeWire / Raspberry Pi",
            "discovery": ["command -v mpv ffplay cvlc"],
            "commands": [
                f'mpv --no-video{mpv_af} "{url}"',
                f'ffplay -nodisp -autoexit -loglevel warning{ffplay_af} "{url}"',
                f'cvlc --no-video "{url}"',
                'google-chrome --app="https://patefona.com"',
            ],
            "notes": "`google-chrome --app=https://patefona.com` launches Patefona immediately in chromeless standalone window mode.",
        },
        "windows": {
            "platform": "Windows 10 / 11 (PowerShell + Chrome App)",
            "discovery": ["winget list mpv.net VideoLAN.VLC"],
            "commands": [
                f'mpv --no-video{mpv_af} "{url}"',
                f'Start-Process "chrome.exe" "--app=https://patefona.com"',
                f'& "C:\\Program Files\\VideoLAN\\VLC\\vlc.exe" "{url}"',
            ],
            "notes": "Supports hardware media keys (Play/Pause/Stop) in both Chrome App mode and VLC/mpv.",
        },
        "terminal": {
            "platform": "Universal Terminal (mpv / ffplay / VLC)",
            "discovery": ["command -v mpv ffplay vlc"],
            "commands": [
                f'mpv {"" if stream_key == "tv_video" else "--no-video"}{mpv_af} "{url}"',
                f'ffplay {"" if stream_key == "tv_video" else "-nodisp "}-loglevel warning{ffplay_af} "{url}"',
                f'vlc "{ st["m3u"] }"',
            ],
            "notes": f"Active Background Mode DSP preset: `{bg_raw}`.",
        },
    }

    chosen = recipes.get(dev, recipes["terminal"])
    return {
        "requestedDevice": raw_dev,
        "resolvedProfile": dev,
        "selectedStream": {"key": st["key"], "title": st["title"], "url": url, "m3u": st["m3u"]},
        "backgroundMode": bg_raw,
        "ffmpegAudioFilter": af or None,
        **chosen,
    }


def _search_references(site: Path) -> dict:
    try:
        data = json.loads((site / "data/literary/index.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if not isinstance(data, dict) or data.get("schema_version") != 1 or not re.fullmatch(r"[a-f0-9]{64}", str(data.get("revision", ""))):
        return {}
    if not all(isinstance(data.get(k), dict) for k in ("works", "credits", "records")):
        return {}
    return data


def _search_work(index: dict, credit: dict) -> dict:
    ref = credit.get("id")
    expected = [credit.get(k) for k in ("file", "artist", "page", "work_year", "label", "catalog_no", "matrix", "music", "composer")]
    if not index or index["credits"].get(ref) != expected:
        return {}
    group = index["records"].get(ref)
    work = index["works"].get(group) if isinstance(group, str) else None
    return work if isinstance(work, dict) and work.get("group_id") == group else {}


def tool_search_archive(args: dict) -> dict:
    STORE.ensure()
    q_raw = str(args.get("query") or "").strip()
    decade = args.get("decade")
    program = str(args.get("program") or "").strip().lower()
    try:
        limit = max(1, min(30, int(args.get("limit", 10))))
    except (TypeError, ValueError):
        limit = 10

    discs = STORE.disc_credits(q_raw)
    tokens = [] if discs is not None else [t for t in re.split(r"\s+", q_raw.lower().replace("ё", "е")) if len(t) >= 2]
    dec_int = None
    if decade is not None:
        try:
            dec_int = (int(decade) // 10) * 10
        except (TypeError, ValueError):
            dec_int = None

    # Program filter from schedule if requested
    prog_scene_ids: set[int] | None = None
    if program and program in PROGRAMS:
        prog_scene_ids = set()
        idx_p = STORE.site_dir / "data" / "schedule" / "index.json"
        if idx_p.exists():
            days = json.loads(idx_p.read_text(encoding="utf-8")).get("days", [])[:3]
            for dm in days:
                dp = STORE.site_dir / "data" / "schedule" / f"{dm['date']}.json"
                if dp.exists():
                    for it in json.loads(dp.read_text(encoding="utf-8")).get("items", []):
                        if it.get("p") == program and isinstance(it.get("s"), int):
                            prog_scene_ids.add(it["s"])

    scene_hits = []
    for s in STORE.scenes if discs is None else ():
        if prog_scene_ids is not None and s["id"] not in prog_scene_ids:
            continue
        blob = " ".join([
            str(s.get("author", "")),
            str(s.get("book", "")),
            str(s.get("chapter", "")),
            str(s.get("scene", "")),
            str(s.get("music", "")),
            str(s.get("en", {}).get("book", "")),
            str(s.get("en", {}).get("scene", "")),
            str(s.get("en", {}).get("music", "")),
        ]).lower().replace("ё", "е")
        if dec_int is not None:
            years = [int(y) for y in re.findall(r"\b(1[789]\d{2}|20[012]\d)\b", blob)]
            if not any((y // 10) * 10 == dec_int for y in years):
                continue
        if tokens and not all(tok in blob for tok in tokens):
            continue
        score = sum(3 if tok in str(s.get("book", "")).lower() or tok in str(s.get("author", "")).lower() else 1 for tok in tokens)
        scene_hits.append((score, s))

    scene_hits.sort(key=lambda x: (-x[0], x[1]["id"]))
    out_scenes = [
        {
            "sceneId": s["id"],
            "author": s.get("author"),
            "book": s.get("en", {}).get("book") or s.get("book"),
            "bookRu": s.get("book"),
            "chapter": s.get("chapter"),
            "music": s.get("en", {}).get("music") or s.get("music"),
            "quote": s.get("en", {}).get("scene") or s.get("scene"),
            "grade": s.get("grade"),
            "youtubeId": s.get("vid"),
        }
        for _, s in scene_hits[:limit]
    ]

    index = _search_references(STORE.site_dir)
    track_hits = []
    for c in STORE.credits if discs is None else discs:
        if prog_scene_ids is not None and c.get("scene") not in prog_scene_ids:
            continue
        if dec_int is not None:
            wy = c.get("work_year")
            try:
                if wy is None or (int(str(wy)[:4]) // 10) * 10 != dec_int:
                    continue
            except ValueError:
                continue
        work = _search_work(index, c)
        fields = [c.get("music"), c.get("artist"), c.get("file")]
        fields.extend(work.get(k) for k in ("book_title_ru", "book_title_en", "author_ru", "author_en"))
        blob = " ".join(str(field) for field in fields if field).lower().replace("ё", "е")
        if tokens and not all(tok in blob for tok in tokens):
            continue
        track_hits.append({
            "id": c.get("id"),
            "music": c.get("music"),
            "artist": str(c.get("artist", "")).splitlines()[0] if c.get("artist") else None,
            "book": work.get("book_title_en"),
            "author": work.get("author_en"),
            "chapter": work.get("chapter_en"),
            "grade": work.get("kind", "unknown"),
            "year": c.get("work_year"),
            "licence": c.get("licence"),
            "sourceUrl": c.get("page"),
            "sceneId": None,
        })
        if discs is not None:
            track_hits[-1].update(catalogNo=c.get("catalog_no"), matrix=c.get("matrix"),
                                  label=c.get("label"), rightsScope=c.get("rights_scope"))
        if len(track_hits) >= limit:
            break

    return {
        "query": q_raw,
        "archiveTotals": {"radioTracks": len(STORE.credits), "bookScenes": len(STORE.scenes), "shelves": len(STORE.playlists)},
        "scenes": out_scenes,
        "radioRecordings": track_hits,
    }


def tool_get_schedule(args: dict, now_ts: float | None = None) -> dict:
    STORE.ensure()
    ts = time.time() if now_ts is None else now_ts
    try:
        hours = max(0.5, min(24.0, float(args.get("hours", 3))))
    except (TypeError, ValueError):
        hours = 3.0
    prog_filter = str(args.get("program") or "").strip().lower()

    cur, upcoming = STORE.schedule_at(ts)
    horizon = ts + hours * 3600.0
    seq = ([cur] if cur else []) + upcoming
    slots = []
    for it in seq:
        if not it or it["t"] > horizon:
            break
        if it.get("k") in ("jingle", "unavailable"):
            continue
        pid = it.get("p", "")
        if prog_filter and pid != prog_filter:
            continue
        sc = STORE.scene_by_id.get(it.get("s"))
        pnames = PROGRAMS.get(pid, {"en": pid, "ru": pid})
        slots.append({
            "startsAtUtc": datetime.datetime.fromtimestamp(it["t"], datetime.timezone.utc).isoformat(),
            "durationSeconds": it.get("d"),
            "programId": pid,
            "program": pnames["en"],
            "programRu": pnames["ru"],
            "kind": it.get("k"),
            "music": (sc.get("en", {}).get("music") or sc.get("music")) if sc else None,
            "author": sc.get("author") if sc else None,
            "book": (sc.get("en", {}).get("book") or sc.get("book")) if sc else None,
        })
        if len(slots) >= 40:
            break

    return {
        "fromUtc": datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).isoformat(),
        "hours": hours,
        "programFilter": prog_filter or None,
        "programsCatalog": PROGRAMS,
        "upcoming": slots,
    }


def tool_curate_for_activity(args: dict) -> dict:
    STORE.ensure()
    act = str(args.get("activity_or_mood") or "reading").strip().lower()
    rules = [
        (
            ("cafe", "coffee", "shop", "bar", "bistro", "venue", "guest", "dinner", "кофе", "кафе", "зал", "гост"),
            "world_pd" if "public" in act or "venue" in act or "cafe" in act or "кафе" in act else "warm",
            "cafe",
            "MIX2",
            "Warm room-filling archival shellac with distant cafe acoustics and zero intrusive speech.",
        ),
        (
            ("code", "coding", "work", "focus", "write", "writing", "study", "deep", "работ", "код", "чтен", "читат", "read"),
            "warm",
            "my_room",
            "OST12",
            "Intimate studio-distance speaker projection (-2 dB @ 3 kHz presence dip) that clears the vocal/reading channel in your head.",
        ),
        (
            ("night", "late", "sleep", "noir", "rain", "whisky", "murakami", "ноч", "дожд", "мураками", "сон"),
            "warm",
            "living_room",
            "OST12",
            "Soft late-night valve warmth with living-room crossfeed and Murakami jazz & classical pressings.",
        ),
        (
            ("projector", "wall", "silent", "cinema", "visual", "party", "tv", "проектор", "кино", "экран"),
            "tv_video",
            "living_room",
            "MIX1",
            "24/7 late-1940s KVN-49 kinescope silent cinema & actualities (4:3 HLS) for a mute wall projector or TV.",
        ),
    ]
    picked_stream, picked_bg, shelf_key, reason = "warm", "living_room", "MIX1", "Balanced archival valve radio with relaxed living-room spatialisation."
    for words, st_k, bg_k, pl_k, why in rules:
        if any(w in act for w in words):
            picked_stream, picked_bg, shelf_key, reason = st_k, bg_k, pl_k, why
            break

    st = _stream_url_for(picked_stream)
    pl = next((p for p in STORE.playlists if p.get("key") == shelf_key), STORE.playlists[0] if STORE.playlists else {})
    return {
        "activityOrMood": act,
        "recommendedStream": {"key": st["key"], "title": st["title"], "url": st["url"], "m3u": st["m3u"]},
        "recommendedBackgroundMode": picked_bg,
        "webPlayerUrl": f"https://patefona.com/?variant=atelier&skin=tr1948#shelf/{pl.get('key', '')}",
        "recommendedShelf": {
            "key": pl.get("key"),
            "name": pl.get("name"),
            "tracksCount": len(pl.get("ids", [])),
            "youtubePlaylistUrl": f"https://www.youtube.com/playlist?list={pl['yt']}" if pl.get("yt") else None,
        },
        "quickTerminalCommand": tool_setup_device({"device": "terminal", "stream": picked_stream, "background_mode": picked_bg})["commands"][0],
        "why": reason,
    }


def _resolve_receipts_paths() -> tuple[Path, Path]:
    env_rec = os.environ.get("PATEFONA_RECEIPTS_DIR", "").strip()
    env_jwks = os.environ.get("PATEFONA_JWKS_PATH", "").strip()
    rec_dir = Path(env_rec) if env_rec else (STORE.site_dir / "data" / "schedule" / "receipts")
    jwks_p = Path(env_jwks) if env_jwks else (STORE.site_dir / ".well-known" / "bernstein-keys.json")
    return rec_dir, jwks_p


def _build_verification_guide(receipt_url: str, receipt_sha256: str, jwks_url: str, key_id: str) -> dict:
    encoded_from = urllib.parse.quote(receipt_url, safe="")
    web_verify_url = (
        f"{BERNSTEIN_VERIFIER_ORIGIN}/verify/{receipt_sha256}?from={encoded_from}"
        if receipt_sha256
        else f"{BERNSTEIN_VERIFIER_ORIGIN}/verify?from={encoded_from}"
    )
    verifier_endpoint = f"{BERNSTEIN_VERIFIER_ORIGIN}/mcp"
    headers = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream"}
    return {
        "webVerifyUrl": web_verify_url,
        "mcpVerifierEndpoint": verifier_endpoint,
        "jwksUrl": jwks_url,
        "keyId": key_id,
        # The verifier's tools take content, not URLs: `verify_receipt` needs `receipt` (the file text, for
        # byte-exact hashing) and `verify_chain` needs `entries` (rows). Fetch first, then POST `request`
        # to `endpoint`; `fill` names where each placeholder value comes from.
        "mcpVerifyReceiptCall": {
            "endpoint": verifier_endpoint,
            "headers": headers,
            "request": {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {
                    "name": "verify_receipt",
                    "arguments": {"receipt": "<receipt file text>"},
                },
            },
            "fill": {"receipt": f"body of GET {receipt_url}, passed verbatim as a string"},
        },
        "mcpVerifyChainCall": {
            "endpoint": verifier_endpoint,
            "headers": headers,
            "request": {
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {
                    "name": "verify_chain",
                    "arguments": {"entries": "<journal.events as JSON text>", "kind": "journal"},
                },
            },
            "fill": {
                "entries": f"`journal.events` array text copied verbatim from {receipt_url}, including number spellings",
            },
        },
        "cliCommand": (
            f"curl -fsSL {receipt_url} | bernstein-broadcast verify-receipt "
            f"--receipt - --public-key <(curl -fsSL {jwks_url})"
        ),
        "steps": [
            f"1. Open {web_verify_url} for one-click stateless DSSE + Merkle verification on mcp.bernstein.run.",
            f"2. Or fetch {receipt_url}, fill `receipt` with the original file text and POST "
            "`mcpVerifyReceiptCall.request` to its `endpoint` with its `headers`.",
            f"3. `verify_receipt` checks the signature with the key embedded in the receipt (`signing.public_key_jwk`); confirm that key's `kid` and `x` match an entry in {jwks_url}.",
            "4. Every receipt binds the compiled broadcast schedule, reconciled as-run playout chain, AI-voice disclosures, and aircheck silence log under an Ed25519 signature.",
        ],
    }


class _ReceiptDateError(ValueError):
    """A caller-supplied date needs correction before receipt storage is read."""


def _validate_iso_date(val: str) -> str:
    if not isinstance(val, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", val):
        raise ValueError("date must be ASCII YYYY-MM-DD")
    datetime.date.fromisoformat(val)
    return val


def _check_receipt_integrity_local(raw_bytes: bytes, jwks_path: Path) -> dict:
    """Fail-closed Merkle journal, LineageSpine v2, pinned OKP/Ed25519 JWK, and DSSE signature verifier."""
    sha256_hex = hashlib.sha256(raw_bytes).hexdigest()
    try:
        doc = json.loads(raw_bytes.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as exc:
        return {"ok": False, "receiptSha256": sha256_hex, "error": f"invalid JSON: {exc}"}
    if not isinstance(doc, dict):
        return {"ok": False, "receiptSha256": sha256_hex, "error": "receipt root must be a JSON object"}

    expected_type = "https://bernstein.run/attestations/run-receipt/v1"
    expected_payload_type = "application/vnd.bernstein.run-receipt+json"
    signing = doc.get("signing")
    key_id = str(signing.get("key_id") or "") if isinstance(signing, dict) else ""
    schema_ok = bool(
        doc.get("receipt_type") == expected_type
        and doc.get("schema_version") == "1.1.0"
        and isinstance(doc.get("run_id"), str)
        and bool(doc.get("run_id"))
        and isinstance(signing, dict)
        and signing.get("alg") == "EdDSA"
        and signing.get("payload_type") == expected_payload_type
        and bool(key_id)
    )

    journal_obj = doc.get("journal")
    events = journal_obj.get("events") if isinstance(journal_obj, dict) else None
    prev_ev = ""
    ext_digest = ""
    meta_keys = {"index", "prev_hash", "payload_hash", "event_hash"}
    nondet_keys = {"ts", "elapsed_s", "index", "prev_hash", "payload_hash", "event_hash"}
    journal_ok = bool(isinstance(events, list) and len(events) > 0 and journal_obj.get("event_count") == len(events))
    if journal_ok:
        for idx, ev in enumerate(events):
            if not isinstance(ev, dict) or not isinstance(ev.get("event"), str):
                journal_ok = False
                break
            if ev.get("index") != idx or ev.get("prev_hash") != prev_ev:
                journal_ok = False
                break
            projected = {k: v for k, v in ev.items() if k not in meta_keys and k not in nondet_keys}
            try:
                ph = hashlib.sha256(
                    json.dumps(projected, ensure_ascii=True, sort_keys=True, separators=(",", ":")).encode("utf-8")
                ).hexdigest()
                pre = json.dumps(
                    {"event_type": ev.get("event"), "index": idx, "payload_hash": ph, "prev_hash": prev_ev},
                    ensure_ascii=True,
                    sort_keys=True,
                    separators=(",", ":"),
                ).encode("utf-8")
            except (TypeError, ValueError):
                journal_ok = False
                break
            eh = hashlib.sha256(pre).hexdigest()
            if ev.get("payload_hash") != ph or ev.get("event_hash") != eh:
                journal_ok = False
                break
            prev_ev = eh
            if ev.get("event") == "loaded_extension_set":
                ext_digest = str(ev.get("extension_set_digest") or "")
        if prev_ev != journal_obj.get("head_hash"):
            journal_ok = False

    spine_obj = doc.get("spine")
    entries = spine_obj.get("entries") if isinstance(spine_obj, dict) else None
    prev_sp = ""
    req_spine_keys = {"actor", "artifact_path", "content_hash", "model", "prev_hash", "step_id", "timestamp", "entry_hash", "v"}
    spine_ok = bool(isinstance(entries, list) and len(entries) > 0 and spine_obj.get("entry_count") == len(entries))
    if spine_ok:
        for sp in entries:
            if not isinstance(sp, dict) or not req_spine_keys.issubset(sp.keys()):
                spine_ok = False
                break
            ts_val = sp.get("timestamp")
            if sp.get("prev_hash") != prev_sp or sp.get("v") != 2 or not isinstance(ts_val, int) or isinstance(ts_val, bool):
                spine_ok = False
                break
            fields = {
                "actor": sp["actor"],
                "artifact_path": sp["artifact_path"],
                "content_hash": sp["content_hash"],
                "model": sp["model"],
                "prev_hash": sp["prev_hash"],
                "step_id": sp["step_id"],
                "timestamp": ts_val,
            }
            try:
                raw_f = json.dumps(fields, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
            except (TypeError, ValueError):
                spine_ok = False
                break
            eh_sp = "sha256:" + hashlib.sha256(b"bernstein:lineage:v2" + raw_f).hexdigest()
            if sp.get("entry_hash") != eh_sp:
                spine_ok = False
                break
            prev_sp = eh_sp
        if prev_sp != spine_obj.get("head_hash"):
            spine_ok = False

    run_id = str(doc.get("run_id") or "")
    binding = {
        "extension_set_digest": ext_digest,
        "journal_event_count": len(events) if isinstance(events, list) else 0,
        "journal_head": prev_ev,
        "run_id": run_id,
        "spine_entry_count": len(entries) if isinstance(entries, list) else 0,
        "spine_head": prev_sp,
    }
    binding_bytes = json.dumps(binding, ensure_ascii=True, sort_keys=True, separators=(",", ":")).encode("utf-8")
    subj_obj = doc.get("subject")
    subj_dig = subj_obj.get("digest") if isinstance(subj_obj, dict) else None
    subject_ok = bool(
        isinstance(subj_dig, dict) and subj_dig.get("sha256") == hashlib.sha256(binding_bytes).hexdigest()
    )

    pinned_x = None
    if key_id and jwks_path.is_file():
        try:
            jwks = json.loads(jwks_path.read_text(encoding="utf-8"))
            if isinstance(jwks, dict) and isinstance(jwks.get("keys"), list):
                for k in jwks["keys"]:
                    if (
                        isinstance(k, dict)
                        and "d" not in k
                        and k.get("kty") == "OKP"
                        and k.get("crv") == "Ed25519"
                        and k.get("kid") == key_id
                        and isinstance(k.get("x"), str)
                        and k.get("x")
                    ):
                        pinned_x = k["x"]
                        break
        except ValueError:
            pinned_x = None
    key_pinned = bool(pinned_x)

    sig_verified = False
    sig_error = None
    if schema_ok and pinned_x and isinstance(signing, dict):
        try:
            from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

            pad = "=" * ((4 - len(pinned_x) % 4) % 4)
            pub = Ed25519PublicKey.from_public_bytes(base64.urlsafe_b64decode(pinned_x + pad))
            pt = str(signing.get("payload_type") or "")
            pt_b = pt.encode("utf-8")
            pae = f"DSSEv1 {len(pt_b)} {pt} {len(binding_bytes)} ".encode() + binding_bytes
            sig = base64.b64decode(str(signing.get("signature_b64") or ""), validate=True)
            pub.verify(sig, pae)
            sig_verified = True
        except ImportError:
            sig_verified = False
            sig_error = "cryptography package is required for Ed25519 verification"
        except Exception:
            sig_verified = False
            sig_error = "invalid Ed25519 signature"

    overall_ok = bool(schema_ok and journal_ok and spine_ok and subject_ok and key_pinned and sig_verified is True)
    result = {
        "ok": overall_ok,
        "receiptSha256": sha256_hex,
        "schemaValid": schema_ok,
        "journalChainValid": journal_ok,
        "spineChainValid": spine_ok,
        "subjectDigestValid": subject_ok,
        "keyPinnedInJwks": key_pinned,
        "signatureVerified": sig_verified,
    }
    if sig_error:
        result["error"] = sig_error
    return result


def tool_get_broadcast_receipt(args: dict, *, verify_local: bool = False) -> dict:
    allowed_scopes = ("eu", "world", "kids")
    scope = str(args.get("scope") or "eu").strip().lower()
    if scope not in allowed_scopes:
        scope = "eu"
    req_date = str(args.get("date") or "").strip()
    if req_date:
        try:
            req_date = _validate_iso_date(req_date)
        except ValueError:
            raise _ReceiptDateError from None

    rec_dir, jwks_path = _resolve_receipts_paths()
    rec_dir_resolved = rec_dir.resolve()
    jwks_url = "https://patefona.com/.well-known/bernstein-keys.json"
    latest_path = rec_dir_resolved / "latest.json"
    latest_doc = None
    if latest_path.is_file():
        try:
            latest_doc = json.loads(latest_path.read_text(encoding="utf-8"))
        except ValueError:
            latest_doc = None

    resolved_date = req_date
    summary_hint = None
    if not resolved_date and isinstance(latest_doc, dict):
        scopes_map = latest_doc.get("scopes") if isinstance(latest_doc.get("scopes"), dict) else {}
        if isinstance(scopes_map.get(scope), dict):
            cand_hint = scopes_map[scope]
            try:
                resolved_date = _validate_iso_date(str(cand_hint.get("date") or ""))
                summary_hint = cand_hint
            except ValueError:
                resolved_date = ""
        elif isinstance(latest_doc.get("latest"), dict) and not args.get("scope"):
            cand_hint = latest_doc["latest"]
            cand_scope = str(cand_hint.get("scope") or scope).strip().lower()
            if cand_scope in allowed_scopes:
                try:
                    resolved_date = _validate_iso_date(str(cand_hint.get("date") or ""))
                    scope = cand_scope
                    summary_hint = cand_hint
                except ValueError:
                    resolved_date = ""

    if not resolved_date and (rec_dir_resolved / scope).is_dir():
        for cand_p in reversed(sorted((rec_dir_resolved / scope).glob("20*.receipt.json"))):
            stem = cand_p.name.removesuffix(".receipt.json")
            try:
                resolved_date = _validate_iso_date(stem)
                break
            except ValueError:
                continue

    if not resolved_date:
        latest_index_url = "https://patefona.com/data/schedule/receipts/latest.json"
        return {
            "available": False,
            "scope": scope,
            "date": req_date or None,
            "station": "patefona-radio",
            "jwksUrl": jwks_url,
            "latestIndexUrl": latest_index_url,
            "message": f"No published broadcast receipt found yet for scope '{scope}'.",
            "verification": {
                "mcpVerifierEndpoint": "https://mcp.bernstein.run",
                "jwksUrl": jwks_url,
                "latestIndexUrl": latest_index_url,
            },
        }

    resolved_date = _validate_iso_date(resolved_date)
    if scope not in allowed_scopes:
        raise ValueError("invalid broadcast scope")
    receipt_file = (rec_dir_resolved / scope / f"{resolved_date}.receipt.json").resolve()
    if not receipt_file.is_relative_to(rec_dir_resolved):
        raise ValueError("receipt path escapes receipts directory")
    receipt_url = f"https://patefona.com/data/schedule/receipts/{scope}/{resolved_date}.receipt.json"
    if not receipt_file.is_file():
        if summary_hint and not verify_local:
            sha_h = str(summary_hint.get("receipt_sha256") or "")
            kid_h = str(summary_hint.get("key_id") or "")
            return {
                "available": True,
                "receipt": summary_hint,
                "verification": _build_verification_guide(receipt_url, sha_h, jwks_url, kid_h),
            }
        return {
            "available": False,
            "scope": scope,
            "date": resolved_date,
            "jwksUrl": jwks_url,
            "message": f"Receipt {scope}/{resolved_date} is not present on disk.",
            "verification": _build_verification_guide(receipt_url, "", jwks_url, ""),
        }

    raw_bytes = receipt_file.read_bytes()
    receipt_sha256 = hashlib.sha256(raw_bytes).hexdigest()
    doc = json.loads(raw_bytes.decode("utf-8"))
    if not isinstance(doc, dict):
        raise ValueError("receipt JSON root must be an object")
    journal_obj = doc.get("journal") if isinstance(doc.get("journal"), dict) else {}
    spine_obj = doc.get("spine") if isinstance(doc.get("spine"), dict) else {}
    events = journal_obj.get("events") if isinstance(journal_obj.get("events"), list) else []
    opened = next((e for e in events if isinstance(e, dict) and e.get("event") == "broadcast_day_opened"), {})
    reconciled = next((e for e in events if isinstance(e, dict) and e.get("event") == "broadcast_day_reconciled"), {})
    signing = doc.get("signing") if isinstance(doc.get("signing"), dict) else {}
    key_id = str(signing.get("key_id") or "")

    recon_clean = {
        k: v
        for k, v in reconciled.items()
        if k not in {"event", "index", "prev_hash", "payload_hash", "event_hash"}
    }
    subj_obj = doc.get("subject") if isinstance(doc.get("subject"), dict) else {}
    subj_dig = subj_obj.get("digest") if isinstance(subj_obj.get("digest"), dict) else {}
    payload: dict = {
        "available": True,
        "receipt": {
            "runId": doc.get("run_id"),
            "date": resolved_date,
            "scope": scope,
            "station": opened.get("station", "patefona-radio"),
            "receiptType": doc.get("receipt_type"),
            "schemaVersion": doc.get("schema_version"),
            "receiptSha256": receipt_sha256,
            "subjectSha256": subj_dig.get("sha256"),
            "producer": doc.get("producer"),
            "journalHead": journal_obj.get("head_hash"),
            "journalEvents": journal_obj.get("event_count"),
            "spineHead": spine_obj.get("head_hash"),
            "spineEntries": spine_obj.get("entry_count"),
            "aiGeneratedDisclosedItems": opened.get("ai_generated_items", 0),
            "reconciliation": recon_clean,
            "signing": {
                "alg": signing.get("alg"),
                "keyId": key_id,
                "payloadType": signing.get("payload_type"),
                "jwksUrl": jwks_url,
            },
            "receiptUrl": receipt_url,
            "latestIndexUrl": "https://patefona.com/data/schedule/receipts/latest.json",
        },
        "verification": _build_verification_guide(receipt_url, receipt_sha256, jwks_url, key_id),
    }
    if verify_local:
        payload["localCheck"] = _check_receipt_integrity_local(raw_bytes, jwks_path)
    return payload


TOOLS_SPEC = [
    {
        "name": "now_playing",
        "title": "Now Playing on Patefona",
        "description": "Returns the live track on Radio (EU or World pre-1926 recordings), EMPTY-V: 1948 (late-1940s KVN-49 kinescope), and the current deterministic literary broadcast slot (book, author, chapter, quote, remaining seconds). Unavailable music slots report slotKind 'unavailable' and nextMusicStartsAtUtc when known.",
        "annotations": {"readOnlyHint": True, "openWorldHint": False},
        "inputSchema": {
            "type": "object",
            "properties": {
                "region": {
                    "type": "string",
                    "enum": ["eu", "world"],
                    "description": "Optional stream scope: 'eu' (default full PD+CC rotation) or 'world' (pre-1926 recordings and open-licensed works).",
                }
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "list_streams",
        "title": "List Direct Broadcast Streams",
        "description": "Lists all direct Icecast MP3, HLS AAC/H.264, and .m3u playlist URLs for Patefona (Radio Valve/Clean/World-PD, EMPTY-V: 1948 audio and video, Music Box 0+) with codecs and LUFS loudness.",
        "annotations": {"readOnlyHint": True, "openWorldHint": False},
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "setup_device",
        "title": "Set Up Patefona on Any Device",
        "description": "Generates exact, agent-executable commands and LAN discovery steps to play Patefona on Android TV / Google TV / Fire TV (ADB), Chromecast / Nest Hub (catt), Apple TV / HomePod / AirPlay, Sonos / WiiM / DLNA (SoCo), Home Assistant, Samsung Tizen / LG webOS, or macOS / Linux / Windows / terminal (including a real-time 6-stage FFmpeg -af Background Mode psychoacoustic filter and Chrome PWA install).",
        "annotations": {"readOnlyHint": True, "openWorldHint": False},
        "inputSchema": {
            "type": "object",
            "properties": {
                "device": {
                    "type": "string",
                    "description": "Target device or OS: android_tv, google_tv, fire_tv, chromecast, nest_hub, apple_tv, homepod, airplay, sonos, wiim, dlna, home_assistant, samsung_tizen, lg_webos, macos, linux, windows, or terminal.",
                },
                "stream": {
                    "type": "string",
                    "enum": ["warm", "clean", "world_pd", "tv_audio", "tv_video"],
                    "description": "Stream feed to play (defaults to 'tv_video' for TVs, 'warm' for speakers/computers).",
                },
                "background_mode": {
                    "type": "string",
                    "enum": ["off", "my_room", "living_room", "cafe"],
                    "description": "Optional 6-stage Sony-style room speaker spatialisation preset for CLI mpv/ffplay.",
                },
            },
            "required": ["device"],
            "additionalProperties": False,
        },
    },
    {
        "name": "search_archive",
        "title": "Search Literary Music Archive",
        "description": "Searches Patefona's admitted recordings and 720 literary book scenes/quotes by author, book title, composer, performer, keyword, decade, or radio programme.",
        "annotations": {"readOnlyHint": True, "openWorldHint": False},
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Author, book, song, composer, theme or exact disc number. Use 'catalogue: A0017B' or 'matrix: MC97521' to restrict the field."},
                "decade": {"type": "integer", "description": "Optional decade filter, e.g. 1920, 1930, 1960."},
                "program": {"type": "string", "description": "Optional programme slug (nep, road, fools, march, jazz, kommunal, watched, spooky, murakami, highway, mountain, sheep)."},
                "limit": {"type": "integer", "minimum": 1, "maximum": 30, "description": "Max results per section (default 10)."},
            },
            "required": ["query"],
            "additionalProperties": False,
        },
    },
    {
        "name": "get_schedule",
        "title": "Get Broadcast Schedule",
        "description": "Returns upcoming deterministic literary broadcast slots and programme blocks over the next N hours. Unavailable recordings are omitted without shifting later start times.",
        "annotations": {"readOnlyHint": True, "openWorldHint": False},
        "inputSchema": {
            "type": "object",
            "properties": {
                "hours": {"type": "number", "minimum": 0.5, "maximum": 24, "description": "Lookahead window in hours (default 3)."},
                "program": {"type": "string", "description": "Optional programme slug filter."},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "curate_for_activity",
        "title": "Curate Stream & EQ for Activity",
        "description": "Recommends the ideal Patefona stream, 6-stage Background Mode room preset, book shelf, and one-line launch command for a mood, room, or activity (reading, coding, café, late night, wall projector).",
        "annotations": {"readOnlyHint": True, "openWorldHint": False},
        "inputSchema": {
            "type": "object",
            "properties": {
                "activity_or_mood": {"type": "string", "description": "What you are doing or the space (e.g. 'deep reading', 'morning café', 'late night coding', 'wall projector')."}
            },
            "required": ["activity_or_mood"],
            "additionalProperties": False,
        },
    },
    {
        "name": "get_broadcast_receipt",
        "title": "Get Signed Broadcast Receipt (Bernstein run-receipt/v1)",
        "description": "Returns Patefona's latest (or date-specific) Ed25519-signed Bernstein `run-receipt/v1` broadcast attestation summary, schedule/as-run reconciliation stats, public JWKS URL, and one-click / MCP verification instructions for `https://mcp.bernstein.run`.",
        "annotations": {"readOnlyHint": True, "openWorldHint": False},
        "inputSchema": {
            "type": "object",
            "properties": {
                "date": {"type": "string", "description": "Optional broadcast date YYYY-MM-DD (defaults to latest sealed receipt)."},
                "scope": {
                    "type": "string",
                    "enum": ["eu", "world", "kids"],
                    "description": "Broadcast stream scope: 'eu' (default), 'world' (pre-1926 recordings), or 'kids'.",
                },
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "verify_day_receipt",
        "title": "Verify Daily Broadcast Receipt",
        "description": "Verifies a Patefona daily `run-receipt/v1` Merkle journal, LineageSpine v2 chain, and pinned Ed25519 JWK signature on-box, and returns independent remote verification calls for `https://mcp.bernstein.run`.",
        "annotations": {"readOnlyHint": True, "openWorldHint": False},
        "inputSchema": {
            "type": "object",
            "properties": {
                "date": {"type": "string", "description": "Optional broadcast date YYYY-MM-DD (defaults to latest sealed receipt)."},
                "scope": {
                    "type": "string",
                    "enum": ["eu", "world", "kids"],
                    "description": "Broadcast stream scope: 'eu' (default), 'world', or 'kids'.",
                },
            },
            "additionalProperties": False,
        },
    },
]

RESOURCES_SPEC = [
    {
        "uri": "patefona://skill",
        "name": "Patefona Agent Skill (SKILL.md)",
        "description": "Drop-in SKILL.md teaching AI agents how to stream, search, and set up Patefona on TVs, speakers, and computers.",
        "mimeType": "text/markdown",
    },
    {
        "uri": "patefona://streams.m3u",
        "name": "Patefona Combined Streams Playlist (.m3u)",
        "description": "Warm and clean feeds for Radio, World and Music Box 0+, plus EMPTY-V: 1948 audio and KVN-49 video.",
        "mimeType": "audio/x-mpegurl",
    },
]

PROMPTS_SPEC = [
    {
        "name": "tune_my_device",
        "title": "Tune My Device to Patefona",
        "description": "Discover speakers/TVs on my network or set up Patefona on my computer/TV with Background Mode.",
        "arguments": [
            {"name": "device", "description": "Target device (e.g. android_tv, sonos, apple_tv, chromecast, home_assistant, macos)", "required": True},
            {"name": "mood", "description": "Optional mood or room (e.g. reading, cafe, wall projector)", "required": False},
        ],
    },
    {
        "name": "what_is_playing",
        "title": "What Is Playing on Patefona Right Now?",
        "description": "Show the current radio recording, KVN-49 silent film, and the exact book quote & chapter on air.",
        "arguments": [],
    },
]


def default_m3u_text() -> str:
    return (
        "#EXTM3U\n"
        "#EXTINF:-1,Patefona — Radio · Valve / Warm (128k MP3)\n"
        "https://patefona.com/radio-warm.mp3\n"
        "#EXTINF:-1,Patefona — Radio · Clean (128k MP3)\n"
        "https://patefona.com/radio.mp3\n"
        "#EXTINF:-1,Patefona — Radio (World) · Pre-1926 recordings · Valve / Warm (128k MP3)\n"
        "https://patefona.com/radio-world-warm.mp3\n"
        "#EXTINF:-1,Patefona — Radio (World) · Pre-1926 recordings · Clean (128k MP3)\n"
        "https://patefona.com/radio-world.mp3\n"
        "#EXTINF:-1,Patefona — Music Box 0+ · Valve / Warm (128k MP3)\n"
        "https://patefona.com/radio-kids-warm.mp3\n"
        "#EXTINF:-1,Patefona — Music Box 0+ · Clean (128k MP3)\n"
        "https://patefona.com/radio-kids.mp3\n"
        "#EXTINF:-1,Patefona — EMPTY-V: 1948 · Audio only (128k AAC HLS)\n"
        "https://tv.patefona.com/tv/audio.m3u8\n"
        "#EXTINF:-1,Patefona — EMPTY-V: 1948 · KVN-49 Kinescope Video (4:3 HLS)\n"
        "https://tv.patefona.com/tv/live.m3u8\n"
    )


def read_skill_markdown() -> str:
    if SKILL_PATH.exists():
        return SKILL_PATH.read_text(encoding="utf-8")
    return "# Patefona Skill\nConnect to https://mcp.patefona.com/mcp or visit https://patefona.com/SKILL.md\n"


def _rpc_ok(req_id, result: dict) -> dict:
    return {"jsonrpc": "2.0", "id": req_id, "result": result}


def _rpc_err(req_id, code: int, message: str, data=None) -> dict:
    error = {"code": code, "message": message}
    if data is not None:
        error["data"] = data
    return {"jsonrpc": "2.0", "id": req_id, "error": error}


def _server_info() -> dict:
    return {"name": SERVER_NAME, "title": SERVER_TITLE, "version": SERVER_VERSION}


def _capabilities() -> dict:
    return {
        "tools": {"listChanged": False},
        "resources": {"subscribe": False, "listChanged": False},
        "prompts": {"listChanged": False},
    }


def _instructions() -> str:
    return (
        "Patefona is a 24/7 non-commercial radio & late-1940s KVN-49 television station (https://patefona.com). "
        "Use `setup_device` to configure playback on a user's TV, Sonos/AirPlay/Cast speaker, Home Assistant, or computer; "
        "`now_playing` to inspect live tracks & book quotes; and `search_archive` / `curate_for_activity` to explore admitted recordings and 720 book scenes."
    )


def _tool_arguments_error(spec: dict, arguments: dict) -> str | None:
    """Validate the flat primitive schemas declared by this server's tools."""
    schema = spec["inputSchema"]
    properties = schema.get("properties", {})
    for key in schema.get("required", []):
        if key not in arguments:
            return f"Missing required argument: {key}."
    if schema.get("additionalProperties") is False and any(key not in properties for key in arguments):
        return "Unexpected tool argument."
    for key, value in arguments.items():
        rule = properties.get(key)
        if rule is None:
            continue
        kind = rule.get("type")
        number = type(value) is int or (type(value) is float and math.isfinite(value))
        valid = (
            (kind == "string" and isinstance(value, str))
            or (kind == "number" and number)
            or (kind == "integer" and number and value == int(value))
            or (kind == "boolean" and type(value) is bool)
        )
        if not valid:
            return f"Argument {key} must be a {kind}."
        if "enum" in rule and value not in rule["enum"]:
            return f"Argument {key} must be one of: {', '.join(map(str, rule['enum']))}."
        if number and (("minimum" in rule and value < rule["minimum"]) or ("maximum" in rule and value > rule["maximum"])):
            return f"Argument {key} is outside the supported range."
    return None


def _handle_one(msg: dict, fetcher=_fetch_json, *, protocol_version="2025-03-26") -> dict | None:
    if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0":
        return _rpc_err(msg.get("id") if isinstance(msg, dict) else None, -32600, "Invalid Request: expected JSON-RPC 2.0 object.")

    method = msg.get("method")
    req_id = msg.get("id")
    is_notification = "id" not in msg
    if "id" in msg and (type(req_id) not in (str, int)):
        return _rpc_err(None, -32600, "Invalid Request: id must be a string or integer.")
    if "params" in msg and not isinstance(msg["params"], dict):
        return None if is_notification else _rpc_err(req_id, -32602, "Invalid params: expected an object.")
    params = msg.get("params", {})

    if not isinstance(method, str) or not method:
        return None if is_notification else _rpc_err(req_id, -32600, "Invalid Request: missing method.")

    # Notifications (e.g. notifications/initialized, notifications/cancelled) produce no JSON-RPC response object
    if is_notification:
        return None

    if method == "server/discover" and protocol_version == MODERN_PROTOCOL:
        return _rpc_ok(req_id, {
            "supportedVersions": SUPPORTED_PROTOCOLS,
            "capabilities": _capabilities(),
            "instructions": _instructions(),
        })

    if protocol_version == MODERN_PROTOCOL and method in {"initialize", "ping"}:
        return _rpc_err(req_id, -32601, f"Method not found in {MODERN_PROTOCOL}: {method}")

    if method == "initialize":
        client_proto = str(params.get("protocolVersion") or LEGACY_PROTOCOLS[0])
        negotiated = client_proto if client_proto in LEGACY_PROTOCOLS else LEGACY_PROTOCOLS[0]
        return _rpc_ok(
            req_id,
            {
                "protocolVersion": negotiated,
                "capabilities": _capabilities(),
                "serverInfo": _server_info(),
                "instructions": _instructions(),
            },
        )

    if method == "ping":
        return _rpc_ok(req_id, {})

    if method == "tools/list":
        return _rpc_ok(req_id, {"tools": TOOLS_SPEC})

    if method == "tools/call":
        name = params.get("name")
        if not isinstance(name, str) or not name:
            return _rpc_err(req_id, -32602, "Invalid params: tool name must be a non-empty string.")
        if "arguments" in params and not isinstance(params["arguments"], dict):
            return _rpc_err(req_id, -32602, "Invalid params: tool arguments must be an object.")
        arguments = params.get("arguments", {})
        spec = next((tool for tool in TOOLS_SPEC if tool["name"] == name), None)
        if spec is None:
            return _rpc_err(req_id, -32602, f"Unknown tool: {name}")
        argument_error = _tool_arguments_error(spec, arguments) if protocol_version == MODERN_PROTOCOL else None
        if argument_error:
            return _rpc_ok(req_id, {"content": [{"type": "text", "text": argument_error}], "isError": True})
        if protocol_version != MODERN_PROTOCOL:
            required = {"setup_device": "device", "search_archive": "query", "curate_for_activity": "activity_or_mood"}.get(name)
            if required and (required not in arguments or (required != "query" and not arguments[required])):
                return _rpc_err(req_id, -32602, f"Missing required argument: '{required}'.")
        try:
            if name == "now_playing":
                payload = tool_now_playing(arguments, fetcher=fetcher)
            elif name == "list_streams":
                payload = tool_list_streams()
            elif name == "setup_device":
                payload = tool_setup_device(arguments)
            elif name == "search_archive":
                payload = tool_search_archive(arguments)
            elif name == "get_schedule":
                payload = tool_get_schedule(arguments)
            elif name == "curate_for_activity":
                payload = tool_curate_for_activity(arguments)
            elif name == "get_broadcast_receipt":
                payload = tool_get_broadcast_receipt(arguments, verify_local=False)
            elif name == "verify_day_receipt":
                payload = tool_get_broadcast_receipt(arguments, verify_local=True)
            else:
                return _rpc_err(req_id, -32602, f"Unknown tool: {name}")
        except _ReceiptDateError:
            return _rpc_ok(
                req_id,
                {
                    "content": [{"type": "text", "text": "Use a valid calendar date in YYYY-MM-DD format, or omit date for the latest published receipt."}],
                    "isError": True,
                },
            )
        except Exception as exc:
            return _rpc_ok(
                req_id,
                {"content": [{"type": "text", "text": f"Tool error: {type(exc).__name__}"}], "isError": True},
            )
        return _rpc_ok(
            req_id,
            {
                "content": [{"type": "text", "text": json.dumps(payload, ensure_ascii=False, indent=2)}],
                "structuredContent": payload,
                "isError": False,
            },
        )

    if method == "resources/list":
        return _rpc_ok(req_id, {"resources": RESOURCES_SPEC})

    if method == "resources/templates/list":
        return _rpc_ok(req_id, {"resourceTemplates": []})

    if method == "resources/read":
        uri = str(params.get("uri") or "")
        if uri == "patefona://skill":
            return _rpc_ok(req_id, {"contents": [{"uri": uri, "mimeType": "text/markdown", "text": read_skill_markdown()}]})
        if uri == "patefona://streams.m3u":
            return _rpc_ok(req_id, {"contents": [{"uri": uri, "mimeType": "audio/x-mpegurl", "text": default_m3u_text()}]})
        return _rpc_err(req_id, -32602, f"Unknown resource URI: {uri}")

    if method == "prompts/list":
        return _rpc_ok(req_id, {"prompts": PROMPTS_SPEC})

    if method == "prompts/get":
        pname = str(params.get("name") or "")
        pargs = params.get("arguments") if isinstance(params.get("arguments"), dict) else {}
        if protocol_version == MODERN_PROTOCOL:
            prompt_spec = next((prompt for prompt in PROMPTS_SPEC if prompt["name"] == pname), {})
            for argument in prompt_spec.get("arguments", []):
                if argument.get("required") and argument["name"] not in pargs:
                    return _rpc_err(req_id, -32602, f"Missing required prompt argument: {argument['name']}.")
        if pname == "tune_my_device":
            dev = str(pargs.get("device") or "macos")
            mood = str(pargs.get("mood") or "")
            text = (
                f"Call Patefona MCP `setup_device` for device='{dev}'"
                + (f" and `curate_for_activity` for '{mood}'" if mood else "")
                + ", discover any matching speaker/TV on my LAN if needed, and start the stream cleanly."
            )
            return _rpc_ok(
                req_id,
                {
                    "description": "Set up Patefona playback on the target device",
                    "messages": [{"role": "user", "content": {"type": "text", "text": text}}],
                },
            )
        if pname == "what_is_playing":
            return _rpc_ok(
                req_id,
                {
                    "description": "Inspect live radio, KVN-49 cinema, and literary quote on air",
                    "messages": [
                        {
                            "role": "user",
                            "content": {
                                "type": "text",
                                "text": "Call Patefona MCP `now_playing` and tell me what recording, silent film, and book scene/quote are on air right now.",
                            },
                        }
                    ],
                },
            )
        return _rpc_err(req_id, -32602, f"Unknown prompt: {pname}")

    return _rpc_err(req_id, -32601, f"Method not found: {method}")


def _decode_mcp_header(value: str | None) -> str | None:
    """Decode SEP-2243 names before comparing the HTTP and JSON representations."""
    if value is None or value != value.strip() or any(ord(c) > 126 or (ord(c) < 32 and c != "\t") for c in value):
        return None
    if value.startswith("=?base64?") and value.endswith("?="):
        try:
            return base64.b64decode(value[9:-2], validate=True).decode("utf-8")
        except (ValueError, UnicodeDecodeError):
            return None
    return value


def _invalid_json_constant(value):
    raise ValueError(f"Invalid JSON number: {value}")


def _accepts_mcp_responses(value: str) -> bool:
    accepted = set()
    for item in value.split(","):
        media_type, *parameters = item.strip().split(";")
        quality = 1.0
        for parameter in parameters:
            key, _, raw = parameter.strip().partition("=")
            if key.lower() == "q":
                try:
                    quality = float(raw)
                except ValueError:
                    return False
        if 0 < quality <= 1:
            accepted.add(media_type.strip().lower())
    return {"application/json", "text/event-stream"} <= accepted


def handle_mcp_post(raw_body: bytes, fetcher=_fetch_json, *, headers=None) -> tuple[int, dict | list | None]:
    """Processes a raw HTTP POST body for `/mcp`. Returns `(http_status, json_obj_or_None_for_202)`."""
    header_map = {key.lower(): value for key, value in (headers.items() if headers is not None else [])}
    header_version = header_map.get("mcp-protocol-version")
    modern = header_version is not None and header_version not in LEGACY_PROTOCOLS

    def rpc_error(req_id, code, message, data=None):
        response = _rpc_err(req_id, code, message, data)
        if modern and req_id is None:
            response.pop("id")
        return response

    if len(raw_body) > MCP_MAX_BODY:
        return 413, rpc_error(None, -32600, "Request body too large (max 32 KB).")
    try:
        parsed = json.loads(raw_body.decode("utf-8"), parse_constant=_invalid_json_constant)
    except (UnicodeDecodeError, ValueError, RecursionError):
        return 400, rpc_error(None, -32700, "Parse error: invalid JSON.")

    def claims_modern(item):
        params = item.get("params") if isinstance(item, dict) else None
        meta = params.get("_meta") if isinstance(params, dict) else None
        return isinstance(meta, dict) and any(
            META_PREFIX + key in meta for key in ("protocolVersion", "clientCapabilities", "clientInfo")
        )

    modern = modern or (any(claims_modern(item) for item in parsed) if isinstance(parsed, list) else claims_modern(parsed))
    if isinstance(parsed, list):
        # Batching was removed in 2025-06-18; keep only the older transport's behavior.
        if header_version not in (None, "2025-03-26", "2024-11-05") or any(
            isinstance(item, dict) and isinstance(item.get("params"), dict)
            and isinstance(item["params"].get("_meta"), dict)
            and META_PREFIX + "protocolVersion" in item["params"]["_meta"]
            for item in parsed
        ):
            return 400, rpc_error(None, -32600, "A single JSON-RPC message is required.")
        if not parsed or len(parsed) > 16:
            return 400, rpc_error(None, -32600, "Invalid batch length.")
        responses = [r for r in (_handle_one(item, fetcher=fetcher) for item in parsed) if r is not None]
        if not responses:
            return 202, None
        return 200, responses

    if not isinstance(parsed, dict):
        return 400, rpc_error(None, -32600, "Invalid Request.")

    req_id = parsed.get("id")
    if type(req_id) not in (str, int):
        req_id = None
    if parsed.get("jsonrpc") != "2.0" or not isinstance(parsed.get("method"), str) or not parsed["method"]:
        return 400, rpc_error(req_id, -32600, "Invalid Request: expected a JSON-RPC request or notification.")
    params = parsed.get("params", {})
    if not isinstance(params, dict):
        return 400, rpc_error(req_id, -32602, "Invalid params: expected an object.")
    if "id" in parsed and req_id is None:
        return 400, rpc_error(None, -32600, "Invalid Request: id must be a string or integer.")

    meta = params.get("_meta", {})
    if not isinstance(meta, dict):
        return 400, rpc_error(req_id, -32602, "Invalid params: _meta must be an object.")
    protocol_version = header_version or "2025-03-26"

    # Modern HTTP notification headers are deliberately not specified by MCP.
    # Accepted notifications never produce a JSON-RPC response.
    if "id" not in parsed:
        return 202, None

    if modern:
        if header_map.get("content-type", "").split(";", 1)[0].strip().lower() != "application/json":
            return 415, rpc_error(req_id, -32600, "Content-Type must be application/json.")
        if not _accepts_mcp_responses(header_map.get("accept", "")):
            return 406, rpc_error(req_id, -32600, "Accept must include application/json and text/event-stream.")
        body_version = meta.get(META_PREFIX + "protocolVersion")
        if not isinstance(body_version, str):
            return 400, rpc_error(req_id, -32602, "Missing per-request protocolVersion metadata.")
        if not header_version or header_version != body_version or header_map.get("mcp-method") != parsed["method"]:
            return 400, rpc_error(req_id, -32020, "Required protocol or method header is missing or does not match the body.")
        if body_version != MODERN_PROTOCOL:
            return 400, rpc_error(req_id, -32022, "Unsupported protocol version.", {
                "supported": SUPPORTED_PROTOCOLS, "requested": body_version,
            })
        if not isinstance(meta.get(META_PREFIX + "clientCapabilities"), dict):
            return 400, rpc_error(req_id, -32602, "Missing per-request clientCapabilities metadata.")
        client_info = meta.get(META_PREFIX + "clientInfo")
        if META_PREFIX + "clientInfo" in meta and (
            not isinstance(client_info, dict)
            or not isinstance(client_info.get("name"), str)
            or not isinstance(client_info.get("version"), str)
        ):
            return 400, rpc_error(req_id, -32602, "Invalid per-request clientInfo metadata.")
        name_key = {"tools/call": "name", "prompts/get": "name", "resources/read": "uri"}.get(parsed["method"])
        if name_key:
            if not isinstance(params.get(name_key), str) or not params[name_key]:
                return 400, rpc_error(req_id, -32602, f"Invalid params: {name_key} must be a non-empty string.")
            if _decode_mcp_header(header_map.get("mcp-name")) != params[name_key]:
                return 400, rpc_error(req_id, -32020, "Mcp-Name is missing, malformed, or does not match the body.")
        if parsed["method"] in {"tools/list", "resources/list", "resources/templates/list", "prompts/list"} and "cursor" in params:
            return 400, rpc_error(req_id, -32602, "Invalid cursor: this server returns complete lists without pagination.")
        if parsed["method"] == "prompts/get" and "arguments" in params and (
            not isinstance(params["arguments"], dict) or any(not isinstance(value, str) for value in params["arguments"].values())
        ):
            return 400, rpc_error(req_id, -32602, "Prompt arguments must be an object of strings.")
        protocol_version = body_version
    resp = _handle_one(parsed, fetcher=fetcher, protocol_version=protocol_version)
    if resp is None:
        return 202, None
    if modern:
        if "result" in resp:
            result = resp["result"]
            result["resultType"] = "complete"
            result["_meta"] = {META_PREFIX + "serverInfo": _server_info()}
            if parsed["method"] in CACHEABLE_METHODS:
                result.update(ttlMs=0, cacheScope="private")
        else:
            error_code = resp["error"]["code"]
            return {-32700: 400, -32600: 400, -32602: 400, -32601: 404}.get(error_code, 500), resp
    return 200, resp


def render_mcp_landing_html() -> str:
    """Warm house-style HTML page served when a human visits `https://mcp.patefona.com/` in a browser."""
    cursor_cfg = urllib.parse.quote(json.dumps({"url": "https://mcp.patefona.com/mcp"}, separators=(",", ":")))
    cursor_link = f"cursor://anysphere.cursor-deeplink/mcp/install?name=patefona&config={cursor_cfg}"
    prompt_en = "Connect to https://mcp.patefona.com/mcp (or read https://patefona.com/SKILL.md) and set up Patefona on my TV / speakers / computer."
    json_cfg = json.dumps({"mcpServers": {"patefona": {"type": "http", "url": "https://mcp.patefona.com/mcp"}}}, indent=2)

    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>mcp.patefona.com · Patefona MCP &amp; Agent Skill</title>
<meta name="description" content="Stateless Streamable HTTP MCP server and SKILL.md for Patefona 24/7 literary radio and late-1940s KVN-49 television.">
<meta name="theme-color" content="#EFE5CF">
<link rel="icon" href="https://patefona.com/img/icon.svg" type="image/svg+xml">
<style>
  :root {{
    --paper: #EFE5CF; --surface: #F7F0DF; --ink: #1C1A17; --ink-2: #4E463C;
    --line: #D5C7A9; --brick: #9E281B; --mono: ui-monospace, SFMono-Regular, Menlo, monospace;
    --serif: Georgia, "PT Serif", "Times New Roman", serif; --sans: system-ui, -apple-system, sans-serif;
  }}
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  body {{ background: var(--paper); color: var(--ink); font: 400 17px/1.6 var(--serif); padding: 40px 20px 64px; }}
  main {{ max-width: 740px; margin: 0 auto; display: grid; gap: 24px; }}
  .eyebrow {{ font: 700 11px/1.2 var(--sans); letter-spacing: .14em; text-transform: uppercase; color: var(--ink-2); }}
  h1 {{ font: 700 clamp(28px, 4vw, 40px)/1.12 var(--serif); letter-spacing: -.015em; }}
  h2 {{ font: 700 20px/1.25 var(--serif); margin-bottom: 8px; }}
  p {{ max-width: 65ch; color: var(--ink); }}
  .lead {{ font-size: 19px; color: var(--ink-2); }}
  .card {{ background: var(--surface); border: 1px solid var(--line); border-radius: 6px; padding: 20px; display: grid; gap: 12px; }}
  pre {{ background: var(--paper); border: 1px solid var(--line); border-radius: 4px; padding: 12px 14px; font: 400 13px/1.5 var(--mono); overflow-x: auto; }}
  .btns {{ display: flex; flex-wrap: wrap; gap: 10px; }}
  .btn {{
    display: inline-flex; align-items: center; justify-content: center; min-height: 40px; padding: 0 16px;
    border-radius: 4px; border: 1.5px solid var(--ink); background: transparent; color: var(--ink);
    font: 700 12px/1 var(--sans); letter-spacing: .08em; text-transform: uppercase; text-decoration: none; cursor: pointer;
  }}
  .btn--primary {{ background: var(--brick); border-color: var(--brick); color: #FFF8EA; }}
  ul {{ padding-left: 20px; display: grid; gap: 6px; }}
  code {{ font: 400 .9em var(--mono); }}
  footer {{ max-width: 740px; margin: 40px auto 0; padding-top: 16px; border-top: 1px solid var(--line); font: 400 12px/1.5 var(--sans); color: var(--ink-2); display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px; }}
  footer a {{ color: var(--ink-2); }}
</style>
</head>
<body>
<main>
  <p class="eyebrow">Patefona · Model Context Protocol (Streamable HTTP)</p>
  <h1>mcp.patefona.com</h1>
  <p class="lead">Stateless JSON-RPC 2.0 MCP server and drop-in <code>SKILL.md</code> for tuning TVs, Sonos/AirPlay/Cast speakers, Home Assistant, or terminal players to Patefona’s 24/7 literary broadcast — zero API keys required.</p>

  <section class="card">
    <h2>1-Click Setup for Your AI Agent</h2>
    <p>We recommend Claude Code for local device setup. You can also paste the prompt into another compatible assistant.</p>
    <p lang="ru">Для настройки устройств в локальной сети рекомендуем Claude Code. Промпт можно отправить и другому совместимому ассистенту.</p>
    <pre id="agentPrompt">{html.escape(prompt_en)}</pre>
    <div class="btns">
      <button class="btn btn--primary" type="button" data-copy="{html.escape(prompt_en, quote=True)}">Copy prompt for your AI agent</button>
      <a class="btn" href="{html.escape(cursor_link, quote=True)}">Install in Cursor</a>
      <a class="btn" href="https://patefona.com/SKILL.md" download="SKILL.md">Download SKILL.md</a>
      <a class="btn" href="https://patefona.com/#mcp">Open full station UI</a>
    </div>
  </section>

  <section class="card">
    <h2>Claude Code / CLI &amp; MCP Client Config</h2>
    <p>Use the command in Claude Code, or use the JSON configuration with another compatible MCP client.</p>
    <p lang="ru">В Claude Code используйте команду ниже. Для другого совместимого MCP-клиента подойдёт конфигурация JSON.</p>
    <pre>claude mcp add --transport http patefona https://mcp.patefona.com/mcp</pre>
    <div class="btns">
      <button class="btn" type="button" data-copy="claude mcp add --transport http patefona https://mcp.patefona.com/mcp">Copy Claude CLI command</button>
    </div>
    <pre>{html.escape(json_cfg)}</pre>
  </section>

  <section class="card">
    <h2>Tools Exposed at <code>POST https://mcp.patefona.com/mcp</code></h2>
    <ul>
      <li><code>now_playing(region?)</code> — live track on Radio, EMPTY-V: 1948 audio/video, and current literary book quote &amp; chapter.</li>
      <li><code>list_streams()</code> — direct MP3, HLS, and <code>.m3u</code> URLs with codecs and LUFS loudness.</li>
      <li><code>setup_device(device, stream?, background_mode?)</code> — executable LAN discovery &amp; setup commands for Android TV, Chromecast, Apple TV/HomePod, Sonos/WiiM, Home Assistant, Smart TVs, and macOS/Linux/Windows CLI (with 6-stage FFmpeg <code>-af</code> Background Mode).</li>
      <li><code>search_archive(query, decade?, program?, limit?)</code> — search admitted recordings and 720 book scenes.</li>
      <li><code>get_schedule(hours?, program?)</code> — upcoming broadcast clock &amp; programmes.</li>
      <li><code>curate_for_activity(activity_or_mood)</code> — stream + room EQ + shelf recommendation.</li>
    </ul>
  </section>
</main>
<footer>
  <span>Made by one person · <a href="https://alexchernysh.com">alexchernysh.com</a>. Please be kind.</span>
  <span><a href="https://patefona.com">patefona.com</a> · <a href="https://patefona.com/SKILL.md">SKILL.md</a> · <a href="https://patefona.com/.well-known/mcp.json">mcp.json</a> · <a href="https://patefona.com/llms.txt">llms.txt</a></span>
</footer>
<script>
  document.addEventListener("click", function (e) {{
    var b = e.target.closest("[data-copy]");
    if (!b) return;
    var orig = b.textContent;
    navigator.clipboard.writeText(b.getAttribute("data-copy")).catch(function(){{}});
    b.textContent = "Copied";
    setTimeout(function () {{ b.textContent = orig; }}, 1500);
  }});
</script>
</body>
</html>
"""
