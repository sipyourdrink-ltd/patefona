import http.client
import os
import queue
import socket
import struct
import subprocess
import sys
import threading
import time
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

import icy_proxy
from receiver_text import format_title

PUBLIC_MOUNTS = (
    "/radio.mp3",
    "/radio-warm.mp3",
    "/radio-eu.mp3",
    "/radio-eu-warm.mp3",
    "/radio-world.mp3",
    "/radio-world-warm.mp3",
    "/radio-kids.mp3",
    "/radio-kids-warm.mp3",
)
INTERVAL = 7


def frame(payload):
    blocks = (len(payload) + 15) // 16
    return bytes([blocks]) + payload.ljust(blocks * 16, b"\0")


def unpack(audio):
    position = 0
    chunks = []
    while position < len(audio):
        end = position + INTERVAL
        chunk = audio[position:end]
        if end >= len(audio):
            chunks.append((chunk, None))
            break
        blocks = audio[end]
        position = end + 1 + blocks * 16
        assert position <= len(audio)
        chunks.append((chunk, audio[end + 1:position].rstrip(b"\0")))
    return chunks


@contextmanager
def running(server):
    thread = threading.Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    thread.start()
    try:
        yield server.server_address
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


@pytest.fixture
def relay():
    @contextmanager
    def spawn(body, *, status=200, metaint=str(INTERVAL), chunked=False, stall=None):
        requests = queue.Queue()

        class Icecast(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, format, *args):
                pass

            def do_GET(self):
                requests.put((self.path, {key.lower(): value for key, value in self.headers.items()}))
                self.send_response(status)
                self.send_header("Connection", "close")
                self.send_header("Content-Type", "audio/mpeg")
                self.send_header("Icy-Br", "128")
                self.send_header("Icy-Name", "Patefona")
                self.send_header("Icy-Genre", "Music")
                self.send_header("Vary", "CF-IPCountry")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Location", "/radio-warm.mp3")
                self.send_header("Set-Cookie", "for-upstream-only=true")
                self.send_header("X-Patefona-ICY-Proxy", "1")
                if metaint is not None:
                    self.send_header("Icy-MetaInt", metaint)
                if chunked:
                    self.send_header("Transfer-Encoding", "chunked")
                self.end_headers()
                try:
                    for start in range(0, len(body), 5):
                        part = body[start:start + 5]
                        if chunked:
                            self.wfile.write(f"{len(part):X}\r\n".encode() + part + b"\r\n")
                        else:
                            self.wfile.write(part)
                    if stall:
                        stall.wait(timeout=3)
                    if chunked:
                        self.wfile.write(b"0\r\n\r\n")
                except OSError:
                    pass

        with running(ThreadingHTTPServer(("127.0.0.1", 0), Icecast)) as upstream:
            with running(icy_proxy.IcyProxyServer(("127.0.0.1", 0), upstream, timeout=0.5)) as local:
                yield local, requests

    return spawn


def fetch(address, path, *, method="GET", headers=None):
    client = http.client.HTTPConnection(*address, timeout=3)
    try:
        client.request(method, path, headers=headers or {})
        with client.getresponse() as response:
            return response.status, {key.lower(): value for key, value in response.getheaders()}, response.read()
    finally:
        client.close()


@pytest.mark.parametrize("profile", ["", "ascii", "compact", "unicode"])
def test_stream_framing_on_loopback(relay, profile):
    title = 'Мой "джаз" — O\'Connor & 雨'
    url = b"StreamUrl='https://example.test/?song=O%27Connor;mix=live';"
    metadata = b"StreamTitle='" + title.encode() + b"';" + url
    other = b"StreamUrl='https://example.test/help';"
    first, second, third, fourth, tail = b"\xff\xfb12345", b"\x00000000", b"4567890", b"00\x00\xff\xfb00", b"end"
    input_stream = first + frame(metadata) + second + b"\0" + third + frame(other) + fourth + frame(metadata) + tail

    with relay(input_stream, chunked=True) as (address, seen):
        suffix = f"?display={profile}&token=drop" if profile else ""
        status, headers, stream = fetch(
            address,
            f"/radio.mp3{suffix}",
            headers={
                "Icy-MetaData": "1",
                "CF-IPCountry": "FR",
                "Authorization": "Bearer not-for-icecast",
                "Cookie": "secret=discard",
                "CF-Connecting-IP": "192.0.2.10",
                "Host": "wrong.example.test",
            },
        )
    assert status == 200
    assert headers["icy-metaint"] == str(INTERVAL)
    assert headers["icy-br"] == "128"
    assert headers["icy-name"] == "Patefona"
    assert headers["icy-genre"] == "Music"
    assert headers["content-type"] == "audio/mpeg"
    assert headers["vary"] == "CF-IPCountry"
    assert headers["cache-control"] == "no-store"
    assert {"transfer-encoding", "set-cookie", "content-length"}.isdisjoint(headers)
    expected = b"StreamTitle='" + format_title(title, profile or "ascii", kids=False).encode() + b"';" + url
    assert stream == first + frame(expected) + second + b"\0" + third + frame(other) + fourth + frame(expected) + tail
    assert unpack(stream) == [(first, expected), (second, b""), (third, other), (fourth, expected), (tail, None)]
    upstream_path, upstream_headers = seen.get_nowait()
    assert upstream_path == "/radio.mp3"
    assert upstream_headers.pop("host").startswith("127.0.0.1:")
    assert upstream_headers == {
        "icy-metadata": "1",
        "cf-ipcountry": "FR",
        "accept-encoding": "identity",
        "connection": "close",
    }


def test_public_mounts_and_kids_titles(relay):
    title = "Музыка Цыпа · Music Box 0+ (архив, дубль 1)"
    payload = b'StreamTitle="' + title.encode() + b'";'
    with relay(b"1234567" + frame(payload)) as (address, seen):
        for mount in PUBLIC_MOUNTS:
            status, _, stream = fetch(address, mount, headers={"Icy-MetaData": "1"})
            assert status == 200
            kids = mount in ("/radio-kids.mp3", "/radio-kids-warm.mp3")
            expected = b'StreamTitle="' + format_title(title, "ascii", kids=kids).encode() + b'";'
            assert unpack(stream) == [(b"1234567", expected)]
            assert seen.get_nowait()[0] == mount


@pytest.mark.parametrize(
    ("user_agents", "query", "expects_unicode"),
    [
        ({"User-Agent": "VLC/3.0.24 LibVLC/3.0.24"}, "", True),
        ({"User-Agent": "VLC/3.0.24 LibVLC/3.0.24"}, "?display=ascii", False),
        ({"User-Agent": "VLC/3.0.24 LibVLC/3.0.24 extra"}, "", False),
        ({"User-Agent": "VLC/3.0.24"}, "", False),
        ({"User-Agent": "Lavf/61.7.100"}, "", False),
        ({"User-Agent": "Lavf/61.7.100"}, "?display=unicode", True),
        ({"User-Agent": "VLC/3.0.24 LibVLC/3.0.24", "user-agent": "VLC/3.0.24 LibVLC/3.0.24"}, "", False),
    ],
)
def test_profile_default_for_exact_single_user_agent(relay, user_agents, query, expects_unicode):
    audio = b"1234567"
    title = "Моя музыка 雨"
    source = audio + frame(b"StreamTitle='" + title.encode() + b"';")
    expected_title = title if expects_unicode else format_title(title, "ascii", kids=False)
    with relay(source) as (address, seen):
        status, _, output = fetch(address, "/radio.mp3" + query, headers={"Icy-MetaData": "1", **user_agents})
    assert status == 200
    assert output == audio + frame(b"StreamTitle='" + expected_title.encode() + b"';")
    assert "user-agent" not in seen.get_nowait()[1]


def test_rejects_non_icy_and_non_mount_requests_without_upstream(relay):
    negotiate = {"Icy-MetaData": "1"}
    with relay(b"") as (address, seen):
        assert fetch(address, "/healthz")[-1] == b"ok\n"
        assert fetch(address, "/radio.mp3")[0] == 400
        assert fetch(address, "/radio.mp3", headers={"Icy-MetaData": "0"})[0] == 400
        assert fetch(address, "/radio.mp3", headers={"Icy-MetaData": "1, 0"})[0] == 400
        assert fetch(address, "/radio.mp3", headers={**negotiate, "Content-Length": "1"})[0] == 400
        for query in ("display=", "display=other", "display=ascii&display=unicode"):
            assert fetch(address, f"/radio.mp3?{query}", headers=negotiate)[0] == 400
        for target in ("//radio.mp3", "http://example.test/radio.mp3", "/radio-x.mp3", "/admin/metadata"):
            assert fetch(address, target, headers=negotiate)[0] == 404
        for method in ("HEAD", "POST", "CONNECT"):
            assert fetch(address, "/radio.mp3", method=method, headers=negotiate)[0] >= 400
    assert seen.empty()


@pytest.mark.parametrize("status", [200, 302, 307, 403, 502])
def test_preserves_unframed_and_denied_upstream_responses(relay, status):
    body = b"plain upstream body\xff\x00"
    with relay(body, status=status, metaint=None) as (address, seen):
        actual_status, headers, audio = fetch(address, "/radio.mp3", headers={"Icy-MetaData": "1"})
    assert actual_status == status
    assert headers.get("location") == ("/radio-warm.mp3" if 300 <= status < 400 else None)
    assert "icy-metaint" not in headers
    assert "x-patefona-icy-proxy" not in headers
    assert audio == body
    assert "cf-ipcountry" not in seen.get_nowait()[1]


@pytest.mark.parametrize("invalid", ["0", "-1", "bad", "4, 7"])
def test_rejects_invalid_metadata_interval(relay, invalid):
    with relay(b"invalid", metaint=invalid) as (address, _):
        status, headers, _ = fetch(address, "/radio.mp3", headers={"Icy-MetaData": "1"})
    assert status == 502
    assert headers["x-patefona-icy-proxy"] == "1"


@pytest.mark.parametrize("stall", [False, True])
def test_partial_metadata_is_never_forwarded(relay, stall):
    stop = threading.Event() if stall else None
    with relay(b"1234567\x02truncated", stall=stop) as (address, _):
        try:
            status, _, audio = fetch(address, "/radio.mp3", headers={"Icy-MetaData": "1"})
            assert status == 200
            assert audio == b"1234567"
        finally:
            if stop:
                stop.set()


def test_zero_metadata_is_forwarded_before_the_next_http_chunk(relay):
    stop = threading.Event()
    source = b"1234567\0"
    with relay(source, chunked=True, stall=stop) as (address, _):
        client = http.client.HTTPConnection(*address, timeout=0.25)
        try:
            client.request("GET", "/radio.mp3", headers={"Icy-MetaData": "1"})
            with client.getresponse() as response:
                assert response.status == 200
                assert response.read(len(source)) == source
        finally:
            stop.set()
            client.close()


def test_client_reset_closes_the_upstream_stream():
    streaming = threading.Event()
    disconnected = threading.Event()
    stop = threading.Event()

    class Icecast(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format, *args):
            pass

        def do_GET(self):
            self.send_response(200)
            self.send_header("Icy-MetaInt", str(INTERVAL))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(b"1234567\0")
            if not streaming.wait(timeout=2):
                return
            self.connection.settimeout(1)
            try:
                while not stop.is_set():
                    self.wfile.write(b"1234567\0" * 2048)
            except (BrokenPipeError, ConnectionResetError):
                disconnected.set()
            except TimeoutError:
                pass

    with running(ThreadingHTTPServer(("127.0.0.1", 0), Icecast)) as upstream:
        with running(icy_proxy.IcyProxyServer(("127.0.0.1", 0), upstream)) as address:
            try:
                with socket.create_connection(address, timeout=2) as client:
                    client.sendall(b"GET /radio.mp3 HTTP/1.1\r\nHost: localhost\r\nIcy-MetaData: 1\r\n\r\n")
                    received = b""
                    while b"1234567\0" not in received:
                        chunk = client.recv(4096)
                        assert chunk
                        received += chunk
                    client.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
                streaming.set()
                assert disconnected.wait(timeout=2)
            finally:
                stop.set()


def test_formatter_receives_the_byte_budget_without_touching_stream_url(monkeypatch, relay):
    budgets = []
    glyph = "😀"

    def format_with_budget(title, profile, *, kids, max_bytes):
        budgets.append(max_bytes)
        return glyph * (max_bytes // len(glyph.encode("utf-8")))

    monkeypatch.setattr(icy_proxy, "format_title", format_with_budget)
    url = b"StreamUrl='http://example.test/q';"
    prefix = b"STREAMTITLE='"
    suffix = b"';" + url
    with relay(b"1234567" + frame(prefix + b"music" + suffix)) as (address, _):
        _, _, audio = fetch(address, "/radio.mp3?display=compact", headers={"Icy-MetaData": "1"})
    _, payload = unpack(audio)[0]
    budget = 4080 - len(prefix) - len(suffix)
    assert budgets == [budget]
    assert audio[INTERVAL] == 255
    assert payload == prefix + glyph.encode() * (budget // 4) + suffix


def test_unicode_and_unformattable_titles_pass_through_unchanged(monkeypatch, relay):
    def cannot_fit(title, profile, *, kids, max_bytes):
        assert profile == "ascii"
        raise ValueError("mandatory credit does not fit")

    monkeypatch.setattr(icy_proxy, "format_title", cannot_fit)
    metadata = b"StreamUrl='https://example.test/live';StreamTitle='O'Connor';"
    source = b"1234567" + frame(metadata)
    with relay(source) as (address, _):
        for query in ("", "?display=unicode"):
            status, _, audio = fetch(address, "/radio.mp3" + query, headers={"Icy-MetaData": "1"})
            assert status == 200
            assert audio == source


def test_isolated_startup_and_health():
    script = Path(icy_proxy.__file__).resolve()
    # Bind the ephemeral port during selection, then let the child bind it.
    with ThreadingHTTPServer(("127.0.0.1", 0), BaseHTTPRequestHandler) as reservation:
        port = reservation.server_port
    with subprocess.Popen(
        [sys.executable, "-I", "-B", str(script)],
        cwd=script.parents[2],
        env={**os.environ, "ICY_PROXY_PORT": str(port)},
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    ) as process:
        try:
            deadline = time.monotonic() + 3
            while time.monotonic() < deadline and process.poll() is None:
                try:
                    assert fetch(("127.0.0.1", port), "/healthz")[-1] == b"ok\n"
                    return
                except OSError:
                    time.sleep(0.01)
            pytest.fail("isolated proxy did not answer /healthz")
        finally:
            if process.poll() is None:
                process.terminate()
            _, stderr = process.communicate(timeout=3)
            assert not stderr, stderr.decode()


def test_compact_kids_keeps_performer_and_licence_on_wire(relay):
    title = "А" * 100 + " · Ирина · CC BY-SA 3.0"
    raw = b"StreamTitle='" + title.encode() + b"';"
    with relay(b"1234567" + frame(raw)) as (address, _):
        for mount in ("/radio-kids.mp3", "/radio-kids-warm.mp3"):
            status, _, stream = fetch(address, mount + "?display=compact", headers={"Icy-MetaData": "1"})
            assert status == 200
            assert unpack(stream) == [(b"1234567", b"StreamTitle='" + b"A" * 61 +
                                       b"... | Irina | CC BY-SA 3.0';")]
