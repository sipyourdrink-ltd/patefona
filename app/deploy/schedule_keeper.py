"""Keep both schedules (site video broadcast + Icecast radio) at least MIN_AHEAD days ahead, on the host.

    python3 -I deploy/schedule_keeper.py [--once]       # container `scheduler` in compose.yaml

The rotator is deterministic from the station epoch, so rebuilding from the epoch with the same catalog
reproduces every existing day byte for byte and only appends new ones; a changed catalog arrives with a
fresh local build through deploy/sync.sh anyway. Without this the stream falls silent when the last
built day ends. Writes are atomic (rotator.atomic_write), so playout and the site never read half a file.
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import time
from datetime import date, datetime, timezone
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
MIN_AHEAD_DAYS = 14
BUILD_AHEAD_DAYS = 28
EVERY_S = 6 * 3600

STATIONS = [  # (station, catalog, schedule dir, rights_scope)
    (APP / "rotator/station.json", APP / "site/data/catalog.json", APP / "site/data/schedule", "all"),
    (APP / "radio/station.json", APP / "radio/data/catalog.json", APP / "radio/data/schedule", "all"),
    (APP / "radio/station.json", APP / "radio/data/catalog.json", APP / "radio/data/schedule-world", "world"),
    (APP / "radio/station-kids.json", APP / "radio/data/catalog-kids.json", APP / "radio/data/schedule-kids", "world"),
]


def days_ahead(out: Path) -> float:
    try:
        idx = json.loads((out / "index.json").read_text())
        return (idx["days"][-1]["end"] - time.time()) / 86400
    except (OSError, ValueError, KeyError, IndexError):
        return -1.0


def keep(station: Path, catalog: Path, out: Path, rights_scope: str = "all") -> str:
    """Append days only. The rebuild goes to a scratch dir first; it is installed only if every day already
    deployed comes out byte-identical (same rotator, catalog, station and jingles as the last sync). Anything
    else would fork the published hash chain, so it is refused and logged for the next deploy to fix."""
    name = f"{out.parent.parent.name}/{out.name}"
    ahead = days_ahead(out)
    if ahead >= MIN_AHEAD_DAYS:
        return f"{name}: {ahead:.1f} days ahead, ok"
    st = json.loads(station.read_text())
    manifest = (station.parent / st.get("jingles", "")).resolve() if st.get("jingles") else None
    if manifest is not None and not manifest.is_file():  # rotator would silently fall back to synthetic chimes
        return f"{name}: REFUSED, jingle manifest {manifest} missing"
    epoch = date.fromisoformat(st["epoch"])
    days = (datetime.now(timezone.utc).date() - epoch).days + BUILD_AHEAD_DAYS
    scratch = out.parent / f".{out.name}.keeper"
    shutil.rmtree(scratch, ignore_errors=True)
    cmd = [sys.executable, "-I", str(APP / "rotator/rotator.py"),
           "--station", str(station), "--catalog", str(catalog), "--rights-scope", rights_scope]
    b = subprocess.run(cmd + ["--out", str(scratch), "build", "--days", str(days)], capture_output=True, text=True)
    if b.returncode != 0:
        return f"{name}: REFUSED, build rc={b.returncode} {(b.stderr or b.stdout).strip()[-200:]}"
    for f in sorted(out.glob("2*.json")):
        new = scratch / f.name
        if new.is_file() and new.read_bytes() != f.read_bytes():
            return f"{name}: REFUSED, rebuild differs from the deployed {f.name} (inputs changed without a sync)"
    added = 0
    for f in sorted(scratch.glob("2*.json")):
        if not (out / f.name).is_file():
            shutil.copyfile(f, out / f".{f.name}.tmp")
            (out / f".{f.name}.tmp").replace(out / f.name)
            added += 1
    shutil.copyfile(scratch / "index.json", out / ".index.json.tmp")  # the index last: readers see whole days only
    (out / ".index.json.tmp").replace(out / "index.json")
    shutil.rmtree(scratch, ignore_errors=True)
    v = subprocess.run(cmd + ["--out", str(out), "verify"], capture_output=True, text=True)
    return f"{name}: was {ahead:.1f} days ahead; added {added} days; verify rc={v.returncode}"


def main(argv=None) -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--once", action="store_true")
    a = ap.parse_args(argv)
    while True:
        for st, cat, out, scope in STATIONS:
            if st.is_file() and cat.is_file():
                print(f"{datetime.now(timezone.utc):%Y-%m-%dT%H:%MZ} {keep(st, cat, out, scope)}", flush=True)
        if a.once:
            return
        time.sleep(EVERY_S)


if __name__ == "__main__":
    main()
