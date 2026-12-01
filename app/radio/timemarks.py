"""Time marks for the radio, in the two rhythms a listener already knows.

- :00  the six pips of the Greenwich Time Signal (BBC since 1924, also the Soviet/Russian «сигналы точного
       времени»): five short pips on :59:55..:59:59, the sixth, long, starts exactly on the hour. A slow
       «тик-так» of a pendulum clock leads into them.
- :30  the half-hour of the Westminster Quarters (Cambridge chimes, 1793; Big Ben since 1859; public domain):
       changes 2 and 3, eight notes, the first one on the half hour. The clock ticks up to it. The half hour is
       also the full hour in India, Sri Lanka, Iran, Afghanistan, Myanmar, Newfoundland and central Australia.

Synthesised here from sine partials and filtered noise (no recordings, no licence, deterministic):
- tick_hour.flac  slow 1 Hz tick, then «тик-так» on -7/-6 s and the five short pips on -5..-1 s (LEAD_HOUR s)
- hour.flac       the sixth, long pip (0.5 s) that starts on the hour
- tick.flac       slow 1 Hz tick, the last click 1 s before the half hour (LEAD_HALF s of lead-in)
- half.flac       the Westminster half-hour chime
Playout plays the LAST d seconds of a tick file, so the lead-in always ends on the mark and any extra seconds
before it are the slow tick. The rotator picks tick_hour before :00 and tick before :30 (lead_s per file).

Levels: the pips are a tone PIP_OVER_TICK_DB above the clock tick. Both tick files and hour.flac carry the
tick's loudness as "lufs" ("ref" names the component it belongs to), so the five short pips inside tick_hour and
the long pip in hour.flac air at the same level when time_marks.lu gives tick and hour the same offset
(lu[time_hour] = lu[time_tick] + PIP_OVER_TICK_DB, see radio/station.overlay.json).

    python3 -I radio/timemarks.py build    # radio/jingles/time/*.flac + time.json (dur, lufs, sha256, lead_s)

FLAC, not MP3: an MP3's encoder padding would shift the tick's end against the mark.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import random
import re
import struct
import subprocess
import sys
import wave
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
RADIO = APP / "radio"
OUT = RADIO / "jingles/time"
RATE = 44100

# --- Greenwich Time Signal: 1 kHz, short pips 0.1 s, the last one 0.5 s (its start is the hour)
PIP_F = 1000.0
PIP_SHORT, PIP_LONG, PIP_EDGE = 0.1, 0.5, 0.004  # s; raised-cosine edges: no click, still a crisp pip
PIP_OVER_TICK_DB = 12.0  # the pips' tone level above the clock tick's loudness

# --- Westminster Quarters, E major: changes 2 and 3 = the half hour
B3, E4, FS4, GS4 = 246.94, 329.63, 369.99, 415.30
HALF_CHIME = ((E4, GS4, FS4, B3), (E4, FS4, GS4, E4))
BEAT = 0.8  # s between notes; the last note of a change holds two beats
# chime bell: (frequency ratio, amplitude, decay time constant s); each partial has a 0.45 Hz detuned twin (beat)
PARTIALS = ((0.5, 0.22, 3.5), (1.0, 1.0, 2.8), (1.183, 0.20, 1.8), (1.5, 0.14, 1.5), (2.0, 0.40, 1.9),
            (2.52, 0.10, 0.9), (3.0, 0.08, 0.8), (4.0, 0.04, 0.5))

# --- the clock
SLOW_S = 30.0  # slow 1 Hz tick before the lead-in (only its last seconds ever air)
LEAD_HOUR = 7.0  # «тик-так» (-7, -6 s) + five short pips (-5..-1 s); the long pip is hour.flac
LEAD_HALF = 3.0  # «тик-так-тик» (-3..-1 s), then the chime


def chime(notes: list[tuple[float, float, float]], length: float) -> list[float]:
    """notes: (start s, fundamental Hz, amplitude)."""
    n = int(length * RATE)
    buf = [0.0] * n
    for start, f0, amp in notes:
        i0 = int(start * RATE)
        for ratio, a, tau in PARTIALS:
            f = f0 * ratio
            end = min(n, i0 + int(tau * math.log(max(a * amp, 1e-6) / 1e-5) * RATE))
            w1, w2 = 2 * math.pi * f / RATE, 2 * math.pi * (f + 0.45) / RATE
            for i in range(i0, end):
                k = i - i0
                tt = k / RATE
                env = a * amp * math.exp(-tt / tau) * (1 - math.exp(-tt / 0.003))  # a soft hammer, no click
                buf[i] += env * 0.5 * (math.sin(w1 * k) + math.sin(w2 * k))
    return buf


def half_chime() -> tuple[list[float], float]:
    notes, t = [], 0.0
    for change in HALF_CHIME:
        for j, f0 in enumerate(change):
            notes.append((t, f0, 1.0 if j == 3 else 0.86))  # the change lands on its last note
            t += BEAT if j < 3 else 2 * BEAT
    length = notes[-1][0] + 4.0
    return chime(notes, length), length


def resonator(x: list[float], f: float, q: float) -> list[float]:
    """Two-pole band-pass (RBJ cookbook, constant 0 dB peak)."""
    w = 2 * math.pi * f / RATE
    al = math.sin(w) / (2 * q)
    b0, b2, a0, a1, a2 = al, -al, 1 + al, -2 * math.cos(w), 1 - al
    y, x1, x2, y1, y2 = [], 0.0, 0.0, 0.0, 0.0
    for v in x:
        o = (b0 * v + b2 * x2 - a1 * y1 - a2 * y2) / a0
        y.append(o)
        x2, x1, y2, y1 = x1, v, y1, o
    return y


def click(rng: random.Random, f: float, body: float) -> list[float]:
    m = int(0.12 * RATE)
    burst = [rng.uniform(-1, 1) * math.exp(-(i / RATE) / 0.0009) for i in range(m)]
    hi, lo = resonator(burst, f, 7), resonator(burst, body, 3)
    return [h + 0.5 * l for h, l in zip(hi, lo)]


def clicks() -> tuple[list[float], list[float]]:
    """tick and tock of a soft wooden case, scaled together so their louder peak is 0.5 full scale."""
    rng = random.Random(1926)
    tick, tock = click(rng, 2200, 650), click(rng, 1800, 520)
    g = 0.5 / max(abs(v) for v in tick + tock)
    return [v * g for v in tick], [v * g for v in tock]


def ticks(lead: float, last_k: int) -> list[float]:
    """SLOW_S + lead seconds of a 1 Hz clock whose clicks sit on whole seconds before the file end (= the mark);
    the last click is last_k s before it and is a «так»."""
    tick, tock = clicks()
    length = SLOW_S + lead
    n = int(round(length * RATE))
    buf = [0.0] * n
    for k in range(last_k, int(length) + 1):
        c = tock if (k - last_k) % 2 == 0 else tick
        i0 = int(round((length - k) * RATE))
        for j, v in enumerate(c):
            if 0 <= i0 + j < n:
                buf[i0 + j] += v
    return buf


def pip(buf: list[float], start: float, dur: float, amp: float) -> None:
    i0, m, e = int(round(start * RATE)), int(round(dur * RATE)), int(round(PIP_EDGE * RATE))
    w = 2 * math.pi * PIP_F / RATE
    for k in range(m):
        if i0 + k >= len(buf):
            break
        env = 1.0
        if k < e:
            env = 0.5 - 0.5 * math.cos(math.pi * k / e)
        elif k >= m - e:
            env = 0.5 - 0.5 * math.cos(math.pi * (m - k) / e)
        buf[i0 + k] += amp * env * math.sin(w * k)


def write_wav(p: Path, buf: list[float], peak_to: float | None = 0.5) -> None:
    """peak_to None: write the samples as they are (absolute level), refusing to clip."""
    peak = max(1e-9, max(abs(v) for v in buf))
    g = 1.0 if peak_to is None else peak_to / peak
    if peak * g > 0.98:
        sys.exit(f"{p.name}: would clip (peak {peak * g:.3f})")
    with wave.open(str(p), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(b"".join(struct.pack("<h", int(round(32767 * g * v))) for v in buf))


def ff(*args: str) -> None:
    subprocess.run(["ffmpeg", "-v", "error", "-y", *args], check=True)


def flac_out(dst: Path) -> list[str]:
    return ["-ac", "2", "-ar", str(RATE), "-c:a", "flac", "-map_metadata", "-1", "-fflags", "+bitexact", str(dst)]


def probe(p: Path) -> tuple[float, float]:
    d = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(p)],
                       capture_output=True, text=True, check=True).stdout.strip()
    r = subprocess.run(["ffmpeg", "-nostats", "-i", str(p), "-af", "ebur128=framelog=quiet", "-f", "null", "-"],
                       capture_output=True, text=True)
    m = re.findall(r"I:\s+(-?[\d.]+) LUFS", r.stderr)
    if not m:
        sys.exit(f"no loudness for {p}")
    return round(float(d), 3), float(m[-1])


TICK_AF = "aecho=0.8:0.5:23|41:0.2|0.12,highpass=f=250,lowpass=f=4500"
CHIME_AF = "aecho=0.8:0.5:47|83|131:0.2|0.13|0.08,highpass=f=80,lowpass=f=6500,afade=t=out:st={st}:d=1.5"


def build() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    tmp = []

    def wav(name: str, buf: list[float], peak_to: float | None = 0.5) -> Path:
        p = OUT / f".{name}.wav"
        write_wav(p, buf, peak_to)
        tmp.append(p)
        return p

    # 1. the half-hour tick: ticks only; its loudness is the reference for every level here
    half_len = SLOW_S + LEAD_HALF
    tick_half = OUT / "tick.flac"
    ff("-i", str(wav("tick", ticks(LEAD_HALF, 1), None)), "-af", f"{TICK_AF},atrim=end={half_len}",
       *flac_out(tick_half))
    _, l_tick = probe(tick_half)

    # 2. the pips' amplitude: a steady 1 kHz tone PIP_OVER_TICK_DB above the tick (loudness scales with gain)
    tone = [0.0] * int(3 * RATE)
    pip(tone, 0.0, 3.0, 0.25)
    cal = OUT / ".tone.flac"
    ff("-i", str(wav("tone", tone, None)), *flac_out(cal))
    tmp.append(cal)
    _, l_tone = probe(cal)
    amp = 0.25 * 10 ** ((l_tick + PIP_OVER_TICK_DB - l_tone) / 20)
    l_pip = round(l_tick + PIP_OVER_TICK_DB, 1)

    # 3. the hour's lead-in: ticks (echo, filters) + the five short pips (dry), mixed without normalisation
    hour_len = SLOW_S + LEAD_HOUR
    pips = [0.0] * int(round(hour_len * RATE))
    for k in range(5, 0, -1):
        pip(pips, hour_len - k, PIP_SHORT, amp)
    tick_hour = OUT / "tick_hour.flac"
    ff("-i", str(wav("tick_hour", ticks(LEAD_HOUR, 6), None)), "-i", str(wav("pips", pips, None)),
       "-filter_complex", f"[0:a]{TICK_AF}[t];[t][1:a]amix=inputs=2:duration=first:normalize=0,atrim=end={hour_len}",
       *flac_out(tick_hour))

    # 4. the long pip (+0.1 s of silence: playout's 80 ms end fade must not touch it)
    long_pip = [0.0] * int(round((PIP_LONG + 0.1) * RATE))
    pip(long_pip, 0.0, PIP_LONG, amp)
    hour = OUT / "hour.flac"
    ff("-i", str(wav("hour", long_pip, None)), *flac_out(hour))

    # 5. the Westminster half hour
    buf, length = half_chime()
    half = OUT / "half.flac"
    ff("-i", str(wav("half", buf)), "-af", CHIME_AF.format(st=length - 1.5), *flac_out(half))
    _, l_half = probe(half)

    for p in tmp:
        p.unlink()
    marks = []
    specs = (("hour", "time_hour", hour, l_pip, "pip", None), ("half", "time_half", half, l_half, "chime", None),
             ("tick", "time_tick", tick_half, l_tick, "tick", LEAD_HALF),
             ("tick_hour", "time_tick_hour", tick_hour, l_tick, "tick", LEAD_HOUR))
    for name, kind, dst, lufs, ref, lead in specs:
        dur, _ = probe(dst)
        m = {"id": f"time:{name}", "kind": kind, "file": f"jingles/time/{name}.flac", "dur": dur, "lufs": lufs,
             "ref": ref, "sha256": hashlib.sha256(dst.read_bytes()).hexdigest()}
        if lead is not None:
            m["lead_s"] = lead
        marks.append(m)
        print(f"{dst.name}: {dur} s, ref {ref} {lufs} LUFS")
    print(f"pip amplitude {amp:.3f} (tone {PIP_OVER_TICK_DB:+.0f} dB over the tick)")
    (OUT / "time.json").write_text(json.dumps({"marks": marks}, indent=1, sort_keys=True) + "\n")
    print(f"-> {OUT / 'time.json'}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", choices=["build"])
    ap.parse_args()
    build()


if __name__ == "__main__":
    main()
