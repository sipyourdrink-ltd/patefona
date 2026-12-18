# Radio code by sound

The adult Radio channel's Studio has an opt-in **Broadcast code by sound** drawer.
Press **Play radio code** to fetch the current public `/nowplaying.json` metadata
and play one audible ggwave burst on your device. There is no sender microphone
request and no change to the station stream, schedule, or recordings.

## Two-phone experiment

1. Pause radio playback and use the sender's speaker.
2. On the second phone, open <https://ggwave-js.ggerganov.com/>, press
   **Start capturing**, and grant that site's microphone permission.
3. In Patefona Studio, open **Broadcast code by sound** and press **Play radio code**.
4. Compare the receiver's text with the code displayed by Patefona.

Keep the devices nearby in a quiet room. Decoding depends on the devices and
acoustics; a software round-trip test does not establish phone-to-phone range or
reliability. The receiving page is a separate upstream service.

## Payload and playback

The ASCII format is `PF1:<scope>:<programme>:<ref>:<start-ms-base36>`. The current
playout producer omits `scope`, so the code uses `radio` for this regional-unknown
default feed. If metadata explicitly supplies `eu` or `world`, that value is
preserved; an invalid supplied scope is rejected. No listener region is guessed.
`programme` and `ref` come from the same metadata response.
The final component is the item's UTC start timestamp rounded to milliseconds,
encoded in base 36. The code is a public metadata snapshot, not a signed receipt,
authentication token, playback link, or proof of what a listener heard.

The sender rejects missing, malformed, expired, or oversized metadata. Its
64-byte maximum prevents ggwave's automatic truncation of long payloads. It
checks the item's end again after preparing the audio. IDs with unsupported
characters, including synthetic jingles with colon-separated references, are
unavailable rather than transformed into a different identity.

The ggwave JavaScript/WASM dependency loads only after the explicit playback
action. The encoder uses default variable-length framing, DSS off,
`GGWAVE_PROTOCOL_AUDIBLE_FAST`, volume 10, and the AudioContext's actual output
sample rate. This matches the official browser receiver's defaults. The copied
float32 waveform is limited to ten seconds and played once. Opening the drawer
alone performs no network request and starts no audio.

Stop, drawer close, hidden tab, navigation, and unmount abort preparation and
release audio resources. A preparation timeout prevents delayed playback after
a suspended AudioContext or a slow request. Playback never resumes the radio or
changes its volume.

## Upstream and validation

- Runtime dependency: published npm `ggwave@0.4.0`, pinned exactly, MIT:
  <https://www.npmjs.com/package/ggwave/v/0.4.0>.
- Inspected upstream revision: `060aec73dd7123ccac200442f75bdc7369795ffe`.
  Its source package declares 0.4.3; that version was not published to npm when
  this feature was added. Tests exercise the installed 0.4.0 runtime itself.
- Browser example: <https://github.com/ggerganov/ggwave/blob/060aec73dd7123ccac200442f75bdc7369795ffe/examples/ggwave-js/index-tmpl.html>
- Meaningful automated validation: actual ggwave encode/decode with default
  framing, payload validation, and UI cancellation/resource-lifetime tests.

The main library and its bundled Reed–Solomon code retain their complete MIT
notices in [licenses/ggwave.txt](../licenses/ggwave.txt). The production build
preserves that text as a license comment in the optional `assets/ggwave-*.js`
codec chunk; no separate license URL is deployed. The chunk remains excluded
from service-worker precaching. No upstream receiver code is copied into Patefona.
