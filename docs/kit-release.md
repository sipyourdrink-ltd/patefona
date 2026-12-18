# Patefona Broadcast Kit releases

A kit release contains the full tracked source tree for self-hosting internet radio and TV.
Start with the [offline schedule](../README.md#quickstart-offline-5-track-public-domain-fixture). To broadcast, supply your own media, permissions, hosts and configuration.

## Version policy

The kit version comes from `[project].version` in [pyproject.toml](../pyproject.toml).
Use semantic versioning for the documented commands and station, catalogue and schedule formats.
Increase the major version for incompatible changes, the minor version for compatible features and the patch version for compatible fixes.

| Identifier | Meaning |
|---|---|
| `vMAJOR.MINOR.PATCH` | Permanent Git tag for a kit release, for example `v1.0.1`. |
| `Patefona Broadcast Kit X.Y.Z` | Public release title, for example `Patefona Broadcast Kit 1.0.1`. |
| Git commit and tree IDs | Exact revision and tracked contents recorded in the release manifest. |
| [Receiver package](../package.json) | Private frontend build metadata for `patefona-site`. |
| [MCP server](../server.json) and [discovery card](../app/site/.well-known/mcp.json) | The server has its own version. The [receipt verifier](../app/mixer/mcp_server.py) checks the broadcast receipt schema independently. |

## Upgrading to 1.1.0

Keep [station-kids.json](../app/radio/station-kids.json) with its [cue manifest](../app/radio/jingles/kids.json).
The 0.85-second signals now occupy one second each. Changing the inputs changes the schedule hash chain.
Keep a copy of the published days and their original inputs. Build and verify future days in a separate
output directory before switching at a day boundary. Do not overwrite a day already on air.

For a self-hosted receiver, check the [language routes and stream paths](../README.md#react-receiver).
For browser MCP clients, check the [allowed origins](mcp.md) before switching servers.

## Publish a source release

1. Update the kit version and the newest entry in the [changelog](../CHANGELOG.md) together. Run `python3 -m pytest -q tests/test_kit_version.py` to check them.
2. Select a reviewed commit on `main` with successful **frontend** and **ci-ok** [CI jobs](../.github/workflows/ci.yml). Tag that exact commit. Keep existing tags and assets immutable, including legacy `website-*` builds. For corrections, publish a new version.
3. Archive the tagged source with `git archive`. Include the release version, tag, full commit and tree IDs, archive name and SHA-256 digest in the manifest. Publish the archive, manifest and checksums together on [GitHub Releases](https://github.com/sipyourdrink-ltd/patefona/releases).
4. Download the assets, verify the checksums, match the tag to the recorded commit and run the offline example from the extracted source.

## Deployment and reception

Publishing source leaves the reference station unchanged. Track the active revision of each deployed component separately.
The [frontend release workflow](site-release.md) builds a receiver bundle. Only a verified activation receipt identifies the deployed revision.
Radio, TV, media and the MCP service have separate deployment paths.
Use [public stream checks](../ops/streams/README.md) to sample delivery and test playback on the target devices before claiming device support.
