# Receiver homepage languages

The React receiver supports Russian, English, Simplified Chinese and Hindi.
Russian remains the default. Existing `/?lang=ru` and `/?lang=en` canonical
addresses remain intact; the new native documents are `/zh-hans/` and `/hi/`.
All four advertise reciprocal hreflang, with `/` as x-default. Secondary pages
retain their existing Russian and English content and canonical addresses.

Native document language wins over conflicting query and saved preferences.
Passive visits do not write preferences. Explicit language choices retain the
channel, appearance, other query values and anchors. The same mounted receiver
keeps playing while the language changes. Existing consent, privacy, channel,
volume and playback controls keep their behavior.

`src/lib/i18n-home.ts` translates the receiver, schedule descriptions, status
messages, report disclosure, rear panel and footer. `home-locales.json` owns
page metadata and the language boundary notice. Recordings, programme names,
book titles and catalogue material retain their original language. Other views
use existing Russian or English content, with a visible notice for the two new
homepage languages. No additional recordings or app translations are implied.

`node scripts/home-documents.mjs` generates the two physical Vite HTML entries
from the existing shell. They include native metadata and a localized notice
with language links when JavaScript is disabled. Both documents join the worker
precache. The existing host route rules and worker fallback allowlist are
unchanged; nginx serves their physical directories.

Home URLs and the core-route sitemap consume the reviewed shared SEO passport
at the exact commit recorded in `seo.lock.json`. Normal builds verify the
committed snapshot and generated HTML offline. To refresh explicitly:

```sh
SEO_LOCAL_DIR=/path/to/seo SEO_REF=<full-reviewed-commit-sha> node scripts/home-seo.mjs --refresh
node scripts/home-documents.mjs
```

Run `pnpm lint`, `pnpm test`, `pnpm test:legacy` and `pnpm build`. Node versions
with built-in Web Storage may need `NODE_OPTIONS=--no-experimental-webstorage`
for jsdom tests. The browser suite `e2e/home-locales.spec.ts` covers native
document precedence, passive storage, all four languages at four widths,
keyboard controls, report disclosure, continuous playback through language
changes, no-script metadata and offline native documents. Browser audio uses
the existing local test fixture. It sends no report or analytics event.
