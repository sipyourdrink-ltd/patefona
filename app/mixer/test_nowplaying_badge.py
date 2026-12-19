"""Two loopback HTTP servers. Only the Docker host lookup is redirected."""
import http.client
import json
import socket
import threading
import time
import unittest
import xml.etree.ElementTree as ET
from email.utils import formatdate
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest.mock import patch

import server


class RegionalFeed(BaseHTTPRequestHandler):
    def do_GET(self):
        self.server.requests.append((self.headers["Host"], self.path))
        if self.server.status is None:
            return  # Simulate a dropped connection.
        self.send_response_only(self.server.status)
        self.send_header("Date", formatdate(self.server.date, usegmt=True))
        self.send_header("Age", str(self.server.age))
        self.send_header("Content-Length", str(len(self.server.raw)))
        self.end_headers()
        self.wfile.write(self.server.raw)


class BadgeHTTP(unittest.TestCase):
    def setUp(self):
        self.feed = HTTPServer(("127.0.0.1", 0), RegionalFeed)
        self.api = server.BoundedServer(("127.0.0.1", 0), server.Handler)
        for httpd in (self.feed, self.api):
            thread = threading.Thread(target=httpd.serve_forever, args=(0.02,), daemon=True)
            thread.start()
            self.addCleanup(thread.join, 5)
            self.addCleanup(httpd.server_close)
            self.addCleanup(httpd.shutdown)
        resolve = socket.getaddrinfo

        def loopback(host, port, *args, **kwargs):
            if (host, port) == ("patefona-web", 8080):
                host, port = self.feed.server_address
            if host != "127.0.0.1":
                raise AssertionError("only the local feed is allowed")
            return resolve(host, port, *args, **kwargs)

        self.enterContext(patch.object(socket, "getaddrinfo", loopback))
        self.now = int(time.time())
        self.slot = {"scope": "world", "k": "music", "p": "jazz", "title": "Example", "t": self.now - 120, "d": 180}

    def get(self, data, path="/nowplaying-world.svg", *, age=0, date=None, status=200, missing=False):
        self.feed.requests = []
        self.feed.raw = data if isinstance(data, bytes) else json.dumps(data).encode()
        self.feed.age, self.feed.date, self.feed.status = age, self.now if date is None else date, status
        conn = http.client.HTTPConnection(*self.api.server_address, timeout=3)
        try:
            conn.request("GET", path)
            response = conn.getresponse()
            body = response.read()
        finally:
            conn.close()
        if missing:
            self.assertEqual(response.status, 404)
            self.assertEqual(self.feed.requests, [])
            return
        self.assertEqual(response.status, 200)
        self.assertEqual(response.headers.get_content_type(), "image/svg+xml")
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertEqual(response.headers["X-Content-Type-Options"], "nosniff")
        self.assertIn("default-src 'none'", response.headers["Content-Security-Policy"])
        self.assertEqual(int(response.headers["Content-Length"]), len(body))
        self.assertLess(len(body), 2048)
        root = ET.fromstring(body)
        self.assertEqual(root.attrib["role"], "img")
        region = path.split("-")[1].split(".")[0]
        self.assertEqual(self.feed.requests, [("patefona-web:8080", f"/nowplaying-{region}.json")])
        self.assertIn(region.upper(), "".join(root.itertext()))
        return body

    def test_explicit_regions_and_deterministic_bounded_text(self):
        for scope in ("eu", "world", "kids"):
            with self.subTest(scope=scope):
                slot = dict(self.slot, scope=scope, p="music_box" if scope == "kids" else "jazz",
                            title="Огонёк & <guest>\x00\u202e" + "X" * 450)
                path = f"/nowplaying-{scope}.svg?region=ignored"
                body = self.get(slot, path)
                self.assertEqual(body, self.get(slot, path))
                self.assertIn("Огонёк &amp; &lt;guest&gt;".encode(), body)
                self.assertNotIn("\u202e".encode(), body)
                self.assertNotIn(b"X" * 60, body)
                self.assertIn(time.strftime("%Y-%m-%d %H:%M:%S UTC", time.gmtime(self.now + 60)).encode(), body)
                self.assertIn(b"Music Box" if scope == "kids" else b"Jazz on Bones", body)

    def test_long_programme_and_wide_title_use_separate_rows(self):
        body = self.get(dict(self.slot, p="watched", title="夜" * 80))
        lines = ET.fromstring(body).findall(".//{http://www.w3.org/2000/svg}text")
        self.assertEqual(len({line.attrib["y"] for line in lines}), 3)
        self.assertIn(b"Songs Under Surveillance", body)
        self.assertIn(("夜" * 22 + "…").encode(), body)

    def test_no_metadata_on_wrong_region_expiry_or_failure(self):
        self.assertIn(b"Example", self.get(self.slot))
        for delta in (
            {"t": self.now - 180}, {"scope": "eu"}, {"scope": None}, {"title": []}, {"t": self.now + 60},
            {"t": True}, {"d": 0}, {"d": float("inf")}, {"k": "lost"}, {"replacement_reason": "hold"},
        ):
            with self.subTest(delta=delta):
                body = self.get(dict(self.slot, **delta))
                self.assertIn(b"Unavailable", body)
                self.assertNotIn(b"Example", body)
        for options in ({"age": 90}, {"date": self.now - 90}, {"date": self.now + 60}, {"status": 404}, {"status": None}):
            with self.subTest(options=options):
                self.assertIn(b"Unavailable", self.get(self.slot, **options))
        for data in ([], None, b"{", b" " * 16384 + json.dumps(self.slot).encode()):
            body = self.get(data)
            self.assertIn(b"Unavailable", body)
            self.assertNotIn(b"Example", body)

    def test_region_cannot_be_selected_by_query_or_default(self):
        for path in ("/nowplaying.svg?region=world", "/nowplaying-invalid.svg"):
            self.get(None, path, missing=True)
