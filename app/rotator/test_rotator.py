"""python3 -I -m unittest discover -s rotator -v"""
import json
import math
import sys
import unittest
from datetime import date, datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import rotator as R  # noqa: E402


def inputs(station_path=None):
    station_path = station_path or R.DEFAULT_STATION
    if station_path == R.DEFAULT_STATION and R.DEFAULT_CATALOG.is_file():
        return R.load_inputs(station_path, R.DEFAULT_CATALOG)
    st = json.loads(station_path.read_text())
    st.pop("time_marks", None)
    pool_keys = sorted({k for prog in st["programs"].values() for k in prog["pools"] if k != "*"})
    videos, scenes, playlists = {}, [], []
    for p_idx, p_key in enumerate(pool_keys):
        ids = []
        for i in range(18):
            vid = f"{p_key}_{i:02d}"
            videos[vid] = {"dur": 210 + (i % 5) * 20, "playable": True, "title": f"Nocturne {vid}"}
            scenes.append({
                "id": len(scenes) + 1,
                "vid": vid,
                "book": f"Book_{p_idx}_{i // 3}",
                "author": f"Author_{p_idx}_{i // 2}",
            })
            ids.append(vid)
        playlists.append({"key": p_key, "ids": ids})
    scenes.append({"id": len(scenes) + 1, "vid": None, "book": "LostBook", "author": "LostAuthor"})
    cat = {"videos": videos, "scenes": scenes, "playlists": playlists, "inputs_sha256": "cleanroom-synth"}
    return R.Inputs(st, cat, [], {"catalog": R.sha(R.canon(cat)), "station": R.sha(R.canon(st)), "jingles": "empty"})


JAZZ_PROGRAM_INTROS = frozenset({
    "program_intro__en__jazz-on-bones__jazz",
    "program_intro__ru__dzhaz-na-ryobrakh__jazz",
})
WATCHED_PROGRAM_INTROS = frozenset({
    "program_intro__en__songs-under-surveillance__watched",
    "program_intro__ru__pesni-pod-nadzorom__watched",
})


def assert_no_jazz_intro_in_watched(case, days, jazz_intros=JAZZ_PROGRAM_INTROS):
    rows = [it for d in days for it in d["items"]
            if it["k"] == "jingle" and it.get("jk") == "program_intro" and it.get("p") == "watched"]
    for it in rows:
        case.assertNotIn(it["ref"], jazz_intros, it)
    return rows


class RotatorTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.inp = inputs()
        cls.days = list(R.replay(cls.inp, date(2026, 12, 2)))

    def test_byte_identical_replay(self):
        again = list(R.replay(inputs(), date(2026, 12, 2)))
        self.assertEqual([R.canon(d) for d in self.days], [R.canon(d) for d in again])

    def test_chain_links_days(self):
        self.assertEqual(self.days[0]["prev_head"], R.genesis(self.inp))
        for a, b in zip(self.days, self.days[1:]):
            self.assertEqual(b["prev_head"], a["head"])
            self.assertEqual(b["start"], a["end"])
            self.assertIsNone(R.verify_chain(a))

    def test_tamper_is_detected(self):
        day = json.loads(R.canon(self.days[1]))
        day["items"][5]["ref"] = "dQw4w9WgXcQ"
        self.assertIn("mismatch", R.verify_chain(day))

    def test_items_are_contiguous_and_uncut(self):
        for d in self.days:
            for a, b in zip(d["items"], d["items"][1:]):
                self.assertEqual(a["t"] + a["d"], b["t"])
            for it in d["items"]:
                if it["k"] == "music":
                    self.assertEqual(it["d"], self.inp.catalog["videos"][it["ref"]]["dur"])

    def test_every_hour_gets_an_id(self):
        tz = self.inp.tz
        for d in self.days:
            hours = {datetime.fromtimestamp(it["t"], tz).hour for it in d["items"]
                     if it["k"] == "jingle" and it["jk"] in ("station_id", "program_intro")}
            self.assertEqual(len(hours), 24, d["date"])

    def test_hour_separation_moves_tracks_across_hours(self):
        # turnover: most tracks must not repeat in the same hour as the day before
        tz, plays = self.inp.tz, {}
        for d in self.days:
            for it in d["items"]:
                if it["k"] == "music":
                    lt = datetime.fromtimestamp(it["t"], tz)
                    plays.setdefault((lt.date().toordinal(), lt.hour), set()).add(it["ref"])
        n = sum(len(v) for v in plays.values())
        rep = sum(len(v & plays.get((day - 1, h), set())) for (day, h), v in plays.items())
        self.assertLess(rep / n, 0.5, f"{rep}/{n} same-hour repeats")

    def test_programs_follow_grid(self):
        tz = self.inp.tz
        for d in self.days:
            for it in d["items"]:
                if it["k"] == "jingle" and it["jk"] == "program_intro":
                    local = datetime.fromtimestamp(it["t"], tz)
                    self.assertEqual(R.program_at(self.inp, local), it["p"])

    def test_watched_hymn_blocks_never_get_a_jazz_intro(self):
        jingles = [
            *[{"id": ref, "kind": "program_intro", "program": "jazz", "dur": 10}
              for ref in sorted(JAZZ_PROGRAM_INTROS)],
            *[{"id": ref, "kind": "program_intro", "program": "watched", "dur": 10}
              for ref in sorted(WATCHED_PROGRAM_INTROS)],
            {"id": "program_intro__generic", "kind": "program_intro", "dur": 8},
            {"id": "station-id", "kind": "station_id", "dur": 6},
        ]
        for station_path in (R.DEFAULT_STATION, R.APP / "radio/station.json"):
            inp = inputs(station_path)
            with self.subTest(station=inp.station["station"]):
                inp.jingles = jingles
                days = list(R.replay(inp, date(2026, 12, 2)))
                intros = [it for d in days for it in d["items"]
                          if it["k"] == "jingle" and it.get("jk") == "program_intro"]
                rows = assert_no_jazz_intro_in_watched(self, days)
                self.assertTrue(rows, "synthetic replay has no watched program_intro row to check")
                self.assertTrue({it["ref"] for it in rows} & WATCHED_PROGRAM_INTROS)
                for jazz in sorted(JAZZ_PROGRAM_INTROS):
                    with self.assertRaises(AssertionError):
                        assert_no_jazz_intro_in_watched(self, [{"items": [dict(rows[0], ref=jazz)]}])
                watched = next(it for it in intros if it.get("p") == "watched")
                self.assertEqual(assert_no_jazz_intro_in_watched(self, [{"items": [watched]}]), [watched])
                jazz_rows = [it for it in intros if it.get("p") == "jazz" and it["ref"] in JAZZ_PROGRAM_INTROS]
                self.assertTrue(jazz_rows, "synthetic replay has no Jazz on the Bones program_intro row to check")
                self.assertEqual(assert_no_jazz_intro_in_watched(self, [{"items": [jazz_rows[0]]}]), [])

    def test_no_video_rest_relaxation(self):
        relaxed = [it for d in self.days for it in d["items"] if "video_rest" in it.get("relaxed", [])]
        self.assertEqual(relaxed, [])

    def test_date_override_wins(self):
        st = json.loads(R.canon(self.inp.station))
        st["grid"].append({"dates": ["2026-12-31"], "from": "23:00", "to": "24:00", "program": "jazz"})
        inp = R.Inputs(st, self.inp.catalog, [], self.inp.hashes)
        local = datetime(2026, 12, 31, 23, 30, tzinfo=inp.tz)
        self.assertEqual(R.program_at(inp, local), "jazz")


def synth(n_p=120, n_q=60, dur=200, wide=None, select=None, epoch="2026-12-01"):
    """Tiny two-program station: `p` (00-03, pool P) and `q` (03-24, pool Q); one book per 4 tracks, one author per 8."""
    videos, scenes, ids = {}, [], {"P": [], "Q": []}
    for key, n in (("P", n_p), ("Q", n_q)):
        for i in range(n):
            vid = f"{key}{i:03d}"
            videos[vid] = {"dur": dur, "playable": True, "title": vid}
            scenes.append({"id": len(scenes) + 1, "vid": vid, "book": f"{key}b{i // 4}", "author": f"{key}a{i // 8}"})
            ids[key].append(vid)
    catalog = {"videos": videos, "scenes": scenes, "inputs_sha256": "synthetic",
               "playlists": [{"key": k, "ids": v} for k, v in ids.items()]}
    program_p = {"pools": ["P"], "clock": "c"}
    if wide is not None:
        program_p["wide"] = wide
    station = {"station": "synth", "tz": "UTC", "epoch": epoch,
               "rules": {"video_rest_min": 300, "book_rest_slots": 2, "author_rest_slots": 1, "lost_rest_min": 1440,
                         "jingle_rest_min": 20, "min_track_s": 40, "max_track_s": 1200, "lost_dur_s": 24, "top_of_hour": True},
               "clocks": {"c": ["station_id", "music", "music", "music"]},
               "programs": {"p": program_p, "q": {"pools": ["Q"], "clock": "c"}},
               "grid": [{"days": "*", "from": "00:00", "to": "03:00", "program": "p"},
                        {"days": "*", "from": "03:00", "to": "24:00", "program": "q"}]}
    if select:
        station["select"] = select
    return R.Inputs(station, catalog, [], {"catalog": "c", "station": R.sha(R.canon(station)), "jingles": "j"})


def replay_days(inp, n):
    last = date.fromisoformat(inp.station["epoch"]).toordinal() + n - 1
    return list(R.replay(inp, date.fromordinal(last)))


class SelectionTest(unittest.TestCase):
    def test_weighted_draw_is_byte_deterministic(self):
        a = [R.canon(d) for d in replay_days(synth(), 5)]
        b = [R.canon(d) for d in replay_days(synth(), 5)]
        self.assertEqual(a, b)
        for d in replay_days(synth(), 5):
            self.assertIsNone(R.verify_chain(d))

    def test_modes_differ_but_each_is_deterministic(self):
        w = [R.canon(d) for d in replay_days(synth(), 4)]
        lru = [R.canon(d) for d in replay_days(synth(select={"mode": "lru"}), 4)]
        self.assertNotEqual(w, lru)
        self.assertEqual(lru, [R.canon(d) for d in replay_days(synth(select={"mode": "lru"}), 4)])

    def test_weighted_draw_never_violates_hard_rules(self):
        inp = synth()
        sc = {s["vid"]: s for s in inp.catalog["scenes"]}
        seq, last = [], {}
        for d in replay_days(inp, 6):
            for it in d["items"]:
                if it["k"] != "music":
                    continue
                tiers = R.program_tiers(inp, inp.station["programs"][it["p"]], it["p"])
                rule = R.rule_scale(inp, tiers["core"], {v: sc[v] for v in tiers["core"]})
                if not it.get("relaxed"):
                    self.assertGreaterEqual(it["t"] - last.get(it["ref"], -10 ** 9), rule["video_rest"], it)
                    prev_b = [sc[v]["book"] for v in seq[-rule["book_slots"]:]] if rule["book_slots"] else []
                    prev_a = [sc[v]["author"] for v in seq[-rule["author_slots"]:]] if rule["author_slots"] else []
                    self.assertNotIn(sc[it["ref"]]["book"], prev_b, it)
                    self.assertNotIn(sc[it["ref"]]["author"], prev_a, it)
                last[it["ref"]] = it["t"]
                seq.append(it["ref"])
        self.assertGreater(len(seq), 500)

    def test_real_station_respects_rest_unless_relaxed(self):
        inp = inputs()
        last = {}
        for d in replay_days(inp, 3):
            for it in d["items"]:
                if it["k"] != "music":
                    continue
                program = inp.station["programs"][it["p"]]
                tiers = R.program_tiers(inp, program, it["p"])
                rest = R.rule_scale(inp, tiers["core"], {v: R.scene_for(inp, v, program) for v in tiers["core"]})["video_rest"]
                if "video_rest" not in it.get("relaxed", []):
                    self.assertGreaterEqual(it["t"] - last.get(it["ref"], -10 ** 9), rest, it)
                last[it["ref"]] = it["t"]

    def test_pair_repeat_regression_gate(self):
        # a pool aired 3 h/day: strict LRU replays the same ORDER every cycle, the draw must not
        def pair(select):
            inp = synth(select=select)
            return R.audit(inp, replay_days(inp, 14))["programs"]["p"]["pair_repeat"]
        weighted, lru = pair(None), pair({"mode": "lru"})
        self.assertLess(weighted, 0.15, f"pair-repeat {weighted:.0%}")
        self.assertGreater(lru, weighted + 0.2, f"lru {lru:.0%} vs weighted {weighted:.0%}")

    def test_station_files_wide_tiers(self):
        """2026-11-29: radio themed programs mix 60/40 with the whole shelf; the site derives its share from
        pool coverage ("auto"); programs that already draw from "*" carry no wide tier; selection = weighted."""
        expect = {R.DEFAULT_STATION: "auto", R.APP / "radio/station.json": 0.4}
        for p, share in expect.items():
            st = json.loads(p.read_text())
            self.assertNotIn("select", st)
            for pid, prog in st["programs"].items():
                if prog["pools"] == ["*"]:
                    self.assertNotIn("wide", prog, f"{p} {pid}")
                else:
                    self.assertEqual(prog["wide"]["share"], share, f"{p} {pid}")
                    self.assertEqual(prog["wide"]["pools"], ["*"], f"{p} {pid}")

    def test_wide_tier_share_and_determinism(self):
        inp = synth(n_p=40, wide={"share": 0.4, "pools": ["Q"]})
        days = replay_days(inp, 6)
        self.assertEqual([R.canon(d) for d in days], [R.canon(d) for d in replay_days(synth(n_p=40, wide={"share": 0.4, "pools": ["Q"]}), 6)])
        tiers = R.program_tiers(inp, inp.station["programs"]["p"], "p")
        self.assertEqual((len(tiers["core"]), len(tiers["wide"]), tiers["share"]), (40, 60, 0.4))
        mine = [it for d in days for it in d["items"] if it["k"] == "music" and it["p"] == "p"]
        wide = sum(1 for it in mine if it["ref"].startswith("Q"))
        self.assertTrue(0.3 < wide / len(mine) < 0.5, f"{wide}/{len(mine)}")
        self.assertEqual({it["ref"][0] for it in mine} - {"P", "Q"}, set())
        for d in days:
            self.assertIsNone(R.verify_chain(d))

    def test_rec_year_guess(self):
        self.assertEqual(R.rec_year({"title": "Melba - Adieu de Mimi - 1926.ogg", "work_year": 2011}), 1926)
        self.assertEqual(R.rec_year({"title": "Op. 74 BWV 1007.ogg", "work_year": 1938}), 1938)
        self.assertEqual(R.rec_year({"title": "Electrola-dm115.ogg", "work_year": 2012, "layout": "mono"}), R.MONO_ERA_YEAR)
        self.assertEqual(R.rec_year({"title": "own work.ogg", "work_year": 2013, "layout": "stereo"}), 2013)
        self.assertIsNone(R.rec_year({"title": "x.ogg"}))

    def test_wide_epoch_keeps_core_era(self):
        """epoch 20: a 1920s core draws wide only from 1900-1940 (plus unknown years); the window widens when thin."""
        def build(n_old, epoch=20):
            inp = synth(n_p=40, n_q=60, wide={"share": 0.4, "pools": ["Q"], "epoch": epoch})
            vids = inp.catalog["videos"]
            for i in range(40):
                vids[f"P{i:03d}"]["work_year"] = 1920 + i % 10
            for i in range(60):
                vids[f"Q{i:03d}"]["work_year"] = 1925 if i < n_old else 1975
            vids["Q059"].pop("work_year")  # unknown year passes
            return R.program_tiers(inp, inp.station["programs"]["p"], "p")

        t = build(n_old=45)
        self.assertEqual((t["era_mid"], t["era_win"]), (1925, 20))
        self.assertEqual(len(t["wide"]), 46)
        self.assertNotIn("Q050", t["wide"])
        thin = build(n_old=5)  # 5 old + 1 unknown < 40 core tracks: the window grows until enough pass
        self.assertGreaterEqual(len(thin["wide"]), 40)
        self.assertGreater(thin["era_win"], 20)
        self.assertEqual(R.canon(build(45)), R.canon(build(45)))

    def test_wide_auto_derives_share_from_coverage(self):
        big = synth(n_p=1500, wide={"share": "auto", "pools": ["Q"]})  # 83 h pool, 3 h/day on air: sustains a week
        small = synth(n_p=40, wide={"share": "auto", "pools": ["Q"], "max": 0.5})
        self.assertEqual(R.program_tiers(big, big.station["programs"]["p"], "p")["share"], 0.0)
        t = R.program_tiers(small, small.station["programs"]["p"], "p")
        self.assertGreater(t["share"], 0.3)
        self.assertLessEqual(t["share"], 0.5)
        self.assertGreater(t["coverage"], 1 / 7)


class AuditTest(unittest.TestCase):
    def test_pair_repeat_counts_repeated_adjacent_pairs(self):
        mk = lambda i, v: (i, 1, 1.0, v, "p", 100)
        plays = [mk(i, v) for i, v in enumerate("ababc")]
        self.assertEqual(R.pair_repeat(plays), (4, 0.5))  # (a,b) twice of 4 pairs
        other = [mk(0, "a"), (1, 1, 1.0, "b", "other", 100)]
        self.assertEqual(R.pair_repeat(other)[0], 0)  # pairs never span programs

    def test_window_stats_on_hand_built_plays(self):
        mk = lambda day, v: (day * 86400, day, 9.5, v, "p", 100)
        plays = [mk(1, "a"), mk(1, "b"), mk(2, "b"), mk(2, "c"), mk(3, "c"), mk(3, "d"), (3 * 86400, 3, 15.0, "z", "p", 100)]
        w = R.window_stats(plays, 9, 12, warm=1)
        self.assertAlmostEqual(w["overlap"], 0.5)  # {a,b}->{b,c} and {b,c}->{c,d}: 1/2 each
        self.assertEqual((w["n"], w["rep"]), (4, 2))  # day 2: b heard, c new; day 3: c heard, d new
        self.assertAlmostEqual(w["rep7"], 0.5)
        self.assertIsNone(R.window_stats(plays, 20, 21, warm=1)["overlap"])

    def test_audit_numbers_on_tiny_station(self):
        inp = synth(n_p=4, n_q=40)
        inp.catalog["videos"]["P000"]["dur"] = 600  # pool of 4: 600 + 3 * 200 s
        days = replay_days(inp, 3)
        a = R.audit(inp, days)
        p = a["programs"]["p"]
        self.assertEqual(p["pool"], 4)
        self.assertAlmostEqual(p["pool_h"], 1200 / 3600)
        self.assertAlmostEqual(p["rest_min"], int(1200 * 0.7) / 60)  # rest shrinks to 70 % of the pool
        self.assertEqual((p["book_slots"], p["author_slots"]), (0, 0))  # 1 book / 1 author: rules cannot work
        self.assertAlmostEqual(p["max_book"], 1.0)
        music_h = sum(it["d"] for d in days for it in d["items"] if it["k"] == "music" and it["p"] == "p") / 3600 / 3
        self.assertAlmostEqual(p["music_h_day"], music_h)
        self.assertAlmostEqual(p["c"], music_h / (1200 / 3600))
        self.assertTrue(any(w.startswith("p:") for w in a["warnings"]))  # c far above 0.5
        self.assertEqual(a["days"], 3)
        self.assertEqual(a["distinct_tracks"], len({it["ref"] for d in days for it in d["items"] if it["k"] == "music"}))

    def test_audit_cli_reads_a_built_dir(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            inp = synth()
            for d in replay_days(inp, 3):
                R.write_day(out, d)
            self.assertEqual(len(R.load_days(out)), 3)
            self.assertEqual(R.audit(inp, R.load_days(out))["days"], 3)


XF = {"music_music": 1.5, "music_jingle": 1.2, "jingle_music": 0.6, "default": 0.5, "curve": "qsin"}


def synth_xf(xfade=XF, jingles=None, n_days=3, **kw):
    inp = synth(**kw)
    st = json.loads(R.canon(inp.station))
    st["clocks"]["c"] = ["station_id", "music", "music", "sweeper", "music", "lost", "music"]
    if xfade is not None:
        st["xfade"] = xfade
    inp.catalog["scenes"].append({"id": 9999, "vid": None, "book": "L", "author": "L", "music": "lost"})
    inp = R.Inputs(st, inp.catalog, jingles or [], {"catalog": "c", "station": R.sha(R.canon(st)), "jingles": "j"})
    return inp, replay_days(inp, n_days)


class CrossfadeScheduleTest(unittest.TestCase):
    """2026-11-29: the clock carries the overlap (item i+1 starts x before item i ends), so playout can mix."""

    def test_overlap_shortens_the_clock_by_x(self):
        inp, days = synth_xf()
        items = [it for d in days for it in d["items"]]
        kinds = set()
        for a, b in zip(items, items[1:]):
            x = b.get("x", 0)
            self.assertEqual(b["t"], a["t"] + a["d"] - x, (a, b))       # the overlap is in the schedule itself
            self.assertEqual(x * R.XFADE_Q, int(x * R.XFADE_Q))           # 1/16 s grid: exact float times
            want = XF.get(f"{a['k']}_{b['k']}", XF["default"])
            self.assertLessEqual(x, want)
            if b["k"] != "jingle":  # only hourly IDs are clamped (to their minute)
                self.assertEqual(x, R.q16(min(want, a["d"] / 3, b["d"] / 3)), (a, b))
            kinds.add(f"{a['k']}>{b['k']}")
        self.assertTrue({"music>music", "music>jingle", "jingle>music", "music>lost", "lost>music"} <= kinds, kinds)

    def test_hour_alignment_and_invariants_hold(self):
        inp, days = synth_xf()
        again = replay_days(inp, 3)
        self.assertEqual([R.canon(d) for d in days], [R.canon(d) for d in again])  # byte-identical replay
        for d in days:
            self.assertIsNone(R.verify_chain(d))
            lo, _ = R.day_bounds(inp, date.fromisoformat(d["date"]))
            self.assertGreaterEqual(d["items"][0]["t"], lo)                 # no day starts before its midnight
            ids = {}
            for it in d["items"]:
                if it["k"] == "jingle" and it["jk"] in ("station_id", "program_intro"):
                    lt = datetime.fromtimestamp(it["t"], inp.tz)
                    ids.setdefault(lt.hour, it)
                    if it["jk"] == "program_intro":
                        self.assertEqual(R.program_at(inp, lt), it["p"])
            self.assertEqual(len(ids), 24, d["date"])                        # every hour still opens with an ID
        for a, b in zip(days, days[1:]):
            self.assertEqual(b["prev_head"], a["head"])
            self.assertEqual(b["start"], a["end"] - b["items"][0].get("x", 0))

    def test_jingle_padding_joins_the_overlap(self):
        jingles = [{"id": "sid", "kind": "station_id", "dur": 8.64}, {"id": "sw", "kind": "sweeper", "dur": 9.2}]
        inp, days = synth_xf(jingles=jingles, n_days=1)
        items = days[0]["items"]
        seen = 0
        for a, b in zip(items, items[1:]):
            if a["k"] == "jingle" and b["k"] == "music":
                dur = {"sid": 8.64, "sw": 9.2}[a["ref"]]
                pad = math.floor((a["d"] - dur) * 16) / 16
                self.assertEqual(b["x"], R.q16(XF["jingle_music"] + pad))  # the dead padding is overlapped too
                self.assertEqual(b["xf"], R.q16(b["x"] - pad))             # audible crossfade = the base value
                seen += 1
        self.assertGreater(seen, 20)

    def test_no_xfade_is_legacy(self):
        _, plain = synth_xf(xfade=None)
        _, empty = synth_xf(xfade={})
        body = lambda days: [R.canon({k: v for k, v in it.items() if k != "h"}) for d in days for it in d["items"]]
        self.assertTrue(body(plain) == body(empty))  # same items (hashes differ: the station text differs)
        for d in plain:
            self.assertNotIn("tail", d["state"])
            for it in d["items"]:
                self.assertNotIn("x", it)
                self.assertIsInstance(it["t"], int)
            for a, b in zip(d["items"], d["items"][1:]):
                self.assertEqual(a["t"] + a["d"], b["t"])

    def test_station_files_xfade_radio_only(self):
        """the site (video) station never overlaps items; the radio station does"""
        self.assertNotIn("xfade", json.loads(R.DEFAULT_STATION.read_text()))
        radio = json.loads((R.APP / "radio/station.json").read_text())
        self.assertEqual(radio["xfade"]["curve"], "qsin")


class TrackCapTest(unittest.TestCase):
    def test_program_cap_overrides_the_station_rule(self):
        inp = synth(n_p=60, n_q=60)
        for i, vid in enumerate(sorted(inp.catalog["videos"])):
            inp.catalog["videos"][vid]["dur"] = 120 + 60 * (i % 12)  # 120..780 s
        inp.station["programs"]["p"]["max_track_s"] = 480
        inp.station["programs"]["p"]["wide"] = {"share": 0.4, "pools": ["Q"]}
        self.assertEqual(R.track_limits(inp, inp.station["programs"]["p"]), (40, 480))
        self.assertEqual(R.track_limits(inp, inp.station["programs"]["q"]), (40, 1200))
        tiers = R.program_tiers(inp, inp.station["programs"]["p"], "p")
        videos = inp.catalog["videos"]
        self.assertTrue(tiers["core"] and tiers["wide"])
        self.assertTrue(all(videos[v]["dur"] <= 480 for v in tiers["core"] + tiers["wide"]))  # wide tier capped too
        days = replay_days(inp, 3)
        p_durs = [it["d"] for d in days for it in d["items"] if it["k"] == "music" and it["p"] == "p"]
        q_durs = [it["d"] for d in days for it in d["items"] if it["k"] == "music" and it["p"] == "q"]
        self.assertLessEqual(max(p_durs), 480)
        self.assertGreater(max(q_durs), 480)  # the other program keeps the station rule

    def test_radio_station_caps(self):
        """2026-11-29: short works by day, long ones only in the night programs (grid 00-06)"""
        st = json.loads((R.APP / "radio/station.json").read_text())
        night = {row["program"] for row in st["grid"] if R.hm(row["to"]) <= 6 * 60}
        self.assertEqual(night, {"watched", "spooky", "sheep"})
        cat_p = R.APP / "radio/data/catalog.json"
        if not cat_p.is_file():
            cat_p = R.APP.parent / "examples/catalog.json"
        inp = R.load_inputs(R.APP / "radio/station.json", cat_p)
        for pid, prog in st["programs"].items():
            hi = R.track_limits(inp, prog)[1]
            self.assertEqual(hi, st["rules"]["max_track_s"] if pid in night else min(hi, 600), pid)
            self.assertLessEqual(hi, 1200)


class TimeMarksTest(unittest.TestCase):
    """Radio station with time marks: a bell exactly on every :00 / :30, nothing crosses a mark."""

    @classmethod
    def setUpClass(cls):
        st = R.APP / "radio/station.json"
        cat = R.APP / "radio/data/catalog.json"
        if not cat.is_file() or not json.loads(st.read_text()).get("time_marks"):
            raise unittest.SkipTest("radio station without time marks")
        cls.inp = R.load_inputs(st, cat)
        cls.days = list(R.replay(cls.inp, date.fromisoformat(cls.inp.station["epoch"]) + R.timedelta(days=1)))
        cls.items = [it for d in cls.days for it in d["items"]]

    def test_bell_on_every_mark_exactly(self):
        P = self.inp.station["time_marks"]["every_s"]
        bells = {it["t"]: it["jk"] for it in self.items if it.get("jk") in ("time_hour", "time_half")}
        t0, t1 = self.items[0]["t"], self.items[-1]["t"]
        marks = range(math.ceil(t0 / P) * P, int(t1) + 1, P)
        self.assertEqual(sorted(bells), list(marks))
        for t, jk in bells.items():
            minute = datetime.fromtimestamp(t, self.inp.tz).minute
            self.assertEqual(jk, "time_hour" if minute == 0 else "time_half")

    def test_nothing_crosses_a_mark_and_the_clock_ticks_up_to_it(self):
        P = self.inp.station["time_marks"]["every_s"]
        gaps = self.inp.station["time_marks"]["gaps"]
        for a, b in zip(self.items, self.items[1:]):
            self.assertEqual(a["t"] + a["d"] - b.get("x", 0), b["t"])  # contiguous (overlaps written into t)
            end = a["t"] + a["d"] - b.get("x", 0)
            self.assertLessEqual(end, (math.floor(a["t"] / P) + 1) * P, a)  # ends on or before the next mark
            if a.get("jk") == "time_tick":
                self.assertEqual(end % P, 0)
                self.assertIn(b["jk"], ("time_hour", "time_half"))
                # before :00 the hour's own lead-in (the five short pips), before :30 the plain tick
                want = self.inp.marks.get("time_tick_hour") if b["jk"] == "time_hour" else None
                want = want or self.inp.marks["time_tick"]
                self.assertEqual(a["ref"], want["id"], a)
                lead = want.get("lead_s", 0)
                self.assertLessEqual(a["d"], lead + gaps[-1] + 2)
                self.assertGreaterEqual(a["d"], lead - 1e-9)  # the whole lead-in airs: no pip is ever cut
                self.assertNotIn("x", b)

    def test_hourly_id_follows_the_bell(self):
        for a, b in zip(self.items, self.items[1:]):
            if a.get("jk") == "time_hour":
                self.assertIn(b.get("jk"), ("station_id", "program_intro"))

    def test_imaging_gap_bounded_by_rule_or_one_track(self):
        gap = self.inp.station["rules"]["imaging_gap_s"]
        tm = self.inp.station["time_marks"]
        last = None
        for it in self.items:
            if it["k"] == "jingle" and it["jk"] != "time_tick":
                last = it["t"] + it["d"]
            elif it["k"] == "music" and last is not None:
                start = it["t"] + it.get("x", 0)
                if (math.floor(start / tm["every_s"]) + 1) * tm["every_s"] - start < tm["min_left_s"] + 30:
                    continue  # the last stretch before a bell: the bell is the imaging
                # otherwise a track may start only while the imaging gap is still under the rule
                self.assertLess(start - last, gap + 1e-6, it)


class RightsScopeAndOutroTest(unittest.TestCase):
    def test_rights_scope_world_filters_eu_tracks_and_separates_hash(self):
        import tempfile
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            st = json.loads((R.APP / "rotator/station.json").read_text())
            for p in st["programs"].values():
                p["pools"] = ["*"]
                p.pop("wide", None)
            st["rules"]["min_track_s"] = 10
            st["jingles"] = "none.json"
            st_p = td / "st.json"
            st_p.write_text(json.dumps(st))
            cat = {
                "schema": "test",
                "playlists": [{"key": "P", "ids": ["w1", "w2", "e1"]}],
                "scenes": [
                    {"id": 1, "vid": "w1", "book": "B1", "author": "A1", "music": "W1"},
                    {"id": 2, "vid": "w2", "book": "B2", "author": "A2", "music": "W2"},
                    {"id": 3, "vid": "e1", "book": "B3", "author": "A3", "music": "E1"},
                ],
                "videos": {
                    "w1": {"dur": 120, "playable": True, "title": "World 1", "rights_scope": "world"},
                    "w2": {"dur": 130, "playable": True, "title": "World 2", "rights_scope": "world"},
                    "e1": {"dur": 140, "playable": True, "title": "EU Only", "rights_scope": "eu"},
                },
            }
            cat_p = td / "cat.json"
            cat_p.write_text(json.dumps(cat))
            inp_all = R.load_inputs(st_p, cat_p, rights_scope="all")
            inp_world = R.load_inputs(st_p, cat_p, rights_scope="world")
            self.assertNotIn("rights_scope", inp_all.hashes)
            self.assertEqual(inp_world.hashes["rights_scope"], "world")
            self.assertNotEqual(R.genesis(inp_all), R.genesis(inp_world))
            day_w = next(R.replay(inp_world, date.fromisoformat(st["epoch"])))
            refs_w = {it["ref"] for it in day_w["items"] if it["k"] == "music"}
            self.assertEqual(refs_w, {"w1", "w2"})
            self.assertIsNone(R.verify_chain(day_w))

    def test_daypart_outro_crossfade_and_trim(self):
        cfg = {"music_music": 1.5, "music_jingle": 1.2, "outro": True}
        # Cold ending: crisp 0.375 s (q16(0.4)) by day, 0.625 s at night
        x_day, _ = R.overlap(cfg, {"k": "music", "d": 180, "pad": 0.0, "outro_type": "cold", "fade_start": 179.8},
                             "music", 180, 1000, False, is_day=True)
        x_night, _ = R.overlap(cfg, {"k": "music", "d": 180, "pad": 0.0, "outro_type": "cold", "fade_start": 179.8},
                               "music", 180, 1000, False, is_day=False)
        self.assertEqual(x_day, 0.375)
        self.assertEqual(x_night, 0.625)
        # Long fade: 2.5-3.0 s overlap
        x_lf, _ = R.overlap(cfg, {"k": "music", "d": 168, "pad": 0.0, "outro_type": "long_fade", "fade_start": 165.0},
                            "music", 180, 1000, False, is_day=True)
        self.assertGreaterEqual(x_lf, 2.5)

    def test_night_guard_anti_jolt(self):
        import tempfile
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            st = json.loads((R.APP / "rotator/station.json").read_text())
            for k, p in st["programs"].items():
                p["pools"] = ["*"]
                p.pop("wide", None)
                if k in ("watched", "spooky", "sheep"):
                    p["night_guard"] = "anti_jolt"
            st["rules"]["min_track_s"] = 10
            st["jingles"] = "none.json"
            st_p = td / "st.json"
            st_p.write_text(json.dumps(st))
            cat = {
                "schema": "test",
                "playlists": [{"key": "P", "ids": ["calm1", "calm2", "march1", "liszt1", "loud1", "lra1"]}],
                "scenes": [
                    {"id": 1, "vid": "calm1", "book": "B1", "author": "A1", "music": "Chopin Nocturne Op. 9"},
                    {"id": 2, "vid": "calm2", "book": "B2", "author": "A2", "music": "Debussy Clair de lune"},
                    {"id": 3, "vid": "march1", "book": "B3", "author": "A3", "music": "Sousa Semper Fidelis March"},
                    {"id": 4, "vid": "liszt1", "book": "B4", "author": "A4", "music": "Hungarian Rhapsody No. 2"},
                    {"id": 5, "vid": "loud1", "book": "B5", "author": "A5", "music": "Brickwall Studio Track"},
                    {"id": 6, "vid": "lra1", "book": "B6", "author": "A6", "music": "Symphonic Explosion"},
                ],
                "videos": {
                    "calm1": {"dur": 180, "playable": True, "title": "Nocturne", "lufs": -20.0, "lra": 9.0},
                    "calm2": {"dur": 190, "playable": True, "title": "Clair de lune (Presto transcription Adagio)", "lufs": -22.0, "lra": 10.0},
                    "march1": {"dur": 180, "playable": True, "title": "U.S. Navy Band - Semper Fidelis", "lufs": -16.0, "lra": 8.0},
                    "liszt1": {"dur": 572, "playable": True, "title": "Hungarian Rhapsody No2", "lufs": -14.8, "lra": 9.4},
                    "loud1": {"dur": 180, "playable": True, "title": "Quiet Name", "lufs": -12.0, "lra": 4.5},
                    "lra1": {"dur": 240, "playable": True, "title": "Quiet Name II", "lufs": -21.0, "lra": 18.2},
                },
            }
            cat_p = td / "cat.json"
            cat_p.write_text(json.dumps(cat))
            inp = R.load_inputs(st_p, cat_p)
            night_ok = R.eligible(inp, list(cat["videos"]), st["programs"]["spooky"])
            day_ok = R.eligible(inp, list(cat["videos"]), st["programs"]["nep"])
            self.assertEqual(set(night_ok), {"calm1", "calm2"})
            self.assertEqual(set(day_ok), set(cat["videos"]))

    def test_night_guard_nocturne_blocks_oratorios_opera_allegros_and_bands(self):
        import tempfile
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            st = json.loads((R.APP / "rotator/station.json").read_text())
            for k, p in st["programs"].items():
                p["pools"] = ["*"]
                p.pop("wide", None)
                if k in ("watched", "spooky", "sheep"):
                    p["night_guard"] = "nocturne"
            st["rules"]["min_track_s"] = 10
            st["jingles"] = "none.json"
            st_p = td / "st.json"
            st_p.write_text(json.dumps(st))
            cat = {
                "schema": "test",
                "playlists": [{"key": "P", "ids": [
                    "noc1", "waltz1", "kinder_sleep", "jauchzet", "opera1", "scherzo1", "band1", "fox1",
                    "defilier", "chor1", "tanz1", "mambo1", "melody_men", "sax_trio",
                    "soprano_poem", "gershwin1", "goldberg5", "organ1",
                    "brillante1", "whistler1", "rink_organ", "accordion1", "kinder_loud", "hazel1",
                ]}],
                "scenes": [{"id": i + 1, "vid": v, "book": f"B{i}", "author": f"A{i}"} for i, v in enumerate([
                    "noc1", "waltz1", "kinder_sleep", "jauchzet", "opera1", "scherzo1", "band1", "fox1",
                    "defilier", "chor1", "tanz1", "mambo1", "melody_men", "sax_trio",
                    "soprano_poem", "gershwin1", "goldberg5", "organ1",
                    "brillante1", "whistler1", "rink_organ", "accordion1", "kinder_loud", "hazel1",
                ])],
                "videos": {
                    "noc1": {"dur": 190, "playable": True, "title": "Chopin - Nocturne in E-flat major, Op. 9 No. 2.ogg", "lufs": -21.0, "lra": 9.5},
                    "waltz1": {"dur": 175, "playable": True, "match": "shellac78", "genre": "Waltz Waltz", "title": "Edith Lorand Orchestra - Artists' Life (1925).mp3", "lufs": -24.0, "lra": 6.5},
                    "kinder_sleep": {"dur": 119, "playable": True, "title": "Robert Schumann - scenes from childhood, op. 15 - xii. child falling asleep.ogg", "lufs": -26.0, "lra": 10.2},
                    "jauchzet": {"dur": 496, "playable": True, "title": "Bach - Christmas Oratorio - 01 Jauchzet, frohlokket.ogg", "artist": "Concert Choir and Orchestra", "lufs": -14.9, "lra": 10.6},
                    "opera1": {"dur": 180, "playable": True, "match": "shellac78", "genre": "Opera Opera", "title": "Amelita Galli-Curci - Le Coq d'Or (1928).mp3", "lufs": -21.3, "lra": 12.0},
                    "scherzo1": {"dur": 480, "playable": True, "title": "Chopin - Scherzo No. 1 in B minor, Op. 20.ogg", "lufs": -20.0, "lra": 15.3},
                    "band1": {"dur": 130, "playable": True, "title": "Hungarian Dance No. 1 Brahms US Air Force Bands.ogg", "lufs": -19.6, "lra": 5.7},
                    "fox1": {"dur": 180, "playable": True, "match": "shellac78", "genre": "Popular Music Popular Music", "title": "Golden Gate Orchestra - Hot Lips (1922).mp3", "lufs": -22.6, "lra": 3.2},
                    "defilier": {"dur": 170, "playable": True, "match": "shellac78", "genre": "Classical Classical", "title": "Grammophon-Orchester - Bayrischer Defiliermarsch (1928).mp3", "lufs": -23.0, "lra": 6.0},
                    "chor1": {"dur": 195, "playable": True, "match": "shellac78", "genre": "Waltz Waltz", "title": "Erna Sack; Chor und Orchester des Deutschen Opernhauses Berlin - An der schönen blauen Donau (1936).mp3", "lufs": -24.0, "lra": 9.0},
                    "tanz1": {"dur": 180, "playable": True, "match": "shellac78", "genre": "Waltz Waltz", "title": "Tanzorchester Dajos Béla - Walzer (1930).mp3", "lufs": -25.0, "lra": 6.0},
                    "mambo1": {"dur": 165, "playable": True, "match": "shellac78", "genre": "Instrumental Instrumental", "title": "Joe Loco His Piano & Quintet - Why Don't You Do Right (1954).mp3", "lufs": -17.2, "lra": 4.2},
                    "melody_men": {"dur": 175, "playable": True, "match": "shellac78", "genre": "Instrumental Instrumental", "title": "Merry Melody Men - Kentucky Blues (1920).mp3", "lufs": -26.0, "lra": 5.0},
                    "sax_trio": {"dur": 175, "playable": True, "match": "shellac78", "genre": "Instrumental Instrumental", "title": "Wiedoeft-Wadsworth Trio - Liver and Bacon (1920).mp3", "lufs": -25.0, "lra": 5.0},
                    "soprano_poem": {"dur": 350, "playable": True, "title": "Berlioz - Les Nuits d'ete - V Au cimetiere (Clair de lune).flac", "credit": "poem by Theophile Gautier", "lufs": -18.0, "lra": 13.5},
                    "gershwin1": {"dur": 87, "playable": True, "title": "3 Preludes (Gershwin), No. 1.ogg", "lufs": -17.5, "lra": 12.6},
                    "goldberg5": {"dur": 94, "playable": True, "title": "Goldberg Variations BWV 988 06 Variatio 5 a 1 ovvero 2 Clav.flac", "lufs": -18.0, "lra": 4.8},
                    "organ1": {"dur": 278, "playable": True, "match": "shellac78", "genre": "Classical Classical", "title": "FERNANDO GERMANI - PASTORALE, OP. 19-CONCLUSION (1948).mp3", "lufs": -29.8, "lra": 8.8},
                    "brillante1": {"dur": 180, "playable": True, "match": "shellac78", "genre": "Classical Classical", "title": "ALEXANDER BRAILOWSKY - GRANDE VALSE BRILLANTE IN E FLAT MAJOR (1939).mp3", "lufs": -25.0, "lra": 8.0},
                    "whistler1": {"dur": 180, "playable": True, "match": "shellac78", "genre": "Waltz Waltz", "title": "Siryl Sanderson Fagan - Luxembourg Waltz (1919).mp3", "lufs": -24.0, "lra": 6.0},
                    "rink_organ": {"dur": 180, "playable": True, "match": "shellac78", "genre": "Waltz Waltz", "label": "Skating Rhythms", "title": "GLENN DAVIS - BEAUTIFUL OHIO (1947).mp3", "lufs": -22.0, "lra": 4.5},
                    "accordion1": {"dur": 175, "playable": True, "match": "shellac78", "genre": "Waltz Waltz", "title": "PIETRO DEIRO - TRANQUILLA WALTZ (1914).mp3", "lufs": -24.0, "lra": 5.5},
                    "kinder_loud": {"dur": 58, "playable": True, "title": "Robert Schumann - scenes from childhood, op. 15 - vi. an important event.ogg", "lufs": -16.1, "lra": 5.4},
                    "hazel1": {"dur": 175, "playable": True, "match": "shellac78", "genre": "Instrumental Instrumental", "title": "Hazel Scott - VALSE IN C SHARP MINOR (1946).mp3", "lufs": -22.0, "lra": 6.0},
                },
            }
            cat_p = td / "cat.json"
            cat_p.write_text(json.dumps(cat))
            inp = R.load_inputs(st_p, cat_p)
            night_ok = R.eligible(inp, list(cat["videos"]), st["programs"]["watched"])
            self.assertEqual(set(night_ok), {"noc1", "waltz1", "kinder_sleep"})


if __name__ == "__main__":
    unittest.main()
