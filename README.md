# Patefona Broadcast Kit

Patefona is a self-hosted toolkit for internet radio and TV.
Build a radio schedule from your catalogue, process the audio and stream MP3 through Icecast.
Turn a film playlist into a continuous HLS channel.
Listeners can tune in with a web receiver. Model Context Protocol (MCP) clients can query the schedule and verify signed broadcast receipts.

**[Build your first schedule offline](#quickstart-offline-5-track-public-domain-fixture)** with Python 3.12+.
The [five-track example](examples/README.md) uses metadata only. It needs no audio files or network access.

[Radio setup](app/radio/README.md) · [Internet radio displays](docs/standalone.md) · [TV setup](app/tv/README.md) · [Web receiver](#react-receiver) · [MCP](docs/mcp.md) · [Kit releases](docs/kit-release.md) · [Changelog](CHANGELOG.md)

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/brand/header-dark.svg">
  <img src="assets/brand/header-light.svg" width="820" alt="Patefona, the reference station for archival radio and experimental 1948 television at patefona.com.">
</picture>

<p>
  <a href="https://github.com/sipyourdrink-ltd/bernstein"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/badge-runs-on-dark.svg">
    <img src="assets/brand/badge-runs-on-light.svg" height="20" alt="runs on Bernstein">
  </picture></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-blue.svg" height="20" alt="License: Apache-2.0"></a>
</p>
</div>

**[patefona.com](https://patefona.com) is the reference station.** Alex Chernysh curates its non-commercial 24/7 radio and late-1940s KVN-49 TV channel.
The station pairs public-domain 78 rpm records with music tied to scenes in novels.
Its [catalogue](public/data/catalog.json) lists 720 book scenes and 31 curated shelves.

## Quickstart (Offline, 5-Track Public-Domain Fixture)

Run this from the repository root in a POSIX shell with **Python 3.12+** and time zone data for `Europe/Moscow`.
The scheduler uses the Python standard library and needs no audio files, API keys or network access.

```sh
patefona_out=$(mktemp -d)
patefona_example() {
  python3 -I app/rotator/rotator.py \
    --station examples/station.json \
    --catalog examples/catalog.json \
    --out "$patefona_out" "$@"
}

patefona_example build --days 3 --from 2026-12-01
patefona_example verify
```

Look for **`✅ verified 3 files`**. The verifier checks the hash chain and compares each day with a fresh replay.

In the same shell, inspect a slot and audit repeats. Expect Bach’s Cello Suite No. 1 at the sample time.
The audit warns about repeats because the example has only five tracks.

```sh
patefona_example now --at 2026-12-01T19:30:00Z
patefona_example audit
```

### Optional checks

- On Linux, run `python3 -m pytest -q` with pytest, `ffmpeg`, `ffprobe` and `rsync` installed.
  The Icecast integration test also needs `icecast2`. See the [CI workflow](.github/workflows/ci.yml) for the Python and pytest versions.
- Run `node app/site/test_i18n.mjs` with Node.js 24 to check the legacy receiver’s Russian and English strings.

### Companion Manifests for `bernstein-broadcast`

The [schedule keeper](app/deploy/schedule_keeper.py) uses Patefona’s own rotator.
If you have the external [`bernstein-broadcast`](https://github.com/sipyourdrink-ltd/bernstein-addons) command installed, the same five tracks are available in `examples/bernstein-station.json` and `examples/bernstein-catalog.json`.
These manifests support external schedule compilation, `asrun.jsonl` reconciliation and Ed25519 `run-receipt/v1` day attestation.

```sh
bernstein-broadcast compile --station examples/bernstein-station.json --out /tmp/patefona-bernstein --days 3
bernstein-broadcast verify  --station examples/bernstein-station.json --out /tmp/patefona-bernstein
```

## Architecture

**Radio.** Measure cue points and loudness, then compile a schedule from the [station rules](examples/station.json) and [catalogue](examples/catalog.json).
[Playout](app/radio/playout.py) applies digital signal processing (DSP), crossfades and time marks before encoding clean and warm MP3 streams.
The reference station also has Kids, EU and World selections.

**TV.** A separate [playlist](app/tv/vps2/playlist.json) sets the running order.
The [renderer](app/tv/vps2/bin/tv-render.py) prepares segments offline.
The [playout supervisor](app/tv/vps2/bin/tv-playout.py) writes HLS playlists for video (`live.m3u8`) and audio (`audio.m3u8`) and supports optional RTMP output.

**Reception.** The [React receiver](#react-receiver) plays the streams.
Use the [MCP server](docs/mcp.md) to query now-playing metadata, search the archive or retrieve a schedule.
[Stream checks](ops/streams/README.md) sample public endpoints. The [aircheck monitor](app/radio/aircheck.py) detects silence at the Icecast mounts.

**Broadcast receipts.** The external `bernstein-broadcast` tool can sign a daily radio receipt.
Use `get_broadcast_receipt` to compare scheduled and logged plays when a receipt is available.
[`verify_day_receipt`](app/mixer/mcp_server.py) checks the journal and signature against a pinned Ed25519 public key.
This authenticates the recorded events. Verify playback separately.

**For your own station**, supply media and hosting, review rights in each territory and adapt the reference domains, paths and stream settings.
The station’s recordings, films and live schedules are managed separately.

### Embed the current radio programme

A station page can show the latest World playout declaration with a plain image.

```html
<img src="https://mcp.patefona.com/nowplaying-world.svg" width="512" height="88"
     alt="Patefona World radio programme" referrerpolicy="no-referrer">
```

Use `nowplaying-eu.svg` or `nowplaying-kids.svg` for the other services. Each
image shows the region, programme and UTC slot end. Reload to refresh the
snapshot. An image proxy may cache it beyond that time. The badge reports
playout metadata and makes no claim about received audio.

The mixer reads the matching JSON feed from `patefona-web:8080` on the
[Compose network](app/deploy/compose.yaml). A missing or mismatched region,
response age of 90 seconds or more, inactive music slot, replacement or
unreadable feed yields **Unavailable**. No other channel supplies a fallback.

### Technical Subsystems

| Subsystem | Implementation | Key Invariants |
|---|---|---|
| **Deterministic Broadcast Clock** | `app/rotator/rotator.py` and companion [`bernstein-broadcast`](https://github.com/sipyourdrink-ltd/bernstein-addons) manifests in `examples/bernstein-*.json` | Identical inputs produce byte-identical, SHA-256 chained `YYYY-MM-DD.json` schedules. The seeded draw accounts for time of day and 7/14-day repeats. The clock plans crossfades in 1/16 s steps and applies `nocturne` (`00:00–06:00`, `LRA ≤ 13.5 LU`, `I ≤ -14 LUFS`) and `anti_jolt` guards. |
| **`-17 LUFS` Master Bus & 1926 Valve Stage** | `app/radio/playout.py`, `app/radio/analyze.py`, `app/radio/timemarks.py` | The clean bus uses measured loudness (`ebur128`), a 28 Hz high-pass filter and a 4× oversampled limiter at `-1.5 dBTP`. The sample-aligned warm path adds asymmetric `tanh` saturation and a 12 kHz low-pass filter. Synthesised pips and chimes mark `:00` and `:30`. |
| **Now-playing metadata** | `app/radio/playout.py`, `app/radio/test_metadata.py` | Icecast and the now-playing JSON share the recording title. Playout appends the linked book or author when available and reserves room for association credits before shortening a long recording name. |
| **6-Stage Background Mode** | `src/lib/useRadio.ts`, `app/site/js/background-eq.js` | Client-side Web Audio API externalization chain for reading/work: Mid/Side matrix, ITD + head-shadow crossfeed, air-absorption high shelf, early reflections, velvet-noise room IR convolution, and gentle bus compression. |
| **KVN-49 HLS Television** | `app/tv/vps2/bin/`, `src/lib/useTvHls.ts`, `app/site/js/crt-webgl.js`, `app/site/js/tv-hls.js` | Effects are baked offline (`H.264 High@4.0`, closed 2 s GOP, `AAC-LC 128k`) so `ffmpeg -re -c copy` can stream without re-encoding. The supervisor tracks the current clip in `<out>.resume.json` and marks restarts with `#EXT-X-DISCONTINUITY`. |
| **Stateless MCP Server** | `app/mixer/mcp_server.py`, `server.json`, `app/site/.well-known/mcp.json` | Python stdlib JSON-RPC 2.0 handler ([2026-07-28 and legacy protocols](docs/mcp.md)) plus `cryptography` for local Ed25519 receipt verification, exposing 8 tools (`now_playing`, `list_streams`, `setup_device`, `search_archive`, `get_schedule`, `curate_for_activity`, `get_broadcast_receipt`, `verify_day_receipt`), 2 resources, and 2 prompts. |

## React receiver

Use Node.js 24 and pnpm 11.25.0, the versions used by CI. Start Vite from the repository root and open the local URL it prints.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

`/` opens `/air`. Select **Tune in** (**Включить эфир**) to start playback.
Live streams and hosted media require a network connection.
Vite proxies the [listed radio and media paths](vite.config.ts) to `https://patefona.com` by default.
To preview your own radio station, set `PATEFONA_PREVIEW_ORIGIN` to its origin before starting Vite.
Production radio requests use same-origin paths. Native AM radio needs a separate `/radio-am` stream.

TV streams and programme metadata use absolute URLs, independent of the Vite proxy.
For your own TV channel, set `TV_HLS_URL`, `TV_AM_HLS_URL` and `TV_NOW_URL` in
[src/lib/useNowPlaying.ts](src/lib/useNowPlaying.ts) before building the receiver.

The other main views are `/shelf`, `/find`, `/studio`, `/showcase` and `/about`. Individual shelves use `/shelf/:id`.
Radio and Music Box offer a 15/30/60-minute sleep timer. It follows the listening session
while browsing shelves; an active timer can also be cancelled from the listening bar.
The deadline is checked again when a suspended tab wakes. Reloading the page or switching
to television clears the timer.

Studio includes an optional [programme code by sound](docs/broadcast-code.md): send a short
public radio ID to a second phone. The codec loads only after the sound button is pressed.
For separately prepared TV clips, the [ntsc-rs workflow](docs/tv-analog.md) adds a controlled
VHS look offline and preserves the existing playout format.

Existing links to the archived exhibition at `/hanukkah` still work.
The About view also has client routes for `/credits`, `/privacy`, `/terms`, `/pricing` and `/streams`.
The router accepts older links such as `/#shelf` and `/#tv1948`.

Serve the [localized home pages](docs/home-locales.md) at `/zh-hans/` and `/hi/` from their own directories before applying the `index.html` fallback for receiver views.
Keep streams and assets on their own paths.
The [Caddy configuration](app/deploy/patefona.caddy) forwards direct `/mcp` requests to the protocol server.
The receiver’s MCP guide is at `/about?tab=mcp`. Existing `/#mcp` bookmarks open the same guide.

Run the type, React and legacy checks and build `dist/`, then run Chromium against the production preview.

```sh
pnpm check
pnpm exec playwright install --with-deps chromium
pnpm test:e2e
```

The production build registers `/sw.js` at the site root. The worker keeps the app shell, install manifest and icons available offline.

For bilingual editorial changes, edit [the page templates](app/site/js/pages.js) or their copy inputs.
Run [`node scripts/sync-editorial-copy.mjs`](scripts/sync-editorial-copy.mjs) to regenerate the [React snapshots](src/content/).

---

## Repository Layout

| Path | Purpose |
|---|---|
| `app/rotator/` | Deterministic hash-chained schedule compiler, `qsin` crossfade planner, nocturnal guards, and listener-overlap auditor. |
| [`app/radio/`](app/radio/README.md) | Continuous `f32le` Icecast playout engine, `-17 LUFS` / valve DSP filter graph, Kids 0+ curator, cue/LUFS analyzer, shellac declicker, synthetic `:00`/`:30` time-mark generator, and silence monitor. |
| [`app/tv/`](app/tv/README.md) | 24/7 late-1940s KVN-49 kinescope HLS & optional RTMP playout supervisor, offline FFmpeg renderer, systemd units, and nginx origin config. |
| `app/mixer/` | Stateless Streamable HTTP MCP server (`POST /mcp`), quota-guarded `/api/mix` server, and Resend HMAC-SHA256 double opt-in handler. |
| `src/` | React 18 and TypeScript receiver, routes, radio and HLS playback, service worker and Vitest tests. |
| `public/` | Static catalogue data, icons, the install manifest and the `PT Serif` / `PT Sans Narrow` fonts under `OFL-1.1`, copied into the React build. |
| `e2e/` | Playwright tests for the built receiver, including playback, navigation and offline behavior. |
| `app/site/` | Legacy ES-module receiver with 3 cabinets × 3 eras, WebGL barrel-CRT shader, shared 6-stage Background Mode EQ, legacy service worker, compatibility tests and SEP-1649 `/.well-known/mcp.json`. |
| `app/deploy/` | Unprivileged `cap_drop: [ALL]` Docker Compose stack, CF-IPCountry EU/World Icecast geo-proxy, Caddy edge config, and atomic `rsync` deploy script. |
| `ops/` | [Public receiver checks](ops/streams/README.md) and [frontend release and rollback](docs/site-release.md). |
| `examples/` | Self-contained 5-track public-domain literary catalog & station manifests (`patefona` and `bernstein-broadcast` schemas). |
| `tests/` | End-to-end integration tests exercising `examples/` across the rotator, DSP playout, Kids filter, and stateless MCP server. |

---

## License & Security

| Topic | Where to look |
|---|---|
| Code | [Apache License 2.0](LICENSE), [`NOTICE`](NOTICE) and [third-party notices](app/site/THIRD_PARTY.md) for bundled components. |
| Recordings | Public-domain and open-licensed recordings have separate terms. The [radio credits](public/data/radio-credits.json) list sources, licence status and available attribution. |
| Contributions | [Submission and rights guidelines](CONTRIBUTING.md). |
| Security, privacy or attribution concerns | Report privately to `concerns@patefona.com` as described in [`SECURITY.md`](SECURITY.md). |
