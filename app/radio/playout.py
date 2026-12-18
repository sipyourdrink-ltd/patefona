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


GAP_S = 60          # schedule exhausted (scheduler behind): surface noise in steps of this, then look again
STALL_S = 15.0      # a decoder that produces nothing for this long is killed; the slot is padded


def items_from(at: float, follow: bool = False):
    """Yield (item, offset) from the item on air at `at`. The index is re-read before every day, so days the
    scheduler appends on the host are picked up without a restart. With follow=True (live) an exhausted
    schedule yields GAP_S of surface noise and looks again instead of ending the stream."""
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
            yield {"k": "lost", "ref": "schedule-gap", "t": t, "d": GAP_S, "h": ""}, 0.0
            t, first = t + GAP_S, False
            continue
        d = days[0]
        day = json.loads((SCHEDULE / f"{d['date']}.json").read_text())
        for it in day["items"]:
            if it["t"] + it["d"] <= t:
                continue
            off = max(0.0, t - it["t"]) if first else 0.0
            first = False
            yield it, off
        t = max(t, d["end"])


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
    """Apply optional per-program loudness contour (e.g. night -21 LUFS / -3.5 dBTP ceiling) without encoder restart."""
    over = (dsp.get("program_dsp") or {}).get(it.get("p") or "")
    return (dsp | over) if isinstance(over, dict) else dsp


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
    with oversampling, +0.4 dBTP without)."""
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


def music_src(ref: str, a: dict) -> Path | None:
    """Prefer offline declicked audio (restored/files/<id>.flac|.ogg) when present; fall back to catalog src."""
    for ext in ("flac", "ogg"):
        r = RADIO / "restored/files" / f"{ref}.{ext}"
        if r.is_file():
            return r
    src = RADIO / a["src"] if a.get("src") else None
    return src if src and src.is_file() else None


def decoder_cmd(it: dict, off: float, dur: float, catalog: dict, jingles: dict, dsp: dict | None = None,
                xin: float = 0.0, xout: float = 0.0, xf: float | None = None,
                jingle_lufs: dict | None = None) -> list[str]:
    """xin: crossfade in over the first xin s (a carry is mixed there); xout: the last xout s go to the carry,
    faded over xf (default xout). Both 0 = the de-click ramps of a plain join."""
    dsp = dsp_for_item(it, dsp or DSP_DEFAULTS)
    curve = dsp.get("curve", "qsin")
    xf = xout if xf is None else xf
    base = ["ffmpeg", "-v", "error", "-nostdin"]
    ds = f"{dur:.6f}" if xin or xout else f"{dur:.3f}"  # overlap items sit on 1/16 s: no 3-decimal shortfall
    out = ["-t", ds, "-f", PCM, "-ar", str(RATE), "-ac", str(CH), "pipe:1"]
    pad = f"apad=whole_dur={ds}"
    a = catalog["videos"].get(it["ref"]) if it["k"] == "music" else None
    src = music_src(it["ref"], a) if a else None
    if src is not None:
        start = float(a.get("cue_in") or 0.0) + off
        return base + ["-ss", f"{start:.3f}", "-i", str(src), "-af", music_filter(a, off, dur, dsp, xin, xout, xf)] + out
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
    if it["k"] == "music" and it["ref"] in catalog["videos"]:
        a = catalog["videos"][it["ref"]]
        if a.get("kids_display"):
            return str(a["kids_display"])[:240]
        if reference is not None or reference_status is not None:
            try:
                return literary.attributed_title(a, reference or {"kind": "unknown", "book_title_en": "Reference pending"})
            except ValueError as error:
                print(f"  literary title retained legacy attribution: {error}", file=sys.stderr)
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

    catalog = json.loads(CATALOG.read_text())
    cat_mtime = CATALOG.stat().st_mtime_ns
    jingles = jingle_files()
    jlufs = jingle_audio()
    dsp = dsp_settings()
    cfg = json.loads(SECRETS.read_text()) if a.icecast else None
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
    carry = b""  # PCM of the previous item's tail, starting at the cursor (scheduled overlap only)

    def frame(t: float) -> int:
        return int(round(((t - t0) - off0) * RATE))

    try:
        for it, off, nxt in lookahead(items_from(start, follow=a.icecast)):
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
                carry = b""
                continue
            if a.icecast:  # resync: if we fell behind the clock, skip into the item or past it
                lag = now_ts() - (t0 + off0 + cursor / RATE)
                if lag >= (f_cut - cursor) / RATE:
                    print(f"  behind the clock by {lag:.0f}s: skip {it['k']} {it['ref']}", file=sys.stderr)
                    cursor, carry = f_cut, b""
                    continue
                if lag > 2:
                    cursor, carry = cursor + int(round(lag * RATE)), b""
            off = off0 if cursor == 0 and it["t"] == t0 else max(0, cursor - f_start) / RATE  # first item: as joined
            f_dec = f_end
            if limit is not None and limit < f_end:  # --seconds ends inside this item: cut it there, no carry
                f_dec, f_cut, ov = limit, min(f_cut, limit), False
            if not ov:
                f_cut = f_dec
            dur = (f_dec - cursor) / RATE
            xin = float(it.get("xf", it.get("x", 0))) if carry and cursor == f_start else 0.0
            xout = (f_dec - f_cut) / RATE if ov else 0.0
            xf = float(nxt.get("xf", nxt["x"])) if ov else None
            try:  # a deploy replaced the catalog: pick it up (and the jingles) at the next item
                m = CATALOG.stat().st_mtime_ns
                if m != cat_mtime:
                    catalog, cat_mtime, jingles, jlufs = (
                        json.loads(CATALOG.read_text()), m, jingle_files(), jingle_audio()
                    )
                    print("  catalog reloaded", file=sys.stderr)
            except (OSError, ValueError) as e:
                print(f"  catalog reload failed, keeping the old one: {e}", file=sys.stderr)
            reference, reference_status = literary_of(it, catalog)
            song = title_of(it, catalog, reference, reference_status)
            xs = f" x{xin:.2f}/{xout:.2f}" if xin or xout else ""
            print(f"{datetime.fromtimestamp(it['t'], timezone.utc):%H:%M:%S} {it['k']:<6} +{off:.0f}s {dur:.0f}s{xs} "
                  f"{song[:80]}", file=sys.stderr)
            metadata = {"t": it["t"], "d": it["d"], "k": it["k"], "p": it.get("p"),
                        "ref": it["ref"], "title": song, "h": it["h"]}
            if reference_status is not None:
                metadata["literary_status"] = reference_status
                metadata["recording_title"] = Path(catalog["videos"][it["ref"]]["title"]).stem.replace("_", " ").strip()
            if reference is not None:
                metadata["literary"] = reference
            write_nowplaying(metadata, extra_path=also_np)
            if cfg:
                push_metadata(cfg, song)
            need = (f_cut - cursor) * BPS       # written now
            keep = (f_dec - f_cut) * BPS        # the tail: mixed into the next item's head
            dec = Decoder(decoder_cmd(it, off, dur, catalog, jingles, dsp, xin, xout, xf, jingle_lufs=jlufs))
            short = 0
            head = min(len(carry), need)
            if head:
                buf = dec.read(head)
                short += head - len(buf)
                encoder.stdin.write(mix(buf, carry[:head]))
            sent = head
            while sent < need:
                buf = dec.read(min(CHUNK, need - sent))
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
            # an overlap longer than this item's own body (never scheduled; rounding only) rides on into the next
            carry = mix(tail + b"\0" * (keep - len(tail)), carry[head:]) if keep or len(carry) > head else b""
            dec.close()
            if short:
                print(f"  short by {short / BPS / RATE:.1f}s, padding", file=sys.stderr)
            cursor = f_cut
            written += need / BPS / RATE
        if carry:  # the schedule ended inside an overlap: the tail still belongs to the timeline
            encoder.stdin.write(carry)
            written += len(carry) / BPS / RATE
    except (BrokenPipeError, KeyboardInterrupt):
        pass
    finally:
        if dec is not None and dec.p.poll() is None:
            dec.p.kill()
        try:
            encoder.stdin.close()
        except BrokenPipeError:
            pass
        encoder.wait()
    print(f"done: {written:.1f}s of audio", file=sys.stderr)


if __name__ == "__main__":
    main()
