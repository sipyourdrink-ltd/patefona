#!/usr/bin/env python3
"""Click detection, click-density ranking and offline declick for the Patefona library.

Needs numpy (stdlib + ffmpeg otherwise). Run with a venv python:
    ~/.cache/patefona-restore/venv/bin/python -I app/radio/restore.py <command>

Commands (all outputs go to app/radio/restored/ or the work dir; library/ and catalog are read-only):
    validate     synthetic validation of the detector (recall / false clicks per minute)
    rank         clicks/min for every catalog file (multi-process) -> restored/clicks.json
    bench        compare repair options on the worst files -> restored/bench.json
    ab           20 s A/B mp3 excerpts -> restored/ab/
    apply        full-file repair of the policy set -> restored/files/, restored/restore.json

Detector (AR-residual impulse detector, ``detect``): per channel, order-32 LPC per 23 ms block
(autocorrelation, Hann 46 ms), residual e = A(z)x. Robust local scale = median|e| over 1024 samples,
max over +-2 segments (a musical onset raises the neighbours, a click does not). A sample is a click
candidate when |e| > K * scale (K=6); candidates closer than 1.5 ms fuse into a burst; bursts longer than
6 ms are music, not clicks; a burst counts only if its peak ratio >= 20 (MIN_PEAK). Scale = 90th
percentile of |e| / 1.645 over 2048 samples (robust to heavy-tailed music residual). Channels are merged
(events within 2 ms). Edges of the decoded span (23 ms) are ignored. Parameters were calibrated on
archival shellac transfers and checked by ``validate``.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

RADIO = Path(os.environ.get("PATEFONA_RADIO") or Path(__file__).resolve().parent)
def src_path(v: dict) -> Path:
    return RADIO / v["src"]

OUT = Path(os.environ.get("PATEFONA_RESTORE_OUT") or (RADIO / "restored"))
WORK = Path(os.environ.get("PATEFONA_RESTORE_WORK") or (Path.home() / ".cache" / "patefona-restore" / "work"))
SR = 44100

# detector defaults (calibrated by `validate`)
ORDER = 32
SCALE_Q = 90.0
SCALE_WIN = 8
MIN_PEAK = 20.0
HOP = 1024
SEG = 256
K_DEFAULT = 6.0
MAX_BURST_MS = 6.0
FUSE_MS = 1.5


# ----------------------------------------------------------------------------- I/O

def decode(path, start=0.0, dur=None, sr=SR):
    """ffmpeg -> float32 array (n, ch) at sr."""
    cmd = ["ffmpeg", "-v", "error", "-nostdin"]
    if start:
        cmd += ["-ss", str(start)]
    if dur:
        cmd += ["-t", str(dur)]
    cmd += ["-i", str(path), "-vn", "-ar", str(sr), "-f", "f32le", "-acodec", "pcm_f32le", "-"]
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    n_ch = channels(path)
    x = np.frombuffer(raw, dtype="<f4")
    x = x[: len(x) // n_ch * n_ch].reshape(-1, n_ch)
    return x


def channels(path):
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=channels",
         "-of", "csv=p=0", str(path)], capture_output=True, text=True).stdout.strip()
    return int(out.split(",")[0]) if out else 1


def write_wav(path, x, sr=SR):
    p = subprocess.Popen(
        ["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(sr), "-ac", str(x.shape[1]),
         "-i", "-", "-c:a", "pcm_f32le", str(path)], stdin=subprocess.PIPE)
    p.communicate(np.ascontiguousarray(x, dtype="<f4").tobytes())
    if p.returncode:
        raise RuntimeError("ffmpeg write failed")


# ----------------------------------------------------------------------------- detector

def _lpc_batch(frames, p):
    """Batch Levinson-Durbin. frames (F, N) already windowed -> a (F, p+1), a[:,0] = 1."""
    f = frames.shape[0]
    r = np.empty((f, p + 1))
    r[:, 0] = np.einsum("fn,fn->f", frames, frames) * (1 + 1e-7) + 1e-15
    for k in range(1, p + 1):
        r[:, k] = np.einsum("fn,fn->f", frames[:, :-k], frames[:, k:])
    a = np.zeros((f, p + 1))
    a[:, 0] = 1.0
    err = r[:, 0].copy()
    for i in range(1, p + 1):
        acc = r[:, i] + (a[:, 1:i] * r[:, i - 1:0:-1]).sum(axis=1) if i > 1 else r[:, 1].copy()
        k = -acc / err
        prev = a[:, 1:i].copy()
        a[:, 1:i] = prev + k[:, None] * prev[:, ::-1]
        a[:, i] = k
        err = err * (1 - k * k)
        err = np.maximum(err, 1e-30)
    return a


def ar_residual(x, order=ORDER, hop=HOP):
    """Mono float array -> prediction residual (same length)."""
    n = len(x)
    nb = (n + hop - 1) // hop
    pad = hop // 2
    xp = np.concatenate([np.zeros(pad + order), x.astype(np.float64), np.zeros(nb * hop - n + pad + hop)])
    base = pad + order  # index of x[0] in xp
    sw = np.lib.stride_tricks.sliding_window_view
    frames = np.ascontiguousarray(sw(xp[base - pad: base - pad + (nb - 1) * hop + 2 * hop], 2 * hop)[::hop])
    frames *= np.hanning(2 * hop)
    a = _lpc_batch(frames, order)
    seg = np.ascontiguousarray(sw(xp[base - order: base - order + (nb - 1) * hop + hop + order], hop + order)[::hop])
    w = sw(seg, order + 1, axis=1)
    return np.einsum("bho,bo->bh", w, a[:, ::-1], optimize=True).reshape(-1)[:n]


def local_scale(e, seg=SEG, win=SCALE_WIN, q=SCALE_Q):
    """Robust local residual scale per `seg`-sample segment: median|e| over win*seg window,
    max over +-2 segments."""
    n = len(e)
    ns = (n + seg - 1) // seg
    ab = np.abs(np.concatenate([e, np.zeros(ns * seg - n)])).astype(np.float32)
    padn = (win - 1) * seg // 2
    abp = np.concatenate([np.full(padn, ab[:seg].mean(), np.float32), ab, np.full(padn + seg, ab[-seg:].mean(), np.float32)])
    w = np.ascontiguousarray(np.lib.stride_tricks.sliding_window_view(abp, win * seg)[::seg][:ns])
    z = {50.0: 0.6745, 90.0: 1.6449, 95.0: 1.9600, 99.0: 2.5758}[q]
    if q == 90.0 and win * seg == 2048:
        part = np.partition(w, (1842, 1843), axis=1)
        m = (0.7 * part[:, 1842] + 0.3 * part[:, 1843]) / z
    else:
        m = (np.median(w, axis=1) if q == 50.0 else np.percentile(w, q, axis=1)) / z
    mp = np.concatenate([m[:2][::-1], m, m[-2:][::-1]])
    s = np.maximum.reduce([mp[0:ns], mp[1:ns + 1], mp[2:ns + 2], mp[3:ns + 3], mp[4:ns + 4]])
    return s


def ratio_channel(x, order=ORDER, floor=3e-5, q=SCALE_Q, win=SCALE_WIN):
    """|residual| / robust local scale, one value per sample (float32). The expensive step."""
    if len(x) < 4 * HOP:
        return np.zeros(len(x), np.float32)
    e = ar_residual(x, order)
    s = np.maximum(local_scale(e, win=win, q=q), floor)
    r = (np.abs(e) / np.repeat(s, SEG)[: len(e)]).astype(np.float32)
    r[:HOP] = 0  # analysis edges: abrupt start/end of the decoded span is not a click
    r[-HOP:] = 0
    return r


def events_from_ratio(r, sr=SR, k=K_DEFAULT, min_peak=None, min_samples=1, max_burst_ms=MAX_BURST_MS,
                      fuse_ms=FUSE_MS):
    """Threshold step. A burst = samples with r > k fused within fuse_ms.
    Keep it when its length <= max_burst_ms, peak >= min_peak (default k) and it has >= min_samples
    samples above k. -> list of (start, end, peak, n_above)."""
    cand = np.flatnonzero(r > k)
    if len(cand) == 0:
        return []
    fuse = int(fuse_ms * sr / 1000)
    brk = np.flatnonzero(np.diff(cand) > fuse)
    starts = np.concatenate([[0], brk + 1])
    ends = np.concatenate([brk, [len(cand) - 1]])
    out = []
    maxlen = int(max_burst_ms * sr / 1000)
    mp = MIN_PEAK if min_peak is None else min_peak
    for a, b in zip(starts, ends):
        s0, s1 = cand[a], cand[b]
        if s1 - s0 > maxlen or b - a + 1 < min_samples:
            continue
        pk = float(r[s0:s1 + 1].max())
        if pk >= mp:
            out.append((int(s0), int(s1), pk, int(b - a + 1)))
    return out


def merge_channels(ev, sr=SR):
    ev = sorted(ev)
    merged = []
    tol = int(0.002 * sr)
    for e in ev:
        if merged and e[0] <= merged[-1][1] + tol:
            m = merged[-1]
            merged[-1] = (m[0], max(m[1], e[1]), max(m[2], e[2]), m[3] + e[3])
        else:
            merged.append(e)
    return merged


def detect(x, sr=SR, order=ORDER, **kw):
    """x (n, ch). -> sorted list of (start, end, peak, n_above) events, channels merged."""
    ev = []
    for c in range(x.shape[1]):
        ev += events_from_ratio(ratio_channel(x[:, c], order), sr, **kw)
    return merge_channels(ev, sr)



def analyse_file(path, k=K_DEFAULT, start=0.0, dur=None):
    """-> dict(clicks, minutes, cpm, ...). Whole file by default."""
    t0 = time.time()
    x = decode(path, start, dur)
    ev = detect(x, k=k)
    mins = len(x) / SR / 60
    # time-varying density: clicks in each 30 s window -> worst 30 s window (clicks/min)
    pos = np.array([e[0] for e in ev]) / SR
    win = 30.0
    worst = 0.0
    worst_at = 0.0
    if len(pos):
        bins = np.arange(0, len(x) / SR + win, win)
        h, _ = np.histogram(pos, bins)
        worst = float(h.max() * 60 / win)
        worst_at = float(bins[int(h.argmax())] + start)
    return {"clicks": len(ev), "minutes": round(mins, 3), "cpm": round(len(ev) / mins, 2) if mins else 0.0,
            "cpm_peak30": round(worst, 1), "events": ev, "sec": round(time.time() - t0, 2)}


# ----------------------------------------------------------------------------- synthetic validation

def make_clicks(n, rate_per_min, sr, rng, ref, gmin=-24.0, gmax=12.0):
    """Synthesise clicks at random positions. Returns (click_signal (n,), truth list of
    (start, end, g_db)). Peak amplitude is g_db above the local music RMS (+-25 ms) of `ref`."""
    n_clicks = int(round(rate_per_min * n / sr / 60))
    pos = np.sort(rng.integers(int(0.5 * sr), n - int(0.5 * sr), n_clicks))
    # keep >= 40 ms apart so each click is a separate ground-truth event
    keep = [pos[0]] if len(pos) else []
    for p in pos[1:]:
        if p - keep[-1] > int(0.04 * sr):
            keep.append(p)
    sig = np.zeros(n)
    truth = []
    w = int(0.025 * sr)
    for p in keep:
        kind = rng.random()
        if kind < 0.8:       # tick: broadband, 0.05-0.6 ms decay
            tau = rng.uniform(2, 25)
            ln = int(6 * tau)
        else:                 # pop: slower, 1-3 ms, partly low-frequency
            tau = rng.uniform(25, 80)
            ln = int(4 * tau)
        t = np.arange(ln)
        env = np.exp(-t / tau)
        sh = rng.standard_normal(ln)
        if kind >= 0.8:
            sh = np.convolve(sh, np.ones(8) / 8, mode="same")
        c = env * sh
        c /= max(1e-9, np.abs(c).max())
        loc = ref[max(0, p - w): p + w]
        rms = float(np.sqrt(np.mean(loc ** 2))) + 1e-4
        g = rng.uniform(gmin, gmax)
        amp = rms * 10 ** (g / 20)
        sig[p:p + ln] += amp * c
        truth.append((int(p), int(p + ln), float(g)))
    return sig, truth


def match(events, truth, sr=SR, tol_ms=3.0):
    tol = int(tol_ms * sr / 1000)
    ev_s = np.array([e[0] for e in events]) if events else np.array([])
    ev_e = np.array([e[1] for e in events]) if events else np.array([])
    hit = []
    used = np.zeros(len(events), bool)
    for (s0, s1, g) in truth:
        if len(events):
            ok = np.flatnonzero((ev_s <= s1 + tol) & (ev_e >= s0 - tol))
        else:
            ok = []
        hit.append(len(ok) > 0)
        used[ok] = True
    return np.array(hit, bool), int((~used).sum())


def pick_clean():
    """Negatives / bases: modern clean recordings (studio piano, orchestra, chamber, voice).
    Returns list of (id, label)."""
    return [
        # (id, label) filled in by `validate` from the catalog via credit/title heuristics
    ]


def cmd_validate(args):
    import random
    OUT.mkdir(exist_ok=True)
    cat = json.load(open(RADIO / "data" / "catalog.json"))["videos"]
    audio = json.load(open(RADIO / "data" / "audio.json"))
    cleans = clean_candidates(cat, audio)
    print("clean negatives:", len(cleans), "files", sum(c["dur"] for c in cleans) / 60, "min")
    ks = [float(v) for v in args.k.split(",")]
    # ---- false clicks per minute on clean negatives (60 s from the middle of each)
    fp = {k: [] for k in ks}
    tot_min = 0.0
    for c in cleans:
        d = min(60.0, c["dur"] - 10)
        x = decode(src_path(c), start=max(0, (c["dur"] - d) / 2), dur=d)
        tot_min += len(x) / SR / 60
        for k in ks:
            fp[k].append(len(detect(x, k=k)))
    print("false clicks/min on clean negatives:")
    res = {"negatives": [{"id": c["id"], "title": c["title"][:50], "dur": c["dur"]} for c in cleans],
           "neg_minutes": round(tot_min, 1), "fp_per_min": {}, "synthetic": {}}
    for k in ks:
        res["fp_per_min"][str(k)] = round(sum(fp[k]) / tot_min, 3)
        print(f"  K={k}: {sum(fp[k])} clicks / {tot_min:.1f} min = {sum(fp[k]) / tot_min:.3f}/min")
    # ---- synthetic: 3 files (piano / orchestra / voice-or-strings), 3 rates
    rng = np.random.default_rng(2024)
    synth = synth_bases(cleans)
    WORK.mkdir(exist_ok=True)
    for name, (base_id, base) in synth.items():
        pass
    rates = [6, 24, 90]
    rows = []
    for (name, (base_id, base)), rate in zip(synth.items(), rates):
        mono = base.mean(axis=1)
        sig, truth = make_clicks(len(base), rate, SR, rng, mono)
        x = base + sig[:, None].astype(np.float32)
        wavp = WORK / f"synth_{name}.wav"
        write_wav(wavp, x)
        json.dump(truth, open(WORK / f"synth_{name}.truth.json", "w"))
        mins = len(base) / SR / 60
        base_ev = {k: detect(base, k=k) for k in ks}
        for k in ks:
            ev = detect(x, k=k)
            hit, fpn = match(ev, truth)
            g = np.array([t[2] for t in truth])
            bins = [(-24, -12), (-12, -6), (-6, 0), (0, 6), (6, 12)]
            br = {f"{a}-{b}dB": round(float(hit[(g >= a) & (g < b)].mean()), 3) if ((g >= a) & (g < b)).any() else None
                  for a, b in bins}
            row = {"file": name, "base": base_id, "rate_inj": rate, "n_inj": len(truth), "K": k,
                   "recall": round(float(hit.mean()), 3), "recall_by_level": br,
                   "unmatched_per_min": round(fpn / mins, 2), "base_only_per_min": round(len(base_ev[k]) / mins, 2)}
            rows.append(row)
            print(row)
    res["synthetic"] = rows
    json.dump(res, open(OUT / "validate.json", "w"), indent=1, ensure_ascii=False)


# clean-negative selection -------------------------------------------------------

CLEAN_CREDITS = ("Own work", "musopen", "kickstarter", "IMSLP", "piano-midi", "garageband",
                 "Hessischer Rundfunk", "Escola Superior", "students", "David Hernando", "whitehouse",
                 "music.af.mil", "marineband", "hebb.mit.edu")


def clean_candidates(cat, audio):
    out = []
    for k, v in cat.items():
        cr = v.get("credit", "")
        if any(t.lower() in cr.lower() for t in CLEAN_CREDITS) and v["dur"] >= 70:
            a = audio.get(f"library/{Path(v['src']).name}") or audio.get(v["src"]) or {}
            out.append({"id": k, "title": v["title"], "dur": v["dur"], "src": v["src"], "credit": cr[:40],
                        "hf": a.get("rms_hf")})
    # deterministic order, spread over credit classes
    out.sort(key=lambda c: (c["credit"], c["id"]))
    seen = {}
    pick = []
    for c in out:
        seen[c["credit"]] = seen.get(c["credit"], 0) + 1
        if seen[c["credit"]] <= 6:
            pick.append(c)
    return pick


def synth_bases(cleans):
    """Three 120 s clean excerpts: solo piano, orchestra, voice/strings."""
    want = {"piano": ("Goldberg", "Chopin", "piano"), "orchestra": ("Symphony", "Scheherazade", "Bruckner", "Mahler"),
            "strings": ("Cello", "Quartet", "Paganini", "Ravel")}
    cat = json.load(open(RADIO / "data" / "catalog.json"))["videos"]
    out = {}
    for name, keys in want.items():
        for c in cleans + [dict(id=k, title=v["title"], dur=v["dur"], src=v["src"]) for k, v in cat.items()
                           if any(t.lower() in v["title"].lower() for t in keys) and v["dur"] >= 130]:
            if c.get("src") and src_path(c).is_file() and any(t.lower() in c["title"].lower() for t in keys) and c["dur"] >= 130 and c["id"] not in [b[0] for b in out.values()]:
                x = decode(src_path(c), start=c["dur"] / 2 - 60, dur=120)
                if x.shape[1] == 1:
                    x = np.repeat(x, 2, axis=1)
                out[name] = (c["id"], x)
                break
    return out



# ----------------------------------------------------------------------------- rank (whole library)

def _rank_one(job):
    cid, path = job
    try:
        r = analyse_file(path)
    except Exception as exc:  # noqa: BLE001 - report and continue
        return cid, {"error": str(exc)[:200]}
    ev = r.pop("events")
    pk = [e[2] for e in ev]
    r["peak_median"] = round(float(np.median(pk)), 1) if pk else 0.0
    r["peak_p90"] = round(float(np.percentile(pk, 90)), 1) if pk else 0.0
    r["t_first_clicks"] = [round(e[0] / SR, 2) for e in ev[:200]]
    return cid, r


def cmd_rank(args):
    OUT.mkdir(exist_ok=True)
    cat = json.load(open(RADIO / "data" / "catalog.json"))["videos"]
    jobs = [(k, src_path(v)) for k, v in sorted(cat.items())
            if v.get("src") and (not args.prefix or v["src"].startswith(args.prefix)) and src_path(v).is_file()]
    rank_out = Path(args.out) if args.out else (OUT / "clicks.json")
    out = {}
    if args.missing and rank_out.exists():
        prev = json.load(open(rank_out))["files"]
        out.update(prev)
        jobs = [j for j in jobs if j[0] not in prev]
    if args.limit:
        jobs = jobs[: args.limit]
    t0 = time.time()
    def _save_rank():
        meta = {"detector": detector_params(), "catalog_videos": len(cat), "wall_sec": round(time.time() - t0, 1),
                "files": len(out), "audio_minutes": round(sum(v.get("minutes", 0) for v in out.values()), 1)}
        tmp = rank_out.with_suffix(".json.tmp")
        json.dump({"meta": meta, "files": out}, open(tmp, "w"), indent=0, ensure_ascii=False)
        tmp.replace(rank_out)
        return meta

    with ProcessPoolExecutor(args.workers) as ex:
        for i, (cid, r) in enumerate(ex.map(_rank_one, jobs, chunksize=1), 1):
            r["title"] = cat[cid]["title"][:80]
            r["credit"] = cat[cid].get("credit", "")[:60]
            r["dur"] = cat[cid]["dur"]
            out[cid] = r
            if i % 100 == 0:
                _save_rank()
                print(f"{i}/{len(jobs)} {time.time() - t0:.0f}s", flush=True)
    print(_save_rank())


def detector_params():
    return {"order": ORDER, "hop": HOP, "seg": SEG, "scale": f"percentile q={SCALE_Q}, win={SCALE_WIN} seg",
            "k": K_DEFAULT, "min_peak": MIN_PEAK, "max_burst_ms": MAX_BURST_MS, "fuse_ms": FUSE_MS, "sr": SR}


# ----------------------------------------------------------------------------- repair options

FILTERS = {
    # name: ffmpeg -af chain.  adeclick: w window ms, o overlap %, a AR order, t threshold, b burst fusion
    "ad_gentle": "adeclick=w=55:o=75:a=16:t=8:b=2",
    "ad_mid": "adeclick=w=55:o=75:a=12:t=5:b=2",
    "ad_default": "adeclick=w=55:o=75:a=2:t=2:b=2",
    # afftdn has 1102 samples of latency (measured): trimmed so the output stays sample-aligned
    "ad_mid_fft": "adeclick=w=55:o=75:a=12:t=5:b=2,afftdn=nr=6:nf=-50:tn=0,atrim=start_sample=1102,asetpts=PTS-STARTPTS,apad=pad_len=1102",
}


def repair(src, dst, af, start=0.0, dur=None):
    """ffmpeg single-thread filter run -> float wav at 44.1 k. Returns (wall s, cpu s); cpu is the
    child's user+sys time, comparable between runs on a loaded machine."""
    import resource
    cmd = ["ffmpeg", "-v", "error", "-nostdin", "-y", "-threads", "1", "-filter_threads", "1"]
    if start:
        cmd += ["-ss", str(start)]
    if dur:
        cmd += ["-t", str(dur)]
    cmd += ["-i", str(src), "-vn", "-af", f"aresample={SR},{af}", "-c:a", "pcm_f32le", str(dst)]
    r0 = resource.getrusage(resource.RUSAGE_CHILDREN)
    t0 = time.perf_counter()
    subprocess.run(cmd, check=True)
    wall = time.perf_counter() - t0
    r1 = resource.getrusage(resource.RUSAGE_CHILDREN)
    return wall, (r1.ru_utime - r0.ru_utime) + (r1.ru_stime - r0.ru_stime)


# ----------------------------------------------------------------------------- guided LSAR interpolation (own repair)

LSAR = {
    # name: detection threshold for repair (peak ratio), passes
    "lsar": {"min_peak": 12.0, "passes": 2},
    "lsar_strict": {"min_peak": 20.0, "passes": 1},
}


def _levinson(r, p):
    a = np.zeros(p + 1)
    a[0] = 1.0
    err = r[0] * (1 + 1e-7) + 1e-15
    for i in range(1, p + 1):
        acc = r[i] + np.dot(a[1:i], r[i - 1:0:-1]) if i > 1 else r[1]
        k = -acc / err
        a[1:i] = a[1:i] + k * a[i - 1:0:-1] if i > 1 else a[1:i]
        a[i] = k
        err *= (1 - k * k)
        if err <= 0:
            break
    return a


def _region(r, s0, s1, lo=4.0, maxlen=int(0.012 * SR)):
    n = len(r)
    a = s0
    while a > 1 and s0 - a < maxlen and (r[a - 1] > lo or r[a - 2] > lo):
        a -= 1
    b = s1 + 1
    while b < n - 3 and b - s1 < maxlen and (r[b] > lo or r[b + 1] > lo or r[b + 2] > lo):
        b += 1
    return max(1, a - 3), min(n - 1, b + 6)


def lsar_channel(x, r, p=32, min_peak=12.0, k=6.0):
    """Least-squares AR interpolation (Godsill/Rayner) of detected click regions. x float64, r ratio array.
    Returns (repaired copy, number of regions)."""
    ev = events_from_ratio(r, k=k, min_peak=min_peak)
    if not ev:
        return x, 0
    regs = []
    for s0, s1, _pk, _n in ev:
        a, b = _region(r, s0, s1)
        if regs and a <= regs[-1][1] + 8:
            regs[-1][1] = max(regs[-1][1], b)
        else:
            regs.append([a, b])
    y = x.copy()
    w = 1536
    n = len(x)
    done = 0
    for a, b in regs:
        m = b - a
        if m > 600 or a < p + 64 or b > n - p - 64:
            continue
        lo, hi = max(0, a - w), min(n, b + w)
        seg = y[lo:hi].copy()
        # crude fill of the gap so the click does not bias the AR estimate
        seg[a - lo:b - lo] = np.linspace(y[a - 1], y[b], m + 2)[1:-1]
        win = np.hanning(len(seg))
        sp = np.fft.rfft(seg * win, 1 << (2 * len(seg) - 1).bit_length())
        ac = np.fft.irfft(sp.real ** 2 + sp.imag ** 2)[: p + 1]
        coef = _levinson(ac, p)
        # equations e_t = sum_j coef_j * s[t-j] for t = a .. b+p-1 ; unknown s[a:b]
        s = y[a - p:b + p].copy()
        ns = len(s)
        rows = m + p
        A = np.zeros((rows, ns))
        A[np.arange(rows)[:, None], np.arange(rows)[:, None] + np.arange(p + 1)[None, :]] = coef[::-1][None, :]
        known = np.ones(ns, bool)
        known[p:p + m] = False
        u = np.linalg.lstsq(A[:, ~known], -A[:, known] @ s[known], rcond=None)[0]
        if np.all(np.isfinite(u)):
            y[a:b] = u
            done += 1
    return y, done


def lsar_repair_array(x, min_peak=12.0, passes=2):
    out = x.astype(np.float64)
    total = 0
    for _ in range(passes):
        for c in range(out.shape[1]):
            r = ratio_channel(out[:, c])
            out[:, c], d = lsar_channel(out[:, c], r, min_peak=min_peak)
            total += d
    return out.astype(np.float32), total


def run_option(opt, src, dst, start=0.0, dur=None):
    """Run one repair option on src[start:start+dur] -> float wav dst. Returns (wall s, cpu s)."""
    if opt in LSAR:
        import resource
        r0 = resource.getrusage(resource.RUSAGE_SELF)
        t0 = time.perf_counter()
        x = decode(src, start, dur)
        y, _ = lsar_repair_array(x, **LSAR[opt])
        wall = time.perf_counter() - t0
        r1 = resource.getrusage(resource.RUSAGE_SELF)
        write_wav(dst, y)
        return wall, (r1.ru_utime - r0.ru_utime) + (r1.ru_stime - r0.ru_stime)
    return repair(src, dst, FILTERS[opt], start, dur)



def lufs(path):
    r = subprocess.run(["ffmpeg", "-nostdin", "-i", str(path), "-af", "ebur128", "-f", "null", "-"],
                       capture_output=True, text=True).stderr
    i = r.rfind("I:")
    return float(r[i + 2:].split("LUFS")[0]) if i >= 0 else None


def spectral_flux(mono, n=1024, hop=256):
    win = np.hanning(n)
    nf = 1 + (len(mono) - n) // hop
    idx = np.arange(nf)[:, None] * hop + np.arange(n)[None, :]
    mag = np.abs(np.fft.rfft(mono[idx] * win, axis=1))[:, 5:]  # drop < 215 Hz
    d = np.diff(mag, axis=0)
    fl = np.maximum(d, 0).sum(axis=1)
    return np.concatenate([[0], fl])


def onset_frames(fl, click_frames, thr_mad=6.0, min_gap=8):
    med = np.median(fl)
    mad = np.median(np.abs(fl - med)) + 1e-9
    cand = np.flatnonzero((fl > med + thr_mad * mad) & (fl >= np.roll(fl, 1)) & (fl >= np.roll(fl, -1)))
    ok = []
    bad = np.zeros(len(fl), bool)
    for f in click_frames:
        bad[max(0, f - 4): f + 6] = True
    for f in cand:
        if bad[f] or (ok and f - ok[-1] < min_gap):
            continue
        ok.append(int(f))
    return np.array(ok, int)


def onset_ratio(orig, rep, events, hop=256):
    """Median / mean ratio of spectral-flux peak at original onsets (clicks excluded), repaired vs original.
    < 1 = softened attacks."""
    n = min(len(orig), len(rep))
    a = orig[:n].mean(axis=1)
    b = rep[:n].mean(axis=1)
    fa, fb = spectral_flux(a), spectral_flux(b)
    on = onset_frames(fa, [e[0] // hop for e in events])
    if len(on) < 5:
        return {"n_onsets": int(len(on)), "median": None, "mean": None, "p10": None}
    before = np.array([fa[max(0, f - 2): f + 3].max() for f in on])
    after = np.array([fb[max(0, f - 2): f + 3].max() for f in on])
    r = after / np.maximum(before, 1e-9)
    return {"n_onsets": int(len(on)), "median": round(float(np.median(r)), 3),
            "mean": round(float(after.sum() / before.sum()), 3), "p10": round(float(np.percentile(r, 10)), 3)}


def noise_floor_db(x):
    """10th-percentile frame RMS (dBFS) of the > 3 kHz band: hiss level in the quietest passages."""
    m = x.mean(axis=1)
    n, hop = 2048, 1024
    nf = 1 + (len(m) - n) // hop
    idx = np.arange(nf)[:, None] * hop + np.arange(n)[None, :]
    sp = np.abs(np.fft.rfft(m[idx] * np.hanning(n), axis=1))
    lo = int(3000 / (SR / n))
    e = np.sqrt((sp[:, lo:] ** 2).mean(axis=1)) / n * 4
    return round(float(20 * np.log10(np.percentile(e, 10) + 1e-12)), 1)


def evaluate(orig, rep, ev_orig, dur_s, cpu):
    ev_rep = detect(rep)
    mins = dur_s / 60
    return {
        "cpm_before": round(len(ev_orig) / mins, 1), "cpm_after": round(len(ev_rep) / mins, 1),
        "onset": onset_ratio(orig, rep, ev_orig),
        "floor_db_before": noise_floor_db(orig), "floor_db_after": noise_floor_db(rep),
        "xrt_cpu": round(dur_s / cpu, 1) if cpu else None,
    }


# ----------------------------------------------------------------------------- synthetic repair benchmark

def synth_set(seed=11, rate=40):
    cat = json.load(open(RADIO / "data" / "catalog.json"))["videos"]
    audio = json.load(open(RADIO / "data" / "audio.json"))
    bases = synth_bases(clean_candidates(cat, audio))
    rng = np.random.default_rng(seed)
    out = {}
    for name, (bid, base) in bases.items():
        sig, truth = make_clicks(len(base), rate, SR, rng, base.mean(axis=1), gmin=-18, gmax=12)
        out[name] = (bid, base, (base + sig[:, None]).astype(np.float32), truth)
    return out


def hf_red(noisy, rep, clean, mask):
    """Click-error reduction on the first difference (HF-weighted: where a click is audible)."""
    n = min(len(rep), len(clean))
    d0 = np.diff(noisy[:n] - clean[:n], axis=0)
    d1 = np.diff(rep[:n] - clean[:n], axis=0)
    m = mask[1:n]
    return round(float(10 * np.log10((d0[m] ** 2).sum() / max((d1[m] ** 2).sum(), 1e-12))), 1)


def cmd_bench_synth(args):
    WORK.mkdir(exist_ok=True)
    res = {}
    for name, (bid, clean, noisy, truth) in synth_set().items():
        wav = WORK / f"bs_{name}.wav"
        write_wav(wav, noisy)
        mins = len(clean) / SR / 60
        zone = np.zeros(len(clean), bool)
        near = np.zeros(len(clean), bool)
        loud = np.zeros(len(clean), bool)  # clicks >= 0 dB above local music RMS: clearly audible
        for s0, s1, g in truth:
            zone[max(0, s0 - 44): s1 + 130] = True
            near[max(0, s0 - 220): s1 + 440] = True
            if g >= 0:
                loud[max(0, s0 - 44): s1 + 130] = True
        ev0 = detect(noisy)
        res[name] = {"base": bid, "n_clicks": len(truth), "cpm_injected": round(len(truth) / mins, 1),
                     "detected_before": round(len(ev0) / mins, 1)}
        for opt in list(FILTERS) + list(LSAR):
            dst = WORK / f"bs_{name}_{opt}.wav"
            wall, cpu = run_option(opt, wav, dst)
            rep = decode(dst)[: len(clean)]
            err_in0 = float(((noisy - clean)[zone] ** 2).sum())
            err_in1 = float(((rep - clean[: len(rep)])[zone[: len(rep)]] ** 2).sum())
            out = ~near[: len(rep)]
            e_out = float(((rep - clean[: len(rep)])[out] ** 2).sum())
            p_out = float((clean[: len(rep)][out] ** 2).sum())
            ev1 = detect(rep)
            hit0, _ = match(ev0, truth)
            res[name][opt] = {
                "click_err_reduction_db": round(10 * np.log10(err_in0 / max(err_in1, 1e-12)), 1),
                "loud_click_err_reduction_db": round(10 * np.log10(
                    float(((noisy - clean)[loud] ** 2).sum()) / max(float(((rep - clean[: len(rep)])[loud[: len(rep)]] ** 2).sum()), 1e-12)), 1),
                "hf_err_reduction_db_loud": hf_red(noisy, rep, clean, loud),
                "hf_err_reduction_db_all": hf_red(noisy, rep, clean, zone),
                "clean_region_snr_db": round(10 * np.log10(p_out / max(e_out, 1e-12)), 1),
                "residual_cpm": round(len(ev1) / mins, 1),
                "onset_vs_clean": onset_ratio(clean, rep, []),
                "xrt_cpu": round(len(clean) / SR / cpu, 1),
                "lufs_delta": round((lufs(dst) or 0) - (lufs(wav) or 0), 2),
            }
            print(name, opt, res[name][opt], flush=True)
    json.dump(res, open(OUT / "bench_synth.json", "w"), indent=1)



# ----------------------------------------------------------------------------- source / era filter

ARCHIVAL_TOKENS = (
    "victrola", "gramophone", "hmv", "charm", "zonophone", "publicdomainproject", "public domain projekt",
    "médiathèque musicale mahler", "internet archive",
    "archive.org", "adp.library", "ucsb", "library of congress", "gallica", "istituto centrale", "sovmusic",
    "ovp1955", "russian-records", "фонодок", "caruso", "chaliapin", "шаляпин", "(unrestored", "-victor-",
    "victor ", "victor-", "schumann-heink", "cylinder", "граммофон", "columbia", "pathé", "pathe", "edison", "78 rpm", "emi/parlophone", "concert films",
)
MODERN_TOKENS = tuple(t.lower() for t in CLEAN_CREDITS) + ("kickstarter", "hr-sinfonieorchester", "deutsche grammophon")


def scene_rec_years():
    cat = json.load(open(RADIO / "data" / "catalog.json"))
    rec = {}
    for s in cat["scenes"]:
        if s.get("vid") and s.get("rec"):
            rec.setdefault(s["vid"], []).append(int(s["rec"]))
    return rec


def source_class(cid, v, rec):
    """'archival' | 'modern' | 'unknown'. Order: archival credit/title token or a 19xx year in the title >
    the scene's recording year (when known; not fully trusted: cd9d085e946 says 1972 but is a 1920s 78) >
    modern credit token. The catalog has no recording-year field, so this is a heuristic, never a proof."""
    if v.get("match") == "shellac78" or str(v.get("src", "")).startswith("library78/"):
        return "archival"
    txt = f"{v.get('credit', '')} {v.get('title', '')} {v.get('artist', '')}".lower()
    if any(t in txt for t in ARCHIVAL_TOKENS) or re.search(r"\((18[89]\d|19[0-5]\d)\b", txt):
        return "archival"
    ry = rec.get(cid)
    if ry:
        return "archival" if min(ry) <= 1960 else "modern"
    if any(t in txt for t in MODERN_TOKENS):
        return "modern"
    return "unknown"


# ----------------------------------------------------------------------------- bench on real files

def load_rank(rank_path=None, prefix=""):
    """clicks.json restricted to ids still in the catalog and present on disk (host-only library78/ skipped locally)."""
    cat = json.load(open(RADIO / "data" / "catalog.json"))["videos"]
    rp = Path(rank_path) if rank_path else (OUT / "clicks.json")
    return {k: v for k, v in json.load(open(rp))["files"].items()
            if k in cat and cat[k].get("src") and (not prefix or cat[k]["src"].startswith(prefix))
            and src_path(cat[k]).is_file()}


def excerpt_span(r, dur_total, length):
    start = max(0.0, min(r.get("peak30_at", 0.0) - 5, dur_total - length))
    return start, min(length, dur_total - start)


def cmd_bench(args):
    WORK.mkdir(exist_ok=True)
    rank = load_rank()
    cat = json.load(open(RADIO / "data" / "catalog.json"))["videos"]
    rec = scene_rec_years()
    pool = [(k, r) for k, r in rank.items() if "cpm" in r and r["dur"] >= 60 and source_class(k, cat[k], rec) != "modern"]
    worst = sorted(pool, key=lambda kv: -kv[1]["cpm"])[: args.n]
    opts = list(FILTERS) + list(LSAR) + (["ml_moliner"] if args.ml else [])
    res = {}
    for cid, r in worst:
        src = src_path(cat[cid])
        start, dur = excerpt_span(r, r["dur"], args.length)
        orig_wav = WORK / f"b_{cid}_orig.wav"
        repair(src, orig_wav, "anull", start, dur)
        orig = decode(orig_wav)
        ev0 = detect(orig)
        lo = lufs(orig_wav)
        row = {"title": r["title"], "credit": r["credit"], "cpm_file": r["cpm"], "excerpt": [round(start, 1), round(dur, 1)],
               "lufs_orig": lo, "options": {}}
        for opt in opts:
            dst = WORK / f"b_{cid}_{opt}.wav"
            if opt == "ml_moliner":
                wall, cpu = ml_restore(orig_wav, dst)
            else:
                wall, cpu = run_option(opt, src, dst, start, dur)
            rep = decode(dst)
            m = evaluate(orig, rep, ev0, len(orig) / SR, cpu)
            m["lufs_delta"] = round((lufs(dst) or 0) - (lo or 0), 2)
            m["xrt_wall"] = round(len(orig) / SR / wall, 1)
            row["options"][opt] = m
            print(cid, opt, m, flush=True)
        res[cid] = row
    json.dump(res, open(OUT / "bench.json", "w"), indent=1, ensure_ascii=False)


# ----------------------------------------------------------------------------- A/B excerpts

def cmd_ab(args):
    (OUT / "ab").mkdir(parents=True, exist_ok=True)
    rank = load_rank()
    cat = json.load(open(RADIO / "data" / "catalog.json"))["videos"]
    ids = args.ids.split(",")
    out = {}
    for cid in ids:
        r = rank[cid]
        src = src_path(cat[cid])
        start, dur = excerpt_span(r, r["dur"], 20.0)
        lead = min(2.0, start)
        a_wav, b_wav = WORK / f"ab_{cid}_A.wav", WORK / f"ab_{cid}_B.wav"
        repair(src, a_wav, "anull", start, dur)
        run_option(args.opt, src, b_wav, start - lead, dur + lead)
        # drop the lead-in so A and B cover the same timestamps
        b_trim = WORK / f"ab_{cid}_B2.wav"
        subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-y", "-ss", str(lead), "-t", str(dur), "-i", str(b_wav),
                        "-c:a", "pcm_f32le", str(b_trim)], check=True)
        la, lb = lufs(a_wav), lufs(b_trim)
        gain = (la - lb) if (la is not None and lb is not None) else 0.0
        fa = OUT / "ab" / f"{cid}_A_original.mp3"
        fb = OUT / "ab" / f"{cid}_B_{args.opt}.mp3"
        enc = ["-c:a", "libmp3lame", "-b:a", "160k", "-ar", "44100", "-ac", "2"]
        subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-y", "-i", str(a_wav), *enc, str(fa)], check=True)
        subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-y", "-i", str(b_trim), "-af", f"volume={gain:.3f}dB",
                        *enc, str(fb)], check=True)
        ev_a, ev_b = detect(decode(a_wav)), detect(decode(b_trim))
        out[cid] = {"title": r["title"], "start_s": round(start, 1), "dur_s": round(dur, 1), "option": args.opt,
                    "gain_applied_to_B_db": round(gain, 3), "lufs_A": la, "lufs_B_before_gain": lb,
                    "clicks_A": len(ev_a), "clicks_B": len(ev_b), "A": str(fa.relative_to(RADIO)), "B": str(fb.relative_to(RADIO))}
        print(cid, out[cid], flush=True)
    json.dump(out, open(OUT / "ab" / "ab.json", "w"), indent=1, ensure_ascii=False)


# ----------------------------------------------------------------------------- policy + full-file apply

POLICY = {"min_cpm": 5.0, "classes": ["archival"], "option": "ad_mid"}


def select(rank, cat, policy=None):
    p = policy or POLICY
    rec = scene_rec_years()
    sel, review = [], []
    for k, r in rank.items():
        if "cpm" not in r:
            continue
        cls = source_class(k, cat[k], rec)
        r["class"] = cls
        if r["cpm"] >= p["min_cpm"]:
            if cls in p["classes"]:
                sel.append(k)
            elif cls == "unknown":
                review.append(k)
    return sel, review


def _apply_one(job):
    cid, v, r, opt, fmt, eval_mode = job
    WORK.mkdir(parents=True, exist_ok=True)
    src = src_path(v)
    ext = "ogg" if fmt == "ogg" else "flac"
    dst = OUT / "files" / f"{cid}.{ext}"
    tmp = dst.with_suffix(f".tmp.{ext}")
    af = FILTERS.get(opt) or json.dumps(LSAR[opt])
    if fmt == "ogg" and opt in FILTERS and eval_mode != "full":
        import resource
        r0 = resource.getrusage(resource.RUSAGE_CHILDREN)
        t0 = time.perf_counter()
        subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-y", "-threads", "1", "-filter_threads", "1",
                        "-i", str(src), "-vn", "-af", f"aresample={SR},{FILTERS[opt]}",
                        "-c:a", "libopus", "-b:a", "160k", str(tmp)], check=True)
        wall = time.perf_counter() - t0
        r1 = resource.getrusage(resource.RUSAGE_CHILDREN)
        cpu = (r1.ru_utime - r0.ru_utime) + (r1.ru_stime - r0.ru_stime)
        if not tmp.exists() or tmp.stat().st_size < 16384:
            tmp.unlink(missing_ok=True)
            raise RuntimeError(f"encoded {cid} too small")
        tmp.replace(dst)
        m = {"cpm_before": round(float(r["cpm"]), 1), "xrt_cpu": round(float(v["dur"]) / cpu, 1) if cpu else None,
             "xrt_wall": round(float(v["dur"]) / wall, 1) if wall else None}
        if eval_mode == "clicks":
            rep = decode(dst)
            mins = len(rep) / SR / 60
            ev_rep = detect(rep)
            m["cpm_after"] = round(len(ev_rep) / mins, 1) if mins else 0.0
            m["peak_dbfs"] = round(float(20 * np.log10(max(float(np.abs(rep).max()), 1e-12))), 2)
        return cid, {"file": f"restored/files/{cid}.{ext}", "title": v["title"][:80], "class": r["class"],
                     "settings": {"option": opt, "ffmpeg_af": af, "format": fmt}, "metrics": m,
                     "bytes": dst.stat().st_size}
    wav = WORK / f"full_{cid}.wav"
    wall, cpu = run_option(opt, src, wav)
    if fmt == "ogg":
        subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-y", "-threads", "1", "-i", str(wav),
                        "-c:a", "libopus", "-b:a", "160k", str(tmp)], check=True)
    else:
        subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-y", "-threads", "1", "-i", str(wav), "-af",
                        "aresample=osf=s16:dither_method=triangular", "-c:a", "flac", "-compression_level", "8", str(tmp)],
                       check=True)
    tmp.replace(dst)
    orig_wav = WORK / f"full_{cid}_orig.wav"
    repair(src, orig_wav, "anull")
    orig, rep = decode(orig_wav), decode(dst)
    n = min(len(orig), len(rep))
    ev0 = detect(orig[:n])
    m = evaluate(orig[:n], rep[:n], ev0, n / SR, cpu)
    m["lufs_delta"] = round((lufs(dst) or 0) - (lufs(orig_wav) or 0), 2)
    m["peak_dbfs"] = round(float(20 * np.log10(max(float(np.abs(rep).max()), 1e-12))), 2)
    m["dur_delta_s"] = round((len(rep) - len(orig)) / SR, 3)
    rec = {"file": f"restored/files/{cid}.{ext}", "title": v["title"][:80], "class": r["class"],
           "settings": {"option": opt, "ffmpeg_af": af, "format": fmt}, "metrics": m, "bytes": dst.stat().st_size}
    for p in (wav, orig_wav):
        p.unlink(missing_ok=True)
    return cid, rec


def cmd_apply(args):
    (OUT / "files").mkdir(parents=True, exist_ok=True)
    WORK.mkdir(parents=True, exist_ok=True)
    rank = load_rank(args.rank, args.prefix)
    cat = json.load(open(RADIO / "data" / "catalog.json"))["videos"]
    policy = dict(POLICY, option=args.opt, min_cpm=args.min_cpm)
    sel, review = select(rank, cat, policy)
    if args.only:
        sel = [s for s in sel if s in args.only.split(",")]
    manifest_out = Path(args.manifest) if args.manifest else (OUT / "restore.json")
    files = {}
    if args.resume and manifest_out.exists():
        prev = json.load(open(manifest_out)).get("files", {})
        for k, rec in prev.items():
            if (RADIO / rec["file"]).is_file():
                files[k] = rec
        sel = [s for s in sel if s not in files]
    sorted_sel = sorted(sel, key=lambda k: -rank[k]["cpm"])
    jobs = [(cid, cat[cid], rank[cid], args.opt, args.format,
             "full" if args.full_eval else ("clicks" if (args.eval_every <= 1 or idx % args.eval_every == 0) else "fast"))
            for idx, cid in enumerate(sorted_sel)]
    t0 = time.time()
    if args.workers > 1 and len(jobs) > 1:
        with ProcessPoolExecutor(args.workers) as ex:
            for i, (cid, rec) in enumerate(ex.map(_apply_one, jobs, chunksize=1), 1):
                files[cid] = rec
                if i <= 10 or i % 25 == 0 or "cpm_after" in rec["metrics"]:
                    print(f"[{i}/{len(jobs)} {time.time() - t0:.0f}s]", cid, rec["metrics"], flush=True)
                if i % 25 == 0:
                    _write_manifest(manifest_out, policy, review, rank, files)
    else:
        for i, job in enumerate(jobs, 1):
            cid, rec = _apply_one(job)
            files[cid] = rec
            print(f"[{i}/{len(jobs)} {time.time() - t0:.0f}s]", cid, rec["metrics"], flush=True)
    _write_manifest(manifest_out, policy, review, rank, files)
    print("wrote", manifest_out, len(files), "files")


def _write_manifest(manifest_out, policy, review, rank, files):
    out = {"schema": 1, "status": "ACTIVE",
           "generated": time.strftime("%Y-%m-%d"), "detector": detector_params(), "policy": policy,
           "review_unknown_class": sorted(review, key=lambda k: -rank[k]["cpm"]), "files": files}
    tmp = manifest_out.with_suffix(".json.tmp")
    json.dump(out, open(tmp, "w"), indent=1, ensure_ascii=False)
    tmp.replace(manifest_out)


ML_PY = Path.home() / ".cache" / "patefona-restore" / "ml" / "tfvenv" / "bin" / "python"
ML_REPO = Path.home() / ".cache" / "patefona-restore" / "ml" / "repo"


def ml_restore(src_wav, dst_wav):
    """Moliner & Valimaki two-stage U-Net (TensorFlow, MIT) via its own inference.py. Mono 44.1 k output.
    Returns (wall, cpu)."""
    import resource, shutil
    for old in WORK.glob("ml_in*"):
        old.unlink()
    tmp = WORK / "ml_in.wav"
    shutil.copy(src_wav, tmp)
    r0 = resource.getrusage(resource.RUSAGE_CHILDREN)
    t0 = time.perf_counter()
    subprocess.run([str(ML_PY), "inference.py", f"inference.audio={tmp}"], cwd=ML_REPO, check=True,
                   stdout=subprocess.DEVNULL)
    wall = time.perf_counter() - t0
    r1 = resource.getrusage(resource.RUSAGE_CHILDREN)
    outs = sorted(WORK.glob("ml_in_*denoised*.wav")) or sorted(WORK.glob("ml_in*processed*.wav"))
    shutil.copy(outs[-1], dst_wav)
    return wall, (r1.ru_utime - r0.ru_utime) + (r1.ru_stime - r0.ru_stime)



if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("validate")
    p.add_argument("--k", default="6")
    p = sub.add_parser("rank")
    p.add_argument("--workers", type=int, default=max(1, (os.cpu_count() or 4) - 1))
    p.add_argument("--limit", type=int, default=0)
    p.add_argument("--prefix", default="", help="restrict to catalog src starting with prefix (e.g. library78/)")
    p.add_argument("--out", default="", help="output JSON path (default restored/clicks.json)")
    p.add_argument("--missing", action="store_true", help="rank only catalog ids not yet in clicks.json and merge")
    sub.add_parser("bench-synth")
    p = sub.add_parser("bench")
    p.add_argument("--n", type=int, default=10)
    p.add_argument("--length", type=float, default=40.0)
    p.add_argument("--ml", action="store_true")
    p = sub.add_parser("ab")
    p.add_argument("--ids", required=True)
    p.add_argument("--opt", default="ad_mid")
    p = sub.add_parser("apply")
    p.add_argument("--opt", default="ad_mid")
    p.add_argument("--min-cpm", type=float, default=POLICY["min_cpm"])
    p.add_argument("--only", default="")
    p.add_argument("--prefix", default="", help="restrict to catalog src starting with prefix")
    p.add_argument("--rank", default="", help="clicks JSON path (default restored/clicks.json)")
    p.add_argument("--manifest", default="", help="restore manifest path (default restored/restore.json)")
    p.add_argument("--format", choices=["flac", "ogg"], default="flac")
    p.add_argument("--workers", type=int, default=max(1, min(6, (os.cpu_count() or 4) - 2)))
    p.add_argument("--resume", action="store_true")
    p.add_argument("--full-eval", action="store_true", help="compute onset/floor/LUFS delta even for ogg batch")
    p.add_argument("--eval-every", type=int, default=1, help="run post-repair click detector on every Nth file (1 = all)")
    args = ap.parse_args()
    {"validate": cmd_validate, "rank": cmd_rank, "bench-synth": cmd_bench_synth, "bench": cmd_bench,
     "ab": cmd_ab, "apply": cmd_apply}[args.cmd](args)
