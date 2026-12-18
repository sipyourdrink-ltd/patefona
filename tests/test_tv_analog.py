"""Offline analog preparation: audio, publication failure, and queue invalidation."""

import array
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import sys

import pytest


ROOT = Path(__file__).resolve().parents[1]


def load_module(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


analog = load_module("pf_analog", "app/tv/tools/ntsc_prerender.py")


def valid_output():
    return {"streams": [
        {"codec_type": "video", "codec_name": "h264", "profile": "High", "level": 40,
         "width": 960, "height": 720, "pix_fmt": "yuv420p", "r_frame_rate": "25/1",
         "avg_frame_rate": "25/1", "has_b_frames": 0, "field_order": "progressive", "duration": "12"},
        {"codec_type": "audio", "codec_name": "aac", "profile": "LC", "sample_rate": "48000",
         "channels": 2, "duration": "12"},
    ], "format": {"duration": "12", "bit_rate": "2400000"}}


@pytest.mark.parametrize("change", [
    {"width": 640}, {"r_frame_rate": "30000/1001"}, {"avg_frame_rate": "24000/1001"},
    {"has_b_frames": 2}, {"field_order": "tt"}, {"duration": "10"},
])
def test_rejects_nonconcat_video(change):
    info = valid_output()
    info["streams"][0].update(change)
    with pytest.raises(ValueError):
        analog.validate_output(info, 12)


@pytest.mark.parametrize("change", [{"sample_rate": "44100"}, {"duration": "2"}])
def test_rejects_changed_or_truncated_audio(change):
    info = valid_output()
    info["streams"][1].update(change)
    with pytest.raises(ValueError):
        analog.validate_output(info, 12)


@pytest.fixture
def mocked_render(tmp_path, monkeypatch):
    source, output = tmp_path / "source.mp4", tmp_path / "output.mp4"
    source.write_bytes(b"source stays unchanged")

    def run(command, timeout=60):
        if "--version" in command:
            return "ntsc-rs 0.9.7\n"
        if "-version" in command:
            return "ffmpeg test\n"
        if "-show_streams" in command:
            return json.dumps(valid_output())
        if "--output" in command:
            Path(command[command.index("--output") + 1]).write_bytes(b"visual")
        else:
            Path(command[-1]).write_bytes(b"normalized")
        return ""

    monkeypatch.setattr(analog, "run", run)
    return source, output, run


def test_failed_visual_pass_does_not_publish_or_touch_input(mocked_render, monkeypatch):
    source, output, run = mocked_render

    def fail(command, timeout=60):
        if "--input" in command:
            raise RuntimeError("missing GStreamer codec")
        return run(command, timeout)

    monkeypatch.setattr(analog, "run", fail)
    with pytest.raises(RuntimeError, match="GStreamer"):
        analog.prepare(source, output)
    assert source.read_bytes() == b"source stays unchanged"
    assert not output.exists()
    assert not output.with_name(output.name + ".json").exists()
    assert not list(output.parent.glob(".ntsc-prerender-*"))


def test_malformed_output_does_not_publish(mocked_render, monkeypatch):
    source, output, run = mocked_render

    def invalid(command, timeout=60):
        if "-show_streams" in command and command[-1].endswith("finished.mp4"):
            return json.dumps({"streams": []})
        return run(command, timeout)

    monkeypatch.setattr(analog, "run", invalid)
    with pytest.raises(ValueError, match="one video"):
        analog.prepare(source, output)
    assert not output.exists()


def test_refuses_existing_output_before_running_any_tool(mocked_render, monkeypatch):
    source, output, _ = mocked_render
    output.write_bytes(b"previous successful clip")
    monkeypatch.setattr(analog, "run", lambda *a, **k: pytest.fail("must not run"))
    with pytest.raises(FileExistsError):
        analog.prepare(source, output)
    assert output.read_bytes() == b"previous successful clip"


def test_unsupported_cli_version_fails_before_render(mocked_render, monkeypatch):
    source, output, _ = mocked_render
    monkeypatch.setattr(analog, "run", lambda *a, **k: "ntsc-rs 0.8.0\n")
    with pytest.raises(ValueError, match="0.9.7"):
        analog.prepare(source, output)
    assert not output.exists()


def test_preset_changes_produce_a_new_render_revision(mocked_render, tmp_path):
    source, output, _ = mocked_render
    first = analog.prepare(source, output)
    preset = tmp_path / "custom.json"
    settings = json.loads(analog.DEFAULT_PRESET.read_text())
    settings["vhs_tape_speed"] = 2
    preset.write_text(json.dumps(settings))
    second = analog.prepare(source, tmp_path / "second.mp4", preset=preset)
    assert first["render_revision"] != second["render_revision"]
    receipt = json.loads(output.with_name(output.name + ".json").read_text())
    assert receipt["render_revision"] == first["render_revision"]
    assert receipt["output_sha256"] == analog.digest(output)


def test_queue_refreshes_changed_revision_and_keeps_old_baked_items(tmp_path, monkeypatch):
    renderer = load_module("pf_tv_analog_queue", "app/tv/vps2/bin/tv-render.py")
    segments, run = tmp_path / "segments", tmp_path / "run"
    segments.mkdir()
    items = [
        {"id": "legacy", "source": "prerendered", "video": "legacy.mp4"},
        {"id": "same", "source": "prerendered", "video": "same.mp4", "render_revision": "v1"},
        {"id": "changed", "source": "prerendered", "video": "changed.mp4", "render_revision": "v2"},
    ]
    for item in items:
        (segments / (item["id"] + ".mp4")).write_bytes(b"existing on-air clip")
        look = "baked" if item["id"] == "legacy" else "baked:v1"
        (segments / (item["id"] + ".json")).write_text(json.dumps({"look": look}))
    playlist = tmp_path / "playlist.json"
    playlist.write_text(json.dumps({"items": items}))
    monkeypatch.setattr(renderer, "SEG", str(segments))
    monkeypatch.setattr(renderer, "RUN", str(run))
    monkeypatch.setattr(renderer, "PLAYLIST", str(playlist))
    monkeypatch.setattr(renderer, "mem_available_mb", lambda: 2048)
    rendered = []
    monkeypatch.setattr(renderer, "render", lambda item: rendered.append(item["id"]))
    monkeypatch.setattr(sys, "argv", ["tv-render.py"])
    assert renderer.main() == 0
    assert rendered == ["changed"]
    assert renderer.item_look({"id": "original"}) == renderer.LOOK


@pytest.mark.skipif(not shutil.which("ffmpeg") or not shutil.which("ffprobe"), reason="FFmpeg tools not installed")
def test_real_normalizer_keeps_selected_audio_and_matches_playout(tmp_path):
    """Fake only the visual effect; real FFmpeg proves explicit audio mapping."""
    source, selected = tmp_path / "source.mp4", tmp_path / "selected.wav"
    subprocess.run([
        "ffmpeg", "-hide_banner", "-nostdin", "-loglevel", "error", "-n",
        "-f", "lavfi", "-i", "testsrc2=size=160x120:rate=25",
        "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "10",
        "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", str(source),
    ], check=True, timeout=60)
    subprocess.run([
        "ffmpeg", "-hide_banner", "-nostdin", "-loglevel", "error", "-n",
        "-f", "lavfi", "-i", "sine=frequency=880:sample_rate=48000", "-t", "10", str(selected),
    ], check=True, timeout=60)
    fake_cli = tmp_path / "fake visual renderer"
    fake_cli.write_text(
        f"#!{sys.executable}\nimport shutil, sys\n"
        "if '--version' in sys.argv:\n    print('ntsc-rs 0.9.7')\n"
        "else:\n    shutil.copyfile(sys.argv[sys.argv.index('--input') + 1], "
        "sys.argv[sys.argv.index('--output') + 1])\n"
    )
    fake_cli.chmod(0o755)
    output = tmp_path / "result.mp4"
    analog.prepare(source, output, audio=selected, ntsc=str(fake_cli), timeout=60)
    info = analog.probe(output, "ffprobe")
    renderer = load_module("pf_tv_analog_validate", "app/tv/vps2/bin/tv-render.py")
    assert renderer.validate(info) is None
    pcm = subprocess.run([
        "ffmpeg", "-hide_banner", "-nostdin", "-loglevel", "error", "-i", str(output),
        "-vn", "-ac", "1", "-ar", "8000", "-t", "1", "-f", "f32le", "pipe:1",
    ], check=True, capture_output=True, timeout=60).stdout
    samples = array.array("f")
    samples.frombytes(pcm)
    crossings = sum((a < 0) != (b < 0) for a, b in zip(samples, samples[1:]))
    assert 860 < crossings / 2 < 900, "must hear selected 880 Hz audio, not visual pass's 440 Hz audio"
