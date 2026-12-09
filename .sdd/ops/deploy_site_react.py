"""Ship the Patefona React site (dist/) to the live host without touching scheduler data.

  python3 -I .sdd/ops/deploy_site_react.py check     # refuse on a key-shaped string or missing dist/
  python3 -I .sdd/ops/deploy_site_react.py save      # host site code -> .sdd/ops/rollback-react-site/
  python3 -I .sdd/ops/deploy_site_react.py dry-run   # rsync -n --delete
  python3 -I .sdd/ops/deploy_site_react.py deploy    # rsync for real, then GET https://patefona.com/
  python3 -I .sdd/ops/deploy_site_react.py rollback  # put saved code back

Host: ssh alias vps-deploy, /srv/patefona/site, served by the `web` container (nginx) behind Caddy.
Runtime data, media and verification keys are excluded from both transfer and
deletion. This script always resolves dist/ from the repository, not the caller's
working directory. `check` is local only; every other mode contacts the host.
"""
import os
import pathlib
import re
import subprocess
import sys
import urllib.request
import fcntl

ROOT = pathlib.Path(__file__).resolve().parents[2]
DIST = ROOT / "dist"
HOST = os.environ.get("PATEFONA_SSH", "vps-deploy")
DEST = f"{HOST}:/srv/patefona/site/"
ROLLBACK = ROOT / ".sdd/ops/rollback-react-site"
URL = "https://patefona.com/"
LOCK = pathlib.Path("/tmp/patefona-sync.lock")
PROTECTED_PATHS = (
    "/data/", "/jingles/", "/idents/", "/media/", "/covers/",
    "/.well-known/", "/nowplaying*.json", "/status-json.xsl", ".DS_Store",
)
EXCL = [part for pattern in PROTECTED_PATHS for part in ("--exclude", pattern)]

KEY_RE = re.compile(r"(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9]{20,})")


def check() -> int:
    if not DIST.is_dir():
        print("dist/ missing — run `pnpm build` first", file=sys.stderr)
        return 2
    index = DIST / "index.html"
    if not index.is_file() or not (DIST / "assets").is_dir():
        print("dist/ is not a Vite build — index.html and assets/ are required", file=sys.stderr)
        return 2
    shell = index.read_text(errors="ignore")
    if 'id="root"' not in shell or not re.search(r'src="/assets/[^"?]+\.js', shell):
        print("dist/index.html is not the built React entrypoint", file=sys.stderr)
        return 2
    for path in DIST.rglob("*"):
        if path.is_file() and path.suffix in {".js", ".html", ".css", ".json"}:
            text = path.read_text(errors="ignore")
            if KEY_RE.search(text):
                print(f"key-shaped string in {path}", file=sys.stderr)
                return 3
    print("check OK")
    return 0


def rsync_command(source: pathlib.Path, destination: str, *, dry: bool = False) -> list[str]:
    # A trailing slash copies the build contents into site/, never site/dist/.
    return [
        "rsync", "-az", "--delete", "--delay-updates",
        *EXCL,
        *(["-n"] if dry else []),
        str(source.resolve()) + "/", destination,
    ]


def rsync(dry: bool) -> int:
    rc = check()
    if rc:
        return rc
    with LOCK.open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        return subprocess.call(rsync_command(DIST, DEST, dry=dry))


def save() -> int:
    ROLLBACK.mkdir(parents=True, exist_ok=True)
    return subprocess.call(["rsync", "-az", *EXCL, DEST, str(ROLLBACK) + "/"])


def head_check(*, expect_react: bool = True) -> int:
    try:
        with urllib.request.urlopen(URL, timeout=10) as r:
            body = r.read().decode("utf-8", "ignore")
            if 'id="root"' in body or (not expect_react and 'id="set"' in body):
                print("GET / OK — expected site shell present")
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
        if not (ROLLBACK / "index.html").is_file():
            print("rollback snapshot missing — refusing an empty --delete sync", file=sys.stderr)
            return 2
        with LOCK.open("w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            rc = subprocess.call(rsync_command(ROLLBACK, DEST))
        if rc:
            return rc
        return head_check(expect_react=False)
    print(__doc__)
    return 1


if __name__ == "__main__":
    sys.exit(main())
