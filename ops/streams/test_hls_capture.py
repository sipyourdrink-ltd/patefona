"""A real local HTTP and FFmpeg round trip through the GP04 reader."""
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
            first, second = self.server.refresh_pair if seq else (0, 1)
            body = (f"#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXT-X-MEDIA-SEQUENCE:{seq}\n"
                    f"#EXTINF:1,\ntone-{first}.ts\n#EXTINF:1,\ntone-{second}.ts\n").encode()
        elif url.query == "gp04_fault=503" and self.path not in self.server.cut:
            status, body = self.server.fault_status, b"planned interruption"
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
        # Close after one MPEG-TS packet, keeping the full Content-Length.
        self.wfile.write(body[:188] if self.path in self.server.cut else body)

    def log_message(self, *_):
        pass


@contextmanager
def endpoint(directory, fault_status=503, refresh_pair=(1, 2), cut=()):
    with http.server.HTTPServer(("127.0.0.1", 0), Fixture) as server:
        server.directory, server.refresh, server.paths = directory, 0, []
        server.fault_status = fault_status
        server.refresh_pair = refresh_pair
        server.cut = cut
        thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.05})
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}", server.paths
        finally:
            server.shutdown()
            thread.join()


@pytest.fixture
def tone_files(tmp_path):
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "sine=duration=3.2",
                    "-c:a", "aac", "-b:a", "128k", "-f", "hls", "-hls_time", "1",
                    "-hls_segment_filename", str(tmp_path / "tone-%d.ts"), str(tmp_path / "live.m3u8")],
                   check=True, timeout=15)
    return tmp_path


def test_loopback_capture_decodes_and_counts_real_responses(tone_files):
    with ExitStack() as stack:
        edge, edge_paths = stack.enter_context(endpoint(tone_files))
        origin, origin_paths = stack.enter_context(endpoint(tone_files))
        cmd = [sys.executable, "-m", "ops.streams.hls_capture", edge, origin,
               "--browser-origin", "https://player.example"]
        receipt = subprocess.run(cmd, check=True, capture_output=True, timeout=12).stdout
    summary = hls_report.evaluate(receipt, Decimal("0.01"))
    rows = json.loads(receipt)["requests"]
    assert [row["kind"] for row in rows[:3]] == ["playlist", "segment", "range"]
    assert summary["source"] == "simulation"
    assert summary["requests"] == len(edge_paths) + len(origin_paths) == 8
    assert [(r["seq"], r["bytes"]) for r in rows if r["status"] == 503] == [(1, 20), (2, 20)]
    assert origin_paths == ["/gp04/tone-2.ts"] and edge_paths.count("/gp04/live.m3u8") == 2
    assert [r["seq"] for r in rows if r.get("peak", 0) > 0] == [0, 1, 2]
    assert summary["direct_origin_ms"][0] > 0 and summary["reconnect_ms"][0] > 0
    assert summary["body_bytes"] - summary["edge_body_bytes"] == (tone_files / "tone-2.ts").stat().st_size


RETRY = "/gp04/tone-1.ts?gp04_fault=503"
FALLBACK = "/gp04/tone-2.ts?gp04_fault=503"


@pytest.mark.parametrize("cut", [(RETRY,), (FALLBACK,), (RETRY, FALLBACK)])
def test_recovers_short_edge_transfers_in_sequence(tone_files, cut):
    with endpoint(tone_files, cut=cut) as (edge, paths), endpoint(tone_files) as (origin, direct):
        receipt = subprocess.run([sys.executable, "-m", "ops.streams.hls_capture", edge, origin,
                                  "--browser-origin", "https://player.example"],
                                 check=True, capture_output=True, timeout=12).stdout
    assert paths == ["/gp04/live.m3u8", "/gp04/tone-0.ts", "/gp04/tone-0.ts",
                     RETRY, "/gp04/tone-1.ts", "/gp04/live.m3u8", FALLBACK]
    assert direct == ["/gp04/tone-2.ts"]
    rows = json.loads(receipt)["requests"]
    assert [(r["seq"], r["via"]) for r in rows if r.get("peak", 0) > 0] == [
        (0, "edge"), (1, "edge"), (2, "origin")]
    for path, i in [(RETRY, 3), (FALLBACK, 6)]:
        if path in cut:
            assert rows[i]["status"] == 200 and rows[i]["bytes"] == 188
            assert rows[i]["declared_bytes"] == rows[i + 1]["bytes"] > 188
            assert rows[i]["seq"] == rows[i + 1]["seq"]
    result = hls_report.evaluate(receipt, Decimal("0.01"))
    assert result["partial_edge_bytes"] == 188 * len(cut)
    expected = sum(r["bytes"] for r in rows[:-1] if "declared_bytes" not in r) + 188 * len(cut)
    assert result["edge_body_bytes"] == expected
    assert result["body_bytes"] == expected + rows[-1]["bytes"]
    assert Decimal(result["estimated_edge_body_usd"]) == expected * Decimal("1e-11")


@pytest.mark.parametrize("incomplete", ["/gp04/tone-0.ts", "/gp04/tone-1.ts", "/gp04/tone-2.ts"])
def test_short_startup_or_recovery_never_produces_a_receipt(tone_files, incomplete):
    with (endpoint(tone_files, cut=(RETRY, FALLBACK, incomplete)) as (edge, paths),
          endpoint(tone_files, cut=(incomplete,)) as (origin, direct)):
        result = subprocess.run([sys.executable, "-m", "ops.streams.hls_capture", edge, origin,
                                 "--browser-origin", "https://player.example"],
                                capture_output=True, timeout=12)
    assert result.returncode == 2 and not result.stdout
    assert (paths + direct)[-1] == incomplete
    assert b"truncated HTTP response" in result.stderr


def test_origin_must_match_the_interrupted_edge_prefix(tone_files):
    source = tone_files / "tone-2.ts"
    direct = tone_files / "origin"
    direct.mkdir()
    (direct / source.name).write_bytes(source.read_bytes())
    source.write_bytes(b"!" + source.read_bytes()[1:])
    with endpoint(tone_files, cut=(FALLBACK,)) as (edge, _), endpoint(direct) as (origin, paths):
        result = subprocess.run([sys.executable, "-m", "ops.streams.hls_capture", edge, origin,
                                 "--browser-origin", "https://player.example"],
                                capture_output=True, timeout=12)
    assert paths == ["/gp04/tone-2.ts"]
    assert result.returncode == 2 and not result.stdout
    assert b"recovered segment differs" in result.stderr


@pytest.mark.parametrize("refresh_pair", [
    pytest.param((2, 3), id="overlap-points-to-another-file"),
    pytest.param((1, 0), id="old-file-reappears-at-a-new-sequence"),
])
def test_refuses_changed_segment_identity(tone_files, refresh_pair):
    with endpoint(tone_files, refresh_pair=refresh_pair) as (edge, _), endpoint(tone_files) as (origin, paths):
        result = subprocess.run([sys.executable, "-m", "ops.streams.hls_capture", edge, origin,
                                 "--browser-origin", "https://player.example"],
                                capture_output=True, timeout=12)
    assert result.returncode == 2 and not result.stdout and not paths
    assert b"segment identity" in result.stderr


def test_refuses_receipt_when_fault_is_ignored(tone_files):
    with endpoint(tone_files, fault_status=200) as (edge, _), endpoint(tone_files) as (origin, paths):
        result = subprocess.run([sys.executable, "-m", "ops.streams.hls_capture", edge, origin,
                                 "--browser-origin", "https://player.example"],
                                capture_output=True, timeout=12)
    assert result.returncode == 2 and not result.stdout and not paths
    assert b"fault query did not yield HTTP 503" in result.stderr


@pytest.mark.parametrize("edge,origin,staging", [
    ("https://edge.b-cdn.net", "https://origin.example", False),
    ("https://edge.example", "https://origin.example", True),
    ("https://stage.b-cdn.net", "https://tv.patefona.com.", True),
    ("https://stage.b-cdn.net", "https://stage.b-cdn.net", True),
    ("https://stage.b-cdn.net", "https://stage.b-cdn.net.", True),
    ("https://stage.b-cdn.net", "https://second.b-cdn.net", True),
    ("http://127.0.0.1", "http://127.0.0.1.:80", False),
    ("https://stage.b-cdn.net", "http://origin.example", True),
    ("http://127.0.0.1", "http://127.0.0.1:80", False),
    ("http://127.0.0.1/prod", "http://127.0.0.1:81", False),
])
def test_reject_unscoped_endpoints(edge, origin, staging):
    with pytest.raises(ValueError):
        hls_capture.endpoints(edge, origin, staging)
