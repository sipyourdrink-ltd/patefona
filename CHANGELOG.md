# Patefona Broadcast Kit changelog

Each entry describes the [source kit](docs/kit-release.md). See [GitHub Releases](https://github.com/sipyourdrink-ltd/patefona/releases) for published tags and downloads.

## 1.3.0

- **Radio programme badge.** [Embed an SVG snapshot](README.md#embed-the-current-radio-programme) for World, EU or Kids. The badge shows the declared programme, recording title and UTC slot end. It displays “Unavailable” when the matching feed cannot confirm a current music slot. Reload the image to refresh it.
- **Hour signal check.** [Compare a clocked return recording](ops/streams/README.md#compare-the-hour-signal-with-an-independent-recording) with the scheduled six pips. The offline command reports timing offsets, missed marks and extra patterns. The result applies only to the supplied recording and includes any transport delay.

## 1.2.0

- **Radio.** See the programme reading next to the track on End of the Line. The link goes to chapter 9 of Ilf and Petrov’s *Little Golden America*. The label identifies an editorial pairing. The chapter does not name the foxtrots.
- **Listening.** Set a sleep timer. On supported audio paths the receiver softens the sound and fades it before pausing. Hardware volume stays under device control. Try the 1998 digital receiver and the acoustic programme code.
- **TV.** Switch the optional VHS picture effect on or off during live TV playback. The source stream and soundtrack stay unchanged.
- **Catalogue and playout.** Preserve book titles across rebuilds, distinguish writers from performers, refresh changed recordings and check availability and regional eligibility before playback. Compact receivers show the linked book first when available.
- **Operations.** Document how a sole maintainer checks and publishes the site while retaining independent code review, CI, live checks and rollback.

## 1.1.0

- **Receiver.** Switch between Russian, English, Simplified Chinese and Hindi on the home screen without interrupting playback. Keep the same channel when switching. The catalogue and recordings keep their original languages.
- **Playback.** Support native AM audio on iOS, use the regional stream for AM titles and move keyboard focus into the rear panel when it opens. Wait for connectivity before retrying an offline radio stream. Pause cancels automatic recovery.
- **Music Box 0+.** Schedule short synthetic station cues in one-second slots. See the [upgrade notes](docs/kit-release.md#upgrading-to-110) before generating new days.
- **MCP.** Support direct discovery and requests using the 2026-07-28 protocol alongside older clients. The server version is 1.0.1.
- **HLS diagnostics.** Check the staging capture sequence, recovery routes, polling intervals and request limits before reporting results. The [staging trial](ops/streams/README.md#audio-hls-staging-measurements) requires a separate capture.

## 1.0.5

- **TV catalogue.** Withdraw the specific Mariinsky Theatre recording of «Левша» from automatic playback. Keep its archive entry and published schedule history; the catalogue builder preserves the exclusion after fresh availability checks.
- **MCP schedule.** Observe current recording availability, including atomic catalogue updates. Report withdrawn current slots as unavailable with the next music start time, and omit unavailable recordings from upcoming playback without moving later slots.
- **Deployment.** Preserve host-owned catalogues and schedules when synchronizing only site data, including pruning mode.

## 1.0.4

- **HLS verification.** Recover interrupted synthetic transfers through an edge retry and origin fallback for the same segment. Count partial response bytes once and reject incomplete or inconsistent recovery receipts. The Bunny staging trial remains separate.
- **Release verification.** Identify public receiver probes with an explicit Patefona user agent while retaining HTTPS, response hashes, routing checks and fail-closed behavior.

## 1.0.3

- **Seasonal presentation.** Remove Hanukkah navigation and automatic receiver decorations, including stale preview links. Keep the historical exhibition at its direct URL without festive decorations by default.
- **Archive navigation.** Preserve the selected exhibit when switching language and reloading its bookmark.

## 1.0.2

- **Feedback privacy.** The web receiver opens the empty broadcast feedback form without adding listening, player or device details to its URL.
- **Feedback clarity.** One keyboard-accessible action opens the form. English and Russian copy explains that GitHub issues are public.

## 1.0.1

This patch follows the existing `1.0.0` project metadata and introduces versioned distribution of the full kit.
The source includes catalogue tools, the radio scheduler, DSP and Icecast MP3 playout, TV rendering and HLS playout, web receivers, the MCP server, broadcast receipt verification, examples and operator tools.

- **First run.** Build, replay and audit a three-day schedule offline using five example tracks. Both `pytest` and `python3 -m pytest` can discover the repository modules.
- **Receiver.** Use arrow keys to change the channel, tone and background mode. Handle offline `/404` navigation before the service worker checks cached aliases. Wrap the error heading when the stylesheet is unavailable. Accept taps at fractional edges of narrow volume controls.
- **Mixer privacy.** Limit provider error details in diagnostics and suppress referrers from subscription pages. Explain which fields the mixer caches, the limit on active entries and the absence of a fixed expiry time.
- **MCP.** Match now-playing metadata and stream URLs to the requested region. Use the selected stream in Sonos setup commands. Document the preferred Streamable HTTP endpoint and the existing registry alias.
- **Playlists.** Keep the TV and MCP combined M3U playlists in sync. Both list six MP3 feeds (warm and clean for Radio, World and Music Box 0+) and two HLS feeds (TV audio and video).
- **Deployment.** Block public URLs for the receiver's private release state.

The earlier `website-*` tag identifies a legacy receiver build. Kit releases have their own version history.
