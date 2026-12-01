"""Offline tests for radio/analyze.py cue points (no ffmpeg)."""
import importlib.util
import sys
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("analyze", Path(__file__).with_name("analyze.py"))
an = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = an
spec.loader.exec_module(an)


class Cues(unittest.TestCase):
    def test_click_inside_leading_silence_is_trimmed(self):
        # Goldberg Aria (Shelley Katz), measured: two 16-18 ms blips split 5.6 s of leading silence
        sil = [[0.0, 4.128], [4.144, 4.968], [4.986, 5.572]]
        cue_in, cue_out = an.cues(sil, 292.43)
        self.assertAlmostEqual(cue_in, 5.52, places=2)
        self.assertEqual(cue_out, 292.43)

    def test_click_inside_trailing_silence_is_trimmed(self):
        cue_in, cue_out = an.cues([[200.0, 201.5], [201.55, None]], 205.0)
        self.assertEqual(cue_in, 0.0)
        self.assertAlmostEqual(cue_out, 200.0 + an.TAIL_KEEP_S)

    def test_a_real_note_between_silences_is_kept(self):
        # 0.4 s of sound between two silences: a pickup note, not a click
        cue_in, _ = an.cues([[0.0, 1.0], [1.4, 2.4]], 120.0)
        self.assertAlmostEqual(cue_in, 0.95)

    def test_mid_file_pauses_do_not_move_cues(self):
        self.assertEqual(an.cues([[60.0, 61.0], [61.05, 62.0]], 120.0), (0.0, 120.0))

    def test_bounds_and_mostly_silent_files(self):
        self.assertEqual(an.cues([[0.0, 30.0]], 200.0)[0], an.MAX_CUE_IN_S)
        self.assertEqual(an.cues([[0.0, 5.0], [10.0, None]], 30.0), (0.0, 30.0))   # mostly "silent": whole file

    def test_merge_keeps_open_end(self):
        self.assertEqual(an.merge_silences([[10.0, 11.0], [11.05, None]]), [[10.0, None]])

    def test_stylus_lift_after_dead_wax_is_trimmed(self):
        # 78-rpm dead wax (200..204 s), then 1.2 s stylus lift / run-out thump before EOF (205.2 s)
        cue_in, cue_out = an.cues([[200.0, 204.0]], 205.2)
        self.assertEqual(cue_in, 0.0)
        self.assertAlmostEqual(cue_out, 200.0 + an.TAIL_KEEP_S)
        # > 45 s trailing silence is also trimmed up to MAX_CUE_OUT_S
        _, cue_out_long = an.cues([[140.0, None]], 220.0)
        self.assertAlmostEqual(cue_out_long, 140.0 + an.TAIL_KEEP_S)


class OutroClassify(unittest.TestCase):
    def test_cold_vs_long_fade_vs_applause(self):
        # 1) Cold ending: sustained -17 LUFS right up to the final 0.2 s
        cold_air = [-17.0] * 196 + [-35.0] * 4
        r_cold = an.classify_outro_envelope(cold_air, [0.05] * 200, [14.0] * 200, 0.0, 100.0, 90.0)
        self.assertEqual(r_cold["outro_type"], "cold")
        self.assertGreaterEqual(r_cold["fade_start"], 99.5)

        # 2) Long fade: steady -3 dB/s fade over the final 7 s
        fade_air = [-17.0] * 60 + [-17.0 - 0.15 * i for i in range(140)]
        r_fade = an.classify_outro_envelope(fade_air, [0.05] * 200, [14.0] * 200, 0.0, 100.0, 90.0)
        self.assertEqual(r_fade["outro_type"], "long_fade")
        self.assertLessEqual(r_fade["fade_start"], 97.1)

        # 3) Applause / noisy live tail: high ZCR, low crest, irregular > 2 s decay
        app_air = [-17.0] * 100 + [-19.0 - (i % 7) * 0.8 - i * 0.14 for i in range(100)]
        r_app = an.classify_outro_envelope(app_air, [0.24] * 200, [8.5] * 200, 0.0, 100.0, 90.0, is_live=True)
        self.assertEqual(r_app["outro_type"], "applause_or_tail")


if __name__ == "__main__":
    unittest.main()
