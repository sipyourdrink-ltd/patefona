# Agent 2 — TV playback migration

- `useTvHls(src)` exports `videoRef`, `status`, `error`, `play`, `pause`, `setVolume`, `toggleMute`, `volume`, and `muted`. Attach the ref to a stable `<video>` and call `play()` from the tune-in control. Status values are `idle`, `loading`, `playing`, `paused`, and `error`. The stream starts on demand and releases its media resources on pause, source change, terminal failure, and unmount.
- Safari and iOS use native HLS first when supported. Other browsers try hls.js first and fall back to native HLS when available. Each session attempts one fatal network recovery and one fatal media recovery. A fresh `play()` starts a new session after a terminal error. Volume uses the native media element. Now-playing polling, Background Mode audio processing, and CRT effects are outside the hook's playback contract.
- `YouTubeFrame({ videoId, onReady })` loads the shared IFrame API on mount for a selected video. It attaches the API to an explicit `youtube-nocookie.com` iframe and supplies the player to `onReady`. Mount it only when the front-facing video is selected. Unmount it before a rear-panel animation applies perspective or transforms. Give the iframe a visible area of at least 200 × 200 CSS pixels and keep its ancestors, including `.set` and `.set__body`, free of transforms, filters, and masks. Keep overlays and clipping outside the player area.
- These files are the Agent 2 handoff in the existing shared worktree. The caller and shared styles are owned by the integration lane.

## Verification

- `npm run lint` passed.
- A temporary jsdom smoke test with mocked media and player APIs passed. It covered native and hls.js engine selection, volume and mute, manifest and media recovery, cleanup on source changes, and YouTube script loading, privacy URL, readiness, errors, replacement, and unmount.
- The legacy `npm test` suite passed 4 of 7 scripts. Existing failures report hardcoded UI strings, a missing web ident MP4, and a missing `app/site/data/book-music-cc0.csv`.
- Live Safari and YouTube playback remain unverified.
