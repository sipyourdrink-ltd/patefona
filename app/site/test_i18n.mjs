#!/usr/bin/env node
// Automated localization & hardcoded-string gate for patefona.com (`node app/site/test_i18n.mjs`).
// Fails (exit 1) if:
//   1. I18N.ru and I18N.en have any mismatched keys or sub-keys;
//   2. index.html has any [data-i18n] key missing from I18N.ru or I18N.en;
//   3. index.html has any hardcoded Cyrillic text in body markup/attributes (outside <head> default SSR meta & bilingual <noscript>);
//   4. Any JS module outside the translation modules (`js/i18n.js`, `js/i18n-catalog.js`, `js/pages.js`, `rank.js`)
//      contains hardcoded Cyrillic string literals (stripping comments first);
//   5. Any playlist, author, or Cyrillic book title in `data/catalog.json` / `data/radio-credits.json` lacks an English translation!

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { I18N, PROGRAMS } = await import(path.join(HERE, "js/i18n.js"));
const {
  PLAYLISTS_EN,
  localizeAuthor,
  localizeBook,
  localizePlaylist,
  hasCyrillic,
} = await import(path.join(HERE, "js/i18n-catalog.js"));

const failures = [];
const fail = (msg) => failures.push(msg);

// 1. Key parity between I18N.ru and I18N.en
const ruKeys = Object.keys(I18N.ru).sort();
const enKeys = Object.keys(I18N.en).sort();
for (const k of ruKeys) {
  if (!(k in I18N.en)) fail(`I18N.en missing key "${k}"`);
  else if (typeof I18N.ru[k] !== typeof I18N.en[k]) fail(`I18N["${k}"] type mismatch: ru=${typeof I18N.ru[k]} vs en=${typeof I18N.en[k]}`);
  else if (typeof I18N.ru[k] === "object" && !Array.isArray(I18N.ru[k])) {
    for (const sk of Object.keys(I18N.ru[k])) {
      if (!(sk in I18N.en[k])) fail(`I18N.en.${k} missing subkey "${sk}"`);
    }
  }
}
for (const k of enKeys) {
  if (!(k in I18N.ru)) fail(`I18N.ru missing key "${k}"`);
}
for (const [pid, pair] of Object.entries(PROGRAMS)) {
  if (!Array.isArray(pair) || pair.length !== 2 || !pair[0] || !pair[1] || hasCyrillic(pair[1])) {
    fail(`PROGRAMS.${pid} missing clean English label`);
  }
}

// 2. index.html: [data-i18n] coverage & zero hardcoded Cyrillic in body (outside bilingual <noscript>)
const htmlRaw = fs.readFileSync(path.join(HERE, "index.html"), "utf-8");
for (const m of htmlRaw.matchAll(/data-i18n="([^"]+)"/g)) {
  const key = m[1];
  if (typeof I18N.ru[key] !== "string" || typeof I18N.en[key] !== "string") {
    fail(`index.html data-i18n="${key}" is not a string in both I18N.ru and I18N.en`);
  }
}
const bodyOnly = (htmlRaw.split(/<body[^>]*>/i)[1] || "")
  .replace(/<!--[\s\S]*?-->/g, "")
  .replace(/<noscript>[\s\S]*?<\/noscript>/gi, "");
if (hasCyrillic(bodyOnly)) {
  const lines = bodyOnly.split("\n").filter((l) => hasCyrillic(l));
  fail(`index.html <body> contains hardcoded Cyrillic strings:\n  ${lines.join("\n  ")}`);
}

// 3. No hardcoded Cyrillic code literals in UI logic modules
const EXEMPT_JS = new Set([
  path.resolve(HERE, "js/i18n.js"),
  path.resolve(HERE, "js/i18n-catalog.js"),
  path.resolve(HERE, "js/pages.js"),
  path.resolve(HERE, "js/shared-legal.js"),
  path.resolve(HERE, "rank.js"),
  path.resolve(HERE, "test_i18n.mjs"),
]);

function stripJsComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

function walkJs(dir, acc = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === "data" || ent.name === "jingles" || ent.name === "tools") continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkJs(full, acc);
    else if (/\.(m?js)$/.test(ent.name)) acc.push(path.resolve(full));
  }
  return acc;
}

for (const file of walkJs(HERE)) {
  if (EXEMPT_JS.has(file) || /^test_.*\.mjs$/.test(path.basename(file))) continue;
  const code = stripJsComments(fs.readFileSync(file, "utf-8"));
  const badLines = [];
  code.split("\n").forEach((line, idx) => {
    if (hasCyrillic(line)) {
      // Only radio.js's bilingual stationBrand() is permitted if needed — check strictly!
      if (path.basename(file) === "radio.js" && line.includes('stationBrand()')) return;
      badLines.push(`${path.relative(HERE, file)}:${idx + 1}: ${line.trim()}`);
    }
  });
  if (badLines.length) fail(`Hardcoded Cyrillic string in UI code:\n  ${badLines.join("\n  ")}`);
}

// 4. Verify 100% English coverage across data/catalog.json & data/radio-credits.json
const catPath = path.join(HERE, "data/catalog.json");
if (fs.existsSync(catPath)) {
  const cat = JSON.parse(fs.readFileSync(catPath, "utf-8"));
  for (const p of cat.playlists || []) {
    if (!PLAYLISTS_EN[p.key]) fail(`Missing PLAYLISTS_EN["${p.key}"] (${p.name})`);
    const lp = localizePlaylist(p, "en");
    if (hasCyrillic(lp.name) || hasCyrillic(lp.about) || hasCyrillic(lp.authors)) {
      fail(`Untranslated Cyrillic in playlist ${p.key}: ${JSON.stringify(lp)}`);
    }
  }
  for (const s of cat.scenes || []) {
    const aEn = localizeAuthor(s.author, "en");
    if (hasCyrillic(aEn)) fail(`Untranslated author in scene #${s.id}: "${s.author}" -> "${aEn}"`);
    const bEn = localizeBook(s.book, s.en?.book, "en");
    if (hasCyrillic(bEn)) fail(`Untranslated book in scene #${s.id}: "${s.book}" -> "${bEn}"`);
  }
}

const credPath = path.join(HERE, "data/radio-credits.json");
if (fs.existsSync(credPath)) {
  const creds = JSON.parse(fs.readFileSync(credPath, "utf-8"));
  for (const c of creds.credits || []) {
    if (c.book) {
      const bEn = localizeBook(c.book, "", "en");
      if (hasCyrillic(bEn)) fail(`Untranslated credit book: "${c.book}" -> "${bEn}"`);
    }
  }
}

// 5. Verify consistent ?v= cache-buster across index.html, 404.html, sw.js, and ALL local relative ESM imports
const cssVerMatch = htmlRaw.match(/href="style\.css\?v=([^"]+)"/);
const appVerMatch = htmlRaw.match(/src="app\.js\?v=([^"&]+)(?:&amp;hotfix=[\w-]+)?"/);
const verToken = cssVerMatch?.[1] || "";
if (!verToken || appVerMatch?.[1] !== verToken) {
  fail(`index.html ?v= mismatch: style.css=${cssVerMatch?.[1]} vs app.js=${appVerMatch?.[1]}`);
}
const html404 = fs.readFileSync(path.join(HERE, "404.html"), "utf-8");
if (!html404.includes(`/style.css?v=${verToken}`)) {
  fail(`404.html missing /style.css?v=${verToken}`);
}
const swRaw = fs.readFileSync(path.join(HERE, "sw.js"), "utf-8");
if (!swRaw.includes(verToken.replace(/-/g, ""))) {
  fail(`sw.js CACHE_NAME does not match version token ${verToken}`);
}
for (const file of walkJs(HERE)) {
  if (/^test_.*\.mjs$/.test(path.basename(file)) || file.includes(`${path.sep}vendor${path.sep}`)) continue;
  const src = stripJsComments(fs.readFileSync(file, "utf-8"));
  for (const m of src.matchAll(/\bfrom\s+["'](\.\.?\/[^"']+)["']/g)) {
    const spec = m[1];
    if (!spec.endsWith(`?v=${verToken}`)) {
      fail(`${path.relative(HERE, file)}: relative import "${spec}" missing ?v=${verToken}`);
    }
  }
}

if (failures.length) {
  console.error(`❌ test_i18n FAILED (${failures.length} issue(s)):\n- ` + failures.join("\n- "));
  process.exit(1);
}
console.log(`✅ test_i18n PASSED: ${ruKeys.length} UI keys in 1:1 RU/EN parity, 0 hardcoded UI strings, 100% playlist/author/book EN coverage.`);
