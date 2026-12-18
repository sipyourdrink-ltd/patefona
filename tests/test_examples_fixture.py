"""End-to-end tests against the 5-track public-domain fixture in examples/."""
from __future__ import annotations

import datetime
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXAMPLES = ROOT / "examples"

sys.path.insert(0, str(ROOT / "app/rotator"))
sys.path.insert(0, str(ROOT / "app/radio"))
sys.path.insert(0, str(ROOT / "app/mixer"))

import kids  # noqa: E402
import mcp_server  # noqa: E402
import playout  # noqa: E402
import rotator  # noqa: E402
import sources  # noqa: E402


class ExamplesFixtureTests(unittest.TestCase):
    def test_five_track_public_domain_catalog_schema_and_licences(self) -> None:
        cat = json.loads((EXAMPLES / "catalog.json").read_text(encoding="utf-8"))
        self.assertEqual(len(cat["videos"]), 5)
        self.assertEqual(len(cat["scenes"]), 5)
        for vid, v in cat["videos"].items():
            self.assertTrue(v["playable"], vid)
            self.assertEqual(v["origin"], "archival", vid)
            self.assertEqual(v["rights_scope"], "world", vid)
            self.assertTrue(sources.licence_ok(v["licence"]), f"{vid}: {v['licence']}")
            self.assertLessEqual(v["work_year"], 1925, vid)

    def test_rotator_builds_and_verifies_byte_identical_hash_chain_on_fixture(self) -> None:
        inp = rotator.load_inputs(EXAMPLES / "station.json", EXAMPLES / "catalog.json")
        days_a = list(rotator.replay(inp, datetime.date(2026, 12, 3)))
        days_b = list(rotator.replay(inp, datetime.date(2026, 12, 3)))
        self.assertEqual(len(days_a), 3)
        self.assertEqual([rotator.canon(d) for d in days_a], [rotator.canon(d) for d in days_b])
        self.assertEqual(days_a[0]["prev_head"], rotator.genesis(inp))
        for prev_day, next_day in zip(days_a, days_a[1:]):
            self.assertEqual(next_day["prev_head"], prev_day["head"])
            self.assertIsNone(rotator.verify_chain(prev_day))
        self.assertIsNone(rotator.verify_chain(days_a[-1]))

        # Nocturne guard admits calm chamber tracks during 00:00-06:00
        nocturne_prog = inp.station["programs"]["nocturne_chamber"]
        eligible_night = set(rotator.eligible(inp, list(inp.catalog["videos"]), nocturne_prog))
        self.assertTrue({"pd01", "pd02", "pd03"}.issubset(eligible_night))

    def test_station_rebrand_preserves_rotation_choices(self) -> None:
        station = json.loads((EXAMPLES / "station.json").read_text(encoding="utf-8"))
        catalog = EXAMPLES / "catalog.json"
        for old, new in (
            ("readaudiotistia", "patefona"),
            ("readaudiotistia-radio", "patefona-radio"),
            ("readaudiotistia-radio-kids", "patefona-radio-kids"),
        ):
            with self.subTest(station=new), tempfile.TemporaryDirectory() as td:
                station_path = Path(td) / "station.json"
                days = []
                for station_id in (old, new):
                    station_path.write_text(json.dumps({**station, "station": station_id}), encoding="utf-8")
                    inp = rotator.load_inputs(station_path, catalog)
                    days.append(next(rotator.replay(inp, datetime.date.fromisoformat(station["epoch"]))))
                before, after = days
                self.assertEqual(after["station"], new)
                self.assertNotEqual(before["inputs"]["station"], after["inputs"]["station"])
                self.assertNotEqual(before["head"], after["head"])
                self.assertIsNone(rotator.verify_chain(before))
                self.assertIsNone(rotator.verify_chain(after))
                self.assertEqual(
                    [{key: value for key, value in item.items() if key != "h"} for item in before["items"]],
                    [{key: value for key, value in item.items() if key != "h"} for item in after["items"]],
                )

    def test_rotator_cli_build_and_verify_roundtrip_on_fixture(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            out_dir = Path(td) / "schedule"
            cmd_base = [
                sys.executable,
                "-I",
                str(ROOT / "app/rotator/rotator.py"),
                "--station",
                str(EXAMPLES / "station.json"),
                "--catalog",
                str(EXAMPLES / "catalog.json"),
                "--out",
                str(out_dir),
            ]
            subprocess.run([*cmd_base, "build", "--days", "3", "--from", "2026-12-01"], check=True, capture_output=True)
            res = subprocess.run([*cmd_base, "verify"], check=True, capture_output=True, text=True)
            self.assertIn("verified 3 files", res.stdout)
            self.assertEqual(len(list(out_dir.glob("2026-12-*.json"))), 3)
            slot = subprocess.run(
                [*cmd_base, "now", "--at", "2026-12-01T19:30:00Z"], check=True, capture_output=True, text=True
            )
            self.assertIn("BWV 1007", slot.stdout)
            audit = subprocess.run([*cmd_base, "audit"], check=True, capture_output=True, text=True)
            self.assertIn("5 distinct tracks", audit.stdout)

    def test_dsp_filter_and_kids_classifier_on_fixture_tracks(self) -> None:
        cat = json.loads((EXAMPLES / "catalog.json").read_text(encoding="utf-8"))
        # Mono archival track gets clean L=R stereo upmix + static gain toward -17 LUFS
        chopin = cat["videos"]["pd03"]
        flt = playout.music_filter(chopin, 0.0, chopin["dur"], playout.DSP_DEFAULTS | {"target_lufs": -17.0})
        self.assertIn("volume=", flt)
        self.assertNotIn("loudnorm", flt)

        # Kids 0+ positive whitelist admits Saint-Saens Aquarium for both daytime & sleep
        ok_day, ok_sleep = kids.classify_kids_track("pd02", cat["videos"]["pd02"], [])
        self.assertTrue(ok_day)
        self.assertTrue(ok_sleep)

    def test_mcp_server_searches_and_curates_from_examples_fixture(self) -> None:
        code, resp = mcp_server.handle_mcp_post(
            json.dumps(
                {
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "tools/call",
                    "params": {"name": "search_archive", "arguments": {"query": "Булгаков", "lang": "ru"}},
                }
            ).encode("utf-8"),
            fetcher=lambda _url, timeout=2.5: None,
        )
        self.assertEqual(code, 200)
        text = resp["result"]["content"][0]["text"]
        self.assertIn("Мастер и Маргарита", text)
        self.assertIn("Bach", text)

    def test_bernstein_broadcast_manifest_parity(self) -> None:
        b_cat = json.loads((EXAMPLES / "bernstein-catalog.json").read_text(encoding="utf-8"))
        b_st = json.loads((EXAMPLES / "bernstein-station.json").read_text(encoding="utf-8"))
        cat = json.loads((EXAMPLES / "catalog.json").read_text(encoding="utf-8"))
        self.assertEqual(set(b_cat["items"]), set(cat["videos"]))
        for k, item in b_cat["items"].items():
            self.assertEqual(item["duration_s"], cat["videos"][k]["dur"])
            self.assertEqual(item["origin"], "archival")
            self.assertEqual(item["rights_scope"], "world")
        self.assertEqual(b_st["catalog"], "bernstein-catalog.json")
        readme_txt = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertIn("assets/brand/badge-runs-on-light.svg", readme_txt)
        self.assertIn("assets/brand/badge-runs-on-dark.svg", readme_txt)
        self.assertIn("assets/brand/header-light.svg", readme_txt)
        self.assertIn("assets/brand/header-dark.svg", readme_txt)
        for name in (
            "badge-runs-on-light.svg",
            "badge-runs-on-dark.svg",
            "header-light.svg",
            "header-dark.svg",
        ):
            self.assertTrue((ROOT / "assets/brand" / name).is_file(), name)

        skills_idx = json.loads((ROOT / "app/site/.well-known/agent-skills/index.json").read_text(encoding="utf-8"))
        skill_sha = hashlib.sha256((ROOT / "app/site/SKILL.md").read_bytes()).hexdigest()
        self.assertEqual(skills_idx["skills"][0]["digest"], f"sha256:{skill_sha}")

    def test_issue_1_mcp_instructions_and_empty_receipt_fallback(self) -> None:
        import os

        code, init_resp = mcp_server.handle_mcp_post(
            json.dumps(
                {
                    "jsonrpc": "2.0",
                    "id": 2,
                    "method": "initialize",
                    "params": {"protocolVersion": "2025-06-18", "clientInfo": {"name": "test", "version": "1.0"}},
                }
            ).encode("utf-8"),
            fetcher=lambda _url, timeout=2.5: None,
        )
        self.assertEqual(code, 200)
        instr = init_resp["result"]["instructions"]
        self.assertIn("24/7 non-commercial radio", instr)
        self.assertNotIn("non-profit", instr.lower())
        self.assertNotIn("cleared", instr.lower())

        with tempfile.TemporaryDirectory() as td:
            old_rec = os.environ.get("PATEFONA_RECEIPTS_DIR")
            os.environ["PATEFONA_RECEIPTS_DIR"] = str(Path(td) / "empty-receipts")
            try:
                code, rec_resp = mcp_server.handle_mcp_post(
                    json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "id": 3,
                            "method": "tools/call",
                            "params": {"name": "get_broadcast_receipt", "arguments": {"scope": "eu"}},
                        }
                    ).encode("utf-8"),
                    fetcher=lambda _url, timeout=2.5: None,
                )
            finally:
                if old_rec is None:
                    os.environ.pop("PATEFONA_RECEIPTS_DIR", None)
                else:
                    os.environ["PATEFONA_RECEIPTS_DIR"] = old_rec
        self.assertEqual(code, 200)
        sc = rec_resp["result"]["structuredContent"]
        self.assertFalse(sc["available"])
        self.assertEqual(sc["latestIndexUrl"], "https://patefona.com/data/schedule/receipts/latest.json")
        self.assertNotIn("latest.receipt.json", json.dumps(sc))

        for rel in ("README.md", "app/site/SKILL.md", "app/site/llms.txt", "app/site/.well-known/mcp.json"):
            txt = (ROOT / rel).read_text(encoding="utf-8")
            self.assertIn("music tied to scenes in novels", txt, rel)
            self.assertNotIn("cleared", txt.lower(), rel)


if __name__ == "__main__":
    unittest.main()
