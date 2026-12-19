"""Unit tests for radio/aircheck.py (silencedetect parsing, Prometheus exposition contract, 7-day retention)."""
import importlib.util
import json
import os
import re
import sys
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("aircheck", Path(__file__).with_name("aircheck.py"))
ac = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = ac
spec.loader.exec_module(ac)


class AircheckTests(unittest.TestCase):
    def test_only_eu_can_use_the_legacy_nowplaying_copy(self):
        with tempfile.TemporaryDirectory() as td:
            data = Path(td)
            mirror = data / "nowplaying.json"
            mirror.write_text('{"ref": "eu-copy"}')
            for region in ("eu", "world", "kids"):
                with self.subTest(region=region):
                    name = f"nowplaying-{region}.json"
                    fallback = {"ref": "eu-copy"} if region == "eu" else {}
                    self.assertEqual(ac.read_nowplaying(data, name), fallback)
                    (data / name).write_text("{")
                    self.assertEqual(ac.read_nowplaying(data, name), fallback)
                    (data / name).write_text(json.dumps({"ref": region}))
                    self.assertEqual(ac.read_nowplaying(data, name), {"ref": region})

    def test_non_object_nowplaying_is_unavailable_to_the_cue_logger(self):
        with tempfile.TemporaryDirectory() as td:
            data = Path(td)
            for payload in ("[]", "null", '"invalid"', "42", "false"):
                with self.subTest(payload=payload):
                    (data / "nowplaying-eu.json").write_text(payload)
                    (data / "nowplaying.json").write_text(payload)
                    self.assertEqual(ac.read_nowplaying(data, "nowplaying-eu.json"), {})

    def test_silence_log_waits_for_its_own_stream_metadata(self):
        with tempfile.TemporaryDirectory() as td:
            data = Path(td)
            archive = data / "archive"
            (data / "nowplaying.json").write_text('{"ref": "eu-copy"}')
            st = ac.StreamState(*next(row for row in ac.STREAMS if row[0] == "world_warm"))
            ac.parse_silence_line("silence_start: 12", st, 12, 100, archive, data)
            (data / st.np_file).write_text('{"ref": "world-track"}')
            ac.parse_silence_line("silence_end: 16 | silence_duration: 4", st, 16, 104, archive, data)
            rows = [json.loads(line) for line in (archive / "silences.jsonl").read_text().splitlines()]
            self.assertEqual([row["nowplaying"] for row in rows], [{}, {"ref": "world-track"}])

    def test_silencedetect_lifecycle_and_jsonl(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            arch = td / "archive"
            data = td / "data"
            data.mkdir()
            (data / "nowplaying-eu.json").write_text(json.dumps({"ref": "g123", "title": "Test Side", "p": "jazz"}))
            st = ac.StreamState("eu_warm", "/radio-eu-warm.mp3", ["/radio-warm.mp3", "/radio-eu-warm.mp3"],
                                "eu", "nowplaying-eu.json", connected=True)

            ev1 = ac.parse_silence_line("[silencedetect @ 0x1] silence_start: 42.5", st, 100.0, 1700000000.0, arch, data)
            self.assertIsNotNone(ev1)
            self.assertEqual(ev1["event"], "silence_start")
            self.assertEqual(ev1["nowplaying"]["ref"], "g123")
            # At t_mono=103.5 (3.5 s after silence_start log, so 5.5 s into the silence): active=1, ~5.5 s accrued
            active, sec, events, conn = st.snapshot(103.5)
            self.assertEqual((active, events, conn), (1, 1, True))
            self.assertAlmostEqual(sec, 5.5, places=2)

            ev2 = ac.parse_silence_line(
                "[silencedetect @ 0x1] silence_end: 49.0 | silence_duration: 6.5",
                st, 104.5, 1700000004.5, arch, data
            )
            self.assertIsNotNone(ev2)
            self.assertEqual(ev2["event"], "silence_end")
            self.assertAlmostEqual(ev2["duration_s"], 6.5)
            active2, sec2, events2, _ = st.snapshot(110.0)
            self.assertEqual((active2, events2), (0, 1))
            self.assertAlmostEqual(sec2, 6.5, places=2)

            rows = [json.loads(x) for x in (arch / "silences.jsonl").read_text().splitlines()]
            self.assertEqual([r["event"] for r in rows], ["silence_start", "silence_end"])

    def test_prometheus_contract_series(self):
        states = [ac.StreamState(k, m, lbls, tag, npf, connected=True) for k, m, lbls, tag, npf in ac.STREAMS]
        ice = {
            "/radio-eu-warm.mp3": {"up": 1, "listeners": 3},
            "/radio-eu.mp3": {"up": 1, "listeners": 2},
            "/radio-world-warm.mp3": {"up": 1, "listeners": 4},
            "/radio-world.mp3": {"up": 1, "listeners": 1},
        }
        text = ac.format_prometheus(states, ice, 1796020000.2, 50.0)
        for mount in ("/radio-warm.mp3", "/radio-eu-warm.mp3", "/radio.mp3", "/radio-eu.mp3",
                      "/radio-world.mp3", "/radio-world-warm.mp3"):
            self.assertIn(f'patefona_stream_silence_active{{mount="{mount}"}} 0', text)
            self.assertIn(f'patefona_stream_silence_seconds_total{{mount="{mount}"}} 0.00', text)
            self.assertIn(f'patefona_stream_silence_events_total{{mount="{mount}"}} 0', text)
            self.assertIn(f'patefona_stream_up{{mount="{mount}"}} 1', text)
        # Aggregated alias listeners: warm = 3 + 4 = 7, clean = 2 + 1 = 3
        self.assertIn('patefona_icecast_listeners{mount="/radio-warm.mp3"} 7', text)
        self.assertIn('patefona_icecast_listeners{mount="/radio.mp3"} 3', text)
        self.assertIn("patefona_archive_last_segment_timestamp_seconds 1796020000", text)

    @staticmethod
    def _audience_fixture():
        states = [ac.StreamState(k, m, lbls, tag, npf, connected=True) for k, m, lbls, tag, npf in ac.STREAMS]
        ice = {
            "/radio-eu-warm.mp3": {"up": 1, "listeners": 3},
            "/radio-eu.mp3": {"up": 1, "listeners": 2},
            "/radio-world-warm.mp3": {"up": 1, "listeners": 4},
            "/radio-world.mp3": {"up": 1, "listeners": 1},
            "/radio-kids-warm.mp3": {"up": 1, "listeners": 5},
            "/radio-kids.mp3": {"up": 1, "listeners": 6},
            # Icecast's own alias mounts carry no clients behind the geo proxy; a stray value must be ignored.
            "/radio.mp3": {"up": 1, "listeners": 99},
            "/radio-warm.mp3": {"up": 1, "listeners": 99},
        }
        return states, ice

    @staticmethod
    def _series(text, name):
        out = []
        for labels, val in re.findall(rf"^{name}\{{([^}}]*)\}} (\d+)$", text, flags=re.M):
            out.append((dict(re.findall(r'(\w+)="([^"]*)"', labels)), int(val)))
        return out

    def test_audience_now_has_one_alias_free_series_per_real_mount(self):
        states, ice = self._audience_fixture()
        text = ac.format_prometheus(states, ice, 1796020000.2, 50.0)
        aud = self._series(text, "patefona_audience_now")
        self.assertEqual(
            sorted((d["channel"], d["stream"]) for d, _ in aud),
            sorted([("radio", "eu"), ("radio", "eu-warm"), ("radio", "world"), ("radio", "world-warm"),
                    ("kids", "kids"), ("kids", "kids-warm")]),
        )
        by_stream = {d["stream"]: v for d, v in aud}
        self.assertEqual(by_stream, {"eu": 2, "eu-warm": 3, "world": 1, "world-warm": 4, "kids": 6, "kids-warm": 5})

    def test_audience_sum_equals_real_mounts_even_with_alias_rows(self):
        states, ice = self._audience_fixture()
        text = ac.format_prometheus(states, ice, 1796020000.2, 50.0)
        aud = self._series(text, "patefona_audience_now")
        radio = sum(v for d, v in aud if d["channel"] == "radio")
        real_radio = sum(ice[m]["listeners"] for m in
                         ("/radio-eu.mp3", "/radio-eu-warm.mp3", "/radio-world.mp3", "/radio-world-warm.mp3"))
        self.assertEqual(radio, real_radio)
        self.assertEqual(radio, 10)
        self.assertEqual(sum(v for _, v in aud), 10 + 11)

    def test_legacy_gauge_keeps_alias_rows_so_a_plain_sum_double_counts(self):
        states, ice = self._audience_fixture()
        text = ac.format_prometheus(states, ice, 1796020000.2, 50.0)
        legacy = {d["mount"]: v for d, v in self._series(text, "patefona_icecast_listeners")}
        self.assertEqual(legacy["/radio.mp3"], 2 + 1)
        self.assertEqual(legacy["/radio-warm.mp3"], 3 + 4)
        radio_labels = ("/radio.mp3", "/radio-warm.mp3", "/radio-eu.mp3", "/radio-eu-warm.mp3",
                        "/radio-world.mp3", "/radio-world-warm.mp3")
        self.assertEqual(sum(legacy[m] for m in radio_labels), 2 * 10)

    def test_prune_old_archives_keeps_7_days(self):
        with tempfile.TemporaryDirectory() as td:
            arch = Path(td)
            old_dir = arch / "2026-11-20"
            new_dir = arch / "2026-11-30"
            old_dir.mkdir()
            new_dir.mkdir()
            old_f = old_dir / "12-eu.opus"
            new_f = new_dir / "12-eu.opus"
            old_f.write_bytes(b"old")
            new_f.write_bytes(b"new")
            now = 1796020000.0
            os.utime(old_f, (now - 8 * 86400, now - 8 * 86400))
            os.utime(new_f, (now - 3600, now - 3600))
            removed = ac.prune_old_archives(arch, now)
            self.assertEqual(removed, 1)
            self.assertFalse(old_f.exists())
            self.assertTrue(new_f.exists())
            self.assertEqual(int(ac.newest_archive_mtime(arch)), int(now - 3600))


if __name__ == "__main__":
    unittest.main()
