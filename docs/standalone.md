# Internet radio displays

Keep your station preset. Stop and tune in again to open a fresh connection.
The text travels inside the MP3 stream when a player requests ICY metadata.
A station directory can also cache or replace this text.

| If your player supports a custom station URL | Try |
| --- | --- |
| Default, including older displays | [radio.mp3](https://patefona.com/radio.mp3) |
| Force Latin letters | [display=ascii](https://patefona.com/radio.mp3?display=ascii) |
| Short screen | [display=compact](https://patefona.com/radio.mp3?display=compact) |
| Original spelling, UTF-8 | [display=unicode](https://patefona.com/radio.mp3?display=unicode) |

The same options work on the warm, regional and kids MP3 URLs.
A preset-only radio needs no URL edit. A device that never requests or shows
track information cannot display a title supplied this way. The
[web receiver](https://patefona.com/air) always has the original text.

**What you should see**

A recording linked to «Зима» might read `"Zima" | Waltz`. The book or
the catalogue's author fallback comes first when there are two fields.
A recording with no link still shows its own title. Kids keeps the
performer after the piece. Attribution follows the title. Compact mode
allows 64 ASCII characters for the main text and reserves additional room
for credits. A kids track with its performer embedded in the work and a
CC BY licence keeps the full line. The relay cannot control a receiver's scrolling speed or font.

ICY has no standard font or screen-size negotiation. The relay uses ASCII
by default. A verified VLC client identifying itself exactly as
`VLC/3.0.24 LibVLC/3.0.24` defaults to original UTF-8. A shared decoder
library name alone says little about a device's display. An explicit option
always wins. The user agent stays at the relay and is never stored by it.

Russian uses a simplified BGN/PCGN 1947 romanization with contextual е,
ё as yo and no prime marks, interpuncts or diacritics. Other scripts
use [AnyAscii](https://github.com/anyascii/anyascii) 0.3.3 (ISC).
These are reading aids. They do not translate titles or disambiguate
characters whose readings depend on context.

## Self-hosting the optional relay

The relay has no source credentials or host ports. It reads the same
country-routed Icecast endpoint as the existing edge. Use an existing
radio image and a dedicated directory containing only the two Python
modules and the original wheel, including its licence.

From a checkout, fetch the pinned pure-Python wheel and test it locally.

```sh
python3 -m pip download --no-deps --only-binary=:all: -d app/deploy anyascii==0.3.3
ICY_REQUIRE_TABLES=1 python3 -m pytest tests/test_receiver_text.py tests/test_icy_proxy.py
```

The module checks the wheel SHA-256 before importing it. Without the
wheel the development fallback can spell out unknown code points. The
standalone Compose project requires the wheel and fails closed without it.

1. Stage `app/deploy/icy_proxy.py`, `app/deploy/receiver_text.py` and
   `anyascii-0.3.3-py3-none-any.whl` read-only under `/srv/patefona/receiver`.
2. Set `PATEFONA_EDGE_NETWORK` to the existing edge network. Validate
   `docker compose -f app/deploy/receiver.compose.yaml config --quiet`.
   Bring up only that separate project with `up -d --no-build --pull never`.
3. Check `GET http://patefona-icy:8080/healthz` on the internal network.
   Also check an actual MP3 with `Icy-MetaData: 1`. Health alone cannot
   verify upstream audio, region selection or titles.
4. Review the stream handler in [the edge fragment](../app/deploy/patefona.caddy).
   Apply only that handler using the site's normal review and activation process.
   Probe all eight routes with and without metadata. Confirm advancing,
   decodable MP3, an unchanged metadata interval, correct country routing,
   credit text, and unchanged original text for `display=unicode`.
5. To roll back, restore the previous stream handler first. Keep the relay
   alive until existing sessions have drained. A new connection can fall
   back to Icecast before response headers are sent. A midstream failure
   requires a reconnect. Reloading a page or a station never updates an
   already-open third-party relay connection.
