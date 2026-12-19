"""End-to-end playout test on a synthetic station (no network, no Icecast).

Builds a temp radio root with generated tones, compiles one day with the real rotator, then
plays 45 s to an mp3 file starting mid-item and checks that the output length matches the clock.
"""
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
PY = sys.executable


def tone(path: Path, freq: int, secs: int) -> None:
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"sine=frequency={freq}:duration={secs}",
                    "-ac", "2", str(path)], check=True)


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg needed")
class Playout(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp(prefix="ra-playout-"))
        (self.root / "library").mkdir()
        (self.root / "data").mkdir()
        videos, scenes = {}, []
        for i, (f, d) in enumerate([(220, 50), (330, 61), (440, 47), (550, 70), (660, 55)]):
            vid = f"t{i}"
            tone(self.root / "library" / f"{vid}.ogg", f, d)
            videos[vid] = {"dur": d, "playable": True, "rights_scope": "world", "src": f"library/{vid}.ogg", "title": f"tone {f} Hz"}
            scenes.append({"id": i + 1, "vid": vid, "book": "B", "author": f"A{i % 3}", "music": f"tone {f}"})
        scenes.append({"id": 99, "vid": None, "book": "B", "author": "A9", "music": "lost one"})
        cat = {"schema": "test", "playlists": [{"key": "T", "ids": list(videos)}], "scenes": scenes, "videos": videos}
        (self.root / "data/catalog.json").write_text(json.dumps(cat))
        st = json.loads((APP / "rotator/station.json").read_text())
        for p in st["programs"].values():
            p["pools"] = ["*"]
        st["rules"]["min_track_s"] = 10
        st["jingles"] = "none.json"
        (self.root / "station.json").write_text(json.dumps(st))
        subprocess.run([PY, "-I", str(APP / "rotator/rotator.py"), "--station", str(self.root / "station.json"),
                        "--catalog", str(self.root / "data/catalog.json"), "--out", str(self.root / "data/schedule"),
                        "build", "--days", "1", "--from", st["epoch"]], check=True, capture_output=True)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_file_length_follows_clock(self):
        day = json.loads(next((self.root / "data/schedule").glob("2*.json")).read_text())
        it = next(x for x in day["items"] if x["k"] == "music" and x["i"] > 3)
        at = it["t"] + 7  # start 7 s into a music item
        from datetime import datetime, timezone
        iso = datetime.fromtimestamp(at, timezone.utc).isoformat().replace("+00:00", "Z")
        out = self.root / "out.mp3"
        r = subprocess.run([PY, "-I", str(APP / "radio/playout.py"), "--root", str(self.root), "--to-file", str(out),
                            "--seconds", "45", "--at", iso], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0",
                                    str(out)], capture_output=True, text=True).stdout)
        self.assertAlmostEqual(dur, 45.0, delta=0.3)
        self.assertIn("+7s", r.stderr)
        kinds = {line.split()[1] for line in r.stderr.splitlines() if line[:2].isdigit()}
        self.assertTrue(kinds & {"music"}, r.stderr)
        np = json.loads((self.root / "data/nowplaying.json").read_text())
        self.assertIn(np["k"], {"music", "jingle", "lost"})


class JingleFiles(unittest.TestCase):
    def test_station_manifest_resolves_every_jingle(self):
        # jingles.json paths are site-relative ("jingles/x.mp3"); a wrong base silently turns every jingle into a chime
        sys.path.insert(0, str(APP / "radio"))
        import playout
        manifest = json.loads((APP / "site/jingles/jingles.json").read_text())["jingles"]
        found = playout.jingle_files()
        files = {k: v for k, v in found.items() if not isinstance(v, tuple)}
        self.assertEqual(len(files), len(manifest))
        self.assertTrue(all(f.is_file() for f in files.values()))

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg needed")
    def test_time_marks_resolve_with_their_level(self):
        sys.path.insert(0, str(APP / "radio"))
        import playout
        import timemarks
        st = json.loads((APP / "radio/station.json").read_text())
        if not st.get("time_marks"):
            self.skipTest("station without time marks")
        tmp_radio = None
        orig_radio, orig_out = playout.RADIO, timemarks.OUT
        if not (APP / "radio/jingles/time/hour.flac").is_file():
            tmp_radio = Path(tempfile.mkdtemp(prefix="ra-timemarks-"))
            shutil.copy2(APP / "radio/station.json", tmp_radio / "station.json")
            timemarks.OUT = tmp_radio / "jingles/time"
            timemarks.build()
            playout.RADIO = tmp_radio
        try:
            marks = {k: v for k, v in playout.jingle_files().items() if isinstance(v, tuple)}
            self.assertEqual(sorted(marks), ["time:half", "time:hour", "time:tick", "time:tick_hour"])
            for f, lufs, lu, tail_of in marks.values():
                self.assertTrue(f.is_file())
                self.assertLess(lu, 0)  # every mark sits under the music level
            # the five short pips (inside tick_hour) and the long one (hour) air at one gain: lu - lufs is equal
            (_, l1, u1, t1), (_, l2, u2, t2) = marks["time:tick_hour"], marks["time:hour"]
            self.assertAlmostEqual(u1 - l1, u2 - l2, places=1)
            self.assertGreater(t1, 0)  # tick_hour also plays from its end
            self.assertEqual(t2, 0)
            cmd = " ".join(playout.decoder_cmd({"k": "jingle", "ref": "time:tick", "t": 0, "d": 12.5}, 0, 12.5,
                                               {"videos": {}}, marks, playout.DSP_DEFAULTS | {"target_lufs": -17.0}))
            _, lufs, lu, tail_of = marks["time:tick"]
            self.assertIn(f"volume={-17.0 + lu - lufs:.2f}dB", cmd)
            self.assertNotIn("loudnorm", cmd)
            self.assertIn("-t 12.500", cmd)
            self.assertIn(f"-ss {tail_of - 12.5:.3f}", cmd)  # the tick plays its last 12.5 s: the lead-in ends on the mark
            bell = " ".join(playout.decoder_cmd({"k": "jingle", "ref": "time:hour", "t": 0, "d": 10}, 0, 10,
                                                {"videos": {}}, marks, playout.DSP_DEFAULTS | {"target_lufs": -17.0}))
            self.assertIn("-ss 0.000", bell)  # a bell plays from its strike
        finally:
            playout.RADIO, timemarks.OUT = orig_radio, orig_out
            if tmp_radio is not None:
                shutil.rmtree(tmp_radio, ignore_errors=True)


class Dsp(unittest.TestCase):
    def setUp(self):
        sys.path.insert(0, str(APP / "radio"))
        import playout
        self.p = playout

    def test_static_gain_and_layout_repair(self):
        d = self.p.DSP_DEFAULTS
        f = self.p.music_filter({"dur": 100, "lufs": -22.0, "layout": "antiphase"}, 0, 100, d)
        self.assertIn("volume=6.00dB", f)
        self.assertIn("c1=-1*c1", f)
        self.assertNotIn("loudnorm", f)
        self.assertIn("afade=t=out:st=99.75:d=0.25", f)       # natural end: de-click ramp, not a 1.5 s fade
        cut = self.p.music_filter({"dur": 300, "lufs": -16.0}, 0, 120, d)
        self.assertIn("d=2.50", cut)                          # slot shorter than the file: real fade-out
        self.assertIn("loudnorm", self.p.music_filter({"dur": 60}, 0, 60, d))  # never analysed: old behaviour

    def test_layouts_stay_stereo_and_level(self):
        d = self.p.DSP_DEFAULTS
        one = self.p.music_filter({"dur": 60, "lufs": -16.0, "ch": 1, "layout": "mono"}, 0, 60, d)
        self.assertIn("pan=stereo|c0=c0|c1=c0", one)            # never the implicit -3 dB upmix
        self.assertIn("volume=0.00dB", one)
        self.assertNotIn("pan=mono", self.p.music_filter({"dur": 60, "lufs": -16.0, "layout": "mono"}, 0, 60, d))
        dead = self.p.music_filter({"dur": 60, "lufs": -16.0, "layout": "one_channel_r"}, 0, 60, d)
        self.assertIn("c0=c1|c1=c1", dead)
        self.assertIn("volume=-3.00dB", dead)                   # the measured loudness counted one channel only
        self.assertIn("volume=4.00dB", self.p.music_filter({"dur": 60, "lufs": -22.0, "tp": -1.5}, 0, 60, d))

    def test_exhausted_schedule_follows_with_noise(self):
        root = Path(tempfile.mkdtemp(prefix="ra-gap-"))
        try:
            (root / "data/schedule").mkdir(parents=True)
            (root / "data/schedule/index.json").write_text(json.dumps({"days": []}))
            self.p.SCHEDULE = root / "data/schedule"
            self.assertEqual(list(self.p.items_from(1000.0)), [])          # file mode: ends
            it, off = next(self.p.items_from(1000.0, follow=True))         # live: noise, never a dead stream
            self.assertEqual((it["k"], it["d"], off), ("lost", self.p.GAP_S, 0.0))
        finally:
            shutil.rmtree(root, ignore_errors=True)

    def test_unknown_ref_never_crashes(self):
        it = {"k": "music", "ref": "gone", "t": 0, "d": 5, "h": "x"}
        cmd = self.p.decoder_cmd(it, 0, 5, {"videos": {}, "scenes": []}, {})
        self.assertIn("anoisesrc", " ".join(cmd))
        self.assertTrue(self.p.title_of(it, {"videos": {}, "scenes": []}))

    def test_restored_file_preferred_and_fallback(self):
        root = Path(tempfile.mkdtemp(prefix="ra-restored-"))
        old_radio = self.p.RADIO
        try:
            (root / "library").mkdir()
            (root / "restored/files").mkdir(parents=True)
            orig = root / "library/c1.ogg"
            orig.write_bytes(b"orig")
            cat = {"videos": {"c1": {"src": "library/c1.ogg", "playable": True, "rights_scope": "world", "dur": 120, "cue_in": 3.5,
                                     "lufs": -21.0, "layout": "mono"}}}
            it = {"k": "music", "ref": "c1", "t": 0, "d": 60, "h": "x"}
            self.p.RADIO = root
            # 1) No restored file -> falls back to catalog a["src"]
            c0 = self.p.decoder_cmd(it, 2.0, 60, cat, {})
            self.assertEqual(c0[c0.index("-i") + 1], str(orig))
            self.assertEqual(c0[c0.index("-ss") + 1], "5.500")
            af0 = c0[c0.index("-af") + 1]
            # 2) .ogg restored present -> picks restored/files/c1.ogg with identical cue_in/lufs/layout filter
            rogg = root / "restored/files/c1.ogg"
            rogg.write_bytes(b"ogg")
            c1 = self.p.decoder_cmd(it, 2.0, 60, cat, {})
            self.assertEqual(c1[c1.index("-i") + 1], str(rogg))
            self.assertEqual(c1[c1.index("-ss") + 1], "5.500")
            self.assertEqual(c1[c1.index("-af") + 1], af0)
            # 3) .flac restored present -> prefers restored/files/c1.flac with identical cue_in/lufs/layout filter
            rflac = root / "restored/files/c1.flac"
            rflac.write_bytes(b"flac")
            c2 = self.p.decoder_cmd(it, 2.0, 60, cat, {})
            self.assertEqual(c2[c2.index("-i") + 1], str(rflac))
            self.assertEqual(c2[c2.index("-ss") + 1], "5.500")
            self.assertEqual(c2[c2.index("-af") + 1], af0)
        finally:
            self.p.RADIO = old_radio
            shutil.rmtree(root, ignore_errors=True)

    @unittest.skipUnless(shutil.which("ffmpeg"), "ffmpeg needed")
    def test_master_chain_is_valid_ffmpeg(self):
        r = subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=f=440:d=1", "-af",
                            self.p.master_filter(self.p.DSP_DEFAULTS), "-f", "null", "-"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)


class Crossfade(unittest.TestCase):
    """2026-11-29: scheduled overlaps -> carry buffer + equal-power (qsin) fades; no "x" = exactly the old commands."""

    def setUp(self):
        sys.path.insert(0, str(APP / "radio"))
        import playout
        self.p = playout

    def test_no_xfade_commands_are_legacy(self):
        # literal strings of the pre-xfade playout (backup of 2026-11-29): a schedule without "x" decodes the same
        d = self.p.DSP_DEFAULTS
        self.assertEqual(self.p.music_filter({"dur": 100, "lufs": -22.0, "tp": -3.0, "layout": "stereo"}, 0, 100, d),
                         "aresample=44100,volume=5.50dB,afade=t=in:d=0.03,afade=t=out:st=99.75:d=0.25,apad=whole_dur=100.000")
        self.assertEqual(self.p.music_filter({"dur": 100, "lufs": -22.0}, 7.25, 92.75, d),
                         "aresample=44100,volume=6.00dB,afade=t=in:d=0.4,afade=t=out:st=92.50:d=0.25,apad=whole_dur=92.750")
        cmd = lambda it, dur, jingles={}: " ".join(self.p.decoder_cmd(it, 0, dur, {"videos": {}}, jingles, d))
        self.assertEqual(cmd({"k": "jingle", "ref": "j1", "t": 0, "d": 9}, 9, {"j1": "/x/j1.mp3"}),
                         "ffmpeg -v error -nostdin -ss 0.000 -i /x/j1.mp3 -af aresample=44100,loudnorm=I=-15.0:TP=-1.5,"
                         "afade=t=out:st=8.920:d=0.080,apad=whole_dur=9.000 -t 9.000 -f f32le -ar 44100 -ac 2 pipe:1")
        self.assertEqual(cmd({"k": "jingle", "ref": "synthetic:sweeper", "t": 0, "d": 4}, 4),
                         "ffmpeg -v error -nostdin -f lavfi -i anullsrc=r=44100:cl=stereo -filter_complex "
                         "sine=frequency=660:duration=0.35[a];sine=frequency=880:duration=0.5[b];[a][b]concat=n=2:v=0:a=1,"
                         "volume=0.12,afade=t=out:st=0.6:d=0.25,aresample=44100,apad=whole_dur=4.000 -t 4.000 -f f32le "
                         "-ar 44100 -ac 2 pipe:1")
        self.assertEqual(cmd({"k": "lost", "ref": "7", "t": 0, "d": 24}, 24),
                         "ffmpeg -v error -nostdin -f lavfi -i anoisesrc=color=pink:amplitude=0.012:r=44100,lowpass=f=2800,"
                         "highpass=f=120,afade=t=in:d=0.30,afade=t=out:st=23.70:d=0.30,apad=whole_dur=24.000 -t 24.000 "
                         "-f f32le -ar 44100 -ac 2 pipe:1")

    def test_xfade_shapes_both_sides(self):
        d = self.p.DSP_DEFAULTS | {"curve": "qsin"}
        f = self.p.music_filter({"dur": 100, "lufs": -16.0}, 0, 100, d, xin=1.5, xout=1.5)
        self.assertIn("afade=t=in:d=1.500:curve=qsin", f)
        self.assertIn("afade=t=out:st=98.500:d=1.500:curve=qsin", f)
        self.assertNotIn("d=0.03", f)
        # Early-trimmed long_fade slot (dur=90 < catalog dur=110) with scheduled xout=2.75 still uses equal-power qsin
        f_trim = self.p.music_filter({"dur": 110, "lufs": -16.0}, 0, 90, d, xin=0.5, xout=2.75)
        self.assertIn("afade=t=out:st=87.250:d=2.750:curve=qsin", f_trim)
        j = " ".join(self.p.decoder_cmd({"k": "jingle", "ref": "j1", "t": 0, "d": 9}, 0, 9, {"videos": {}},
                                        {"j1": "/x/j1.mp3"}, d, xin=1.1875, xout=0.9375, xf=0.5625))
        self.assertIn("afade=t=in:d=1.188:curve=qsin", j)
        self.assertIn("afade=t=out:st=8.062:d=0.562:curve=qsin", j)  # fade over the file tail, silence over the padding
        # Pre-measured jingle uses static volume gain instead of runtime loudnorm
        j_static = " ".join(self.p.decoder_cmd({"k": "jingle", "ref": "j1", "t": 0, "d": 9}, 0, 9, {"videos": {}},
                                               {"j1": "/x/j1.mp3"}, d, jingle_lufs={"j1": {"lufs": -19.0, "tp": -4.0}}))
        self.assertIn("volume=4.00dB", j_static)
        self.assertNotIn("loudnorm", j_static)
        lost = " ".join(self.p.decoder_cmd({"k": "lost", "ref": "7", "t": 0, "d": 24}, 0, 24, {"videos": {}}, {}, d,
                                           xin=1.0, xout=0.0))
        self.assertIn("afade=t=in:d=1.000:curve=qsin", lost)
        self.assertIn("afade=t=out:st=23.70:d=0.30", lost)            # no overlap on this side: the old ramp stays

    def test_mix_is_samplewise_and_zero_extends(self):
        from array import array
        a, b = array("f", [0.5, -0.25, 1.0, 2.0]).tobytes(), array("f", [0.25, 0.25]).tobytes()
        self.assertEqual(list(array("f", self.p.mix(a, b))), [0.75, 0.0, 1.0, 2.0])
        self.assertEqual(list(array("f", self.p.mix(b, a))), [0.75, 0.0, 1.0, 2.0])

    def test_lookahead_pairs_items(self):
        got = list(self.p.lookahead(iter([("a", 1.0), ("b", 0.0), ("c", 0.0)])))
        self.assertEqual(got, [("a", 1.0, "b"), ("b", 0.0, "c"), ("c", 0.0, None)])

    def test_stalled_decoder_reads_short(self):
        old = self.p.STALL_S
        self.p.STALL_S = 0.3
        try:
            dec = self.p.Decoder(["sleep", "3"])
            self.assertEqual(dec.read(1000), b"")
            self.assertTrue(dec.dead)
            dec.p.wait()
            dec.p.stdout.close()
        finally:
            self.p.STALL_S = old


def goertzel_db(x, rate, freq):
    import math
    k = 2 * math.cos(2 * math.pi * freq / rate)
    s1 = s2 = 0.0
    for v in x:
        s1, s2 = v + k * s1 - s2, s1
    p = s1 * s1 + s2 * s2 - k * s1 * s2
    return 10 * math.log10(max(p, 1e-20) / (len(x) ** 2 / 4) + 1e-20)


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg needed")
class PlayoutCrossfade(unittest.TestCase):
    """Two tones at the same level crossfade with constant power, on the scheduled time, in a real render."""

    def setUp(self):
        self.root = Path(tempfile.mkdtemp(prefix="ra-xfade-"))
        (self.root / "library").mkdir()
        (self.root / "data").mkdir()
        videos, scenes = {}, []
        self.freq = {}
        for i, (f, d) in enumerate([(220, 50), (330, 61), (440, 47), (550, 70), (660, 55), (770, 52), (880, 64)]):
            vid = f"t{i}"
            tone(self.root / "library" / f"{vid}.wav", f, d)
            videos[vid] = {"dur": d, "playable": True, "rights_scope": "world", "src": f"library/{vid}.wav", "title": f"tone {f} Hz",
                           "lufs": -16.0, "tp": -18.0}  # static gain 0 dB: both tones at the same level
            self.freq[vid] = f
            scenes.append({"id": i + 1, "vid": vid, "book": f"B{i}", "author": f"A{i}", "music": f"tone {f}"})
        cat = {"schema": "test", "playlists": [{"key": "T", "ids": list(videos)}], "scenes": scenes, "videos": videos}
        (self.root / "data/catalog.json").write_text(json.dumps(cat))
        st = json.loads((APP / "rotator/station.json").read_text())
        for p in st["programs"].values():
            p["pools"] = ["*"]
            p.pop("wide", None)
        st["rules"]["min_track_s"] = 10
        st["jingles"] = "none.json"
        st["xfade"] = {"music_music": 1.5, "music_jingle": 1.2, "jingle_music": 0.6, "default": 0.5, "curve": "qsin"}
        (self.root / "station.json").write_text(json.dumps(st))
        subprocess.run([PY, "-I", str(APP / "rotator/rotator.py"), "--station", str(self.root / "station.json"),
                        "--catalog", str(self.root / "data/catalog.json"), "--out", str(self.root / "data/schedule"),
                        "build", "--days", "1", "--from", st["epoch"]], check=True, capture_output=True)
        self.items = json.loads(next((self.root / "data/schedule").glob("2*.json")).read_text())["items"]

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def render(self, at: float, secs: float) -> tuple:
        from datetime import datetime, timezone
        iso = datetime.fromtimestamp(at, timezone.utc).isoformat().replace("+00:00", "Z")
        out = self.root / "out.mp3"
        r = subprocess.run([PY, "-I", str(APP / "radio/playout.py"), "--root", str(self.root), "--to-file", str(out),
                            "--seconds", str(secs), "--at", iso], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(out), "-f", "f32le", "-ac", "1", "-ar", "44100", "-"],
                             capture_output=True, check=True).stdout
        from array import array
        return array("f", raw), r.stderr

    def test_music_crossfade_is_constant_power_and_on_time(self):
        i = next(k for k, (a, b) in enumerate(zip(self.items, self.items[1:]))
                 if a["k"] == b["k"] == "music" and b.get("x") == 1.5 and k > 3)
        a, b = self.items[i], self.items[i + 1]
        lead = 4.0
        pcm, err = self.render(b["t"] - lead, 10.0)
        self.assertAlmostEqual(len(pcm) / 44100, 10.0, delta=0.05)
        self.assertIn("x0.00/1.50", err)                               # the outgoing item kept a 1.5 s tail
        rate, win = 44100, 2205
        import math
        lvl = []
        for k in range(int((lead - 1.0) * 20), int((lead + 2.5) * 20)):  # 50 ms windows, 1 s before .. 1 s after
            seg = pcm[k * win:(k + 1) * win]
            lvl.append(10 * math.log10(sum(v * v for v in seg) / len(seg)))
        ref = lvl[0]
        self.assertLess(max(lvl) - ref, 1.5, lvl)                       # no bump
        self.assertGreater(min(lvl) - ref, -1.5, lvl)                   # no hole
        # where the incoming tone reaches half power (-3 dB of its full level): mid-overlap, on the schedule
        fb = self.freq[b["ref"]]
        # where both tones are equally loud (same window, same leakage): an equal-power crossfade crosses at x/2
        fa, half = self.freq[a["ref"]], int(0.02 * rate)
        cross = None
        for ms in range(int((lead - 0.2) * 1000), int((lead + 1.7) * 1000), 5):
            c = int(ms * rate / 1000)
            seg = pcm[c - half:c + half]
            if goertzel_db(seg, rate, fb) >= goertzel_db(seg, rate, fa):
                cross = ms / 1000
                break
        self.assertIsNotNone(cross)
        self.assertAlmostEqual(cross - lead, 0.75, delta=0.06)          # qsin half power at x/2; timeline drift < 60 ms

    def test_join_inside_an_overlap(self):
        i = next(k for k, (a, b) in enumerate(zip(self.items, self.items[1:])) if b.get("x") and k > 3)
        b = self.items[i + 1]
        pcm, err = self.render(b["t"] + b["x"] / 2, 20.0)               # the previous item's tail is still sounding
        self.assertAlmostEqual(len(pcm) / 44100, 20.0, delta=0.05)


class NightProgramDspTest(unittest.TestCase):
    def test_program_dsp_lowers_night_lufs_caps_gain_and_adds_soft_ceiling(self):
        import playout as P
        base_dsp = {
            **P.DSP_DEFAULTS,
            "target_lufs": -17.0,
            "jingle_lu": 0.0,
            "max_limit_db": 3.0,
            "program_dsp": {
                "watched": {
                    "target_lufs": -20.5,
                    "limit_db": -3.0,
                    "max_limit_db": 2.0,
                    "max_gain_db": 13.5,
                    "jingle_lu": -2.5,
                    "soft_ceiling_db": -3.0,
                }
            },
        }
        track = {"dur": 180.0, "lufs": -36.0, "tp": -18.0, "ch": 2, "layout": "stereo"}
        day_f = P.music_filter(track, 0.0, 180.0, P.dsp_for_item({"p": "nep"}, base_dsp))
        night_f = P.music_filter(track, 0.0, 180.0, P.dsp_for_item({"p": "watched"}, base_dsp))
        # Daytime boosts -36 LUFS by +15.00 dB (default cap), night caps boost at +13.50 dB and enforces -3.0 dB ceiling
        self.assertIn("volume=15.00dB", day_f)
        self.assertNotIn("alimiter=", day_f)
        self.assertIn("volume=13.50dB", night_f)
        self.assertIn("alimiter=limit=0.7079", night_f)

        loud_track = {"dur": 180.0, "lufs": -18.0, "tp": -2.0, "ch": 2, "layout": "stereo"}
        day_loud = P.music_filter(loud_track, 0.0, 180.0, P.dsp_for_item({"p": "nep"}, base_dsp))
        night_loud = P.music_filter(loud_track, 0.0, 180.0, P.dsp_for_item({"p": "watched"}, base_dsp))
        self.assertIn("volume=1.00dB", day_loud)     # -18 -> -17 LUFS (+1 dB)
        self.assertIn("volume=-2.50dB", night_loud)  # -18 -> -20.5 LUFS (-2.5 dB, 3.5 LU quieter than day!)


if __name__ == "__main__":
    unittest.main()
