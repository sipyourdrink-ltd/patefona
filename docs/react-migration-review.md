# React migration completion review

Reviewed 2026-12-09 on `feat/react-migration-20261208-v2` for draft PR #25.

## Scope and boundaries

The work was performed in an isolated checkout of the React branch. No production
deployment, SSH, VPS operation, or edit to the separately owned canonical
`products/broadcasting/app/site` directory was performed. The catalog, radio,
showcase, schedule and other data files in `public/data` and `app/site/data` are
unchanged.

## What changed

### Playback and live data

- Air has one shared playback controller and one metadata state. Both Tune In
  buttons operate the same session; navigation preserves Radio/Kids playback.
- `radio.json` is configuration, not a now-playing response. Radio metadata,
  channel-specific Icecast fallback, schedule-day lookup, books, credits and
  programme labels now follow the real source contracts.
- The oscillograph and modulation meter use the radio controller's existing Web
  Audio analyser. A media element is never attached to a second audio graph.
- Tone, background EQ, volume and mute controls are connected. Reconnect,
  watchdog, gesture denial and native deck handoff behavior remain covered.
- Native Safari HLS and hls.js are connected to the visible video element. HLS
  releases its media source when the player leaves Air or opens its rear panel.
- Selected YouTube clips use catalog validation, requested time offsets,
  explicit user play intent and playlist advancement. Scheduled playback retains
  pause intent and seeks to the current programme time.
- Scheduled TV idents use the existing bilingual video/audio manifests, with
  synthetic fallback, cue-boundary polling and media cleanup before YouTube
  mounts. Withdrawn idents and the retired anthem retain their exclusion guards.
- YouTube iframe ancestors have no transforms, filters, masks or clip paths.
  Rear-panel and hidden-route transitions unmount the iframe.

### Views, localization and appearance

- Shelf uses playlist keys, IDs and video maps from the actual catalog: 31
  playlists and 720 scenes. Find searches original and translated metadata and
  handles the 23 scenes without a video ID without creating invalid play links.
- Showcase renders all 48 bilingual items and media controls; Hanukkah retains
  all 10 exhibits, Web Audio interactions and tube ordering. Studio retains its
  12-wedge clock, live indicator, contribution doors and receipt verification.
- The full 452-key RU/EN dictionary matches the original. Stale duplicate JS
  files that shadowed the TypeScript modules were removed.
- Complete original About, pricing, privacy, terms, stream and MCP copy is
  preserved in deterministic bundled snapshots, including Kids variants. The
  renderer creates controlled React nodes and actions. Regenerate with
  `node scripts/sync-editorial-copy.mjs`.
- Fonts and PWA icons are local assets copied from the station's public assets.
  The first render uses the paper/ink palette and the correct front-facing player.
- Navigation, system/light/dark themes, all chassis/era choices, keyboard focus,
  loading, empty, error and success states are styled. Non-Air routes load lazily.
- Track rows retain the brick signal border and metadata reveal. Motion uses the
  160/240/420 ms budget with reduced-motion treatment.
- Cabinet captions use an appropriate light or dark ink palette. Mobile Air
  places the on-air title and Tune In action before the chassis. Long archive
  URLs wrap inside the viewport; original metadata is not rewritten.
- Invalid preferences fall back safely. Passive visits, including old channel
  hash links, do not save preferences. A valid explicit channel query takes
  precedence over a legacy hash.

### Preview, compatibility and deployment helper

- Vite dev/preview proxies only public generated media, covers, metadata and
  verification resources. Only GET/HEAD are allowed; Cookie/Authorization and
  upstream Set-Cookie headers are removed. Production still uses same-origin
  URLs. Local subscription submission returns the existing no-op message.
- All six legacy test files run. The absence of the entire hosted MP4 pack skips
  only the compiled-binary check; path/manifest and reconnect checks still run.
  A partial media pack fails. Set `PATEFONA_REQUIRE_HOSTED_MEDIA=1` for a full
  hosted-artifact check.
- The reported legacy i18n failure and old CSS/app query mismatch were already
  absent in this checkout. Its legacy entrypoint uses content-addressed bundles;
  Vite also emits content-addressed assets. No cosmetic version rewrite was made.
- `test_wave_b.mjs` is not present on this branch. React's CC0 CSV download is
  generated from the checked-in JSON dataset, without requiring a generated CSV
  in the source checkout.
- The deploy helper resolves `dist/` from the repository and copies its contents
  with a trailing slash. It validates the build, protects hosted inputs from
  rsync transfer/deletion, uses a real lock, and rejects empty rollback snapshots.
  Only isolated local unit tests were run; no remote helper mode was invoked.
- CI now runs the frontend type, unit, legacy and Chromium checks, in addition
  to the existing Python job.

## Verification

| Check | Observed result |
| --- | --- |
| `pnpm install --frozen-lockfile` | Passed; dependency lock unchanged |
| `pnpm lint` | TypeScript passed |
| `pnpm test` | 77 tests passed in 10 files |
| Playwright Chromium | 14 passed, 2 workers, no retries |
| `pnpm test:legacy` | 6 passed, 0 failed; 1 separate hosted-MP4 check skipped |
| `python -m unittest discover -s tests -p test_deploy_site_react.py -v` | 7 passed |
| `pnpm build` | Passed; PWA build generated |
| Data-file diff | No changes |
| `git diff --check` | Passed |
| Screenshots | All seven main routes in light/dark; full-page, mobile and live-playing captures |
| Contrast | No automated color-contrast violations across 14 route/theme views after the caption fix, and all 18 Air theme/chassis/era combinations |

The Playwright audio test decodes a deterministic PCM fixture through the actual
Web Audio graph and checks waveform pixels. A **separate real Icecast check**
successfully decoded `/radio.mp3`, advanced playback time, and measured a
non-zero analyser signal. It did not merely test mocked play/pause calls.

Browser smoke coverage includes navigation, all 31 shelf links, scene search,
retry/error states, 12 Studio wedges, 48 Showcase items, 10 Hanukkah exhibits,
RU/EN switching, theme/chassis/era selection, audio continuity, YouTube ancestor
styles, reduced motion, long mobile metadata and passive legacy deep links.
Receipt tests generate and validate a real Ed25519/SHA-256 fixture and reject
tampering.

## Explicit limits and remaining review

- The environment could not load the external YouTube API or TV HLS origin:
  Chromium reported `net::ERR_EMPTY_RESPONSE`. Error states were observed, but
  actual external video playback is **not** claimed verified. Check these on a
  normal desktop browser and Safari/iPhone before any future deployment. Native
  Safari logic and source cleanup have unit coverage; Safari hardware was not
  available here.
- Axe leaves some text on illustrated/gradient player surfaces for manual
  review. Automated results do not certify every dynamic state or every pixel.
  A separate reader reviewed the hierarchy, and a grayscale capture was made.
- The `elite-ui` heuristic reports **2 errors / 7 warnings**, down from 3 / 9.
  Its two error matches are preserved editorial "magic" copy and user-initiated
  media autoplay capabilities. Remaining warnings include original hardware
  illustration gradients, circular parts and their color/radius/shadow budget.
  These were reviewed and retained; this is not a claimed 0/0 heuristic score.
- Vite still warns about the approximately 561 kB main chunk and 599 kB hls.js
  chunk before gzip. The non-Air views are split; further bundling optimization
  is optional follow-up, not a failing build.
- The source's optional `renderListenElsewhereHtml` directory helper is missing.
  The snapshot generator documents that omission; available stream cards and
  copy are preserved without inventing directory listings.
- The catalog provides English overrides for 359 of 720 scene descriptions.
  Other scene text remains original and is marked RU in English mode.
- This review establishes local readiness. It does not authorize production
  deployment or claim that a new remote CI run has finished.

## Reproduce locally

Use Node 24 and pnpm 11.25.0, matching the added CI job:

```sh
git switch feat/react-migration-20261208-v2
git pull --ff-only
pnpm install --frozen-lockfile
pnpm check
pnpm exec playwright install chromium
pnpm test:e2e
pnpm exec vite preview --port 4173 --strictPort
```

Open `http://localhost:4173/air`. The public media proxy requires internet access.
To regenerate the screenshot set after a build, run `pnpm capture` (stop any
existing process on 4173 first, because the script starts its own preview).

This managed environment used a temporary packaged Chromium executable because
the normal browser-download CDN was blocked. No extra browser package was added
to this repository. `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` and optional JSON
`PLAYWRIGHT_CHROMIUM_ARGS` support that environment; normal installations need
neither override.
