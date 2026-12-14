"""Offline cross-layer and actual TV producer checks. All network calls are replaced."""
import collections
import importlib.util
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import patch

from app.deploy import icecast_entry
from app.mixer import mcp_server
from app.radio import aircheck
from ops.streams import check

ROOT = Path(__file__).resolve().parents[2]
NGINX = (ROOT / "app/deploy/nginx.conf").read_text()
MASTER = """#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="tone",NAME="Clean",DEFAULT=YES,URI="today/clean.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="tone",NAME="AM 1926",DEFAULT=NO,URI="today/am.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=200000,AUDIO="tone"
today/video.m3u8
"""


def load_tv(directory):
    path = ROOT / "app/tv/vps2/bin/tv-playout.py"
    spec = importlib.util.spec_from_file_location("tv_playout", path)
    tv = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tv)
    tv.RUN = tv.HLS_DIR = tv.SEG = str(directory)
    tv.PLAYLIST = str(directory / "playlist.json")
    return tv


def encode(*args):
    return subprocess.run(["ffmpeg", "-v", "error", "-nostdin", *args],
                          check=True, stdout=subprocess.PIPE, timeout=20).stdout


class DeliveryContracts(unittest.TestCase):
    def test_geo_aliases_agree_with_nowplaying_and_all_explicit_mounts(self):
        match = re.search(r'map \$http_cf_ipcountry \$np_region \{([^}]+)\}', NGINX)
        self.assertIn('default "world";', match[1])
        countries = re.search(r'\(([A-Z|]+)\)\$ "eu"', match[1])[1].split("|")
        self.assertEqual(set(countries), icecast_entry.EU_COUNTRIES)
        routes = (ROOT / "app/deploy/patefona.caddy").read_text()
        mounts = re.search(r"@stream path ([^\n]+)", routes)[1].split()
        self.assertCountEqual([check.SITE + path for path in mounts], check.RADIO)
        underlying = {s[1] for s in aircheck.STREAMS}
        self.assertEqual(underlying, set(mounts) - {"/radio.mp3", "/radio-warm.mp3"})
        for country in [*countries, "US", "ES", ""]:
            region = "eu" if country in countries else "world"
            for mount in mounts:
                request = f"GET {mount}?sample=1 HTTP/1.1\r\nCF-IPCountry: {country.lower()}".encode()
                actual, vary, _ = icecast_entry.rewrite_http_request(request)
                expected = mount if mount in underlying else mount.replace("/radio", "/radio-" + region)
                self.assertEqual(actual.split()[1], (expected + "?sample=1").encode())
                self.assertEqual(vary, mount not in underlying)

    def test_combined_playlist_preserves_all_eight_addresses_once(self):
        body = re.search(r'location = /patefona-streams\.m3u \{[^}]*return 200 "([^"]+)";', NGINX)[1]
        with patch.object(check, "fetch", return_value=body.replace("\\n", "\n").encode()):
            check.combined()
        with patch.object(check, "fetch", return_value=(body.replace("\\n", "\n") + check.VIDEO).encode()):
            self.assertRaises(check.Invalid, check.combined)

    def test_advertised_playlists_cover_the_same_feeds_as_the_receiver(self):
        def rpc(method, **params):
            request = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
            status, reply = mcp_server.handle_mcp_post(json.dumps(request).encode(), fetcher=self.fail)
            self.assertEqual(status, 200)
            return reply["result"]

        site = ROOT / "app/site"
        card = json.loads((site / ".well-known/mcp.json").read_bytes())
        combined = card["_meta"]["com.patefona/streamsM3u"]
        self.assertEqual(combined, check.TV + "patefona-streams.m3u")
        self.assertIn(combined, (site / "llms.txt").read_text())
        self.assertIn(combined, rpc("resources/read", uri="patefona://skill")["contents"][0]["text"])
        listing = rpc("tools/call", name="list_streams", arguments={})["structuredContent"]
        self.assertEqual(listing["combinedPlaylistM3u"], combined)
        streams = {s["key"]: s for s in listing["streams"]}
        self.assertEqual(streams["all_m3u"]["url"], combined)
        for key in ("warm", "clean", "world_pd", "all_m3u"):
            self.assertEqual(streams[key]["m3u"], combined)
        direct = [s[field] for s in listing["streams"] if s["key"] != "all_m3u"
                  for field in ("url", "url_warm", "url_clean") if field in s]
        self.assertCountEqual(direct, check.PLAYLIST)

        with tempfile.TemporaryDirectory() as tmp:
            load_tv(Path(tmp)).write_m3u_files()
            tv = (Path(tmp) / "patefona-streams.m3u").read_text()
        embedded = rpc("resources/read", uri="patefona://streams.m3u")["contents"][0]
        self.assertEqual(embedded["mimeType"], "audio/x-mpegurl")
        for source, body in ((combined, tv), (embedded["uri"], embedded["text"])):
            with self.subTest(source=source):
                lines = body.splitlines()
                self.assertEqual(lines[0], "#EXTM3U")
                captions, urls = lines[1::2], lines[2::2]
                self.assertCountEqual(urls, check.PLAYLIST)
                for caption, url in zip(captions, urls, strict=True):
                    self.assertTrue(caption.startswith("#EXTINF:-1,"))
                    if url.endswith(".mp3"):
                        self.assertIn("Valve" if "-warm." in url else "Clean", caption)
                        if "-world" in url:
                            self.assertIn("World", caption)
                        if "-kids" in url:
                            self.assertIn("Music Box 0+", caption)
                    else:
                        self.assertIn("Video" if url == check.VIDEO else "Audio", caption)

    def test_tv_playlist_order_resume_and_exact_boundary(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            tv = load_tv(root)
            tv.LIST_SECONDS = 6
            (root / "playlist.json").write_text(json.dumps({"items": [{"id": n} for n in ("a", "absent", "b")]}))
            (root / "hls.resume.json").write_text('{"id":"b"}')
            for name in ("a", "b"):
                (root / f"{name}.mp4").touch()
                (root / f"{name}.json").write_text('{"duration": 2.5}')
            output = tv.Output("hls")
            output.build_list()
            self.assertEqual([item[0] for item in output.seq], ["b", "a", "b"])
            self.assertEqual(output.next_resume, "a")
            output.started = 100
            with patch.object(tv.time, "time", side_effect=[102.499, 102.5]):
                self.assertEqual(output.position()[1][0], "b")
                self.assertEqual(output.position()[1][0], "a")

    def test_real_tv_producer_builds_receiver_decodable_video_and_audio_playlists(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            tv = load_tv(root)
            tv.LIST_SECONDS = 15
            fixture = ROOT / "e2e/media/fullscreen.mpegts"
            encode("-i", str(fixture), "-c", "copy", str(root / "demo.mp4"))
            (root / "demo.json").write_text('{"duration":16}')
            (root / "playlist.json").write_text('{"items":[{"id":"demo"}]}')
            output = tv.Output("hls")
            command = output.command(output.build_list())
            command.remove("-re")  # run the same muxer without wall-clock pacing
            subprocess.run(command, check=True, capture_output=True, timeout=20)
            for name in ("live", "audio"):
                body = (root / f"{name}.m3u8").read_text()
                segments = [root / row for row in body.splitlines() if row and not row.startswith("#")]
                self.assertGreaterEqual(len(segments), 3)
                data = segments[1].read_bytes()
                self.assertIn("PCM", check.audio(data))
                if name == "live":
                    self.assertIn("frames", check.video(data))
                else:
                    self.assertRaises(check.Invalid, check.video, data)
            tv.write_m3u_files()
            self.assertIn(check.VIDEO, (root / "patefona-tv.m3u").read_text().splitlines())
            self.assertIn(check.AUDIO, (root / "patefona-tv-audio.m3u").read_text().splitlines())


class ReceiverEvidence(unittest.TestCase):
    def test_read_caps_and_tv_cross_origin_headers(self):
        with patch.object(check.urllib.request, "build_opener") as build:
            opener = build.return_value
            response = opener.open.return_value.__enter__.return_value
            response.status = 200
            response.headers.get_content_type.return_value = "audio/mpeg"
            response.read1.return_value = b"abcd"
            self.assertEqual(check.fetch(check.RADIO[0], 4, radio=True), b"abcd")
            response.read1.assert_called_once_with(4)
            response.headers.get.return_value = check.SITE
            self.assertRaises(check.Unknown, check.fetch, check.AUDIO, 3)
            request = opener.open.call_args.args[0]
            self.assertEqual(request.get_header("Origin"), check.SITE)
            response.headers.get.return_value = "https://example.org"
            self.assertRaises(check.Invalid, check.fetch, check.AUDIO, 4)

    def test_alternate_audio_requires_unique_related_nonaliased_tracks(self):
        tracks = check.master_tracks(check.AM, MASTER)
        self.assertEqual(tracks["AM 1926"], check.SITE + "/tv/am/today/am.m3u8")
        for malformed in (
            MASTER.replace("AM 1926", "Clean"),
            MASTER.replace('GROUP-ID="tone"', 'GROUP-ID="other"', 1),
            MASTER.replace('AUDIO="tone"', 'AUDIO="unrelated"'),
            MASTER.replace("today/am.m3u8", "today/clean.m3u8"),
            MASTER.replace("today/am.m3u8", "https://example.org/x.m3u8"),
        ):
            with self.subTest(value=malformed):
                self.assertRaises(check.Invalid, check.master_tracks, check.AM, malformed)

    def test_hls_detects_stalled_playlist_despite_decodable_last_segment(self):
        raw = (ROOT / "e2e/media/fullscreen.mpegts").read_bytes()
        body = b"#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:10\n#EXTINF:4,\n10.ts\n"
        next_body = body.replace(b":10", b":11").replace(b"10.ts", b"11.ts")
        for second, expected in [(body, "FAIL"), (next_body, "PASS")]:
            with patch.object(check, "fetch", side_effect=[body, raw, second]), patch.object(check.time, "sleep"):
                status, detail = check.observe(lambda: check.hls(check.VIDEO))
                self.assertEqual(status, expected, detail)
                self.assertIn("playlist", detail)

    def test_pcm_signal_and_short_silence_are_distinct_from_failed_decode(self):
        for sound, expected in [("sine=frequency=440", "PASS"), ("anullsrc", "UNKNOWN")]:
            sample = encode("-f", "lavfi", "-i", sound, "-t", "1", "-f", "mp3", "pipe:1")
            result, note = check.observe(lambda: check.audio(sample, mp3=True))
            self.assertEqual(result, expected, note)
        self.assertEqual(check.observe(lambda: check.audio(b"<html>OK</html>", mp3=True))[0], "FAIL")

    def test_inconclusive_network_observation_is_not_success(self):
        for code, expected in [(403, "UNKNOWN"), (429, "UNKNOWN"), (404, "FAIL"), (503, "FAIL")]:
            with patch.object(check, "fetch", side_effect=urllib.error.HTTPError(check.AUDIO, code, "", {}, None)):
                self.assertEqual(check.observe(lambda: check.hls(check.AUDIO))[0], expected)

    def test_offline_full_matrix_continues_after_one_refused_and_one_broken_mount(self):
        calls = collections.Counter()
        mp3 = encode("-f", "lavfi", "-i", "sine=frequency=440", "-t", "1", "-f", "mp3", "pipe:1")
        av = (ROOT / "e2e/media/fullscreen.mpegts").read_bytes()
        alt = (ROOT / "e2e/media/tv-am-tone.mpegts").read_bytes()

        def fake_fetch(url, limit, *, radio=False):
            calls[url] += 1
            if url == check.COMBINED:
                return ("#EXTM3U\n" + "\n".join(check.PLAYLIST)).encode()
            if url == check.RADIO[0]:
                raise TimeoutError()
            if url == check.RADIO[1]:
                return b"no stream"
            if url in check.RADIO:
                self.assertTrue(radio)
                return mp3
            if url == check.AM:
                return MASTER.encode()
            if url.endswith(".m3u8"):
                return (f"#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:{calls[url]}\n"
                        f"#EXTINF:4,\n{url.removesuffix('.m3u8')}-{calls[url]}.ts\n").encode()
            self.assertTrue(url.endswith(".ts"))
            return alt if "/am-" in url or "/audio-" in url else av

        with tempfile.TemporaryDirectory() as tmp:
            summary = Path(tmp) / "summary.md"
            with (patch.object(check, "fetch", side_effect=fake_fetch), patch.object(check.time, "sleep"),
                  patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": str(summary)}),
                  patch.object(sys, "argv", ["check.py", "--live"]), patch.object(sys, "stdout", io.StringIO())):
                self.assertEqual(check.main(), 1)
            notes = summary.read_text()
            self.assertEqual(notes.count(" | PASS | "), 10)
            self.assertEqual(notes.count(" | UNKNOWN | "), 1)
            self.assertEqual(notes.count(" | FAIL | "), 1)
            self.assertIn("AM 1926", notes)
            self.assertEqual([calls[url] for url in check.RADIO], [1] * 8)
            for url in check.master_tracks(check.AM, MASTER).values():
                self.assertEqual(calls[url], 2)


if __name__ == "__main__":
    unittest.main()
