# Examples: 5-Track Public-Domain Literary Fixture

[Build and verify a three-day schedule](../README.md#quickstart-offline-5-track-public-domain-fixture) from the repository root.
The five entries link music by Bach, Saint-Saëns, Chopin, Tchaikovsky and Rimsky-Korsakov to scenes in Bulgakov, Mann, Chekhov, Hoffmann and Ilf & Petrov.
The catalogue marks them as public domain. The `library/*.ogg` paths illustrate the expected layout. No audio files are included.

- `catalog.json` + `station.json` + `jingles.json`: native Patefona `rotator` / `playout` / `mixer` / `mcp_server` manifests.
- `bernstein-catalog.json` + `bernstein-station.json`: equivalent `bernstein-broadcast` plugin manifests for deterministic schedule compilation and Ed25519 `run-receipt/v1` day attestation.
