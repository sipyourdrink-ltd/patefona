#!/usr/bin/env node
// Automated localization & hardcoded-string gate for patefona.com (`node app/site/test_i18n.mjs`).
// Fails (exit 1) if:
//   1. I18N.ru and I18N.en have any mismatched keys or sub-keys;
//   2. index.html has any [data-i18n] key missing from I18N.ru or I18N.en, or any hardcoded Cyrillic text in body
//      markup/attributes (outside <head> default SSR meta & bilingual <noscript>);
//   3. Any JS module outside the translation modules (`js/i18n.js`, `js/i18n-catalog.js`, `js/pages.js`, `rank.js`)
//      contains hardcoded Cyrillic string literals (stripping comments first);
//   4. Any playlist, author, or Cyrillic book title in `data/catalog.json` / `data/radio-credits.json` lacks an English translation;
//   5. Local page assets/scripts are cache-busted correctly (legacy `?v=` or a content-addressed `-<12 hex>` name whose
//      SHA-256 prefix matches when the file is present), 404.html/sw.js legacy tokens stay consistent, and every local
//      relative ESM import carries one of those two version markers.

import crypto from "node:crypto";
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

// 1b. Runtime contracts: subkey maps consumed by name from other modules
for (const lang of ["ru", "en"]) {
  const labels = I18N[lang]?.radioAssocLabels;
  if (!labels || typeof labels !== "object") {
    fail(`I18N.${lang}.radioAssocLabels missing (radioGradeLabel reads it by grade name)`);
    continue;
  }
  for (const g of ["likely", "assoc", "sceneAssoc"]) {
    if (typeof labels[g] !== "string" || !labels[g]) fail(`I18N.${lang}.radioAssocLabels.${g} missing or empty`);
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
  path.resolve(HERE, "js/hanukkah-copy.js"),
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

// 5. Cache-busting gate: legacy ?v= tokens and content-addressed hashes must cover every served local asset/import.
const CONTENT_ADDRESSED = /-([0-9a-f]{12})\.(?:css|m?js)$/;
const LEGACY_404_TOKEN = "2026-12-04a";
const LEGACY_SW_TOKEN = "20261204a";
const HANUKKAH_TOKEN = "20261206b";

const sha12 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex").slice(0, 12);

function localAssetPath(ref) {
  const bare = ref.split("?")[0].split("#")[0];
  return path.join(HERE, bare.replace(/^\/+/, ""));
}

function hasVersionQuery(query) {
  return /(?:^|&)v=[^&]+/.test(query);
}

// 5a. index.html <link href> / <script src>: legacy ?v= or content-addressed -<12 hex>.
// Absent content-addressed page assets are allowed (public checkout prunes some served CSS); when the file exists its hash must match.
for (const tag of htmlRaw.matchAll(/<(?:link|script)\b[^>]*>/gi)) {
  const isStylesheet = /^<link\b/i.test(tag[0]) && /\brel="[^"]*\bstylesheet\b/i.test(tag[0]);
  const isScript = /^<script\b/i.test(tag[0]) && /\bsrc="/i.test(tag[0]);
  if (!isStylesheet && !isScript) continue;
  const ref = tag[0].match(/\b(?:href|src)="([^"]+)"/i)?.[1];
  if (!ref || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref)) continue;
  const qIdx = ref.indexOf("?");
  const bare = (qIdx === -1 ? ref : ref.slice(0, qIdx)).split("#")[0];
  const query = qIdx === -1 ? "" : ref.slice(qIdx + 1);

  if (/hanukkah(?:-copy)?\.(?:css|m?js)$/i.test(bare)) {
    if (!new RegExp(`(?:^|&)v=${HANUKKAH_TOKEN}(?:&|$)`).test(query)) {
      fail(`index.html ${bare} must use ?v=${HANUKKAH_TOKEN}`);
    }
    continue;
  }

  if (hasVersionQuery(query)) continue;

  const ca = bare.match(CONTENT_ADDRESSED);
  if (!ca) {
    fail(`index.html asset "${ref}" is neither ?v= versioned nor content-addressed (-<12 hex>)`);
    continue;
  }
  const abs = localAssetPath(ref);
  if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
    const actual = sha12(abs);
    if (actual !== ca[1]) {
      fail(`index.html content-addressed hash mismatch: "${ref}" claims ${ca[1]} but SHA-256 prefix is ${actual}`);
    }
  }
}

// 5b. 404.html and sw.js keep their own legacy tokens, and those tokens must agree with each other.
const html404 = fs.readFileSync(path.join(HERE, "404.html"), "utf-8");
const token404 = html404.match(/\/style\.css\?v=([^"'&\s]+)/)?.[1];
if (token404 !== LEGACY_404_TOKEN) {
  fail(`404.html expected /style.css?v=${LEGACY_404_TOKEN}, found ${token404 ? `/style.css?v=${token404}` : "no reference"}`);
}
const swRaw = fs.readFileSync(path.join(HERE, "sw.js"), "utf-8");
const swToken = swRaw.match(/CACHE_NAME\s*=\s*["'][^"']*?-([0-9a-z]+)["']/)?.[1];
if (swToken !== LEGACY_SW_TOKEN) {
  fail(`sw.js CACHE_NAME token expected ${LEGACY_SW_TOKEN}, found ${swToken || "none"}`);
}
if (token404 && swToken && token404.replace(/-/g, "") !== swToken) {
  fail(`404.html token ${token404} and sw.js token ${swToken} disagree`);
}

// 5c. Every local relative ESM import carries ?v= or a content-addressed filename; content-addressed modules are hashed/checked.
const missingModules = new Map();
for (const file of walkJs(HERE)) {
  if (/^test_.*\.mjs$/.test(path.basename(file)) || file.includes(`${path.sep}vendor${path.sep}`)) continue;
  const src = stripJsComments(fs.readFileSync(file, "utf-8"));
  for (const m of src.matchAll(/\bfrom\s+["'](\.\.?\/[^"']+)["']/g)) {
    const spec = m[1];
    const qIdx = spec.indexOf("?");
    const bare = qIdx === -1 ? spec : spec.slice(0, qIdx);
    const query = qIdx === -1 ? "" : spec.slice(qIdx + 1);
    const relFile = path.relative(HERE, file);

    if (hasVersionQuery(query)) continue;

    const ca = bare.match(CONTENT_ADDRESSED);
    if (!ca) {
      fail(`${relFile}: relative import "${spec}" has neither ?v= nor a content-addressed -<12 hex> name`);
      continue;
    }
    const abs = path.resolve(path.dirname(file), bare);
    const absRel = path.relative(HERE, abs);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      const entry = missingModules.get(absRel) || { spec, importers: [] };
      entry.importers.push(relFile);
      missingModules.set(absRel, entry);
      continue;
    }
    const actual = sha12(abs);
    if (actual !== ca[1]) {
      fail(`[content-addressed hash mismatch] ${relFile}: "${spec}" claims ${ca[1]} but SHA-256 prefix is ${actual}`);
    }
  }
}
for (const [absRel, { spec, importers }] of [...missingModules].sort(([a], [b]) => a.localeCompare(b))) {
  fail(`[missing content-addressed module] ${absRel} ("${spec}", imported by ${[...new Set(importers)].sort().join(", ")}) is not present in this checkout`);
}

// 5d. js/versions.json: every versioned module keeps its sha12 and the exact ?v= its importers must use.
//     Browsers hold a ?v= URL for hours (Cloudflare Browser Cache TTL), so a content change without a bump
//     ships stale code — this gate fails instead. After editing a file: refresh its {v, sha12} here AND the
//     importers' ?v= query in the same commit.
{
  const versionsPath = path.join(HERE, "js", "versions.json");
  if (!fs.existsSync(versionsPath)) {
    fail("js/versions.json is missing (cache-bust gate)");
  } else {
    const versions = JSON.parse(fs.readFileSync(versionsPath, "utf-8"));
    const importersByTarget = new Map();
    for (const file of walkJs(HERE)) {
      if (/^test_.*\.mjs$/.test(path.basename(file)) || file.includes(`${path.sep}vendor${path.sep}`)) continue;
      const src = stripJsComments(fs.readFileSync(file, "utf-8"));
      for (const m of src.matchAll(/\bfrom\s+"(\.[^"]+)"/g)) {
        const spec = m[1];
        const qIdx = spec.indexOf("?");
        const bare = (qIdx === -1 ? spec : spec.slice(0, qIdx)).replace(/^\.\//, "");
        const query = qIdx === -1 ? "" : spec.slice(qIdx + 1);
        const relFile = path.relative(HERE, file);
        const target = relFile.includes(`${path.sep}js${path.sep}`) || relFile.startsWith(`js${path.sep}`)
          ? bare.replace(/^\.\.\//, "")
          : `js/${bare.replace(/^js\//, "")}`;
        const norm = bare.startsWith("js/") ? bare : (relFile.startsWith("js/") ? `js/${bare}` : `js/${bare.replace(/^js\//, "")}`);
        const rec = importersByTarget.get(norm) || { queries: new Set(), importers: new Set() };
        if (query.startsWith("v=")) rec.queries.add(query.slice(2));
        rec.importers.add(relFile);
        importersByTarget.set(norm, rec);
      }
    }
    for (const [rel, rec] of Object.entries(versions)) {
      const p = path.join(HERE, rel);
      if (!fs.existsSync(p)) { fail(`js/versions.json lists missing file "${rel}"`); continue; }
      const actual = sha12(p);
      if (actual !== rec.sha12) {
        fail(`[versions.json stale sha] ${rel}: sha12 ${rec.sha12} but file is ${actual}; update js/versions.json and every ?v=${rec.v} import in the same commit`);
      }
      const imported = importersByTarget.get(rel);
      if (imported && imported.queries.size && !imported.queries.has(rec.v)) {
        fail(`[versions.json v drift] ${rel}: importers use ?v=${[...imported.queries].join(",")} but js/versions.json pins v=${rec.v} (from ${[...imported.importers].sort().join(", ")})`);
      }
    }
  }
}

if (failures.length) {
  console.error(`❌ test_i18n FAILED (${failures.length} issue(s)):\n- ` + failures.join("\n- "));
  process.exit(1);
}
console.log(`✅ test_i18n PASSED: ${ruKeys.length} UI keys in 1:1 RU/EN parity, 0 hardcoded UI strings, 100% playlist/author/book EN coverage, cache-bust versions pinned.`);
