"""Metadata contracts: catalogue text, UTF-8 updates, and optional real Icecast wire checks.

Unit checks need only Python. Wire checks run when icecast2 and ffmpeg are installed;
use an isolated container with no external network and no production mounts.
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import time
import unittest
from unittest.mock import Mock, patch
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

APP = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("metadata_playout", APP / "radio/playout.py")
playout = importlib.util.module_from_spec(spec)
spec.loader.exec_module(playout)

LONG_RECORDING = (
    "Robert Schumann - Concerto for Piano and Orchestra in A minor, op. 54 - "
    "2. Intermezzo. Andantino grazioso – attacca "
    "(Sviatoslav Richter, Witold Rowicki, Warsaw National Philharmonic Orchestra, 1959)"
)
LONG_BOOK = "«Страна Чудес без тормозов…» (1985), «Хроники Заводной Птицы»"
ASSOCIATION = "ассоциация / association"


def fixture(name: str, book: str | None = None, **recording: object) -> tuple[dict, dict]:
    video = {"title": name + ".ogg", **recording}
    scenes = [{"id": 1, "vid": "fixture", "book": book}] if book is not None else []
    return {"k": "music", "ref": "fixture"}, {"videos": {"fixture": video}, "scenes": scenes}


def cases() -> list[tuple[str, dict, dict, str]]:
    rows = []
    for label, name, book, extra in [
        ("ascii", "Artist - A Song", "A Book", {}),
        ("cyrillic", "Достойно есть", "«Двенадцать стульев»", {}),
        ("mixed", "Bohm - Тихая песня", "«Волшебная гора» / The Magic Mountain", {}),
        ("quotes", 'O\'Brien - "Song"; Part II & encore + 100%', '«Книга; "вторая"»', {}),
        ("no_book", "Fluttering Dove (1922)", None, {}),
        ("long_book", LONG_RECORDING, LONG_BOOK, {"association": True, "title_suffix": ASSOCIATION}),
    ]:
        item, catalog = fixture(name, book, **extra)
        expected = name + (f" · {book}" if book else "")
        if extra.get("association"):
            expected += " · " + str(extra["title_suffix"])
        rows.append((label, item, catalog, expected))
    return rows


class MetadataTitle(unittest.TestCase):
    def test_text_and_known_book_are_preserved(self):
        for label, item, catalog, expected in cases():
            with self.subTest(label=label):
                self.assertEqual(playout.title_of(item, catalog), expected)

    def test_no_book_is_invented_for_an_unlinked_recording(self):
        item, catalog = fixture("A recording")
        catalog["scenes"].append({"vid": "unrelated", "book": "Do not borrow this"})
        self.assertEqual(playout.title_of(item, catalog), "A recording")

    def test_existing_author_fallback_is_preserved(self):
        item, catalog = fixture("A recording", "")
        catalog["scenes"][0]["author"] = "An author"
        self.assertEqual(playout.title_of(item, catalog), "A recording · An author")

    def test_long_recording_keeps_book_and_attribution(self):
        suffix = "association · CC BY 4.0: Example performer"
        item, catalog = fixture("N" * 1200, "The Known Book", association=True, title_suffix=suffix)
        actual = playout.title_of(item, catalog)
        self.assertTrue(actual.endswith(" · The Known Book · " + suffix))
        self.assertLessEqual(len(actual), 1000)
        self.assertTrue(actual.startswith("N"))

    def test_four_byte_characters_fit_an_icy_frame(self):
        item, catalog = fixture("\U0001f3b5" * 1200, "«Книга»")
        actual = playout.title_of(item, catalog)
        self.assertTrue(actual.endswith(" · «Книга»"))
        wire = f"StreamTitle='{actual}';".encode("utf-8")
        self.assertLessEqual(len(wire), 4080)
        self.assertEqual(wire.decode("utf-8"), f"StreamTitle='{actual}';")

    def test_overlong_suffix_stays_within_the_wire_budget(self):
        item, catalog = fixture("Recording", "\U0001f4d6" * 1500, association=True)
        self.assertLessEqual(len(f"StreamTitle='{playout.title_of(item, catalog)}';".encode()), 4080)

    def test_existing_kids_display_and_non_music_labels_are_preserved(self):
        item, catalog = fixture("Source filename", "Book", kids_display="Music Box · Колыбельная")
        self.assertEqual(playout.title_of(item, catalog), "Music Box · Колыбельная")
        self.assertEqual(playout.title_of({"k": "jingle"}, {"videos": {}, "scenes": []}), "Patefona")
        self.assertEqual(
            playout.title_of({"k": "jingle"}, {"videos": {}, "scenes": [], "station_mode": "kids"}),
            "Patefona · Music Box 0+",
        )

    def test_metadata_request_round_trips_utf8_and_delimiters_on_each_mount(self):
        # Deliberately public test credential; no production secret is loaded.
        config = {"host": "127.0.0.1", "port": 8000, "source_password": "fixture-only",
                  "mounts": ["/fixture.mp3", "/fixture-warm.mp3"]}
        for label, item, catalog, expected in cases():
            with self.subTest(label=label), patch.object(playout.urllib.request, "urlopen",
                                                       return_value=Mock()) as opened:
                playout._push(config, expected, playout._META_GEN[0])
                self.assertEqual(opened.call_count, 2)
                for mount, call in zip(config["mounts"], opened.call_args_list):
                    request = call.args[0]
                    query = urllib.parse.parse_qs(urllib.parse.urlsplit(request.full_url).query,
                                                 encoding="utf-8", errors="strict")
                    self.assertEqual(query, {"mount": [mount], "mode": ["updinfo"],
                                             "song": [expected], "charset": ["UTF-8"]})

    def test_nowplaying_json_has_the_same_full_title(self):
        item, catalog = fixture(LONG_RECORDING, LONG_BOOK, association=True, title_suffix=ASSOCIATION)
        expected = LONG_RECORDING + " · " + LONG_BOOK + " · " + ASSOCIATION
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "nowplaying.json"
            with patch.object(playout, "NOWPLAYING", path):
                playout.write_nowplaying({"title": playout.title_of(item, catalog)})
            raw = path.read_bytes()
            self.assertIn(LONG_BOOK.encode("utf-8"), raw)
            self.assertEqual(json.loads(raw)["title"], expected)


@unittest.skipUnless(shutil.which("icecast2") and shutil.which("ffmpeg"), "Icecast and FFmpeg needed")
class MetadataWire(unittest.TestCase):
    """Real FFmpeg -> isolated Icecast -> ICY bytes; never connects to the public station."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix="patefona-metadata-")
        cls.addClassCleanup(cls.tmp.cleanup)
        root = Path(cls.tmp.name)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        cls.config = {"host": "127.0.0.1", "port": port, "mount": "/fixture.mp3",
                      "source_password": "fixture-only"}
        tree = ET.fromstring((APP / "radio/icecast.xml.template").read_text())
        tree.remove(tree.find("directory"))  # no YP publication from this fixture
        for node in tree.findall("./mount/public"):
            node.text = "0"
        for node in tree.findall("./mount"):
            ET.SubElement(node, "mp3-metadata-interval").text = "4096"
        replacements = {"SOURCE_PW": "fixture-only", "ADMIN_PW": "fixture-admin-only",
                        "RELAY_PW": "fixture-relay-only", "PORT": str(port), "MOUNT": "/fixture.mp3",
                        "LOGDIR": str(root), "WEBROOT": "/usr/share/icecast2/web",
                        "ADMINROOT": "/usr/share/icecast2/admin"}
        tree.find("./paths/basedir").text = str(root)
        xml = ET.tostring(tree, encoding="unicode")
        for key, value in replacements.items():
            xml = xml.replace("{{" + key + "}}", value)
        conf = root / "icecast.xml"
        conf.write_text(xml)
        cls.icecast = subprocess.Popen(["icecast2", "-c", str(conf)], stdout=subprocess.DEVNULL,
                                       stderr=subprocess.DEVNULL)
        cls.addClassCleanup(cls.stop_process, cls.icecast)
        deadline = time.monotonic() + 5
        while True:
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                    break
            except OSError:
                if time.monotonic() >= deadline:
                    raise RuntimeError("Isolated Icecast did not start")
                time.sleep(0.05)
        cls.encoder = subprocess.Popen(
            ["ffmpeg", "-v", "error", "-nostdin", "-re", "-f", "lavfi", "-i",
             "sine=frequency=440:sample_rate=44100", "-t", "90", "-ac", "2",
             *playout.mp3_out(cls.config, "/fixture.mp3", "Metadata fixture", public=False)],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        cls.addClassCleanup(cls.stop_process, cls.encoder)
        cls.base_url = f"http://127.0.0.1:{port}"
        deadline = time.monotonic() + 5
        while True:
            try:
                with urllib.request.urlopen(cls.base_url + "/fixture.mp3", timeout=0.5):
                    break
            except OSError:
                if time.monotonic() >= deadline:
                    raise RuntimeError("Isolated fixture encoder did not connect")
                time.sleep(0.05)

    @staticmethod
    def stop_process(process):
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=3)

    def test_catalogue_to_real_icy_stream(self):
        report = []
        for label, item, catalog, expected in cases():
            with self.subTest(label=label):
                generated = playout.title_of(item, catalog)
                playout._push(self.config, generated, playout._META_GEN[0])
                request = urllib.request.Request(self.base_url + "/fixture.mp3",
                                                 headers={"Icy-MetaData": "1"})
                with urllib.request.urlopen(request, timeout=3) as response:
                    interval = int(response.headers["icy-metaint"])
                    raw = b""
                    # New listeners may receive the old title in Icecast's audio burst.
                    # Drain it until this update arrives; compare content only after that.
                    deadline = time.monotonic() + 8
                    wire = ""
                    submitted = f"StreamTitle='{generated}';"
                    for _ in range(128):
                        self.assertEqual(len(response.read(interval)), interval)
                        size = response.read(1)
                        self.assertEqual(len(size), 1)
                        block = response.read(size[0] * 16)
                        self.assertEqual(len(block), size[0] * 16)
                        if block:
                            raw = block.rstrip(b"\0")
                            wire = raw.decode("utf-8", errors="strict")
                        if wire == submitted or time.monotonic() >= deadline:
                            break
                    row = {"case": label, "generated": generated, "expected": expected,
                           "wire": wire, "hex": raw.hex(), "sha256": hashlib.sha256(raw).hexdigest(),
                           "content_type": response.headers.get("Content-Type"),
                           "icy_metaint": interval, "utf8_valid": True}
                    report.append(row)
                    self.assertEqual(wire, submitted, "current update did not arrive")
                    self.assertEqual(wire, f"StreamTitle='{expected}';")
                    self.assertEqual(response.headers.get("Content-Type"), "audio/mpeg")
        output = os.environ.get("PATEFONA_METADATA_REPORT")
        if output:
            Path(output).write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    unittest.main()
