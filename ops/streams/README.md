# Public receiver checks

Run the offline suite with Python 3.12 and FFmpeg from the repository root.

```sh
python -m pytest -q ops/streams
```

Normal pytest CI also discovers these tests. They exercise the Icecast request
router against the Caddy and nginx contracts, produce both HLS feeds with
the TV playout code and a synthetic fixture, and simulate good and broken
public endpoints. No station connection is required.

For a live sample, choose **Actions → Public receiver checks → Run workflow**
on `main`, or explicitly run `python3 ops/streams/check.py --live`.
The same workflow runs on a push to main only when the public probe
or its workflow changes. It reads public media only, has no deployment step,
uses no station credentials, and saves no recordings.

| Public endpoint | Observation |
| --- | --- |
| `patefona.com/patefona-streams.m3u` | Eight advertised addresses, each present once |
| `patefona.com/radio*.mp3` | Geo, EU, World and Kids, each in standard and warm modes. Decode up to 64 KiB per mount |
| `tv.patefona.com/tv/audio.m3u8` | Cross-origin access, audio and playlist progress |
| `tv.patefona.com/tv/live.m3u8` | Cross-origin access, audio, advancing video timestamps and playlist progress |
| `patefona.com/tv/am/master.m3u8` | Separate Clean and AM 1926 rendition URLs tied to one video variant. Decode all three and check playlist progress |

Requests run serially with byte limits and timeouts. HLS checks sample one
segment per rendition and recheck the playlist after two target durations.
Each result appears in the GitHub job summary with a UTC timestamp.

* **PASS** requires a valid contract and, for media, decoded samples.
* **FAIL** indicates a bad response, broken contract, failed decode or stalled playlist.
* **UNKNOWN** includes runner restrictions, timeouts, sample caps and digital silence.

The command exits 0 on all passes, 1 on any failure or 2 for inconclusive
checks without failures. One runner's short observation cannot establish
continuous uptime, regional routing elsewhere, audible differences, picture
effects in the UI, YouTube playback or physical device compatibility.

## Audio HLS staging measurements

[Issue #20](https://github.com/sipyourdrink-ltd/patefona/issues/20) concerns
an isolated synthetic audio source. Keep it separate from the station probes
above. The offline reader makes no requests. It prints a redacted summary and
the SHA-256 of the original observation. Its help includes the input format.

```sh
python3 ops/streams/hls_report.py --help
python3 ops/streams/hls_report.py receipt.json --usd-per-gb 0.01
```

To prepare a two-minute synthetic feed, run this in the isolated origin's
document root. Start the probe after at least two segments are visible.

```sh
mkdir -p gp04
ffmpeg -nostdin -v error -re -f lavfi -i sine=frequency=440:sample_rate=48000 -t 120 \
  -c:a aac -b:a 128k -f hls -hls_time 2 -hls_list_size 4 -hls_flags temp_file+delete_segments \
  -hls_segment_filename 'gp04/tone-%06d.ts' gp04/live.m3u8
```

Serve `/gp04/` on the isolated origin and pull zone. Allow the player's Origin
on both, support byte ranges, and keep the live playlist fresh. On the test
edge only, configure segment requests with the exact query `?gp04_fault=503`
to return HTTP 503 before cache lookup. Keep these errors out of the normal
segment cache. The client sends the query twice, first retrying the same
segment without it, then requesting the next segment from the direct origin.

```sh
python3 -m ops.streams.hls_capture "$EDGE_BASE_URL" "$ORIGIN_BASE_URL" \
  --browser-origin "$PLAYER_ORIGIN" --bunny-staging > receipt.json &&
  python3 ops/streams/hls_report.py receipt.json --usd-per-gb "$REGIONAL_RATE"
```

The capture needs Unix, Python and FFmpeg. Without `--bunny-staging`, both
base URLs must use loopback IPs and the receipt says `simulation`. Staging
requires the native HTTPS `*.b-cdn.net` edge and a separate HTTPS origin.
Only use a zone reserved for this fixture. Each run is capped at 60 seconds,
15 GETs, 32 KiB per playlist and 1 MiB per media response. The client observes
first non-silent mono 8 kHz PCM at the decoder's output, after downloading the
segment. It emits a receipt only after both recovery paths finish.

In a loopback simulation, either fault request can instead send HTTP 200
with the full segment's `Content-Length` and close after a nonempty prefix.
The capture records `declared_bytes` and the received `bytes`. It decodes
only the complete retry or fallback, which must match the sequence, length
and prefix. The report includes `partial_edge_bytes` once in edge traffic
and cost. Status 0 remains reserved for no response. Bunny staging still
requires the two HTTP 503 responses.

For one serial session, save the elapsed time and response bytes of **every**
attempt, including errors. Record playlist windows, CORS from the intended
origin, a partial range on one segment and non-silent decoded PCM for each
complete segment. Interrupt two different edge reads on purpose. Retry the
first via the edge and recover the second via the direct origin. Verify the
next sequence is reachable after the initial playlist window. Both playlists
and segments can be cached under [Smart Cache](https://bunny.net/docs/cdn/smart-cache).
A decodable cached segment alone cannot demonstrate a progressing live feed.

Supply the rate for the trial's traffic region. On 2026-12-10 the
[standard regional rate table](https://bunny.net/pricing/cdn/) listed
USD 0.01/GB in Europe and North America and USD 0.06/GB in the Middle East
and Africa. At 128 kb/s a listener-hour has 0.0576 decimal GB of audio before
overhead. This gives USD 0.000576 or USD 0.003456 of payload respectively.
The report prices observed edge response bodies. Origin traffic, account
minimums, headers, taxes and different regional mixes can change invoices.

Keep a redacted input and output for each run. Record the UTC window, fixture
digest, edge identity, cache behavior and failure injection method separately.
The reader cannot authenticate a provider, prove automatic provider failover
or establish uninterrupted listening. A simulation can test the reader only.
Before changing routing, require a real staging observation and independent
review. Keep credentials and internal locators out of the report.
