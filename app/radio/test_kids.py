"""Unit tests for the curated Kids channel builder (`app/radio/kids.py`) and `playout.title_of`."""
from __future__ import annotations

import json
import re
import sys
import unittest
from pathlib import Path

RADIO = Path(__file__).resolve().parent
sys.path.insert(0, str(RADIO))
sys.path.insert(0, str(RADIO.parent / "rotator"))
import kids  # noqa: E402
import playout  # noqa: E402
import rotator  # noqa: E402


class KidsStationTests(unittest.TestCase):
    def test_public_station_matches_the_utc_generator_without_a_catalogue(self) -> None:
        station = kids.build_kids_station()
        self.assertEqual(station["tz"], "UTC")
        self.assertEqual([row["from"] for row in station["grid"]], ["00:00", "08:00", "14:00", "20:00"])
        generated = json.dumps(station, ensure_ascii=False, indent=1) + "\n"
        self.assertEqual(generated, kids.STATION_OUT.read_text())

    def test_kids_chimes_fit_one_second_slots(self) -> None:
        catalog = RADIO.parents[1] / "examples/catalog.json"
        inputs = rotator.load_inputs(kids.STATION_OUT, catalog)
        for kind in ("station_id", "sweeper", "liner", "program_intro"):
            with self.subTest(kind=kind):
                cue = rotator.pick_jingle(inputs, {"last": {}}, kind, "morning_tales", 0, "kids")
                ref = "station_id" if kind == "program_intro" else kind
                self.assertEqual(cue["ref"], f"synthetic:{ref}")
                self.assertEqual(cue["d"], 1)


class KidsWhitelistTests(unittest.TestCase):
    def test_positive_curation_admits_gentle_repertoire_and_blocks_heavy_or_eu(self) -> None:
        # 1. Clean World-PD Saint-Saëns Aquarium -> both day & sleep
        ok_d, ok_s = kids.classify_kids_track(
            "c1",
            {"playable": True, "rights_scope": "world", "dur": 148, "lra": 9.3,
             "title": "Saint-Saens - The Carnival of the Animals - 07 Aquarium.ogg"},
            [],
        )
        self.assertTrue(ok_d)
        self.assertTrue(ok_s)

        # 2. Rimsky-Korsakov Flight of the Bumblebee -> day=True, sleep=False (fast)
        ok_d, ok_s = kids.classify_kids_track(
            "c2",
            {"playable": True, "rights_scope": "world", "dur": 76, "lra": 6.2,
             "title": "Rimsky-Korsakov - flight of the bumblebee.oga"},
            [],
        )
        self.assertTrue(ok_d)
        self.assertFalse(ok_s)

        # 3. EU-only track -> rejected so single Kids stream is 100% legal worldwide
        ok_d, _ = kids.classify_kids_track(
            "e1",
            {"playable": True, "rights_scope": "eu", "dur": 180, "lra": 8.0,
             "title": "Saint-Saens - The Carnival of the Animals - 07 Aquarium.ogg"},
            [],
        )
        self.assertFalse(ok_d)

        # 4. Heavy / dark / minor-key / Strauss / Art of Fugue / Etude / Scherzo / Frightening / Requiem -> rejected
        for bad_title in (
            "Richard Strauss - Also Sprach Zarathustra 201-222-fugato-demo.ogg",
            "Richard Strauss - Sonate op 5 - part 1 - Tjako van Schie - 1991.ogg",
            "Schubert - Piano Sonata No. 14 in A minor, D784 - III. Allegro vivace.flac",
            "Kimiko Ishizaka - J.S. Bach, The Art of Fugue, BWV 1080 - 08 Contrapunctus 8 a 3.ogg",
            "Robert Schumann - scenes from childhood, op. 15 - xi. frightening.ogg",
            "PMLP02751-S002-06-Mozart Requiem Mass.ogg",
            "Ravel - Pavane pour une infante défunte.ogg",
            "Sousa - Tchaikovsky Military March.mp3",
            "Enrico Caruso - Mozart Aria (1912).mp3",
            "Chopin - 12 Études, Op. 10 - No. 1 in C major 'Waterfall'.flac",
        ):
            ok_d, _ = kids.classify_kids_track(
                "cbad",
                {"playable": True, "rights_scope": "world", "dur": 180, "lra": 8.0, "title": bad_title},
                [],
            )
            self.assertFalse(ok_d, bad_title)

    def test_human_title_normalizer_and_playout_title_of(self) -> None:
        cat = {
            "schema": "readaudiotistia.catalog/1",
            "playlists": [],
            "scenes": [{"id": 1, "vid": "c4f630a860a", "book": "Мастер и Маргарита", "author": "Булгаков", "music": "Bach"}],
            "videos": {
                "c4f630a860a": {
                    "playable": True,
                    "rights_scope": "world",
                    "dur": 167,
                    "lra": 6.8,
                    "title": "IMSLP173147-PMLP164349-Bach BWV1007 CelloSuite1 01 darjac.ogg",
                    "artist": "Darrell Jacobi",
                    "licence": "CC BY 3.0",
                    "association": True,
                    "title_suffix": "ассоциация / association · CC BY 3.0: Darrell Jacobi",
                }
            },
        }
        out = kids.build_kids_catalog(cat, {})
        v = out["videos"]["c4f630a860a"]
        self.assertEqual(v["title"], "J. S. Bach — Cello Suite No. 1 in G major, BWV 1007: I. Prélude")
        self.assertNotIn(".ogg", v["title"])
        self.assertNotIn("IMSLP", v["title"])
        self.assertNotIn("title_suffix", v)
        self.assertFalse(v["association"])

        now_str = playout.title_of({"k": "music", "ref": "c4f630a860a"}, out)
        self.assertEqual(
            now_str,
            "J. S. Bach — Cello Suite No. 1 in G major, BWV 1007: I. Prélude · Darrell Jacobi (cello) · CC BY 3.0",
        )
        self.assertNotIn("ассоциация", now_str)
        self.assertNotIn("Мастер и Маргарита", now_str)

    def test_real_catalog_kids_has_zero_ugly_filenames_or_banned_works(self) -> None:
        kpath = RADIO / "data/catalog-kids.json"
        if not kpath.is_file():
            self.skipTest("catalog-kids.json not built")
        kcat = json.loads(kpath.read_text())
        day_ids = kcat["playlists"][0]["ids"]
        slp_ids = kcat["playlists"][1]["ids"]
        self.assertGreaterEqual(len(day_ids), 60)
        self.assertLessEqual(len(day_ids), 140)
        self.assertGreaterEqual(len(slp_ids), 30)

        ext_re = re.compile(r"\.(ogg|oga|flac|mp3|wav|opus|m4a)\b", re.I)
        bad_re = re.compile(
            r"(imslp|pmlp|darjac|ассоциация|association|zarathustra|sonate\s+op\s*5|requiem|"
            r"frightening|contrapunctus|art\s+of\s+fugue|\bscherzo\b|\bpresto\b|\btoccata\b)",
            re.I,
        )
        for vid, v in kcat["videos"].items():
            self.assertEqual(v.get("rights_scope"), "world", vid)
            self.assertLessEqual(float(v.get("lra") or 0.0), 11.5, vid)
            for fld in ("title", "music", "artist", "kids_display"):
                val = str(v.get(fld) or "")
                self.assertIsNone(ext_re.search(val), f"{vid}.{fld}={val!r}")
                self.assertIsNone(bad_re.search(val), f"{vid}.{fld}={val!r}")

    def test_all_cc_by_tracks_preserve_non_generic_licensor_attribution(self) -> None:
        kpath = RADIO / "data/catalog-kids.json"
        if not kpath.is_file():
            self.skipTest("catalog-kids.json not built")
        kcat = json.loads(kpath.read_text())
        generic_placeholders = {
            "",
            "piano",
            "orchestra",
            "chamber ensemble",
            "chamber orchestra",
            "wind ensemble",
            "instrumental",
            "european archive orchestra",
        }
        cc_count = 0
        for vid, v in sorted(kcat["videos"].items()):
            lic = str(v.get("licence") or "").strip()
            if not lic.upper().startswith("CC BY"):
                continue
            cc_count += 1
            artist = str(v.get("artist") or "").strip()
            disp = str(v.get("kids_display") or "").strip()
            parts = [p.strip() for p in disp.split(" · ")]
            self.assertGreaterEqual(len(parts), 3, f"{vid} missing licensor segment in kids_display: {disp!r}")
            licensor_seg = parts[1]
            composer = parts[0].split(" — ", 1)[0].strip().lower()
            self.assertNotIn(artist.lower(), generic_placeholders, f"{vid} generic artist: {artist!r}")
            self.assertNotIn(licensor_seg.lower(), generic_placeholders, f"{vid} generic licensor: {licensor_seg!r}")
            self.assertNotEqual(licensor_seg.lower(), composer, f"{vid} licensor repeats composer only: {disp!r}")
            self.assertEqual(parts[-1], lic, f"{vid} licence mismatch: {disp!r}")
        self.assertGreaterEqual(cc_count, 50)


if __name__ == "__main__":
    unittest.main()
