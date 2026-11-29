"""Run: python3 -I mixer/test_limits.py   (from app/)"""
import json
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
from limits import MAX_LINE, Cache, Limits, SingleFlight, client_key, message  # noqa: E402


class Clock:
    def __init__(self):
        self.t = 1_700_000_000.0

    def __call__(self):
        return self.t


class T(unittest.TestCase):
    def test_minute_window(self):
        c = Clock()
        L = Limits(minute=5, clock=c)
        self.assertEqual([L.check_minute("a") for _ in range(5)], [None] * 5)
        self.assertEqual(L.check_minute("a"), "minute")
        self.assertIsNone(L.check_minute("b"))
        c.t += 61
        self.assertIsNone(L.check_minute("a"))

    def test_day_and_global(self):
        c = Clock()
        L = Limits(day=2, daily_cap=3, clock=c)
        self.assertIsNone(L.reserve_call("a"))
        self.assertIsNone(L.reserve_call("a"))
        self.assertEqual(L.reserve_call("a"), "day")
        self.assertIsNone(L.reserve_call("b"))
        self.assertEqual(L.reserve_call("c"), "global")
        c.t += 86400
        self.assertIsNone(L.reserve_call("c"))

    def test_refund(self):
        L = Limits(day=1, daily_cap=1)
        self.assertIsNone(L.reserve_call("a"))
        L.refund_call("a")
        self.assertIsNone(L.reserve_call("a"))

    def test_cache_lru_and_persist(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "c.jsonl"
            c = Cache(p, max_entries=2)
            c.put("1", {"x": 1})
            c.put("2", {"x": 2})
            c.get("1")
            c.put("3", {"x": 3})
            self.assertIsNone(c.get("2"))
            self.assertEqual(c.get("1"), {"x": 1})
            self.assertEqual(Cache(p, max_entries=2).get("3"), {"x": 3})

    def test_client_key_ipv6_slash64_ipv4_slash32(self):
        self.assertEqual(client_key("2001:db8:aa:bb:1:2:3:4"), client_key("2001:db8:aa:bb:ffff::1"))
        self.assertEqual(client_key("2001:db8:aa:bb:1::1"), "2001:db8:aa:bb::/64")
        self.assertNotEqual(client_key("2001:db8:aa:bb::1"), client_key("2001:db8:aa:cc::1"))
        self.assertEqual(client_key("203.0.113.9"), "203.0.113.9")
        self.assertEqual(client_key("::ffff:203.0.113.9"), "203.0.113.9")
        self.assertEqual(client_key("fe80::1%eth0"), "fe80::/64")
        self.assertEqual(client_key("not-an-ip"), "not-an-ip")
        # rotating host bits must not bypass the per-minute and per-day limits
        L = Limits(minute=2, day=1)
        self.assertIsNone(L.check_minute(client_key("2001:db8::1")))
        self.assertIsNone(L.check_minute(client_key("2001:db8::2")))
        self.assertEqual(L.check_minute(client_key("2001:db8::3")), "minute")
        self.assertIsNone(L.reserve_call(client_key("2001:db8::1")))
        self.assertEqual(L.reserve_call(client_key("2001:db8::4")), "day")

    def test_refund_token_ignored_after_utc_rollover(self):
        c = Clock()
        c.t = 1_700_006_390.0  # 23:59:50 UTC (1_700_006_400 is the next midnight)
        L = Limits(day=5, daily_cap=5, clock=c)
        why, token = L.reserve("a")
        self.assertIsNone(why)
        c.t += 20  # now past midnight; a new day's call is reserved first
        self.assertIsNone(L.reserve_call("a"))
        self.assertEqual(L.total, 1)
        L.refund_call(token)  # stale: must not touch today's counters
        self.assertEqual((L.total, L.per_day["a"]), (1, 1))
        _, fresh = L.reserve("a")
        L.refund_call(fresh)
        self.assertEqual((L.total, L.per_day["a"]), (1, 1))

    def test_per_day_pruned_on_rollover_and_refund(self):
        c = Clock()
        L = Limits(day=5, daily_cap=100, clock=c)
        for i in range(50):
            L.reserve_call(f"c{i}")
        self.assertEqual(len(L.per_day), 50)
        c.t += 86400
        L.reserve_call("new")
        self.assertEqual(list(L.per_day), ["new"])
        _, token = L.reserve("x")
        L.refund_call(token)
        self.assertNotIn("x", L.per_day)  # no zero rows left behind

    def test_cache_loads_streaming_and_compacts_atomically(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "c.jsonl"
            rows = [json.dumps({"k": str(i), "v": {"x": i}}) for i in range(500)]
            junk = ["", "not json", '{"k": 1}', "[]", "null", "x" * (MAX_LINE + 10)]
            p.write_text("\n".join(junk + rows) + "\n", encoding="utf-8")
            with p.open("ab") as f:
                f.write(b'\xff\xfe broken utf8\n')
            c = Cache(p, max_entries=100)
            self.assertEqual(len(c.data), 100)
            self.assertIsNone(c.get("399"))
            self.assertEqual(c.get("499"), {"x": 499})
            # 500+ rows > 2 * 100: compacted at startup to exactly the live entries, no temp file left
            lines = p.read_text(encoding="utf-8").splitlines()
            self.assertEqual(len(lines), 100)
            self.assertEqual([f.name for f in Path(d).iterdir()], ["c.jsonl"])
            # growth past 2x triggers compaction on put
            for i in range(150):
                c.put(f"n{i}", {"x": i})
            self.assertLessEqual(len(p.read_text(encoding="utf-8").splitlines()), 200)
            reloaded = Cache(p, max_entries=100)
            self.assertEqual(reloaded.get("n149"), {"x": 149})
            self.assertEqual(len(reloaded.data), 100)
            self.assertEqual([f.name for f in Path(d).iterdir()], ["c.jsonl"])

    def test_cache_load_does_not_read_whole_file(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "c.jsonl"
            p.write_text("\n".join(json.dumps({"k": str(i), "v": i}) for i in range(1000)) + "\n", encoding="utf-8")
            with mock.patch.object(Path, "read_text", side_effect=AssertionError("whole-file read")):
                c = Cache(p, max_entries=10)
            self.assertEqual(len(c.data), 10)

    def test_single_flight_coalesces_and_cleans_up(self):
        sf, calls, gate = SingleFlight(wait=5), [], threading.Event()

        def work():
            calls.append(1)
            gate.wait(5)
            return "v"
        res = []
        ts = [threading.Thread(target=lambda: res.append(sf.run("k", work))) for _ in range(5)]
        for t in ts:
            t.start()
        time.sleep(0.2)
        gate.set()
        for t in ts:
            t.join()
        self.assertEqual(len(calls), 1)
        self.assertEqual(sorted(led for _, led in res), [False] * 4 + [True])
        self.assertEqual(sf.calls, {})
        self.assertEqual(sf.run("k", lambda: "again"), ("again", True))  # key is free again

    def test_messages(self):
        for k in ("minute", "day", "global", "busy"):
            self.assertNotEqual(message(k, "en"), message(k, "ru"))


if __name__ == "__main__":
    unittest.main()
