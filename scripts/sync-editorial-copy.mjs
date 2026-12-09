/** Preserve the original bilingual editorial copy as static, reviewable source.
 * React owns routing and interactive controls; the legacy DOM handlers are not shipped.
 * Run after an intentional update to app/site/js/pages.js or its copy inputs.
 */
import { writeFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
const dom = new JSDOM('', { url: 'https://patefona.com/' });
for (const key of ['window', 'document', 'location', 'navigator', 'localStorage']) {
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
}
// The legacy snapshot references a missing optional directory renderer.
// Keep its available stream cards verbatim; do not invent directory listings.
globalThis.renderListenElsewhereHtml = () => '';
const pages = await import('../app/site/js/pages.js');
const { I18N } = await import('../app/site/js/i18n.js');
const content = {};
for (const lang of ['ru', 'en']) {
  const t = I18N[lang];
  content[lang] = {
    about: pages.renderAboutHtml(lang, t),
    aboutKids: pages.renderAboutHtml(lang, t, { isKids: true }),
    pricing: pages.renderPricingHtml(lang, t),
    terms: pages.renderTermsHtml(lang, t),
    privacy: pages.renderPrivacyHtml(lang, t, { analyticsOff: true }),
    streams: pages.renderStreamsHtml(lang, t),
    streamsKids: pages.renderStreamsHtml(lang, t, { isKids: true }),
    mcp: pages.renderMcpHtml(lang, t),
    mcpKids: pages.renderMcpHtml(lang, t, { isKids: true }),
  };
}
await writeFile(new URL('../src/content/editorial.json', import.meta.url), JSON.stringify(content, null, 2) + '\n');
await writeFile(new URL('../src/content/direct-streams.json', import.meta.url), JSON.stringify(pages.DIRECT_STREAMS, null, 2) + '\n');
console.log('Preserved 18 editorial documents from the legacy source.');
