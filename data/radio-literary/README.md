# Reviewed radio references

Each adult radio recording needs a particular literary work and an explicit
degree of connection. These references are independent of the audio catalogue's
playability, restoration, scheduling and rights decisions.

## Evidence and editorial voice

Reviewed batch files use schema version 1. A row has one stable group ID, exact
recording IDs, bilingual book/author/chapter fields, a factual basis, an original
Patefona note, sources and any remaining uncertainty. The validator lives in
`app/radio/literary.py`; the small synthetic example is
`tests/fixtures/literary-reference.json`.

| Kind | What it establishes |
| --- | --- |
| `same_recording` | A primary passage and a recording catalogue independently identify this exact recording. Check performer, label, matrix and take. |
| `cycle_heard` | A performance of the cycle is described. The text does not identify this particular movement, performance or recording. |
| `work_heard` | Characters hear or perform the work. Identify other performers in the scene and explain how the audio differs. |
| `comparison` | The writer uses the music in a comparison. This alone gives no evidence of playback. |
| `work_named` | The musical composition is named in the literary text. |
| `text_setting` | The literary text supplies words set to music, including an instrumental arrangement of that setting. |
| `adaptation` | A documented literary source for an opera, incidental music or other instrumental work. The basis states the actual relationship. |
| `literary_response` | A later literary text responds to or accompanies the music. The basis states this direction and chronology. |
| `composer` / `performer` | The named person occurs in the text; this does not identify a particular composition or pressing. |
| `editorial_scene` / `editorial_theme` | Patefona pairs this music with a specific scene or theme in a named work. This is explicitly an editorial choice. |
| `unknown` | Research remains incomplete. A complete release cannot contain this kind for a playable recording. |

The factual basis and original editorial note are separate fields. Neither is
rendered as a quotation from the book. Poems, plays, essays and published librettos
are literary works too; their form must be identified accurately. A source URL
must support the associated claim. A homepage, a plausible title match or a
programme-wide mood is insufficient evidence.

Before accepting an editorial association or an uncertain match, check other
books as well as the programme reading. Log each title variant, translation,
performer, composer, alias, source and edition checked. Inspect the actual
passage for every candidate. Distinguish dialogue, performance, quotation
and comparison. Keep a negative result bounded to the sources checked.
A title match alone cannot identify the recording.

Put the primary passage before discographic sources. Use a separate catalogue
source for the label and take. A change to the label, catalogue number or
matrix invalidates the approved recording identity. Recheck earlier batches
before using the expanded identity fields.

Research batches require an independent factual and editorial review before
integration. Keep correction proposals, research notes and unreviewed work out
of the `batches` directory. Catalogue identity corrections are a separate,
guarded operation; this compiler never edits the catalogue.

At integration, each batch receives a `recording_identities` map containing the
fingerprint of every exact member in the catalogue snapshot used for that review.
Keep that approved map in Git with the batch. The compiler compares it with the
current catalogue and rejects a changed identity, including in preview mode.
It never regenerates an approval from its current input. A corrected identity
requires an explicit new evidence review and a versioned fingerprint update.

## Build and release

Use the current adult radio catalogue, including complete attribution suffixes:

```sh
python3 tools/compile_radio_literary.py \
  --catalog /srv/patefona/radio/data/catalog.json \
  --batches data/radio-literary/batches \
  --output /tmp/patefona-literary-build
```

Coverage follows the same catalogue decision as playout in either adult
region. EU-only recordings require references too. A tombstone, hold or
unreviewed rights scope excludes a flagged recording from both the runtime
and the public index. The build receipt lists these IDs and denial reasons
under `coverage.excluded`. `flagged_playable` counts the raw flag while
`playable` counts eligible IDs. The compiler never consults local audio
files or modifies a flag. Reinstatement automatically restores the coverage
requirement, including the identity check on any previous approval.

The normal build fails on an empty eligible set, missing eligible IDs,
unresolved references, duplicate
membership, malformed evidence or a title that cannot retain its attribution
within the ICY budget. `--allow-incomplete` is for a review preview; its coverage
receipt says that it is incomplete. It is not a complete catalogue release.

The output includes a runtime `radio/literary.json`, a compact site search index,
64 on-demand site shards and a receipt with exact generated file hashes. The
same content revision binds the runtime index and every public shard. Do not
ship unrelated files from an output directory.

Record identity includes the exact ID, source page, title, musical-work field,
writers, artist and work year. Playout resolves the index between tracks. If a
record's identity changes, it emits an explicit unverified state until its
reviewed index is rebuilt. An invalid replacement retains the last valid index;
removing the index retracts its references. Metadata failure does not stop audio. Kids and interstitials do not consult the
adult literary index.

## A reviewed subset

A subset has its own manifest and compiler entry point. It is always an
explicit roster of recordings. The complete build above retains its
exhaustive coverage requirement. Neither the preview output nor its receipt
is a release input. The first subset covers seven movements of Bach's
Goldberg Variations. Bernhard describes Gould playing the cycle. The
recordings feature Kimiko Ishizaka, and the passage identifies no movement.

Run from the reviewed commit with a read-only snapshot of the radio tree.
Use the independently reviewed manifest digest. Never derive a new approval
from changed inputs.

```sh
name=bach-bwv988-bernhard-01.json
set -- --catalog "$RADIO/data/catalog.json" --radio-root "$RADIO" \
  --manifest "data/radio-literary/releases/$name" \
  --manifest-sha256 1aaa1ef65e9450e4e31d53d4a43dc6ac8f81c0e2eb0ff5de15ecb6c2e83c134d \
  --batch "data/radio-literary/batches/$name"
python3 tools/stage_radio_literary_batch.py "$@" --dry-run
python3 tools/stage_radio_literary_batch.py "$@" --output "$STAGE"
python3 tools/stage_radio_literary_batch.py "$@" --verify "$STAGE"
```

Use a new staging directory outside live paths. Verification rebuilds from
the original inputs and compares every file, including the receipt. The
subset path checks the exact catalogue, reviewed evidence, allowlist, content
revision and each audio file selected by playout. This first path only
accepts original, individually reviewed CC0 recordings with worldwide scope
and a matching per-file source. A replacement master, changed identity,
unresolved relation, held member or mismatched hash stops the build.
Unlisted recordings keep the unverified fallback. The receipt reports
`mode=reviewed_subset`, the total playable count and the missing count.
Each release replaces the whole previous set. Carry forward still-approved
members in the next reviewed batch if they should remain visible.

### Cumulative release 02

This release retains the seven approved recordings and adds 31. Thirteen
more recordings belong to the cycle in Bernhard. Eighteen pair Bach with a
passage naming the composer in Goncharov, Proust or Tolstoy. No passage
identifies Ishizaka's recording. Each new note has its own recording source.

For a cumulative manifest, pass the directory to `--batch`. Only the named
components are read. The manifest pins each file and the canonical JSON map
of component names to digests. Each component must still pass its own
membership and identity checks. The allowlist must equal their disjoint union.

```sh
set -- --catalog "$RADIO/data/catalog.json" --radio-root "$RADIO" \
  --manifest data/radio-literary/releases/bach-ishizaka-02.json \
  --manifest-sha256 75e9cb61496270c948f537bb2170d9dee89babe6e5156aefa44d6de878f7bac7 \
  --batch data/radio-literary/batches
python3 tools/stage_radio_literary_batch.py "$@" --dry-run
python3 tools/stage_radio_literary_batch.py "$@" --output "$STAGE"
python3 tools/stage_radio_literary_batch.py "$@" --verify "$STAGE"
```

On an already compatible installation, swap only the verified metadata pair.
Keep the previous pair for rollback. Playout reads the replacement between
tracks. Confirm that the search index, shards and radio agree on the revision.

### Viols and piano, cumulative release 03

The v2 manifest carries forward 38 recordings and adds seven credited
originals. The five viol performances credit Phillipwserna. The two piano
performances credit Constantin Stephan. Each file page identifies the
performance and its CC BY-SA 4.0 licence. The recording source and the
[licence terms](https://creativecommons.org/licenses/by-sa/4.0/) stay linked
from the reference. The unchanged credits page links both independently.
Keep the complete credit in receiver metadata.

The v1 profile remains CC0 only. For each CC BY-SA 4.0 member, v2 requires
a matching source page and review digest, worldwide eligibility, the
approved original audio bytes, an individual review of the underlying
composition and a credit that survives ICY formatting. This profile covers
original scores by composers who died by 1900. The date check is deliberately
narrow. It cannot establish rights to a performance, arrangement or edition.
Review those on the cited recording page before adding an approval.
Do not use this profile for a replacement master, a new arrangement or
unverified rights. Staging writes only metadata. It makes no licensing or
scheduling changes to the station.

```sh
set -- --catalog "$RADIO/data/catalog.json" --radio-root "$RADIO" \
  --manifest data/radio-literary/releases/viols-and-piano-03.json \
  --manifest-sha256 c7211dffbec5523998037ef0467a3ca7d736dd327c2ee2ec6e14713a6a9a9a4b \
  --batch data/radio-literary/batches
python3 tools/stage_radio_literary_batch.py "$@" --dry-run
python3 tools/stage_radio_literary_batch.py "$@" --output "$STAGE"
python3 tools/stage_radio_literary_batch.py "$@" --verify "$STAGE"
```

### Four Seasons, cumulative release 04

Eight performances by John Harrison and the Wichita State University
Chamber Players join the existing 45. Each sonnet heading names a concerto.
The references point to the corresponding lines in the Bärenreiter edition.
The poems are unsigned. They provide no evidence for the performance in 2000.

The v3 manifest also recognises the exact English CC BY-SA 4.0 deed URL.
It must match in the recording, approval and sources. Both the deed and the
standard licence remain in the reference. The v1 and v2 checks are unchanged.

For a deed entry, record the reviewed Commons page revision and the SHA-256
of the file description through the first English deed URL, in addition
to the full page digest. Extract visible text without scripts or styles,
decode HTML entities, collapse whitespace and hash UTF-8 from the file's
Description label through the last character of the URL. Compare that
excerpt again on the source page before release. Dynamic page content may
change the whole page digest. Hold any changed rights text for a new review.

```sh
set -- --catalog "$RADIO/data/catalog.json" --radio-root "$RADIO" \
  --manifest data/radio-literary/releases/vivaldi-sonnets-04.json \
  --manifest-sha256 2c33519369c5c794f9a8720b64fe2db16b70661d3ebf05ba51bf0b3071fcfb4c \
  --batch data/radio-literary/batches
python3 tools/stage_radio_literary_batch.py "$@" --dry-run
python3 tools/stage_radio_literary_batch.py "$@" --output "$STAGE"
python3 tools/stage_radio_literary_batch.py "$@" --verify "$STAGE"
```

## Activation and recovery

For either release mode, stage and verify the entire metadata revision first, then
activate the frontend and the narrowly reviewed runtime changes. Production
radio and mixer directories may contain private operational changes: compare
preimages and preserve those changes. The site deployment helper intentionally
does not replace the live data directory; metadata publication needs its own
manifest and rollback. Stage `radio/data/literary.json` and
`site/data/literary/` from one build receipt. The general sync excludes
these files. Publish `radio/literary.py` before `radio/playout.py`. Confirm the book and degree on live now-playing JSON,
the web view, MCP and an ICY metadata block, while checking audio continuity.

Compact receivers get the degree and English book before the recording title.
Required recording credits retain a separate marker and are reserved before
truncation. The browser displays the selected language's factual basis, original
note and source links. Live radio requires a matching reference from playout;
legacy JSON and Icecast-only fallbacks retain the recording title but expose an
unverified literary state. A missing index leaves catalogue credits visible without a book. Search checks
the file, artist, source page, year, label, catalogue number, matrix, music and
composer against the published credits. Rebuild earlier seven-field indexes
before staging. Static shards serve the catalogue, not evidence for
whatever recording currently happens to reuse an ID. An explicit regional deck
also rejects another region's primary metadata before reading its reference.

Before switching, record the active code versions and exact file hashes for
both metadata locations. Record absent files too. Keep the previous bundle
outside the served tree. Verify the candidate again against current inputs
and stop on any drift or concurrent write. The staging tool never switches
a service. Use the normal protected release procedure and verify both regions,
an unlisted recording, children, interstitials and the receiver credit after
a real transition. If any check fails, restore the prior data pair and
matching code. On a first activation, withdraw the new index and site shards
together. Check the next track, credit, audio, search and returning browser.
A malformed replacement keeps the previous index and is not a rollback.

### Archived recordings, manifest v4

A v4 reviewed subset can carry forward v1–v3 approvals and add individually
reviewed recordings marked `Public domain`. The existing CC0 and CC BY-SA 4.0
validation also applies to v4. Earlier manifest versions continue to reject
archival approvals.

For each archival recording, the `archive` object records the exact artist,
label, catalog number and matrix matching populated catalog fields, the evidence-supported first publication
year, the review date, worldwide scope, and the arrangement and rights basis.
Include separately identified evidence for the pressing, publication,
composition, arrangement and territorial rights. Each item names a source
already cited by the verified reference and gives the SHA-256 of the reviewer's
source snapshot. Pass the snapshot directory with `--archive-evidence`.
Each file is named by its lowercase SHA-256. Staging and verification rehash
those bytes and check the linked sources, file selection and scope. Store the
snapshots with the release evidence. The reviewer establishes the underlying
rights from that evidence.

Pin the catalog's original file digest and the digest and path of the file
chosen by playout. Run the dry-run and verification on a snapshot that
contains those exact files. A changed selected master, original transfer,
matrix, source or scope invalidates the approval. The profile requires
worldwide rights because all current public literary data use a shared
index. Region-limited releases require a region-aware publication path and
stay outside the archive profile.

### Spring Allegro, cumulative release 06

The manifest retains all 56 prior references and adds the first movement of
Vivaldi’s Spring. Apply the source-backed correction for John Harrison’s credit
to the same catalog used to build the references. The catalog SHA in the
manifest is for that corrected catalog. Stage and verify both the catalog and
its public credits with the corrected reference so all surfaces use the same
identity.

### Prati, Valori and Kolodin, cumulative release 07

This v4 subset retains all 57 previously published references and adds three
original piano performances with individual CC BY-SA 4.0 grants. The three
literary passages identify Chopin, Schumann and Mendelssohn respectively;
they do not establish that the particular recorded compositions occur in the
books. All three references therefore retain composer scope.

The Prati correction credits the pianist in the catalogue and public credits,
keeps Chopin as the composer, and preserves the existing performance credit.
The recording-corrections manifest makes the change survive a catalogue
rebuild. The cumulative release pins the corrected catalogue including its
provenance marker and refreshed inputs checksum.

Kolodin's original IMSLP licence was CC BY-NC-ND 4.0. Revision 4036599 records
a licence change approved by the creator to CC BY-SA 4.0 for the unchanged
file group, including the first Fantasia, before its Commons import. The
release evidence retains that revision and its parent; the current Commons
licence label alone is not the approval basis. Valori's original self-upload
already granted CC BY-SA 4.0. Prati's file carries VRT permission 2015120610013684.

Stage from `piano-prati-valori-kolodin-07.json` with the full batch directory
and the exact corrected catalogue. Publish the verified catalogue, public
credits and cumulative runtime/site metadata together. Playout refreshes
literary metadata between tracks. A running MCP process can retain older
cached catalogue credits; verify this surface separately without restarting
the mixer as part of this metadata release.

### Chopin and Liszt, cumulative release 08

This v4 subset preserves all 60 published references and adds the original
CC BY-SA 4.0 performances of Chopin’s Opus 25 No 1 by eldüendesüarez and
Liszt’s Consolation No 3 by Benedict Kramer, recorded by Tobias Lohner.
Huneker names the exact compositions: Chopin chapter VI, and the November
1883 Liszt letter quoted in Franz Liszt chapter VIII, page 394. These are
composition references; neither passage describes these modern recordings.

The Chopin correction preserves its exact predecessor stamp and renders the
full work number and performer credit. The Liszt correction distinguishes
the pianist and recordist from the composer. Publish the cumulative index
from chopin-liszt-native-08.json with matching corrected catalogue and public
credits. Rebuilding from original imports and from the preceding corrected
catalogue must converge on identical metadata, including provenance.

### AFS vocal settings, cumulative release 09

The reviewed v4 subset adds Schubert’s Rastlose Liebe D 138 (first version,
E major), Schumann’s Zum Schluß from Myrthen Opus 25 No 26 (F major), and
Schubert’s Die junge Nonne D 828 (E minor). The exact three 2023 concert
recordings retain the performer names and recording producer supplied by
AFS and its original CC BY-SA 4.0 permission. The literary links are to the
German poems by Goethe, Rückert and Craigher de Jachelutta. Original texts,
score witnesses and recorded tonal centres support each performed setting;
these sources do not establish a particular modern physical score edition.

The cumulative manifest afs-native-09.json preserves all prior 62 records.
Matching catalogue and public-credit corrections restore both performers,
identify each performed version and include the poet’s writer-death date.
Loreley is excluded until the two late Liszt variants can be distinguished.

### ESMUC original permission, cumulative release 10

The reviewed v5 subset adds seven instrumental numbers from ESMUC’s 7 April 2018
Fairy Queen concert. Purcell’s semi-opera adapts Shakespeare’s A Midsummer
Night’s Dream; each card identifies that whole-play relationship and states
that the excerpt is instrumental. Historical score openings and exact donor
FLAC hashes support the movements. The physical performance edition is not
identified. The alleged Act III Hornpipe is excluded: its recorded opening
disagrees with the historical Hornpipe and requires separate identification.

The original institutional permission is CC BY-SA 3.0 Unported, attached
by the contributor to these exact files; it predates their UploadWizard 4.0
label. The original 2017 permission and public VRT record are retained as
source evidence. No private VRT correspondence is asserted. Full credits
name the ensemble, Alba Roca, recordist Marc Urrutia and ESMUC.

The manifest esmuc-native-10.json preserves 65 prior cards and pins the
prior v4 manifest plus the original institutional grant by SHA-256 in
licence-evidence. Matching catalogue and public credits use the 3.0 terms.
All selected audio and territory assignments remain exact.

### ESMUC instrumental continuation, cumulative release 11

Four more exact original FLACs continue the same reviewed institutional
CC BY-SA 3.0 cohort: the Act V Prelude, Second Prelude of Act II,
Fairies’ Dance of Act II, and the instrumental Echo of Act II. The
historical orchestral score expressly directs the Fairies’ Dance as an
instrumental reprise of the preceding chorus. The Echo is the separately
issued instrumental passage; no sung text is attributed to this excerpt.

Original donor revisions, concert credits, exact audio hashes and score
figures support these four settings. The current performance’s physical
printed edition remains unspecified. The cumulative v5 manifest preserves
all 72 preceding cards and the unchanged original-grant evidence.

### Pandora originals and Schubert (85 cards)

`releases/oal-schubert-85.json` retains all 76 preceding strict cards and adds eight Pandora publisher originals under the original EFF Open Audio License 1.0.1 plus Schubert D. 593 No. 1 under its original CC BY 4.0 grant. Original licence text, issuer, edition, exact publisher binaries, source credits and score evidence are pinned by SHA-256. The Schubert credit names Constantin Stephan as pianist and Fish136 as the recording author designated in the original grant.

Profile v6 requires the OAL notice, direct original recording link, same-licence offer for individual standard/warm renditions, and the corresponding isolated EU/World future schedule proof. Both adjacent transitions of an OAL performance have zero overlap. Production publication requires the independently replayed schedule suffix to be installed before the new metadata, with the existing day and mixer preserved. The compiler receipt alone does not certify that activation happened. The exact printed editions used by the modern performers remain unclaimed.

### Dalal Christmas Oratorio (90 cards)

`releases/dalal-five-90.json` preserves the preceding 85 strict cards and adds five movements from Bach’s Christmas Oratorio performed by Phiroz Dalal and St Matthew’s Concert Choir and Orchestra. Original publisher smce is retained in the recording credit. The original 2013 video grant is CC BY 3.0; complete Vorbis packet and decoded PCM equality bind the Commons transfers to that publication. The original publisher identifies German, and the text/version evidence uses the 1734 wordbook and 1856 score. The precise modern printed copies used by the ensemble are not claimed.

The retained eight OAL recordings carry a newly replayed future schedule proof for this catalogue. Only the catalogue input stamp changes in 46 future day files; the installed rotator, both schedule indexes, item chains and current/past days stay fixed. Actual strict staging and coordinated production activation are required before the total becomes 90.

### Brahms and Dowland (92 cards)

`releases/brahms-dowland-92.json` preserves all 90 preceding strict cards and adds two independently reviewed performances. La Pianista’s Brahms Op. 117 No. 1 retains its original CC BY-SA 3.0 grant, with the 1892 Simrock score and Herder’s translated lullaby epigraph as composition-level literary evidence. Makemi’s Dowland Flow, my tears retains CC BY 2.5 and the original soprano-with-lute credit; the English text and performed setting are bound to song II in the 1600 Second Booke. Neither card claims an undocumented modern physical printing.

All eight OAL grants and notices are retained and bound to a fresh native future-schedule proof for the catalogue. Strict actual-media staging, exact-head review, green CI and coordinated activation precede publication.

### Seven original Pandora performances (99 cards)

`releases/pandora-seven-99.json` preserves all 92 preceding strict cards and adds seven independently reviewed original Pandora recordings: six movements from Bach’s Well-Tempered Clavier, Book I, performed by Martha Goldstein on Flemish harpsichord, and the Adagio from Brandenburg Concerto No. 6. The publisher-designated performers, source URL, original EFF Open Audio License 1.0.1, credit and rendition notices are retained.

The C-major Prelude follows the original 35-bar reading without the Schwencke interpolation. Source scores and actual recorded openings establish the other movements and original forces. Forkel and Terry provide the limited cycle references. No undocumented modern physical printing is claimed. All 15 OAL recordings are covered by a fresh native future-programme proof for both scopes, with the loaded and frozen prefix preserved.

Strict actual-media staging, exact-head review, green CI and coordinated schedule/metadata activation precede publication. The separately source-reviewed Brahms Quartet is deferred because it has no actual occurrence in this future schedule; it is not counted.

### Twelve approved Carnival excerpts (111 cards)

`releases/carnival-excerpts-111.json` retains all99 previous cards and adds twelve mechanically trimmed and Vorbis re-encoded movement excerpts from the original Pandora PAN116e performance of Saint-Saens’s Carnival of the Animals. Neal and Nancy O’Doan, Seattle Youth Symphony, Vilem Sokol, Pandora and Intforce are credited. The full publisher original and original EFF OAL1.0.1 notice remain linked.

Schema8 is an explicit case-bound opt-in: the independently approved certificate binds all12 recording IDs, exact admission/work objects, selected excerpt and complete donor digests, original1922 score identity, primary publisher credits and two independent contiguous-interval proofs. The composer death remains1921. Every selected file is hashed during staging; no blanket relaxation of the existing author-date or original-master path. All27 OAL tracks require a fresh native two-scope future schedule with zero overlaps. Raw24MB donor and18MB score are retained as source-audit artifacts; the repository carries the small byte-bound review evidence.

Fourteen new focused tests and the existing25 grant/correction regressions passed. Actual-media strict build, independent exact-head review, greenCI and coordinated metadata/schedule readback precede publication.

### Seven MIT Handel recordings (118 cards)

`releases/mit-handel-seven-118.json` retains the111 published cards and adds seven exact original Vorbis conversions of the1December2001 MIT Messiah performance. A case-bound schema9 profile checks the archived issuer policy and exact MP3 directory entry, the2005 original conversion, full continuous two-channel matching against MIT’s institutional copy, independently reviewed historical musical versions and literary relations. It preserves the original CC BY-SA2.0 licence, concert and conversion credits and the complete selected-file tags. The historical EFF tag is documentary metadata, not the operative grant. The individual standard and warm radio renditions remain under CC BY-SA2.0.

The schedule proof retains all27 OAL recordings and includes all seven MIT recordings in both regions, with zero overlapping edges. The loaded20December programme and all earlier days remain fixed; the23future days run21December–12January. Repository and deployed rotator baselines differ, so only the same minimal CC2 isolation behavior is patched independently into each. The public credits view exposes the original recording, raw tags and rendition notice. Fresh actual-media output/verify, exact-head review, requiredCI, live transaction checks and public readback precede publication.

### Fourteen original Musopen project recordings

`releases/musopen-project-132.json` retains the 118 approved recordings and adds fourteen recordings from Musopen’s first commissioned project. The publisher’s 2012 issue and original CC0 1.0 Universal dedication cover the four Eroica movements, four movements of Beethoven’s Op. 18 No. 6 quartet, Borodin’s In the Steppes of Central Asia, four movements of Brahms’s First Symphony and Beethoven’s Coriolan Overture. The producer’s issued audio and the selected Vorbis files were compared over both channels. The public credits identify the published performers, producer, known encoding contributors and issue date. Session dates and unnamed performers are left unspecified.

The independent source reviews are retained under their SHA-256 names `5e482835a8e2e86a007aa4cc67e21ac87ecc6f64055d329afb8a232f330b16d0` and `3e41bed01ee4d59ec7f2b95c178a98e328409aa6de5875783c2838cd252776aa`. The Coriolan relation uses Collin’s play, the historical full-score comparator and the BnF record of Simrock’s orchestral parts.

The native replay covers 23 future days in each scope and retains all 27 OAL and seven CC BY-SA 2.0 recordings as standalone performances. It pins the installed rotator and the 44 frozen day files. The future cutover uses 46 existing day files and both existing indexes.

### Fifteen Paul Pitman Schubert movements

The 147-card release adds fifteen original solo-piano selections from the 2012 Musopen Kickstarter issue. Each selected FLAC matches its credited publisher track across the full recording. The original CC0 dedication, historical piano scores, Frost's Schubert references, and independent source review are pinned in the release packet. The credits retain 2012 as the issue date. The source catalogue's 2012 composition-year values have been cleared.

The 132 predecessor approvals, unrelated catalogue and credit rows, 27 standalone OAL recordings, and seven standalone MIT recordings retain their approved values. The 20 December calendars and earlier day files are pinned. The rebuilt 21 December through 12 January calendars exchange 46 existing days and two indexes. The actual-media Mac stage and verify precede publication.

### Fourteen Set Chopin Free recordings and the Russian Easter Festival Overture

The 162-card release adds fourteen piano recordings from Musopen’s Set Chopin Free project and the Czech National Symphony Orchestra’s 2012 Musopen issue of Rimsky-Korsakov’s Russian Easter Festival Overture. Each recording has an exact selected-master witness, an original CC0 grant, credited performers, and an independently reviewed historical musical version.

Rimsky-Korsakov’s original 1890 orchestral score carries a separately reviewed expiry determination. The preserved Vorbis credit identifies its Wikimedia contributor. The Chopin credits name the four pianists and identify Julian Fontana as historical editor where supported.

The 147 predecessor approvals and their catalogue and public credits stay pinned. The 20 December loaded day and its frozen prefix are byte-exact in both schedules. Publication uses 46 rebuilt future days and two reviewed index exchanges, with the existing standalone notices retained.
