# Agent task briefs — fan-out for Patefona React migration

Each agent owns ONE file set. Do not edit shared files. Report back: files written, exports, integration notes.

Reference clones (local, read-only): `/tmp/patefona-agents/`

## Agent 1 — radio.js → useRadio.ts (full port)
Source: `app/site/js/radio.js` (878 lines)
Target: `src/lib/useRadio.ts` (REPLACE existing stub)
Requirements:
- Port Radio class state machine: idle/loading/playing/paused/error/reconnecting
- Keep EOF/error reconnect logic, 6s silent tail immunity, 8s freeze watchdog
- Keep NotAllowedError fast-off, max-retry off
- Keep Clean ↔ Valve/AM stream switching (dual-deck crossfade)
- Keep Background Mode 6-stage Web Audio EQ hooks
- Export: useRadio(channel) → { status, volume, muted, error, play, pause, setVolume, toggleMute, setTone, setBackgroundMode, audioRef, eqRef }
- Do NOT change public API shape from current stub — extend it

## Agent 2 — tv-hls.js → useTvHls.ts + YouTubeFrame
Source: `app/site/js/tv-hls.js` (267 lines)
Target: `src/lib/useTvHls.ts` (REPLACE) + `src/components/YouTubeFrame.tsx` (NEW)
Requirements:
- Port TvHls class: native Safari HLS + hls.js fallback, volume/mute, error recovery
- YouTubeFrame: lazy-load iframe_api, mount privacy-enhanced youtube-nocookie, RMF invariant (NO CSS transform/filter/mask on .set/.set__body ancestors)
- Export useTvHls(src) → { videoRef, status, error, play, pause, setVolume, toggleMute }
- Export YouTubeFrame({ videoId, onReady }) → JSX

## Agent 3 — studio.js → StudioView.tsx (full)
Source: `app/site/js/studio.js` (730 lines)
Target: `src/views/StudioView.tsx` (REPLACE)
Requirements:
- Port renderStudioHtml → React JSX: 12-wedge clock wheel (SVG), 4 contribution doors, PDD 2027 card, AI card
- Port bindStudioActions → React handlers: wedge select, door open, receipt verify
- Keep WebCrypto Ed25519 + SHA-256 verify against /.well-known/bernstein-keys.json
- Keep RU/EN copy via existing i18n
- Export StudioView({ prefs })

## Agent 4 — cabinet-extras.js → Showcase + RearPanel
Source: `app/site/js/cabinet-extras.js` (864 lines)
Target: `src/views/ShowcaseView.tsx` (REPLACE) + `src/components/RearPanel.tsx` (NEW)
Requirements:
- ShowcaseView: port renderShowcaseHtml + bindShowcaseActions — sc-filters, sc-human-meter, sc-players, sc-scripts, CC0 dataset card
- RearPanel: port initRearPanel + rear SVG + patch bay + calibration log + stamp — as React component with reduced-motion instant swap
- Keep 48 bilingual items, 96 media files references, nodownload enforcement
- Export ShowcaseView({ prefs }), RearPanel({ isFlipped, onFlip })

## Agent 5 — hanukkah.js → HanukkahView.tsx + hanukkah.css
Source: `app/site/js/hanukkah.js` (269 lines) + `app/site/hanukkah.css`
Target: `src/views/HanukkahView.tsx` (REPLACE) + `src/styles/hanukkah.css` (COPY+adapt)
Requirements:
- Port all 10 exhibits with RU/EN text, notes/wave audio via Web Audio API
- Port 8-light tubes, dreidel spin, gallery link, footer memo
- Keep all copy from original (no paraphrase)
- Export HanukkahView({ prefs })

## Agent 6 — i18n.js + i18n-catalog.js + receipt-links.js → lib
Source: `app/site/js/i18n.js` (765), `i18n-catalog.js` (395), `receipt-links.js` (62)
Target: `src/lib/i18n.ts` (REPLACE), `src/lib/i18nCatalog.ts` (NEW), `src/lib/receiptLinks.ts` (NEW)
Requirements:
- i18n.ts: full I18N dict (RU+EN), PROGRAMS, GRADE_LEVEL — export as typed const
- i18nCatalog.ts: localizeAuthor/localizeBook/localizePlaylist/localizeChapter, hasCyrillic, CONDUCTORS_DIR, DECADES_DIR, CREDIT_FIXUPS
- receiptLinks.ts: resolveBroadcastReceiptLinks with fail-closed URL validation (no XSS, pinned hosts only)
- Keep all 720 scene mappings intact

## Integration rules for all agents
- Use existing `src/lib/cn.ts` for classnames
- Use `src/lib/usePreferences.ts` Prefs type
- Use Framer Motion for animations (already installed)
- Use Radix UI primitives where they fit (already installed)
- Do NOT edit App.tsx, main.tsx, package.json, vite.config.ts — integrator will wire
- Write a short NOTES.md in your file's directory listing what you exported and any TODOs
