# V5 original Creative Commons grants

A `reviewed_subset` manifest can opt into schema 5 for CC BY-SA 1.0, 2.0, 2.5,
3.0 and 4.0 and CC BY 2.0, 2.5, 3.0 and 4.0. Use the matching Generic,
Unported or International licence. Keep the verified version in the catalogue,
approval, published licence link and recording attribution. Each earlier
manifest schema retains its existing rights rules.

For a new attributed original, add an `original_grant` object to its recording
approval. Supply `licence` and `licence_url` for the original grant, the exact
cited historical source `url` and numeric `revision`, a literal
`declaration` token from that source, and the `snapshot_sha256` of the
saved source bytes. The declaration can be a standalone exact licence label, a
versioned template token such as `cc-by-sa-2.5`, or the exact canonical
licence URL. The builder matches the whole token in the pinned snapshot.

An independent reviewer must establish that the source records the copyright
holder's grant for that recording and credit. A later template's label alone
does not establish the original grant. Keep the recording page evidence,
the full credit in the catalogue and receivers, the composer-original score
review with last writer death by 1900, and the originally selected library
audio digest. V5 requires worldwide eligibility.

Save each grant snapshot by its lowercase SHA-256 filename under a local
directory and pass that directory via `--licence-evidence` in both staging and
verification. To carry an unchanged BY-SA 4.0 approval forward, independently
verify the previous v2–v4 release manifest, store its exact bytes in the same
directory using its SHA-256 filename, and pin that digest as
`previous_manifest_sha256` in the new manifest. The new stage still verifies the
inherited approval, catalogue identity and selected audio. Archived public-domain
recordings retain the v4 documentary and `--archive-evidence` requirements.

```sh
python3 tools/stage_radio_literary_batch.py --catalog "$CATALOG" \
  --batch "$BATCHES" --radio-root "$RADIO" --manifest "$MANIFEST" \
  --manifest-sha256 "$MANIFEST_SHA256" --licence-evidence "$GRANTS" --dry-run
```
