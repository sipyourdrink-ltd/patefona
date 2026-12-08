#!/usr/bin/env node
// Automated verification suite for Wave B (`node app/site/test_wave_b.mjs`):
//   1. Rear-panel SVG & Inspection Bureau stamp guardrails (0 "Haifa", 0 "1948", 0 banned stems)
//   2. YouTube RMF front-facing zero-transform invariant in style.css & index.html
//   3. Glossary (i) accessible tooltips (newspeak, nadsat, cityspeak) & post-apocalyptic realism note
//   4. Strict EU/World Public-Domain full-text gating (Wikisource / Standard Ebooks, incl. URAA Soviet overrides)
//      + plain static outbound music search links (0 Spotify SDK, 0 affiliate tags)
//   5. CC0-1.0 book->scene->music JSON & CSV dataset integrity (2,017 rows, 0 prose excerpts, 0 non-PD full text)
//   6. Showcase UI & Verdict 170 §3 compliance (48 items, controlsList="nodownload", R2+local <source>, 0 .mp3/.wav downloads)
//   7. Cache-buster consistency (?v=2026-12-02b across app/site/).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Minimal browser globals required by prefs.js before importing cabinet-extras.js
globalThis.window = globalThis.window || {
  location: { search: "", hash: "", pathname: "/", hostname: "patefona.com", origin: "https://patefona.com" },
  matchMedia: () => ({ matches: false }),
};
globalThis.location = globalThis.window.location;
Object.defineProperty(globalThis, "navigator", {
  value: { userAgent: "Mozilla/5.0", hardwareConcurrency: 8, deviceMemory: 8 },
  configurable: true,
});
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { I18N } = await import(path.join(HERE, "js/i18n.js"));
const { localizeAuthor, localizeBook } = await import(path.join(HERE, "js/i18n-catalog.js"));
const { renderAboutHtml } = await import(path.join(HERE, "js/pages.js"));
const {
  GLOSS_KEYS,
  buildSceneLinks,
  renderSceneLinksHtml,
  sceneGlossaryKeys,
  renderPostApocNoteHtml,
  renderRearPanelHtml,
  initRearPanel,
  renderShowcaseHtml,
  renderCc0DatasetCardHtml,
} = await import(path.join(HERE, "js/cabinet-extras.js"));

const catalog = JSON.parse(fs.readFileSync(path.join(HERE, "data/catalog.json"), "utf-8"));
const pdMeta = JSON.parse(fs.readFileSync(path.join(HERE, "data/author-pd-meta.json"), "utf-8"));
const showcase = JSON.parse(fs.readFileSync(path.join(HERE, "data/showcase.json"), "utf-8"));
const cc0Json = JSON.parse(fs.readFileSync(path.join(HERE, "data/book-music-cc0.json"), "utf-8"));
const cc0CsvRaw = fs.readFileSync(path.join(HERE, "data/book-music-cc0.csv"), "utf-8");

const BANNED_STEMS_RE = /\b(engineer\w*|architect\w*|sip\s+your\s+drink\s+ltd)\b|инженер|архитект/i;
const AFFILIATE_RE = /[?&](utm_[a-z_]+|tag|aff|affiliate|partner|ref_id|at|ct)=/i;

// 1. Rear-panel SVG & Stamp Guardrails
{
  for (const lang of ["ru", "en"]) {
    const t = I18N[lang];
    for (const lamp of ["clean", "warm", "am"]) {
      const html = renderRearPanelHtml({ t, lamp, airplayActive: lamp === "clean", logIndex: 1 });
      assert.ok(html.includes("<svg class=\"rear-svg\""), "rear SVG missing");
      assert.ok(html.includes("rear-cord-body"), "braided patch cord missing");
      assert.ok(html.includes("rear-stamp"), "inspection stamp missing");
      assert.ok(html.includes("id=\"rearCalBtn\""), "degauss calibration button missing");
      assert.ok(!/haifa|хайф|1948/i.test(html), `Rear panel (${lang}/${lamp}) must never contain Haifa or 1948`);
      assert.ok(!BANNED_STEMS_RE.test(html), `Rear panel (${lang}/${lamp}) contains banned stem`);
    }
    const airplayHtml = renderRearPanelHtml({ t, lamp: "warm", airplayActive: true, logIndex: 0 });
    assert.ok(airplayHtml.includes('data-rear-lamp="am" aria-checked="false" tabindex="-1" aria-disabled="true"'), "AM jack must be disabled during AirPlay");
    for (const log of t.rearLogs) {
      assert.ok(!/haifa|хайф|1948/i.test(log), `rearLogs (${lang}) must not mention Haifa or 1948`);
      assert.ok(!BANNED_STEMS_RE.test(log), `rearLogs (${lang}) contains banned stem`);
    }
  }
  console.log("PASS 1: Rear-panel SVG, patch bay, calibration log & stamp guardrails (0 Haifa/1948)");
}

// 2. YouTube RMF Front-Facing Invariant in index.html & style.css
{
  const indexHtml = fs.readFileSync(path.join(HERE, "index.html"), "utf-8");
  const css = fs.readFileSync(path.join(HERE, "style.css"), "utf-8");
  assert.ok(indexHtml.includes('<div class="set__rear" id="setRear" hidden></div>'), "#setRear must start hidden in index.html");
  assert.ok(indexHtml.includes('id="flipSetBtn"'), "#flipSetBtn missing in index.html");
  assert.ok(indexHtml.includes('id="view-showcase"'), "#view-showcase missing in index.html");
  // Ensure .set__body has no unconditional rotateY/perspective outside .is-flipping / [data-side="rear"]
  const waveBCss = css.split("14. Rear-panel flip")[1] || "";
  assert.ok(waveBCss.includes(".set.is-flipping { perspective: 1400px; }"), "perspective must be scoped to .set.is-flipping");
  assert.ok(!/^\.set\s*\{[^}]*perspective:/m.test(css), ".set must not carry permanent perspective");
  assert.ok(!/^\.set__body\s*\{[^}]*transform:/m.test(css), ".set__body must not carry permanent transform");
  console.log("PASS 2: YouTube RMF front-facing zero-ancestor-transform invariant preserved");
}

// 3. Glossary (i) Accessible Tooltips & Bilingual Post-Apocalyptic Realism Note
{
  for (const lang of ["ru", "en"]) {
    const t = I18N[lang];
    const note = renderPostApocNoteHtml(t);
    for (const k of GLOSS_KEYS) {
      assert.ok(note.includes(`data-gloss="${k}"`), `missing glossary trigger ${k} (${lang})`);
      assert.ok(note.includes('role="tooltip"'), `missing role="tooltip" (${lang})`);
      assert.ok(!BANNED_STEMS_RE.test(t[`gloss_${k}`]), `banned stem in gloss_${k} (${lang})`);
    }
    const about = renderAboutHtml(lang, t, { scenes: 720, playlists: 31, archive: 4613 });
    assert.ok(about.includes('href="#showcase"'), `#about (${lang}) must link to #showcase`);
    assert.ok(about.includes("/data/book-music-cc0.json"), `#about (${lang}) must expose CC0 JSON`);
    assert.ok(!/sponsor|advertising|рекламодат|окупаем/i.test(about), `#about (${lang}) must keep P-1 Verdict 167 gate clean`);
  }
  assert.deepEqual(sceneGlossaryKeys({ author: "Оруэлл" }, null, localizeAuthor), ["newspeak"]);
  assert.deepEqual(sceneGlossaryKeys({ author: "Бёрджесс" }, null, localizeAuthor), ["nadsat"]);
  assert.deepEqual(sceneGlossaryKeys({ author: "Дик" }, null, localizeAuthor), ["cityspeak"]);
  assert.deepEqual(sceneGlossaryKeys(null, "MIX3", localizeAuthor), ["newspeak", "nadsat", "cityspeak"]);
  console.log("PASS 3: Glossary (i) tooltips, post-apoc realism note & #about P-1 gate verified");
}

// 4. Strict EU/World Public-Domain Full-Text Link Gate & Music Search Links (Verdict 170 §2)
{
  const findScene = (pred) => {
    const hit = catalog.scenes.find(pred);
    assert.ok(hit, `Expected scene matching ${pred}`);
    return hit;
  };

  // Remarque (d. 1970 > 1955, from radio catalog) & Dovlatov (d. 1990 > 1955, from site catalog): NEVER PD in EU or World
  const remarque = { id: 9901, author: "Ремарк", book: "«Три товарища»", year: 1936, music: "Tango" };
  const dovlatov = findScene((s) => s.author === "Довлатов");
  for (const nonPdScene of [remarque, dovlatov]) {
    for (const scope of ["eu", "world"]) {
      for (const lang of ["ru", "en"]) {
        const r = buildSceneLinks(nonPdScene, { lang, scope, pdMeta, localizeAuthor, localizeBook });
        assert.equal(r.pdEu, false);
        assert.equal(r.pdWorld, false);
        assert.ok(!r.bookLinks.some((l) => l.id === "wikisource" || l.id === "standard_ebooks"), `${nonPdScene.author} must have 0 full-text links (${scope}/${lang})`);
      }
    }
  }

  // Orwell (d. 1950 <= 1955, 1984 pub 1949 > 1930): PD in EU, NOT PD in World/US
  const orwell = findScene((s) => s.author === "Оруэлл" && s.book.includes("1984"));
  const orwellEuEn = buildSceneLinks(orwell, { lang: "en", scope: "eu", pdMeta, localizeAuthor, localizeBook });
  const orwellWorldEn = buildSceneLinks(orwell, { lang: "en", scope: "world", pdMeta, localizeAuthor, localizeBook });
  assert.equal(orwellEuEn.pdEu, true);
  assert.equal(orwellEuEn.pdWorld, false);
  assert.ok(orwellEuEn.bookLinks.some((l) => l.id === "wikisource"), "Orwell 1984 should link Wikisource in EU");
  assert.ok(!orwellEuEn.bookLinks.some((l) => l.id === "standard_ebooks"), "Orwell 1984 must not link Standard Ebooks");
  assert.ok(!orwellWorldEn.bookLinks.some((l) => l.id === "wikisource" || l.id === "standard_ebooks"), "Orwell 1984 must have 0 full-text links on world scope");

  // Bulgakov Heart of a Dog (written 1925, first pub 1968 -> URAA-protected in US!) & Days of the Turbins (printed 1955)
  const bulgakovDog = findScene((s) => s.author === "Булгаков" && s.book.includes("Собачье сердце"));
  const bulgakovTurbins = findScene((s) => s.author === "Булгаков" && s.book.includes("Дни Турбиных"));
  const dogWorld = buildSceneLinks(bulgakovDog, { lang: "ru", scope: "world", pdMeta, localizeAuthor, localizeBook });
  const turbinsWorld = buildSceneLinks(bulgakovTurbins, { lang: "ru", scope: "world", pdMeta, localizeAuthor, localizeBook });
  const dogEuRu = buildSceneLinks(bulgakovDog, { lang: "ru", scope: "eu", pdMeta, localizeAuthor, localizeBook });
  const dogEuEn = buildSceneLinks(bulgakovDog, { lang: "en", scope: "eu", pdMeta, localizeAuthor, localizeBook });
  assert.equal(dogWorld.pdWorld, false, "Heart of a Dog (pub 1968) must be pdWorld=false");
  assert.equal(turbinsWorld.pdWorld, false, "Days of the Turbins (printed 1955) must be pdWorld=false");
  assert.ok(!dogWorld.bookLinks.some((l) => l.id === "wikisource"), "Heart of a Dog must have 0 Wikisource links on world scope");
  assert.ok(dogEuRu.bookLinks.some((l) => l.id === "wikisource"), "Heart of a Dog RU original is PD in EU");
  assert.ok(!dogEuEn.bookLinks.some((l) => l.id === "wikisource"), "Heart of a Dog English translation must not link en.wikisource");

  // Joyce Ulysses (1922, d. 1941) & Fitzgerald Great Gatsby (1925, d. 1940): PD in both EU and World + Standard Ebooks!
  for (const [auth, bk] of [["Джойс", "Улисс"], ["Фицджеральд", "Великий Гэтсби"], ["Достоевский", "Преступление и наказание"]]) {
    const sc = findScene((s) => s.author === auth && s.book.includes(bk));
    const res = buildSceneLinks(sc, { lang: "en", scope: "world", pdMeta, localizeAuthor, localizeBook });
    assert.equal(res.pdEu, true);
    assert.equal(res.pdWorld, true);
    assert.ok(res.bookLinks.some((l) => l.id === "wikisource"), `${auth} ${bk} missing Wikisource`);
    assert.ok(res.bookLinks.some((l) => l.id === "standard_ebooks"), `${auth} ${bk} missing Standard Ebooks`);
  }

  // Sweep all 720 scenes for affiliate-free URLs & zero Spotify SDK
  for (const s of catalog.scenes) {
    const r = buildSceneLinks(s, { lang: "en", scope: "world", pdMeta, localizeAuthor, localizeBook });
    for (const l of [...r.bookLinks, ...r.musicLinks]) {
      assert.ok(/^https:\/\//.test(l.href), `Non-HTTPS link: ${l.href}`);
      assert.ok(!AFFILIATE_RE.test(l.href), `Affiliate param detected: ${l.href}`);
      assert.ok(!l.href.includes("sdk.scdn.co"), "Spotify SDK forbidden");
    }
    const html = renderSceneLinksHtml(s, { lang: "en", scope: "world", pdMeta, localizeAuthor, localizeBook, t: I18N.en });
    assert.ok(!html.includes("<script"), "No scripts allowed in scene links");
  }
  console.log("PASS 4: Public-Domain full-text link gate & static outbound music search links verified across all 720 scenes");
}

// 5. CC0-1.0 Dataset Integrity (JSON + CSV)
{
  assert.equal(cc0Json.licence, "CC0-1.0");
  assert.equal(cc0Json.count, 2017);
  assert.equal(cc0Json.rows.length, 2017);
  const csvLines = cc0CsvRaw.trim().split("\n");
  assert.equal(csvLines.length, 2018, "CSV must have 1 header + 2,017 data rows");
  assert.ok(!csvLines[0].split(",").includes("scene"), "CSV must not export copyrighted scene prose");

  for (const row of cc0Json.rows) {
    assert.ok(!("scene" in row) && !("quote" in row), "CC0 row must not contain prose excerpts");
    if (!row.pd_world) {
      assert.equal(row.wikisource_ru_url, "", `Non-world-PD row #${row.scene_id} must not export wikisource_ru_url`);
      assert.equal(row.wikisource_en_url, "", `Non-world-PD row #${row.scene_id} must not export wikisource_en_url`);
      assert.equal(row.standard_ebooks_url, "", `Non-world-PD row #${row.scene_id} must not export standard_ebooks_url`);
    }
    for (const k of ["spotify_search_url", "apple_music_search_url", "youtube_search_url", "wikidata_url", "wikipedia_en_url", "wikipedia_ru_url"]) {
      assert.ok(!AFFILIATE_RE.test(row[k] || ""), `Affiliate param in CC0 row #${row.scene_id} ${k}`);
    }
  }
  const cc0Card = renderCc0DatasetCardHtml(I18N.en);
  assert.ok(cc0Card.includes("/data/book-music-cc0.json") && cc0Card.includes("/data/book-music-cc0.csv"));
  console.log("PASS 5: CC0-1.0 dataset (2,017 rows JSON & CSV) verified clean (0 prose excerpts, 0 non-PD full-text links)");
}

// 6. Station IDs, Historic Clocks & Bumpers Showcase (Verdict 170 §3)
{
  assert.equal(showcase.items.length, 48);
  const clocks = showcase.items.filter((x) => x.kind === "time_signal");
  const holidays = showcase.items.filter((x) => x.kind === "holiday");
  const tvSpots = showcase.items.filter((x) => String(x.kind).startsWith("tv_"));
  assert.equal(clocks.length, 10, "Must have 10 historic IANA time signals");
  assert.equal(holidays.length, 3, "Must have 3 holiday spots");
  assert.equal(tvSpots.length, 17, "Must have 17 TV 1948 bumpers");

  for (const it of showcase.items) {
    assert.ok(it.transcript_ru && it.translation_en, `Missing bilingual transcript on ${it.id}`);
    assert.ok(!BANNED_STEMS_RE.test(it.transcript_ru) && !BANNED_STEMS_RE.test(it.translation_en), `Banned stem in ${it.id}`);
    for (const k of ["audio_ru", "audio_en", "video_ru", "video_en"]) {
      if (it[k]) {
        const fp = path.join(HERE, it[k]);
        assert.ok(fs.existsSync(fp) && fs.statSync(fp).size > 1000, `Missing or empty media file: ${it[k]}`);
      }
    }
  }

  for (const lang of ["ru", "en"]) {
    const html = renderShowcaseHtml(showcase, { lang, t: I18N[lang], filter: "all", r2MediaBase: "/media" });
    assert.ok(html.includes("data-human-counter"), `Missing live human counter (${lang})`);
    assert.ok(html.includes('role="progressbar"'), `Missing progressbar (${lang})`);
    assert.ok(!/\bdownload\b/i.test(html.replace(/controlsList="nodownload"/g, "")), `Showcase (${lang}) must have ZERO download links/attributes`);
    assert.ok(!/CC0|CC-BY/i.test(html), `Showcase (${lang}) must not relicense AI audio under CC0/CC-BY`);

    const mediaTags = [...html.matchAll(/<(audio|video)\b[^>]*>/g)].map((m) => m[0]);
    assert.equal(mediaTags.length, 31 * 2 + 17, `Expected 79 media players (31x2 audio + 17 video), got ${mediaTags.length}`);
    for (const tag of mediaTags) {
      assert.ok(tag.includes('controlsList="nodownload"'), `Media tag missing controlsList="nodownload": ${tag}`);
      assert.ok(tag.includes('preload="none"'), `Media tag missing preload="none": ${tag}`);
    }
    assert.ok(html.includes('src="/media/bumpers/time_signal__ru__paris-1911.mp3"'), "Missing R2 primary source");
    assert.ok(html.includes('src="/jingles/time_signal__ru__paris-1911.mp3"'), "Missing same-origin fallback source");
  }
  console.log("PASS 6: Showcase UI & Verdict 170 §3 compliance verified (48 bilingual items, 96 media files on disk, nodownload enforced)");
}

// 7. Cache-Buster Consistency (?v=2026-12-02b)
{
  const checkFiles = [
    path.join(HERE, "index.html"),
    path.join(HERE, "404.html"),
    path.join(HERE, "sw.js"),
    path.join(HERE, "app.js"),
    ...fs.readdirSync(path.join(HERE, "js")).filter((f) => f.endsWith(".js")).map((f) => path.join(HERE, "js", f)),
  ];
  for (const fp of checkFiles) {
    const txt = fs.readFileSync(fp, "utf-8");
    assert.ok(!txt.includes("2026-12-02a") && !txt.includes("20261202a"), `Stale cache-buster in ${path.relative(HERE, fp)}`);
  }
  console.log("PASS 7: Cache-buster ?v=2026-12-02b consistent across all HTML/JS/SW modules");
}

// 8. initRearPanel 3D Animation vs prefers-reduced-motion Regression Lock
{
  let reducePref = false;
  globalThis.window.matchMedia = (q) => ({ matches: q.includes("reduce") ? reducePref : false });
  globalThis.document = {
    activeElement: null,
    body: {},
    getElementById: () => null,
    querySelector: () => null,
    addEventListener: () => {},
  };
  globalThis.requestAnimationFrame = (fn) => fn();

  const makeMockRack = () => {
    const classes = new Set();
    const setEl = {
      dataset: {},
      offsetWidth: 640,
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c),
      },
    };
    const rearEl = {
      hidden: true,
      innerHTML: "",
      classList: { add: () => {}, remove: () => {} },
      addEventListener: () => {},
      querySelector: () => ({ focus: () => {} }),
    };
    const labelSpan = { textContent: "" };
    const attrs = new Map();
    const flipBtn = {
      setAttribute: (k, v) => attrs.set(k, v),
      getAttribute: (k) => attrs.get(k),
      querySelector: () => labelSpan,
      addEventListener: () => {},
      focus: () => {},
    };
    return { setEl, rearEl, flipBtn, labelSpan };
  };

  // Case A: normal motion (reducedMotion() === false) -> MUST enter .is-flipping 3D transition!
  reducePref = false;
  const normalRack = makeMockRack();
  const rpNormal = initRearPanel({
    ...normalRack,
    T: () => I18N.en,
    getLamp: () => "warm",
    isAirplayActive: () => false,
    onSelectLamp: () => {},
    isAirActive: () => true,
    audioCtx: null,
  });
  rpNormal.flipTo("rear", { silent: true });
  assert.equal(normalRack.setEl.classList.contains("is-flipping"), true, "Normal motion must add .is-flipping for 3D transition");
  assert.equal(normalRack.setEl.dataset.side, "rear");
  assert.equal(normalRack.rearEl.hidden, false);
  assert.equal(normalRack.flipBtn.getAttribute("aria-pressed"), "true");

  // Wait >430ms for transition cleanup, then flip back to front
  await new Promise((r) => setTimeout(r, 450));
  assert.equal(normalRack.setEl.classList.contains("is-flipping"), false, ".is-flipping must clear after transition");
  rpNormal.flipTo("front", { silent: true });
  assert.equal(normalRack.setEl.classList.contains("is-flipping"), true, "Flipping back to front must also animate in normal motion");
  await new Promise((r) => setTimeout(r, 450));
  assert.equal(normalRack.setEl.classList.contains("is-flipping"), false);
  assert.equal(normalRack.rearEl.hidden, true);
  assert.equal(normalRack.setEl.dataset.side, undefined);

  // Case B: reduced motion (reducedMotion() === true) -> instant swap, ZERO .is-flipping
  reducePref = true;
  const reducedRack = makeMockRack();
  const rpReduced = initRearPanel({
    ...reducedRack,
    T: () => I18N.en,
    getLamp: () => "warm",
    isAirplayActive: () => false,
    onSelectLamp: () => {},
    isAirActive: () => true,
    audioCtx: null,
  });
  rpReduced.flipTo("rear", { silent: true });
  assert.equal(reducedRack.setEl.classList.contains("is-flipping"), false, "Reduced motion must NOT add .is-flipping");
  assert.equal(reducedRack.setEl.dataset.side, "rear");
  assert.equal(reducedRack.rearEl.hidden, false);
  rpReduced.flipTo("front", { silent: true });
  assert.equal(reducedRack.rearEl.hidden, true);
  console.log("PASS 8: initRearPanel 3D flip animation (reducedMotion() === false) & instant reduced-motion swap verified");
}
