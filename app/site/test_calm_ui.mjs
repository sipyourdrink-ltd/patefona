#!/usr/bin/env node
// Verification suite for the calmer UI and the radio-default channel:
//   1. Default channel on `/` -> "radio" (static index.html ARIA + app.js boot logic), while #air / #tv -> "tv"
//   2. Mobile receiver disclosure button (#deckToggle, aria-expanded="false", aria-controls="deckSecondary flipSetBtn")
//   3. Zero apology copy across footer, #about, 404.html, shared-legal, and DSP controls
//   4. Calm observational 78 rpm sting replacing imperative "Don't touch that dial" / "Не переключайтесь"
//   5. Retired floating 2nd-visit #telemetrySlip popup (opt-in stays strictly off by default, reachable via #privacy)
//   6. TV 1948 scheduled 24/7 kinescope wording across i18n.js, pages.js, SKILL.md, llms.txt + CC BY music attribution

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const _TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const HERE = fs.existsSync(path.join(_TEST_DIR, "index.html")) ? _TEST_DIR : path.resolve(_TEST_DIR, "../site");

globalThis.window = globalThis.window || {
  location: { search: "", hash: "", pathname: "/", hostname: "patefona.com", origin: "https://patefona.com" },
  matchMedia: () => ({ matches: false }),
  addEventListener: () => {},
};
globalThis.location = globalThis.window.location;
Object.defineProperty(globalThis, "navigator", {
  value: { userAgent: "Mozilla/5.0", hardwareConcurrency: 8, deviceMemory: 8 },
  configurable: true,
});
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const { I18N } = await import(pathToFileURL(path.join(HERE, "js/i18n.js")).href);
const { renderSharedFooter, renderAboutHtml, renderStreamsHtml, renderPrivacyHtml } = await import(
  pathToFileURL(path.join(HERE, "js/pages.js")).href
);
const { TvHls } = await import(pathToFileURL(path.join(HERE, "js/tv-hls.js")).href);

const htmlRaw = fs.readFileSync(path.join(HERE, "index.html"), "utf-8");
const html404 = fs.readFileSync(path.join(HERE, "404.html"), "utf-8");
const appRaw = fs.readFileSync(path.join(HERE, "app.js"), "utf-8");
const cssRaw = fs.readFileSync(path.join(HERE, "style.css"), "utf-8");
const skillRaw = fs.readFileSync(path.join(HERE, "SKILL.md"), "utf-8");
const llmsRaw = fs.readFileSync(path.join(HERE, "llms.txt"), "utf-8");

// 1. Static ARIA & boot default channel -> "radio"
{
  assert.match(htmlRaw, /id="set"[^>]*data-channel="radio"/, "#set must default to data-channel=\"radio\" in index.html");
  const chGroup = htmlRaw.match(/<div[^>]*id="channel"[^>]*>([\s\S]*?)<\/div>/)?.[1] || "";
  assert.match(chGroup, /data-v="radio"[^>]*aria-checked="true"[^>]*tabindex="0"/, "radio pill must be aria-checked=true in SSR HTML");
  assert.match(chGroup, /data-v="tv"[^>]*aria-checked="false"[^>]*tabindex="-1"/, "tv pill must be aria-checked=false in SSR HTML");
  assert.match(appRaw, /load\("channel",\s*"radio"\)/, "app.js must default unstored root channel to \"radio\"");
  assert.match(appRaw, /bootHashTab === "air" \|\| bootHashTab === "tv"/, "explicit #air and #tv must still resolve to \"tv\"");
  console.log("PASS 1: Root default channel is \"radio\" while explicit #air / #tv preserve Literary TV");
}

// 2. Mobile hardware deck disclosure toggle (#deckToggle) & desktop (>768px) open invariant
{
  assert.match(
    htmlRaw,
    /<button[^>]*id="deckToggle"[^>]*aria-expanded="false"[^>]*aria-controls="deckSecondary flipSetBtn"/,
    "#deckToggle must start collapsed with aria-expanded=\"false\" and aria-controls",
  );
  assert.equal(I18N.ru.receiverControls, "Настройка приёмника");
  assert.equal(I18N.en.receiverControls, "Receiver controls");
  assert.match(cssRaw, /\.set__deck-secondary\s*\{\s*display:\s*contents;\s*\}/, "Desktop (>768px) must keep .set__deck-secondary open via display: contents");
  assert.match(cssRaw, /@media\s*\(max-width:\s*768px\)/, "style.css must collapse secondary deck at <= 768px");
  console.log("PASS 2: Desktop (>768px) open hardware deck & mobile (<=768px) collapsed disclosure toggle verified");
}

// 3. Zero apology copy, silent capability hiding & observational 78 rpm sting
{
  const BANNED_APOLOGY_RE = /снисходительн|please be kind|bgHintTv|bgNoSafari|amNoSafari|bgNoAirplay|amNoAirplay|Не переключайтесь|Don't touch that dial/i;
  for (const [label, content] of [
    ["index.html", htmlRaw],
    ["404.html", html404],
    ["app.js", appRaw],
    ["js/i18n.js", fs.readFileSync(path.join(HERE, "js/i18n.js"), "utf-8")],
    ["js/pages.js", fs.readFileSync(path.join(HERE, "js/pages.js"), "utf-8")],
    // js/shared-legal.js is a generated snapshot of sipyourdrink-ltd/legal (do not edit by hand);
    // its credit suffix is checked below on the rendered footer instead.
  ]) {
    assert.doesNotMatch(content, BANNED_APOLOGY_RE, `${label} contains banned apology or imperative sting copy`);
  }

  for (const lang of ["ru", "en"]) {
    const f = { innerHTML: "" };
    renderSharedFooter(f, { lang, t: I18N[lang], legalPublished: true, isKids: false, isTv: false });
    const expected = lang === "ru" ? "Сделано одним человеком · " : "Made by one person · ";
    assert.ok(f.innerHTML.includes(expected) && f.innerHTML.includes("alexchernysh.com"), `Footer (${lang}) missing clean credit`);
    assert.ok(f.innerHTML.includes("13+"), `Adult footer (${lang}) must keep 13+ badge`);
    assert.doesNotMatch(f.innerHTML, /снисходительн|please be kind/i, `Footer (${lang}) must have zero apology`);

    const aboutHtml = renderAboutHtml(lang, I18N[lang], {});
    assert.doesNotMatch(aboutHtml, /\bsorry\b|простите/i, `#about (${lang}) must have zero UI apology`);
  }

  assert.equal(I18N.ru.stings[0], "Пластинка крутится со скоростью семьдесят восемь оборотов в минуту.");
  assert.equal(I18N.en.stings[0], "Seventy-eight revolutions per minute, right on schedule.");
  console.log("PASS 3: Zero apology copy, clean footer credit, silent DSP hiding & calm 78 rpm sting verified");
}

// 3b. Rear panel tube labels & inspection stamp; MIX4 shelf blurb
{
  const ru = I18N.ru, en = I18N.en;
  assert.equal(ru.rearTube0, "V1 · 6J8 ДЕТ.");
  assert.equal(ru.rearTube1, "V2 · 6L6G ТРИОД");
  assert.equal(ru.rearTube2, "V3 · 5Z4G КЕНОТРОН");
  assert.equal(ru.rearStampSeal, "ПЛОМБА № 07-Б · ПРОВЕРЕНО");
  assert.equal(en.rearTube0, "V1 · 6J8 DET");
  assert.equal(en.rearTube1, "V2 · 6L6G TRIODE");
  assert.equal(en.rearTube2, "V3 · 5Z4G RECT");
  const i18nSrc = fs.readFileSync(path.join(HERE, "js/i18n.js"), "utf-8");
  assert.doesNotMatch(i18nSrc, /6Ж8|6П3С|5Ц4С|· ОТК"/, "Rear panel must not use the old Soviet tube codes or the ОТК stamp");
  const { PLAYLISTS_EN } = await import(pathToFileURL(path.join(HERE, "js/i18n-catalog.js")).href);
  assert.equal(PLAYLISTS_EN.MIX4.about, "1920s satire: con men, has-beens and the new rich");
  console.log("PASS 3b: Rear tube labels 6J8/6L6G/5Z4G, ПРОВЕРЕНО stamp & MIX4 '1920s satire' verified");
}

// 4. Retired 2nd-visit floating #telemetrySlip popup; #privacy opt-in switch intact
{
  assert.doesNotMatch(appRaw, /renderTelemetrySlipHtml/, "app.js must not render floating 2nd-visit #telemetrySlip popup");
  for (const lang of ["ru", "en"]) {
    const priv = renderPrivacyHtml(lang, I18N[lang], { published: true, telemetryState: null, analyticsOff: false, dntActive: false });
    assert.match(priv, /id="privacyTelToggle"/, `#privacy (${lang}) must keep opt-in telemetry switch`);
    assert.match(priv, new RegExp(I18N[lang].privStatusDefault.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `#privacy (${lang}) must default telemetry to off`);
  }
  console.log("PASS 4: Floating 2nd-visit #telemetrySlip retired while #privacy opt-in toggle remains intact");
}

// 5. TV 1948 scheduled 24/7 kinescope wording & TvHls segment/music attribution polling
{
  assert.match(I18N.ru.tv1948Note, /круглосуточный кинескоп 1948 по расписанию/);
  assert.match(I18N.ru.whyTv1948Note, /Круглосуточный кинескоп 1948 по расписанию/);
  assert.match(I18N.en.tv1948Note, /24\/7 scheduled 1948 kinescope/);
  assert.match(I18N.en.whyTv1948Note, /24\/7 scheduled 1948 kinescope/);
  assert.doesNotMatch(I18N.en.whyTv1948Note, /\bloop\b/i);
  assert.doesNotMatch(I18N.ru.whyTv1948Note, /петл/i);

  // SKILL.md / llms.txt keep the live "late-1940s KVN-49" wording (PR #10; SKILL.md digest is pinned in
  // .well-known/agent-skills/index.json) and must carry no "loop" wording for TV 1948.
  for (const raw of [skillRaw, llmsRaw]) {
    assert.match(raw, /KVN-49/);
    assert.doesNotMatch(raw, /kinescope loop|\bloop(ed)?\b/i);
  }
  assert.match(renderStreamsHtml("en", I18N.en), /24\/7 scheduled 1948 kinescope/);
  assert.match(renderStreamsHtml("ru", I18N.ru), /круглосуточного кинескопа 1948 по расписанию/);

  // TvHls.poll() emits change when music_title / music_licence updates even if film title stays constant
  let emitted = 0;
  const payloads = [
    { id: "seg-1", title: "Sherlock Jr. (1924)", duration: 120 },
    {
      id: "seg-1b",
      title: "Sherlock Jr. (1924)",
      duration: 120,
      music_title: "Gymnopédie No. 1",
      composer: "Erik Satie",
      music_performer: "Kevin MacLeod",
      music_licence: "CC BY 4.0",
    },
  ];
  let idx = 0;
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => payloads[idx++] });
  try {
    const hls = new TvHls({ m3u8: "https://tv.patefona.com/tv/live.m3u8", nowUrl: "https://tv.patefona.com/tv/now.json" });
    hls.addEventListener("change", () => { emitted++; });
    await hls.poll();
    assert.equal(emitted, 1);
    assert.equal(hls.now.title, "Sherlock Jr. (1924)");
    await hls.poll();
    assert.equal(emitted, 2, "TvHls.poll() must emit change when segment music metadata updates");
    assert.equal(hls.now.music_licence, "CC BY 4.0");
  } finally {
    globalThis.fetch = prevFetch;
  }
  console.log("PASS 5: TV 1948 scheduled wording & CC BY segment music metadata polling verified");
}

// 6. The inline Privacy fallback no longer describes the retired return-visit card
{
  const pagesRaw = fs.readFileSync(path.join(HERE, "js/pages.js"), "utf-8");
  assert.doesNotMatch(pagesRaw, /listener slip appears above the footer/, "pages.js fallback must not describe the retired card (EN)");
  assert.doesNotMatch(pagesRaw, /появляется карточка с двумя равновесными кнопками/, "pages.js fallback must not describe the retired card (RU)");
  console.log("PASS 6: inline Privacy fallback follows the page (no return-visit card)");
}

// 7. The analytics script is fetched only after consent
{
  const idxRaw = fs.readFileSync(path.join(HERE, "index.html"), "utf-8");
  const appSrc = fs.readFileSync(path.join(HERE, "app.js"), "utf-8");
  assert.doesNotMatch(idxRaw, /<script[^>]+analytics\.alexchernysh\.com/, "index.html must not load the analytics script before consent");
  assert.match(idxRaw, /window\.patefonaBeforeSend = function/, "the send hook stays in index.html");
  const nfRaw = fs.readFileSync(path.join(HERE, "404.html"), "utf-8");
  assert.doesNotMatch(nfRaw, /<script[^>]+src="https:\/\/analytics\.alexchernysh\.com/, "404.html must not load the analytics script before consent");
  assert.match(nfRaw, /patefona:telemetry"\) \|\| "null"\) !== "granted"\) return;/, "404.html adds the script only after consent");
  assert.match(nfRaw, /qsCh === "kids"/, "404.html loader also refuses ?channel=kids");
  const start = appSrc.indexOf("function maybeLoadUmami()");
  assert.ok(start > 0, "app.js must define maybeLoadUmami()");
  const body = appSrc.slice(start, appSrc.indexOf("\nmaybeLoadUmami();", start));
  for (const guard of ['getTelemetry() !== "granted"', "isAnalyticsOff()", 'state.channel === "kids"', "__pfKidsActive"]) {
    assert.ok(body.includes(guard), `maybeLoadUmami() must check ${guard}`);
  }
  assert.match(appSrc, /function setTelemetry\(val\) \{[\s\S]{0,160}maybeLoadUmami\(\);/, "granting consent loads the script");
  console.log("PASS 7: analytics script is fetched only after consent (never on Kids, with GPC/DNT or after an opt-out)");
}

console.log("✅ test_calm_ui PASSED: all calm-UI unit invariants verified.");
