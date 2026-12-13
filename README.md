<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/brand/header-dark.svg">
  <img src="assets/brand/header-light.svg" width="820" alt="Patefona: 24/7 radio and experimental late-1940s KVN-49 television from public-domain shellac and film. patefona.com and runs on Bernstein.">
</picture>

<p>
  <a href="https://github.com/sipyourdrink-ltd/bernstein"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/badge-runs-on-dark.svg">
    <img src="assets/brand/badge-runs-on-light.svg" height="20" alt="runs on Bernstein">
  </picture></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-blue.svg" height="20" alt="License: Apache-2.0"></a>
</p>
</div>

24/7 non-commercial radio of public-domain 78 rpm records mixed with music tied to scenes in novels, late-1940s KVN-49 HLS television, and stateless MCP server powering **[patefona.com](https://patefona.com)** (admitted public-domain and open-licensed recordings; the catalogue holds `720` book scenes and `31` curated shelves).

This repository contains the station engine and DSP filters, the React 18 and TypeScript receiver in `src/`, the legacy WebGL/Web Audio cabinet in `app/site/`, deployment units, and a 5-track public-domain fixture under `examples/`. Audio archives and production schedules live outside Git.

---

## Architecture

```
examples/ or host library
  ├─ station.json + catalog.json + jingles.json
  │     │
  │     ▼
  ├─ Deterministic Clock (app/rotator/)
  │     ├─ SHA-256 hash-chained slots & day heads from epoch
  │     ├─ Seeded weighted draw: key = -ln(u)/w, daypart & 7/14-day burn guards
  │     ├─ 1/16 s binary-exact qsin crossfades + :00 Greenwich pips & :30 Westminster chimes
  │     └─ Companion bernstein-broadcast manifests (examples/bernstein-*.json) for asrun.jsonl & run-receipt/v1 attestation
  │
  ├─ Radio Playout & DSP Bus (app/radio/)
  │     ├─ Static cue/LUFS gain + mono/antiphase layout repair → f32le PCM
  │     ├─ Clean mount (/radio.mp3): -17 LUFS target, 28 Hz HPF, 4× oversampled -1.5 dBTP limiter
  │     ├─ Valve mount (/radio-warm.mp3): sample-aligned 4× asymmetric tanh 1926 tube stage + 12 kHz shelf
  │     ├─ Kids 0+ mount (/radio-kids.mp3) + CF-IPCountry EU/World rights-scope edge router
  │     └─ Aircheck monitor (silencedetect JSONL + Prometheus metrics)
  │
  ├─ Late-1940s KVN-49 Television (app/tv/)
  │     ├─ Offline segment renderer (nice 19): shadow-lifted kinescope curve, scanlines, corner bug
  │     └─ Dual -c copy supervisor (<1% CPU): live.m3u8 (960×720 H.264) + audio.m3u8 (AAC-LC 128k)
  │
  └─ React Receiver & Stateless MCP (src/ · app/site/ · app/mixer/)
        ├─ Radio and HLS playback, shared 6-stage Web Audio Background Mode
        ├─ Stateless Streamable HTTP MCP (POST /mcp, SEP-1649 /.well-known/mcp.json, stdlib + cryptography for local Ed25519 verification)
        └─ Quota-guarded literary shelf mixer (/api/mix) + HMAC-SHA256 double opt-in (/api/mix/subscribe)
```

### Technical Subsystems

| Subsystem | Implementation | Key Invariants |
|---|---|---|
| **Deterministic Broadcast Clock** | `app/rotator/rotator.py` (+ compatible [`bernstein-broadcast`](https://github.com/sipyourdrink-ltd/bernstein-addons) manifests in `examples/bernstein-*.json`) | `app/rotator/rotator.py` drives the live station schedules today: identical manifests produce byte-identical `YYYY-MM-DD.json` schedules SHA-256 chained from genesis, with `nocturne` (`00:00–06:00`, `LRA ≤ 13.5 LU`, `I ≤ -14 LUFS`) and `anti_jolt` guards. Companion `examples/bernstein-*.json` manifests target the external `bernstein-broadcast` plugin for `asrun.jsonl` reconciliation and Ed25519 `run-receipt/v1` day attestation. |
| **`-17 LUFS` Master Bus & 1926 Valve Stage** | `app/radio/playout.py`, `app/radio/analyze.py`, `app/radio/timemarks.py` | Pre-measured cue points and integrated loudness (`ebur128`); 4× oversampled true-peak ceiling at `-1.5 dBTP`; parallel sample-aligned asymmetric `tanh` even-harmonic saturation (`+0.05 LU` level-matched); deterministic sine/resonator synthesis for `:00` / `:30` time marks. |
| **Now-playing metadata** | `app/radio/playout.py`, `app/radio/test_metadata.py` | Icecast and the now-playing JSON share the recording title. Playout appends the linked book or author when available and reserves room for association credits before shortening a long recording name. |
| **6-Stage Background Mode** | `src/lib/useRadio.ts`, `app/site/js/background-eq.js` | Client-side Web Audio API externalization chain for reading/work: Mid/Side matrix, ITD + head-shadow crossfeed, air-absorption high shelf, early reflections, velvet-noise room IR convolution, and gentle bus compression. |
| **KVN-49 HLS Television** | `app/tv/vps2/bin/`, `src/lib/useTvHls.ts`, `app/site/js/crt-webgl.js`, `app/site/js/tv-hls.js` | Effects are baked offline (`H.264 High@4.0`, closed 2 s GOP, `AAC-LC 128k`) so live `ffmpeg -re -c copy` playout uses `<1%` of one core and survives restarts via `resume.json` + `#EXT-X-DISCONTINUITY`. |
| **Stateless MCP Server** | `app/mixer/mcp_server.py`, `server.json`, `app/site/.well-known/mcp.json` | Python stdlib JSON-RPC 2.0 handler (`2025-06-18` / `2025-03-26` / `2024-11-05`) plus `cryptography` for local Ed25519 receipt verification, exposing 8 tools (`now_playing`, `list_streams`, `setup_device`, `search_archive`, `get_schedule`, `curate_for_activity`, `get_broadcast_receipt`, `verify_day_receipt`), 2 resources, and 2 prompts. |

---

## React receiver

Use Node.js 24 and pnpm 11.25.0, the versions used by CI. Start Vite from the repository root and open the local URL it prints.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

`/` opens `/air`. The other main views are `/shelf`, `/find`, `/studio`, `/showcase`, `/hanukkah` and `/about`. Individual shelves use `/shelf/:id`. The About view also has client routes for `/credits`, `/privacy`, `/terms`, `/pricing` and `/streams`. The router accepts older links such as `/#shelf` and `/#tv1948`.

A static host needs to serve `index.html` for direct visits to receiver views and keep streams and assets on their own paths. The repository’s Caddy configuration forwards direct `/mcp` requests to the protocol server. The receiver’s MCP guide is at `/about?tab=mcp`. Existing `/#mcp` bookmarks open the same guide. [Caddy routes](app/deploy/patefona.caddy)

Run the type, React and legacy checks and build `dist/`, then run Chromium against the production preview.

```sh
pnpm check
pnpm exec playwright install --with-deps chromium
pnpm test:e2e
```

The production build registers `/sw.js` at the site root. The worker keeps the app shell, install manifest and icons available offline. Live radio and video streams require a network connection.

## Quickstart (Offline, 5-Track Public-Domain Fixture)

Requires **Python 3.12+** (and `pytest` to run the test runner; `ffmpeg`/`ffprobe` optional for live audio-render tests, `node` optional for the localization gate). No API keys or network access are needed.

```sh
# 1. Run the full unit, integration, and 5-track fixture test suite
pytest

# 2. Compile and verify a 3-day deterministic hash-chained schedule from examples/
python3 -I app/rotator/rotator.py \
  --station examples/station.json \
  --catalog examples/catalog.json \
  --out /tmp/patefona-example-schedule \
  build --days 3 --from 2026-12-01

python3 -I app/rotator/rotator.py \
  --station examples/station.json \
  --catalog examples/catalog.json \
  --out /tmp/patefona-example-schedule \
  verify

# 3. Inspect what airs at a given UTC timestamp and run the habitual-listener audit
python3 -I app/rotator/rotator.py \
  --station examples/station.json \
  --catalog examples/catalog.json \
  --out /tmp/patefona-example-schedule \
  now --at 2026-12-01T19:30:00Z

# 4. Run the bilingual UI localization & hardcoded-Cyrillic gate (requires Node.js)
node app/site/test_i18n.mjs
```

### Companion Manifests for `bernstein-broadcast`

While `app/rotator/rotator.py` compiles and verifies the live schedules in this repository (`app/deploy/schedule_keeper.py`), `examples/bernstein-station.json` and `examples/bernstein-catalog.json` expose the same 5-track public-domain fixture in [`bernstein-broadcast`](https://github.com/sipyourdrink-ltd/bernstein-addons) schema for external schedule compilation, `asrun.jsonl` reconciliation, and Ed25519 `run-receipt/v1` day attestation:

```sh
bernstein-broadcast compile --station examples/bernstein-station.json --out /tmp/patefona-bernstein --days 3
bernstein-broadcast verify  --station examples/bernstein-station.json --out /tmp/patefona-bernstein
```

---

## Repository Layout

| Path | Purpose |
|---|---|
| `app/rotator/` | Deterministic hash-chained schedule compiler, `qsin` crossfade planner, nocturnal guards, and listener-overlap auditor. |
| `app/radio/` | Continuous `f32le` Icecast playout engine, `-17 LUFS` / valve DSP filter graph, Kids 0+ curator, cue/LUFS analyzer, shellac declicker, synthetic `:00`/`:30` time-mark generator, and silence monitor. |
| `app/tv/` | 24/7 late-1940s KVN-49 kinescope HLS & optional RTMP playout supervisor, offline FFmpeg renderer, systemd units, and nginx origin config. |
| `app/mixer/` | Stateless Streamable HTTP MCP server (`POST /mcp`), quota-guarded `/api/mix` server, and Resend HMAC-SHA256 double opt-in handler. |
| `src/` | React and TypeScript receiver, routes, radio and HLS playback, service worker and Vitest tests. |
| `public/` | Static catalogue data, icons, the install manifest and the `PT Serif` / `PT Sans Narrow` fonts under `OFL-1.1`, copied into the React build. |
| `e2e/` | Playwright tests for the built receiver, including playback, navigation and offline behavior. |
| `app/site/` | Legacy ES-module receiver with 3 cabinets × 3 eras, WebGL barrel-CRT shader, shared 6-stage Background Mode EQ, legacy service worker, compatibility tests and SEP-1649 `/.well-known/mcp.json`. |
| `app/deploy/` | Unprivileged `cap_drop: [ALL]` Docker Compose stack, CF-IPCountry EU/World Icecast geo-proxy, Caddy edge config, and atomic `rsync` deploy script. |
| `examples/` | Self-contained 5-track public-domain literary catalog & station manifests (`patefona` and `bernstein-broadcast` schemas). |
| `tests/` | End-to-end integration tests exercising `examples/` across the rotator, DSP playout, Kids filter, and stateless MCP server. |

---

## License & Security

- **Code:** [Apache License 2.0](LICENSE). Bundled third-party font and shader notices are documented in [`NOTICE`](NOTICE) and [`app/site/THIRD_PARTY.md`](app/site/THIRD_PARTY.md).
- **Security & Attribution Reports:** See [`SECURITY.md`](SECURITY.md) (`concerns@patefona.com`).
