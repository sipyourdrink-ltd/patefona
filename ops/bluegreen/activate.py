#!/usr/bin/env python3
"""Host-installed frontend receiver. No code from an incoming release is run.

Local operator: bootstrap PREVIOUS_SHA once, or rollback EXPECTED_ACTIVE_SHA.
The restricted SSH command runs only receive, with a tar.gz on stdin.
All links stay within the existing, read-only-on-nginx /site bind mount.
"""
import fcntl
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import signal
import sys
import tarfile
import tempfile
import time
import urllib.error
import urllib.request
import uuid
from contextlib import contextmanager

SITE = Path("/srv/patefona/site")
CURRENT = ".pf-current"
RELEASES = ".pf-releases"
MAX_ARCHIVE = 32 * 1024**2
MAX_UNPACKED = 64 * 1024**2
SHA = re.compile(r"[a-f0-9]{40}")
ASSET = re.compile(r"assets/[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8}\.(?:js|css)(?:\.map)?")
HOMES = frozenset(("hi/index.html", "zh-hans/index.html"))
MUTABLE = frozenset((
    "index.html", "404.html", "sw.js", "sw.js.map", "manifest.webmanifest", "robots.txt",
    "fonts/OFL.txt", "fonts/PT_Sans-Narrow-Web-Bold.woff2", "fonts/PT_Sans-Narrow-Web-Regular.woff2",
    "fonts/PT_Serif-Web-Bold.woff2", "fonts/PT_Serif-Web-Italic.woff2", "fonts/PT_Serif-Web-Regular.woff2",
    "img/apple-touch-icon.png", "img/icon-192.png", "img/icon-512.png", "img/icon-maskable-512.png",
    "img/icon.svg", "legacy/hanukkah.css", "legacy/style.css",
))


def require(condition, message):
    if not condition:
        raise ValueError(message)


def allowed_path(name):
    return isinstance(name, str) and len(name) < 220 and (name in MUTABLE or name in HOMES or bool(ASSET.fullmatch(name)))


def validate_inventory(files):
    require(isinstance(files, dict) and MUTABLE <= files.keys(), "incomplete frontend")
    require(not HOMES.intersection(files) or HOMES <= files.keys(), "incomplete language pair")
    for name, digest in files.items():
        require(allowed_path(name), "unexpected path in frontend")
        require(isinstance(digest, str) and re.fullmatch(r"[0-9a-f]{64}", digest), "bad file digest")
    for ext in (".css", ".js"):
        require(any(n.startswith("assets/") and n.endswith(ext) for n in files), "missing JS or CSS")


def checked_sha(sha):
    require(isinstance(sha, str) and SHA.fullmatch(sha), "expected full lowercase SHA")
    return sha


def unique_pairs(pairs):
    mapping = dict(pairs)
    require(len(mapping) == len(pairs), "duplicate JSON key")
    return mapping


def manifest(body, bootstrap=False):
    meta = json.loads(body, object_pairs_hook=unique_pairs)
    require(isinstance(meta, dict) and set(meta) == {"sha", "previous", "files"}, "invalid release.json")
    checked_sha(meta["sha"])
    if not bootstrap or meta["previous"] is not None:
        checked_sha(meta["previous"])
    require(meta["previous"] != meta["sha"], "release cannot replace itself")
    validate_inventory(meta["files"])
    return meta


def digest(data):
    return hashlib.sha256(data).hexdigest()


def shell_entries(index, files):
    require(b'id="root"' in index, "missing React root")
    names = re.findall(r"""(?:src|href)=["']/((?:assets/)[^"']+)["']""", index.decode())
    require(all(n in files for n in names), "index references missing asset")
    for ext in (".js", ".css"):
        require(any(n.endswith(ext) for n in names), "missing React entry or stylesheet")
    return names


def validate_shell(index, worker, files):
    entries = shell_entries(index, files)
    # Serwist includes lazy routes and HLS chunks that index.html never names.
    # Recognize the generated URL literals without executing the incoming worker.
    precached = set(re.findall(
        r"""(?:\burl|["']url["'])\s*:\s*["'`](?:\.?/)?(assets/[^"'`]+)["'`]""",
        worker.decode(),
    ))
    require(precached.issubset(files), "worker precaches missing asset")
    require(precached.issuperset(entries), "worker missing shell entries")


def unpack(stream):
    body = stream.read(MAX_ARCHIVE + 1)
    require(len(body) <= MAX_ARCHIVE, "compressed size limit")
    with gzip.GzipFile(fileobj=io.BytesIO(body)) as gz:
        raw = gz.read(MAX_UNPACKED + 1)
    require(len(raw) <= MAX_UNPACKED, "uncompressed size limit")
    entries = {}
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:") as archive:
        for member in archive:
            name = member.name
            require(member.type in (tarfile.REGTYPE, tarfile.AREGTYPE) and member.sparse is None
                    and 0 < member.size <= MAX_UNPACKED, "expected ordinary nonempty file")
            require(name not in entries and len(entries) < 512, "duplicate or excessive archive entries")
            require(name == "release.json" or (name.startswith("dist/") and allowed_path(name[5:])),
                    "unapproved archive entry")
            entries[name] = archive.extractfile(member).read()
    require("release.json" in entries, "missing release.json")
    meta = manifest(entries.pop("release.json"))
    files = {n[5:]: data for n, data in entries.items()}
    require(meta["files"] == {n: digest(data) for n, data in files.items()}, "archive inventory mismatch")
    for name in {"index.html"} | HOMES.intersection(files):
        validate_shell(files[name], files["sw.js"], meta["files"])
    return meta, files


def directory(path):
    require(path.is_dir() and not path.is_symlink(), "expected a real directory: " + str(path))


def read_file(path):
    require(path.is_file() and not path.is_symlink() and path.stat().st_size, "invalid file: " + str(path))
    return path.read_bytes()


@contextmanager
def locked(site):
    directory(site)
    with os.fdopen(os.open(site / ".pf-lock", os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW, 0o600), "wb") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        for name in ("assets", "fonts", "img", "legacy"):
            directory(site / name)
        yield


def read_release(site, sha):
    folder = site / RELEASES / checked_sha(sha)
    directory(folder)
    directory(folder / "dist")
    meta = manifest(read_file(folder / "release.json"), bootstrap=True)
    require(meta["sha"] == sha, "release directory mismatch")
    for name, expected in meta["files"].items():
        path = folder / "dist" / name
        directory(path.parent)
        require(digest(read_file(path)) == expected, "changed release file: " + name)
    worker = read_file(folder / "dist/sw.js")
    for name in {"index.html"} | HOMES.intersection(meta["files"]):
        validate_shell(read_file(folder / "dist" / name), worker, meta["files"])
    return meta


def stage(site, meta, files):
    releases = site / RELEASES
    directory(releases)
    target = releases / meta["sha"]
    if not os.path.lexists(target):
        with tempfile.TemporaryDirectory(dir=releases) as tmp:
            folder = Path(tmp) / "staged"
            for name, data in files.items():
                path = folder / "dist" / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(data)
            (folder / "release.json").write_text(json.dumps(meta, sort_keys=True))
            folder.rename(target)
    require(read_release(site, meta["sha"]) == meta, "immutable release already exists with different contents")
    for name, expected in meta["files"].items():
        if ASSET.fullmatch(name):
            # Old worker caches and old browser tabs still reference these names.
            public = site / name
            if not os.path.lexists(public):
                os.link(target / "dist" / name, public)
            require(digest(read_file(public)) == expected, "asset collision: " + name)


def atomic_link(path, target):
    temp = path.with_name(".pf-next-" + uuid.uuid4().hex)
    temp.symlink_to(target)
    try:
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def point(site, sha):
    atomic_link(site / CURRENT, f"{RELEASES}/{checked_sha(sha)}/dist")


def current_sha(site):
    directory(site / RELEASES)
    link = site / CURRENT
    require(link.is_symlink(), "operator bootstrap required")
    matched = re.fullmatch(r"\.pf-releases/([a-f0-9]{40})/dist", os.readlink(link))
    require(matched, "invalid active pointer")
    return matched[1]


def edge_link(name):
    return os.path.relpath(Path(CURRENT) / name, Path(name).parent)


def verify_links(site, meta):
    for name in MUTABLE | HOMES.intersection(meta["files"]):
        path = site / name
        directory(path.parent)
        require(path.is_symlink() and os.readlink(path) == edge_link(name), "unmanaged site file: " + name)
    for name, expected in meta["files"].items():
        if ASSET.fullmatch(name):
            require(digest(read_file(site / name)) == expected, "public asset changed: " + name)


def bootstrap(site, sha):
    """Install relative links one by one, each serving the identical old bytes."""
    checked_sha(sha)
    with locked(site):
        (site / RELEASES).mkdir(exist_ok=True)
        if os.path.lexists(site / CURRENT):
            # Resume a partially completed local bootstrap without taking over a live release.
            require(current_sha(site) == sha, "already initialized with a different release")
            meta = read_release(site, sha)
            require(meta["previous"] is None, "already in service")
        else:
            files = {n: read_file(site / n) for n in MUTABLE}
            for name in HOMES:
                path = site / name
                if os.path.lexists(path.parent):
                    directory(path.parent)
                    if os.path.lexists(path):
                        files[name] = read_file(path)
            for path in (site / "assets").iterdir():
                if ASSET.fullmatch("assets/" + path.name):
                    files["assets/" + path.name] = read_file(path)
            meta = {"sha": sha, "previous": None, "files": {n: digest(b) for n, b in files.items()}}
            validate_inventory(meta["files"])
            validate_shell(files["index.html"], files["sw.js"], meta["files"])
            stage(site, meta, files)
            point(site, sha)
        for name in sorted(MUTABLE | HOMES.intersection(meta["files"])):
            path = site / name
            directory(path.parent)
            if not path.is_symlink():
                require(digest(read_file(path)) == meta["files"][name], "bootstrap bytes drifted")
                atomic_link(path, edge_link(name))
        verify_links(site, meta)
        canary(site, meta)
        return {"bootstrapped": sha}


def http_get(route):
    url = "https://patefona.com" + route + "?release_probe=" + uuid.uuid4().hex
    request = urllib.request.Request(url, headers={
        "User-Agent": "Patefona-release-verifier/1 (+https://github.com/sipyourdrink-ltd/patefona)",
        "Cache-Control": "no-cache", "Accept-Encoding": "identity",
    })
    try:
        with urllib.request.urlopen(request, timeout=8) as response:
            require(response.geturl() == url and response.status == 200, "unexpected response on " + route)
            return digest(response.read(MAX_UNPACKED + 1))
    except urllib.error.HTTPError as error:
        if error.code == 404 and error.geturl() == url:
            return None
        raise


def canary(site, meta):
    files = meta["files"]
    names = shell_entries((site / "index.html").read_bytes(), files)
    probes = {"/" + n: files[n] for n in ["index.html", "sw.js", "manifest.webmanifest", *names]}
    probes.update({route: files["index.html"] for route in ("/", "/air", "/studio")})
    for name in HOMES.intersection(files):
        probes["/" + name.removesuffix("index.html")] = files[name]
    probes["/assets/__pf_missing__.js"] = None
    for attempt in range(3):
        try:
            for route, expected in probes.items():
                require(http_get(route) == expected, "served content mismatch: " + route)
            return
        except (OSError, ValueError):
            if attempt == 2:
                raise
            time.sleep(2)


def switch(site, old, new):
    verify_links(site, old)
    # Older releases have no localized entries. Only introduce links at empty
    # destinations. Never replace an existing operator file or follow a parent link.
    for name in sorted(HOMES.intersection(new["files"]) - old["files"].keys()):
        path = site / name
        path.parent.mkdir(exist_ok=True)
        directory(path.parent)
        if not os.path.lexists(path):
            path.symlink_to(edge_link(name))
    verify_links(site, new)
    require(current_sha(site) == old["sha"], "active release changed during staging")
    try:
        point(site, new["sha"])
        canary(site, new)
    except BaseException as failure:
        if current_sha(site) != new["sha"]:
            raise
        point(site, old["sha"])
        try:
            canary(site, old)
        except Exception as recovery:
            raise RuntimeError(f"restored {old['sha']} but recovery probe failed: {recovery}") from failure
        raise RuntimeError(f"canary failed: {failure}. Restored and verified {old['sha']}") from failure
    return {"active": new["sha"], "previous": old["sha"], "verified": True}


def receive(site, stream):
    new, files = unpack(stream)
    with locked(site):
        old = read_release(site, current_sha(site))
        require(new["previous"] == old["sha"], "stale expected predecessor")
        verify_links(site, old)
        stage(site, new, files)
        return switch(site, old, new)


def rollback(site, expected):
    with locked(site):
        require(current_sha(site) == checked_sha(expected), "unexpected active release")
        active = read_release(site, expected)
        require(active["previous"], "no predecessor")
        return switch(site, active, read_release(site, active["previous"]))


def main(args):
    if args == ["receive"]:
        require(not os.environ.get("SSH_ORIGINAL_COMMAND"), "no remote arguments allowed")
        return receive(SITE, sys.stdin.buffer)
    if len(args) == 2 and args[0] in ("bootstrap", "rollback"):
        require("SSH_ORIGINAL_COMMAND" not in os.environ, "local operator command only")
        return (bootstrap if args[0] == "bootstrap" else rollback)(SITE, args[1])
    raise ValueError("expected: receive | bootstrap CURRENT_SHA | rollback EXPECTED_ACTIVE_SHA")


def interrupted(signum, _frame):
    # Treat a dropped SSH connection during the post-switch probe as a failure.
    # A hard kill or power loss still needs explicit operator verification.
    raise SystemExit(128 + signum)


if __name__ == "__main__":
    signal.signal(signal.SIGHUP, interrupted)
    signal.signal(signal.SIGTERM, interrupted)
    try:
        print(json.dumps(main(sys.argv[1:])))
    except (ValueError, OSError, RuntimeError, tarfile.TarError, EOFError) as error:
        print(f"frontend release failed: {error}", file=sys.stderr)
        sys.exit(1)
