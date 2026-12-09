# ChatGPT Pro Brief: Patefona React Migration Completion + Main-Branch Polish

## Project

**Patefona** — a 24/7 non-commercial literary radio station at `patefona.com`. Public-domain 78 rpm records + music tied to book scenes (720 scenes, 31 shelves), late-1940s KVN-49 TV channel, Kids 0+ channel. Zero ads, zero DRM, zero API keys.

**Repo:** `github.com/sipyourdrink-ltd/patefona`  
**Draft PR:** #25 (`feat/react-migration-20261208-v2` → `main`)  
**Goal:** Finish the React migration to a fully working, visually polished app that looks better than the original vanilla version, then run it locally for visual review.

---

## What's already done (in the draft PR)

Six parallel coder agents ported the legacy vanilla JS modules to React + TypeScript + Vite + Tailwind v4 + Radix UI + Framer Motion:

| Legacy module | React target | Status |
|---|---|---|
| `app/site/js/radio.js` (878 lines) | `src/lib/useRadio.ts` | Full state machine: reconnect watchdog, dual-deck hot-standby, Web Audio graph (Clean/Valve/AM branches), Background Mode EQ |
| `app/site/js/tv-hls.js` (267 lines) | `src/lib/useTvHls.ts` + `src/components/YouTubeFrame.tsx` | Native Safari HLS + hls.js fallback, RMF invariant |
| `app/site/js/studio.js` (730 lines) | `src/views/StudioView.tsx` | 12-wedge clock wheel, 4 contribution doors, PDD 2027, WebCrypto Ed25519+SHA-256 verifier |
| `app/site/js/cabinet-extras.js` (864 lines) | `src/views/ShowcaseView.tsx` + `src/components/RearPanel.tsx` | sc-filters, human meter, 48 bilingual items, rear SVG patch bay |
| `app/site/js/hanukkah.js` (269 lines) | `src/views/HanukkahView.tsx` + `src/styles/hanukkah.css` | 10 exhibits, 8-light tubes, dreidel spin, Web Audio notes |
| `app/site/js/i18n.js` + `i18n-catalog.js` + `receipt-links.js` | `src/lib/i18n-full.ts` + `i18nCatalog.ts` + `receiptLinks.ts` | Full RU/EN dict, 720 scene mappings, fail-closed URL validation |

Adapted from open-source: Analog-UI NeedleGauge/Meter/RotarySwitch/Dial, vu-meter-react VUMeter.

**TypeScript clean · Vite build green · Vitest 8/8 pass · elite-ui 0 ❌ / 0 ⚠️**

---

## What broke on first deploy (and why it was rolled back)

1. **No styles on first load** — legacy CSS was loaded via `@import url("/legacy/style.css")` inside `tokens.css`, but the `@import` rule was placed after Tailwind directives, causing the browser to drop it. Fixed by copying `public/legacy/style.css` → `src/styles/legacy.css` and importing it in `main.tsx`.
2. **Flipped player** — `.set__body` had `rotateY(180deg)` applied on initial render because the `is-flipping` class was missing. The YouTube RMF invariant requires ZERO CSS transforms on `.set`/`.set__body`. Fixed by adding `is-flipping` class conditionally and using legacy CSS transition rules.

**Live site was rolled back to vanilla JS. The React branch is safe to iterate on.**

---

## Your task

### Phase 1 — Make the React app fully working locally

1. Clone the repo and checkout `feat/react-migration-20261208-v2`.
2. `pnpm install && pnpm build && pnpm exec vite preview --port 4173`.
3. Open `http://localhost:4173/air` in a browser.
4. Verify:
   - Styles load (paper/ink palette, PT Serif/PT Sans Narrow fonts).
   - Player renders correctly (NOT flipped).
   - Tune In button plays audio (Icecast MP3 stream).
   - Oscillograph canvas shows waveform when playing.
   - Theme switch toggles light/dark.
   - Variant switch (Atelier/Console/Folio) changes player chassis.
   - Era switch (1948/1926/Plain) changes skin.
   - Navigation works: Air / Shelf / Find / About / Studio / Showcase / Hanukkah.
   - Shelf lists playlists from `data/catalog.json`.
   - Find searches scenes.
   - Studio clock wheel renders 12 wedges with live indicator.
   - Showcase lists 48 bilingual items with audio players.
   - Hanukkah gallery renders 10 exhibits with Web Audio.
5. Fix any remaining issues.

### Phase 2 — Polish to look better than the original

The original site (`https://patefona.com/`) has a distinctive Rams/Braun/Editorial aesthetic. The React version should match or exceed it:

- **Palette:** paper (#EFE5CF), ink (#1C1A17), brick (#9A2E24), teal (#244945), mustard (#C9932E), phosphor (#7CF0A6). No gold-on-black, no purple gradients, no frosted glass.
- **Typography:** PT Serif for headings, PT Sans Narrow for UI chrome, system mono for hashes.
- **Motion:** 160/240/420ms ease-out transitions, reduced-motion variant required.
- **Signature move:** track signal lamp (brick left border + reveal metadata on hover/focus).
- **Proof object:** working oscillograph + live now-playing data.
- **States:** hover, focus-visible, active, disabled, loading/skeleton, empty, error, success — all designed.
- **Contrast:** every text/background pair ≥ 4.5:1 (AA).

### Phase 3 — Main-branch polish (no VPS access needed)

These are unfinished items on `main` that you can fix without touching the VPS:

1. **i18n test failures** — `app/site/test_i18n.mjs` fails on hardcoded Cyrillic strings in `js/hanukkah.js`. Move all RU/EN strings into the i18n dict.
2. **Missing media files in tests** — `test_radio_reconnect.mjs` and `test_wave_b.mjs` fail because `idents/*.mp4` and `data/book-music-cc0.csv` are missing from the repo (they're generated/hosted). Add test fixtures or skip-if-missing logic.
3. **Version query mismatch** — `index.html` has `?v=2026-12-04a` on `style.css` but `?v=2026-12-04a&hotfix=v2-1` on `app.js`. Normalize to a single version string.
4. **Legacy test suite** — the 6 `.mjs` test files in `app/site/` test the old DOM. Port them to Vitest + Testing Library for the React components.
5. **Playwright smoke tests** — `e2e/smoke.spec.ts` exists but hasn't been run. Run it against the preview build and fix failures.
6. **Deploy script** — `.sdd/ops/deploy_site_react.py` exists but needs the rsync path corrected for the new `dist/` output.

### Phase 4 — Visual verification

Run the app locally and show me:
- Screenshot of `/air` (the main page with player + on-air card).
- Screenshot of `/shelf` (playlist grid).
- Screenshot of `/studio` (clock wheel).
- Screenshot of `/showcase` (media cards).
- Screenshot of `/hanukkah` (gallery).
- Screenshot of dark mode.

---

## Constraints

- **Do NOT deploy to production.** The VPS is off-limits for this task. Local preview only.
- **Do NOT change the canonical `products/broadcasting/app/site` directory** — it's owned by another session. Work only in the React branch.
- **Preserve the YouTube RMF invariant:** zero CSS transforms/filters/masks on `.set`/`.set__body` ancestors of the YouTube iframe.
- **Preserve all data contracts:** `data/catalog.json`, `data/radio.json`, `data/showcase.json`, `data/schedule/*.json` are read-only inputs.
- **Keep all copy/localization intact** — no paraphrasing of RU/EN strings.

---

## Deliverables

1. A working React app running on `http://localhost:4173` (or your chosen port).
2. Screenshots of all main views (light + dark).
3. Fixed tests (Vitest + Playwright).
4. A summary of what you fixed and what's left.
5. Push your changes to `feat/react-migration-20261208-v2` (the draft PR will update automatically).

---

## Context links

- Original site: https://patefona.com/
- Draft PR: https://github.com/sipyourdrink-ltd/patefona/pull/25
- Agent briefs: `AGENT_BRIEFS.md` in the repo root
- Agent notes: `NOTES.md`, `src/lib/NOTES.md`, `src/views/NOTES.md`
- Legacy source: `app/site/js/*.js` (for reference)
- New source: `src/` (React + TypeScript)
