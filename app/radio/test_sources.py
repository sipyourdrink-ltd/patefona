"""Offline tests for radio/sources.py: parsing and admission rules (no network)."""
import hashlib
import importlib.util
import json
import sys
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import call, patch
from urllib.error import HTTPError

spec = importlib.util.spec_from_file_location("sources", Path(__file__).with_name("sources.py"))
src = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = src
spec.loader.exec_module(src)


class Parse(unittest.TestCase):
    def test_title_composer_years(self):
        pm = src.parse_music("«Амапа» — бразильское танго-машиш Ж. Сторони (1913) — Данте Санторо, запись 1941")
        self.assertEqual(pm["titles"], ["Амапа"])
        self.assertEqual(pm["composers"][:1], ["Сторони"])
        self.assertEqual(pm["years"], [1913, 1941])

    def test_no_guillemets(self):
        self.assertEqual(src.parse_music("Романс — источник не установлен")["titles"], ["Романс"])


class Licence(unittest.TestCase):
    def test_allowed(self):
        for s in ("Public domain", "PD-US-expired", "CC0", "CC BY 4.0", "CC BY-SA 3.0", "CC-BY-SA-4.0"):
            self.assertTrue(src.licence_ok(s), s)

    def test_rejected(self):
        for s in ("CC BY-NC 4.0", "CC BY-NC-SA 3.0", "CC BY-ND 4.0", "GFDL", "", "All rights reserved"):
            self.assertFalse(src.licence_ok(s), s)


class Files(unittest.TestCase):
    def test_pronunciation_filtered(self):
        self.assertTrue(src.PRONUNCIATION.match("LL-Q1860 (eng)-Flame, not lame-queen of spades.wav"))
        self.assertTrue(src.PRONUNCIATION.match("Ru-Pikovaïa dama.ogg"))
        self.assertFalse(src.PRONUNCIATION.match("Internationale-de.ogg"))
        self.assertFalse(src.PRONUNCIATION.match("O du lieber Augustin.ogg"))

    def test_preference(self):
        self.assertLess(src.preference("Internationale-cmn (英特纳雄耐尔).ogg"), 0)
        self.assertGreater(src.preference("Internationale orchestral arrangement.ogg"), 0)
        self.assertGreater(src.preference("Internationale-ru.ogg"), src.preference("Internationale-de.ogg"))

    def test_translit_overlap(self):
        self.assertIn("luchinushka", src.tokens("Лучинушка"))


class WorkPD(unittest.TestCase):
    def test_rules(self):
        # EU life+70 rule: the US "written <= CUTOFF_YEAR" date alone no longer admits anything
        self.assertIsNone(src.work_pd(1890, None))
        self.assertTrue(src.work_pd(1936, src.PD_DEATH_YEAR))      # newer work, composer long dead
        self.assertFalse(src.work_pd(1936, src.PD_DEATH_YEAR + 1))  # composer died too recently
        self.assertFalse(src.work_pd(1890, src.PD_DEATH_YEAR + 1))  # old work, composer died late: out (was in by date)
        self.assertIsNone(src.work_pd(1936, None))                  # alive or unknown -> review
        self.assertIsNone(src.work_pd(None, None))

    def test_lyricists_count(self):
        self.assertFalse(src.work_pd(1924, 1937, [1983]))           # Gershwin song, Ira's words
        self.assertTrue(src.work_pd(1936, 1955, [1949]))            # Dunayevsky / Lebedev-Kumach
        self.assertIsNone(src.work_pd(1912, 1940, [None]))          # words by someone unresolved

    def test_traditional(self):
        self.assertTrue(src.work_pd(None, None, traditional=True))
        self.assertTrue(src.work_pd(1900, None, traditional=True))
        self.assertIsNone(src.work_pd(1960, None, traditional=True))  # "traditional" first published after 1955
        self.assertTrue(src.work_pd(None, None, [1929], traditional=True))   # Londonderry Air + Weatherly
        self.assertIsNone(src.work_pd(None, None, [None], traditional=True))  # folk tune, unknown lyricist

    def test_authors_pd(self):
        self.assertIsNone(src.authors_pd([]))
        self.assertTrue(src.authors_pd([1750, src.PD_DEATH_YEAR]))
        self.assertFalse(src.authors_pd([1750, None, src.PD_DEATH_YEAR + 1]))   # a known late author wins over unknown
        self.assertIsNone(src.authors_pd([1750, None]))

    def test_curated_entries(self):
        import json
        import tempfile
        d = Path(tempfile.mkdtemp())
        (d / "w.json").write_text(json.dumps({"works": {
            "cOK": {"composers": [["Jack Judge", 1938]], "lyricists": [["Harry Williams", 1924]]},
            "cLATE": {"composers": [["Ray Henderson", 1970]]},
            "cTRAD": {"traditional": True},
            "cUNK": {"traditional": True, "arrangers": [["someone", None]]}}}))
        old = src.WORK_AUTHORS, src._WORK_AUTHORS
        src.WORK_AUTHORS, src._WORK_AUTHORS = d / "w.json", None
        try:
            self.assertTrue(src.direct_work_pd({"id": "cOK", "match": "commons-search"})[0])
            self.assertFalse(src.direct_work_pd({"id": "cLATE", "match": "commons-search"})[0])
            self.assertTrue(src.direct_work_pd({"id": "cTRAD", "match": "commons-search"})[0])
            self.assertIsNone(src.direct_work_pd({"id": "cUNK", "match": "commons-search"})[0])
            # no curated entry: a reviewed Commons hit is no longer admitted by a scene year
            self.assertIsNone(src.direct_work_pd({"id": "cX", "match": "commons-search", "work_pd": True})[0])
            # a p51 match found by the new `find` carries composer + lyricist deaths
            p51 = {"id": "cY", "match": "wikidata-p51", "composer_died": 1893, "lyricists_died": [1916]}
            self.assertTrue(src.direct_work_pd(p51)[0])
            self.assertIsNone(src.direct_work_pd({**p51, "lyricists_died": [None]})[0])
            # an old candidates.json row (no lyricist field) is not trusted
            self.assertIsNone(src.direct_work_pd({"id": "cZ", "match": "wikidata-p51", "composer_died": 1893})[0])
        finally:
            src.WORK_AUTHORS, src._WORK_AUTHORS = old

    def test_repo_work_authors_shape(self):
        import json
        if not src.WORK_AUTHORS.is_file():
            self.skipTest("no work-authors.json")
        for cid, e in json.loads(src.WORK_AUTHORS.read_text())["works"].items():
            self.assertRegex(cid, r"^c[0-9a-f]{10}$")
            self.assertTrue(e.get("traditional") or e.get("composers"), cid)
            for n, died in [*e.get("composers", []), *e.get("lyricists", []), *e.get("arrangers", [])]:
                self.assertTrue(died is None or 1500 < died < 2030, cid)


class Review(unittest.TestCase):
    def test_scoped_accept_stays_in_its_scene(self):
        import json
        import tempfile
        d = Path(tempfile.mkdtemp())
        shared = {"id": "cX", "status": "needs-review", "licence_pass": True}
        auto = {"id": "cA", "status": "auto", "licence_pass": True}
        (d / "c.json").write_text(json.dumps({"scenes": {"1": {"candidates": [auto, shared]},
                                                         "2": {"candidates": [shared]}}}))
        (d / "r.json").write_text(json.dumps({"accept": ["1:cX"], "reject": []}))
        (d / "w.json").write_text(json.dumps({"works": {"cX": {"composers": [["A", 1900]]}, "cA": {"traditional": True}}}))
        old = src.CANDIDATES, src.REVIEW, src.WORK_AUTHORS, src._WORK_AUTHORS
        src.CANDIDATES, src.REVIEW, src.WORK_AUTHORS, src._WORK_AUTHORS = d / "c.json", d / "r.json", d / "w.json", None
        try:
            acc = src.accepted()
            src.WORK_AUTHORS, src._WORK_AUTHORS = d / "none.json", None
            acc_eu = src.accepted()   # no checked authors: nothing passes the EU rule, the accept is not enough
        finally:
            src.CANDIDATES, src.REVIEW, src.WORK_AUTHORS, src._WORK_AUTHORS = old
        self.assertEqual(acc["1"]["id"], "cX")   # scoped accept beats the automatic pick
        self.assertNotIn("2", acc)               # and does not leak into scene 2
        self.assertEqual(acc_eu, {})


def person(name, role, died, *labels):
    return {"name": name, "role": role, "label": name, "died": died, "scenes": [1],
            "variants": [src.name_tokens(x) for x in (name, *labels)]}


class Association(unittest.TestCase):
    P = person("Pyotr Ilyich Tchaikovsky", "composer", 1893, "Пётр Ильич Чайковский")
    CH = person("Feodor Chaliapin", "performer", 1938, "Фёдор Шаляпин")
    CAL = person("Maria Callas", "performer", 1977)

    def meta(self, **kw):
        m = {"file": "Tchaikovsky - Marche Slave.ogg", "size": 2_000_000, "licence": "CC BY-SA 4.0",
             "date": "2010-05-01", "desc": "", "artist": "Some Orchestra"}
        m.update(kw)
        return m

    def test_composer_pd_by_death(self):
        chk = src.assoc_check(self.meta(), self.P, [self.P])
        self.assertTrue(chk and chk["work_pd"])

    def test_licence_gate(self):
        for lic in ("CC BY-NC 4.0", "CC BY-ND 3.0", "GFDL", "All rights reserved", ""):
            self.assertIsNone(src.assoc_check(self.meta(licence=lic), self.P, [self.P]), lic)

    def test_performer_needs_composition_proof(self):
        m = self.meta(file="Maria Callas - Un bel di.ogg", date="1954")
        self.assertIsNone(src.assoc_check(m, self.CAL, [self.P, self.CAL]))      # recorded after CUTOFF_YEAR, no PD composer
        m2 = self.meta(file="Maria Callas - Tchaikovsky aria.ogg", date="1954")
        self.assertTrue(src.assoc_check(m2, self.CAL, [self.P, self.CAL]))       # PD composer named in the file
        m3 = self.meta(file="Chaliapin - Ey ukhnem.ogg", licence="Public domain", date="1910")
        # EU rule: an old recording date no longer proves the composition; a traditional work does
        self.assertIsNone(src.assoc_check(m3, self.CH, [self.P, self.CH]))
        self.assertEqual(src.assoc_work_pd(m3, [self.P, self.CH]), (None, "composer not identified"))
        chk = src.assoc_check({**m3, "desc": "Russian folk song"}, self.CH, [self.P, self.CH])
        self.assertEqual(chk["work_pd_basis"], "traditional")
        self.assertIsNone(src.assoc_work_pd({**m3, "desc": "folk song, arr. by A. Nobody"}, [self.P])[0])

    def test_eu_rule_late_words_and_dual_roles(self):
        gershwin = person("George Gershwin", "composer", 1937)
        kreisler = person("Fritz Kreisler", "composer", 1962)
        bach = person("Johann Sebastian Bach", "composer", 1750)
        everyone = [gershwin, kreisler, bach, self.P]
        m = self.meta(licence="Public domain", date="1924")
        ok = lambda f: src.assoc_work_pd({**m, "file": f}, everyone)[0]  # noqa: E731
        self.assertTrue(ok("Gershwin - Rhapsody in Blue (1924).ogg"))
        self.assertIsNone(ok("Gershwin-The Man I Love.ogg"))                  # Ira's words, even as a sax cover
        self.assertIsNone(ok("Al Jolson, George Gershwin, Irving Caesar, Swanee 1920.ogg"))
        self.assertFalse(ok("Kreisler - Liebesleid.ogg"))                     # his own work, died 1962
        self.assertIsNone(ok("Bach Concerto for two violins - Kreisler, Zimbalist (1915).mp3"))  # performer or arranger
        self.assertTrue(ok("Tchaikovsky - Marche Slave.ogg"))
        rs = person("Richard Strauss", "composer", 1949)
        self.assertIsNone(src.assoc_work_pd({**m, "file": "Strauss - Vier letzte Lieder.ogg"}, [rs])[0])
        self.assertTrue(src.assoc_work_pd({**m, "file": "Richard Strauss Don Juan.ogg", "desc": "September 2010"}, [rs])[0])

    def test_death_pin(self):
        block = {"people": {"Mikhail Glinka": {"role": "composer", "died": 2022, "label": "Mikhail Glinka",
                                               "label_ru": "Михаил Сергеевич Глинка", "qid": "Q1", "scenes": [16]}}}
        (g,) = src.people_from_block(block)
        self.assertEqual(g["died"], 1857)
        self.assertTrue(src.person_mentioned(g, "Глинка Ночной смотр (Шаляпин).ogg"))

    def test_unrelated_and_non_music(self):
        self.assertIsNone(src.assoc_check(self.meta(file="Some other composer.ogg"), self.P, [self.P]))
        self.assertIsNone(src.assoc_check(self.meta(file="Ru-Pyotr Ilyich Tchaikovsky.ogg"), self.P, [self.P]))
        self.assertIsNone(src.assoc_check(self.meta(size=100_000), self.P, [self.P]))
        self.assertIsNone(src.assoc_check(self.meta(file="LibriVox - Tchaikovsky Rede.ogg"), self.P, [self.P]))
        self.assertIsNone(src.assoc_check(self.meta(size=src.ASSOC_PICK_MB * 1_000_000 + 1), self.P, [self.P]))

    def test_variety_prefers_distinct_works(self):
        rows = [{"work_key": k, "file": f"{k}-{i}"} for k in ("a", "b", "c") for i in range(3)]
        pick = src.select_variety(rows, 4)
        self.assertEqual([r["work_key"] for r in pick[:3]], ["a", "b", "c"])   # one per work first
        self.assertEqual(len(pick), 4)
        self.assertEqual(len(src.select_variety(rows, 99)), 6)                  # at most two per work

    def test_dup_key(self):
        self.assertEqual(src.dup_key("A  b-C.ogg"), src.dup_key("a b c.OGG"))

    def test_review_marker_and_reject(self):
        import json
        import tempfile
        d = Path(tempfile.mkdtemp())
        row = lambda i, **k: {"id": i, "licence_pass": True, "work_pd": True, "licence": "CC0", "match": "association",  # noqa: E731
                              "file": "Tchaikovsky - Marche Slave.ogg", "desc": "", "artist": "", **k}
        people = {"Pyotr Ilyich Tchaikovsky": {"role": "composer", "died": 1893, "label": "Pyotr Ilyich Tchaikovsky",
                                               "label_ru": "Пётр Ильич Чайковский", "qid": "Q7315", "scenes": [15]}}
        (d / "c.json").write_text(json.dumps({"scenes": {}, "associations": {"people": people, "rows": [
            row("cA"), row("cB"), row("cC"), row("cD", licence="CC BY-NC 4.0"),
            row("cE", file="Billy Murray - Casey Jones (1910).ogg", work_pd_basis="dated 1910")]}}))
        (d / "r.json").write_text(json.dumps({"accept": [], "reject": ["cB"], "auto_association": ["cA", "cB", "cD", "cE"]}))
        old = src.CANDIDATES, src.REVIEW, src.WORK_AUTHORS, src._WORK_AUTHORS
        src.CANDIDATES, src.REVIEW, src.WORK_AUTHORS, src._WORK_AUTHORS = d / "c.json", d / "r.json", d / "none.json", None
        try:
            got = src.accepted_associations()
        finally:
            src.CANDIDATES, src.REVIEW, src.WORK_AUTHORS, src._WORK_AUTHORS = old
        # cB manually rejected, cC never accepted, cD fails the licence re-check, cE was in by date (US test) only
        self.assertEqual([r["id"] for r in got], ["cA"])
        self.assertEqual(got[0]["work_pd_basis"], "composer Pyotr Ilyich Tchaikovsky d.1893")

    def test_title_suffix(self):
        self.assertEqual(src.assoc_title_suffix({"licence": "CC0"}), "ассоциация / association")
        s = src.assoc_title_suffix({"licence": "CC BY-SA 4.0", "artist": "Jane Doe\nsecond line"})
        self.assertIn("association", s)
        self.assertIn("CC BY-SA 4.0: Jane Doe", s)
        self.assertTrue(src.assoc_title_suffix({"licence": "CC BY 3.0", "artist": ""}).endswith("CC BY 3.0 (see credits)"))

    def test_named_seed_is_consistent(self):
        import json
        names = [n for n, _, _ in src.NAMED]
        self.assertEqual(len(names), len(set(names)), "duplicate NAMED entry")
        ids = {s["id"] for s in json.loads(src.SITE_CATALOG.read_text())["scenes"]} if src.SITE_CATALOG.is_file() else None
        for name, role, scenes in src.NAMED:
            self.assertIn(role, ("composer", "performer"), name)
            self.assertTrue(scenes, f"{name}: empty scene list")
            if ids is not None:
                self.assertTrue(set(scenes) <= ids, f"{name}: scene id not in site catalog")
        for want in ("United States Marine Band", "United States Navy Band", "Skidmore College Orchestra",
                     "Czech National Symphony Orchestra", "Advent Chamber Orchestra", "Kimiko Ishizaka", "Paul Pitman",
                     "John Philip Sousa", "Johann Strauss II", "Richard Strauss"):
            self.assertIn(want, names)

    def test_collection_files_need_a_pd_composer_in_the_file(self):
        marine = person("United States Marine Band", "performer", None, "U.S. Marine Band", "The President's Own")
        wagner = person("Richard Wagner", "composer", 1883)
        sousa = person("John Philip Sousa", "composer", 1932)
        everyone = [marine, wagner, sousa]
        m = {"file": "WAGNER Tannhauser March - The President's Own U.S. Marine Band.opus", "size": 3_000_000,
             "licence": "Public domain", "date": "2015", "desc": "", "artist": "U.S. Marine Band"}
        chk = src.assoc_check(m, marine, everyone)
        self.assertTrue(chk and chk["work_pd_basis"].startswith("composer Richard Wagner"))
        self.assertTrue(src.assoc_check({**m, "file": "SOUSA Washington Post - U.S. Marine Band.opus"}, marine, everyone))
        # a living / recent composer, or none named in the file, is not admitted (composition rule unchanged)
        self.assertIsNone(src.assoc_check({**m, "file": "Williams Star Wars - U.S. Marine Band.opus"}, marine, everyone))
        # a non-free licence on a government band file still fails
        self.assertIsNone(src.assoc_check({**m, "licence": "CC BY-NC 4.0"}, marine, everyone))
        # duration window the fetcher applies to association files
        self.assertEqual((src.MIN_TRACK_S, src.MAX_TRACK_S), (40, 1200))

    def test_collection_person_fallback(self):
        m = src.collection_person("United States Marine Band", "performer", [153])
        self.assertIsNone(m["qid"])
        self.assertIsNone(m["died"])
        self.assertEqual(src.search_terms(m), ["United States Marine Band", "U.S. Marine Band"])
        self.assertIsNone(src.collection_person("Some Typo Band", "performer", [1]))   # only listed collections
        for text in ("Radetzky - U.S. Marine Band.opus", "performed by the United States Marine Band",
                     "\"The President's Own\" recording"):
            self.assertTrue(src.person_mentioned(m, text), text)
        self.assertFalse(src.person_mentioned(m, "Marine biology lecture"))
        for name in src.COLLECTIONS:
            self.assertIn(name, [n for n, _, _ in src.NAMED])

    def test_search_terms_start_with_seed_name(self):
        p = {"name": "Kimiko Ishizaka", "terms": ["Kimiko Douglass-Ishizaka", "Кимико Дуглас-Исидзака"]}
        self.assertEqual(src.search_terms(p)[0], "Kimiko Ishizaka")
        self.assertEqual(len(src.search_terms(p)), 3)
        self.assertEqual(src.search_terms({"name": "Maria Callas", "terms": ["Maria Callas"]}), ["Maria Callas"])

    def test_backoff_honours_retry_after(self):
        class E(Exception):
            code = 429
            headers = {"Retry-After": "45"}
        self.assertEqual(src.backoff(E(), 0), 45)
        self.assertLessEqual(src.backoff(E(), 9), 300)


class RetryAfter(unittest.TestCase):
    url = "https://example.invalid/item"
    now = 1735689600  # 2025-01-01 00:00:00 UTC

    def test_api_and_download_wait_for_http_date(self):
        headers = {"Retry-After": "Wed, 01 Jan 2025 00:02:30 GMT"}
        replies = [
            HTTPError(self.url, 429, "Busy", headers, None), BytesIO(b'{"ok": true}'),
            HTTPError(self.url, 503, "Busy", headers, None), BytesIO(b"audio"),
        ]
        with (
            patch.object(src.urllib.request, "urlopen", side_effect=replies),
            patch.object(src.time, "time", return_value=self.now),
            patch.object(src.time, "sleep") as sleep,
        ):
            self.assertEqual(src.get(self.url), {"ok": True})
            self.assertEqual(src.download(self.url), b"audio")
        self.assertEqual(sleep.call_args_list, [call(150), call(src.PACE), call(150)])

    def test_retry_after_bounds_and_fallback(self):
        for value, expected in [
            ("NaN", 20), ("inf", 20), ("soon", 20), ("2", 20),
            ("Wed Jan  1 00:02:30 2025", 150),
            ("Tue, 31 Dec 2024 23:59:00 GMT", 20),
            ("Wed, 01 Jan 2025 01:00:00 GMT", 300),
        ]:
            with self.subTest(value=value), patch.object(src.time, "time", return_value=self.now):
                err = HTTPError(self.url, 429, "Busy", {"Retry-After": value}, None)
                self.assertEqual(src.backoff(err, 1), expected)


class FetchRevisions(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        direct = {"id": "a", "file": "a.ogg", "url": "https://example.invalid/a", "match": "wikidata-p51"}
        related = {"id": "b", "file": "b.ogg", "url": "https://example.invalid/b", "match": "association",
                   "sources": [{"name": "Composer", "scenes": [1]}]}
        self.enterContext(patch.multiple(
            src, RADIO=root, LIBRARY=root / "library", FETCHED=root / "fetched.json",
            SITE_CATALOG=root / "site.json", SHELLAC78=root / "none.json", _AUDIO={},
            accepted=lambda: {"1": direct}, accepted_associations=lambda: [related],
            ffprobe_dur=lambda _: 90, radio_station=lambda *_: {},
        ))
        self.enterContext(patch.object(src.time, "sleep"))
        src.SITE_CATALOG.write_text(json.dumps({"scenes": [{"id": 1}], "playlists": []}))
        direct["sha1"] = related["sha1"] = hashlib.sha1(b"old").hexdigest()
        with patch.object(src, "download", return_value=b"old"):
            src.main(["fetch"])
        direct["sha1"] = related["sha1"] = hashlib.sha1(b"new").hexdigest()
        self.stage = root / "stage"

    def catalog(self):
        src.main(["catalog", "--stage", str(self.stage)])
        return json.loads((self.stage / "catalog.json").read_text())["videos"]

    def test_same_filenames_new_revision_fetches_once(self):
        with patch.object(src, "download", return_value=b"new") as download:
            src.main(["fetch"])
            src.main(["fetch"])
        self.assertEqual(download.call_count, 2)
        self.assertEqual(set(self.catalog()), {"a", "b"})
        for cid, entry in json.loads(src.FETCHED.read_text()).items():
            self.assertEqual((src.RADIO / entry["path"]).read_bytes(), b"new", cid)
            self.assertEqual(entry["sha1"], hashlib.sha1(b"new").hexdigest())

    def test_failed_refresh_keeps_old_files_and_excludes_them_from_new_credits(self):
        previous = src.FETCHED.read_bytes()
        with patch.object(src, "download", side_effect=[None, b"wrong"]):
            src.main(["fetch"])
        self.assertEqual(src.FETCHED.read_bytes(), previous)
        for name in ("a.ogg", "b.ogg"):
            self.assertEqual((src.LIBRARY / name).read_bytes(), b"old")
        self.assertEqual(self.catalog(), {})
        self.assertEqual(json.loads((self.stage / "radio-credits.json").read_text())["credits"], [])

    def test_refused_replacement_preserves_previous_file_and_cleans_staging(self):
        previous = src.FETCHED.read_bytes()
        with (
            patch.object(src, "download", return_value=b"new"),
            patch.object(Path, "replace", side_effect=OSError("cannot publish")),
            self.assertRaisesRegex(OSError, "cannot publish"),
        ):
            src.main(["fetch"])
        self.assertEqual(src.FETCHED.read_bytes(), previous)
        self.assertEqual({p.name: p.read_bytes() for p in src.LIBRARY.iterdir()}, {"a.ogg": b"old", "b.ogg": b"old"})

    def test_catalog_waits_for_current_analysis_after_same_size_refresh(self):
        with patch.object(src, "download", return_value=b"new"):
            src.main(["fetch"])
        path = src.LIBRARY / "a.ogg"
        st = path.stat()
        analysis = {"ok": True, "size": st.st_size, "mtime": st.st_mtime_ns - 1, "cue_in": 5, "cue_out": 84,
                    "I": -18, "TP": -2, "layout": "mono"}
        src._AUDIO["library/a.ogg"] = analysis
        stale = self.catalog()["a"]
        self.assertEqual(stale["dur"], 90)
        self.assertNotIn("lufs", stale)
        self.assertNotIn("cue_in", stale)

        analysis["mtime"] = st.st_mtime_ns
        measured = self.catalog()["a"]
        self.assertEqual((measured["dur"], measured["lufs"], measured["cue_in"]), (79, -18, 5))
        entry = json.loads(src.FETCHED.read_text())["a"]
        path.write_bytes(b"longer")
        analysis["mtime"] = path.stat().st_mtime_ns
        self.assertEqual(src.timing(entry), {"dur": 90})
        path.unlink()
        self.assertEqual(src.timing(entry), {"dur": 90})
        # Archival sides are measured on the host, outside this local library.
        src._AUDIO["host/side.mp3"] = analysis
        self.assertEqual(src.timing({"path": "host/side.mp3", "dur": 90})["dur"], 79)


class StationOverlay(unittest.TestCase):
    """`catalog` rebuilds radio/station.json; radio-only settings must come back from station.overlay.json."""

    def setUp(self):
        import json, tempfile
        self.json = json
        self.tmp = Path(tempfile.mkdtemp())
        self.rot = self.tmp / "rot.json"
        self.rot.write_text(json.dumps({"station": "x", "rules": {"max_track_s": 1200}, "programs": {
            "big": {"pools": ["A"], "wide": {"share": "auto", "pools": ["*"]}},
            "thin": {"pools": ["B"], "wide": {"share": "auto", "pools": ["*"]}}}}))
        self.over = self.tmp / "over.json"
        self.saved = src.ROT_STATION, src.RADIO_OVERLAY
        src.ROT_STATION, src.RADIO_OVERLAY = self.rot, self.over
        self.playlists = [{"key": "A", "ids": ["a"]}, {"key": "B", "ids": ["b"]}]
        self.audio = {"a": {"dur": src.MIN_POOL_S}, "b": {"dur": 60}}

    def tearDown(self):
        src.ROT_STATION, src.RADIO_OVERLAY = self.saved

    def test_no_overlay_is_previous_behaviour(self):
        st = src.radio_station(self.playlists, self.audio)
        self.assertEqual(st["station"], "x-radio")
        self.assertEqual(st["programs"]["big"]["pools"], ["A"])
        self.assertEqual(st["programs"]["thin"]["pools"], ["*"])

    def test_overlay_survives_rebuild(self):
        self.over.write_text(self.json.dumps({
            "xfade": {"music_music": 1.5, "curve": "qsin"}, "dsp": {"target_lufs": -17.0},
            "programs": {"big": {"max_track_s": 600, "wide": {"share": 0.4}}, "thin": {"wide": {"share": 0.4}}}}))
        st = src.radio_station(self.playlists, self.audio)
        self.assertEqual(st["xfade"]["music_music"], 1.5)
        self.assertEqual(st["dsp"], {"target_lufs": -17.0})
        self.assertEqual(st["programs"]["big"]["max_track_s"], 600)
        self.assertEqual(st["programs"]["big"]["wide"], {"share": 0.4, "pools": ["*"]})
        self.assertEqual(st["programs"]["thin"]["pools"], ["*"])   # widening still runs before the overlay
        self.assertNotIn("wide", st["programs"]["thin"])           # wide over a "*" core is empty: dropped
        self.assertEqual(st["rules"], {"max_track_s": 1200})

    def test_null_deletes_and_wide_returns_when_pool_grows(self):
        self.over.write_text(self.json.dumps({"programs": {"big": {"wide": None}, "thin": {"wide": {"share": 0.4}}}}))
        self.assertNotIn("wide", src.radio_station(self.playlists, self.audio)["programs"]["big"])
        self.audio["b"]["dur"] = src.MIN_POOL_S        # the thin program's own pool grows: no widening any more
        thin = src.radio_station(self.playlists, self.audio)["programs"]["thin"]
        self.assertEqual(thin["pools"], ["B"])
        self.assertEqual(thin["wide"], {"share": 0.4, "pools": ["*"]})

    def test_unknown_program_fails_loudly(self):
        self.over.write_text(self.json.dumps({"programs": {"gone": {"max_track_s": 600}}}))
        with self.assertRaises(SystemExit):
            src.radio_station(self.playlists, self.audio)

    def test_repo_overlay_reproduces_station(self):
        """The committed overlay + current catalog rebuild the committed radio/station.json byte for byte."""
        src.ROT_STATION, src.RADIO_OVERLAY = self.saved
        cat_path = src.DATA / "catalog.json"
        if not (cat_path.is_file() and src.RADIO_OVERLAY.is_file()):
            self.skipTest("no local catalog or overlay")
        cat = self.json.loads(cat_path.read_text())
        st = src.radio_station(cat["playlists"], cat["videos"])
        self.assertEqual(self.json.dumps(st, ensure_ascii=False, indent=1) + "\n",
                         (src.RADIO / "station.json").read_text())


class CuratedIntakeAndRightsQueue(unittest.TestCase):
    def test_vyaltseva_admitted_world_and_vertinsky_queued_only(self):
        import json
        cat_p = src.DATA / "catalog.json"
        rq_p = src.DATA / "rights-queue.json"
        if not (cat_p.is_file() and rq_p.is_file()):
            self.skipTest("no local catalog or rights-queue")
        cat = json.loads(cat_p.read_text())["videos"]
        # 1. Vyaltseva «В лунном сиянии» (1912, HMV 2-23637 / EK-13, matrix 16320b) is in both streams ('world') & declicked
        v = cat.get("g0317ac796e")
        self.assertIsNotNone(v, "Vyaltseva g0317ac796e missing from catalog.json")
        self.assertTrue(v["playable"])
        self.assertEqual(v["rights_scope"], "world")
        self.assertEqual(v["program"], "nep")
        self.assertIn("2-23637", v["catalog_no"])
        self.assertIn("78rpm Opera Collection", v.get("source", ""))
        self.assertTrue((src.RADIO / "restored/files/g0317ac796e.flac").is_file())

        # 2. Vertinsky is NOT in active catalog; both songs sit in dated rights-queue.json (2028 EU, 2033 World)
        for vid, row in cat.items():
            blob = f"{row.get('artist','')} {row.get('title','')} {row.get('writers','')}".lower()
            self.assertNotIn("вертинск", blob, f"Vertinsky leaked into catalog: {vid}")
            self.assertNotIn("vertinsk", blob, f"Vertinsky leaked into catalog: {vid}")
        rq = json.loads(rq_p.read_text())
        titles = {it["title"]: it for it in rq["items"]}
        self.assertIn("В бананово-лимонном Сингапуре", titles)
        self.assertIn("Танго «Магнолия»", titles)
        for it in titles.values():
            self.assertFalse(it["admitted"])
            self.assertEqual(it["eu_stream_eligible_from"], "2028-01-01")
            self.assertEqual(it["world_stream_eligible_from"], "2033-01-01")


if __name__ == "__main__":
    unittest.main()
