"""YouTube candidate lookup + embeddability check via yt-dlp (no API quota).

    python3 -I tools/yt_lookup.py search "query" [n=5]      -> id | duration s | channel | title
    python3 -I tools/yt_lookup.py check ID [ID ...]         -> id | embeddable | availability | duration | channel | title
`embeddable` = yt-dlp playable_in_embed; region/rights blocks are only caught later by tools/embed_probe.py.
"""
import json
import subprocess
import sys

YT = "/opt/homebrew/bin/yt-dlp"


def run(args):
    r = subprocess.run([YT, "--no-update", "--no-warnings", *args], capture_output=True, text=True, check=False)
    return [json.loads(line) for line in r.stdout.splitlines() if line.startswith("{")]


def main():
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    if sys.argv[1] == "search":
        n = int(sys.argv[3]) if len(sys.argv) > 3 else 5
        for v in run(["--flat-playlist", "-j", f"ytsearch{n}:{sys.argv[2]}"]):
            print(f"{v['id']} | {v.get('duration')} | {v.get('channel')} | {v.get('title')}")
    else:
        for vid in sys.argv[2:]:
            res = run(["-j", "--skip-download", f"https://www.youtube.com/watch?v={vid}"])
            if not res:
                print(f"{vid} | UNAVAILABLE")
            for v in res:
                print(f"{vid} | {v.get('playable_in_embed')} | {v.get('availability')} | {v.get('duration')} | {v.get('channel')} | {v.get('title')}")


if __name__ == "__main__":
    main()
