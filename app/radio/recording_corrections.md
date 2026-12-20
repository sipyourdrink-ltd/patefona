# Exact recording corrections

The literary audit found five recording identities with misleading imported metadata.
`recording_corrections.json` records the old values, corrected values and primary evidence.

| Recording | Correction | Playback treatment |
| --- | --- | --- |
| `g6432a5a471`, `g6fff7a9e5a` | *Wild and Wooly*: Adrian Schubert, rather than Franz Schubert. The contemporary publisher advertisement names Adrian. | Hold for rights review: Franz's death date cannot establish the composition's status. No replacement death date is guessed. |
| `ge95cfba15e` | The imported audio is Brahms's *Three Waltzes from Op. 39*, performed by Andor Földes. The former title and composer list described the whole *Encore!* album. The original file checksum/size and label identify this side. | Preserve the existing EU scope and all existing withdrawal flags. |
| `g0304f24e02` | *Au clair de la lune*: BnF identifies the anonymous song and rejects the Lully attribution. The recording itself calls it an old French folk song. Keep the historical label credit separately. | Preserve the existing region and eligibility. No arranger is invented or newly admitted. |
| `g8097ea2e7f` | The importer placed the opera title in the performer field. Library of Congress identifies Edison 82076 as Anna Case. | Preserve year, region and eligibility. Do not copy the inconsistent voice-type caption. |

The correction runs once at the catalogue boundary, before catalogue and credits are emitted.
The original importer manifest remains a source preimage; it is not rewritten and then
corrected a second time. The Python helper validates every present target before changing
any row, preserves shared row identities, rejects changed preimages and is idempotent.
An unapproved manifest cannot run. Missing IDs in a partial catalogue are permitted.

Audio paths, bytes, timings, programmes and IDs stay unchanged. The helper never enables
playback. It removes only the exact false rescue provenance recorded in the manifest;
different or later review provenance causes a failure requiring review.

Deployment must patch the five live rows and matching public credits, preserve unrelated
private catalogue entries, install the helper before the builder hook, and keep durable
backups. It must check original audio checksums and inspect actual scheduled items for
the held recordings: a catalogue hold alone cannot retract an already generated item.
The running playout reads catalogue changes at the next track boundary.

Independent review checked all nine cited source URLs, including the publisher
advertisement and both record-label images, and ran the eleven focused regression tests.
The tests exercise a real staged catalogue/credits rebuild as well as drift rejection,
idempotence, preservation of audio fields and existing withdrawals.

## Prati piano credit, 2026-12-19

`c4fe21ccfa4` is Patrizia Prati's performance of Chopin's Nocturne Op. 15 No. 1
at the Museum of Romanticism in Madrid on 24 November 2015. The exact Commons
file and VRT permission 2015120610013684 support the pianist credit. Correct
`artist` and its attribution suffix to `Patrizia Prati (piano)`; retain the
existing contributor credit, composer association, performance date, licence,
regional scope and audio. The correction includes exact source/file and
metadata preimages. Its provenance marker is emitted by the existing helper.

## Chopin and Liszt piano credits, 2026-12-19

`ce90577810a` retains the complete Opus 25 No 1 identifier in the rendered
title and attributes CC BY-SA 4.0 to eldüendesüarez. Its `supersedes` value
binds the complete earlier correction stamp. The helper embeds that stamp
in the new provenance; unknown or altered stamps still reject the whole
transaction. Original importer preimages and the exact prior corrected row
converge on the same result. Applying the new correction again is a no-op.

`ccef966f668` credits Benedict Kramer (piano) and Tobias Lohner (recording)
for their May 2005 performance of Liszt’s Consolation No 3. The original
Commons upload and VRT ticket 2016032110014115 identify the recording and
its CC BY-SA 4.0 permission. Audio, composer association and rights scope
remain bound to their existing source preimages.

## AFS vocal credits and performed versions, 2026-12-19

The corrections for cb73b42c92a, c5b84db5f2d and c187fae797f preserve the
selected original concert audio and CC BY-SA 4.0 permission. Each renders
the singer, pianist and Associació Franz Schubert (AFS) recording credit.
Paloma Camacho retains the issuer’s supplied name. The work identifier,
performed key and final writer-death year include the relevant poet.
Original metadata guards, complete correction provenance and idempotent
reapplication bind these three corrections to the audited recordings.

## ESMUC institutional permission and complete credits, 2026-12-19

Seven corrections restore the donor’s original CC BY-SA 3.0 permission and
credit Cor i Orquestra de música antiga de l’Esmuc, Alba Roca (concertino
and director), Marc Urrutia (recording) and ESMUC (provider). Both public
licence fields and in-stream attribution follow that same permission.
Exact original guards, complete provenance and idempotent reapplication
bind each correction to the reviewed source. No audio asset is replaced.

## Four further ESMUC instrumental recordings, 2026-12-19

The continuation carries the same institutional CC BY-SA 3.0 permission
and ensemble, director, recordist and provider credits. The titles identify
two original preludes, the score-directed Fairies’ Dance reprise and the
instrumental Echo. Exact donor and selected media hashes remain unchanged.

### 2026-12-19: original Pandora licences and Schubert credit

Nine guarded metadata corrections retain exact source identities and media. Eight Pandora recordings use their original EFF Open Audio License 1.0.1 and publisher credit; later Commons licence relabelling is not relied upon. Their public credits include the direct unchanged original Ogg and the same licence for individual radio renditions. Schubert D. 593 No. 1 retains both Constantin Stephan (piano) and Fish136 (recording author) from the original CC BY 4.0 declaration. The cumulative strict subset becomes 85 only after actual-media verification and reviewed production activation.

### 2026-12-19: Dalal Bach movement titles and recording publisher

Five guarded metadata corrections identify the Bach BWV 248 movement numbers, retain Phiroz Dalal as conductor and the original choir/orchestra, and add original recording publisher smce. All five source files and original CC BY 3.0 grants are unchanged. Literary evidence preserves the performed German text and does not infer the precise modern printed edition.

### 2026-12-19: Brahms and Dowland original performer credits

Two guarded corrections identify La Pianista (piano) and Makemi (soprano with lute), normalize the work titles, and preserve the file-specific original CC BY-SA 3.0 and CC BY 2.5 grants. The source transfers and selected audio are unchanged.

### 2026-12-19: seven original Pandora recordings

Seven guarded corrections restore the original EFF Open Audio License 1.0.1, named performers, exact work titles and required attribution/rendition notices. The verified original transfers and selected masters stay unchanged. The six WTC entries use Bach’s 1750 death year; one already had that value and retains it. Original score and performance-version evidence is held separately from credit correction.

### 2026-12-19: twelve original Carnival excerpts

Replace the twelve earlier incomplete-credit correction slots with exact superseding stamps, preserving every other registry row. The original Pandora README now establishes Neal and Nancy O’Doan, Seattle Youth Symphony and Vilem Sokol. Keep Intforce’s trim/re-encode notice and the original EFF OAL1.0.1 grant. Preserve source chronology separately from the1886 composition and1922 first complete score publication. Raw imports and the exact currently corrected catalogue are both guarded; application is idempotent. Selected audio and playback runtime code remain unchanged.

### 2026-12-20: seven original MIT Handel recordings

Append seven exact metadata corrections to the272 existing entries. Record the original MIT CC BY-SA2.0 grant, concert date1December2001, Handel and Jennens attribution, reviewed movements, conductor William Cutter and the concert soloist roster. Preserve Raul654’s whole-track Vorbis conversion credit and every selected-file tag, including the historical EFF comment. The roster describes the concert rather than claiming every soloist performs in each track. Catalog and public-credit fingerprints agree; the7 new corrections are guarded and idempotent. No selected audio is replaced and no service restart is required.

### 2026-12-20 Musopen project recordings

Eight targeted corrections retain the previous attribution stamps and replace incomplete ensemble credits with the issuer’s exact credits. Six further entries record the Musopen publisher, selected audio provenance and known ensemble credits. The new entries carry their own reviewed date. Rebuilding from original imports or reviewed catalogue bytes yields the same corrected title, attribution, composer fingerprint and prior-stamp history. The year 2012 appears in the source credit as the publication year.

### Paul Pitman Schubert programme

Fifteen original Musopen FLAC selections now credit Paul Pitman as pianist and Franz Schubert as composer. Their exact 2012 issue, original CC0 dedication, and selected bytes are reviewed independently. Each new metadata correction carries a canonical 20 December 2026 review date. Their previous 2012 composition-year value moves to the recording issue credit.

### Set Chopin Free and Rimsky-Korsakov

Fourteen exact Set Chopin Free corrections retain their prior metadata stamps in the supersession history. Their originally issued CC0 grants, pianist credits, and historical version limits are bound individually. The Rimsky-Korsakov correction retains the composer’s documented 1908 death year and credits the original orchestra, the 2012 publisher, and the Vorbis converter.
