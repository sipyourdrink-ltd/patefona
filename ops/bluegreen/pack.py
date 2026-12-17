"""Package only the built React frontend, then validate it using the receiver."""
import gzip
import io
import json
from pathlib import Path
import sys
import tarfile

if __package__:
    from . import activate as receiver
else:
    import activate as receiver


def build(root, sha, previous):
    receiver.directory(root)
    files = {}
    for path in sorted(root.rglob("*")):
        receiver.require(not path.is_symlink(), "symlink in build output")
        name = path.relative_to(root).as_posix()
        if path.is_dir() or name == "sitemap.xml" or name.startswith("data/"):
            continue
        receiver.require(receiver.allowed_path(name), f"unexpected output: {name}")
        # Source maps can vary by checkout path for the same content-hashed asset.
        if name.startswith("assets/") and name.endswith(".map"):
            continue
        files[name] = receiver.read_file(path)
    meta = {"sha": sha, "previous": previous, "files": {n: receiver.digest(b) for n, b in files.items()}}
    body = json.dumps(meta, sort_keys=True, separators=(",", ":")).encode()
    receiver.manifest(body)
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode="w") as archive:
        for name, data in [("release.json", body)] + [("dist/" + n, b) for n, b in files.items()]:
            info = tarfile.TarInfo(name)
            info.size = len(data)
            archive.addfile(info, io.BytesIO(data))
    blob = gzip.compress(raw.getvalue(), mtime=0)
    receiver.unpack(io.BytesIO(blob))
    return blob


if __name__ == "__main__":
    target, old = sys.argv[1:]
    bundle = build(Path("dist"), target, old)
    Path("release.tar.gz").write_bytes(bundle)
    print(json.dumps({"sha": target, "previous": old, "sha256": receiver.digest(bundle)}))
