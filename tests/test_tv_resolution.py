"""Keep the receiver descriptions aligned with the TV renderer, without starting it."""

import importlib.util
from pathlib import Path
import re

import pytest

ROOT = Path(__file__).resolve().parents[1]
BIN = ROOT / "app/tv/vps2/bin"
VIDEO = "https://tv.patefona.com/tv/live.m3u8"


def dimensions():
    renderer = (BIN / "render_segment.sh").read_text()
    match = re.search(r"^W=(\d+); H=(\d+)$", renderer, re.M)
    assert match, "check renderer dimensions and update receiver descriptions"
    return match.groups()


@pytest.mark.parametrize("source", ("apex", "tv-host"))
def test_combined_video_caption_uses_renderer_size(source, tmp_path):
    if source == "apex":
        nginx = (ROOT / "app/deploy/nginx.conf").read_text()
        body = re.search(r'location = /patefona-streams\.m3u \{[^}]*return 200 "([^"]+)";', nginx)[1]
        lines = body.split(r"\n")
    else:
        spec = importlib.util.spec_from_file_location("pf_tv_caption", BIN / "tv-playout.py")
        playout = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(playout)
        playout.HLS_DIR = str(tmp_path)
        playout.write_m3u_files()
        lines = (tmp_path / "patefona-streams.m3u").read_text().splitlines()
    assert lines.count(VIDEO) == 1
    caption = lines[lines.index(VIDEO) - 1]
    assert caption.startswith("#EXTINF:")
    assert "Video " + "x".join(dimensions()) + " " in caption
