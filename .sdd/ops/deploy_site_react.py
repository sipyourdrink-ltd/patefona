"""Prepare or apply an additive Patefona site overlay.

check validates the local dist. dry-run itemizes changes without writing the host.
save captures a fresh, immutable code snapshot. deploy first saves the current
site, overlays dist, then checks the served routes, worker and manifest.
rollback [snapshot-ID] overlays the selected snapshot (latest by default).
Runtime inputs are excluded in both directions. Old hashed assets stay available
to cached clients. Nginx configuration installation and rollback are separate.
"""

import fcntl
import hashlib
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import uuid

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
ENTRY_FILES = ("index.html", "sw.js", "manifest.webmanifest")
# Caddy serves the mixer's JSON-RPC endpoint at /mcp on the public origin.
PUBLIC_SHELL_ROUTES = (
    "/air", "/shelf", "/shelf/OST1", "/find", "/studio", "/showcase", "/hanukkah",
    "/about", "/pricing", "/streams", "/terms", "/privacy", "/credits",
)
MISSING_ROUTES = ("/__patefona_missing__", "/assets/__patefona_missing__.js", "/api/__patefona_missing__")
KEY_RE = re.compile(r"(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9]{20,})")
ENTRY_RE = re.compile(r"""<script\b[^>]*\bsrc=["'](/assets/[\w.-]+\.js)["']""")


def react_entry(site):
    shell = (site / "index.html").read_text(errors="replace")
    if 'id="root"' not in shell:
        return None
    match = ENTRY_RE.search(shell)
    if not match or not (site / match.group(1).lstrip("/")).is_file():
        raise ValueError("React index must reference an existing script in /assets/")
    return match.group(1)


def require_entries(site):
    for name in ENTRY_FILES:
        path = site / name
        if path.is_symlink() or not path.is_file() or not path.stat().st_size:
            raise ValueError(f"Missing or invalid site file: {name}")


def check() -> int:
    try:
        require_entries(DIST)
        if react_entry(DIST) is None:
            raise ValueError("dist/index.html must reference a built React entry in /assets/")
        for path in DIST.rglob("*"):
            if path.is_symlink():
                raise ValueError(f"Build contains a symlink: {path.relative_to(DIST)}")
            if path.is_file() and path.suffix in {".js", ".html", ".css", ".json"}:
                if KEY_RE.search(path.read_text(errors="ignore")):
                    print(f"Key-shaped string in {path.relative_to(DIST)}", file=sys.stderr)
                    return 3
    except (OSError, ValueError) as error:
        print(error, file=sys.stderr)
        return 2
    print("check OK")
    return 0


def rsync_command(source: pathlib.Path, destination: str, *, dry: bool = False) -> list[str]:
    # Checksums also catch same-size worker/manifest updates with identical mtimes.
    return ["rsync", "-az", "--checksum", "--delay-updates", "--itemize-changes", *EXCL,
            *(["-n"] if dry else []), str(source.resolve()) + "/", destination]


def inventory(site):
    files = {}
    for path in site.rglob("*"):
        name = path.relative_to(site).as_posix()
        if path.is_symlink():
            files[name] = "link:" + os.readlink(path)
        elif path.is_file():
            digest = hashlib.sha256()
            with path.open("rb") as stream:
                for block in iter(lambda: stream.read(1024 * 1024), b""):
                    digest.update(block)
            files[name] = digest.hexdigest()
    return files


def save() -> int:
    ROLLBACK.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROLLBACK, prefix=".capturing-") as tmp:
        stage = pathlib.Path(tmp)
        snapshot = stage / "snapshot"
        site = snapshot / "site"
        site.mkdir(parents=True)
        rc = subprocess.call(["rsync", "-az", *EXCL, DEST, str(site) + "/"])
        if rc:
            return rc
        require_entries(site)
        react_entry(site)  # An existing React release must also have its entry asset.
        receipt = {"destination": DEST, "files": inventory(site)}
        (snapshot / "receipt.json").write_text(json.dumps(receipt, sort_keys=True))
        name = "snapshot-" + uuid.uuid4().hex
        snapshot.rename(ROLLBACK / name)
        pointer = stage / "current"
        pointer.write_text(name + "\n")
        pointer.replace(ROLLBACK / "current")
    print(f"Saved snapshot {name}")
    return 0


def rollback_site(name):
    if name is None:
        name = (ROLLBACK / "current").read_text().strip()
    if not re.fullmatch(r"snapshot-[0-9a-f]{32}", name):
        raise ValueError("Invalid rollback snapshot ID")
    snapshot = ROLLBACK / name
    site = snapshot / "site"
    require_entries(site)
    receipt = json.loads((snapshot / "receipt.json").read_text())
    if receipt != {"destination": DEST, "files": inventory(site)}:
        raise ValueError("Snapshot destination or files do not match its receipt")
    return site


def head_check(site) -> int:
    index = (site / "index.html").read_bytes()
    expected = {"/": index}
    entry = react_entry(site)
    if entry:
        expected.update(dict.fromkeys(PUBLIC_SHELL_ROUTES, index))
        expected[entry] = (site / entry.lstrip("/")).read_bytes()
    for name in ENTRY_FILES[1:]:
        expected["/" + name] = (site / name).read_bytes()

    for path, body in [*expected.items(), *((route, None) for route in MISSING_ROUTES)]:
        url = URL.rstrip("/") + path
        request = urllib.request.Request(url, headers={"Cache-Control": "no-cache"})
        try:
            with urllib.request.urlopen(request, timeout=10) as response:
                if body is None or response.geturl() != url or response.read(len(body) + 1) != body:
                    print(f"GET {path} returned an unexpected response", file=sys.stderr)
                    return 4
        except urllib.error.HTTPError as error:
            if body is None and error.code == 404 and error.geturl() == url:
                continue
            print(f"GET {path} returned HTTP {error.code}", file=sys.stderr)
            return 4
        except (OSError, ValueError) as error:
            print(f"GET {path} failed: {error}", file=sys.stderr)
            return 5
    print("Served site, PWA and missing-route checks passed")
    return 0


def main() -> int:
    args = sys.argv[1:] or ["check"]
    cmd = args[0]
    if cmd not in {"check", "save", "dry-run", "deploy", "rollback"} or len(args) > (2 if cmd == "rollback" else 1):
        print(__doc__, file=sys.stderr)
        return 1
    if cmd in {"check", "dry-run", "deploy"}:
        rc = check()
        if cmd == "check" or rc:
            return rc
    try:
        with LOCK.open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            if cmd == "dry-run":
                return subprocess.call(rsync_command(DIST, DEST, dry=True))
            if cmd in {"save", "deploy"}:
                rc = save()
                if cmd == "save" or rc:
                    return rc
            source = rollback_site(args[1] if len(args) == 2 else None) if cmd == "rollback" else DIST
            rc = subprocess.call(rsync_command(source, DEST))
            return rc or head_check(source)
    except (OSError, ValueError) as error:
        print(error, file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
