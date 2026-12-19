"""Exercise the offline command with Patefona's own synthetic pips, never a station recording."""
import json
import subprocess
import sys
import unittest
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from app.radio import timemarks
from app.rotator import rotator

HOUR = int(datetime(2026, 1, 15, 12, tzinfo=UTC).timestamp())
START = "2026-01-15T11:59:52Z"
MOUNT = "/radio-world-warm.mp3"


class HourRecording(unittest.TestCase):
    def setUp(self):
        folder = Path(self.enterContext(TemporaryDirectory()))
        self.wav = folder / "return.wav"
        self.schedule = folder / "2026-01-15.json"
        root = Path(__file__).resolve().parents[2]
        station = json.loads((root / "examples/station.json").read_text())
        marks = json.loads((root / "app/radio/station.json").read_text())["time_marks"]
        (folder / "marks.json").write_bytes((root / "app/radio" / marks["manifest"]).read_bytes())
        marks["manifest"] = "marks.json"
        station.update(station="patefona-radio", tz="UTC", epoch="2026-01-15", time_marks=marks)
        config = folder / "station.json"
        config.write_text(json.dumps(station))
        inp = rotator.load_inputs(config, root / "examples/catalog.json", rights_scope="world")
        self.day = next(rotator.replay(inp, datetime.fromtimestamp(HOUR, UTC).date()))
        self.item = next(it for it in self.day["items"] if it["t"] == HOUR and it.get("jk") == "time_hour")
        self.schedule.write_text(json.dumps(self.day))
        self.enterContext(patch.object(timemarks, "RATE", 8000))

    def record(self, *offsets, duration=12, continuous=False):
        buf = [0.0] * (timemarks.RATE * duration)
        if continuous:
            timemarks.pip(buf, 0, duration, 0.3)
        for offset in offsets:
            for k in range(5, 0, -1):
                timemarks.pip(buf, 8 + offset - k, timemarks.PIP_SHORT, 0.3)
            timemarks.pip(buf, 8 + offset, timemarks.PIP_LONG, 0.3)
        timemarks.write_wav(self.wav, buf, None)

    def run_check(self, code, mount=MOUNT, start=START):
        process = subprocess.run(
            [sys.executable, "-B", "-S", "-m", "ops.streams.hour_marks", str(self.wav),
             "--mount", mount, "--first-sample", start, "--schedule", str(self.schedule)],
            cwd=Path(__file__).resolve().parents[2], capture_output=True, text=True, timeout=10,
        )
        self.assertEqual(process.returncode, code, process.stderr + process.stdout)
        self.assertTrue(process.stdout, process.stderr)
        self.assertNotIn(str(self.wav.parent), process.stdout)
        return json.loads(process.stdout)

    def test_detector_uses_audio_and_keeps_true_offset(self):
        self.record(0.12)
        report = self.run_check(0)
        self.assertEqual(report["mount"], MOUNT)
        self.assertEqual(report["schedule_h"], self.item["h"])
        self.assertEqual(report["matched_offset_ms"], 120)
        self.assertFalse(report["missed"])
        self.assertEqual(report["unexpected_offsets_ms"], [])
        self.assertEqual(report["wav_sha256"], rotator.sha(self.wav.read_bytes()))

    def test_silence_and_continuous_tone_do_not_confirm_a_scheduled_mark(self):
        for continuous in (False, True):
            with self.subTest(continuous=continuous):
                self.record(continuous=continuous)
                report = self.run_check(1)
                self.assertTrue(report["missed"])
                self.assertIsNone(report["matched_offset_ms"])
                self.assertEqual(report["unexpected_offsets_ms"], [])

    def test_missed_window_and_extra_recording_are_separate(self):
        for drift in (0.30, -0.30):
            self.record(drift)
            self.assertEqual(self.run_check(0)["matched_offset_ms"], int(1000 * drift))
        for drift in (0.31, -0.31):
            self.record(drift)
            report = self.run_check(1)
            self.assertTrue(report["missed"])
            self.assertEqual(report["unexpected_offsets_ms"], [int(1000 * drift)])
        self.record(0.0, 8.0, duration=18)
        report = self.run_check(1)
        self.assertFalse(report["missed"])
        self.assertEqual(report["matched_offset_ms"], 0)
        self.assertEqual(report["unexpected_offsets_ms"], [8000])

    def test_incomplete_or_misaligned_evidence_is_inconclusive(self):
        self.record(0)
        for args in ({"mount": "/radio-eu-warm.mp3"}, {"start": START[:-1]},
                     {"start": "2026-01-15T11:59:55Z"}, {"start": "2026-01-16T11:59:52Z"}):
            with self.subTest(args=args):
                self.assertEqual(self.run_check(2, **args)["status"], "unknown")
        data = self.wav.read_bytes()
        self.wav.write_bytes(data[:-100])
        self.assertEqual(self.run_check(2)["status"], "unknown")
        self.wav.write_bytes(data)
        self.item["d"] = 2
        self.schedule.write_text(json.dumps(self.day))
        self.assertEqual(self.run_check(2)["status"], "unknown")
