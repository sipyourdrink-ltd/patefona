# Public receiver checks

Run the offline suite with Python 3.12 and FFmpeg from the repository root.

```sh
python -m unittest discover -s ops/streams -p 'test_*.py'
```

Normal pytest CI also discovers these tests. They exercise the Icecast request
router against the Caddy and nginx contracts, produce both HLS feeds with
the TV playout code and a synthetic fixture, and simulate good and broken
public endpoints. No station connection is required.

For a live sample, choose **Actions → Public receiver checks → Run workflow**
on `main`, or explicitly run `python3 ops/streams/check.py --live`.
The manual workflow reads public media only. It has no deployment step,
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
