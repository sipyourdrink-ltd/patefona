"""Ship the Patefona React site (dist/) to the live host without touching scheduler data.

  python3 -I .sdd/ops/deploy_site_react.py check     # refuse on a key-shaped string or missing dist/
  python3 -I .sdd/ops/deploy_site_react.py save      # host site code -> .sdd/ops/rollback-react-site/
  python3 -I .sdd/ops/deploy_site_react.py dry-run   # rsync -n --delete
  python3 -I .sdd/ops/deploy_site_react.py deploy    # rsync for real, then GET https://patefona.com/
  python3 -I .sdd/ops/deploy_site_react.py rollback  # put saved code back

Host: ssh alias vps-deploy, /srv/patefona/site, served by the `web` container (nginx) behind Caddy.
data/ and jingles/ are excluded so --delete never touches scheduler output.
"""
import os
import pathlib
import re
import subprocess
import sys
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[2]
DIST = ROOT / "dist"
HOST = os.environ.get("PATEFONA_SSH", "vps-deploy")
DEST = f"{HOST}:/srv/patefona/site/"
ROLLBACK = ROOT / ".sdd/ops/rollback-react-site"
URL = "https://patefona.com/"
LOCK = pathlib.Path("/tmp/patefona-sync.lock")
EXCL = ["--exclude", "data/", "--exclude", "jingles/", "--exclude", ".DS_Store"]

KEY_RE = re.compile(r"(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9]{20,})")


def check() -> int:
    if not DIST.is_dir():
        print("dist/ missing — run `pnpm build` first", file=sys.stderr)
        return 2
    for path in DIST.rglob("*"):
        if path.is_file() and path.suffix in {".js", ".html", ".css", ".json"}:
            text = path.read_text(errors="ignore")
            if KEY_RE.search(text):
                print(f"key-shaped string in {path}", file=sys.stderr)
                return 3
    print("check OK")
    return 0


def rsync(dry: bool) -> int:
    cmd = [
        "rsync", "-az", "--delete", "--delay-updates",
        *EXCL,
        *(["-n"] if dry else []),
        f"{DIST}/", DEST,
    ]
    with LOCK.open("w") as lock:
        return subprocess.call(cmd)


def save() -> int:
    ROLLBACK.mkdir(parents=True, exist_ok=True)
    return subprocess.call(["rsync", "-az", *EXCL, DEST, str(ROLLBACK) + "/"])


def head_check() -> int:
    try:
        with urllib.request.urlopen(URL, timeout=10) as r:
            body = r.read().decode("utf-8", "ignore")
            if 'id="root"' in body or 'src="/src/main.tsx"' in body or "/assets/main-" in body:
                print("GET / OK — React shell present")
                return 0
            print("GET / returned unexpected markup", file=sys.stderr)
            return 4
    except Exception as e:
        print(f"GET / failed: {e}", file=sys.stderr)
        return 5


def main() -> int:
    cmd = sys.argv[1] if len(sys.argv) > 1 else "check"
    if cmd == "check":
        return check()
    if cmd == "save":
        return save()
    if cmd == "dry-run":
        return rsync(dry=True)
    if cmd == "deploy":
        rc = check()
        if rc:
            return rc
        rc = rsync(dry=False)
        if rc:
            return rc
        return head_check()
    if cmd == "rollback":
        rc = subprocess.call(["rsync", "-az", "--delete", *EXCL, str(ROLLBACK) + "/", DEST])
        if rc:
            return rc
        return head_check()
    print(__doc__)
    return 1


if __name__ == "__main__":
    sys.exit(main())
