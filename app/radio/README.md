# radio (v2): Icecast stream of public-domain and free-licence recordings

TL;DR: the same deterministic rotator, fed with an audio catalog of Wikimedia Commons files instead of video embeds. One encoder process keeps the Icecast connection open, and every slot is cut to its scheduled length. Each file is measured once (`analyze.py`); playout applies static gain, cue points and channel repairs from that data.

Rule (EU composition rule; Icecast only): every composer, lyricist and credited arranger died ≤ current year − 71 (`PD_DEATH_YEAR`, life + 70; 1955 in 2026), or the work is traditional / anonymous and published ≤ `PD_DEATH_YEAR`; the US «written ≤ current year − 100» date test alone admits nothing. Recordings come from Wikimedia Commons (PD / CC0 / CC BY / CC BY-SA, `rights_scope: "world"`) and public-domain archival 78 RPM transfers (published ≤ 1925 → `"world"`; 1926–1962 EU-PD recordings → `"eu"`, Icecast only, never YouTube).

## Pipeline (run from `app/`)

| Step | Command | Output |
|---|---|---|
| 1. find | `python3 -I radio/sources.py find` · `associate` | `radio/data/candidates.json` (Wikidata P51 + Commons search, licence and age checked) |
| 2. review | `python3 -I radio/sources.py review` · `accept ID…` · `accept --reject ID…` | `radio/data/review.json` |
| 3. fetch | `python3 -I radio/sources.py fetch` | `radio/library/` (sha1-verified downloads, untrusted data) + `radio/data/fetched.json` |
| 4. analyse | `python3 -I radio/analyze.py` (`--report` for a summary) | `radio/data/audio.json`: loudness, true peak, cue in/out, channel layout (cached by size+mtime) |
| 5. catalog | `python3 -I radio/sources.py catalog [--stage DIR]` | `radio/data/catalog.json` (slot = cued span), `radio/station.json` = `rotator/station.json` + `radio/station.overlay.json`, `site/data/radio-credits.json` |
| 7. schedule | `python3 -I rotator/rotator.py --station radio/station.json --catalog radio/data/catalog.json --out radio/data/schedule build --days 21` | hash-chained day files |
| 8. icecast | `python3 -I radio/run_icecast.py` | local server, 127.0.0.1:8000, passwords in `/private/tmp/ra-icecast/secrets.json` |
| 9. playout | `python3 -I radio/playout.py --icecast` | `http://127.0.0.1:8000/radio.mp3` + `radio/data/nowplaying.json` |

Commons can replace a recording under the same filename. `fetch` compares the candidate SHA-1 with the digest in `fetched.json` before reusing a file. It verifies a new download before replacing the old file. Existing skip records still suppress downloads.

`catalog` omits Commons recordings with stale or missing digests from playback and credits. It uses the probed duration alone when the local file's size or modification time differs from the cached analysis, or when the file is unavailable. Run `analyze.py` after a refresh to update cues and loudness. These checks do not rehash the library or change host-measured archival sides.

Deploy: `deploy/sync.sh` (library → catalog → code → schedule → library cleanup; `--data-only-site` skips the page code). On the host the `scheduler` container (`deploy/schedule_keeper.py`) keeps both schedules ≥ 14 days ahead. It only appends days: it refuses when the jingle manifest is missing or a rebuild would change an already deployed day (inputs changed without a sync).

Radio-only settings (`dsp`, `xfade`, per-program `wide` and `max_track_s`) live in `radio/station.overlay.json`, a JSON Merge Patch (RFC 7396: `null` deletes a key). `catalog` rebuilds `radio/station.json` and lays the overlay on top: edit the overlay, not station.json. A program widened to `"*"` (own pools under 12 h) drops `wide` (empty over a `"*"` core) and gets it back once its own pools grow. `test_sources.StationOverlay` checks that the rebuild matches the committed station.json byte for byte.

Repeat control (`rotator/rotator.py`, `audit` subcommand): a seeded weighted draw replaces strict LRU. Themed radio programs take 40 % of their slots from the whole shelf (`"wide": {"share": 0.4}`, the 60/40 mix); the site uses `"share": "auto"`. Radio, 29 days, full 285 h archive (4,614 recordings; 480 s daytime track cap, night programs watched/spooky/sheep keep 1200 s): across daytime and evening 3-hour windows (`06:00–24:00`), a listener hears 3 % repeats within 7 days (2–4 % per window on EU, 4–9 % on World) with 0 % day-over-day same-hour overlap, and 14 % repeats across a 10-hour daytime span (`08:00–18:00`). Small curated nocturnal pools (`00:00–06:00`, 57–69 tracks) repeat more often by design (23 % unweighted 24 h mean; the initial 42 h build on 2026-11-29 before the 78 RPM archive landed was 45 %).

## Admission rules
- Licence: Commons PD / PD-* / CC0 / CC BY / CC BY-SA (living CC BY composers excluded by the composition rule); archival 78 RPM transfers published ≤ 1925 (`rights_scope: "world"`) or 1926–1962 (`rights_scope: "eu"`, EU 70-year non-revival cutoff). NC, ND and GFDL-only are rejected.
- Work (EU rule): every composer (`P86`), lyricist (`P676`) and credited arranger died ≤ `PD_DEATH_YEAR` (life + 70), or traditional / anonymous published ≤ `PD_DEATH_YEAR` (`radio/data/work-authors.json` holds human-checked entries). Unknown or ambiguous author → review (not admitted).
- Match: the work's own Wikidata audio (P51) → auto; a Commons search hit → human review; archival 78 RPM sides → deduped across transfers by matrix/title+performer, gated for duration (60–600 s), >50 % silence, runaway clipping and hard 16 kHz lossy cliffs.
- Pronunciation clips and files under 300 KB are rejected.
- Pools: archival 78 RPM sides join `S78-<program>` (added to that program's pools); a recording no playlist holds goes to the radio-only `SHELF` playlist; associations also ride in every playlist that holds one of their scenes.

## Slots and sound
- music: from `cue_in`, static gain to `dsp.target_lufs` (station.json: −17 LUFS) capped so the bus limiter shaves at most `dsp.max_limit_db` (3 dB); never-analysed files fall back to one-pass loudnorm. Decoder → encoder PCM is f32le, so boosted peaks reach the limiter instead of clipping.
  - Layout repair (always stereo out, never an implicit −3 dB upmix): 1-channel files and `mono` become L=R at unchanged loudness (uncorrelated noise −3 dB); `antiphase` flips one channel (mono speakers would cancel it); `one_channel_*` copies the live channel (−3 dB, since both sides now carry it); `wide` gets gentle crossfeed. Measured on real files: every layout lands within ±3 LU of target on 45 s excerpts, true peak ≤ −1.5 dBTP.
  - Fades: 0.03 s de-click at a cued start, 0.4 s when joining mid-track; 0.25 s at a natural end, 2.5 s only when the slot cuts the file. These stay wherever nothing overlaps.
- crossfade (`station.json` `xfade`, radio only): the schedule itself encodes the overlap. Item i+1 starts at `t_i + d_i − x` (field `x`; a padded jingle also carries `xf`, the fade length over its real tail), so the top of the hour still lands on the clock. Playout writes item i only up to the next start, keeps its last x s as a carry and mixes it sample-wise into item i+1's head. Both sides fade with `curve` = `qsin` (equal power: uncorrelated sum flat at 0.00 dB, against +2.47 dB for ffmpeg `log`). A schedule without `x` plays byte-identically to the pre-xfade playout.
- track cap: `rules.max_track_s` (1200) for the station; a program's own `max_track_s` overrides it (daytime programs ≤ 600 s, night watched/spooky/sheep keep 1200).
- master bus (encoder): 28 Hz high-pass + look-ahead peak limiter at `dsp.limit_db` (−1.5 dB), run at 4× oversampling so the ceiling holds as true peak; no loudness-war compression.
- second mount `/radio-warm.mp3` (tube-style sound, same encoder, sample-aligned): the clean bus → 4× oversampled asymmetric tanh saturation (even harmonics) + low-mid lift, treble shelf, 12 kHz roll-off; level-matched (+0.05 LU on 8 excerpts). `dsp.warm: false` turns it off. Edge route: `deploy/patefona.caddy` `@stream`.
- health: `playout.py --health` (the compose healthcheck) passes while Icecast reports a source on the mount; SIGTERM leaves through `finally`.
- jingle: custom files from `site/jingles/`, 1 LU above music; when absent, playout synthesises a soft two-tone chime automatically.
- time marks (`station.overlay.json` `time_marks`, since 2026-11-30): the signals listeners already know.
  - :00: the six pips of the Greenwich Time Signal (BBC since 1924, also used as time signals in Soviet and Russian broadcasting). Five short 1 kHz pips (0.1 s) on :59:55–:59:59, then the sixth, long one (0.5 s), whose start is the hour. A slow tick-tock leads into them. The ID follows 1 s later.
  - :30: the half-hour of the Westminster Quarters (Cambridge chimes, 1793; Big Ben since 1859; public-domain melody): eight notes, the first on the half hour, after the clock's tick. The :30 is the full hour in India, Sri Lanka, Iran, Afghanistan, Myanmar, Newfoundland and central Australia (Nepal's :45 is not covered).
  - The signals do not count the hour: the station is online. Sounds are synthesised by `radio/timemarks.py` (no recordings, no licence) into `radio/jingles/time/*.flac` + `time.json`. FLAC, because MP3 padding would shift the tick against the mark.
  - Levels: playout gives each file a static gain to `target_lufs + lu[kind]`. The tick is at −22 LU, the pips' tone is 12 dB above it (`lu.time_hour` −10), and the chime is at −8 LU.
  - Tick files: `tick_hour` (lead-in 7 s: tick-tock on −7/−6 s + the five short pips) before :00, `tick` (lead-in 3 s of ticks) before :30. Both have a 1 Hz tick on whole seconds before the mark. Playout plays the last `d` s, so the lead-in always ends on the mark and no pip is ever cut.
  - The rotator fits the slots before a mark. A track ends `lead_s` + `gaps` (1.5 → 3 → 6 → 12 s, tightest first, within the rest rule first) before the mark, or leaves ≥ `min_left_s` (150 s) for more music. Then the tick, the signal, then the hourly ID or program intro. No track crosses a mark, and none is cut.
  - imaging spacing (`rules`): `imaging_gap_s` 480 inserts a sweeper or liner once 8 minutes pass without imaging (so one follows every long night track). `imaging_min_gap_s` 240 skips a clock sweeper or liner closer than 4 minutes to other imaging. 28 days: 6.2 voice jingles/h + 2 bells/h. Median gap 7.6 min, 2 % of gaps > 15 min (before: 5.7/h, night median 18–20 min, max 49 min).
- lost: a scene with no free recording (or a ref missing mid-deploy) gets quiet surface noise.

## Tests
- `python3 -I radio/test_sources.py`: parsing, licence and EU composition rules, station overlay, offline.
- `python3 -I radio/test_analyze.py`: cue trimming, silence merging, channel layout detection.
- `python3 -I radio/test_playout.py`: synthetic station, 45 s file, length follows the clock ±0.3 s; DSP filter strings; unknown refs never crash; crossfade: legacy command strings without `x`, fade shapes, carry mix, a real two-tone render (flat power ±1.5 dB, crossing at x/2 ± 60 ms), join inside an overlap.

## Credits
- `site/data/radio-credits.json` + the site's `#credits` view: every file with artist, licence and source page (CC BY / BY-SA attribution).
