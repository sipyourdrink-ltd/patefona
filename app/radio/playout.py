"""Continuous playout of the radio schedule into Icecast (or a file), sample-accurate to the clock.

One encoder process runs for the whole session; every schedule item is decoded to raw PCM and
written into it, padded or cut to exactly the scheduled length, so the stream never drops the
Icecast connection between tracks and stays aligned with the deterministic schedule.

    python3 -I radio/playout.py --icecast                     # uses radio/run_icecast.py secrets
    python3 -I radio/playout.py --to-file /tmp/x.mp3 --seconds 60 [--at 2026-11-30T12:00:00Z]

Slots:
- music: the PD/CC file from radio/library (light loudness normalisation, short fades)
- jingle: the file from site/jingles; "synthetic:*" (no file rendered yet) -> a soft two-tone chime
- time marks (station "time_marks"): the bell on :00 / :30 and the clock tick before it, radio/jingles/time/,
  played at dsp.target_lufs + time_marks.lu[kind] by static gain (radio/timemarks.py builds them)
- lost: a scene with no surviving free recording -> quiet gramophone hiss for its slot

Crossfade: when the schedule carries overlaps (station "xfade": item i+1 has "x" and starts x seconds before
item i ends), item i is written only up to the next start; its last x seconds stay in a carry buffer and are
added sample by sample into the first x seconds of item i+1. Both decoders shape their side with afade
(curve from station "xfade.curve", default qsin = equal power: measured 0.00 dB power sum). Items without
"x" play exactly as before (de-click ramps, no carry).
"""
from __future__ import annotations

import argparse
import base64
import importlib.util
import json
import os
import queue
import select
import signal
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
from array import array
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

APP = Path(__file__).resolve().parents[1]
RADIO = APP / "radio"
STATION = RADIO / "station.json"
SCHEDULE = RADIO / "data/schedule"
CATALOG = RADIO / "data/catalog.json"
NOWPLAYING = RADIO / "data/nowplaying.json"
_literary_spec = importlib.util.spec_from_file_location("radio_literary", RADIO / "literary.py")
literary = importlib.util.module_from_spec(_literary_spec)
_literary_spec.loader.exec_module(literary)
LITERARY = literary.ReferenceIndex(RADIO / "data/literary.json")
SECRETS = Path("/private/tmp/ra-icecast/secrets.json")
RATE, CH, BPS = 44100, 2, 8            # f32le stereo -> 8 bytes per frame: float headroom until the bus limiter
PCM = "f32le"                           # gain can exceed 0 dBFS per item; only the bus limiter may stop it
CHUNK = RATE * BPS // 10              # 100 ms


def now_ts() -> float:
    return datetime.now(timezone.utc).timestamp()


def load_days() -> list[dict]:
    idx = json.loads((SCHEDULE / "index.json").read_text())
    return idx["days"]


def station_tz():
    try:
        tz_name = json.loads(STATION.read_text()).get("tz") or "UTC"
        return ZoneInfo(tz_name)
    except Exception:
        return timezone.utc


def infer_mount_scope(
    mount: str | None = None,
    schedule_dir: Path | None = None,
    explicit_scope: str | None = None,
) -> str:
    raw = (explicit_scope or os.environ.get("PATEFONA_ASRUN_SCOPE") or "").strip().lower()
    if raw:
        return raw
    probe = f"{mount or ''} {schedule_dir.name if schedule_dir else ''}".lower()
    if "world" in probe:
        return "world"
    if "kids" in probe:
        return "kids"
    return "eu"


MOUNT_SCOPES = {
    "/radio.mp3": "eu", "/radio-warm.mp3": "eu",
    "/radio-eu.mp3": "eu", "/radio-eu-warm.mp3": "eu",
    "/radio-world.mp3": "world", "/radio-world-warm.mp3": "world",
    "/radio-kids.mp3": "kids", "/radio-kids-warm.mp3": "kids",
}
SURFACE_REF = "surface-noise"


def playback_scope(mounts: list[str], schedule_dir: Path, explicit: str | None = None) -> str:
    """The bus's actual destinations govern rights, never an arbitrary logging label.

    Offline rendering retains the standard EU/world/Kids schedule directory convention.
    Unknown or mixed live destinations require a reviewed configuration, not an EU default.
    """
    if mounts:
        scopes = {MOUNT_SCOPES.get(mount) for mount in mounts}
        if None in scopes or len(scopes) != 1:
            raise ValueError("unknown or mixed rights scopes in playout mounts")
        scope = scopes.pop()
    else:
        scope = {"schedule": "eu", "schedule-world": "world", "schedule-kids": "kids"}.get(schedule_dir.name)
        if scope is None:
            raise ValueError("offline custom schedule needs a recognized --mount for rights scope")
    label = (explicit or os.environ.get("PATEFONA_ASRUN_SCOPE") or "").strip().lower()
    if label and label != scope:
        raise ValueError("as-run scope does not match the actual playout scope")
    return scope


def music_denial(ref: str, catalog: dict, scope: str, available: bool = True) -> str | None:
    """Fail closed against the boundary's catalog snapshot, before looking at any file."""
    if not available:
        return "catalog_unavailable"
    if scope not in ("eu", "world", "kids"):
        return "unknown_mount_scope"
    videos = catalog.get("videos")
    a = videos.get(ref) if isinstance(videos, dict) else None
    if not isinstance(a, dict):
        return "missing_recording"
    if a.get("tombstone"):
        return "tombstone"
    if a.get("hold"):
        return "hold"
    if a.get("playable") is not True:
        return "not_playable"
    rights = a.get("rights_scope")
    if rights not in ("world", "eu"):
        return "unreviewed_rights"
    if scope in ("world", "kids") and rights != "world":
        return "rights_scope"
    return None


def render_item(it: dict, catalog: dict, scope: str, available: bool = True) -> tuple[dict, Path | None]:
    """Return an independent rendering descriptor; never alter the signed schedule item."""
    if it["k"] != "music":
        return dict(it), None
    reason = music_denial(it["ref"], catalog, scope, available)
    src = None if reason else music_src(it["ref"], catalog["videos"][it["ref"]])
    if reason is None and src is None:
        reason = "missing_file"
    if reason:
        return {**it, "k": "lost", "ref": SURFACE_REF, "replacement_reason": reason}, None
    return dict(it), src


def rendering_fields(it: dict, rendered: dict) -> dict:
    fields = {"scheduled_kind": it["k"], "scheduled_ref": it["ref"]}
    if rendered.get("replacement_reason"):
        fields["replacement_reason"] = rendered["replacement_reason"]
    return fields


class AsRunWriter:
    """Lock-free non-blocking JSONL writer backed by SimpleQueue + daemon worker thread.

    `emit(row)` enqueues a dict in memory via `SimpleQueue.put_nowait` (zero disk I/O, zero
    blocking locks on the audio thread -> 0.000 ms impact on the 1 MB FFmpeg PCM pipe).
    The background worker serializes canonical JSON and appends atomically via `O_APPEND`.
    """

    def __init__(self, out_dir: Path, mount_scope: str) -> None:
        self.out_dir = Path(out_dir)
        self.mount_scope = mount_scope
        self._q: queue.SimpleQueue[dict | None] = queue.SimpleQueue()
        self._thread = threading.Thread(
            target=self._run,
            name=f"asrun-{mount_scope}",
            daemon=True,
        )
        self._started = False

    def start(self) -> AsRunWriter:
        if not self._started:
            self._started = True
            self._thread.start()
        return self

    def path_for_date(self, day_date: str) -> Path:
        return self.out_dir / f"asrun-{self.mount_scope}-{day_date}.jsonl"

    def emit(self, row: dict) -> None:
        if self._started:
            self._q.put_nowait(row)

    def close(self, timeout: float = 2.0) -> None:
        if not self._started:
            return
        self._q.put_nowait(None)
        self._thread.join(timeout=timeout)
        self._started = False

    def _run(self) -> None:
        ensured_dir = False
        while True:
            row = self._q.get()
            if row is None:
                break
            try:
                if not ensured_dir:
                    self.out_dir.mkdir(parents=True, exist_ok=True)
                    ensured_dir = True
                day_date = str(row.get("date") or "unknown")
                target = self.path_for_date(day_date)
                payload = (
                    json.dumps(row, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n"
                ).encode("utf-8")
                fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o644)
                try:
                    os.write(fd, payload)
                finally:
                    os.close(fd)
            except OSError as exc:
                print(f"  asrun write failed: {exc}", file=sys.stderr)


GAP_S = 60          # schedule exhausted (scheduler behind): surface noise in steps of this, then look again
STALL_S = 15.0      # a decoder that produces nothing for this long is killed; the slot is padded


def items_from_with_day(at: float, follow: bool = False, fallback_tz=timezone.utc):
    """Yield (item, offset, day_date) from the item on air at `at`."""
    first, t = True, at
    while True:
        try:
            days = [d for d in load_days() if d["end"] > t]
        except (OSError, ValueError, KeyError):
            days = []
        if not days:
            if not follow:
                return
            print("  schedule exhausted: surface noise until the scheduler catches up", file=sys.stderr)
            gap_day = datetime.fromtimestamp(t, fallback_tz).date().isoformat()
            yield {"k": "lost", "ref": "schedule-gap", "t": t, "d": GAP_S, "h": ""}, 0.0, gap_day
            t, first = t + GAP_S, False
            continue
        d = days[0]
        day = json.loads((SCHEDULE / f"{d['date']}.json").read_text())
        day_date = str(day.get("date") or d["date"])
        for it in day["items"]:
            if it["t"] + it["d"] <= t:
                continue
            off = max(0.0, t - it["t"]) if first else 0.0
            first = False
            yield it, off, day_date
        t = max(t, d["end"])


def items_from(at: float, follow: bool = False):
    """Yield (item, offset) from the item on air at `at`. The index is re-read before every day, so days the
    scheduler appends on the host are picked up without a restart. With follow=True (live) an exhausted
    schedule yields GAP_S of surface noise and looks again instead of ending the stream."""
    for it, off, _day_date in items_from_with_day(at, follow=follow):
        yield it, off


DSP_DEFAULTS = {"target_lufs": -16.0, "jingle_lu": 1.0, "limit_db": -1.5, "crossfeed": 0.25,
                "fade_cut_s": 2.5, "fade_end_s": 0.25, "max_limit_db": 4.0, "max_gain_db": 15.0}

# channel-layout repairs measured by radio/analyze.py (data/audio.json -> catalog "layout")
# Always stereo out of the pan (never pan=mono into -ac 2: that upmix costs 3 dB).
LAYOUT_FIX = {
    "mono": "pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1",  # same music both sides + uncorrelated noise: fold, noise -3 dB
    "antiphase": "pan=stereo|c0=c0|c1=-1*c1",                # one channel inverted: phone speakers would cancel it
    "one_channel_l": "pan=stereo|c0=c0|c1=c0",               # live channel to both sides (gain -3 dB below)
    "one_channel_r": "pan=stereo|c0=c1|c1=c1",
    "mono_1ch": "pan=stereo|c0=c0|c1=c0",
}


def dsp_settings() -> dict:
    try:
        st = json.loads(STATION.read_text())
    except (OSError, ValueError):
        st = {}
    return DSP_DEFAULTS | (st.get("dsp") or {}) | {"curve": (st.get("xfade") or {}).get("curve", "qsin")}


def xfade_in(xin: float, curve: str) -> str:
    return f"afade=t=in:d={xin:.3f}:curve={curve}"


def xfade_out(dur: float, xout: float, xf: float, curve: str) -> str:
    """Fade over [dur - xout, dur - xout + xf]; silence after it (the overlap may run past a jingle's file)."""
    return f"afade=t=out:st={max(0.0, dur - xout):.3f}:d={max(0.001, xf):.3f}:curve={curve}"


def dsp_for_item(it: dict, dsp: dict) -> dict:
    """Apply optional per-program loudness contour and per-item scheduled jingle LU without encoder restart."""
    over = (dsp.get("program_dsp") or {}).get(it.get("p") or "")
    out = (dsp | over) if isinstance(over, dict) else dsp
    if it.get("lu") is not None:
        out = out | {"jingle_lu": float(it["lu"])}
    return out


def music_filter(a: dict, off: float, dur: float, dsp: dict, xin: float = 0.0, xout: float = 0.0,
                 xf: float | None = None) -> str:
    """Static gain + layout repair + fades; falls back to one-pass loudnorm when the file was never analysed."""
    parts = [f"aresample={RATE}"]
    lay = a.get("layout", "stereo")
    if int(a.get("ch") or 2) == 1:
        # explicit dual mono: ffmpeg's implicit -ac 2 upmix puts a mono source 3 dB down, and the analyser
        # measured it as dual mono
        parts.append(LAYOUT_FIX["mono_1ch"])
    elif lay in LAYOUT_FIX:
        parts.append(LAYOUT_FIX[lay])
    elif lay == "wide" and dsp.get("crossfeed"):
        parts.append(f"crossfeed=strength={float(dsp['crossfeed']):.2f}:range=0.5:level_in=1")
    max_gain = float(dsp.get("max_gain_db", 15.0))
    if a.get("lufs") is not None and float(a["lufs"]) > -70:
        g = float(dsp["target_lufs"]) - float(a["lufs"])
        if a.get("tp") is not None:  # ReplayGain-style peak guard: the bus limiter may shave at most max_limit_db
            g = min(g, float(dsp["limit_db"]) + float(dsp["max_limit_db"]) - float(a["tp"]))
        if lay.startswith("one_channel"):  # the dead channel was measured as silence; both now carry the live one
            g -= 3.0
        g = max(-15.0, min(max_gain, g))
        parts.append(f"volume={g:.2f}dB")
    else:
        parts.append(f"loudnorm=I={float(dsp['target_lufs']):.1f}:TP={float(dsp['limit_db']):.1f}:LRA=12")
    if dsp.get("soft_ceiling_db") is not None:
        ceil = 10 ** (float(dsp["soft_ceiling_db"]) / 20)
        parts.append(f"alimiter=limit={ceil:.4f}:attack=5:release=100:level=false")
    # joining mid-track or a slot shorter than the cued file: fade; a natural (cued) start/end gets a de-click ramp;
    # a scheduled overlap gets the crossfade curve instead (the other side is mixed in by the playout loop)
    curve = dsp.get("curve", "qsin")
    parts.append(xfade_in(xin, curve) if xin > 0 else f"afade=t=in:d={0.4 if off > 0.5 else 0.03}")
    cut = dur < float(a.get("dur", dur)) - off - 0.5
    if xout > 0:
        parts.append(xfade_out(dur, xout, xout if xf is None else xf, curve))
    else:
        fo = min(float(dsp["fade_cut_s"]) if cut else float(dsp["fade_end_s"]), dur / 2)
        parts.append(f"afade=t=out:st={max(0.0, dur - fo):.2f}:d={fo:.2f}")
    parts.append(f"apad=whole_dur={dur:.6f}" if xin or xout else f"apad=whole_dur={dur:.3f}")
    return ",".join(parts)


def master_filter(dsp: dict) -> str:
    """Station bus after the per-item decoders: subsonic cut + peak limiter (no loudness-war compression).
    alimiter is a sample-peak limiter; at 4x oversampling its ceiling holds as true peak (measured -1.5 dBTP
    with, +0.4 dBTP without: measured 2026-11-29 DSP broadcast study)."""
    lim = 10 ** (float(dsp["limit_db"]) / 20)
    return (f"highpass=f=28:p=2,aresample={RATE * 4},"
            f"alimiter=limit={lim:.3f}:attack=5:release=80:level=false,aresample={RATE}")


WARM_MOUNT = "/radio-warm.mp3"


def warm_filter(dsp: dict) -> str:
    """«Ламповый» second mount: the clean bus, then 4x-oversampled asymmetric tanh saturation (the DC shift makes
    even harmonics; the 18 Hz high-pass removes the DC again), +1.5 dB at 180 Hz, -3 dB treble shelf from 6.5 kHz,
    12 kHz roll-off, and the same true-peak ceiling. Level-matched: +0.05 LU against clean on 8 library excerpts.
    asoftclip's own `oversample` is not used: in ffmpeg 5.1 it costs ~6 dB of level."""
    lim = 10 ** (float(dsp["limit_db"]) / 20)
    return (f"aresample={RATE * 4},volume=4dB,dcshift=0.05,asoftclip=type=tanh,highpass=f=18,volume=-4dB,"
            f"equalizer=f=180:t=q:w=0.8:g=1.5,treble=g=-3:f=6500,lowpass=f=12000,"
            f"alimiter=limit={lim:.3f}:attack=5:release=80:level=false,aresample={RATE}")


def mp3_out(cfg: dict, mount: str, name: str, public: bool = False) -> list[str]:
    # the password goes in as a protocol option, not in the URL: ffmpeg prints the URL on connection errors
    extra = ["-ice_public", "1", "-ice_url", "https://patefona.com", "-ice_genre", "Classical Literary Vintage"] if public else ["-ice_public", "0"]
    return ["-c:a", "libmp3lame", "-b:a", "128k", "-content_type", "audio/mpeg", "-ice_name", name,
            "-ice_description", "Music from books: public-domain and CC recordings", *extra,
            "-password", cfg["source_password"], "-f", "mp3", f"icecast://source@{cfg['host']}:{cfg['port']}{mount}"]


_MASTERED_CACHE: tuple[Path | None, int, dict] = (None, -1, {})
MASTERED_DEFAULT = {"ch": 2, "layout": "stereo", "lufs": -17.0, "tp": -1.5}


def mastered_meta(ref: str) -> dict:
    """Measured LUFS/TP sidecar (radio/mastered/mastered.json), falling back to -17.0 LUFS / -1.5 dBTP."""
    global _MASTERED_CACHE
    p = RADIO / "mastered/mastered.json"
    try:
        st = p.stat().st_mtime_ns if p.is_file() else 0
        if (RADIO, st) != _MASTERED_CACHE[:2]:
            raw = json.loads(p.read_text()).get("files", {}) if st else {}
            _MASTERED_CACHE = (RADIO, st, {
                k: {"ch": 2, "layout": "stereo", "lufs": v["lufs"], "tp": v.get("tp", -1.5)}
                for k, v in raw.items() if isinstance(v, dict) and v.get("ok") and v.get("lufs") is not None
            })
    except (OSError, ValueError):
        pass
    return _MASTERED_CACHE[2].get(ref, MASTERED_DEFAULT)


def music_src(ref: str, a: dict, *, root: Path | None = None) -> Path | None:
    """Prefer offline mastered audio (mastered/<id>.flac|.ogg), then declicked (restored/files/<id>.flac|.ogg), else catalog src."""
    root = RADIO if root is None else root
    for sub in ("mastered", "restored/files"):
        for ext in ("flac", "ogg"):
            r = root / sub / f"{ref}.{ext}"
            if r.is_file():
                return r
    src = root / a["src"] if a.get("src") else None
    return src if src and src.is_file() else None


def decoder_cmd(it: dict, off: float, dur: float, catalog: dict, jingles: dict, dsp: dict | None = None,
                xin: float = 0.0, xout: float = 0.0, xf: float | None = None,
                jingle_lufs: dict | None = None, *, scope: str = "eu",
                resolved_src: Path | None = None) -> list[str]:
    """xin: crossfade in over the first xin s (a carry is mixed there); xout: the last xout s go to the carry,
    faded over xf (default xout). Both 0 = the de-click ramps of a plain join."""
    dsp = dsp_for_item(it, dsp or DSP_DEFAULTS)
    curve = dsp.get("curve", "qsin")
    xf = xout if xf is None else xf
    base = ["ffmpeg", "-v", "error", "-nostdin"]
    ds = f"{dur:.6f}" if xin or xout else f"{dur:.3f}"  # overlap items sit on 1/16 s: no 3-decimal shortfall
    out = ["-t", ds, "-f", PCM, "-ar", str(RATE), "-ac", str(CH), "pipe:1"]
    pad = f"apad=whole_dur={ds}"
    a = (catalog["videos"][it["ref"]]
         if it["k"] == "music" and music_denial(it["ref"], catalog, scope) is None else None)
    src = (resolved_src or music_src(it["ref"], a)) if a else None
    if src is not None:
        start = float(a.get("cue_in") or 0.0) + off
        ma = (a | mastered_meta(it["ref"])) if src.parent == RADIO / "mastered" else a
        return base + ["-ss", f"{start:.3f}", "-i", str(src), "-af", music_filter(ma, off, dur, dsp, xin, xout, xf)] + out
    if it["k"] == "music":  # unknown ref (catalog/schedule out of step mid-deploy) or missing file: never crash
        print(f"  missing music {it['ref']!r}: surface noise instead", file=sys.stderr)
    if it["k"] == "jingle" and isinstance(jingles.get(it["ref"]), tuple):  # time mark: static gain to its level
        src, lufs, lu, tail_of = jingles[it["ref"]]
        gain = float(dsp["target_lufs"]) + lu - lufs
        start = max(0.0, tail_of - float(it["d"])) + off if tail_of else off
        tail = min(0.08, dur / 2)
        fades = (xfade_in(xin, curve) + "," if xin > 0 else "") + (
            xfade_out(dur, xout, xf, curve) if xout > 0 else f"afade=t=out:st={max(0.0, dur - tail):.3f}:d={tail:.3f}")
        return base + ["-ss", f"{start:.3f}", "-i", str(src), "-af",
                       f"aresample={RATE},volume={gain:.2f}dB,{fades},{pad}"] + out
    if it["k"] == "jingle" and not str(it["ref"]).startswith("synthetic:") and it["ref"] in jingles:
        src = jingles[it["ref"]]
        lvl = float(dsp["target_lufs"]) + float(dsp["jingle_lu"])
        tail = min(0.08, dur / 2)  # the slot may end a fraction before the file does: no pop
        fades = (xfade_in(xin, curve) + "," if xin > 0 else "") + (
            xfade_out(dur, xout, xf, curve) if xout > 0 else f"afade=t=out:st={max(0.0, dur - tail):.3f}:d={tail:.3f}")
        jl = (jingle_lufs or {}).get(it["ref"])
        if jl and jl.get("lufs") is not None and float(jl["lufs"]) > -70:
            g = lvl - float(jl["lufs"])
            if jl.get("tp") is not None:
                g = min(g, float(dsp["limit_db"]) + float(dsp["max_limit_db"]) - float(jl["tp"]))
            g = max(-15.0, min(float(dsp.get("max_gain_db", 15.0)), g))
            gain_f = f"volume={g:.2f}dB"
        else:
            gain_f = f"loudnorm=I={lvl:.1f}:TP={float(dsp['limit_db']):.1f}"
        if dsp.get("soft_ceiling_db") is not None:
            ceil = 10 ** (float(dsp["soft_ceiling_db"]) / 20)
            gain_f += f",alimiter=limit={ceil:.4f}:attack=5:release=100:level=false"
        return base + ["-ss", f"{off:.3f}", "-i", str(src), "-af",
                       f"aresample={RATE},{gain_f},{fades},{pad}"] + out
    if it["k"] == "jingle":  # synthetic chime: two soft tones, then silence to the slot end
        xs = (("," + xfade_in(xin, curve)) if xin > 0 else "") + (("," + xfade_out(dur, xout, xf, curve)) if xout > 0 else "")
        g = ("sine=frequency=660:duration=0.35[a];sine=frequency=880:duration=0.5[b];"
             "[a][b]concat=n=2:v=0:a=1,volume=0.12,afade=t=out:st=0.6:d=0.25,"
             f"aresample={RATE},{pad}{xs}")
        return base + ["-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-filter_complex", g] + out
    # lost: quiet surface noise
    ramp = min(0.3, dur / 2)
    fi = xfade_in(xin, curve) if xin > 0 else f"afade=t=in:d={ramp:.2f}"
    fo = xfade_out(dur, xout, xf, curve) if xout > 0 else f"afade=t=out:st={max(0.0, dur - ramp):.2f}:d={ramp:.2f}"
    g = (f"anoisesrc=color=pink:amplitude=0.012:r={RATE},lowpass=f=2800,highpass=f=120,{fi},{fo},{pad}")
    return base + ["-f", "lavfi", "-i", g] + out


def literary_of(it: dict, catalog: dict) -> tuple[dict | None, str | None]:
    if catalog.get("station_mode") == "kids" or it["k"] != "music":
        return None, None
    recording = catalog["videos"].get(it["ref"])
    if not recording or recording.get("kids_display"):
        return None, None
    return LITERARY.resolve(it["ref"], recording)


def title_of(it: dict, catalog: dict, reference: dict | None = None, reference_status: str | None = None) -> str:
    if it.get("replacement_reason"):
        return "Patefona · Surface noise" if it["ref"] == SURFACE_REF else "Patefona · Silence"
    if it["k"] == "music" and it["ref"] in catalog["videos"]:
        a = catalog["videos"][it["ref"]]
        if a.get("kids_display"):
            return str(a["kids_display"])[:240]
        if reference is not None or reference_status is not None:
            try:
                return literary.attributed_title(a, reference or {"kind": "unknown", "book_title_en": "Reference pending"})
            except ValueError as error:
                print(f"  literary title omitted, check attribution: {error}", file=sys.stderr)
                return literary.recording_only(a)
        # the actual recording (file name on the source), not the scene text, which may name another version
        sc = next((s for s in catalog["scenes"] if s.get("vid") == it["ref"]), {})
        name = Path(a["title"]).stem.replace("_", " ").strip()
        book = (sc.get("book") or sc.get("author") or "").strip()  # multi-story rows have no book
        suffix = f" · {book}" if book else ""
        if a.get("association"):  # association recording: label (RU/EN) and, for CC BY / BY-SA, attribution
            suffix += " · " + (a.get("title_suffix") or "ассоциация / association")
        # 1000 Unicode characters need at most 4000 UTF-8 bytes, leaving room for
        # StreamTitle='...'; inside ICY's 4080-byte metadata block. Reserve the
        # book/attribution before shortening an unusually long recording name.
        suffix = suffix[:1000]
        return name[:1000 - len(suffix)] + suffix
    if it["k"] == "lost":
        sc = next((s for s in catalog["scenes"] if s.get("id") == it.get("s")), {})
        return f"∅ {sc.get('music', 'lost recording')}"[:240]
    return "Patefona · Music Box 0+" if catalog.get("station_mode") == "kids" else "Patefona"


_META_GEN = [0]  # newest title wins: a retrying push for an earlier item gives up once a newer one exists


def _push(cfg: dict, song: str, gen: int) -> None:
    tok = base64.b64encode(f"source:{cfg['source_password']}".encode()).decode()
    for mount in cfg.get("mounts") or [cfg["mount"]]:
        q = urllib.parse.urlencode({"mount": mount, "mode": "updinfo", "song": song, "charset": "UTF-8"})
        req = urllib.request.Request(f"http://{cfg['host']}:{cfg['port']}/admin/metadata?{q}")
        req.add_header("Authorization", f"Basic {tok}")
        err = None
        for _ in range(4):  # the mount appears only after the encoder connects
            if _META_GEN[0] != gen:
                return
            try:
                urllib.request.urlopen(req, timeout=3).read()
                err = None
                break
            except Exception as e:  # noqa: BLE001 - metadata is best effort
                err = e
                time.sleep(2)
        if err is not None:
            print(f"metadata {mount}: {err}", file=sys.stderr)


def push_metadata(cfg: dict, song: str) -> None:
    """Never block the PCM writer: a stalled write starves the encoder and shifts the timeline."""
    _META_GEN[0] += 1
    threading.Thread(target=_push, args=(cfg, song, _META_GEN[0]), daemon=True).start()


def write_nowplaying(obj: dict, extra_path: Path | None = None) -> None:
    """Atomic, and never fatal: the site polls this file; a failed write must not stop the stream."""
    text = json.dumps(obj, ensure_ascii=False) + "\n"
    for target in (NOWPLAYING, extra_path):
        if target is None:
            continue
        try:
            tmp = target.with_name(f".{target.name}.{os.getpid()}.tmp")
            tmp.write_text(text)
            tmp.replace(target)
        except OSError as e:
            print(f"  nowplaying ({target.name}): {e}", file=sys.stderr)


def jingle_audio() -> dict:
    """Pre-measured LUFS/TP sidecar (radio/data/jingles-audio.json) so jingles use instant static volume gain."""
    p = RADIO / "data/jingles-audio.json"
    try:
        raw = json.loads(p.read_text()) if p.is_file() else {}
    except (OSError, ValueError):
        return {}
    return {k: {"lufs": v["I"], "tp": v.get("TP")}
            for k, v in raw.items() if isinstance(v, dict) and v.get("ok") and v.get("I") is not None}


def jingle_files() -> dict:
    try:
        st = json.loads(STATION.read_text())
        jpath = (STATION.parent / st.get("jingles", "")).resolve()
        manifest = json.loads(jpath.read_text()).get("jingles", []) if jpath.is_file() else []
    except (OSError, ValueError) as e:  # synthetic chimes rather than no stream
        print(f"  jingles: {e}", file=sys.stderr)
        return {}
    out = {}
    for j in manifest:
        # jingles.json paths are site-relative ("jingles/x.mp3"); older manifests used bare file names
        for base in (jpath.parent.parent, jpath.parent):
            f = base / j.get("file", "")
            if j.get("file") and f.is_file():
                out[j["id"]] = f
                break
    tm = st.get("time_marks")
    if tm:  # bells and clock tick: radio/-relative files, played at a fixed level (no loudnorm)
        try:
            mpath = (RADIO / tm["manifest"]).resolve()
            for m in json.loads(mpath.read_text()).get("marks", []):
                f = RADIO / m["file"]
                if f.is_file():  # (file, lufs, lu, tail): a tick plays its LAST d s, so the lead-in ends on the mark
                    lu = tm.get("lu") or {}
                    tick = m["kind"].startswith("time_tick")  # time_tick or time_tick_hour (the pips' lead-in)
                    level = lu.get(m["kind"], lu.get("time_tick", -6.0) if tick else -6.0)
                    out[m["id"]] = (f, float(m["lufs"]), float(level), float(m["dur"]) if tick else 0.0)
        except (OSError, ValueError, KeyError) as e:  # a missing bell is a soft chime, not a dead stream
            print(f"  time marks: {e}", file=sys.stderr)
    return out


def lookahead(gen):
    """(item, offset, next item or None): the carry needs to know where the next item starts."""
    prev = None
    for it, off in gen:
        if prev is not None:
            yield prev[0], prev[1], it
        prev = (it, off)
    if prev is not None:
        yield prev[0], prev[1], None


def lookahead_with_day(gen):
    """(item, offset, next item or None, day_date) from items_from_with_day()."""
    prev = None
    for it, off, day_date in gen:
        if prev is not None:
            yield prev[0], prev[1], it, prev[2]
        prev = (it, off, day_date)
    if prev is not None:
        yield prev[0], prev[1], None, prev[2]


def mix(a: bytes, b: bytes) -> bytes:
    """Sample-wise sum of two f32le buffers (the shorter one is zero-extended)."""
    if len(a) < len(b):
        a, b = b, a
    x, y = array("f", a), array("f", b)
    if sys.byteorder != "little":
        x.byteswap(), y.byteswap()
    n = len(y)
    x[:n] = array("f", map(float.__add__, x[:n], y))
    if sys.byteorder != "little":
        x.byteswap()
    return x.tobytes()


class Decoder:
    """Reads exactly what the timeline needs from one decoder; a stalled or dead decoder reads as short."""

    def __init__(self, cmd: list[str]):
        self.p = subprocess.Popen(cmd, stdout=subprocess.PIPE)
        self.fd = self.p.stdout.fileno()
        self.dead = False

    def read(self, n: int) -> bytes:
        out = []
        got = 0
        while got < n and not self.dead:
            ready, _, _ = select.select([self.fd], [], [], STALL_S)
            if not ready:  # a hung decoder (corrupt file, stalled disk) must not starve the encoder
                print(f"  decoder stalled {STALL_S:.0f}s: killed", file=sys.stderr)
                self.p.kill()
                self.dead = True
                break
            buf = os.read(self.fd, min(CHUNK, n - got))
            if not buf:
                self.dead = True
                break
            out.append(buf)
            got += len(buf)
        return b"".join(out)

    def close(self) -> None:
        self.p.stdout.close()
        try:
            self.p.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.p.kill()
            self.p.wait()


F_SETPIPE_SZ = 1031      # Linux fcntl constant: enlarge OS pipe buffer from 64 KB (186 ms) to 1 MB (~3.0 s)
PIPE_BYTES = 1048576


class CarryAudio:
    """Keep each overlap's identity until its samples actually enter the encoder.

    A completed body with an unplayed tail is not yet a completed as-run event. The
    row is queued only after that tail is consumed or discarded. This also covers
    an unusually long overlap extending across more than one following item.
    """

    def __init__(self, writer: AsRunWriter | None):
        self.writer = writer
        self.parts: list[dict] = []

    def __len__(self):
        return max((len(p["pcm"]) for p in self.parts), default=0)

    def emit(self, row: dict) -> None:
        if self.writer is not None and row["ts_end"] > row["ts_start"]:
            self.writer.emit(row)

    def add(self, pcm: bytes, row: dict, it: dict, rendered: dict, *, missing_tail_bytes: int = 0) -> None:
        if pcm:
            self.parts.append({"pcm": pcm, "row": row, "item": dict(it), "rendered": dict(rendered),
                               "missing_tail_bytes": missing_tail_bytes})
        else:
            self.emit(row)

    def clear(self, reason: str) -> None:
        for part in self.parts:
            self.emit({**part["row"], "unrendered_tail_s": round(len(part["pcm"]) / BPS / RATE, 6),
                       "tail_drop_reason": reason})
        self.parts.clear()

    def recheck(self, catalog: dict, scope: str, available: bool, dsp: dict) -> list[dict]:
        replacements = []
        for part in self.parts:
            if part["rendered"]["k"] != "music":
                continue
            it = part["item"]
            reason = music_denial(it["ref"], catalog, scope, available)
            if reason is None:
                continue
            old = part["row"]
            # row.short_s already includes the decoder's tail padding. Only add the
            # not-yet-missing portion now withheld, including after partial consumption.
            self.emit({**old, "short_play": True,
                       "short_s": round(float(old.get("short_s", 0))
                                        + (len(part["pcm"]) - part["missing_tail_bytes"]) / BPS / RATE, 6)})
            rendered = {**it, "k": "lost", "ref": SURFACE_REF, "replacement_reason": reason}
            n = len(part["pcm"])
            dur = n / BPS / RATE
            # The revoked file is never opened again, even when a mastered copy exists.
            dec = Decoder(decoder_cmd(rendered, 0, dur, catalog, {}, dsp, xout=dur, scope=scope))
            try:
                pcm = dec.read(n)
            finally:
                dec.close()
            if len(pcm) < n:
                rendered = {**rendered, "ref": "silence", "replacement_reason": "fallback_decoder_failure"}
            part["pcm"] = pcm + b"\0" * (n - len(pcm))
            part["rendered"] = rendered
            part["row"] = {**old, "kind": rendered["k"], "ref": rendered["ref"],
                           **rendering_fields(it, rendered), "segment": "overlap_tail",
                           "short_play": len(pcm) < n, "short_s": round((n - len(pcm)) / BPS / RATE, 6),
                           "ts_start": old["ts_end"], "ts_end": old["ts_end"]}
            replacements.append({"schedule_h": it.get("h", ""), **rendering_fields(it, rendered)})
        return replacements

    def peek(self, n: int) -> bytes:
        out = b""
        for part in self.parts:
            out = mix(out, part["pcm"][:n])
        return out

    def consume(self, n: int) -> None:
        """Commit only after the corresponding encoder write succeeds."""
        remaining = []
        for part in self.parts:
            head, rest = part["pcm"][:n], part["pcm"][n:]
            part["row"]["ts_end"] = round(part["row"]["ts_end"] + len(head) / BPS / RATE, 6)
            if rest:
                part["pcm"] = rest
                part["missing_tail_bytes"] = min(part["missing_tail_bytes"], len(rest))
                remaining.append(part)
            else:
                self.emit(part["row"])
        self.parts = remaining


def enlarge_pipe(fd: int, size: int = PIPE_BYTES) -> None:
    try:
        import fcntl
        fcntl.fcntl(fd, getattr(fcntl, "F_SETPIPE_SZ", F_SETPIPE_SZ), size)
    except (ImportError, OSError, AttributeError):
        pass


def health(mount: str | None = None) -> bool:
    try:
        cfg = json.loads(SECRETS.read_text())
        want = mount or cfg["mount"]
        with urllib.request.urlopen(f"http://{cfg['host']}:{cfg['port']}/status-json.xsl", timeout=3) as r:
            src = json.loads(r.read()).get("icestats", {}).get("source") or []
    except (OSError, ValueError, KeyError) as e:
        print(f"health: {e}", file=sys.stderr)
        return False
    src = src if isinstance(src, list) else [src]
    return any(str(s.get("listenurl", "")).endswith(want) for s in src)


def main(argv=None) -> None:
    global RADIO, STATION, SCHEDULE, CATALOG, NOWPLAYING
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--icecast", action="store_true")
    g.add_argument("--to-file", type=Path)
    g.add_argument("--health", action="store_true", help="exit 0 iff Icecast reports a source on our mount")
    ap.add_argument("--seconds", type=float, help="stop after this much audio (tests)")
    ap.add_argument("--at", help="start as if it were this UTC time (file mode only)")
    ap.add_argument("--root", type=Path, default=RADIO, help="radio dir (data/, library/, station.json)")
    ap.add_argument("--station", type=Path, help="override station JSON (default: <root>/station.json)")
    ap.add_argument("--catalog", type=Path, help="override catalog JSON (default: <root>/data/catalog.json)")
    ap.add_argument("--schedule", type=Path, help="override schedule dir (default: <root>/data/schedule)")
    ap.add_argument("--mount", help="override primary Icecast mount (e.g. /radio-eu.mp3, /radio-world.mp3)")
    ap.add_argument("--warm-mount", help="override warm Icecast mount (e.g. /radio-eu-warm.mp3)")
    ap.add_argument("--nowplaying", type=Path, help="override nowplaying.json path")
    ap.add_argument("--also-nowplaying", type=Path, help="optional second atomic copy of nowplaying JSON")
    ap.add_argument("--stream-name", default="Patefona", help="Icecast stream title prefix")
    ap.add_argument("--yp-public", action="store_true", help="announce mount as public for Icecast YP directory")
    ap.add_argument("--asrun-dir", type=Path, help="directory for asrun-{scope}-{YYYY-MM-DD}.jsonl (default: <schedule>)")
    ap.add_argument("--asrun-scope", help="mount scope tag for asrun JSONL (default: inferred from --mount / --schedule)")
    ap.add_argument("--no-asrun", action="store_true", help="disable asrun JSONL emission")
    a = ap.parse_args(argv)
    if a.health:
        sys.exit(0 if health(a.mount) else 1)
    # compose stop / sync.sh restart: leave through `finally` (encoder flushed, decoder killed), not a SIGKILL
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    RADIO = a.root.resolve()
    STATION = a.station.resolve() if a.station else (RADIO / "station.json")
    SCHEDULE = a.schedule.resolve() if a.schedule else (RADIO / "data/schedule")
    CATALOG = a.catalog.resolve() if a.catalog else (RADIO / "data/catalog.json")
    NOWPLAYING = a.nowplaying.resolve() if a.nowplaying else (RADIO / "data/nowplaying.json")
    also_np = a.also_nowplaying.resolve() if a.also_nowplaying else None
    st_tz = station_tz()
    cfg = json.loads(SECRETS.read_text()) if a.icecast else None
    dsp = dsp_settings()
    mounts = ([a.mount or cfg["mount"]] + ([a.warm_mount or WARM_MOUNT] if dsp.get("warm", True) else [])
              if a.icecast else ([a.mount] if a.mount else []))
    try:
        asrun_scope = playback_scope(mounts, SCHEDULE, a.asrun_scope)
    except ValueError as exc:
        ap.error(str(exc))
    env_asrun_dir = os.environ.get("PATEFONA_ASRUN_DIR", "").strip()
    asrun_dir = a.asrun_dir.resolve() if a.asrun_dir else (Path(env_asrun_dir).resolve() if env_asrun_dir else SCHEDULE)
    asrun_writer = None if a.no_asrun else AsRunWriter(asrun_dir, asrun_scope).start()

    catalog = json.loads(CATALOG.read_text())
    cat_mtime = CATALOG.stat().st_mtime_ns
    jingles = jingle_files()
    jlufs = jingle_audio()
    catalog_available = True
    enc = ["ffmpeg", "-v", "warning", "-nostdin", "-f", PCM, "-ar", str(RATE), "-ac", str(CH)]
    if a.icecast:
        pri_mount = a.mount or cfg["mount"]
        warm_mount = a.warm_mount or WARM_MOUNT
        mounts = [pri_mount]
        if dsp.get("warm", True):  # one bus, two mounts: clean and «ламповый» stay sample-aligned
            mounts.append(warm_mount)
            enc += ["-re", "-i", "pipe:0", "-filter_complex",
                    f"[0:a]{master_filter(dsp)},asplit=2[clean][w];[w]{warm_filter(dsp)}[warm]",
                    "-map", "[clean]", *mp3_out(cfg, pri_mount, a.stream_name, public=a.yp_public),
                    "-map", "[warm]", *mp3_out(cfg, warm_mount, f"{a.stream_name} · ламповый", public=a.yp_public)]
        else:
            enc += ["-re", "-i", "pipe:0", "-af", master_filter(dsp), *mp3_out(cfg, pri_mount, a.stream_name, public=a.yp_public)]
        cfg = cfg | {"mount": pri_mount, "mounts": mounts}
    else:
        enc += ["-i", "pipe:0", "-af", master_filter(dsp), "-c:a", "libmp3lame", "-b:a", "128k", "-y", str(a.to_file)]
    start = (datetime.fromisoformat(a.at.replace("Z", "+00:00")).timestamp() if a.at else now_ts())
    encoder = subprocess.Popen(enc, stdin=subprocess.PIPE)
    enlarge_pipe(encoder.stdin.fileno())
    # One sample timeline: frame f is anchor + f / RATE, anchor = where the first item is joined. Every item is
    # written from the cursor up to the next item's start (its own end when nothing overlaps), so rounding never
    # accumulates; with integer schedule times this is exactly the old round(dur * RATE) per item.
    written = 0.0
    dec = None
    t0 = off0 = None
    cursor, limit = 0, None
    carry = CarryAudio(asrun_writer)
    anchor_wall: float | None = None
    pipe_lead_s = PIPE_BYTES / (RATE * BPS)

    def frame(t: float) -> int:
        return int(round(((t - t0) - off0) * RATE))

    try:
        for it, off, nxt, day_date in lookahead_with_day(items_from_with_day(start, follow=a.icecast, fallback_tz=st_tz)):
            if t0 is None:
                t0, off0 = it["t"], off
                if a.seconds is not None:
                    limit = int(round(a.seconds * RATE))
            if limit is not None and cursor >= limit:
                break
            end = it["t"] + it["d"]
            ov = nxt is not None and nxt.get("x") and nxt["t"] < end  # the schedule overlaps the next item
            f_start, f_end = frame(it["t"]), frame(end)
            f_cut = frame(nxt["t"]) if ov else f_end
            if f_cut <= cursor:  # joined inside this item's overlap tail: the next item has already begun
                carry.clear("joined_after_overlap")
                continue
            if a.icecast:  # resync: if we fell behind the clock, skip into the item or past it
                lag = now_ts() - (t0 + off0 + cursor / RATE)
                if lag >= (f_cut - cursor) / RATE:
                    print(f"  behind the clock by {lag:.0f}s: skip {it['k']} {it['ref']}", file=sys.stderr)
                    cursor = f_cut
                    carry.clear("clock_skip")
                    continue
                if lag > 2:
                    cursor += int(round(lag * RATE))
                    carry.clear("clock_resync")
            off = off0 if cursor == 0 and it["t"] == t0 else max(0, cursor - f_start) / RATE  # first item: as joined
            f_dec = f_end
            if limit is not None and limit < f_end:  # --seconds ends inside this item: cut it there, no carry
                f_dec, f_cut, ov = limit, min(f_cut, limit), False
            if not ov:
                f_cut = f_dec
            item_cursor = cursor
            wall_start = now_ts() if a.icecast else None
            if a.icecast and anchor_wall is None:
                anchor_wall = wall_start
            dur = (f_dec - cursor) / RATE
            xin = float(it.get("xf", it.get("x", 0))) if carry and cursor == f_start else 0.0
            xout = (f_dec - f_cut) / RATE if ov else 0.0
            xf = float(nxt.get("xf", nxt["x"])) if ov else None
            try:  # a deploy replaced the catalog: pick it up (and the jingles) at the next item
                m = CATALOG.stat().st_mtime_ns
                if m != cat_mtime or not catalog_available:
                    updated = json.loads(CATALOG.read_text())
                    if not isinstance(updated, dict) or not isinstance(updated.get("videos"), dict):
                        raise ValueError("catalog videos mapping is missing")
                    catalog, cat_mtime, jingles, jlufs = (
                        updated, m, jingle_files(), jingle_audio()
                    )
                    catalog_available = True
                    print("  catalog reloaded", file=sys.stderr)
            except (OSError, ValueError) as e:
                catalog_available = False
                print(f"  catalog reload failed, music withheld: {e}", file=sys.stderr)
            overlap_replacements = carry.recheck(catalog, asrun_scope, catalog_available, dsp)
            rendered, src = render_item(it, catalog, asrun_scope, catalog_available)
            reference, reference_status = literary_of(rendered, catalog)
            song = title_of(rendered, catalog, reference, reference_status)
            xs = f" x{xin:.2f}/{xout:.2f}" if xin or xout else ""
            print(f"{datetime.fromtimestamp(it['t'], timezone.utc):%H:%M:%S} {rendered['k']:<6} +{off:.0f}s {dur:.0f}s{xs} "
                  f"{song[:80]}", file=sys.stderr)
            np = {"t": it["t"], "d": it["d"], "k": rendered["k"], "p": it.get("p"),
                  "ref": rendered["ref"], "title": song, "h": it["h"], "schedule_h": it["h"],
                  "scope": asrun_scope, **rendering_fields(it, rendered)}
            if overlap_replacements:
                np["overlap_replacements"] = overlap_replacements
            if reference_status is not None:
                np["literary_status"] = reference_status
                np["recording_title"] = Path(catalog["videos"][rendered["ref"]]["title"]).stem.replace("_", " ").strip()
            if reference is not None:
                np["literary"] = reference
            need = (f_cut - cursor) * BPS       # written now
            keep = (f_dec - f_cut) * BPS        # the tail: mixed into the next item's head
            dec = Decoder(decoder_cmd(rendered, off, dur, catalog, jingles, dsp, xin, xout, xf,
                                      jingle_lufs=jlufs, scope=asrun_scope, resolved_src=src))
            short = 0
            head = min(len(carry), need)
            # Announce the item only after the decoder supplies its first buffer.
            first = dec.read(head or min(CHUNK, need))
            if not first and need:
                rendered = {**rendered, "k": "lost", "ref": "silence", "replacement_reason": "decoder_failure"}
                song = title_of(rendered, catalog)
                for field in ("literary_status", "literary", "recording_title"):
                    np.pop(field, None)
                np.update({"k": "lost", "ref": "silence", "title": song, **rendering_fields(it, rendered)})
            write_nowplaying(np, extra_path=also_np)
            if cfg:
                push_metadata(cfg, song)
            if head:
                buf = first
                short += head - len(buf)
                encoder.stdin.write(mix(buf, carry.peek(head)))
                carry.consume(head)
            sent = head
            while sent < need:
                buf = first if not sent else dec.read(min(CHUNK, need - sent))
                if not buf:
                    break
                encoder.stdin.write(buf)
                sent += len(buf)
            if sent < need:  # decoder failed or ran short: keep the timeline with silence
                short += need - sent
                gap = b"\0" * CHUNK
                while sent < need:
                    n = min(CHUNK, need - sent)
                    encoder.stdin.write(gap[:n])
                    sent += n
            tail = dec.read(keep) if keep else b""
            short += keep - len(tail)
            dec.close()
            if short:
                print(f"  short by {short / BPS / RATE:.1f}s, padding", file=sys.stderr)
            if a.icecast and anchor_wall is not None and wall_start is not None:
                ts_start = round(max(anchor_wall + written, wall_start - pipe_lead_s), 4)
                ts_end = round(ts_start + (f_cut - item_cursor) / RATE, 6)
            else:
                ts_start = round(t0 + off0 + item_cursor / RATE, 4)
                ts_end = round(t0 + off0 + f_cut / RATE, 6)
            row = {
                "date": day_date,
                "kind": str(rendered["k"]),
                "mount_scope": asrun_scope,
                "ref": str(rendered["ref"]),
                **rendering_fields(it, rendered),
                "relaxed": list(it.get("relaxed") or []),
                "schedule_h": str(it.get("h") or ""),
                "scheduled_d": round(float(it["d"]), 4),
                "scheduled_t": round(float(it["t"]), 4),
                "short_play": bool(short > 0),
                "short_s": round(short / BPS / RATE, 4),
                "slot_index": int(it["i"]) if isinstance(it.get("i"), int) else -1,
                "ts_end": ts_end,
                "ts_start": ts_start,
            }
            carry.add(tail + b"\0" * (keep - len(tail)), row, it, rendered,
                      missing_tail_bytes=keep - len(tail))
            cursor = f_cut
            written += need / BPS / RATE
        if carry:  # preserve the timeline, including an exceptional overlap beyond the last body
            n = len(carry) if limit is None else min(len(carry), max(0, limit - cursor) * BPS)
            encoder.stdin.write(carry.peek(n))
            carry.consume(n)
            written += n / BPS / RATE
    except (BrokenPipeError, KeyboardInterrupt):
        pass
    finally:
        carry.clear("playout_stopped")
        if dec is not None and dec.p.poll() is None:
            dec.p.kill()
        try:
            encoder.stdin.close()
        except BrokenPipeError:
            pass
        encoder.wait()
        if asrun_writer is not None:
            asrun_writer.close()
    print(f"done: {written:.1f}s of audio", file=sys.stderr)


if __name__ == "__main__":
    main()
