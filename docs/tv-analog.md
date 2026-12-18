# Optional analog video preparation

Patefona can prepare selected clips with [ntsc-rs](https://github.com/ntsc-rs/ntsc-rs)
before adding them to the existing TV playlist. This is an offline production
tool. It does not install anything, edit the playlist, restart playout, or add a
browser dependency. The existing 1948 look remains the default.

`vhs-soft.json` models a mild SP recording: limited chroma bandwidth, slight
color delay and edge wave, low signal noise, and a small head-switching region.
It disables tracking snow and chroma dropout. VHS is a creative treatment for
chosen material, not a claim of historical accuracy for a 1948 receiver.

## Install the separate renderer

Use the [official ntsc-rs 0.9.7 release](https://github.com/ntsc-rs/ntsc-rs/releases/tag/v0.9.7).
The adapter checks the exact CLI version. Follow the upstream
[platform installation guide](https://ntsc.rs/docs/standalone-installation/),
including Linux GStreamer plugins. FFmpeg and ffprobe must also be available.
An installed FFmpeg alone does not provide GStreamer's `avenc_ffv1` element;
Linux needs the GStreamer libav plugin for the lossless intermediate.

The inspected release commit is
`8cfc51014092a6dc1da5eb0217bb9ae6516b124e`. Its Linux standalone ZIP has
SHA-256 `968fdb21d1d34d53004e7f822d941ba6a93b1cce067e492d2095f071d43567d1`.
The release's CLI is in the GPL-3.0 `crates/gui` package. Its image-processing
core is separately offered under `MIT OR ISC OR Apache-2.0`. This repository
does not include upstream executable or source code; its adapter and preset
are Patefona code. See upstream [GUI/CLI manifest](https://github.com/ntsc-rs/ntsc-rs/blob/8cfc51014092a6dc1da5eb0217bb9ae6516b124e/crates/gui/Cargo.toml)
and [core manifest](https://github.com/ntsc-rs/ntsc-rs/blob/8cfc51014092a6dc1da5eb0217bb9ae6516b124e/crates/ntscrs/Cargo.toml).

## Prepare a clip

Start with a local video at least 10 seconds long, with its intended audio.
The source is never overwritten. Choose a fresh output filename each time:

```sh
python3 app/tv/tools/ntsc_prerender.py input.mp4 preview-vhs.mp4 \
  --ntsc-cli /path/to/ntsc-rs-cli
```

For silent footage with a separate recording, add `--audio narration.wav`.
The recording must cover the video's duration; a longer recording is trimmed
to that duration. The adapter takes video from the ntsc-rs result and explicitly
maps audio from the original input or `--audio` file. Audio is encoded as AAC
for playout, with no analog filter, gain change, or loudness normalization.

The visual pass uses a lossless FFV1 intermediate at 480 lines. FFmpeg then
normalizes the result to the existing TV format: 960×720, 25 fps CFR, progressive
H.264 High@4.0, yuv420p, closed GOP50 without B frames, AAC-LC 128 kbps at 48 kHz
stereo, and MP4 faststart. The adapter checks stream properties and both
durations before publishing the complete output. Neither an existing output
nor an existing receipt is replaced. A failed render leaves no new output.

Preset values are explicit because ntsc-rs fills absent JSON fields with legacy
defaults, including some visible VHS defects. The preset uses `"version": 1.0`
and a fixed noise seed. To experiment, copy it and pass `--preset custom.json`.
The upstream CLI's `--fps` option only controls still images; the adapter uses
FFmpeg to establish the video frame rate.

## Review and put it on air

Open the local MP4 and listen to it before adding it to a programme. For a quick
frame inspection:

```sh
ffmpeg -hide_banner -nostdin -n -ss 5 -i preview-vhs.mp4 -frames:v 1 preview-vhs.png
```

The adapter also writes `preview-vhs.mp4.json`, containing source/audio/preset
hashes, exact tool version, normalization version, output hash and a
`render_revision`. Its stdout prints the fields for an existing playlist item:

```json
{
  "source": "prerendered",
  "video": "/path/on/tv-host/preview-vhs.mp4",
  "render_revision": "copy the exact value from the generated receipt"
}
```

Transfer the reviewed MP4 to a media path on the TV host, then add these fields
with a unique `id` and a `title` using the existing [TV deployment workflow](../app/tv/README.md).
Use the host's media path for `video`. The queue keeps its existing normalization
step and validates the segment before atomically replacing the on-air file.
No direct stream installation is performed by this tool.

`render_revision` makes an updated prepared clip invalidate the queue's cached
segment. Copy the new value when preparing different source media, audio, or
preset settings. Older `prerendered` playlist items without the field retain
their previous `baked` behavior. Changing only the file at the same path while
keeping the old revision does not request a rerender. Existing `.failed` retry
markers still follow the normal TV queue's manual retry procedure.

## Cost and limits

Rendering requires temporary disk space for an FFV1 file and a new MP4. It uses
CPU before the clip goes on air; it adds no processing to the live HLS stream.
Run it on a production workstation or an idle render host. Upstream performance
claims are not a measurement on Patefona's TV server. Do not assume a 2-vCPU host
can render this effect live. `--timeout` sets a per-step deadline in seconds
(default 3600); a timeout fails the job instead of publishing a partial clip.

The automated tests cover output validation, original audio selection using a
real FFmpeg encode, failed publication, version checking and queue revision
invalidation. Their visual renderer is a test double; those tests do not measure
ntsc-rs quality or performance. A real CLI render is a separate manual check.

## Recorded real-render check

On 2026-12-18, the official Linux 0.9.7 CLI, the committed preset, GStreamer
libav 1.26.2 and FFmpeg 7.1.6 processed a 12-second synthetic color chart with a
440 Hz tone. ffprobe verified 960×720 progressive H.264 High@4.0, 25/1 fps,
yuv420p, no B frames, AAC-LC stereo at 48 kHz, and exactly 12 seconds in both
streams. Decoded audio measured about 440 Hz. A frame comparison showed the
intended mild chroma bleed and softening with the picture intact. This is a
synthetic interoperability check, not a quality evaluation of archival films or
a performance benchmark on the TV server.

The generated receipt's `render_revision` was
`ntsc-rs-e270073a1d186149f1a3026a648440156877433a5310ad255a1588395218fe50`;
the MP4 SHA-256 was
`e7b66fb07687e9953725810783e137c1d8ccc647da8130f65b7d07900456e251`.
Neither generated video nor external binaries are committed.

To repeat in a fresh working directory with the external dependencies installed:

```sh
ffmpeg -hide_banner -nostdin -n \
  -f lavfi -i testsrc2=size=640x480:rate=25 \
  -f lavfi -i sine=frequency=440:sample_rate=48000 \
  -t 12 -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -ac 2 source.mp4
python3 /path/to/patefona/app/tv/tools/ntsc_prerender.py source.mp4 vhs-soft.mp4 \
  --ntsc-cli /path/to/ntsc-rs-cli
ffprobe -v error -show_streams -show_format -of json vhs-soft.mp4
```

Different FFmpeg builds can produce different source bytes and therefore a
different receipt revision; use the receipt from your own prepared clip.
