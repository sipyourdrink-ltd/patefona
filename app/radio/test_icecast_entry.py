"""Unit tests for deploy/icecast_entry.py geo-routing proxy & passthrough."""
from __future__ import annotations

import errno
import io
import socket
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, call, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "deploy"))
import icecast_entry as ie


class IcecastGeoProxyTests(unittest.TestCase):
    def test_rewrite_eu_vs_world_and_spain(self) -> None:
        # DE -> EU
        h, v, hd = ie.rewrite_http_request(b"GET /radio.mp3 HTTP/1.1\r\nHost: patefona.com\r\nCF-IPCountry: de")
        self.assertTrue(v)
        self.assertFalse(hd)
        self.assertTrue(h.startswith(b"GET /radio-eu.mp3 HTTP/1.1\r\n"))

        # NO (EEA) + query string -> EU warm
        h, v, hd = ie.rewrite_http_request(b"GET /radio-warm.mp3?ts=123 HTTP/1.1\r\nCf-Ipcountry: NO")
        self.assertTrue(v)
        self.assertFalse(hd)
        self.assertTrue(h.startswith(b"GET /radio-eu-warm.mp3?ts=123 HTTP/1.1\r\n"))

        # ES (Spain: life+80 p.m.a. for pre-1987 authors) -> World
        h, v, hd = ie.rewrite_http_request(b"GET /radio.mp3 HTTP/1.1\r\nCF-IPCountry: ES")
        self.assertTrue(v)
        self.assertTrue(h.startswith(b"GET /radio-world.mp3 HTTP/1.1\r\n"))

        # US HEAD -> upstream GET World warm + is_head=True
        h, v, hd = ie.rewrite_http_request(b"HEAD /radio-warm.mp3 HTTP/1.1\r\nCF-IPCountry: US")
        self.assertTrue(v)
        self.assertTrue(hd)
        self.assertTrue(h.startswith(b"GET /radio-world-warm.mp3 HTTP/1.1\r\n"))

        # Missing header -> World
        h, v, hd = ie.rewrite_http_request(b"GET /radio.mp3 HTTP/1.1\r\nHost: patefona.com")
        self.assertTrue(v)
        self.assertTrue(h.startswith(b"GET /radio-world.mp3 HTTP/1.1\r\n"))

        # Explicit mount /radio-eu.mp3 GET -> untouched, no Vary injection
        raw = b"GET /radio-eu.mp3 HTTP/1.1\r\nCF-IPCountry: US"
        h, v, hd = ie.rewrite_http_request(raw)
        self.assertFalse(v)
        self.assertFalse(hd)
        self.assertEqual(h, raw)

    def test_end_to_end_socket_proxy_get_and_put(self) -> None:
        seen_requests: list[bytes] = []
        up_srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        up_srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        up_srv.bind(("127.0.0.1", 0))
        up_port = up_srv.getsockname()[1]
        up_srv.listen(16)
        stop_ev = threading.Event()

        def _fake_icecast() -> None:
            while not stop_ev.is_set():
                try:
                    up_srv.settimeout(0.5)
                    c, _ = up_srv.accept()
                except OSError:
                    continue
                with c:
                    data = c.recv(4096)
                    seen_requests.append(data)
                    if data.startswith(b"PUT "):
                        c.sendall(b"HTTP/1.1 200 OK\r\n\r\n")
                        body = c.recv(4096)
                        seen_requests.append(body)
                        c.sendall(b"ACK")
                    else:
                        first_line = data.split(b"\r\n", 1)[0]
                        c.sendall(b"HTTP/1.0 200 OK\r\nContent-Type: audio/mpeg\r\n\r\n" + first_line)

        t = threading.Thread(target=_fake_icecast, daemon=True)
        t.start()

        proxy_srv = ie.start_geo_proxy("127.0.0.1", 0, "127.0.0.1", up_port, stop_ev)
        proxy_port = proxy_srv.getsockname()[1]
        try:
            # 1. EU listener on /radio-warm.mp3
            with socket.create_connection(("127.0.0.1", proxy_port), timeout=3) as s:
                s.sendall(b"GET /radio-warm.mp3 HTTP/1.1\r\nHost: patefona.com\r\nCF-IPCountry: FR\r\n\r\n")
                resp = b""
                while True:
                    ch = s.recv(4096)
                    if not ch:
                        break
                    resp += ch
            self.assertIn(b"Vary: CF-IPCountry\r\n", resp)
            self.assertIn(b"Cache-Control: no-store\r\n", resp)
            self.assertTrue(resp.endswith(b"GET /radio-eu-warm.mp3 HTTP/1.1"))

            # 2. World listener on /radio.mp3
            with socket.create_connection(("127.0.0.1", proxy_port), timeout=3) as s:
                s.sendall(b"GET /radio.mp3 HTTP/1.1\r\nHost: patefona.com\r\nCF-IPCountry: IL\r\n\r\n")
                resp = b""
                while True:
                    ch = s.recv(4096)
                    if not ch:
                        break
                    resp += ch
            self.assertIn(b"Vary: CF-IPCountry\r\n", resp)
            self.assertTrue(resp.endswith(b"GET /radio-world.mp3 HTTP/1.1"))

            # 3. Encoder PUT stream passthrough
            seen_requests.clear()
            with socket.create_connection(("127.0.0.1", proxy_port), timeout=3) as s:
                s.sendall(b"PUT /radio-eu.mp3 HTTP/1.1\r\nHost: localhost\r\n\r\n")
                ok = s.recv(1024)
                self.assertIn(b"200 OK", ok)
                s.sendall(b"MP3DATA12345")
                self.assertEqual(s.recv(16), b"ACK")
            self.assertTrue(any(b"MP3DATA12345" in x for x in seen_requests))
        finally:
            stop_ev.set()
            proxy_srv.close()
            up_srv.close()

    def test_accept_recovers_from_transient_errors_without_stopping_child(self) -> None:
        # Substitute a child that exits normally only after the recovered client
        # reaches the handler. The real supervisor can still signal this child.
        with tempfile.TemporaryDirectory() as tmp, subprocess.Popen(
            [sys.executable, "-c", "import sys; sys.stdin.read()"],
            stdin=subprocess.PIPE,
        ) as child:
            assert child.stdin is not None
            next_client = object()
            listener_closed = threading.Event()
            listener = Mock()
            listener.close.side_effect = listener_closed.set
            accepts = iter([
                OSError(errno.EMFILE, "synthetic descriptor exhaustion"),
                OSError(errno.EPROTO, "synthetic pending TCP/IP error"),
                OSError(errno.ENETDOWN, "synthetic pending network error"),
                (next_client, None),
            ])
            handled = []

            def accept():
                item = next(accepts, None)
                if isinstance(item, OSError):
                    raise item
                if item is not None:
                    return item
                listener_closed.wait(2)
                raise OSError(errno.EBADF, "synthetic listener closed")

            def handle(client, host, port):
                handled.append((client, child.poll()))
                child.stdin.close()

            listener.accept.side_effect = accept
            relay = Mock()
            relay._yp_thread.is_alive.return_value = True
            template = Path(tmp) / "icecast.xml.template"
            template.write_text("<icecast></icecast>")
            try:
                with (
                    patch.object(ie, "WORK", Path(tmp) / "runtime"),
                    patch.object(ie, "TEMPLATE", template),
                    patch.object(ie, "start_yp_relay", return_value=relay),
                    patch.object(ie, "fallback_loop"),
                    patch.object(ie.signal, "signal"),
                    patch.object(ie.socket, "socket", return_value=listener),
                    patch.object(ie, "handle_proxy_client", side_effect=handle),
                    patch.object(ie.subprocess, "Popen", return_value=child),
                    patch.object(child, "terminate", wraps=child.terminate) as terminate,
                    patch.object(child, "kill", wraps=child.kill) as kill,
                ):
                    with self.assertRaises(SystemExit) as stopped:
                        ie.main()
                    self.assertEqual(handled, [(next_client, None)])
                    self.assertEqual(stopped.exception.code, 0)
                    terminate.assert_not_called()
                    kill.assert_not_called()
            finally:
                if not child.stdin.closed:
                    child.stdin.close()
                child.wait(timeout=3)

    def test_accept_retry_is_capped_and_logs_are_rate_limited(self) -> None:
        listener = Mock()
        closed = threading.Event()
        handled = threading.Event()
        listener.close.side_effect = closed.set
        stop = Mock(spec=threading.Event)
        stop.is_set.return_value = False
        stop.wait.return_value = False
        client = object()
        listener.accept.side_effect = [
            *[OSError(errno.EMFILE, "synthetic error") for _ in range(5)],
            (client, None),
            OSError(errno.ECONNABORTED, "synthetic aborted connection"),
            OSError(errno.EBADF, "synthetic permanent error"),
        ]
        stderr = io.StringIO()
        with (
            patch.object(ie.socket, "socket", return_value=listener),
            patch.object(ie, "handle_proxy_client", side_effect=lambda *_: handled.set()) as handle,
            patch.object(ie.sys, "stderr", stderr),
            patch.object(ie.time, "monotonic", side_effect=[0.0, 0.05, 0.15, 0.35, 0.55, 6.0]),
        ):
            try:
                ie.start_geo_proxy("127.0.0.1", 0, "127.0.0.1", 8001, stop)
                self.assertTrue(closed.wait(2), "the permanent error must close the listener")
                self.assertTrue(handled.wait(2), "a recovered client must reach the handler")
                handle.assert_called_once_with(client, "127.0.0.1", 8001)
                self.assertEqual(stop.wait.call_args_list, [
                    call(0.05), call(0.1), call(0.2), call(0.2), call(0.2), call(0.05),
                ])
                self.assertEqual(stderr.getvalue().count("retrying"), 2)
                self.assertIn("EMFILE", stderr.getvalue())
                self.assertIn("ECONNABORTED", stderr.getvalue())
                self.assertNotIn("EBADF", stderr.getvalue())
            finally:
                proxy_thread = ie._PROXY_THREADS.pop(id(listener), None)
                if proxy_thread is not None:
                    proxy_thread.join(2)

    def test_yp_relay_rewrites_main_mounts_and_forwards_yp_headers(self) -> None:
        import http.server
        import urllib.error
        import urllib.parse
        import urllib.request

        seen_bodies: list[dict[str, str]] = []

        class FakeXiphHandler(http.server.BaseHTTPRequestHandler):
            def log_message(self, fmt: str, *args) -> None:  # noqa: A002
                return

            def do_POST(self) -> None:  # noqa: N802
                n = int(self.headers.get("Content-Length") or "0")
                body = self.rfile.read(n).decode("utf-8")
                seen_bodies.append(dict(urllib.parse.parse_qsl(body, keep_blank_values=True)))
                self.send_response(200)
                self.send_header("YPResponse", "1")
                self.send_header("SID", "sid-main-123")
                self.send_header("TouchFreq", "200")
                self.send_header("Content-Length", "0")
                self.end_headers()

        xiph = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FakeXiphHandler)
        xiph_port = xiph.server_address[1]
        stop_ev = threading.Event()
        threading.Thread(target=xiph.serve_forever, daemon=True).start()
        relay = ie.start_yp_relay("127.0.0.1", 0, f"http://127.0.0.1:{xiph_port}/cgi-bin/yp-cgi", stop_ev, public_host="patefona.com")
        relay_port = relay.server_address[1]
        try:
            raw_post = urllib.parse.urlencode({
                "action": "add",
                "sn": "Patefona (World) · ламповый",
                "listenurl": "http://patefona.com:8001/radio-world-warm.mp3",
                "url": "http://localhost",
                "b": "128",
            }).encode("utf-8")
            req = urllib.request.Request(f"http://127.0.0.1:{relay_port}/yp-cgi", data=raw_post, method="POST")
            with urllib.request.urlopen(req, timeout=3) as resp:
                self.assertEqual(resp.status, 200)
                self.assertEqual(resp.headers.get("YPResponse"), "1")
                self.assertEqual(resp.headers.get("SID"), "sid-main-123")
                self.assertEqual(resp.headers.get("TouchFreq"), "200")
            self.assertEqual(len(seen_bodies), 1)
            self.assertEqual(seen_bodies[0]["listenurl"], "https://patefona.com/radio-warm.mp3")
            self.assertEqual(seen_bodies[0]["sn"], "Patefona · ламповый")
            self.assertEqual(seen_bodies[0]["url"], "https://patefona.com")

            # Touch/remove with SID (no listenurl) forwards cleanly
            touch_post = urllib.parse.urlencode({"action": "touch", "sid": "sid-main-123", "st": "Track"}).encode("utf-8")
            with urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{relay_port}/yp-cgi", data=touch_post, method="POST"), timeout=3) as resp:
                self.assertEqual(resp.status, 200)
                self.assertEqual(resp.headers.get("YPResponse"), "1")
            self.assertEqual(len(seen_bodies), 2)
            self.assertEqual(seen_bodies[1]["action"], "touch")

            # Non-public mounts (/radio-eu.mp3, /radio-kids.mp3, /radio-fallback.mp3) and missing listenurl on add are blocked locally
            for bad_payload in (
                {"action": "add", "sn": "EU", "listenurl": "http://patefona.com:8001/radio-eu.mp3"},
                {"action": "add", "sn": "Kids", "listenurl": "http://patefona.com:8001/radio-kids.mp3"},
                {"action": "add", "sn": "Fallback", "listenurl": "http://patefona.com:8001/radio-fallback.mp3"},
                {"action": "add", "sn": "MissingListenUrl"},
                {"action": "touch", "sid": "sid-main-123", "listenurl": "http://patefona.com:8001/radio-eu-warm.mp3"},
            ):
                bad_bytes = urllib.parse.urlencode(bad_payload).encode("utf-8")
                with urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{relay_port}/yp-cgi", data=bad_bytes, method="POST"), timeout=3) as resp:
                    self.assertEqual(resp.status, 200)
                    self.assertEqual(resp.headers.get("YPResponse"), "0")
                    self.assertEqual(resp.headers.get("SID"), "-1")
                    self.assertEqual(resp.headers.get("YPMessage"), "mount not public")
            # Upstream Xiph must NOT have received any of the 5 blocked requests
            self.assertEqual(len(seen_bodies), 2)

            # Malformed Content-Length returns 400 + YPResponse: 0 without crashing relay
            with socket.create_connection(("127.0.0.1", relay_port), timeout=3) as s:
                s.sendall(b"POST /yp-cgi HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: nope\r\nConnection: close\r\n\r\n")
                raw_resp = s.recv(4096)
            self.assertIn(b"400 ", raw_resp)
            self.assertIn(b"YPResponse: 0", raw_resp)

            # Upstream connection failure returns 502 + YPResponse: 0 / SID: -1
            xiph.shutdown()
            xiph.server_close()
            try:
                urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{relay_port}/yp-cgi", data=raw_post, method="POST"), timeout=3)
                self.fail("expected HTTPError 502")
            except urllib.error.HTTPError as e:
                with e:
                    self.assertEqual(e.code, 502)
                    self.assertEqual(e.headers.get("YPResponse"), "0")
                    self.assertEqual(e.headers.get("SID"), "-1")
        finally:
            stop_ev.set()
            relay.shutdown()
            relay.server_close()
            try:
                xiph.shutdown()
                xiph.server_close()
            except OSError:
                pass


if __name__ == "__main__":
    unittest.main()
