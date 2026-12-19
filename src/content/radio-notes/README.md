# Reading suggestions on the website

This edition covers 3,549 eligible recordings. It leaves out 34 withdrawn
or otherwise ineligible entries. The CC0 book index is a separate dataset.
The audio catalogue, licences, ICY and MCP keep their own release process.

Each recording ID occurs once, in the file selected by its first hexadecimal
digit. The twelve public credit fields in each row follow the order in
`sameCredit`. They must match the published radio credits. Each language
has a byline, a reading locator and an original note. Links lead to a reading
or related source. An editorial pairing makes no claim of playback in a book.

The 53 rows with `reviewed: true` accompany an existing radio reference.
Show the current reference first. Apply its web note only on the matching
index revision. All other rows are labelled as editorial choices, never
exported as evidence or passed to the recording compiler.

When updating this edition, check the eligible roster in both territories,
the credit fields, the published index and the passages behind the copy.
Review both languages independently. Keep the roster digest and revision
in the sibling manifest in sync. Test with `pnpm test` and the browser
cases in `e2e/air-reading.spec.ts`. On stale or missing data, preserve
the title and credits and omit the recommendation.
