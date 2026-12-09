# GP-05 browser receipts

Two independently reviewable branches share this fixture runner:

- `gp05-schedules.mjs` (A) checks channel/grid isolation and a Radio programme change delivered by a normal metadata poll.
- `gp05-playback.mjs` (B) checks all four Radio/TV mute combinations in two tabs in one browser context, independent non-default levels in one tab, and EMPTY-V: 1948 fullscreen entry/exit.

The runner uses actual headful Chromium, native HTMLMediaElement/Web Audio and HLS.js. Media and schedules are synthetic. It never contacts a production stream: the container runs with `--network none`, and the fixture rewrites the configured TV origin to its loopback server. The 24-slot TV schedule is a fixture, not a real-day recording or an editorial/catalogue authorization.

## Runtime and inputs

Use Node 22. The optional test image pins the already available Playwright image; its only addition is `xdotool` for an actual XTEST/OS Escape. CDP keyboard injection alone does not dismiss Chromium's native fullscreen.

Build the isolated test image:

```sh
docker build -t patefona-gp05-browser:20261209 -f tests/browser/Dockerfile.gp05 tests/browser
```

Provide an evidence directory with these inputs:

- `media/radio.mp3`: a 150-second synthetic 440 Hz sine wave (MP3).
- `media/tv.m3u8` and `media/tv*.ts`: 150-second, 640x480, 15 fps synthetic test pattern plus an 880 Hz sine wave; H.264/AAC, four-second HLS VOD segments.
- `runtime/`: the existing deployed `fonts/`, `img/`, `js/vendor/`, `style-hls-motion-7df7beb5960e.css`, and `player-access-e3fb6b0b9a10.css`. These are read-only, unchanged assets pruned from the public checkout, not a new production build. The runner serves candidate files first and records every served file's SHA-256 and provenance.

Generate the two synthetic files with the project's existing FFmpeg image, writing only to the evidence directory:

```sh
docker run --rm --network none -v /absolute/evidence/media:/out --entrypoint ffmpeg patefona-radio:1 -hide_banner -nostdin -f lavfi -i testsrc2=size=640x480:rate=15 -f lavfi -i sine=frequency=880:sample_rate=48000 -t 150 -c:v libx264 -preset ultrafast -crf 30 -g 30 -c:a aac -b:a 64k -f hls -hls_time 4 -hls_playlist_type vod -hls_segment_filename /out/tv%03d.ts /out/tv.m3u8
docker run --rm --network none -v /absolute/evidence/media:/out --entrypoint ffmpeg patefona-radio:1 -hide_banner -nostdin -f lavfi -i sine=frequency=440:sample_rate=48000 -t 150 -c:a libmp3lame -b:a 128k /out/radio.mp3
```

Run the suite present in the selected branch, using its full clean commit SHA:

```sh
docker run --rm --network none --cpus 2 --memory 1536m --shm-size=256m -e GP05_SHA=<candidate-sha> -e GP05_OUT=/evidence/final-a -v /absolute/checkout:/candidate:ro -v /absolute/evidence:/evidence --entrypoint node patefona-gp05-browser:20261209 /candidate/tests/browser/gp05-schedules.mjs
docker run --rm --network none --cpus 2 --memory 1536m --shm-size=256m -e GP05_SHA=<candidate-sha> -e GP05_OUT=/evidence/final-b -v /absolute/checkout:/candidate:ro -v /absolute/evidence:/evidence --entrypoint node patefona-gp05-browser:20261209 /candidate/tests/browser/gp05-playback.mjs
```

On a remote host, launch through Termalin `job_start` and retain its ID until `job_status` reports completion. The suite closes its pages, browser, HTTP server and Xvfb; do not leave a recorder or watcher running.

The output includes labelled screenshots, per-tab WebM recordings, a Playwright trace and `receipt.json`. WebM is a visual recording; mute evidence also includes RMS measurements from the actual output analyser after volume gain. Fullscreen acceptance compares the same video element ID, source, increasing media time, selected channel and media lifecycle events before and after OS Escape and the standard exit API. Standard fullscreen targets the existing tube container so Chromium does not add a second native transport/volume panel. The WebKit video fallback is present but has no real-device acceptance in this run.

## Targeted checks and limits

A additionally runs `python3 -I -m unittest discover -s tests -p test_gp05_routes.py -v` and the existing `app/rotator` unittest suite. In particular, `test_watched_hymn_blocks_never_get_a_jazz_intro` supplies programme-specific fixtures and a negative control; existing weighted-selection and repetition-limit tests retain the station's rules.

Both branches run `test_safari_fixes.mjs` and `test_i18n.mjs` with Node 22. The surface-assets check needs the same unchanged runtime images. Copy the site tree and missing runtime assets into a temporary directory for these checks, rather than adding untracked deployment files to the worktree.

A's unavailable future Radio grid is hidden; current programme labels come only from Radio nowplaying. No Radio grid endpoint or nginx metadata path is introduced. EMPTY-V (YouTube), EMPTY-V: 1948 (HLS), and Kids keep their distinct existing sources.

A browser fixture pass does not establish public endpoint availability, live content rights, 24-hour acceptance, Safari/iOS native fullscreen, or a production deployment. Record actual off-air observations separately. Both branches change the content-addressed entry selected by `index.html`; when integrating them, merge the canonical app changes and regenerate that entry instead of choosing one branch's generated bundle.
