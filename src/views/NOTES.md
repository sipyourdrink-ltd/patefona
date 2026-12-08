# Hanukkah migration

- `HanukkahView({ prefs }: { prefs: Prefs })` is the only export. The app already mounts it at `/hanukkah` and imports `src/styles/hanukkah.css`.
- The view preserves ten bilingual exhibits, two responses per exhibit, scene hashes, keyboard tuning, four Web Audio scores, nine tubes including the shamash, and the dreidel memo.
- Gallery links point to the gallery within the React route. The standalone legacy gallery at `/hanukkah/index.html` is outside the Vite public directory.
- The decorative controls live inside the Hanukkah view. Seasonal insertion into the shared broadcast page and footer would require integration outside Agent 5's files.

## Studio migration

- `StudioView({ prefs }: { prefs: Prefs })` renders the full Studio at the existing `/studio` route. It uses the shared RU/EN catalog and Studio styles.
- The Moscow-time clockwheel supports SVG selection and keyboard-accessible chips. The view also includes the three public feed probes, four GitHub forms, the Public Domain Day 2027 brief, the copyable AI prompt, and the source/data ledger.
- Receipt verification uses the existing Bernstein verifier and the pinned receipt-link resolver. It fetches the same-origin JWKS and daily receipt index, then checks the journal and spine SHA-256 chains, the subject digest, and the Ed25519 DSSE signature.
- The local Vite preview needs deployed feed, JWKS, and receipt endpoints for live results. The UI covers missing endpoints, and the signed-receipt flow was exercised with a generated Ed25519 fixture.
- The Air and Credits links use React routes. The MCP link opens the public MCP guide while the React route has no MCP page. The headline counts use the legacy fallback values.
- The Studio module builds and type-checks in isolation. The Studio and receipt-link suites pass. The shared app build currently fails at the in-progress `useRadio` import, and three legacy suites report existing localization or missing-fixture failures. Studio is handed off in the shared migration worktree for the integrator.
