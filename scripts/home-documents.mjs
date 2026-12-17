import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const locales = JSON.parse(await readFile(path.join(root, 'src/lib/home-locales.json'), 'utf8'));
const source = await readFile(path.join(root, 'index.html'), 'utf8');
const origin = 'https://patefona.com';
const escape = text => String(text).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const alternatives = Object.entries(locales).map(([lang, copy]) =>
  `    <link data-home-seo rel="alternate" hreflang="${lang}" href="${escape(origin + copy.href)}" />`).join('\n')
  + `\n    <link data-home-seo rel="alternate" hreflang="x-default" href="${origin}/" />`;

export function renderHomeDocument(lang) {
  const copy = locales[lang];
  const languages = Object.entries(locales).map(([id, value]) => `<a href="${escape(value.href)}" lang="${id}"${id === lang ? ' aria-current="page"' : ''}>${value.label}</a>`).join(' · ');
  let result = source.replace('<html lang="ru"', `<html lang="${lang}"`)
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${escape(copy.title)}</title>`)
    .replace(/<noscript>[\s\S]*?<\/noscript>/, `<noscript><p class="notice">${escape(copy.noscript)}</p><nav aria-label="${copy.languages}">${languages}</nav></noscript>`);
  result = result.replace(/<meta (?:name|property)="(description|og:title|og:description|og:url|og:locale|og:image:alt)" content="[^"]*"\s*\/>/g, (tag, key) => {
    const value = key === 'og:title' ? copy.title : key === 'og:url' ? origin + copy.href
      : key === 'og:locale' ? copy.ogLocale : key === 'og:image:alt' ? copy.iconAlt : copy.description;
    return tag.replace(/content="[^"]*"/, `content="${escape(value)}"`);
  });
  result = result.replace(/(<script type="application\/ld\+json">)([\s\S]*?)(<\/script>)/, (_, open, json, close) => {
    const graph = JSON.parse(json);
    for (const node of graph['@graph']) if (node['@type'] === 'WebSite') {
      node.description = copy.description;
      node.inLanguage = Object.keys(locales);
    }
    return open + JSON.stringify(graph).replaceAll('<', '\\u003c') + close;
  });
  return result.replace('</head>', `    <link data-home-seo rel="canonical" href="${origin + copy.href}" />\n${alternatives}\n  </head>`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  for (const lang of ['zh-Hans', 'hi']) {
    const target = path.join(root, locales[lang].href, 'index.html');
    const result = renderHomeDocument(lang);
    if (check) {
      if (await readFile(target, 'utf8') !== result) throw Error(`Stale ${lang} entry; run node scripts/home-documents.mjs`);
    } else {
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, result);
    }
  }
  console.log(check ? 'Native home documents verified' : 'Native home documents generated');
}
