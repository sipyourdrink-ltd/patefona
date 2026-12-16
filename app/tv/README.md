# Patefona TV playout (24/7 YouTube Live and self-hosted HLS)

The TV server (`ssh "${TV_SSH_HOST:?}"`) runs a 24/7 channel from pre-rendered segments. One service, `patefona-tv.service`, runs two independent outputs: self-hosted HLS at `https://tv.patefona.com/tv/live.m3u8` (nginx, no CDN) and RTMP to YouTube (only when a stream key is configured). Switch modes with `app/tv/tvswitch.sh hls|yt|both|off`. The website reads `tv.json`.

## Architecture

```text
playlist.json ──► tv-render.py (timer 15 min, nice 19, ionice idle, 1 render at a time, MemAvailable ≥ 500 MB)
 (film+track)        └─ render_segment.sh fx: 1948 filter chain (render_yt.sh + shadow lift) and stream encoding
                          ▼
                 /srv/patefona-tv/segments/<id>.mp4 (+ .json metadata, -sheet.png)
                          ▼
patefona-tv.service = tv-playout.py (supervisor, reads /etc/patefona-tv/state.json every 1 s)
 ├─ ffmpeg #1 -re concat -c copy ─► HLS  /srv/patefona-tv/www/tv/live.m3u8 ─► nginx https://tv.patefona.com/tv/
 └─ ffmpeg #2 -re concat -c copy ─► RTMP rtmp://a.rtmp.youtube.com/live2/<key>  (only if yt.env exists)
```

| Decision | Rationale |
|---|---|
| Render effects offline | Effects render at 0.8–0.9× real time on 2 vCPUs and saturate both cores. They cannot be rendered live on this host. |
| Use `-c copy` for playout | Playout uses less than 1% of one core; the low-priority renderer (`nice 19`) does not interrupt the stream. |
| Use two FFmpeg processes instead of `tee` | A YouTube failure or reconnect does not interrupt HLS, and vice versa. Each process backs off from 2 to 60 seconds and has a watchdog that kills it after 30 seconds without progress. |
| Build a concat list for about 6 hours | Rebuild the list after that. New segments are picked up at the next clip boundary. Clips fade to black, so the roughly 1-second gap occurs on a black frame. |
| Save position in `run/<out>.resume.json` | A service restart resumes at the current clip rather than starting from the first clip. |
| Version the look with `LOOK` in `tv-render.py` | When the look changes, segments are re-rendered and replaced atomically without interrupting playout. |
| HLS flags: `append_list+discont_start+temp_file` | After a restart, segment numbering continues and the playlist includes `#EXT-X-DISCONTINUITY`. Partially written `.ts` files are never served. |
| Serve HLS directly instead of through Cloudflare CDN | The origin serves media directly, in line with the CDN terms. The DNS record is DNS-only; nginx serves the stream from the TV host. |

Use the same format for every segment or concat stream copy will fail: H.264 High@4.0 at 960×720, 25 fps CFR, about 2.3 Mbps (`maxrate 2.5M`, `bufsize 5M`), closed GOP of 50 frames (keyframe every 2 seconds, no scene-cut keyframes), no B-frames, AAC-LC at 128 kbps and 48 kHz stereo, and MP4 faststart. HLS uses 4-second MPEG-TS segments and a playlist of 6 segments.

## Look

The 1948 filter chain matches `render_yt.sh` with a slight lift in deep shadows. After `eq`, it applies `curves=all='0/0.045 0.2/0.25 0.5/0.53 1/1'`. This affects shadows and lower midtones without changing whites. The vignette and frame are added on top, keeping the corners black. In the dark `train1903` scene at 520 seconds, YAVG went from 34 to 39, the 90th percentile from 62 to 68, and the maximum stayed at 191. The alternative `eq=contrast=1.12:brightness=0.03:gamma=1.18` also lifted midtones (YAVG 41), so it is not used.

For an A/B comparison, run `bin/tune-look.sh <film> <t> <dir>`. For a one-off override, use `LOOK_EQ=… LOOK_CURVES=… SCAN_DARK=… render_segment.sh frame|fx …`. When changing the default look, bump `LOOK` in `tv-render.py` and deploy. The timer re-renders the segments.

## Files

| Repository path (under `app/tv/`) | TV host destination or purpose |
|---|---|
| `vps2/bin/render_segment.sh` | `/srv/patefona-tv/bin/`: look and encoding (`fx` / `copy` / `frame`) |
| `vps2/bin/tv-render.py` | Render queue (`patefona-tv-render.service` and its timer) |
| `vps2/bin/tv-playout.py` | Supervisor (`patefona-tv.service`) |
| `vps2/bin/tvctl.py` | State and `tv.json` |
| `vps2/bin/rtmp-selftest.sh`, `recovery-test.sh`, `cpu-sample.sh` | Test the YouTube path against a local sink, process recovery, and CPU use |
| `vps2/bin/tune-look.sh`, `find_offset.py` | A/B look comparison and recovery of the original `-ss` offset from rendered video |
| `vps2/playlist.json` | `/srv/patefona-tv/playlist.json`, overwritten by deploy only with `--playlist` |
| `vps2/nginx/patefona-tv.conf` and `patefona-tv-locations.conf` | `sites-available` (with symlink) and `snippets/`. Installation rolls back if `nginx -t` fails. |
| `vps2/systemd/*` | `/etc/systemd/system/` |
| `tvswitch.sh`, `deploy.sh`, `tv.json` | Local Mac |
| Not in repository | `/etc/patefona-tv/state.json` (mode) and `yt.env` (RTMP key, mode 0600 on the server) |
| `vps2/render_yt.sh`, `fetch_films.sh` | Base 1948 filter and public-domain film download scripts |

Deploy with `app/tv/deploy.sh`. It is idempotent and restarts playout, causing a gap of about 1 second. To replace the active playlist, pass `--playlist`. For a new clip, add an item to `playlist.json`, run `deploy.sh --playlist`, and wait for the timer to render it. Playout picks it up at a clip boundary. A failed render leaves `segments/<id>.failed` with the end of the log. Remove that marker to retry.

## Switching outputs

```sh
app/tv/tvswitch.sh hls                      # HLS only; the website plays HLS
app/tv/tvswitch.sh both --yt-id VIDEO_ID    # Both outputs; the website uses YouTube with HLS fallback
app/tv/tvswitch.sh yt   --yt-id VIDEO_ID    # YouTube only; rc=3 without key or ID unless --force is used
app/tv/tvswitch.sh off                      # Stop playout and remove HLS files
app/tv/tvswitch.sh status                   # Service, outputs, current clip and YouTube readiness
```

| Mode | TV host outputs | `tv.json.mode` | Fallback |
|---|---|---|---|
| `hls` | HLS | `hls` | None |
| `yt` | RTMP | `yt` | None |
| `both` | HLS + RTMP | `yt` if both key and ID are present; otherwise `hls` | `hls` |
| `off` | None | `off` | None |

The supervisor rereads state every second. Switching does not restart the service or interrupt the other output. The script prints JSON and writes it to `app/tv/tv.json`. The same JSON is served at `https://tv.patefona.com/tv/tv.json`. The website can read it directly, so switching does not require redeploying the site.

To leave YouTube, run `tvswitch.sh hls`. To stop all output, run `tvswitch.sh off` or `systemctl disable --now patefona-tv.service patefona-tv-render.timer`. To remove the nginx host, remove the symlink `/etc/nginx/sites-enabled/patefona-tv.conf` and run `nginx -t && systemctl reload nginx`. This does not affect other nginx virtual hosts.

## Website contract (`tv.json`)

```json
{"mode": "hls", "hls": "https://tv.patefona.com/tv/live.m3u8", "yt_video_id": null,
 "yt_channel_id": null, "fallback": null, "outputs": ["hls"], "updated": "2026-11-29T22:26:54Z"}
```

| Field | Meaning |
|---|---|
| `mode` | `hls`, `yt`, or `off`: what the website should display |
| `hls` | Playlist URL, or `null` when HLS is not being published |
| `yt_video_id` | Live video ID for `https://www.youtube-nocookie.com/embed/<id>?autoplay=1&mute=1` |
| `yt_channel_id` | Alternative: `https://www.youtube.com/embed/live_stream?channel=<UC…>`, stable across broadcasts |
| `fallback` | `hls` or `null`: what to use if the YouTube player reports an error or goes offline |
| `outputs` | Outputs the TV host is actually publishing |

Safari and iOS use native `<video src=m3u8>`; other clients use hls.js (`liveSyncDurationCount: 3`). Default retries handle `EXT-X-DISCONTINUITY` and a restart of about 1 second. YouTube uses a plain iframe with no overlays on the player; the effects are already baked into the video. `/tv/now.json` reports the current clip (`id`, `title`, `duration`), about 15–25 seconds ahead of the delayed HLS picture. CORS uses `Access-Control-Allow-Origin: https://patefona.com`: M3U8 and JSON responses are `no-cache`, TS responses are `max-age=60`, and OPTIONS returns 204. For `www.patefona.com` or a preview domain, add the origin to `patefona-tv-locations.conf`.

## HTTPS and DNS (configured 2026-11-29)

The `tv.patefona.com` A record points to `<TV_ORIGIN_IP>` and is DNS-only in Cloudflare. The Let's Encrypt certificate is under `/etc/letsencrypt/live/tv.patefona.com/`. Renewal uses `certbot.timer`, a deploy hook that reloads nginx, and the `/var/www/acme` webroot via `/.well-known/acme-challenge/`. nginx serves `tv.patefona.com` on `:443 ssl http2`. `http://tv.patefona.com` redirects to HTTPS with 301. `http://<TV_ORIGIN_IP>/tv/` is plain HTTP for debugging.

## YouTube (optional output)

1. In YouTube Studio, go to **Go live → Stream** and configure a persistent stream key. Turn off auto-stop for 24/7 operation.
2. On the TV server, create the file with `install -m 600 -o root -g root /dev/null /etc/patefona-tv/yt.env`. Use an editor to add `YT_STREAM_KEY=…` and, optionally, `YT_RTMP_URL=rtmps://a.rtmps.youtube.com/live2`. Do not put the key on the SSH command line. If the file is not owned by root with mode 0600, the YouTube output refuses to start.
3. Run `app/tv/tvswitch.sh both --yt-id VIDEO_ID` or supply `--yt-channel UC…`. After rotating the key, run `ssh "${TV_SSH_HOST:?}" /srv/patefona-tv/bin/tvctl.py reload-yt` to restart only the YouTube output.

The key is replaced by `<key>` in logs; only root can see it in `ps`. YouTube accepts 960×720 and displays the 4:3 picture with pillarboxing. The 2.5 Mbps bitrate is within the recommended range for 720p.

## Measured bandwidth and resource limits

| Metric | Value |
|---|---|
| HLS per viewer | Measured 2.52 Mbit/s over a 6-segment window: about 1.13 GB/hour or 27 GB/day |
| RTMP to YouTube | Steady 2.5 Mbit/s: about 27 GB/day or 0.8 TB/month, independent of the YouTube audience size |
| Port capacity | Roughly 35 HLS viewers at 100 Mbit/s or 350 at 1 Gbit/s, subject to the hosting plan's limits |
| Playout CPU | 0.87% of one core for HLS while rendering under full load; 1.01× speed, zero dropped frames |
| Rendering speed | Effects: 0.82–0.91× real time (t2: 271 seconds of content in 297 seconds; t3: 171 in 208). An hour on air takes about 1.1–1.2 hours to render. The old `render_yt.sh` (CRF20, medium preset) ran at about 1.6×. |
| Disk | About 1.1 GB per hour of content in `segments/`. The roughly 24-second HLS window cleans itself up. |
| RAM | About 250 MB for rendering and 55 MB for playout (cgroup measurements) |

One host is a single point of failure. If the audience grows, add a second origin or a self-managed cache rather than routing HLS through Cloudflare. The default 9-clip playlist loops for roughly 35 minutes.
