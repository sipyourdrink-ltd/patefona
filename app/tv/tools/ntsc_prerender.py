#!/usr/bin/env python3
"""Prepare an optional VHS clip offline; never change the on-air playlist.

Requires a separately installed ntsc-rs-cli 0.9.7, FFmpeg and ffprobe. The
original audio is mapped explicitly after the visual pass. See docs/tv-analog.md.
"""

import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile


NTSC_VERSION = "0.9.7"
NTSC_COMMIT = "8cfc51014092a6dc1da5eb0217bb9ae6516b124e"
DEFAULT_PRESET = Path(__file__).resolve().parents[1] / "presets/vhs-soft.json"
# Bump if the normalization contract changes: included in render_revision.
NORMALIZER_VERSION = 1


def run(command, timeout=60):
    result = subprocess.run(command, capture_output=True, text=True, timeout=timeout)
    if result.returncode:
        raise RuntimeError(f"{command[0]} exited {result.returncode}:\n{result.stderr[-2000:]}")
    return result.stdout


def probe(path, ffprobe):
    return json.loads(run([
        ffprobe, "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path),
    ]))


def media_duration(info, kind):
    streams = [s for s in info.get("streams", []) if s.get("codec_type") == kind]
    if not streams:
        raise ValueError(f"Input needs a {kind} stream")
    duration = float(streams[0].get("duration", info.get("format", {}).get("duration", 0)))
    if not math.isfinite(duration) or duration <= 0:
        raise ValueError(f"Input needs a finite {kind} duration")
    return duration


def validate_output(info, duration):
    video = [s for s in info.get("streams", []) if s.get("codec_type") == "video"]
    audio = [s for s in info.get("streams", []) if s.get("codec_type") == "audio"]
    if len(video) != 1 or len(audio) != 1:
        raise ValueError("Output needs exactly one video and one audio stream")
    required_video = {
        "codec_name": "h264", "profile": "High", "level": 40,
        "width": 960, "height": 720, "pix_fmt": "yuv420p",
        "r_frame_rate": "25/1", "avg_frame_rate": "25/1", "has_b_frames": 0,
        "field_order": "progressive",
    }
    required_audio = {"codec_name": "aac", "profile": "LC", "sample_rate": "48000", "channels": 2}
    if any(video[0].get(k) != v for k, v in required_video.items()):
        raise ValueError("Output video does not match the TV playout contract")
    if any(audio[0].get(k) != v for k, v in required_audio.items()):
        raise ValueError("Output audio does not match the TV playout contract")
    for kind in ("video", "audio"):
        if abs(media_duration(info, kind) - duration) > 0.15:
            raise ValueError(f"Output {kind} duration changed or was truncated")


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def normalize_command(ffmpeg, visual, audio, output, duration):
    # Same stream format as render_segment.sh copy; no second visual/audio effect.
    return [
        ffmpeg, "-hide_banner", "-nostdin", "-loglevel", "error", "-n",
        "-i", str(visual), "-i", str(audio), "-map", "0:v:0", "-map", "1:a:0",
        "-t", str(duration),
        "-vf", "scale=960:720:force_original_aspect_ratio=decrease,pad=960:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=25,setfield=prog",
        "-c:v", "libx264", "-preset", "medium", "-profile:v", "high", "-level:v", "4.0",
        "-pix_fmt", "yuv420p", "-r", "25", "-fps_mode", "cfr",
        "-b:v", "2300k", "-maxrate", "2500k", "-bufsize", "5000k",
        "-g", "50", "-keyint_min", "50", "-sc_threshold", "0", "-bf", "0",
        "-x264-params", "open-gop=0:rc-lookahead=25", "-threads", "2",
        "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2",
        "-movflags", "+faststart", "-video_track_timescale", "12800", "-f", "mp4", str(output),
    ]


def prepare(source, output, *, preset=DEFAULT_PRESET, audio=None, ntsc="ntsc-rs-cli",
            ffmpeg="ffmpeg", ffprobe="ffprobe", timeout=3600):
    source, output, preset = (Path(p).resolve() for p in (source, output, preset))
    audio = Path(audio).resolve() if audio else source
    receipt_path = output.with_name(output.name + ".json")
    for path in (source, audio, preset):
        if not path.is_file():
            raise ValueError(f"Input file is missing: {path}")
    if output.suffix.lower() != ".mp4":
        raise ValueError("Output must be an .mp4 file")
    if output in (source, audio, preset) or receipt_path in (source, audio, preset):
        raise ValueError("Output must be separate from all input files")
    if output.exists() or receipt_path.exists():
        raise FileExistsError("Output or receipt already exists; choose a new output name")
    settings = json.loads(preset.read_text())
    if not isinstance(settings, dict) or type(settings.get("version")) not in (int, float) or settings["version"] != 1:
        raise ValueError("Preset must use ntsc-rs JSON version 1")
    version = run([ntsc, "--version"]).strip()
    if version != f"ntsc-rs {NTSC_VERSION}":
        raise ValueError(f"Expected ntsc-rs {NTSC_VERSION}; found {version!r}")
    source_info = probe(source, ffprobe)
    duration = media_duration(source_info, "video")
    if duration < 10:
        raise ValueError("TV clips must be at least 10 seconds long")
    audio_info = source_info if audio == source else probe(audio, ffprobe)
    if media_duration(audio_info, "audio") + 0.1 < duration:
        raise ValueError("Source audio is shorter than the video")
    identity = {
        "ntsc_version": NTSC_VERSION, "ntsc_commit": NTSC_COMMIT,
        "source_sha256": digest(source), "audio_sha256": digest(audio),
        "preset_sha256": digest(preset), "scale": 480,
        "normalizer_version": NORMALIZER_VERSION,
        "ffmpeg_version": run([ffmpeg, "-version"]).splitlines()[0],
    }
    revision = "ntsc-rs-" + hashlib.sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".ntsc-prerender-", dir=output.parent) as temporary:
        work = Path(temporary)
        visual, finished = work / "visual.mkv", work / "finished.mp4"
        run([
            ntsc, "--input", str(source), "--output", str(visual),
            "--settings-path", str(preset), "--scale", "480", "--codec", "ffv1", "--no-overwrite",
        ], timeout=timeout)
        run(normalize_command(ffmpeg, visual, audio, finished, duration), timeout=timeout)
        validate_output(probe(finished, ffprobe), duration)
        receipt = {
            "schema_version": 1, **identity, "render_revision": revision,
            "duration": duration, "output_sha256": digest(finished),
        }
        temporary_receipt = work / "receipt.json"
        temporary_receipt.write_text(json.dumps(receipt, indent=2) + "\n")
        # Same-filesystem hard links publish only complete files and refuse a
        # competing writer. Unlike replace(), this never overwrites an output.
        os.link(finished, output)
        try:
            os.link(temporary_receipt, receipt_path)
        except OSError:
            output.unlink()
            raise
    return receipt


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--audio", type=Path, help="Use this audio instead of the video's first audio stream")
    parser.add_argument("--preset", type=Path, default=DEFAULT_PRESET)
    parser.add_argument("--ntsc-cli", default="ntsc-rs-cli", help="Path to the separately installed 0.9.7 CLI")
    parser.add_argument("--ffmpeg", default="ffmpeg")
    parser.add_argument("--ffprobe", default="ffprobe")
    parser.add_argument("--timeout", type=int, default=3600, help="Maximum seconds per rendering step")
    args = parser.parse_args(argv)
    if args.timeout <= 0:
        parser.error("--timeout must be positive")
    try:
        receipt = prepare(args.input, args.output, audio=args.audio, preset=args.preset,
                          ntsc=args.ntsc_cli, ffmpeg=args.ffmpeg, ffprobe=args.ffprobe, timeout=args.timeout)
    except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as exc:
        print(f"ntsc-prerender: {exc}", file=sys.stderr)
        return 1
    print(json.dumps({"source": "prerendered", "video": str(args.output.resolve()),
                      "render_revision": receipt["render_revision"]}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
