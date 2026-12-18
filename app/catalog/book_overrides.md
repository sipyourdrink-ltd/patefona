# Reviewed catalogue book fields — 2026-12-18

## Change

Restore 36 empty `book` fields in the 720-scene public catalogue. For 33 scenes the existing scene text already names a concrete work; the repair exposes that title in structured metadata. For scenes 173–175 the author's published playlist independently identifies the collection. Twenty-six mixed author labels become the one author of the identified work.

Only `author`, `book` and `en.book` change inside scene objects. Existing `grade`, `scene`, `music`, `vid`, `rec`, `year`, `chapter`, `lost`, and any other fields are retained. Videos and playlists are semantically identical. The effective `inputs_sha256` changes to account for the applied reviewed metadata.

The Russian author labels are existing `AUTHORS_EN` keys. English titles use the existing per-scene `en.book` path. No frontend localization code changed. Short plays, stories and the Kharms concert review retain their own title; no containing volume has been invented. The uncommon Kharms English labels are descriptive translations, not assertions about a particular published English edition.

## Primary evidence for Keret 173–175

Etgar Keret, **Book Notes — Suddenly, a Knock on the Door**, Largehearted Boy, 28 March 2012:

https://largeheartedboy.com/blog/archive/2012/03/book_notes_etga.html

The article's heading and introduction identify Keret's own playlist for this collection. Three consecutive entries explicitly include Pixies' *Where Is My Mind?*, Charlie Chaplin's *Smile* and Johnny Cash's *One*. Retrieved and read on 2026-12-18. The existing `cameo` grade remains. This does not assert that the songs occur in the stories.

## Rebuild behavior

`app/catalog/book_overrides.json` records each exact scene id, exact scene text, original author label, corrected author and bilingual book titles, plus evidence provenance.

`apply_book_overrides` validates all matching targets before changing any row. A different scene, author, existing book or existing English book raises an explicit review error. A non-target id is left alone even when its prose matches. Duplicate target ids and duplicate override ids are rejected. Partial exports may omit unrelated targets.

Already applied results are accepted without another mutation or digest change. Fresh builds from the same source inputs apply the same corrections and produce the same bytes. The builder applies corrections after sheet and optional extra scenes are assembled; an ordinary rebuild therefore retains the repairs.

## Validation

- 13 focused pytest checks passed: new book override tests plus the existing withdrawal suite.
- Both sheet-input and extra-input rebuilds preserve English scene/music translations, evidence grade, video reference, blocked/withdrawn eligibility and playlist membership.
- Exact preimage mismatches fail before any target mutation; duplicate ids are rejected.
- Every reviewed row remains unchanged outside the three permitted display fields; lost/hold/tombstone flags are included in the regression checks.
- Reapplying the helper is idempotent, including the effective input digest. Repeating each fixture rebuild is byte-identical.
- The real TypeScript `localizeAuthor` and `localizeBook` functions were executed with Node against all 36 repaired rows: every author and book renders in English.
- Compared the complete public JSON to base 8e5bc878: exactly 36 scenes changed, exactly 26 author labels split, all 682 video objects and all 31 playlists unchanged, no grade/scene/music/vid/other-scene-field changes.
- Public catalogue: 720 scenes; 0 empty book fields.
- `git diff --check` passed. Original public JSON indentation and unaffected key order were preserved.

The original private sheet export is not present in this workspace, so the live 720-scene catalogue was updated through the same guarded helper; complete builder behavior was exercised with focused sheet and extra fixtures. No network publish, GitHub mutation or deployment was performed.
