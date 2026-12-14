# Patefona Broadcast Kit changelog

Each entry describes the [source kit](docs/kit-release.md). See [GitHub Releases](https://github.com/sipyourdrink-ltd/patefona/releases) for published tags and downloads.

## 1.0.1

This patch follows the existing `1.0.0` project metadata and introduces versioned distribution of the full kit.
The source includes catalogue tools, the radio scheduler, DSP and Icecast MP3 playout, TV rendering and HLS playout, web receivers, the MCP server, broadcast receipt verification, examples and operator tools.

- **First run.** Build, replay and audit a three-day schedule offline using five example tracks. Both `pytest` and `python3 -m pytest` can discover the repository modules.
- **Receiver.** Handle offline `/404` navigation before the service worker checks cached aliases. Wrap the error heading when the stylesheet is unavailable.
- **Mixer privacy.** Limit provider error details in diagnostics and suppress referrers from subscription pages.
- **MCP.** Document the preferred Streamable HTTP endpoint and the existing registry alias.

The earlier `website-*` tag identifies a legacy receiver build. Kit releases have their own version history.
