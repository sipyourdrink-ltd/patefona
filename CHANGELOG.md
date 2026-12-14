# Patefona Broadcast Kit changelog

Each entry describes the [source kit](docs/kit-release.md). See [GitHub Releases](https://github.com/sipyourdrink-ltd/patefona/releases) for published tags and downloads.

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
