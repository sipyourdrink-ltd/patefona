"""Exercise the actual CI dist against a synthetic predecessor, only on loopback."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
from unittest.mock import patch
import urllib.error
import urllib.request

from . import activate as receiver
from .pack import build
from .test_activate import HOSTED, sample


class Preview(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path in ("/air", "/studio"):
            self.path = "/index.html"
        super().do_GET()


def rehearse(sha):
    previous = "0" * 40
    archive = build(Path("dist"), sha, previous)
    manifest, _ = receiver.unpack(io.BytesIO(archive))
    initial = sample("1")
    hosted = {name: b"unchanged" for name in HOSTED}
    with tempfile.TemporaryDirectory() as directory:
        site = Path(directory)
        for name, value in (initial | hosted).items():
            path = site / name
            path.parent.mkdir(exist_ok=True, parents=True)
            path.write_bytes(value)
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with ThreadingHTTPServer(("127.0.0.1", 0), partial(Preview, directory=directory)) as server:
            def probe(route):
                url = f"http://127.0.0.1:{server.server_port}{route}"
                try:
                    with opener.open(url, timeout=5) as response:
                        return receiver.digest(response.read())
                except urllib.error.HTTPError as error:
                    if error.code == 404:
                        return None
                    raise

            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                with patch.object(receiver, "http_get", side_effect=probe):
                    receiver.bootstrap(site, previous)
                    result = receiver.receive(site, io.BytesIO(archive))
                    receiver.require(result["verified"] and result["active"] == sha, "switch failed")
                    for name, digest in manifest["files"].items():
                        receiver.require(probe("/" + name) == digest, "wrong bytes for " + name)
                    for name, expected in hosted.items():
                        receiver.require((site / name).read_bytes() == expected, "runtime changed")
                    receiver.rollback(site, sha)
                    receiver.require(receiver.current_sha(site) == previous, "rollback failed")
                    for name, value in (initial | hosted).items():
                        receiver.require((site / name).read_bytes() == value, "failed to restore " + name)
            finally:
                server.shutdown()
                thread.join()
    return {"scope": "loopback rehearsal only", "candidate": sha, "served": len(manifest["files"]),
            "protected": len(hosted), "restored_synthetic_predecessor": True}


if __name__ == "__main__":
    result = json.dumps(rehearse(sys.argv[1]))
    print(result)
    if summary := os.getenv("GITHUB_STEP_SUMMARY"):
        with open(summary, "a", encoding="utf8") as report:
            print("### Local frontend release rehearsal", file=report)
            print(result, file=report)
