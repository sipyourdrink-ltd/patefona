"""Compare one scheduled hour mark with the six pips in a clocked, independent return recording.

Run from the kit root with python -m ops.streams.hour_marks. No network, cue logs or writes.
"""
from __future__ import annotations

import argparse
import array
import hashlib
import io
import json
import math
import sys
import wave
from datetime import UTC, datetime
from pathlib import Path

from app.rotator import rotator

MOUNTS = {f"/radio-{region}{flavour}.mp3": region
          for region in ("eu", "world", "kids") for flavour in ("", "-warm")}
TOLERANCE_MS = 300
RATE = 8000
FRAME = RATE // 100  # 10 ms, ten periods at 1 kHz
COS = [math.cos(2 * math.pi * 1000 * i / RATE) for i in range(FRAME)]
SIN = [math.sin(2 * math.pi * 1000 * i / RATE) for i in range(FRAME)]


def _tone(frame):
    """At least 80% of energy in the 1 kHz bin, above about -50 dBFS RMS."""
    energy = sum(v * v for v in frame)
    if energy < FRAME * 104 ** 2:
        return False
    real = sum(v * c for v, c in zip(frame, COS))
    imag = sum(v * s for v, s in zip(frame, SIN))
    return 2 * (real ** 2 + imag ** 2) >= 0.8 * FRAME * energy


def _marks(samples):
    """Report the onset of the long pip only after five 100 ms pips spaced a second apart."""
    runs = []
    start = None
    for i in range(len(samples) // FRAME):
        if _tone(samples[i * FRAME:(i + 1) * FRAME]):
            if start is None:
                start = i
        elif start is not None:
            if start > 0 and i - start >= 3:
                runs.append((start, i - start))
            start = None
    for n in range(5, len(runs)):
        onset, length = runs[n]
        if 47 <= length <= 53 and all(
            8 <= size <= 12 and abs(onset - t - 100 * k) <= 2
            for k, (t, size) in enumerate(reversed(runs[n - 5:n]), 1)
        ):
            yield onset * 10


def _read(path: Path, limit: int) -> bytes:
    with path.open("rb") as source:
        data = source.read(limit + 1)
    if len(data) > limit:
        raise ValueError("input exceeds size limit")
    return data


def _pcm(raw):
    with wave.open(io.BytesIO(raw)) as recording:
        channels, width, rate, n, *_ = recording.getparams()
        if (channels, width, rate) != (1, 2, RATE) or not 0 < n <= 60 * RATE:
            raise ValueError("expected up to 60 s of mono 8 kHz PCM16")
        pcm = recording.readframes(n)
        if len(pcm) != n * width:
            raise ValueError("incomplete recording")
    samples = array.array("h", pcm)
    if sys.byteorder != "little":
        samples.byteswap()
    return samples


def _scheduled(day, region, first, last):
    station = "patefona-radio-kids" if region == "kids" else "patefona-radio"
    rights = "all" if region == "eu" else "world"
    if (day["schema"] != rotator.SCHEMA or day["tz"] != "UTC" or day["station"] != station
            or day["inputs"].get("rights_scope", "all") != rights or rotator.verify_chain(day)):
        raise ValueError("unusable schedule")
    marks = [row for row in day["items"] if row.get("jk") == "time_hour" and first < row["t"] < last]
    if len(marks) != 1:
        raise ValueError("expected exactly one hour mark")
    mark = marks[0]
    t = mark["t"]
    margin = TOLERANCE_MS / 1000 + 0.02  # require room for both edges of the complete pattern
    if (mark["k"] != "jingle" or mark["ref"] != "time:hour" or not day["start"] <= t < day["end"]
            or datetime.fromtimestamp(t, UTC).date().isoformat() != day["date"]
            or t - first < 5 + margin or last - t < 0.5 + margin):
        raise ValueError("incomplete comparison window")
    return mark


def compare(wav: Path, schedule: Path, mount: str, first_sample: str) -> dict:
    stamp = datetime.fromisoformat(first_sample)
    if stamp.tzinfo is None:
        raise ValueError("missing recording clock offset")
    first = stamp.timestamp()
    raw = _read(wav, 1024 * 1024)
    samples = _pcm(raw)
    day = json.loads(_read(schedule, 8 * 1024 * 1024))
    mark = _scheduled(day, MOUNTS[mount], first, first + len(samples) / RATE)
    expected_ms = (mark["t"] - first) * 1000
    offsets = [round(ms - expected_ms) for ms in _marks(samples)]
    matched = next((ms for ms in offsets if abs(ms) <= TOLERANCE_MS), None)
    unexpected = [ms for ms in offsets if ms != matched]
    return {
        "status": "match" if matched is not None and not unexpected else "discrepancy",
        "evidence": "recorded_hour_pips", "mount": mount, "first_sample": first_sample,
        "wav_sha256": hashlib.sha256(raw).hexdigest(), "schedule_h": mark["h"], "scheduled_t": mark["t"],
        "tolerance_ms": TOLERANCE_MS, "matched_offset_ms": matched,
        "missed": matched is None, "unexpected_offsets_ms": unexpected,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("wav", type=Path, help="up to 60 seconds, mono 8000 Hz 16-bit PCM WAV")
    parser.add_argument("--schedule", required=True, type=Path, help="rotator day JSON covering the hour")
    parser.add_argument("--mount", required=True, choices=MOUNTS)
    parser.add_argument("--first-sample", required=True, help="ISO time of first PCM sample with UTC offset")
    args = parser.parse_args()
    try:
        report = compare(**vars(args))
    except (OSError, ValueError, TypeError, KeyError, AttributeError, OverflowError, EOFError, wave.Error, RecursionError):
        print(json.dumps({"status": "unknown", "reason": "check recording, clock, mount and schedule"}))
        return 2
    print(json.dumps(report, sort_keys=True))
    return 0 if report["status"] == "match" else 1


if __name__ == "__main__":
    sys.exit(main())
