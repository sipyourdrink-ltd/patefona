"""Measure every library file once: loudness, true peak, cue points, channel layout faults.

    python3 -I radio/analyze.py [--jobs 8] [--only ID...]    # writes radio/data/audio.json (cached by size+mtime)
    python3 -I radio/analyze.py --report                     # summary of what the playout will correct

One ffmpeg pass per file (EBU R128 scanner with true peak, silence detector, L/R and mid/side RMS,
energy above 7 kHz). Playout and `sources.py catalog` read the result:
- gain_db: static gain to the station loudness target (no per-track dynamic loudnorm, so no pumping)
- cue_in / cue_out: leading and trailing silence trimmed (bounded), so segues have no dead air; silences split
  only by a click (≤ MERGE_GAP_S) count as one. Recomputed from the cached silences on every run.
- layout: stereo | mono (side < -30 dB re mid: fold to mono, drops uncorrelated noise) |
          antiphase (side louder than mid: one channel inverted, mono speakers would cancel it) |
          one_channel (one side >= 20 dB quieter: use the live channel) | wide (hard-panned early stereo)
Files under radio/library are untrusted data: they are only ever passed to ffmpeg/ffprobe as arguments.
"""
from __future__ import annotations

import argparse
import array
import json
import math
import re
import statistics
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

RADIO = Path(__file__).resolve().parent
FETCHED = RADIO / "data/fetched.json"
OUT = RADIO / "data/audio.json"
JINGLES_OUT = RADIO / "data/jingles-audio.json"
VERSION = 2                      # bump when the measurement changes: invalidates the cache

SILENCE_DB = -50                 # absolute floor; 78 rpm groove noise sits above it and is kept
SILENCE_MIN_S = 0.4
MAX_CUE_IN_S = 12.0              # never trim more than this from the head ...
MAX_CUE_OUT_S = 180.0            # ... or from the tail (some archival transfers have 45-80 s of dead wax)
TAIL_KEEP_S = 0.6                # keep a little room after the last sound for the natural decay
MERGE_GAP_S = 0.1                # a click between two silences is still dead air: 16-18 ms blips left 1.4 s of
                                 # silence after cue_in on air (Goldberg Aria, 2026-11-29); notes outlast this
END_SIL_MIN_S = 2.0              # >= 2 s of dead wax before a final stylus-lift clunk still counts as trailing silence
END_NOISE_MAX_S = 4.0            # ... when the stylus-lift / locked-groove noise at EOF is at most this long
OUTRO_WINDOW_S = 25.0            # tail-only decode window for fade_start + outro_type
OUTRO_SR = 22050
OUTRO_HOP = int(0.05 * OUTRO_SR) # 50 ms hops

_num = r"(-?(?:\d+(?:\.\d*)?|inf|nan))"


def ffprobe(path: Path) -> dict:
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a:0",
                          "-show_entries", "stream=channels,sample_rate,codec_name:format=duration",
                          "-of", "json", str(path)], capture_output=True, text=True, errors="replace", timeout=60)
    j = json.loads(out.stdout or "{}")
    st = (j.get("streams") or [{}])[0]
    return {"ch": int(st.get("channels") or 0), "sr": int(st.get("sample_rate") or 0),
            "codec": st.get("codec_name"), "dur": float((j.get("format") or {}).get("duration") or 0)}


def _f(s: str) -> float | None:
    try:
        v = float(s)
    except ValueError:
        return None
    return None if math.isnan(v) else v


def measure(path: Path, ch: int) -> dict:
    """Run the single analysis pass and parse ffmpeg's log."""
    up = "pan=stereo|c0=c0|c1=c0," if ch == 1 else ""
    # framelog=verbose (not quiet): the radio image's ffmpeg 5.1 knows only info|verbose; at the default info
    # log level verbose frame lines are not printed either, so both versions parse the same Summary
    g = (f"[0:a]aresample=48000,{up}asplit=2[m][h];"
         f"[m]ebur128=peak=true:framelog=verbose,silencedetect=n={SILENCE_DB}dB:d={SILENCE_MIN_S},"
         "astats@lr=measure_perchannel=RMS_level+Peak_level:measure_overall=none,"
         "pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0-0.5*c1,"
         "astats@ms=measure_perchannel=RMS_level:measure_overall=none[o1];"
         "[h]highpass=f=7000:p=2,highpass=f=7000,astats@hf=measure_perchannel=none:measure_overall=RMS_level[o2]")
    p = subprocess.run(["ffmpeg", "-hide_banner", "-nostdin", "-nostats", "-i", str(path), "-filter_complex", g,
                        "-map", "[o1]", "-f", "null", "-", "-map", "[o2]", "-f", "null", "-"],
                       capture_output=True, text=True, errors="replace", timeout=1800)
    log = p.stderr
    r: dict = {}
    summ = log[log.rfind("Summary:"):] if "Summary:" in log else ""
    for key, pat in (("I", rf"I:\s+{_num} LUFS"), ("LRA", rf"LRA:\s+{_num} LU"), ("TP", rf"Peak:\s+{_num} dBFS")):
        m = re.search(pat, summ)
        r[key] = _f(m.group(1)) if m else None
    per: dict = {}
    for name in ("lr", "ms"):
        vals, cur = {}, None
        for line in log.splitlines():
            if f"[astats@{name} " not in line:
                continue
            m = re.search(r"Channel: (\d+)", line)
            if m:
                cur = int(m.group(1))
                continue
            m = re.search(rf"(RMS level|Peak level) dB: {_num}", line)
            if m and cur is not None:
                vals[(cur, m.group(1))] = _f(m.group(2))
        per[name] = vals
    hf = re.findall(rf"\[astats@hf [^]]*\] RMS level dB: {_num}", log)
    sil = [(_f(a), None) for a in re.findall(rf"silence_start: {_num}", log)]
    ends = [_f(a) for a in re.findall(rf"silence_end: {_num}", log)]
    sil = [(s, ends[i] if i < len(ends) else None) for i, (s, _) in enumerate(sil)]
    r["rms_l"], r["rms_r"] = per["lr"].get((1, "RMS level")), per["lr"].get((2, "RMS level"))
    r["rms_mid"], r["rms_side"] = per["ms"].get((1, "RMS level")), per["ms"].get((2, "RMS level"))
    r["rms_hf"] = _f(hf[-1]) if hf else None
    r["silences"] = [[round(s, 3), None if e is None else round(e, 3)] for s, e in sil if s is not None]
    r["ok"] = p.returncode == 0 and r["I"] is not None
    if not r["ok"]:
        r["error"] = log.strip().splitlines()[-1][:300] if log.strip() else f"ffmpeg exit {p.returncode}"
    return r


def merge_silences(silences: list) -> list:
    """Join silences separated by less than MERGE_GAP_S of sound (a click, a needle tick)."""
    out: list = []
    for s, e in sorted(([s, e] for s, e in silences if s is not None), key=lambda x: x[0]):
        if out and out[-1][1] is not None and s - out[-1][1] <= MERGE_GAP_S:
            out[-1][1] = e if e is None else max(e, out[-1][1])
        else:
            out.append([s, e])
    return out


def cues(silences: list, dur: float) -> tuple[float, float]:
    cue_in, cue_out = 0.0, dur
    merged = merge_silences(silences)
    for i, (s, e) in enumerate(merged):
        if s <= 0.05 and e is not None:            # silence from the very start
            cue_in = min(max(0.0, e - 0.05), MAX_CUE_IN_S)
        end_ok = e is None or e >= dur - 0.05
        if not end_ok and dur > 15.0 and (e - s) >= END_SIL_MIN_S and (dur - e) <= END_NOISE_MAX_S:
            # 78 rpm tonearm lift / eccentric run-out clunk right before EOF after >= 2 s of dead wax
            later_sil = sum(((dur if e2 is None else e2) - s2) for s2, e2 in merged[i + 1:])
            if (dur - e) - later_sil <= END_NOISE_MAX_S:
                end_ok = True
        if end_ok:                                 # silence running to the end (or up to a stylus-lift click)
            cue_out = min(cue_out, max(dur - MAX_CUE_OUT_S, min(dur, s + TAIL_KEEP_S)))
    if cue_out - cue_in < 0.5 * dur:               # mostly "silent": quiet piece, trust the whole file
        return 0.0, dur
    return round(cue_in, 2), round(cue_out, 2)


def classify_outro_envelope(air_mom: list[float], zcr: list[float], crest: list[float],
                            cue_in: float, cue_out: float, tail_start: float, is_live: bool = False) -> dict:
    """Pure envelope classifier -> {"fade_start": file_ts, "outro_type": cold|short_fade|long_fade|applause_or_tail}.
    air_mom is 50 ms hops of 400 ms smoothed 80-6000 Hz loudness on the -17 LUFS station bus."""
    if not air_mom:
        return {"fade_start": round(cue_out, 2), "outro_type": "short_fade"}
    # 1. Trim residual sub-room-floor tail (< -42 LUFS on air) only for measuring active musical decay
    ae = len(air_mom)
    while ae > 10 and air_mom[ae - 1] < -45.0:
        ae -= 1
    # 2. fade_start: where the tail drops permanently below -29 LUFS on air (12 LU under -17 LUFS target)
    k_fade = 0
    for val in reversed(air_mom):
        if val < -29.0:
            k_fade += 1
        else:
            break
    fade_tail_s = min(cue_out - cue_in, k_fade * 0.05)
    fade_start = max(cue_in, round(cue_out - fade_tail_s, 2))
    # 3. Active decay time from final-5s peak (-6 dB) to ae
    last5 = air_mom[max(0, ae - 100):ae]
    pk5 = max(last5) if last5 else -17.0
    last_loud = 0
    for idx in range(max(0, ae - 160), ae):
        if air_mom[idx] >= pk5 - 6.0:
            last_loud = idx
    decay_active = (ae - 1 - last_loud) * 0.05
    # 4. Linear regression slope over [ae - 4.5 s .. ae - 0.2 s]
    ws = max(0, ae - 90)
    we = max(ws + 10, ae - 4)
    sy = air_mom[ws:we]
    if len(sy) >= 20:
        xs = [i * 0.05 for i in range(len(sy))]
        mx, my = sum(xs) / len(xs), sum(sy) / len(sy)
        den = sum((x - mx) ** 2 for x in xs) or 1e-9
        slope = sum((x - mx) * (y - my) for x, y in zip(xs, sy)) / den
        ss_tot = sum((y - my) ** 2 for y in sy) or 1e-9
        r2 = 1.0 - sum((y - (my + slope * (x - mx))) ** 2 for x, y in zip(xs, sy)) / ss_tot
        drop = max(sy[:15]) - min(sy[-10:])
    else:
        slope, r2, drop = 0.0, 0.0, 0.0
    tz = statistics.median(zcr[max(0, ae - 60):ae]) if zcr and ae > 10 else 0.0
    tc = statistics.median(crest[max(0, ae - 60):ae]) if crest and ae > 10 else 12.0
    if (tz > 0.16 and tc < 10.5 and decay_active > 1.8 and r2 < 0.72) or (is_live and decay_active > 1.8):
        ot = "applause_or_tail"
    elif decay_active <= 0.60 and fade_tail_s <= 1.2:
        ot = "cold"
    elif (slope <= -2.0 and r2 >= 0.70 and drop >= 9.0) or decay_active >= 3.5 or fade_tail_s >= 4.0:
        ot = "long_fade"
    else:
        ot = "short_fade"
    return {"fade_start": fade_start, "outro_type": ot}


def outro_scan(path: Path, cue_in: float, cue_out: float, lufs: float | None) -> dict:
    """Decode only the last OUTRO_WINDOW_S up to cue_out (80-6000 Hz, shellac-hiss immune) -> fade_start + outro_type."""
    span = max(0.5, cue_out - cue_in)
    tail_len = min(OUTRO_WINDOW_S, span)
    t_start = max(0.0, cue_out - tail_len)
    cmd = ["ffmpeg", "-v", "error", "-nostdin", "-ss", f"{t_start:.3f}", "-t", f"{tail_len:.3f}", "-i", str(path),
           "-af", f"aresample={OUTRO_SR},highpass=f=80,lowpass=f=6000", "-ac", "1", "-f", "f32le", "pipe:1"]
    p = subprocess.run(cmd, capture_output=True, timeout=120)
    s = array.array("f", p.stdout)
    nh = len(s) // OUTRO_HOP
    if nh < 4:
        return {"fade_start": round(cue_out, 2), "outro_type": "short_fade"}
    rms, zcr, crest = [], [], []
    for i in range(nh):
        seg = s[i * OUTRO_HOP:(i + 1) * OUTRO_HOP]
        ms = sum(x * x for x in seg) / OUTRO_HOP
        pk = max((abs(x) for x in seg), default=1e-9)
        rms.append(10 * math.log10(max(ms, 1e-12)))
        crest.append(20 * math.log10(max(pk, 1e-9)) - 10 * math.log10(max(ms, 1e-12)))
        zcr.append(sum(1 for a, b in zip(seg, seg[1:]) if (a >= 0) != (b >= 0)) / OUTRO_HOP)
    mom = []
    for i in range(len(rms)):
        w = rms[max(0, i - 7):i + 1]
        mom.append(10 * math.log10(max(sum(10 ** (x / 10) for x in w) / len(w), 1e-12)))
    ref_lufs = float(lufs) if lufs is not None and float(lufs) > -70 else -17.0
    gain = max(-15.0, min(15.0, -17.0 - ref_lufs))
    air = [x + gain for x in mom]
    is_live = any(w in path.name.lower() for w in ("live", "concert", "applause"))
    return classify_outro_envelope(air, zcr, crest, cue_in, cue_out, t_start, is_live)


def layout(r: dict, ch: int) -> str:
    if ch == 1:
        return "mono"
    l, rr, mid, side = r.get("rms_l"), r.get("rms_r"), r.get("rms_mid"), r.get("rms_side")
    if None in (l, rr, mid, side):
        return "stereo"
    if abs(l - rr) >= 20:
        return "one_channel_l" if l > rr else "one_channel_r"
    if side - mid > 1.0:
        return "antiphase"
    if side - mid < -30:
        return "mono"
    if side - mid > -3.0:
        return "wide"
    return "stereo"


def analyse(path: Path) -> dict:
    info = ffprobe(path)
    r = measure(path, info["ch"]) if info["dur"] > 0 else {"ok": False, "error": "no duration"}
    st = path.stat()
    out = {"v": VERSION, "size": st.st_size, "mtime": st.st_mtime_ns, **info, **r}
    if r.get("ok"):
        out["cue_in"], out["cue_out"] = cues(r["silences"], info["dur"])
        out["layout"] = layout(r, info["ch"])
        out.update(outro_scan(path, out["cue_in"], out["cue_out"], r.get("I")))
    return out


def gain_db(a: dict, target: float, max_boost: float = 15.0, max_cut: float = 15.0) -> float:
    """Static gain to the target; mono-folded files lose ~3 dB of side energy, which the scanner already saw."""
    if not a or not a.get("ok") or a.get("I") is None or a["I"] < -70:
        return 0.0
    return round(max(-max_cut, min(max_boost, target - a["I"])), 2)


def load(out: Path = OUT) -> dict:
    return json.loads(out.read_text()) if out.exists() else {}


def scan_jingles(station_path: Path, out: Path = JINGLES_OUT, jobs: int = 8) -> dict:
    """Measure LUFS + true peak of station voice jingles into radio/data/jingles-audio.json (never touches app/site)."""
    st = json.loads(station_path.read_text())
    jpath = (station_path.parent / st.get("jingles", "")).resolve()
    manifest = json.loads(jpath.read_text()).get("jingles", []) if jpath.is_file() else []
    cache = load(out)
    todo = []
    for j in manifest:
        f = None
        for base in (jpath.parent.parent, jpath.parent):
            cand = base / j.get("file", "")
            if j.get("file") and cand.is_file():
                f = cand
                break
        if f is None:
            continue
        stat = f.stat()
        c = cache.get(j["id"])
        if c and c.get("ok") and c.get("size") == stat.st_size and c.get("mtime") == stat.st_mtime_ns:
            continue
        todo.append((j["id"], f, stat))

    def one(item):
        jid, f, stat = item
        info = ffprobe(f)
        r = measure(f, info["ch"] or 2)
        return jid, {"ok": r.get("ok", False), "lufs": r.get("I"), "tp": r.get("TP"),
                     "dur": info.get("dur"), "size": stat.st_size, "mtime": stat.st_mtime_ns}

    if todo:
        with ThreadPoolExecutor(max_workers=jobs) as ex:
            for jid, res in ex.map(one, todo):
                cache[jid] = res
    out.write_text(json.dumps(cache, ensure_ascii=False, sort_keys=True, indent=1) + "\n")
    print(f"jingles: {len(cache)} cached ({len(todo)} newly measured) -> {out}", file=sys.stderr)
    return cache


def main(argv=None) -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--jobs", type=int, default=8)
    ap.add_argument("--only", nargs="*")
    ap.add_argument("--report", action="store_true")
    ap.add_argument("--outro-backfill", action="store_true", help="fast tail-only scan for cached entries lacking outro_type")
    ap.add_argument("--jingles", action="store_true", help="measure jingles into radio/data/jingles-audio.json")
    # Host-resident archival 78 RPM libraries: analyse there, against their own index and cache
    ap.add_argument("--root", type=Path, default=RADIO, help="dir the fetched paths are relative to")
    ap.add_argument("--fetched", type=Path, default=FETCHED, help="{id: {path, ...}} to measure")
    ap.add_argument("--out", type=Path, default=OUT, help="result cache (keyed by path)")
    a = ap.parse_args(argv)
    if a.jingles:
        scan_jingles(RADIO / "station.json", JINGLES_OUT, a.jobs)
        return
    fetched = json.loads(a.fetched.read_text()) if a.fetched.exists() else {}
    out = a.out
    cache = load(out)
    if a.report:
        report(cache, fetched)
        return
    if not a.outro_backfill:
        todo = []
        for cid, f in fetched.items():
            if a.only and cid not in a.only:
                continue
            if not f.get("path"):
                continue
            p = a.root / f["path"]
            if not p.is_file():
                continue
            c = cache.get(f["path"])
            st = p.stat()
            if c and c.get("ok") and c.get("v") == VERSION and c.get("size") == st.st_size and c.get("mtime") == st.st_mtime_ns:
                continue
            todo.append((f["path"], p))
        print(f"analyse {len(todo)} files ({len(cache)} cached)", file=sys.stderr)
        done = 0

        def safe(t):  # one odd file must not stop the batch; a failed entry has no size, so it is retried next run
            try:
                return analyse(t[1])
            except Exception as e:  # noqa: BLE001
                return {"v": VERSION, "ok": False, "error": repr(e)[:300]}

        with ThreadPoolExecutor(max_workers=a.jobs) as ex:
            for rel, res in zip([t[0] for t in todo], ex.map(safe, todo)):
                cache[rel] = res
                done += 1
                if done % 25 == 0 or done == len(todo):
                    out.write_text(json.dumps(cache, ensure_ascii=False, sort_keys=True) + "\n")
                    print(f"  {done}/{len(todo)}", file=sys.stderr)
    # cue points are a pure function of the stored silences: a change to cues() applies without re-measuring
    recued = 0
    for res in cache.values():
        if res.get("ok") and res.get("silences") is not None and res.get("dur"):
            cue = cues(res["silences"], res["dur"])
            if cue != (res.get("cue_in"), res.get("cue_out")):
                res["cue_in"], res["cue_out"] = cue
                res.pop("outro_type", None)  # cue_out moved: rescan tail
                recued += 1
    if recued:
        print(f"cue points recomputed for {recued} cached files", file=sys.stderr)
    # fast tail-only outro scan for any cached entry missing outro_type / fade_start
    outro_todo = []
    for rel, res in cache.items():
        if res.get("ok") and (res.get("outro_type") is None or res.get("fade_start") is None):
            p = a.root / rel
            if p.is_file():
                outro_todo.append((rel, p, res["cue_in"], res["cue_out"], res.get("I")))
    if outro_todo:
        print(f"outro tail-scan {len(outro_todo)} files", file=sys.stderr)
        done_o = 0

        def safe_outro(item):
            rel, p, ci, co, lufs = item
            try:
                return rel, outro_scan(p, ci, co, lufs)
            except Exception:  # noqa: BLE001
                return rel, {"fade_start": round(co, 2), "outro_type": "short_fade"}

        with ThreadPoolExecutor(max_workers=a.jobs) as ex:
            for rel, ores in ex.map(safe_outro, outro_todo):
                cache[rel].update(ores)
                done_o += 1
                if done_o % 200 == 0 or done_o == len(outro_todo):
                    print(f"  outro {done_o}/{len(outro_todo)}", file=sys.stderr)
    out.write_text(json.dumps(cache, ensure_ascii=False, sort_keys=True) + "\n")
    if fetched:
        report(cache, fetched)


def report(cache: dict, fetched: dict) -> None:
    rows = [cache[f["path"]] for f in fetched.values() if f.get("path") in cache]
    ok = [r for r in rows if r.get("ok")]
    lay: dict = {}
    for r in ok:
        lay[r["layout"]] = lay.get(r["layout"], 0) + 1
    trimmed = [r for r in ok if r["cue_in"] > 0.5 or r["dur"] - r["cue_out"] > 1.0]
    dead = sum(r["cue_in"] + (r["dur"] - r["cue_out"]) for r in ok)
    lufs = sorted(r["I"] for r in ok)
    print(f"files {len(rows)} ok {len(ok)} failed {len(rows) - len(ok)}")
    print(f"layout {dict(sorted(lay.items()))}")
    if lufs:
        q = lambda x: lufs[min(len(lufs) - 1, int(x * len(lufs)))]  # noqa: E731
        print(f"loudness LUFS p5 {q(.05):.1f} p50 {q(.5):.1f} p95 {q(.95):.1f} (spread {q(.95) - q(.05):.1f} LU)")
        print(f"true peak > -1 dBTP after gain to -18: {sum(1 for r in ok if r['TP'] is not None and r['TP'] + (-18 - r['I']) > -1)}")
    print(f"trimmed {len(trimmed)} files, dead air removed {dead / 60:.1f} min")


if __name__ == "__main__":
    main()
