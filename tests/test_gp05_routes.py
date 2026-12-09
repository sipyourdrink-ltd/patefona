"""GP-05: disjoint schedule inputs and output routes using public/synthetic fixtures only."""
from __future__ import annotations

import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
for rel in ("app/rotator", "app/radio", "app/deploy"):
    sys.path.insert(0, str(ROOT / rel))

import playout
import schedule_keeper

spec = importlib.util.spec_from_file_location("gp05_tv_playout", ROOT / "app/tv/vps2/bin/tv-playout.py")
tv = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tv)


class ChannelRoutesTest(unittest.TestCase):
    def test_keeper_has_separate_video_eu_world_and_kids_inputs(self):
        rows = [
            tuple(str(p.relative_to(schedule_keeper.APP)) for p in row[:3]) + (row[3],)
            for row in schedule_keeper.STATIONS
        ]
        self.assertEqual(rows, [
            ("rotator/station.json", "site/data/catalog.json", "site/data/schedule", "all"),
            ("radio/station.json", "radio/data/catalog.json", "radio/data/schedule", "all"),
            ("radio/station.json", "radio/data/catalog.json", "radio/data/schedule-world", "world"),
            ("radio/station-kids.json", "radio/data/catalog-kids.json", "radio/data/schedule-kids", "world"),
        ])
        self.assertEqual(len({row[2] for row in rows}), 4)

    def test_radio_reader_uses_only_the_selected_schedule(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for scope in ("video", "eu", "world", "kids"):
                out = root / scope
                out.mkdir()
                day = {
                    "date": "2026-12-09", "start": 1000, "end": 1120,
                    "items": [
                        {"t": 1000, "d": 60, "k": "music", "ref": scope + "-first", "p": scope},
                        {"t": 1060, "d": 60, "k": "music", "ref": scope + "-next", "p": scope},
                    ],
                }
                (out / "index.json").write_text(json.dumps({"days": [{k: day[k] for k in ("date", "start", "end")}]}))
                (out / "2026-12-09.json").write_text(json.dumps(day))
            for scope in ("eu", "world", "kids"):
                with self.subTest(scope=scope), patch.object(playout, "SCHEDULE", root / scope):
                    rows = list(playout.items_from(1015, follow=False))
                    self.assertEqual([item["ref"] for item, _ in rows], [scope + "-first", scope + "-next"])
                    self.assertEqual([offset for _, offset in rows], [15, 0])
                    self.assertTrue(all(item["p"] == scope for item, _ in rows))

    def test_missing_radio_schedule_does_not_fall_back_to_video(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(playout, "SCHEDULE", Path(tmp) / "absent"):
            self.assertEqual(list(playout.items_from(1000, follow=False)), [])

    def test_tv_playlist_preserves_order_filters_unrendered_and_resumes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            seg, run = root / "segments", root / "run"
            seg.mkdir(); run.mkdir()
            playlist = root / "playlist.json"
            playlist.write_text(json.dumps({"items": [
                {"id": "tv-a", "title": "TV A"}, {"id": "not-rendered"},
                {"id": "tv-b", "title": "TV B"},
            ]}))
            for name, duration in (("tv-a", 10), ("tv-b", 20)):
                (seg / (name + ".mp4")).write_bytes(b"fixture-path-only")
                (seg / (name + ".json")).write_text(json.dumps({"duration": duration}))
            with patch.multiple(tv, PLAYLIST=str(playlist), SEG=str(seg), RUN=str(run), LIST_SECONDS=25):
                self.assertEqual([row[0] for row in tv.ready_segments()], ["tv-a", "tv-b"])
                output = tv.Output("hls")
                output.build_list()
                self.assertEqual([row[0] for row in output.seq], ["tv-a", "tv-b"])
                self.assertEqual(output.next_resume, "tv-a")
                output.resume_id = "tv-b"
                output.build_list()
                self.assertEqual([row[0] for row in output.seq], ["tv-b", "tv-a"])
                self.assertEqual(output.next_resume, "tv-b")
                output.resume_id = "removed-item"
                output.build_list()
                self.assertEqual(output.seq[0][0], "tv-a")

    def test_hls_encoder_maps_video_and_audio_to_separate_tv_outputs(self):
        with tempfile.TemporaryDirectory() as tmp, patch.multiple(tv, RUN=tmp, HLS_DIR=tmp):
            output = tv.Output("hls")
            command = output.command("/fixture/tv.ffconcat")
            self.assertEqual(command[command.index("-i") + 1], "/fixture/tv.ffconcat")
            self.assertIn(str(Path(tmp) / "live.m3u8"), command)
            self.assertIn(str(Path(tmp) / "audio.m3u8"), command)
            maps = [command[i + 1] for i, value in enumerate(command) if value == "-map"]
            self.assertEqual(maps, ["0:v:0", "0:a:0", "0:a:0"])
            self.assertNotIn("icecast", " ".join(command))
            self.assertNotIn("radio/data", " ".join(command))


if __name__ == "__main__":
    unittest.main()
