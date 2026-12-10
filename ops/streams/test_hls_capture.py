"""A real local HTTP and FFmpeg round trip through the GP04 reader."""
import functools
import http.server
import json
import subprocess
import sys
import threading
from contextlib import ExitStack, contextmanager
from decimal import Decimal
from urllib.parse import urlsplit

import pytest

from ops.streams import hls_capture, hls_report


class Fixture(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        url = urlsplit(self.path)
        self.server.paths.append(self.path)
        headers, status = {}, 200
        if url.path == "/gp04/live.m3u8":
            seq = self.server.refresh
            self.server.refresh = 1
            body = (f"#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXT-X-MEDIA-SEQUENCE:{seq}\n"
                    f"#EXTINF:1,\ntone-{seq}.ts\n#EXTINF:1,\ntone-{seq + 1}.ts\n").encode()
        elif url.query == "gp04_fault=503":
            status, body = 503, b"planned interruption"
        else:
            body = (self.server.directory / url.path.split("/")[-1]).read_bytes()
            if self.headers.get("Range") == "bytes=0-31":
                status = 206
                headers["Content-Range"] = f"bytes 0-31/{len(body)}"
                body = body[:32]
        self.send_response(status)
        if self.headers.get("Origin") == "https://player.example":
            self.send_header("Access-Control-Allow-Origin", "https://player.example")
        for key, value in headers.items():
            self.send_header(key, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


@contextmanager
def endpoint(directory):
    with http.server.HTTPServer(("127.0.0.1", 0), Fixture) as server:
        server.directory, server.refresh, server.paths = directory, 0, []
        thread = threading.Thread(target=functools.partial(server.serve_forever, poll_interval=0.05))
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}", server.paths
        finally:
            server.shutdown()
            thread.join()


def test_loopback_capture_decodes_and_counts_real_responses(tmp_path):
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "sine=duration=3.2",
                    "-c:a", "aac", "-b:a", "128k", "-f", "hls", "-hls_time", "1",
                    "-hls_segment_filename", str(tmp_path / "tone-%d.ts"), str(tmp_path / "live.m3u8")],
                   check=True, timeout=15)
    with ExitStack() as stack:
        edge, edge_paths = stack.enter_context(endpoint(tmp_path))
        origin, origin_paths = stack.enter_context(endpoint(tmp_path))
        cmd = [sys.executable, "-m", "ops.streams.hls_capture", edge, origin,
               "--browser-origin", "https://player.example"]
        receipt = subprocess.run(cmd, check=True, capture_output=True, timeout=12).stdout
    summary = hls_report.evaluate(receipt, Decimal("0.01"))
    rows = json.loads(receipt)["requests"]
    assert summary["source"] == "simulation"
    assert summary["requests"] == len(edge_paths) + len(origin_paths) == 8
    assert [(r["seq"], r["bytes"]) for r in rows if r["status"] == 503] == [(1, 20), (2, 20)]
    assert origin_paths == ["/gp04/tone-2.ts"] and edge_paths.count("/gp04/live.m3u8") == 2
    assert [r["seq"] for r in rows if r.get("peak", 0) > 0] == [0, 1, 2]
    assert summary["direct_origin_ms"][0] > 0 and summary["reconnect_ms"][0] > 0
    assert summary["body_bytes"] - summary["edge_body_bytes"] == (tmp_path / "tone-2.ts").stat().st_size


@pytest.mark.parametrize("edge,origin,staging", [
    ("https://edge.b-cdn.net", "https://origin.example", False),
    ("https://edge.example", "https://origin.example", True),
    ("https://stage.b-cdn.net", "https://tv.patefona.com.", True),
    ("https://stage.b-cdn.net", "https://stage.b-cdn.net", True),
    ("https://stage.b-cdn.net", "http://origin.example", True),
    ("http://127.0.0.1", "http://127.0.0.1:80", False),
    ("http://127.0.0.1/prod", "http://127.0.0.1:81", False),
])
def test_reject_unscoped_endpoints(edge, origin, staging):
    with pytest.raises(ValueError):
        hls_capture.endpoints(edge, origin, staging)
