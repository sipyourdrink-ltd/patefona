"""Run: python3 -I mixer/test_server.py   (from app/). Loopback only, fake mixer: no upstream LLM, no outside network."""
import http.client
import io
import json
import socket
import sys
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import server  # noqa: E402
from limits import Cache, Limits, SingleFlight  # noqa: E402
from llm_client import BadOutput, Busy  # noqa: E402

OUT = {"picks": [{"id": 1, "why": "w"}], "wider": [], "clarify": None, "model": "m"}


class FakeMixer:
    model, version = "fake:free", "v1"

    def __init__(self, fn=None, delay=0.0):
        self.fn, self.delay, self.calls, self.lock = fn, delay, 0, threading.Lock()

    def mix(self, q, lang="ru"):
        with self.lock:
            self.calls += 1
        time.sleep(self.delay)
        if self.fn:
            return self.fn()
        return dict(OUT)


class NoSlots:
    def acquire(self, timeout=None):
        return False

    def release(self):
        raise AssertionError("released a slot that was never taken")


class Base(unittest.TestCase):
    def setUp(self):
        self._saved = {k: getattr(server.State, k) for k in ("mixer", "limits", "cache", "upstream", "flight")}
        server.State.limits = Limits(minute=1000, day=1000, daily_cap=1000)
        server.State.cache = Cache(None)
        server.State.flight = SingleFlight(wait=10)
        server.State.mixer = FakeMixer()
        self.addCleanup(lambda: [setattr(server.State, k, v) for k, v in self._saved.items()])

    def serve(self, max_handlers=32):
        srv = server.BoundedServer(("127.0.0.1", 0), server.Handler, max_handlers=max_handlers)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(lambda: (srv.shutdown(), srv.server_close()))
        return srv.server_address[1]

    @staticmethod
    def post(port, body, headers=None, raw=None):
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        h = {"Content-Type": "application/json"} if headers is None else headers
        c.request("POST", "/api/mix", body=body if raw is None else raw, headers=h)
        r = c.getresponse()
        data = r.read()
        c.close()
        return r, data

    @staticmethod
    def raw_exchange(port, payload):
        s = socket.create_connection(("127.0.0.1", port), timeout=10)
        s.sendall(payload)
        buf = b""
        while True:
            chunk = s.recv(4096)
            if not chunk:
                break
            buf += chunk
        s.close()
        return buf


class RefundTests(Base):
    def run_mix(self, fn):
        server.State.mixer = FakeMixer(fn)
        return server.mix_once("k", "query", "ru", "c1")

    def test_bad_output_keeps_quota_spent(self):
        def bad():
            raise BadOutput("no JSON")
        with mock.patch.object(sys, "stderr", io.StringIO()):
            with self.assertRaises(server.Failed):
                self.run_mix(bad)
        self.assertEqual((server.State.limits.total, server.State.limits.per_day["c1"]), (1, 1))

    def test_other_failure_after_call_keeps_quota_spent(self):
        def boom():
            raise RuntimeError("LLM gateway HTTP 400")
        with mock.patch.object(sys, "stderr", io.StringIO()):
            with self.assertRaises(server.Failed):
                self.run_mix(boom)
        self.assertEqual(server.State.limits.total, 1)

    def test_busy_before_a_response_is_refunded(self):
        def busy():
            raise Busy("HTTP 429")
        with mock.patch.object(sys, "stderr", io.StringIO()):
            with self.assertRaises(server.Failed):
                self.run_mix(busy)
        self.assertEqual((server.State.limits.total, server.State.limits.per_day), (0, {}))

    def test_no_upstream_slot_is_refunded(self):
        server.State.upstream = NoSlots()
        with self.assertRaises(server.Failed):
            server.mix_once("k", "query", "ru", "c1")
        self.assertEqual(server.State.limits.total, 0)
        self.assertEqual(server.State.mixer.calls, 0)

    def test_success_is_cached_and_costs_one_call(self):
        out, cached = server.mix_once("k", "query", "ru", "c1")
        self.assertFalse(cached)
        out2, cached2 = server.mix_once("k", "query", "ru", "c1")
        self.assertTrue(cached2)
        self.assertEqual((server.State.mixer.calls, server.State.limits.total), (1, 1))


class LoggingTests(Base):
    def test_failure_is_logged_without_query_or_key(self):
        secret = "sk-test-v1-abcdef123456"

        def boom():
            raise RuntimeError(f"provider canary: {secret}\nsuper-private-query")
        server.State.mixer = FakeMixer(boom)
        err = io.StringIO()
        with mock.patch.dict("os.environ", {"MIXER_LLM_API_KEY": secret}), mock.patch.object(sys, "stderr", err):
            with self.assertRaises(server.Failed):
                server.mix_once("k", "super-private-query", "ru", "c1")
        self.assertEqual(err.getvalue(), "mixer error in mixer: RuntimeError\n")

    def test_only_numeric_http_status_is_logged(self):
        for status, suffix in ((429, " status=429"), ("provider canary", ""), (999, "")):
            with self.subTest(status=status), mock.patch.object(sys, "stderr", io.StringIO()) as err:
                exc = Busy("provider canary")
                exc.status = status
                server.log_error("upstream busy", exc)
                self.assertEqual(err.getvalue(), f"mixer error in upstream busy: Busy{suffix}\n")

    def test_signed_pages_suppress_referrers_and_log_only_the_path(self):
        port = self.serve()
        err = io.StringIO()
        for prefix in ("/api/subscribe", "/api/mix/subscribe"):
            for action in ("confirm", "unsubscribe"):
                path = f"{prefix}/{action}"
                with self.subTest(path=path), mock.patch.object(sys, "stderr", err):
                    c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
                    c.request("GET", path + "?e=private-reader%40example.com&l=en&x=1&t=deadbeef")
                    r = c.getresponse()
                    r.read()
                    c.close()
                    self.assertEqual(r.status, 400)
                    self.assertEqual(r.getheader("Referrer-Policy"), "no-referrer")
                    self.assertEqual(r.getheader("Cache-Control"), "no-store")
                    self.assertIn(f"{path} 400", err.getvalue())
        logged = err.getvalue()
        self.assertNotIn("private-reader", logged)
        self.assertNotIn("example.com", logged)
        self.assertNotIn("deadbeef", logged)
        self.assertNotIn("?", logged)


class SingleFlightTests(Base):
    def test_identical_concurrent_queries_make_one_model_call(self):
        server.State.mixer = FakeMixer(delay=0.4)
        port = self.serve()
        results = []

        def go():
            r, data = self.post(port, json.dumps({"q": "Мастер и Маргарита", "lang": "ru"}))
            results.append((r.status, json.loads(data)))
        ts = [threading.Thread(target=go) for _ in range(4)]
        [t.start() for t in ts]
        [t.join() for t in ts]
        self.assertEqual([s for s, _ in results], [200] * 4)
        self.assertEqual(server.State.mixer.calls, 1)
        self.assertEqual(server.State.limits.total, 1)
        self.assertEqual(sum(1 for _, j in results if not j["cached"]), 1)

    def test_followers_retry_when_leader_hit_its_own_quota(self):
        # leader's client is over the day limit; the follower (other client) must still get an answer
        server.State.limits = Limits(minute=1000, day=1, daily_cap=1000)
        server.State.limits.reserve_call("leader")
        server.State.mixer = FakeMixer(delay=0.2)
        out = {}
        gate = threading.Event()

        def leader():
            try:
                server.State.flight.run("k", lambda: (gate.wait(5), server.mix_once("k", "q", "ru", "leader"))[1],
                                        retry_on=(server.Rejected,))
            except server.Rejected as e:
                out["leader"] = str(e)

        def follower():
            out["follower"] = server.State.flight.run(
                "k", lambda: server.mix_once("k", "q", "ru", "other"), retry_on=(server.Rejected,))[0][0]
        a = threading.Thread(target=leader)
        a.start()
        time.sleep(0.1)
        b = threading.Thread(target=follower)
        b.start()
        time.sleep(0.1)
        gate.set()
        a.join()
        b.join()
        self.assertEqual(out["leader"], "day")
        self.assertEqual(out["follower"]["picks"][0]["id"], 1)


class HttpHardeningTests(Base):
    def test_negative_and_non_numeric_content_length_rejected(self):
        port = self.serve()
        for cl in (b"-1", b"abc", b"1e3", b"+5", b"\xc2\xb2"):
            resp = self.raw_exchange(port, b"POST /api/mix HTTP/1.0\r\nContent-Type: application/json\r\n"
                                           b"Content-Length: " + cl + b"\r\n\r\n{}")
            self.assertTrue(resp.startswith(b"HTTP/1.0 400"), (cl, resp[:60]))

    def test_oversized_body_413(self):
        port = self.serve()
        r, _ = self.post(port, "x" * 5000)
        self.assertEqual(r.status, 413)

    def test_chunked_rejected_with_411(self):
        port = self.serve()
        resp = self.raw_exchange(port, b"POST /api/mix HTTP/1.1\r\nContent-Type: application/json\r\n"
                                       b"Transfer-Encoding: chunked\r\n\r\n5\r\n{\"q\":\r\n0\r\n\r\n")
        self.assertTrue(resp.startswith(b"HTTP/1.0 411"), resp[:60])

    def test_options_is_204_without_body_and_has_allow_methods(self):
        port = self.serve()
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        c.request("OPTIONS", "/api/mix")
        r = c.getresponse()
        self.assertEqual(r.status, 204)
        self.assertEqual(r.read(), b"")
        self.assertIn("POST", r.getheader("Access-Control-Allow-Methods"))
        self.assertIsNone(r.getheader("Content-Length"))
        c.close()

    def test_post_requires_json_content_type(self):
        port = self.serve()
        body = json.dumps({"q": "hello world"})
        for ct in ("text/plain", "application/x-www-form-urlencoded", "multipart/form-data"):
            r, _ = self.post(port, body, headers={"Content-Type": ct})
            self.assertEqual(r.status, 415, ct)
        r, _ = self.post(port, body, headers={})
        self.assertEqual(r.status, 415)
        self.assertEqual(server.State.mixer.calls, 0)
        r, data = self.post(port, body, headers={"Content-Type": "Application/JSON; charset=utf-8"})
        self.assertEqual((r.status, json.loads(data)["picks"][0]["id"]), (200, 1))

    def test_deeply_nested_json_is_400_not_a_crash(self):
        port = self.serve()
        r, _ = self.post(port, "[" * 2000 + "]" * 2000)
        self.assertEqual(r.status, 400)

    def test_upstream_failure_is_503_and_logged(self):
        def bad():
            raise BadOutput("no JSON in 5 chars")
        server.State.mixer = FakeMixer(bad)
        port = self.serve()
        err = io.StringIO()
        with mock.patch.object(sys, "stderr", err):
            r, data = self.post(port, json.dumps({"q": "secret listener words"}))
        self.assertEqual(r.status, 503)
        self.assertIn("BadOutput", err.getvalue())
        self.assertNotIn("secret listener words", err.getvalue())
        self.assertNotIn("BadOutput", data.decode())


class ConcurrencyCapTests(Base):
    def test_extra_connections_get_503_when_slots_are_full(self):
        port = self.serve(max_handlers=1)
        hog = socket.create_connection(("127.0.0.1", port), timeout=10)  # holds the only handler slot, sends nothing
        try:
            time.sleep(0.3)
            c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
            c.request("GET", "/api/health")
            r = c.getresponse()
            self.assertEqual(r.status, 503)
            self.assertIn("message", json.loads(r.read()))
            c.close()
        finally:
            hog.close()
        time.sleep(0.5)  # the hog's thread sees EOF and frees its slot
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        c.request("GET", "/api/health")
        self.assertEqual(c.getresponse().status, 200)
        c.close()

    def test_handler_has_a_socket_timeout(self):
        self.assertTrue(0 < server.Handler.timeout <= 15)

    def test_stalled_client_is_dropped_after_timeout(self):
        with mock.patch.object(server.Handler, "timeout", 0.5):
            port = self.serve(max_handlers=1)
            hog = socket.create_connection(("127.0.0.1", port), timeout=10)
            try:
                time.sleep(1.5)  # handler timed out and released its slot
                c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
                c.request("GET", "/api/health")
                self.assertEqual(c.getresponse().status, 200)
                c.close()
            finally:
                hog.close()


class ClientKeyInServerTests(Base):
    def test_ipv6_clients_share_one_rate_key(self):
        h = server.Handler.__new__(server.Handler)
        h.headers = {}
        keys = set()
        for addr in ("2001:db8:1:2:aaaa::1", "2001:db8:1:2:bbbb:cccc::9"):
            h.client_address = (addr, 1234)
            keys.add(h.client_ip())
        self.assertEqual(keys, {"2001:db8:1:2::/64"})
        h.client_address = ("203.0.113.7", 1)
        self.assertEqual(h.client_ip(), "203.0.113.7")


if __name__ == "__main__":
    unittest.main()
