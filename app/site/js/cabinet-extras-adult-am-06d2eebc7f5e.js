// Station cabinet extensions:
//   1. Propellerhead Reason Tab-key / button 3D rear-panel cabinet flip (preserving YouTube RMF front invariant)
//   2. Dystopian argot glossary (newspeak / nadsat / cityspeak) accessible hover/focus/tap (i) tooltips
//   3. Per-scene bibliographic links (Wikipedia, Wikidata, strictly PD-gated Wikisource & Standard Ebooks)
//      + plain static listener music search links (Spotify, Apple Music, YouTube — zero SDK, zero affiliate tags)
//   4. CC0-1.0 Book->Scene->Music dataset download card & Station IDs / Historic IANA Clocks / Bumpers Showcase.
// Zero hardcoded Cyrillic literals in this module (enforced by test_i18n.mjs; all copy lives in js/i18n.js).

import { esc, icon } from "./cards.js?v=2026-12-04d";
import { reducedMotion } from "./prefs.js?v=2026-12-04d";

const ANGLOPHONE_PD_AUTHOR_RE = /\b(Orwell|Joyce|Fitzgerald)\b/i;
export const GLOSS_KEYS = ["newspeak", "nadsat", "cityspeak"];

const PATCH_JACK_X = { clean: 244, warm: 356, am: 468 };
let glossUidCounter = 0;

function stripTitleQuotes(raw) {
  return String(raw || "")
    .replace(/[\u00AB\u00BB\u201C\u201D"]/g, "")
    .split("(")[0]
    .trim();
}

export function cleanMusicSearchQuery(raw) {
  return String(raw || "")
    .replace(/[\u00AB\u00BB\u201C\u201D"]/g, "")
    .replace(/\s+\u2014\s+/g, " ")
    .replace(/\(\d{4}\)/g, "")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, 110);
}

/**
 * Compute per-scene bibliographic work links & outbound listener music search links.
 * Full-text links (Wikisource, Standard Ebooks) are strictly gated on Public Domain status:
 *   - scope === "eu" (EU-27 minus ES + EEA life+70): author_died <= 1955
 *   - scope !== "eu" ("world", US, ES, Kids, or unknown): author_died <= 1955 AND first_pub_year <= 1930
 */
export function buildSceneLinks(scene, { lang = "ru", scope = "world", pdMeta = null, localizeAuthor, localizeBook, bookOnly = false } = {}) {
  if (!scene || !scene.author || scene.id === 0) {
    return { pdEu: false, pdWorld: false, bookLinks: [], musicLinks: [] };
  }
  const authorRu = String(scene.author || "").trim();
  const authorEn = localizeAuthor ? localizeAuthor(authorRu, "en") : authorRu;
  const bookRuRaw = String(scene.book || "").trim();
  const bookEnRaw = localizeBook ? localizeBook(bookRuRaw, scene.en?.book, "en") : (scene.en?.book || bookRuRaw);

  const diedMap = pdMeta?.author_died || {};
  const fpoMap = pdMeta?.first_pub_overrides || {};
  const seMap = pdMeta?.standard_ebooks || {};

  const died = Object.prototype.hasOwnProperty.call(diedMap, authorRu) ? diedMap[authorRu] : null;
  const overrideKey = `${authorRu}||${bookRuRaw}`;
  const workYear = Object.prototype.hasOwnProperty.call(fpoMap, overrideKey)
    ? fpoMap[overrideKey]
    : (typeof scene.year === "number" ? scene.year : null);

  const pdEu = typeof died === "number" && died <= 1955;
  const pdWorld = Boolean(pdEu && typeof workYear === "number" && workYear <= 1930);
  const isEuScope = scope === "eu";

  const cleanRu = stripTitleQuotes(bookRuRaw);
  const cleanEn = stripTitleQuotes(bookEnRaw);
  if (bookOnly && !cleanRu && !cleanEn) return { pdEu, pdWorld, bookLinks: [], musicLinks: [] };
  const qWorkRu = `${cleanRu} ${authorRu}`.trim();
  const qWorkEn = `${cleanEn} ${authorEn}`.trim();

  const bookLinks = [];
  if (qWorkRu || qWorkEn) {
    const wikiHref = lang === "ru"
      ? `https://ru.wikipedia.org/w/index.php?search=${encodeURIComponent(qWorkRu || qWorkEn)}`
      : `https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(qWorkEn || qWorkRu)}`;
    bookLinks.push({ id: "wikipedia", labelKey: "linkWikipedia", href: wikiHref });
    bookLinks.push({
      id: "wikidata",
      labelKey: "linkWikidata",
      href: `https://www.wikidata.org/w/index.php?search=${encodeURIComponent(cleanEn || authorEn || cleanRu)}`,
    });
  }

  // Strictly gate full-text repositories (Wikisource & Standard Ebooks) on Public Domain status
  if (lang === "ru") {
    const allowRuWs = (isEuScope ? pdEu : pdWorld) && Boolean(cleanRu);
    if (allowRuWs) {
      bookLinks.push({
        id: "wikisource",
        labelKey: "linkWikisource",
        href: `https://ru.wikisource.org/w/index.php?search=${encodeURIComponent(cleanRu)}`,
      });
    }
  } else {
    const allowEnWs = (pdWorld || (isEuScope && pdEu && ANGLOPHONE_PD_AUTHOR_RE.test(authorEn))) && Boolean(cleanEn);
    if (allowEnWs) {
      bookLinks.push({
        id: "wikisource",
        labelKey: "linkWikisource",
        href: `https://en.wikisource.org/w/index.php?search=${encodeURIComponent(cleanEn)}`,
      });
    }
  }

  const seHref = pdWorld ? seMap[overrideKey] : "";
  if (seHref) {
    bookLinks.push({ id: "standard_ebooks", labelKey: "linkStandardEbooks", href: seHref });
  }

  const musicLinks = [];
  if (bookOnly) return { pdEu, pdWorld, bookLinks, musicLinks };

  // Static outbound listener music search links (zero SDK, zero affiliate tags)
  const rawMusic = (lang === "en" && scene.en?.music) ? scene.en.music : scene.music;
  const qMusic = cleanMusicSearchQuery(rawMusic);
  if (qMusic && qMusic !== scene.vid) {
    const enc = encodeURIComponent(qMusic);
    musicLinks.push(
      { id: "spotify", labelKey: "searchSpotify", href: `https://open.spotify.com/search/${enc}` },
      { id: "apple", labelKey: "searchApple", href: `https://music.apple.com/us/search?term=${enc}` },
      { id: "youtube", labelKey: "searchYoutube", href: `https://www.youtube.com/results?search_query=${enc}` },
    );
  }

  return { pdEu, pdWorld, bookLinks, musicLinks };
}

export function renderSceneLinksHtml(scene, opts) {
  const t = opts?.t;
  if (!t) return "";
  const { bookLinks, musicLinks } = buildSceneLinks(scene, opts);
  if (!bookLinks.length && !musicLinks.length) return "";
  const renderGroup = (label, list) => list.length
    ? `<span class="scene-links__group"><span class="scene-links__label">${esc(label)}:</span>${list
      .map((x) => `<a class="scene-links__a" href="${esc(x.href)}" target="_blank" rel="noopener noreferrer">${esc(t[x.labelKey] || x.id)}</a>`)
      .join('<span class="scene-links__sep" aria-hidden="true">·</span>')}</span>`
    : "";
  return `<div class="scene-links">${renderGroup(t.bookLinksLabel, bookLinks)}${renderGroup(t.musicSearchLabel, musicLinks)}</div>`;
}

/* ------------------------------------------------------------------ Glossary (i) tooltips & Post-Apoc Realism Note */

export function sceneGlossaryKeys(scene, playlistKey, localizeAuthor) {
  const out = [];
  const authEn = scene && localizeAuthor ? localizeAuthor(scene.author || "", "en") : "";
  if (/\bOrwell\b/i.test(authEn) || playlistKey === "OST5") out.push("newspeak");
  if (/\bBurgess\b/i.test(authEn) || playlistKey === "OST15") out.push("nadsat");
  if (/\bDick\b/i.test(authEn) || playlistKey === "OST14") out.push("cityspeak");
  if (playlistKey === "MIX3") {
    for (const k of GLOSS_KEYS) if (!out.includes(k)) out.push(k);
  }
  return out;
}

export function renderGlossaryTermHtml(key, t) {
  if (!GLOSS_KEYS.includes(key) || !t) return "";
  const id = `gloss-tip-${key}-${++glossUidCounter}`;
  const word = t[`glossWord_${key}`] || key;
  const def = t[`gloss_${key}`] || "";
  return `<span class="gloss-wrap"><button type="button" class="gloss-term" data-gloss="${esc(key)}" aria-expanded="false" aria-describedby="${id}">${esc(word)}<span class="gloss-i" aria-hidden="true">(i)</span></button><span class="gloss-pop" id="${id}" role="tooltip" hidden>${esc(def)}</span></span>`;
}

export function renderSceneGlossaryHtml(keys, t) {
  if (!Array.isArray(keys) || !keys.length || !t) return "";
  return `<div class="scene-gloss"><span class="scene-links__label">${esc(t.glossEyebrow)}:</span> ${keys.map((k) => renderGlossaryTermHtml(k, t)).join(" · ")}</div>`;
}

export function renderPostApocNoteHtml(t) {
  if (!t) return "";
  const n1 = renderGlossaryTermHtml("newspeak", t);
  const n2 = renderGlossaryTermHtml("nadsat", t);
  const n3 = renderGlossaryTermHtml("cityspeak", t);
  return `<p class="postapoc-note">${esc(t.postApocBefore)}${n1}${esc(t.postApocJoin)}${n2}${esc(t.postApocAnd)}${n3}${esc(t.postApocAfter)}</p>`;
}

export function bindGlossaryPopovers(doc = document) {
  if (!doc || doc._pfGlossBound) return;
  doc._pfGlossBound = true;

  const setOpen = (btn, open, { pinned = false } = {}) => {
    if (!btn) return;
    const wrap = btn.closest(".gloss-wrap");
    const pop = wrap?.querySelector(".gloss-pop");
    if (!pop) return;
    if (open) {
      for (const other of doc.querySelectorAll('.gloss-term[aria-expanded="true"]')) {
        if (other !== btn) setOpen(other, false);
      }
      btn.setAttribute("aria-expanded", "true");
      if (pinned) btn.dataset.pinned = "1";
      pop.hidden = false;
    } else {
      btn.setAttribute("aria-expanded", "false");
      delete btn.dataset.pinned;
      pop.hidden = true;
    }
  };

  doc.addEventListener("click", (e) => {
    const btn = e.target.closest?.(".gloss-term");
    if (btn) {
      e.preventDefault();
      e.stopPropagation();
      const wasPinned = btn.dataset.pinned === "1" && btn.getAttribute("aria-expanded") === "true";
      setOpen(btn, !wasPinned, { pinned: !wasPinned });
      return;
    }
    if (!e.target.closest?.(".gloss-pop")) {
      for (const openBtn of doc.querySelectorAll('.gloss-term[aria-expanded="true"]')) {
        setOpen(openBtn, false);
      }
    }
  });

  doc.addEventListener("pointerover", (e) => {
    if (e.pointerType && e.pointerType !== "mouse") return;
    const btn = e.target.closest?.(".gloss-term");
    if (btn && btn.getAttribute("aria-expanded") !== "true") setOpen(btn, true);
  });

  doc.addEventListener("pointerout", (e) => {
    if (e.pointerType && e.pointerType !== "mouse") return;
    const wrap = e.target.closest?.(".gloss-wrap");
    if (!wrap || wrap.contains(e.relatedTarget)) return;
    const btn = wrap.querySelector(".gloss-term");
    if (btn && btn.dataset.pinned !== "1") setOpen(btn, false);
  });

  doc.addEventListener("focusin", (e) => {
    const btn = e.target.closest?.(".gloss-term");
    if (btn) setOpen(btn, true);
  });

  doc.addEventListener("focusout", (e) => {
    const wrap = e.target.closest?.(".gloss-wrap");
    if (!wrap || wrap.contains(e.relatedTarget)) return;
    const btn = wrap.querySelector(".gloss-term");
    if (btn && btn.dataset.pinned !== "1") setOpen(btn, false);
  });

  doc.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const openBtns = [...doc.querySelectorAll('.gloss-term[aria-expanded="true"]')];
    if (openBtns.length) {
      for (const b of openBtns) setOpen(b, false);
    }
  });
}

/* ------------------------------------------------------------------ CC0 Dataset Card */

export function renderCc0DatasetCardHtml(t) {
  if (!t) return "";
  return `<section class="prose-card cc0-card" aria-labelledby="h-cc0-data">
    <p class="eyebrow">${esc(t.cc0Eyebrow)}</p>
    <h2 class="prose__h2" id="h-cc0-data">${esc(t.cc0Title)}</h2>
    <p class="prose__p">${esc(t.cc0Desc)}</p>
    <div class="stream-card__btns">
      <a class="btn btn--ghost" href="/data/book-music-cc0.json" download="patefona-book-music-cc0.json">${icon("dl")}<span>${esc(t.cc0JsonBtn)}</span></a>
      <a class="btn btn--ghost" href="/data/book-music-cc0.csv" download="patefona-book-music-cc0.csv">${icon("dl")}<span>${esc(t.cc0CsvBtn)}</span></a>
      <a class="more" href="https://creativecommons.org/publicdomain/zero/1.0/" target="_blank" rel="noopener noreferrer">${esc(t.cc0LicLabel)}</a>
    </div>
  </section>`;
}

/* ------------------------------------------------------------------ Propellerhead Reason Rear-Panel Flip */

function patchCordPath(lamp = "warm") {
  const x2 = PATCH_JACK_X[lamp] || PATCH_JACK_X.warm;
  const x1 = 108;
  const y = 152;
  const sag = 46 + Math.round(Math.abs(x2 - x1) * 0.08);
  const cx1 = Math.round(x1 + (x2 - x1) * 0.28);
  const cx2 = Math.round(x1 + (x2 - x1) * 0.72);
  return `M ${x1} ${y} C ${cx1} ${y + sag}, ${cx2} ${y + sag}, ${x2} ${y}`;
}

export function renderRearPanelHtml({ t, lamp = "warm", airplayActive = false, dspDisabled = false, amReason = "", toneModes = null, logIndex = 0 } = {}) {
  if (!t) return "";
  const xTarget = PATCH_JACK_X[lamp] || PATCH_JACK_X.warm;
  const dPath = patchCordPath(lamp);
  const logs = Array.isArray(t.rearLogs) && t.rearLogs.length ? t.rearLogs : [""];
  const curLog = logs[Math.abs(logIndex) % logs.length];

  const v1Glow = lamp === "am" ? 0.95 : lamp === "warm" ? 0.78 : 0.26;
  const v2Glow = lamp === "warm" ? 0.94 : lamp === "am" ? 0.52 : 0.24;
  const v3Glow = lamp === "clean" ? 0.34 : 0.72;

  const louversTop = Array.from({ length: 16 }, (_, i) => {
    const x = 36 + i * 16;
    return `<rect x="${x}" y="22" width="7" height="32" rx="3.5" fill="#0B0908" stroke="rgba(255,255,255,0.06)" stroke-width="0.8"/>`;
  }).join("");

  const renderTube = (cx, glow, label) => `
    <g class="rear-tube" transform="translate(${cx}, 64)" style="--v-glow:${glow}">
      <rect x="-22" y="-34" width="44" height="58" rx="18" fill="#120F0D" stroke="#5A4B3C" stroke-width="1.4"/>
      <rect x="-14" y="-22" width="28" height="32" rx="4" fill="#1D1815" stroke="#6E5D4B" stroke-width="1"/>
      <line x1="-16" y1="-24" x2="16" y2="-24" stroke="#8C7A65" stroke-width="1.2"/>
      <line x1="-16" y1="10" x2="16" y2="10" stroke="#8C7A65" stroke-width="1.2"/>
      <circle class="rear-tube__halo" cx="0" cy="-4" r="15" fill="#E89B3C" fill-opacity="${(glow * 0.42).toFixed(2)}"/>
      <path class="rear-tube__fil" d="M -5 8 L 0 -8 L 5 8" fill="none" stroke="#FFB347" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="${Math.min(1, glow + 0.15).toFixed(2)}"/>
      <rect x="-18" y="22" width="36" height="8" rx="2" fill="#3C3229" stroke="#6E5D4B" stroke-width="1"/>
      <text x="0" y="44" text-anchor="middle" fill="#B9AE9C" font-size="9.5" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" letter-spacing="0.06em">${esc(label)}</text>
    </g>`;

  const renderJackSvg = (cx, key, label) => {
    const active = lamp === key;
    return `<g transform="translate(${cx}, 152)">
      <circle r="13" fill="#171412" stroke="${active ? "#E2A44C" : "#7E705E"}" stroke-width="${active ? "2.2" : "1.5"}"/>
      <circle r="6.5" fill="#090807" stroke="#A6937C" stroke-width="1.4"/>
      <text x="0" y="-20" text-anchor="middle" fill="${active ? "#F3EAD8" : "#B9AE9C"}" font-size="9" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" letter-spacing="0.08em">${esc(label)}</text>
    </g>`;
  };

  const modes = toneModes ?? ["clean", "warm", "am"];
  const patchBtns = modes.map((m) => {
    const checked = lamp === m;
    const disabled = !toneModes && m === "am" && (airplayActive || dspDisabled);
    const label = t[`lamp_${m}`] || m;
    return `<button type="button" role="radio" class="rear-jack-btn" data-rear-lamp="${m}" aria-checked="${checked}" tabindex="${checked ? 0 : -1}"${disabled ? ' aria-disabled="true"' : ""}>
      <span class="rear-jack-btn__dot" aria-hidden="true"></span><span>${esc(label)}</span>
    </button>`;
  }).join("");

  return `<div class="rear-chassis">
    <div class="rear-chassis__top">
      <span class="rear-screw" aria-hidden="true"></span>
      <span class="rear-chassis__plate">${esc(t.rearTitle)}</span>
      <span class="rear-screw" aria-hidden="true"></span>
    </div>

    <div class="rear-chassis__svg-wrap">
      <svg class="rear-svg" viewBox="0 0 720 198" aria-hidden="true" focusable="false">
        <rect x="4" y="4" width="712" height="190" rx="8" fill="#1B1714" stroke="#473C32" stroke-width="1.5"/>
        ${louversTop}

        ${renderTube(356, v1Glow, t.rearTube0)}
        ${renderTube(448, v2Glow, t.rearTube1)}
        ${renderTube(540, v3Glow, t.rearTube2)}

        <!-- Detector Out & Tone Patch Jacks -->
        <g transform="translate(108, 152)">
          <circle r="13" fill="#171412" stroke="#C59B5F" stroke-width="2"/>
          <circle r="6.5" fill="#090807" stroke="#D5B27C" stroke-width="1.4"/>
          <text x="0" y="-20" text-anchor="middle" fill="#D8CEBC" font-size="9" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" letter-spacing="0.06em">${esc(t.rearPatchOut)}</text>
        </g>
        ${renderJackSvg(PATCH_JACK_X.clean, "clean", (t.lampShort_clean || "CLEAN").toUpperCase())}
        ${modes.includes("warm") ? renderJackSvg(PATCH_JACK_X.warm, "warm", (t.lampShort_warm || "VALVE").toUpperCase()) : ""}
        ${modes.includes("am") ? renderJackSvg(PATCH_JACK_X.am, "am", (t.lampShort_am || "AM").toUpperCase()) : ""}

        <!-- Braided Cloth Patch Cord (Detector Out -> Active Tone Stage) -->
        <path d="${dPath}" fill="none" stroke="rgba(0,0,0,0.55)" stroke-width="8.5" stroke-linecap="round" transform="translate(0, 4)"/>
        <path class="rear-cord-body" d="${dPath}" fill="none" stroke="#8C3B2B" stroke-width="6.5" stroke-linecap="round"/>
        <path class="rear-cord-weave" d="${dPath}" fill="none" stroke="#D7B377" stroke-width="2" stroke-dasharray="3 5" stroke-linecap="round"/>
        <circle cx="108" cy="152" r="5.5" fill="#C9A25B"/>
        <circle class="rear-cord-plug" cx="${xTarget}" cy="152" r="5.5" fill="#E2B665"/>

        <!-- Antenna, 75-Ohm BNC & Earth Binding Posts -->
        <g transform="translate(636, 62)">
          <rect x="-56" y="-36" width="116" height="154" rx="5" fill="#151210" stroke="#3D332A" stroke-width="1"/>
          <circle cx="-18" cy="-4" r="11" fill="#231E1A" stroke="#9E8B74" stroke-width="1.6"/>
          <circle cx="-18" cy="-4" r="3.2" fill="#D5B27C"/>
          <line x1="-31" y1="-4" x2="-29" y2="-4" stroke="#9E8B74" stroke-width="2"/>
          <line x1="-7" y1="-4" x2="-5" y2="-4" stroke="#9E8B74" stroke-width="2"/>
          <text x="-18" y="18" text-anchor="middle" fill="#B9AE9C" font-size="8.5" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${esc(t.rearBnc)}</text>

          <circle cx="30" cy="-4" r="8.5" fill="#2A221B" stroke="#B79258" stroke-width="1.6"/>
          <line x1="25" y1="-4" x2="35" y2="-4" stroke="#B79258" stroke-width="1.5"/>
          <text x="30" y="18" text-anchor="middle" fill="#B9AE9C" font-size="8.5" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${esc(t.rearAnt)}</text>

          <circle cx="6" cy="68" r="8.5" fill="#22201D" stroke="#8C9A8E" stroke-width="1.6"/>
          <circle cx="6" cy="68" r="3" fill="#8C9A8E"/>
          <text x="6" y="90" text-anchor="middle" fill="#B9AE9C" font-size="8.5" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${esc(t.rearEarth)}</text>
        </g>
      </svg>
    </div>

    <div class="rear-chassis__deck">
      <div class="rear-patch" role="radiogroup" aria-label="${esc(t.rearPatchAria)}">
        <span class="rear-patch__label">${esc(t.lamp)}</span>
        <div class="rear-patch__btns">${patchBtns}</div>
      </div>

      <div class="rear-service">
        <button type="button" class="rear-cal-btn" id="rearCalBtn" aria-label="${esc(t.rearCalAria)}">
          <span class="rear-cal-btn__stud" aria-hidden="true"></span>
          <span>${esc(t.rearCalBtn)}</span>
        </button>
        <p class="rear-log" id="rearLogLine" aria-live="polite">${esc(curLog)}</p>
      </div>

      <div class="rear-stamp" role="note">
        <span class="rear-stamp__org">${esc(t.rearStampOrg)}</span>
        <strong class="rear-stamp__seal">${esc(t.rearStampSeal)}</strong>
        <span class="rear-stamp__ok">${esc(t.rearStampStatus)}</span>
      </div>
    </div>

    <div class="rear-chassis__bot">
      <span class="rear-screw" aria-hidden="true"></span>
      <span class="rear-screw" aria-hidden="true"></span>
    </div>
  </div>`;
}

function playMechanicalLatch(audioCtxFn, toRear) {
  if (!audioCtxFn) return;
  try {
    const ctx = audioCtxFn();
    ctx.resume?.().catch?.(() => {});
    const t0 = ctx.currentTime + 0.005;
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(toRear ? 190 : 240, t0);
    osc.frequency.exponentialRampToValueAtTime(toRear ? 82 : 110, t0 + 0.045);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.08, t0);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.05);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + 0.055);
  } catch {}
}

function playDegaussChime(audioCtxFn) {
  if (!audioCtxFn) return;
  try {
    const ctx = audioCtxFn();
    ctx.resume?.().catch?.(() => {});
    const t0 = ctx.currentTime + 0.01;
    // Warm decaying 100 Hz coil thump + soft 440 Hz reference fork
    const hum = ctx.createOscillator();
    hum.type = "sine";
    hum.frequency.setValueAtTime(108, t0);
    hum.frequency.exponentialRampToValueAtTime(52, t0 + 0.34);
    const gh = ctx.createGain();
    gh.gain.setValueAtTime(0.11, t0);
    gh.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.36);
    hum.connect(gh);
    gh.connect(ctx.destination);
    hum.start(t0);
    hum.stop(t0 + 0.38);

    const ping = ctx.createOscillator();
    ping.type = "sine";
    ping.frequency.setValueAtTime(440, t0 + 0.06);
    const gp = ctx.createGain();
    gp.gain.setValueAtTime(0.045, t0 + 0.06);
    gp.gain.exponentialRampToValueAtTime(0.0006, t0 + 0.42);
    ping.connect(gp);
    gp.connect(ctx.destination);
    ping.start(t0 + 0.06);
    ping.stop(t0 + 0.44);
  } catch {}
}

export function initRearPanel({
  setEl,
  rearEl,
  flipBtn,
  T,
  getLamp,
  getToneModes,
  isAirplayActive,
  isDspDisabled,
  getAmReason,
  onSelectLamp,
  isAirActive,
  audioCtx,
}) {
  if (!setEl || !rearEl || !flipBtn) return { refresh: () => {}, flipTo: () => {} };

  let side = "front";
  let logIndex = 0;
  let flipTimer = 0;
  let pointerEngagedOnAir = false;

  const syncFlipBtn = () => {
    const t = T();
    const isRear = side === "rear";
    flipBtn.setAttribute("aria-pressed", String(isRear));
    flipBtn.setAttribute("aria-label", t.flipAria);
    const labelSpan = flipBtn.querySelector("[data-flip-label]");
    if (labelSpan) labelSpan.textContent = isRear ? t.flipFrontBtn : t.flipRearBtn;
  };

  const renderRear = () => {
    rearEl.innerHTML = renderRearPanelHtml({
      t: T(),
      lamp: getLamp(),
      toneModes: getToneModes?.(),
      airplayActive: Boolean(isAirplayActive?.()),
      dspDisabled: Boolean(isDspDisabled?.()),
      amReason: String(getAmReason?.() || ""),
      logIndex,
    });
  };

  const flipTo = (nextSide, { viaKeyboard = false, silent = false } = {}) => {
    if (nextSide !== "front" && nextSide !== "rear") return;
    if (nextSide === side) return;
    clearTimeout(flipTimer);
    side = nextSide;
    const toRear = side === "rear";
    if (!silent) playMechanicalLatch(audioCtx, toRear);

    if (toRear) renderRear();
    syncFlipBtn();

    if (reducedMotion()) {
      setEl.classList.remove("is-flipping");
      if (toRear) {
        rearEl.hidden = false;
        setEl.dataset.side = "rear";
      } else {
        delete setEl.dataset.side;
        rearEl.hidden = true;
      }
    } else {
      rearEl.hidden = false;
      setEl.classList.add("is-flipping");
      // Force layout before toggling data-side so the 3D transform transitions cleanly
      void setEl.offsetWidth;
      if (toRear) setEl.dataset.side = "rear";
      else delete setEl.dataset.side;
      flipTimer = setTimeout(() => {
        setEl.classList.remove("is-flipping");
        if (side === "front") rearEl.hidden = true;
      }, 430);
    }

    if (viaKeyboard) {
      requestAnimationFrame(() => {
        if (toRear) {
          rearEl.querySelector('.rear-jack-btn[tabindex="0"]')?.focus({ preventScroll: true });
        } else {
          flipBtn.focus({ preventScroll: true });
        }
      });
    }
  };

  flipBtn.addEventListener("click", () => {
    flipTo(side === "rear" ? "front" : "rear", { viaKeyboard: false });
  });

  rearEl.addEventListener("click", (e) => {
    const jack = e.target.closest?.("[data-rear-lamp]");
    if (jack) {
      const nextLamp = jack.dataset.rearLamp;
      if (jack.getAttribute("aria-disabled") === "true") return;
      playMechanicalLatch(audioCtx, true);
      onSelectLamp?.(nextLamp);
      renderRear();
      rearEl.querySelector(`[data-rear-lamp="${nextLamp}"]`)?.focus({ preventScroll: true });
      return;
    }
    const cal = e.target.closest?.("#rearCalBtn");
    if (cal) {
      logIndex = (logIndex + 1) % 4;
      playDegaussChime(audioCtx);
      rearEl.classList.remove("is-degaussing");
      void rearEl.offsetWidth;
      rearEl.classList.add("is-degaussing");
      const logEl = rearEl.querySelector("#rearLogLine");
      const logs = T().rearLogs || [];
      if (logEl && logs.length) logEl.textContent = logs[logIndex % logs.length];
    }
  });

  rearEl.addEventListener("keydown", (e) => {
    const jack = e.target.closest?.("[data-rear-lamp]");
    if (!jack) return;
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const order = getToneModes?.() ?? ["clean", "warm", "am"].filter((m) => !(m === "am" && isAirplayActive?.()));
    const cur = order.indexOf(jack.dataset.rearLamp);
    if (cur < 0) return;
    const delta = (e.key === "ArrowRight" || e.key === "ArrowDown") ? 1 : -1;
    const nx = order[(cur + delta + order.length) % order.length];
    playMechanicalLatch(audioCtx, true);
    onSelectLamp?.(nx);
    renderRear();
    rearEl.querySelector(`[data-rear-lamp="${nx}"]`)?.focus({ preventScroll: true });
  });

  const isInteractiveTarget = (el) =>
    Boolean(el?.closest?.("button, a, input, select, textarea, [role='radio'], [role='slider']"));

  document.addEventListener("pointerdown", (e) => {
    pointerEngagedOnAir = Boolean(e.target.closest?.("#view-air") && !isInteractiveTarget(e.target));
  }, true);

  // Reason-style Tab shortcut: ONLY intercepts bare Tab after pointer engagement on #view-air when focus sits
  // on non-widget #main / #set / body — NEVER hijacking Skip-to-Content (#main via keyboard) or sequential Tab
  // traversal across controls (WCAG 2.1.2 & 2.4.1). Escape always returns rear -> front.
  document.addEventListener("keydown", (e) => {
    if (!isAirActive?.()) return;
    if (e.key === "Escape" && side === "rear" && !e.defaultPrevented) {
      if (!document.querySelector('.gloss-term[aria-expanded="true"]')) {
        e.preventDefault();
        flipTo("front", { viaKeyboard: true });
      }
      return;
    }
    if (e.key !== "Tab" || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.isComposing || e.defaultPrevented) {
      return;
    }
    const active = document.activeElement;
    if (isInteractiveTarget(active)) {
      pointerEngagedOnAir = false;
      return;
    }
    const onSurface = active === document.body || active === document.getElementById("main") || active === setEl;
    if (pointerEngagedOnAir && onSurface) {
      e.preventDefault();
      pointerEngagedOnAir = false;
      flipTo(side === "rear" ? "front" : "rear", { viaKeyboard: true });
    }
  });

  syncFlipBtn();
  return {
    get side() { return side; },
    flipTo,
    refresh: () => {
      syncFlipBtn();
      if (side === "rear") renderRear();
    },
  };
}

/* ------------------------------------------------------------------ Station IDs & Bumpers Showcase */

const SHOWCASE_FILTERS = [
  { id: "all", match: () => true },
  { id: "clocks", match: (x) => x.kind === "time_signal" },
  { id: "holiday", match: (x) => x.kind === "holiday" },
  { id: "station", match: (x) => x.kind === "station_id" || x.kind === "liner" || x.kind === "sweeper" },
  { id: "tango", match: (x) => x.kind === "tango_id" },
  { id: "tv", match: (x) => String(x.kind || "").startsWith("tv_") },
];

function joinMediaUrl(base, relPath) {
  const cleanRel = String(relPath || "").replace(/^\/+/, "");
  if (!cleanRel) return "";
  if (!base) return `/${cleanRel}`;
  return `${String(base).replace(/\/+$/, "")}/${cleanRel}`;
}

function renderAudioStripHtml(label, r2Url, fallbackUrl) {
  if (!fallbackUrl) return "";
  const primary = r2Url && r2Url !== fallbackUrl ? r2Url : "";
  return `<div class="sc-player">
    <span class="sc-player__lang">${esc(label)}</span>
    <audio class="sc-audio" controls preload="none" controlsList="nodownload" data-fallback-src="${esc(fallbackUrl)}">
      ${primary ? `<source src="${esc(primary)}" type="audio/mpeg">` : ""}
      <source src="${esc(fallbackUrl)}" type="audio/mpeg">
    </audio>
  </div>`;
}

function renderVideoStripHtml(item, r2Base, defaultLang = "ru", t) {
  const isEn = defaultLang === "en";
  const r2Ru = item.r2_key_ru ? joinMediaUrl(r2Base, item.r2_key_ru) : "";
  const r2En = item.r2_key_en ? joinMediaUrl(r2Base, item.r2_key_en) : "";
  const locRu = item.video_ru ? `/${String(item.video_ru).replace(/^\/+/, "")}` : "";
  const locEn = item.video_en ? `/${String(item.video_en).replace(/^\/+/, "")}` : "";
  const activeR2 = isEn ? r2En : r2Ru;
  const activeLoc = isEn ? locEn : locRu;
  return `<div class="sc-video-box" data-video-ru="${esc(locRu)}" data-video-en="${esc(locEn)}" data-r2-ru="${esc(r2Ru)}" data-r2-en="${esc(r2En)}">
    <div class="sc-video-head">
      <div class="seg seg--xs" role="group" aria-label="${esc(t.showcaseVideoLangAria || "Audio track language")}">
        <button type="button" class="sc-vlang" data-vlang="ru" aria-pressed="${!isEn}">${esc(t.showcaseLangRu)}</button>
        <button type="button" class="sc-vlang" data-vlang="en" aria-pressed="${isEn}">${esc(t.showcaseLangEn)}</button>
      </div>
      <span class="meta">${esc(item.duration_s ? `${item.duration_s.toFixed(1)}s` : "")}</span>
    </div>
    <video class="sc-video" controls playsinline preload="none" controlsList="nodownload" data-fallback-src="${esc(activeLoc)}">
      ${activeR2 && activeR2 !== activeLoc ? `<source src="${esc(activeR2)}" type="video/mp4">` : ""}
      <source src="${esc(activeLoc)}" type="video/mp4">
    </video>
  </div>`;
}

export function renderShowcaseHtml(manifest, { lang = "ru", t, filter = "all", r2MediaBase = "/media" } = {}) {
  if (!t) return "";
  const items = Array.isArray(manifest?.items) ? manifest.items : [];
  const total = items.length;
  const human = items.filter((x) => x.origin === "human").length;
  const pctNum = total ? Math.round((human / total) * 1000) / 10 : 0;
  const pctStr = Number.isInteger(pctNum) ? String(pctNum) : pctNum.toFixed(1);

  const activeFilterObj = SHOWCASE_FILTERS.find((f) => f.id === filter) || SHOWCASE_FILTERS[0];
  const visible = items.filter(activeFilterObj.match);

  const chipsHtml = SHOWCASE_FILTERS.map((f) => {
    const cnt = items.filter(f.match).length;
    const labelFn = t[`showcaseFilter_${f.id}`];
    const label = typeof labelFn === "function" ? labelFn(cnt) : f.id;
    const active = f.id === activeFilterObj.id;
    return `<button type="button" class="chip sc-filter-chip" data-sc-filter="${esc(f.id)}" aria-pressed="${active}">${esc(label)}</button>`;
  }).join("");

  const cardsHtml = visible.map((it) => {
    const isHuman = it.origin === "human";
    const originBadge = it.audio_pending ? "" : isHuman
      ? `<span class="stamp stamp--live">${esc(t.showcaseBadgeHuman)}</span>`
      : `<span class="licence-badge">${esc(t.showcaseBadgeAi)}${it.engine ? ` · ${esc(it.engine)}` : ""}</span>`;

    const kindLabel = t[`showcaseKind_${it.kind}`] || it.kind;
    const title = (lang === "ru" ? it.title_ru : it.title_en) || (it.tzid ? `${it.tzid} (${it.historic_offset})` : kindLabel);
    const subParts = [];
    if (it.tzid && it.title_ru) subParts.push(`${it.tzid} ${it.historic_offset || ""}`.trim());
    if (it.era) subParts.push(it.era);
    const duration = it.duration_by_lang?.[lang] ?? it.duration_s;
    if (duration && it.media !== "video") subParts.push(`${Number(duration).toFixed(1)}s`);

    const r2Ru = it.r2_key_ru ? joinMediaUrl(r2MediaBase, it.r2_key_ru) : "";
    const r2En = it.r2_key_en ? joinMediaUrl(r2MediaBase, it.r2_key_en) : "";
    const locRu = it.audio_ru ? `/${String(it.audio_ru).replace(/^\/+/, "")}` : "";
    const locEn = it.audio_en ? `/${String(it.audio_en).replace(/^\/+/, "")}` : "";

    const instrumentalPath = it.audio_instrumental ? `/${String(it.audio_instrumental).replace(/^\/+/g, "")}` : "";

    const mediaHtml = it.audio_pending
      ? `<p class="meta">${esc(it.audio_pending[lang] || it.audio_pending.en)}</p>`
      : it.media === "video"
      ? renderVideoStripHtml(it, r2MediaBase, lang, t)
      : `<div class="sc-players">
          ${instrumentalPath
            ? renderAudioStripHtml(t.showcaseInstrumental, "", instrumentalPath)
            : `${renderAudioStripHtml(t.showcaseLangRu, r2Ru, locRu)}
          ${renderAudioStripHtml(t.showcaseLangEn, r2En, locEn)}`}
        </div>`;

    return `<li class="stream-card sc-card" data-sc-id="${esc(it.id)}" data-sc-kind="${esc(it.kind)}">
      <div class="stream-card__head">
        <div>
          <p class="eyebrow">${esc(kindLabel)}</p>
          <h3 class="stream-card__title">${esc(title)}</h3>
          ${subParts.length ? `<p class="stream-card__note">${esc(subParts.join(" · "))}</p>` : ""}
        </div>
        ${originBadge}
      </div>
      ${mediaHtml}
      ${instrumentalPath ? "" : `<div class="sc-scripts">
        <div class="sc-script" lang="ru">
          <span class="sc-script__tag">${esc(t.showcaseScriptRu)}</span>
          <p>${esc(it.transcript_ru || "")}</p>
        </div>
        <div class="sc-script" lang="en">
          <span class="sc-script__tag">${esc(t.showcaseScriptEn)}</span>
          <p>${esc(it.translation_en || "")}</p>
        </div>
      </div>`}
    </li>`;
  }).join("");

  const copyNote = manifest?.script_copyright?.[lang] || manifest?.script_copyright?.en || "";

  return `<article class="prose showcase-page">
    <a class="more" href="#air">${icon("back")}${esc(t.tabAir)}</a>
    <p class="eyebrow">${esc(t.showcaseEyebrow)}</p>
    <h1 class="prose__h1" id="h-showcase">${esc(t.showcaseTitle)}</h1>
    <p class="prose__lead">${esc(t.showcaseLead)}</p>

    <section class="prose-card sc-human-card" aria-labelledby="h-sc-human">
      <div class="sc-human-card__head">
        <h2 class="prose__h2" id="h-sc-human">${esc(t.showcaseHumanTitle)}</h2>
        <span class="stamp" data-human-counter>${esc(t.showcaseHumanStat(pctStr, human, total))}</span>
      </div>
      <div class="human-meter" role="progressbar" aria-labelledby="h-sc-human" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pctNum}">
        <span class="human-meter__fill" style="width:${Math.max(0, Math.min(100, pctNum))}%"></span>
      </div>
      <p class="prose__p">${esc(t.showcaseHumanInvite)} <a href="mailto:studio@patefona.com">studio@patefona.com</a> · <a href="https://github.com/sipyourdrink-ltd/patefona/blob/main/CONTRIBUTING.md" target="_blank" rel="noopener noreferrer">${esc(t.showcaseHumanCta)}</a></p>
    </section>

    ${renderPostApocNoteHtml(t)}

    <div class="examples sc-filters" role="group" aria-label="${esc(t.showcaseFilterAria)}">${chipsHtml}</div>

    ${visible.length ? `<ul class="stream-list sc-list">${cardsHtml}</ul>` : `<p class="notice is-empty">${esc(t.showcaseEmpty)}</p>`}

    ${copyNote ? `<p class="meta sc-legal-note">${esc(copyNote)}</p>` : ""}
  </article>`;
}

export function bindShowcaseActions(root, { getManifest, getLang, T, r2MediaBase = "/media", onPauseStation }) {
  if (!root) return null;
  if (root._pfShowcaseApi) return root._pfShowcaseApi;
  let currentFilter = "all";
  const isMediaEl = (el) => Boolean(el && (el.tagName === "AUDIO" || el.tagName === "VIDEO"));

  const pauseAllMediaInRoot = () => {
    for (const media of root.querySelectorAll("audio, video")) {
      if (!media.paused) {
        try { media.pause(); } catch {}
      }
    }
  };

  const rerender = () => {
    pauseAllMediaInRoot();
    const m = getManifest();
    root.innerHTML = renderShowcaseHtml(m, {
      lang: getLang(),
      t: T(),
      filter: currentFilter,
      r2MediaBase,
    });
  };

  root.addEventListener("click", (e) => {
    const chip = e.target.closest?.("[data-sc-filter]");
    if (chip) {
      currentFilter = chip.dataset.scFilter || "all";
      rerender();
      root.querySelector(`[data-sc-filter="${currentFilter}"]`)?.focus({ preventScroll: true });
      return;
    }
    const vbtn = e.target.closest?.("[data-vlang]");
    if (vbtn) {
      const box = vbtn.closest(".sc-video-box");
      const video = box?.querySelector("video");
      if (!box || !video) return;
      const pick = vbtn.dataset.vlang === "en" ? "en" : "ru";
      for (const b of box.querySelectorAll("[data-vlang]")) {
        b.setAttribute("aria-pressed", String(b.dataset.vlang === pick));
      }
      const nextR2 = pick === "en" ? box.dataset.r2En : box.dataset.r2Ru;
      const nextLoc = pick === "en" ? box.dataset.videoEn : box.dataset.videoRu;
      const wasPlaying = !video.paused;
      video.pause();
      delete video.dataset.usedFallback;
      video.dataset.fallbackSrc = nextLoc || "";
      video.innerHTML = `${nextR2 && nextR2 !== nextLoc ? `<source src="${esc(nextR2)}" type="video/mp4">` : ""}<source src="${esc(nextLoc)}" type="video/mp4">`;
      video.removeAttribute("src");
      video.load();
      if (wasPlaying) video.play().catch(() => {});
    }
  });

  // Pause station live audio & other showcase players when a showcase spot starts playing
  root.addEventListener("play", (e) => {
    const media = e.target;
    if (!isMediaEl(media)) return;
    onPauseStation?.();
    for (const other of root.querySelectorAll("audio, video")) {
      if (other !== media && !other.paused) {
        try { other.pause(); } catch {}
      }
    }
  }, true);

  // Resilient same-origin fallback if direct src or final <source> encounters a network error
  root.addEventListener("error", (e) => {
    const target = e.target;
    const media = isMediaEl(target) ? target : target?.parentElement;
    if (!isMediaEl(media)) return;
    if (target !== media && target.nextElementSibling) return;
    const fb = media.dataset.fallbackSrc;
    if (fb && media.dataset.usedFallback !== "1" && !String(media.currentSrc || "").endsWith(fb)) {
      media.dataset.usedFallback = "1";
      media.src = fb;
      media.load();
    }
  }, true);

  root._pfShowcaseApi = {
    getFilter: () => currentFilter,
    rerender,
  };
  return root._pfShowcaseApi;
}
