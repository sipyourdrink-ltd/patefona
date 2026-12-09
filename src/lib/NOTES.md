# Agent 6 — Localization and receipt links

- `i18n-full.ts` exports `I18N`, `PROGRAMS`, `GRADE_LEVEL`, and `plural`. The dictionary contains 436 keys per language, including formatters. Program pairs are ordered `[ru, en]`.
- `i18nCatalog.ts` exports `localizeAuthor`, `localizeBook`, `localizePlaylist`, `localizeChapter`, `hasCyrillic`, `CONDUCTORS_DIR`, `DECADES_DIR`, `CREDIT_FIXUPS`, `PLAYLISTS_EN`, `AUTHORS_EN`, and `BOOKS_EN`. Pass `scene.en?.book` to `localizeBook` for the per-scene English override. All 720 scene mappings remain in `app/site/data/catalog.json`.
- `receiptLinks.ts` exports `resolveBroadcastReceiptLinks` and the `BroadcastReceiptLinks` type. The resolver keeps the legacy scoped and latest fallback order. It accepts only pinned receipt and verifier URLs, rejects URL whitespace, fragments and unsafe characters, and validates the verifier's optional `from` as a single absolute Patefona receipt URL.

Integration is pending in the shared worktree. Use explicit `.ts` imports while the same-named `.js` copies exist. The existing `i18n.ts` continues to provide `t(lang)` for its current callers.

`pnpm lint` passed. Direct checks against the TypeScript modules matched the legacy localization tables and outputs for 720 scenes, 31 playlists, and 3,592 credit entries, and passed the receipt-link checks. The legacy `pnpm test` suite reported three failures in existing site tests involving Cyrillic literals and a cache-buster mismatch, a missing radio ident, and a missing catalog CSV.
