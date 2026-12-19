"""Programmatic air-quality monitor + 7-day 32 kbps Opus archiver -> VictoriaMetrics push (`patefona-aircheck`).

Monitors clean and warm Icecast mounts for EU, World and Kids.
1. Runs `ffmpeg -af silencedetect=n=-50dB:d=2` on each mount and logs events to `/archive/silences.jsonl`.
   When the programme's metadata is unavailable, the event has `nowplaying: {}` and no new track cue is logged.
2. Records hourly 32 kbps VBR Opus segments from warm mounts (`/archive/YYYY-MM-DD/HH-{eu,world,kids}.opus`) plus
   track-change cue sheets (`/archive/YYYY-MM-DD/tracks-{eu,world,kids}.jsonl`), pruning files older than 7 days.
3. Every 15 s, polls Icecast `/status-json.xsl` and pushes Prometheus exposition lines to VictoriaMetrics
   (`POST http://observability-victoriametrics:8428/api/v1/import/prometheus`):
   - `patefona_stream_silence_active{mount="..."}`
   - `patefona_stream_silence_seconds_total{mount="..."}`
   - `patefona_stream_silence_events_total{mount="..."}`
   - `patefona_stream_up{mount="..."}`
   - `patefona_icecast_listeners{mount="..."}` (legacy; includes alias rows, so `sum()` over it counts twice)
   - `patefona_audience_now{channel="radio|kids",stream="eu|world|eu-warm|world-warm|kids|kids-warm"}`
     (one series per real mount, no aliases; open connections, not people)
   - `patefona_archive_last_segment_timestamp_seconds`
"""
from __future__ import annotations

import argparse
import json
import os
import re
import signal
import subprocess
import sys
import threading
import time
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path

ICECAST_BASE = os.environ.get("ICECAST_URL", "http://patefona-icecast:8000")
VM_IMPORT_URL = os.environ.get(
    "VM_IMPORT_URL", "http://observability-victoriametrics:8428/api/v1/import/prometheus"
)
ARCHIVE_DIR = Path(os.environ.get("ARCHIVE_DIR", "/archive"))
RADIO_DATA_DIR = Path(os.environ.get("RADIO_DATA_DIR", "/app/radio/data"))
HEALTH_FILE = Path(os.environ.get("AIRCHECK_HEALTH_FILE", "/tmp/aircheck-health.json"))

SILENCE_DB = os.environ.get("SILENCE_DB", "-50dB")
SILENCE_DUR_S = float(os.environ.get("SILENCE_DUR_S", "2"))
PUSH_EVERY_S = float(os.environ.get("PUSH_EVERY_S", "15"))
RETENTION_S = int(os.environ.get("RETENTION_DAYS", "7")) * 86400

SIL_START_RE = re.compile(r"silence_start:\s*([0-9.]+)")
SIL_END_RE = re.compile(r"silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)")

# (key, icecast_mount, exported_mount_labels, archive_tag_or_None, nowplaying_filename)
STREAMS = [
    ("eu_warm", "/radio-eu-warm.mp3", ["/radio-warm.mp3", "/radio-eu-warm.mp3"], "eu", "nowplaying-eu.json"),
    ("eu_clean", "/radio-eu.mp3", ["/radio.mp3", "/radio-eu.mp3"], None, "nowplaying-eu.json"),
    ("world_warm", "/radio-world-warm.mp3", ["/radio-world-warm.mp3"], "world", "nowplaying-world.json"),
    ("world_clean", "/radio-world.mp3", ["/radio-world.mp3"], None, "nowplaying-world.json"),
    ("kids_warm", "/radio-kids-warm.mp3", ["/radio-kids-warm.mp3"], "kids", "nowplaying-kids.json"),
    ("kids_clean", "/radio-kids.mp3", ["/radio-kids.mp3"], None, "nowplaying-kids.json"),
]

# Canonical audience identity per real mount. The geo-routed aliases (/radio.mp3, /radio-warm.mp3) never appear here.
AUDIENCE_LABELS = {
    "eu_warm": ("radio", "eu-warm"),
    "eu_clean": ("radio", "eu"),
    "world_warm": ("radio", "world-warm"),
    "world_clean": ("radio", "world"),
    "kids_warm": ("kids", "kids-warm"),
    "kids_clean": ("kids", "kids"),
}
if set(AUDIENCE_LABELS) != {spec[0] for spec in STREAMS}:
    raise RuntimeError("AUDIENCE_LABELS must cover exactly the STREAMS keys")


@dataclass
class StreamState:
    key: str
    mount: str
    labels: list[str]
    archive_tag: str | None
    np_file: str
    active: int = 0
    events_total: int = 0
    closed_seconds_total: float = 0.0
    active_since_mono: float | None = None
    connected: bool = False
    lock: threading.Lock = field(default_factory=threading.Lock)

    def snapshot(self, now_mono: float) -> tuple[int, float, int, bool]:
        with self.lock:
            extra = max(0.0, now_mono - self.active_since_mono) if (self.active and self.active_since_mono is not None) else 0.0
            return self.active, self.closed_seconds_total + extra, self.events_total, self.connected


def read_nowplaying(data_dir: Path, filename: str) -> dict:
    candidates = [data_dir / filename]
    # In deploy/compose.yaml only EU playout writes the legacy copy.
    if filename == "nowplaying-eu.json":
        candidates.append(data_dir / "nowplaying.json")
    for candidate in candidates:
        try:
            if not candidate.is_file():
                continue
            payload = json.loads(candidate.read_text())
        except (OSError, ValueError):
            continue
        if isinstance(payload, dict):
            return payload
    return {}


def append_jsonl(path: Path, obj: dict) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        with open(path, "a", encoding="utf-8") as f:
            f.write(json.dumps(obj, ensure_ascii=False) + "\n")
    except OSError as e:
        print(f"aircheck jsonl {path}: {e}", file=sys.stderr)


def parse_silence_line(line: str, st: StreamState, now_mono: float, now_utc: float,
                       archive_dir: Path, data_dir: Path) -> dict | None:
    """Update `st` from one ffmpeg stderr line; return event dict when a silence starts or ends."""
    m_start = SIL_START_RE.search(line)
    if m_start:
        with st.lock:
            st.active = 1
            st.events_total += 1
            # ffmpeg emits silence_start only once SILENCE_DUR_S has already elapsed
            st.active_since_mono = now_mono - SILENCE_DUR_S
            ev_num = st.events_total
        ev = {
            "ts": datetime.fromtimestamp(now_utc, timezone.utc).isoformat().replace("+00:00", "Z"),
            "epoch": round(now_utc, 3),
            "event": "silence_start",
            "mount": st.mount,
            "stream_pts": float(m_start.group(1)),
            "event_seq": ev_num,
            "nowplaying": read_nowplaying(data_dir, st.np_file),
        }
        append_jsonl(archive_dir / "silences.jsonl", ev)
        return ev

    m_end = SIL_END_RE.search(line)
    if m_end:
        dur = float(m_end.group(2))
        with st.lock:
            st.active = 0
            st.closed_seconds_total += dur
            st.active_since_mono = None
        ev = {
            "ts": datetime.fromtimestamp(now_utc, timezone.utc).isoformat().replace("+00:00", "Z"),
            "epoch": round(now_utc, 3),
            "event": "silence_end",
            "mount": st.mount,
            "stream_pts": float(m_end.group(1)),
            "duration_s": round(dur, 3),
            "nowplaying": read_nowplaying(data_dir, st.np_file),
        }
        append_jsonl(archive_dir / "silences.jsonl", ev)
        return ev
    return None


def ensure_day_dirs(archive_dir: Path, now_dt: datetime | None = None) -> None:
    base = (now_dt or datetime.now(timezone.utc)).date()
    for delta in (-1, 0, 1, 2):
        (archive_dir / (base + timedelta(days=delta)).isoformat()).mkdir(parents=True, exist_ok=True)


def ffmpeg_cmd(icecast_base: str, st: StreamState, archive_dir: Path) -> list[str]:
    url = f"{icecast_base.rstrip('/')}{st.mount}"
    cmd = [
        "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "info",
        "-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "5",
        "-rw_timeout", "15000000",
        "-i", url,
        "-af", f"silencedetect=n={SILENCE_DB}:d={SILENCE_DUR_S:g}",
    ]
    if st.archive_tag:
        pattern = str(archive_dir / f"%Y-%m-%d/%H-{st.archive_tag}.opus")
        cmd += [
            "-c:a", "libopus", "-b:a", "32k", "-vbr", "on", "-application", "audio",
            "-f", "segment", "-segment_time", "3600", "-segment_atclocktime", "1",
            "-reset_timestamps", "1", "-strftime", "1", pattern,
        ]
    else:
        cmd += ["-f", "null", "-"]
    return cmd


def worker_loop(st: StreamState, icecast_base: str, archive_dir: Path, data_dir: Path,
                stop_ev: threading.Event) -> None:
    while not stop_ev.is_set():
        ensure_day_dirs(archive_dir)
        cmd = ffmpeg_cmd(icecast_base, st, archive_dir)
        try:
            proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, bufsize=1)
        except OSError as e:
            print(f"aircheck spawn {st.mount}: {e}", file=sys.stderr)
            time.sleep(3.0)
            continue
        with st.lock:
            st.connected = True
        try:
            assert proc.stderr is not None
            for raw in proc.stderr:
                if stop_ev.is_set():
                    break
                parse_silence_line(raw, st, time.monotonic(), time.time(), archive_dir, data_dir)
        finally:
            with st.lock:
                if st.active and st.active_since_mono is not None:
                    st.closed_seconds_total += max(0.0, time.monotonic() - st.active_since_mono)
                st.active = 0
                st.active_since_mono = None
                st.connected = False
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    proc.kill()
        if not stop_ev.is_set():
            time.sleep(2.0)


def fetch_icecast_status(icecast_base: str) -> dict[str, dict]:
    """Return {mount_path: {'up': 1, 'listeners': external_listeners}} from /status-json.xsl."""
    url = f"{icecast_base.rstrip('/')}/status-json.xsl"
    req = urllib.request.Request(url)
    with urllib.request.urlopen(req, timeout=4) as r:
        body = json.loads(r.read())
    sources = body.get("icestats", {}).get("source") or []
    if isinstance(sources, dict):
        sources = [sources]
    monitored = {s[1] for s in STREAMS}
    out: dict[str, dict] = {}
    for s in sources:
        lu = str(s.get("listenurl") or "")
        m = "/" + lu.split("/", 3)[-1] if "://" in lu else lu
        raw_l = int(s.get("listeners") or 0)
        # subtract aircheck's own continuous probe connection on monitored mounts
        ext_l = max(0, raw_l - (1 if m in monitored else 0))
        out[m] = {"up": 1, "listeners": ext_l, "raw_listeners": raw_l}
    return out


def newest_archive_mtime(archive_dir: Path) -> float:
    newest = 0.0
    if not archive_dir.is_dir():
        return newest
    for p in archive_dir.glob("*/*.opus"):
        try:
            st = p.stat()
            if st.st_size > 0 and st.st_mtime > newest:
                newest = st.st_mtime
        except OSError:
            continue
    return newest


def prune_old_archives(archive_dir: Path, now_ts: float, retention_s: int = RETENTION_S) -> int:
    removed = 0
    if not archive_dir.is_dir():
        return 0
    cutoff = now_ts - retention_s
    for p in list(archive_dir.glob("*/*")):
        try:
            if p.is_file() and p.stat().st_mtime < cutoff:
                p.unlink()
                removed += 1
        except OSError:
            continue
    for d in list(archive_dir.glob("20??-??-??")):
        try:
            if d.is_dir() and not any(d.iterdir()):
                d.rmdir()
        except OSError:
            continue
    return removed


def format_prometheus(states: list[StreamState], ice_mounts: dict[str, dict],
                      last_seg_ts: float, now_mono: float) -> str:
    """Render Prometheus text exposition lines for VictoriaMetrics push."""
    lines: list[str] = []
    # Aggregate external listeners for geo-routed alias mounts (/radio.mp3, /radio-warm.mp3)
    clean_sum = sum(ice_mounts.get(m, {}).get("listeners", 0) for m in ("/radio-eu.mp3", "/radio-world.mp3"))
    warm_sum = sum(ice_mounts.get(m, {}).get("listeners", 0) for m in ("/radio-eu-warm.mp3", "/radio-world-warm.mp3"))

    for st in states:
        sil_active, sil_sec, sil_ev, proc_conn = st.snapshot(now_mono)
        ice_up = 1 if (st.mount in ice_mounts and proc_conn) else 0
        for label in st.labels:
            if label == "/radio.mp3":
                listeners = clean_sum
            elif label == "/radio-warm.mp3":
                listeners = warm_sum
            else:
                listeners = ice_mounts.get(st.mount, {}).get("listeners", 0)
            lines.append(f'patefona_stream_silence_active{{mount="{label}"}} {sil_active}')
            lines.append(f'patefona_stream_silence_seconds_total{{mount="{label}"}} {sil_sec:.2f}')
            lines.append(f'patefona_stream_silence_events_total{{mount="{label}"}} {sil_ev}')
            lines.append(f'patefona_stream_up{{mount="{label}"}} {ice_up}')
            lines.append(f'patefona_icecast_listeners{{mount="{label}"}} {listeners}')
    # Alias-free audience: one series per real mount, never `/radio.mp3` or `/radio-warm.mp3`, so `sum()` is the
    # number of open connections (not people). Unlike the legacy gauge above, a plain sum does not count twice.
    for st in states:
        channel, stream = AUDIENCE_LABELS[st.key]
        lines.append(
            f'patefona_audience_now{{channel="{channel}",stream="{stream}"}} {ice_mounts.get(st.mount, {}).get("listeners", 0)}'
        )
    lines.append(f"patefona_archive_last_segment_timestamp_seconds {int(round(last_seg_ts))}")
    return "\n".join(lines) + "\n"


def push_metrics(vm_url: str, payload: str) -> bool:
    req = urllib.request.Request(vm_url, data=payload.encode("utf-8"), method="POST",
                                 headers={"Content-Type": "text/plain; charset=utf-8"})
    try:
        with urllib.request.urlopen(req, timeout=5) as r:
            return 200 <= r.status < 300
    except Exception as e:  # noqa: BLE001
        print(f"aircheck vm push ({vm_url}): {e}", file=sys.stderr)
        return False


def health() -> bool:
    try:
        d = json.loads(HEALTH_FILE.read_text())
        return (time.time() - float(d["ts"]) < 60.0) and bool(d.get("ok"))
    except (OSError, ValueError, KeyError):
        return False


def main(argv=None) -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--health", action="store_true", help="exit 0 iff aircheck pushed healthy metrics within 60 s")
    a = ap.parse_args(argv)
    if a.health:
        sys.exit(0 if health() else 1)

    ensure_day_dirs(ARCHIVE_DIR)
    states = [StreamState(k, m, lbls, tag, npf) for k, m, lbls, tag, npf in STREAMS]
    stop_ev = threading.Event()

    def _stop(*_):
        stop_ev.set()

    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)

    threads = [
        threading.Thread(target=worker_loop, args=(st, ICECAST_BASE, ARCHIVE_DIR, RADIO_DATA_DIR, stop_ev), daemon=True)
        for st in states
    ]
    for th in threads:
        th.start()

    last_cue_key: dict[str, tuple] = {}
    last_prune = 0.0
    while not stop_ev.is_set():
        now = time.time()
        ensure_day_dirs(ARCHIVE_DIR)
        day_str = datetime.fromtimestamp(now, timezone.utc).strftime("%Y-%m-%d")
        for tag, npf in (("eu", "nowplaying-eu.json"), ("world", "nowplaying-world.json"), ("kids", "nowplaying-kids.json")):
            np = read_nowplaying(RADIO_DATA_DIR, npf)
            ck = (np.get("t"), np.get("ref"))
            if np and ck != last_cue_key.get(tag):
                last_cue_key[tag] = ck
                append_jsonl(ARCHIVE_DIR / day_str / f"tracks-{tag}.jsonl", {
                    "logged_at": datetime.fromtimestamp(now, timezone.utc).isoformat().replace("+00:00", "Z"),
                    **np,
                })

        if now - last_prune >= 3600:
            prune_old_archives(ARCHIVE_DIR, now)
            last_prune = now

        try:
            ice = fetch_icecast_status(ICECAST_BASE)
        except Exception as e:  # noqa: BLE001
            print(f"aircheck icecast status: {e}", file=sys.stderr)
            ice = {}

        seg_ts = newest_archive_mtime(ARCHIVE_DIR)
        payload = format_prometheus(states, ice, seg_ts, time.monotonic())
        pushed = push_metrics(VM_IMPORT_URL, payload)
        try:
            tmp = HEALTH_FILE.with_name(f".{HEALTH_FILE.name}.tmp")
            tmp.write_text(json.dumps({"ts": now, "ok": pushed and bool(ice), "seg_ts": seg_ts}) + "\n")
            tmp.replace(HEALTH_FILE)
        except OSError:
            pass

        stop_ev.wait(PUSH_EVERY_S)


if __name__ == "__main__":
    main()
