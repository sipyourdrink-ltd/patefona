"""Docker-internal ICY title proxy for the public radio mounts.

Run with python -I app/deploy/icy_proxy.py. ICY_PROXY_PORT changes the
listening port (8080 by default). GET /healthz checks the listener itself.
"""

import http.client
import os
import re
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs

# Isolated mode leaves the script directory off the import path.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from receiver_text import format_title

UPSTREAM = ("patefona-icecast", 8000)
TIMEOUT = 15
MOUNTS = frozenset(
    {
        "/radio.mp3",
        "/radio-warm.mp3",
        "/radio-eu.mp3",
        "/radio-eu-warm.mp3",
        "/radio-world.mp3",
        "/radio-world-warm.mp3",
        "/radio-kids.mp3",
        "/radio-kids-warm.mp3",
    }
)
PROFILES = frozenset({"ascii", "compact", "unicode"})
UNICODE_USER_AGENT = "VLC/3.0.24 LibVLC/3.0.24"
RESPONSE_HEADERS = frozenset(
    {"content-type", "cache-control", "expires", "pragma", "vary", "access-control-allow-origin"}
)
# Quotes within a value are common. A closing quote must be followed by a field
# separator and another field, or the end of the payload.
FIELD = re.compile(
    rb"[ \t]*(?P<name>[A-Za-z][A-Za-z0-9_-]*)[ \t]*=[ \t]*(?P<quote>['\"])"
    rb"(?P<value>.*?)(?P=quote)(?=[ \t]*(?:;[ \t]*(?:[A-Za-z][A-Za-z0-9_-]*[ \t]*=|$)|$))",
    re.DOTALL,
)
BLOCK_SIZE = 16
MAX_METADATA = 255 * BLOCK_SIZE
COPY_SIZE = 8192


def rewrite_metadata(block: bytes, profile: str, *, kids: bool) -> bytes:
    """Return an ICY length byte and padded payload for one complete block."""
    original = bytes([len(block) // BLOCK_SIZE]) + block
    if not block or profile == "unicode":
        return original

    payload = block.rstrip(b"\0")
    offset = 0
    while field := FIELD.match(payload, offset):
        if field["name"].lower() == b"streamtitle":
            value = field["value"]
            start, end = field.span("value")
            room = MAX_METADATA - start - (len(payload) - end)
            try:
                title = value.decode("utf-8")
                formatted = format_title(title, profile, kids=kids, max_bytes=room).encode("utf-8")
            except ValueError:
                # A frame may use a different encoding or leave too little
                # space for mandatory credits.
                break
            quote = field["quote"]
            formatted = formatted.replace(b"\0", b"").replace(quote + b";", quote + b",")
            if len(formatted) > room:
                break
            if formatted != value:
                payload = payload[:start] + formatted + payload[end:]
                size = (len(payload) + BLOCK_SIZE - 1) // BLOCK_SIZE
                return bytes([size]) + payload.ljust(size * BLOCK_SIZE, b"\0")
            break
        offset = field.end()
        while offset < len(payload) and payload[offset] in b" \t":
            offset += 1
        if offset == len(payload) or payload[offset] != ord(";"):
            break
        offset += 1
    return original


class IcyProxyServer(ThreadingHTTPServer):
    def __init__(self, address, upstream=UPSTREAM, timeout=TIMEOUT):
        self.upstream = upstream
        self.stream_timeout = timeout
        super().__init__(address, IcyProxyHandler)

    def handle_error(self, request, client_address):
        # Stream disconnects and malformed clients never log client addresses.
        pass


class IcyProxyHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def setup(self):
        self.request.settimeout(self.server.stream_timeout)
        super().setup()

    def log_message(self, format, *args):
        pass

    def reply(self, status, body=b""):
        self.close_connection = True
        self.send_response_only(status)
        self.send_header("Connection", "close")
        self.send_header("Content-Length", str(len(body)))
        if status == 502:
            self.send_header("X-Patefona-ICY-Proxy", "1")
        if body:
            self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.end_headers()
        if body and self.command != "HEAD":
            self.wfile.write(body)

    def do_GET(self):
        # Check the wire target because BaseHTTPRequestHandler normalizes a
        # leading double slash before storing self.path.
        _, target, *_ = self.requestline.split()
        path, _, query = target.partition("?")
        if path == "/healthz" and target == path:
            self.reply(200, b"ok\n")
            return
        if path not in MOUNTS:
            self.reply(404)
            return
        if [value.strip() for value in self.headers.get_all("Icy-MetaData", [])] != ["1"]:
            self.reply(400)
            return
        lengths = self.headers.get_all("Content-Length", [])
        if lengths not in ([], ["0"]) or "Transfer-Encoding" in self.headers:
            self.reply(400)
            return
        user_agents = self.headers.get_all("User-Agent", [])
        default = "unicode" if user_agents == [UNICODE_USER_AGENT] else "ascii"
        try:
            display = parse_qs(query, keep_blank_values=True, max_num_fields=32).get("display", [default])
        except ValueError:
            self.reply(400)
            return
        if len(display) != 1 or display[0] not in PROFILES:
            self.reply(400)
            return
        self.proxy_mount(path, display[0])

    def proxy_mount(self, path, profile):
        headers = {"Icy-MetaData": "1", "Connection": "close", "Accept-Encoding": "identity"}
        country = self.headers.get("CF-IPCountry")
        if country is not None:
            if "\r" in country or "\n" in country:
                self.reply(400)
                return
            headers["CF-IPCountry"] = country

        self.close_connection = True
        upstream = http.client.HTTPConnection(*self.server.upstream, timeout=self.server.stream_timeout)
        try:
            try:
                upstream.request("GET", path, headers=headers)
                response = upstream.getresponse()
            except (OSError, http.client.HTTPException, ValueError):
                self.reply(502)
                return

            with response:
                interval = self.metadata_interval(response)
                if interval == 0:
                    self.reply(502)
                    return
                try:
                    self.send_response_only(response.status)
                    for name, value in response.getheaders():
                        lower = name.lower()
                        redirect = lower == "location" and 300 <= response.status < 400
                        if redirect or lower in RESPONSE_HEADERS or lower.startswith("icy-"):
                            if "\r" not in value and "\n" not in value:
                                self.send_header(name, value)
                    self.send_header("Connection", "close")
                    self.end_headers()
                    self.stream_response(response, interval, profile, kids=path.startswith("/radio-kids"))
                except (OSError, http.client.HTTPException):
                    # A timed-out or disconnected stream ends at this response.
                    return
        finally:
            upstream.close()

    @staticmethod
    def metadata_interval(response):
        """Return a positive interval, None for unframed, or 0 for invalid."""
        encodings = response.headers.get_all("Content-Encoding", [])
        if encodings and encodings != ["identity"]:
            return 0
        values = response.headers.get_all("Icy-MetaInt", [])
        if response.status != 200 or not values:
            return None
        if len(values) != 1 or not re.fullmatch(r"[0-9]{1,9}", values[0].strip()):
            return 0
        return int(values[0])

    def stream_response(self, upstream, interval, profile, *, kids):
        if interval is None:
            while audio := upstream.read1(COPY_SIZE):
                self.wfile.write(audio)
            return

        while True:
            remaining = interval
            while remaining:
                audio = upstream.read1(min(remaining, COPY_SIZE))
                if not audio:
                    return
                self.wfile.write(audio)
                remaining -= len(audio)
            size = upstream.read(1)
            if not size:
                return
            expected = size[0] * BLOCK_SIZE
            if not expected:
                self.wfile.write(size)
                continue
            block = upstream.read(expected)
            if len(block) != expected:
                return
            self.wfile.write(rewrite_metadata(block, profile, kids=kids))


def main():
    port = int(os.environ.get("ICY_PROXY_PORT", "8080"))
    with IcyProxyServer(("", port)) as server:
        server.serve_forever()


if __name__ == "__main__":
    main()
