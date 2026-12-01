"""Jingle drop zone -> manifest.

Drop audio files into site/jingles/ named  <kind>__<lang>__<name>[__<program>].<ext>
  kind: station_id | sweeper | liner | program_intro
  lang: ru | en | any
  program (only for program_intro): a program id from rotator/station.json, e.g. nep
Examples: station_id__ru__vot-eto-da.mp3 · sweeper__en__no-skip.mp3 · program_intro__ru__gramophone__nep.mp3

    python3 -I rotator/jingles.py scan            # write site/jingles/jingles.json
    python3 -I rotator/jingles.py trim FILE --max 12 --out site/jingles/station_id__ru__x.mp3
        # cut a long Suno render to its first N seconds with a short fade-out (ffmpeg)

After scan, rebuild the schedule: the manifest hash is part of the schedule inputs.
"""
import argparse
import hashlib
import json
import subprocess
import sys
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
DIR = APP / "site/jingles"
KINDS = {"station_id", "sweeper", "liner", "program_intro"}
LANGS = {"ru", "en", "any"}
EXTS = {".mp3", ".m4a", ".ogg", ".opus", ".wav"}


def duration(p: Path) -> float:
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(p)],
                         capture_output=True, text=True, check=True)
    return round(float(out.stdout.strip()), 2)


def scan(dir_: Path) -> list[dict]:
    items, problems = [], []
    for p in sorted(dir_.iterdir()):
        if p.suffix.lower() not in EXTS:
            continue
        parts = p.stem.split("__")
        if len(parts) not in (3, 4) or parts[0] not in KINDS or parts[1] not in LANGS:
            problems.append(f"skip {p.name}: expected <kind>__<lang>__<name>[__<program>]")
            continue
        if len(parts) == 4 and parts[0] != "program_intro":
            problems.append(f"skip {p.name}: only program_intro takes a program id")
            continue
        d = duration(p)
        if d > 30:
            problems.append(f"warn {p.name}: {d}s is long for a jingle; see `trim`")
        items.append({
            "id": p.stem,
            "file": f"jingles/{p.name}",
            "kind": parts[0],
            "lang": parts[1],
            "program": parts[3] if len(parts) == 4 else None,
            "dur": d,
            "sha256": hashlib.sha256(p.read_bytes()).hexdigest(),
        })
    for line in problems:
        print(line, file=sys.stderr)
    return items


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("scan")
    t = sub.add_parser("trim")
    t.add_argument("file", type=Path)
    t.add_argument("--max", type=float, default=12)
    t.add_argument("--start", type=float, default=0, help="skip the first N seconds (Suno intros)")
    t.add_argument("--out", type=Path, required=True)
    a = ap.parse_args()
    if a.cmd == "scan":
        DIR.mkdir(parents=True, exist_ok=True)
        items = scan(DIR)
        (DIR / "jingles.json").write_text(json.dumps({"jingles": items}, ensure_ascii=False, indent=1, sort_keys=True) + "\n")
        print(f"{len(items)} jingles -> {DIR / 'jingles.json'}")
    else:
        # the fade must end where the cut ends, also when the render is shorter than --max
        length = max(0.5, min(a.max, duration(a.file) - a.start))
        fade = min(1.5, length / 4)
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", str(a.start), "-i", str(a.file), "-t", str(length),
                        "-af", f"afade=t=out:st={length - fade}:d={fade},loudnorm=I=-16:TP=-1.5",
                        str(a.out)], check=True)
        print(f"{a.out} ({duration(a.out)}s)")


if __name__ == "__main__":
    main()
