"""Unit and HTTP integration tests for Patefona stateless MCP server (`mcp_server.py` + `server.py`)."""
import http.client
import json
import threading
import unittest
from pathlib import Path

import mcp_server
import server


def fake_fetcher(url: str, timeout: float = 2.5):
    if url == "https://patefona.com/nowplaying-eu.json":
        return {"title": "Sadko: Song of the Indian Guest · «Двенадцать стульев»", "scope": "eu"}
    if "tv/now.json" in url:
        return {"id": "t1-moon-1902", "title": "La Danza / Le Voyage dans la Lune (1902)", "duration": 259.2}
    return None


class TestVerificationGuide(unittest.TestCase):
    """The verifier's tools take content (`receipt`, `entries`), not URLs; the example must be a sendable request."""

    def test_mcp_verify_calls_are_sendable_jsonrpc_requests(self):
        g = mcp_server._build_verification_guide(
            "https://patefona.com/data/schedule/receipts/eu/2026-12-01.receipt.json",
            "ab" * 32,
            "https://patefona.com/.well-known/bernstein-keys.json",
            "patefona-ed25519-20261201",
        )
        expected_args = {"mcpVerifyReceiptCall": ("verify_receipt", {"receipt"}), "mcpVerifyChainCall": ("verify_chain", {"entries", "kind"})}
        for key, (tool, args) in expected_args.items():
            call = g[key]
            self.assertEqual(call["endpoint"], "https://mcp.bernstein.run/mcp")
            self.assertEqual(call["headers"], {
                "Content-Type": "application/json",
                "Accept": "application/json, text/event-stream",
            })
            req = call["request"]
            self.assertEqual(set(req), {"jsonrpc", "id", "method", "params"})  # no transport fields in the body
            self.assertEqual(req["jsonrpc"], "2.0")
            self.assertIsInstance(req["id"], int)  # without an id it is a notification: no verdict comes back
            self.assertEqual(req["method"], "tools/call")
            self.assertEqual(req["params"]["name"], tool)
            self.assertEqual(set(req["params"]["arguments"]), args)
            self.assertTrue(set(call["fill"]) <= args)
            json.dumps(call)
        self.assertNotIn("receipt_url", json.dumps([g["mcpVerifyReceiptCall"]["request"], g["mcpVerifyChainCall"]["request"]]))
        self.assertIn("verbatim", g["mcpVerifyChainCall"]["fill"]["entries"])


class TestMcpJsonRpc(unittest.TestCase):
    def rpc(self, method: str, params=None, req_id=1):
        body = {"jsonrpc": "2.0", "id": req_id, "method": method}
        if params is not None:
            body["params"] = params
        code, resp = mcp_server.handle_mcp_post(json.dumps(body).encode("utf-8"), fetcher=fake_fetcher)
        self.assertEqual(code, 200)
        return resp

    def test_initialize_negotiates_protocol_and_capabilities(self):
        resp = self.rpc("initialize", {"protocolVersion": "2025-06-18", "clientInfo": {"name": "claude-code", "version": "1.0"}})
        res = resp["result"]
        self.assertEqual(res["protocolVersion"], "2025-06-18")
        self.assertEqual(res["serverInfo"]["name"], "com.patefona/mcp")
        self.assertIn("tools", res["capabilities"])
        self.assertIn("resources", res["capabilities"])
        self.assertIn("prompts", res["capabilities"])

    def test_initialized_notification_returns_202_empty(self):
        raw = json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}).encode("utf-8")
        code, resp = mcp_server.handle_mcp_post(raw, fetcher=fake_fetcher)
        self.assertEqual(code, 202)
        self.assertIsNone(resp)

    def test_tools_list_exposes_all_eight_tools(self):
        resp = self.rpc("tools/list")
        names = [t["name"] for t in resp["result"]["tools"]]
        self.assertEqual(
            names,
            [
                "now_playing",
                "list_streams",
                "setup_device",
                "search_archive",
                "get_schedule",
                "curate_for_activity",
                "get_broadcast_receipt",
                "verify_day_receipt",
            ],
        )
        empty_rec = self.rpc("tools/call", {"name": "get_broadcast_receipt", "arguments": {"scope": "eu"}})["result"][
            "structuredContent"
        ]
        self.assertFalse(empty_rec["available"])
        self.assertIn("https://mcp.bernstein.run", empty_rec["verification"]["mcpVerifierEndpoint"])

    def test_now_playing_resolves_radio_credit_scene_and_tv(self):
        resp = self.rpc("tools/call", {"name": "now_playing", "arguments": {"region": "eu"}})
        sc = resp["result"]["structuredContent"]
        self.assertFalse(resp["result"]["isError"])
        self.assertIn("Sadko", sc["radioI"]["recording"])
        self.assertEqual(sc["radioI"]["licence"], "Public domain")
        self.assertEqual(sc["tv1948AndRadioII"]["title"], "La Danza / Le Voyage dans la Lune (1902)")
        self.assertIsNotNone(sc["literaryClock"])

    def test_now_playing_uses_the_requested_region_for_metadata_and_playback(self):
        feeds = {
            "https://patefona.com/nowplaying.json": {"title": "Geo default"},
            "https://patefona.com/nowplaying-eu.json": {"title": "EU track"},
            "https://patefona.com/nowplaying-world.json": {"title": "World track"},
        }
        for args, region in (({}, "eu"), ({"region": "eu"}, "eu"), ({"region": "world"}, "world")):
            with self.subTest(args=args):
                radio = mcp_server.tool_now_playing(args, fetcher=feeds.get)["radioI"]
                self.assertEqual(radio["region"], region)
                self.assertEqual(radio["rawTitle"], feeds[f"https://patefona.com/nowplaying-{region}.json"]["title"])
                self.assertEqual(radio["streamUrl"], f"https://patefona.com/radio-{region}-warm.mp3")
                self.assertEqual(radio["cleanStreamUrl"], f"https://patefona.com/radio-{region}.mp3")

    def test_now_playing_fallback_never_borrows_another_mounts_title(self):
        sources = [
            {"listenurl": "https://patefona.com/radio-kids.mp3", "title": "Kids track"},
            {"listenurl": "https://patefona.com/radio-eu.mp3", "title": "EU track"},
            {"listenurl": "https://patefona.com/radio-world-warm.mp3", "title": "World track"},
        ]
        feeds = {"https://patefona.com/status-json.xsl": {"icestats": {"source": sources}}}
        for region, expected in (("eu", "EU track"), ("world", "World track")):
            with self.subTest(region=region):
                radio = mcp_server.tool_now_playing({"region": region}, fetcher=feeds.get)["radioI"]
                self.assertEqual(radio["rawTitle"], expected)
        sources.pop()
        feeds["https://patefona.com/nowplaying-world.json"] = {"title": "EU track", "scope": "eu"}
        radio = mcp_server.tool_now_playing({"region": "world"}, fetcher=feeds.get)["radioI"]
        self.assertIsNone(radio["rawTitle"])

    def test_list_streams_includes_mp3_hls_and_m3u(self):
        resp = self.rpc("tools/call", {"name": "list_streams", "arguments": {}})
        sc = resp["result"]["structuredContent"]
        urls = [s["url"] for s in sc["streams"]]
        self.assertIn("https://patefona.com/radio-warm.mp3", urls)
        self.assertIn("https://patefona.com/radio.mp3", urls)
        self.assertIn("https://patefona.com/radio-world.mp3", urls)
        self.assertIn("https://tv.patefona.com/tv/audio.m3u8", urls)
        self.assertIn("https://tv.patefona.com/tv/live.m3u8", urls)
        self.assertIn("https://patefona.com/radio-kids-warm.mp3", urls)
        self.assertEqual(sc["combinedPlaylistM3u"], "https://tv.patefona.com/tv/patefona-streams.m3u")

    def test_setup_device_covers_all_platforms_and_ffmpeg_bg_mode(self):
        for dev in ["android_tv", "chromecast", "apple_tv", "sonos", "home_assistant", "samsung_tizen", "macos", "linux", "windows", "terminal"]:
            resp = self.rpc("tools/call", {"name": "setup_device", "arguments": {"device": dev, "stream": "warm", "background_mode": "cafe"}})
            sc = resp["result"]["structuredContent"]
            self.assertTrue(sc["commands"], f"no commands for {dev}")
            self.assertEqual(sc["backgroundMode"], "cafe")
            self.assertIn("crossfeed", sc["ffmpegAudioFilter"])
            self.assertNotIn("bs2b", sc["ffmpegAudioFilter"])
            self.assertIn("aecho", sc["ffmpegAudioFilter"])

    def test_sonos_play_uri_uses_the_same_stream_as_the_selection(self):
        for stream in ("warm", "clean", "world_pd", "tv_audio", "tv_video"):
            with self.subTest(stream=stream):
                setup = mcp_server.tool_setup_device({"device": "sonos", "stream": stream})
                url = setup["selectedStream"]["url"]
                uri = "x-rincon-mp3radio://" + url.removeprefix("https://") if url.endswith(".mp3") else url
                command = next(line for line in setup["commands"] if "z.play_uri(" in line)
                self.assertIn(f"z.play_uri('{uri}',", command)

    def test_ffmpeg_bg_filters_execute_and_step_down_monotonically(self):
        import re
        import shutil
        import subprocess
        if not shutil.which("ffmpeg"):
            self.skipTest("ffmpeg binary not installed")
        lufs = {}
        for mode in ["off", "my_room", "living_room", "cafe"]:
            flt = mcp_server.FFMPEG_BG_FILTERS[mode]
            af = (flt + ",ebur128=peak=true") if flt else "ebur128=peak=true"
            proc = subprocess.run(
                [
                    "ffmpeg", "-nostats", "-f", "lavfi",
                    "-i", "anoisesrc=color=pink:amplitude=0.18:sample_rate=48000:duration=4,aformat=channel_layouts=stereo",
                    "-af", af, "-f", "null", "-",
                ],
                capture_output=True, text=True, timeout=15,
            )
            self.assertEqual(proc.returncode, 0, f"FFmpeg failed on {mode}: {proc.stderr[-400:]}")
            m = re.findall(r"I:\s*(-?\d+(?:\.\d+)?)\s*LUFS", proc.stderr)
            p = re.findall(r"Peak:\s*(-?\d+(?:\.\d+)?)\s*dBFS", proc.stderr)
            self.assertTrue(m and p, f"Missing ebur128 summary for {mode}")
            lufs[mode] = (float(m[-1]), float(p[-1]))
            self.assertLess(lufs[mode][1], -1.0, f"{mode} true/sample peak {lufs[mode][1]} dBFS too hot")
        # Background modes must step gently DOWN in loudness (never overdrive louder than off!)
        self.assertLess(lufs["my_room"][0], lufs["off"][0] - 1.0)
        self.assertLess(lufs["living_room"][0], lufs["my_room"][0] - 0.5)
        self.assertLess(lufs["cafe"][0], lufs["living_room"][0] - 0.5)
        self.assertGreater(lufs["cafe"][0], lufs["off"][0] - 8.0)

    def test_search_archive_searches_scenes_and_tracks(self):
        resp = self.rpc("tools/call", {"name": "search_archive", "arguments": {"query": "Булгаков", "limit": 5}})
        sc = resp["result"]["structuredContent"]
        self.assertGreaterEqual(sc["archiveTotals"]["bookScenes"], 5)
        self.assertGreaterEqual(sc["archiveTotals"]["radioTracks"], 5)
        self.assertTrue(len(sc["scenes"]) > 0)

        chopin = self.rpc("tools/call", {"name": "search_archive", "arguments": {"query": "Chopin", "limit": 10}})["result"]["structuredContent"]
        pd03 = [r for r in chopin["radioRecordings"] if r.get("id") == "pd03"]
        if pd03:
            self.assertEqual(pd03[0]["year"], 1913)
            self.assertIn("Kronold", pd03[0]["artist"])

    def test_get_schedule_and_curate_for_activity(self):
        sched = self.rpc("tools/call", {"name": "get_schedule", "arguments": {"hours": 2}})["result"]["structuredContent"]
        self.assertTrue(len(sched["upcoming"]) > 0)
        cur = self.rpc("tools/call", {"name": "curate_for_activity", "arguments": {"activity_or_mood": "morning cafe"}})["result"]["structuredContent"]
        self.assertEqual(cur["recommendedBackgroundMode"], "cafe")
        self.assertIn("mpv", cur["quickTerminalCommand"])

    def test_resources_and_prompts(self):
        rlist = self.rpc("resources/list")["result"]["resources"]
        self.assertEqual({r["uri"] for r in rlist}, {"patefona://skill", "patefona://streams.m3u"})
        m3u = self.rpc("resources/read", {"uri": "patefona://streams.m3u"})["result"]["contents"][0]["text"]
        self.assertIn("#EXTM3U", m3u)
        plist = self.rpc("prompts/list")["result"]["prompts"]
        self.assertEqual({p["name"] for p in plist}, {"tune_my_device", "what_is_playing"})
        pget = self.rpc("prompts/get", {"name": "tune_my_device", "arguments": {"device": "sonos", "mood": "reading"}})
        self.assertIn("sonos", pget["result"]["messages"][0]["content"]["text"])


class TestMcpHttpTransport(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server.State.mcp_limits = mcp_server.McpLimiter(limit=100, window_sec=60)
        cls.httpd = server.BoundedServer(("127.0.0.1", 0), server.Handler)
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def test_http_post_mcp_and_get_405_and_landing_page(self):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        # GET /mcp -> 405 Method Not Allowed (stateless Streamable HTTP)
        conn.request("GET", "/mcp")
        r405 = conn.getresponse()
        r405.read()
        self.assertEqual(r405.status, 405)

        # POST /mcp -> 200 JSON-RPC + CORS *
        payload = json.dumps({"jsonrpc": "2.0", "id": 7, "method": "ping"}).encode("utf-8")
        conn.request("POST", "/mcp", body=payload, headers={"Content-Type": "application/json", "Content-Length": str(len(payload))})
        r200 = conn.getresponse()
        data = json.loads(r200.read().decode("utf-8"))
        self.assertEqual(r200.status, 200)
        self.assertEqual(r200.getheader("Access-Control-Allow-Origin"), "*")
        self.assertEqual(data, {"jsonrpc": "2.0", "id": 7, "result": {}})

        # GET / with Host: mcp.patefona.com -> 200 HTML landing page
        conn.request("GET", "/", headers={"Host": "mcp.patefona.com"})
        r_html = conn.getresponse()
        html_body = r_html.read().decode("utf-8")
        self.assertEqual(r_html.status, 200)
        self.assertIn("claude mcp add --transport http patefona https://mcp.patefona.com/mcp", html_body)
        conn.close()


if __name__ == "__main__":
    unittest.main()
