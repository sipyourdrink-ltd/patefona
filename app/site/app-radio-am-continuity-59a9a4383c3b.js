// Patefona — station UI v3 (Restrained Rams/Braun/Editorial system).
// Preserves all live data contracts (catalog, schedule, lexicon, radio.json, radio-credits, mixer) while adding:
//   · 3 restrained cabinet variants (atelier [recommended], console, editorial) + 3 era modes (tr1948, ap1926, plain)
//   · Complete EN/RU localization (UI chrome, 31 playlists, 88 authors, 123 book titles, chapter labels)
//   · Live working oscillograph (triggered audio trace on Radio, 50 Hz sync reference on TV, resting beam when idle)
//   · 6-stage Sony-style «Background Mode» psychoacoustic Web Audio EQ (Off / My Room / Living Room / Cafe)
//   · Gapless Dual-Deck Hot-Standby Crossfader for Clean ↔ Valve/AM stream switching (0 ms dead silence)
//   · About, Pricing, Terms & Privacy, Custom 404, Resend double opt-in
//   · Android TV 10-foot D-pad & remote media key navigation + WebGL CRT filter for controlled <video> feeds.

import { rank, norm, decadeOf } from "./rank.js?v=2026-12-04d";
import config from "./config.js?v=2026-12-04d";
import { I18N, PROGRAMS, GRADE_LEVEL } from "./js/i18n-studio-plan-c2139a191440.js";
import { localizeAuthor, localizeBook, localizePlaylist, localizeChapter, hasCyrillic, CONDUCTORS_DIR, DECADES_DIR, CREDIT_FIXUPS } from "./js/i18n-catalog.js?v=2026-12-04d";
import { load, save, remove, markEngaged, isReturningEngagedSession, isAnalyticsOff, isDoNotTrackSignal, params, isPreview, SKINS, VARIANTS, THEMES, CHANNELS, BG_MODES, isIOS, canAirPlay, lowPerf, isTvUa, reducedMotion } from "./js/prefs.js?v=2026-12-04d";
import { slider, radiogroup } from "./js/controls.js?v=2026-12-04d";
import { initSpatial } from "./js/spatial-tavrem-598eb9ecc077.js";
import { Radio } from "./js/radio-am-continuity-1aaaf53cd6c6.js";
import { TvHls } from "./js/tv-hls-adult-am-1756958dc79c.js";
import { Instruments } from "./js/instruments.js?v=2026-12-04d";
import { attachFilm } from "./js/film.js?v=2026-12-04d";
import { attachWebglCrt } from "./js/crt-webgl.js?v=2026-12-04d";
import { drawStation } from "./js/screenfx.js?v=2026-12-04d";
import { resolveBroadcastReceiptLinks } from "./js/receipt-links.js?v=2026-12-04d";
import * as card from "./js/cards.js?v=2026-12-04d";
import { radioGrade, radioGradeLabel, RADIO_GRADE_LEVEL } from "./js/radio-assoc.js?v=2026-12-04d";
import {
  bindSubscribeForm,
  bindStreamsActions,
  bindCopyActions,
  bindPassAlongActions,
  bindPrivacyActions,
  renderAboutHtml,
  renderPassAlongHtml,
  renderPricingHtml,
  renderStreamsHtml,
  refreshListenDirectory,
  renderMcpHtml,
  renderTermsHtml,
  renderPrivacyHtml,
  renderNotFoundHtml,
  renderSharedFooter,
} from "./js/pages-d115-streams-c630894e7da2.js";
import {
  renderSceneLinksHtml,
  sceneGlossaryKeys,
  renderSceneGlossaryHtml,
  bindGlossaryPopovers,
  renderCc0DatasetCardHtml,
  initRearPanel,
  renderShowcaseHtml,
  bindShowcaseActions,
} from "./js/cabinet-extras-adult-am-06d2eebc7f5e.js";
import { renderStudioHtml, bindStudioActions } from "./js/studio-dated-plan-57fbdf717b88.js";

const { esc, icon } = card;
const $ = (s, r = document) => r.querySelector(s);
const html = document.documentElement;

/* ------------------------------------------------------------------ flags, prefs, clock */
const DEMO = params.has("demo") ? params.get("demo") || "on" : null;
let lang = params.get("lang") || load("lang", "ru");
if (!I18N[lang]) lang = "ru";
const T = () => I18N[lang];

html.dataset.perf = lowPerf() ? "low" : "auto";
if (config.fxOverVideo || (DEMO && params.get("fx") === "on")) html.dataset.fx = "on";
if (!SKINS.includes(html.dataset.skin)) html.dataset.skin = "tr1948";
if (!VARIANTS.includes(html.dataset.variant)) html.dataset.variant = "atelier";

const pinned = params.get("t") ? Date.parse(params.get("t")) : DEMO ? Date.parse("2026-11-29T21:16:30+02:00") : NaN;
const clockOffset = Number.isFinite(pinned) ? pinned - Date.now() : 0;
const nowS = () => (Date.now() + clockOffset) / 1000;
const hhmm = (t) => { const d = new Date(t * 1000); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const hours = (s) => T().hours(Math.floor(s / 3600), Math.round((s % 3600) / 60));

/* ------------------------------------------------------------------ state */
const bootHashTab = location.hash.replace(/^#/, "").split(/[/?]/)[0];
const bootExplicitChannel = ["kids", "radio", "tv1948"].includes(bootHashTab)
  ? bootHashTab
  : (bootHashTab === "air" || bootHashTab === "tv")
    ? (params.get("channel") || "tv")
    : null;
const bootChRaw = bootExplicitChannel || params.get("channel") || load("channel", "radio");

const state = {
  catalog: null, lexicon: null, index: null, days: new Map(), credits: null, pdMeta: null, showcase: null,
  sceneById: new Map(), scenesByVid: new Map(), playlistByKey: new Map(),
  mode: "idle",                     // idle | live | queue
  channel: CHANNELS.includes(bootChRaw) ? bootChRaw : "radio",
  paused: false, projector: false,
  tuneRequest: null,
  air: null,
  queue: [], qpos: 0, current: null, liveTimer: 0, airTimer: 0, lastFind: null,
  shown: null,
  tv: false,
  crtFx: null,
  adultRadioCfg: { ...config.radio },
  openShelfKey: null,
  queueHash: null,
  hasReceipt: false,
  receiptDoc: null,
  ytDiag: { stallTimes: [], lastErrorCode: null, started: false },
};
let wake = null;

const isAudioChannel = (ch = state.channel) => ch === "radio" || ch === "kids";
window.__pfKidsActive = state.channel === "kids" || window.__pfKidsActive === true;

const adultAmUrl = "/radio-am";
const tvAmUrl = "https://patefona.com/tv/am/master.m3u8";
const radioStation = (channel) => channel === "kids" ? config.radioKids : {
  ...state.adultRadioCfg, am: channel === "radio" && !DEMO ? adultAmUrl : undefined,
};
// Per-channel volume: a channel keeps its own level (0 = muted). The legacy shared
// `volume` key is read only when the channel has never stored its own value.
const channelVolume = (ch = state.channel) => {
  const own = load(`volume:${ch}`, null);
  const v = own === null ? load("volume", 80) : own;
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 80;
};
function applyChannelVolume(v) {
  const pct = Number(v);
  if (!Number.isFinite(pct)) return;
  const ch = state.channel;
  const level = Math.max(0, Math.min(1, pct / 100));
  if (isAudioChannel(ch) || ch === "tv") radio.setVolume(level);
  else if (ch === "tv1948") tvHls.setVolume(level);
  if (ch === "tv" || ch === "tv1948") {
    applyYtVolume(pct);
    if (identVideoEl) {
      identVideoEl.volume = level;
      identVideoEl.muted = level <= 0;
    }
    if (jingleEl) {
      jingleEl.volume = level * 0.85;
      jingleEl.muted = level <= 0;
    }
  }
}
function adoptChannelVolume(ch) {
  const saved = channelVolume(ch);
  volumeCtl.set(saved);
  applyChannelVolume(saved);
}
const radio = new Radio({ ...radioStation(state.channel), demo: !!DEMO, lang });
const savedLamp = load("lamp", state.channel === "kids" ? "warm" : "clean");
radio.lamp = savedLamp === "warm" ? "warm" : "clean";
radio.bgMode = BG_MODES.includes(load("bg", "off")) ? load("bg", "off") : "off";
if (!radio.mayGraph()) {
  if (radio.bgMode !== "off") radio.bgMode = "off";
}
radio.setVolume(channelVolume(state.channel) / 100);

const tvHls = new TvHls({ ...config.tvHls, amM3u8: DEMO ? undefined : tvAmUrl });
tvHls.setBgMode(radio.bgMode);
tvHls.setVolume(channelVolume("tv1948") / 100);

const set = $("#set"), screenCard = $("#screenCard"), telemetrySlip = $("#telemetrySlip");
const channelBug = $("#channelBug"), emptyVPlate = $("#emptyVPlate");
const channelBugUrl = {
  tv: "./img/corner-bug-empty-v-e04a42f3b147.png",
  tv1948: "./img/corner-bug-empty-v-1948-b8ad4b24b680.png",
  radio: "./img/corner-bug-radio-1c4b4f60827f.png",
  kids: "./img/corner-bug-music-box-0-plus-0842ed28b86b.png",
};

function syncChannelSurface(channel) {
  if (set.dataset.channel === channel && channelBug.firstElementChild) return;
  set.dataset.channel = channel;

  // Replace the node so the previous channel's bitmap cannot linger while the new one loads.
  const bug = new Image(1920, 1080);
  bug.alt = "";
  bug.src = channelBugUrl[channel];
  channelBug.replaceChildren(bug);

  emptyVPlate.hidden = channel !== "tv";
  emptyVPlate.replaceChildren();
  if (channel === "tv") {
    const plate = new Image(1600, 420);
    plate.alt = "";
    plate.src = "./img/channel-plate-empty-v-363b3895e4a1.png";
    emptyVPlate.append(plate);
  }
}

syncChannelSurface(state.channel);
const meters = new Instruments(set);
const announce = (() => {
  const n = document.createElement("p");
  n.className = "vh";
  n.setAttribute("aria-live", "polite");
  document.body.append(n);
  return (t) => { n.textContent = t; };
})();

/* ------------------------------------------------------------------ toast, copy-link, URL sync & inline report popover */
const REPORT_EMAIL_RE = /^[^\s@<>"'/\\]{1,64}@[^\s@<>"'./\\]+\.[^\s@<>"'/\\]{2,}$/;
const REPORT_CATS = ["repeat", "level", "track", "other"];
let toastTimer = 0;

function showToast(text) {
  const el = $("#toast");
  if (!el) return;
  clearTimeout(toastTimer);
  el.innerHTML = `${icon("check")}<span>${esc(text)}</span>`;
  el.hidden = false;
  toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
}

function baseSiteUrl() {
  const p = location.pathname.replace(/index\.html$/i, "");
  return `${location.origin}${p.endsWith("/") ? p : p + "/"}`;
}

function cleanSec(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(86400, Math.floor(n)) : 0;
}

function currentChannelShareUrl() {
  const base = baseSiteUrl();
  if (state.channel === "radio") return `${base}#radio`;
  if (state.channel === "kids") return `${base}#kids`;
  if (state.channel === "tv1948") return `${base}#tv1948`;
  if (state.mode === "queue" && state.current?.vid) {
    const liveT = Number(player?.getCurrentTime?.());
    const sec = cleanSec(Number.isFinite(liveT) && liveT > 0 ? liveT : state.current.startSec);
    return `${base}#tv/${encodeURIComponent(state.current.vid)}?t=${sec}`;
  }
  if (state.mode === "live" && state.air?.it?.k === "music" && state.air?.it?.ref && !state.projector) {
    const liveT = Number(player?.getCurrentTime?.());
    const sec = cleanSec(Number.isFinite(liveT) && liveT > 0 ? liveT : state.air.off);
    return `${base}#tv/${encodeURIComponent(state.air.it.ref)}?t=${sec}`;
  }
  return `${base}#air`;
}

function resolveShareUrl(raw) {
  if (!raw) return currentChannelShareUrl();
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith("#")) return `${baseSiteUrl()}${raw}`;
  try { return new URL(raw, location.href).href; } catch { return String(raw); }
}

async function copyLinkWithToast(rawUrl) {
  const url = resolveShareUrl(rawUrl);
  window.__lastCopiedLink = url;
  let copied = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      copied = true;
    }
  } catch {}
  if (!copied) {
    try {
      const prevFocus = document.activeElement;
      const ta = document.createElement("textarea");
      ta.value = url;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;left:-9999px;top:0";
      document.body.append(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      prevFocus?.focus?.({ preventScroll: true });
    } catch {}
  }
  showToast(T().linkCopied);
  return url;
}

function syncUrlState({ preserveRootEmpty = false } = {}) {
  const activeView = Object.keys(views).find((k) => !views[k]?.hidden) || "air";
  if (activeView === "404" && !location.hash && location.pathname !== "/" && location.pathname !== "/index.html") return;
  let targetHash = "#air";
  if (activeView === "air") {
    if (state.tv) targetHash = "#tv";
    else if (state.mode === "queue" && state.queueHash) targetHash = state.queueHash;
    else if (preserveRootEmpty && !location.hash && (location.pathname === "/" || location.pathname === "/index.html")) return;
    else if (state.channel === "radio") targetHash = "#radio";
    else if (state.channel === "kids") targetHash = "#kids";
    else if (state.channel === "tv1948") targetHash = "#tv1948";
    else targetHash = "#air";
  } else if (activeView === "shelf") {
    targetHash = state.openShelfKey ? `#shelf/${encodeURIComponent(state.openShelfKey)}` : "#shelf";
  } else if (activeView === "find") {
    targetHash = state.lastFind?.q ? `#find?q=${encodeURIComponent(state.lastFind.q)}` : "#find";
  } else {
    targetHash = `#${activeView}`;
  }
  const onSubPath = location.pathname !== "/" && location.pathname !== "/index.html";
  if (onSubPath) {
    history.replaceState(null, "", `/${location.search}${targetHash}`);
  } else if (location.hash !== targetHash) {
    history.replaceState(null, "", targetHash);
  }
}

function coarseClientEnv() {
  const ua = navigator.userAgent || "";
  let os_family = "Other";
  if (isTvUa || html.dataset.device === "tv") os_family = "Android TV";
  else if (/iPhone|iPad|iPod/i.test(ua) || isIOS) os_family = "iOS";
  else if (/Android/i.test(ua)) os_family = "Android";
  else if (/Mac OS X|Macintosh/i.test(ua)) os_family = "macOS";
  else if (/Windows/i.test(ua)) os_family = "Windows";
  else if (/Linux|X11/i.test(ua)) os_family = "Linux";

  let browser_family = "Other";
  if (/OPR\/|Opera/i.test(ua)) browser_family = "Opera";
  else if (/Edg\//i.test(ua)) browser_family = "Edge";
  else if (/Firefox\/|FxiOS/i.test(ua)) browser_family = "Firefox";
  else if (/Chrome\/|CriOS|Chromium/i.test(ua)) browser_family = "Chrome";
  else if (/Safari\//i.test(ua)) browser_family = "Safari";
  return { browser_family, os_family };
}

function streamPathOf(u) {
  if (!u) return "";
  try { return new URL(u, location.origin).pathname; } catch { return String(u).split("?")[0].slice(0, 64); }
}

function ytDiagnostics() {
  const cut = Date.now() - 300000;
  state.ytDiag.stallTimes = state.ytDiag.stallTimes.filter((t) => t >= cut);
  const ps = Number(player?.getPlayerState?.());
  const ready_state = ps === 1 ? 4 : (ps === 2 || ps === 3 || ps === 5) ? 2 : 0;
  return {
    ready_state,
    buffered_sec: 0,
    stalls_5m: state.ytDiag.stallTimes.length,
    last_error_code: state.ytDiag.lastErrorCode,
  };
}

function buildReportPayload({ category, comment = "", email = "", website = "" }) {
  const ch = state.channel;
  const isKids = ch === "kids" || window.__pfKidsActive === true;
  let track_ref = "";
  let track_title = "";
  let schedule_slot = {};
  let mount = "unknown";
  let stream_path = "";
  let audio_state = { ready_state: 0, buffered_sec: 0, stalls_5m: 0, last_error_code: null };

  if (ch === "kids" || ch === "radio") {
    const m = radioMeta();
    track_ref = radio.ref || "";
    track_title = m.rec || radio.title || "";
    const activeUrl = radio.lamp === "clean" ? radio.urls.clean : (radio.urls.warm || radio.urls.clean);
    mount = radio.lamp || "warm";
    stream_path = streamPathOf(activeUrl);
    audio_state = radio.diagnostics();
    if (ch === "kids") {
      schedule_slot = { program: radio.program || kidsProgramNow(), scope: "kids" };
    } else {
      schedule_slot = {
        program: radio.program || state.air?.block?.[2] || "",
        scope: radio.scope === "world" ? "world" : "eu",
        ...(state.air ? { slot_start: state.air.block[0], slot_end: state.air.block[1], item_t: state.air.it.t } : {}),
      };
    }
  } else if (ch === "tv1948") {
    track_ref = tvHls.now?.id || "";
    track_title = tvHls.now?.title || "";
    schedule_slot = { program: "tv1948" };
    mount = "hls";
    stream_path = streamPathOf(config.tvHls?.m3u8) || "/tv/live.m3u8";
    audio_state = tvHls.diagnostics();
  } else {
    if (state.mode === "queue" && state.queue[state.qpos]) {
      const qItem = state.queue[state.qpos];
      track_ref = qItem.vid || "";
      track_title = qItem.scene ? musicParts(qItem.scene).title : "";
    } else if (state.air) {
      track_ref = state.air.it?.ref || String(state.air.s?.id || "");
      track_title = state.air.s ? musicParts(state.air.s).title : (state.air.it?.k || "");
      schedule_slot = {
        program: state.air.block[2],
        slot_start: state.air.block[0],
        slot_end: state.air.block[1],
        item_t: state.air.it.t,
      };
    }
    if (state.projector && radio.busy) {
      const activeUrl = radio.lamp === "clean" ? radio.urls.clean : (radio.urls.warm || radio.urls.clean);
      mount = radio.lamp || "warm";
      stream_path = streamPathOf(activeUrl);
      audio_state = radio.diagnostics();
    } else {
      mount = "youtube";
      stream_path = state.current?.vid || state.air?.it?.ref || "";
      audio_state = ytDiagnostics();
    }
  }

  const { browser_family, os_family } = coarseClientEnv();
  return {
    category,
    comment: String(comment || "").trim().slice(0, 280),
    email: isKids ? "" : String(email || "").trim().toLowerCase().slice(0, 160),
    website: String(website || ""),
    channel: ch,
    track_ref,
    track_title,
    schedule_slot,
    client_time: new Date().toISOString(),
    mount,
    stream_path,
    bg_mode: radio.bgMode || "off",
    volume: (() => { const rv = Number(volumeCtl?.get?.()); return Number.isFinite(rv) ? Math.max(0, Math.min(100, Math.round(rv))) : 80; })(),
    skin: html.dataset.skin || "tr1948",
    theme: html.dataset.theme || "light",
    theme_mode: html.dataset.themeMode || "system",
    lang,
    browser_family,
    os_family,
    audio_state,
  };
}

const reportState = { open: false, category: "", thanks: false, closeTimer: 0 };

function renderReportPop({ preserveDraft = false } = {}) {
  const pop = $("#reportPop"), rb = $("#reportBtn"), t = T();
  if (!pop) return;
  if (!reportState.open) {
    pop.hidden = true;
    pop.innerHTML = "";
    rb?.setAttribute("aria-expanded", "false");
    return;
  }
  pop.hidden = false;
  rb?.setAttribute("aria-expanded", "true");
  if (reportState.thanks) {
    pop.innerHTML = `<p class="report-pop__thanks is-success" role="status" aria-live="polite">${icon("check")}<span>${esc(t.reportThanks)}</span></p>`;
    return;
  }
  const draftComment = preserveDraft ? ($("#reportComment")?.value || "") : "";
  const draftEmail = preserveDraft ? ($("#reportEmail")?.value || "") : "";
  const isKids = state.channel === "kids" || window.__pfKidsActive === true;
  const sel = reportState.category;
  pop.innerHTML = `<form class="report-pop__form" id="reportForm" novalidate>
    <div class="report-pop__head">
      <p class="report-pop__lead">${esc(t.reportWhy)}</p>
      <button type="button" class="icon-btn report-pop__close" data-report-close aria-label="${esc(t.reportCloseAria)}" title="${esc(t.reportCloseAria)}">${icon("close")}</button>
    </div>
    <div class="report-pop__chips" id="reportChips" role="radiogroup" aria-label="${esc(t.reportCatAria)}">
      ${REPORT_CATS.map((c, idx) => {
        const checked = sel === c;
        const tabIdx = checked || (!sel && idx === 0) ? 0 : -1;
        return `<button type="button" class="chip" role="radio" data-report-cat="${c}" aria-checked="${checked}" tabindex="${tabIdx}">${esc(t["reportCat_" + c])}</button>`;
      }).join("")}
    </div>
    <div class="report-pop__field">
      <label class="report-pop__label" for="reportComment">${esc(t.reportCommentLabel)}</label>
      <input id="reportComment" name="comment" type="text" maxlength="280" autocomplete="off" value="${esc(draftComment)}" placeholder="${esc(t.reportCommentPh)}">
    </div>
    <div class="report-pop__field" id="reportEmailRow"${isKids ? " hidden" : ""}>
      <label class="report-pop__label" for="reportEmail">${esc(t.reportEmailLabel)}</label>
      <input id="reportEmail" name="email" type="email" maxlength="160" autocomplete="email" inputmode="email" value="${isKids ? "" : esc(draftEmail)}" placeholder="${esc(t.reportEmailPh)}">
    </div>
    <div class="hp-field" aria-hidden="true">
      <label for="reportHp">Website</label>
      <input id="reportHp" name="website" type="text" tabindex="-1" autocomplete="off">
    </div>
    <div class="report-pop__foot">
      <button class="btn btn--primary report-pop__send" type="submit" id="reportSendBtn">${esc(t.reportSend)}</button>
      <p class="report-pop__msg" id="reportMsg" role="alert" hidden></p>
    </div>
  </form>`;
}

function selectReportCat(cat, { focusChip = false } = {}) {
  if (!REPORT_CATS.includes(cat)) return;
  reportState.category = cat;
  for (const b of document.querySelectorAll("#reportChips [data-report-cat]")) {
    const active = b.dataset.reportCat === cat;
    b.setAttribute("aria-checked", String(active));
    b.tabIndex = active ? 0 : -1;
    if (active && focusChip) b.focus();
  }
  const msg = $("#reportMsg");
  if (msg) { msg.hidden = true; msg.textContent = ""; }
}

function openReportPop() {
  clearTimeout(reportState.closeTimer);
  reportState.open = true;
  reportState.thanks = false;
  reportState.category = "";
  renderReportPop();
  $('#reportChips [tabindex="0"]')?.focus({ preventScroll: true });
}

function closeReportPop({ restoreFocus = false } = {}) {
  clearTimeout(reportState.closeTimer);
  const focusWasInside = $("#reportPop")?.contains(document.activeElement);
  reportState.open = false;
  reportState.thanks = false;
  reportState.category = "";
  renderReportPop();
  if (restoreFocus || focusWasInside) {
    $("#reportBtn")?.focus({ preventScroll: true });
  }
}

/* ------------------------------------------------------------------ consent-gated listening events (ePrivacy Art. 5(3)) */
// Passive Visit 1 writes ZERO localStorage/sessionStorage keys.
// `isReturning` is evaluated once on boot before any user interaction sets `patefona:session`.
const isReturningSessionOnBoot = isReturningEngagedSession();

const getTelemetry = () => {
  const v = load("telemetry", null);
  return v === "granted" || v === "declined" || v === "dismissed" ? v : null;
};

const getAnalyticsOff = () => {
  try {
    if (localStorage.getItem("umami:disabled") === "true" || localStorage.getItem("umami.disabled") === "1") return true;
  } catch {}
  return Boolean(load("analytics_off", false));
};

const ALLOWED_ENUM_KEYS = new Set([
  "channel", "skin", "variant", "lamp", "bg", "lang", "theme",
  "control", "from", "to", "value", "bucket", "mode", "playlist", "kind", "grade", "view", "preview",
  "dwell_s", "after_s", "heard_s", "scene_hits", "archive_hits",
]);

function sanitizeTelemetryProps(raw = {}) {
  const clean = {};
  for (const [k, v] of Object.entries(raw || {})) {
    if (!ALLOWED_ENUM_KEYS.has(k)) continue;
    if (typeof v === "boolean") clean[k] = v;
    else if (typeof v === "number" && Number.isFinite(v)) clean[k] = Math.round(v);
    else if (typeof v === "string" && /^[a-zA-Z0-9_+<>:-]{1,32}$/.test(v)) clean[k] = v;
  }
  return clean;
}

window.__telemetryLog = [];
function trackTelemetry(name, data = {}) {
  // COPPA / GDPR-K guard: zero Umami events while Channel III · Kids (0+) is active
  if (state.channel === "kids" || window.__pfKidsActive) return false;
  if (getTelemetry() !== "granted" || isAnalyticsOff()) return false;
  const safe = sanitizeTelemetryProps(data);
  window.__telemetryLog.push({ name, data: safe, ts: Date.now() });
  try { window.umami?.track?.(name, safe); } catch {}
  return true;
}

/* Umami tracker script: fetched only after explicit consent (ePrivacy Art. 5(3)), never on Kids 0+, and never when Global Privacy
   Control, Do Not Track or an opt-out flag is set. `patefonaBeforeSend` (index.html) still gates every send. */
function maybeLoadUmami() {
  if (document.getElementById("umamiScript")) return;
  if (state.channel === "kids" || window.__pfKidsActive) return;
  if (getTelemetry() !== "granted" || isAnalyticsOff()) return;
  const s = document.createElement("script");
  s.id = "umamiScript";
  s.defer = true;
  s.src = "https://analytics.alexchernysh.com/script.js";
  Object.assign(s.dataset, { websiteId: "67a15905-3b22-40b5-997a-233c7032f6c8", domains: "patefona.com", excludeSearch: "true", excludeHash: "true", doNotTrack: "true", beforeSend: "patefonaBeforeSend" });
  document.head.appendChild(s);
}
maybeLoadUmami();

const dwellBucket = (s) => (s < 30 ? "<30s" : s < 180 ? "30s-3m" : s < 900 ? "3-15m" : s < 3600 ? "15-60m" : "60m+");
const telSession = { listenStartMs: 0, listenChannel: null, trackStartMs: 0, viewName: null, viewStartMs: 0, filterTimers: new Map() };

function startListenTelemetry(ch = state.channel) {
  if (ch === "kids") {
    telSession.listenStartMs = 0;
    telSession.listenChannel = null;
    return;
  }
  telSession.listenStartMs = Date.now();
  telSession.listenChannel = ch;
  telSession.trackStartMs = Date.now();
  trackTelemetry("listen-start", {
    channel: ch,
    skin: html.dataset.skin,
    variant: html.dataset.variant,
    lamp: radio.lamp,
    bg: radio.bgMode,
  });
}

function flushListenDwell() {
  if (!telSession.listenStartMs) return 0;
  const dwell_s = Math.max(0, Math.round((Date.now() - telSession.listenStartMs) / 1000));
  const ch = telSession.listenChannel || state.channel;
  telSession.listenStartMs = 0;
  telSession.listenChannel = null;
  if (ch !== "kids" && dwell_s >= 1) {
    trackTelemetry("listen-dwell", {
      channel: ch,
      lamp: radio.lamp,
      bg: radio.bgMode,
      dwell_s,
      bucket: dwellBucket(dwell_s),
    });
  }
  return dwell_s;
}

function noteFilterChange(control, from, to) {
  if (from === to) return;
  trackTelemetry("filter-change", { control, from, to });
  const prev = telSession.filterTimers.get(control);
  if (prev) clearTimeout(prev);
  const timer = setTimeout(() => {
    telSession.filterTimers.delete(control);
    trackTelemetry("filter-keep", { control, value: to });
  }, 10000);
  telSession.filterTimers.set(control, timer);
}

function renderPrivacyView() {
  if (views.privacy.hidden) return;
  views.privacy.innerHTML = renderPrivacyHtml(lang, T(), {
    published: config.legalPublished,
    isPreview,
    telemetryState: getTelemetry(),
    analyticsOff: getAnalyticsOff(),
    dntActive: isDoNotTrackSignal(),
  });
  bindPrivacyActions(views.privacy, { getTelemetry, setTelemetry, getAnalyticsOff, setAnalyticsOff });
}

function setTelemetry(val) {
  markEngaged();
  save("telemetry", val);
  maybeLoadUmami();
  renderTelemetrySlip();
  renderPrivacyView();
}

function setAnalyticsOff(off) {
  markEngaged();
  if (off) {
    save("analytics_off", true);
    try { localStorage.setItem("umami:disabled", "true"); } catch {}
  } else {
    remove("analytics_off");
    try {
      localStorage.removeItem("umami:disabled");
      localStorage.removeItem("umami.disabled");
    } catch {}
  }
  maybeLoadUmami();
  renderTelemetrySlip();
  renderPrivacyView();
}

function renderTelemetrySlip() {
  if (!telemetrySlip) return;
  telemetrySlip.hidden = true;
  telemetrySlip.innerHTML = "";
}

/* ------------------------------------------------------------------ data */
async function getJSON(url) {
  const r = await fetch(url, { cache: "no-cache" });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

async function probeBroadcastReceipt() {
  try {
    const r = await fetch("data/schedule/receipts/latest.json?probe=1", { cache: "no-store" });
    if (r.status === 200 && /json/i.test(r.headers.get("content-type") || "")) {
      const doc = await r.json().catch(() => null);
      const resolved = resolveBroadcastReceiptLinks(doc, "eu");
      state.receiptDoc = resolved.ok ? doc : null;
      state.hasReceipt = resolved.ok;
    } else {
      state.receiptDoc = null;
      state.hasReceipt = false;
    }
  } catch {
    state.receiptDoc = null;
    state.hasReceipt = false;
  }
  return state.hasReceipt;
}
window.__probeBroadcastReceipt = async () => {
  const ok = await probeBroadcastReceipt();
  await renderNext();
  return ok;
};

async function loadCore() {
  const [catalog, lexicon, pdMeta] = await Promise.all([
    getJSON("data/catalog.json"),
    getJSON("data/lexicon.json").catch(() => ({ aliases: {}, themes: [] })),
    getJSON("data/author-pd-meta.json").catch(() => null),
  ]);
  state.catalog = catalog;
  state.lexicon = lexicon;
  state.pdMeta = pdMeta;
  for (const s of catalog.scenes) {
    state.sceneById.set(s.id, s);
    if (s.vid) (state.scenesByVid.get(s.vid) || state.scenesByVid.set(s.vid, []).get(s.vid)).push(s);
  }
  for (const p of catalog.playlists) state.playlistByKey.set(p.key, p);
  try { state.index = await getJSON("data/schedule/index.json"); } catch { state.index = null; }
  await probeBroadcastReceipt();
  try {
    const c = await getJSON("data/radio.json");
    if (c && typeof c.stream === "string" && c.stream) {
      state.adultRadioCfg = {
        clean: c.stream,
        warm: c.stream_warm || c.stream.replace(/\.mp3$/, "-warm.mp3"),
        status: c.status || config.radio.status,
        nowUrl: config.radio.nowUrl,
      };
      if (state.channel !== "kids") radio.setStation(radioStation(state.channel));
    }
  } catch { /* config.radio fallback */ }
  if (DEMO) {
    radio.statusUrl = null;
    try { radio.title = (await getJSON("data/radio-nowplaying.sample.json")).title; } catch {}
  }
}

const dayFile = (date) => { if (!state.days.has(date)) state.days.set(date, getJSON(`data/schedule/${date}.json`)); return state.days.get(date); };

async function itemAt(t) {
  if (!state.index) return null;
  const d = state.index.days.find((x) => x.start <= t && t < x.end);
  if (!d) return null;
  let day;
  try { day = await dayFile(d.date); } catch { return null; }
  let lo = 0, hi = day.items.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (day.items[mid].t <= t) lo = mid; else hi = mid - 1; }
  return { day, idx: lo, item: day.items[lo] };
}

async function upcoming(t, n) {
  const out = [];
  let at = await itemAt(t);
  while (at && out.length < n) {
    const { day, idx } = at;
    for (let i = idx + 1; i < day.items.length && out.length < n; i++) {
      if (day.items[i].k !== "jingle" && state.sceneById.has(day.items[i].s)) out.push(day.items[i]);
    }
    if (out.length >= n) break;
    const nx = state.index.days.find((x) => x.start === day.end);
    if (!nx) break;
    try { at = { day: await dayFile(nx.date), idx: -1 }; } catch { break; }
  }
  return out;
}

function blockOf(day, idx) {
  let a = idx, b = idx;
  const p = day.items[idx].p;
  while (a > 0 && day.items[a - 1].p === p) a--;
  while (b < day.items.length - 1 && day.items[b + 1].p === p) b++;
  return [day.items[a].t, day.items[b].t + day.items[b].d, p];
}

async function upcomingBlocks(t, n) {
  const out = [];
  let at = await itemAt(t);
  while (at && out.length < n) {
    const { day } = at;
    let i = at.idx;
    while (i < day.items.length && out.length < n) {
      const blk = blockOf(day, i);
      const prev = out[out.length - 1];
      if (prev && prev[2] === blk[2] && Math.abs(blk[0] - prev[1]) <= 60) {
        prev[1] = blk[1];
      } else if (!prev || prev[2] !== blk[2] || prev[0] !== blk[0]) {
        out.push(blk);
      }
      while (i < day.items.length && day.items[i].p === blk[2]) i++;
    }
    if (out.length >= n) break;
    const nx = state.index.days.find((x) => x.start === day.end);
    if (!nx) break;
    try { at = { day: await dayFile(nx.date), idx: 0 }; } catch { break; }
  }
  return out;
}

async function airNow(t) {
  const at = await itemAt(t);
  if (!at) return null;
  const { day, idx, item } = at;
  let show = item;
  if (show.k === "jingle" || !state.sceneById.has(show.s)) show = (await upcoming(t, 1))[0] || item;
  return { it: item, show, s: state.sceneById.get(show.s), off: Math.max(0, t - item.t), block: blockOf(day, idx), day, idx };
}

const author = (s) => localizeAuthor(s.author, lang);
function sceneText(s) {
  const en = lang === "en" && s.en ? s.en : {};
  const book = localizeBook(s.book, en.book, lang);
  const scene = en.scene || s.scene || "";
  const music = en.music || s.music || "";
  return {
    book,
    scene,
    music,
    chapter: localizeChapter(s.chapter, lang),
    sceneTranslated: lang !== "en" || !!en.scene || !hasCyrillic(scene),
    musicTranslated: lang !== "en" || !!en.music || !hasCyrillic(music),
  };
}
const bookLine = (s) => { const b = sceneText(s).book; return b ? `${author(s)} · ${b}` : author(s); };
function musicParts(s) {
  const [main, ...note] = sceneText(s).music.split(";");
  const segs = main.split(" — ").map((x) => x.trim());
  return segs.length > 1
    ? { title: segs.slice(0, -1).join(" — "), performer: segs.at(-1), note: note.join(";").trim() }
    : { title: segs[0], performer: "", note: note.join(";").trim() };
}
const programName = (pid) => (PROGRAMS[pid] ? PROGRAMS[pid][lang === "ru" ? 0 : 1] : pid);
const KIDS_DAYPARTS = [
  { time: "07:00", p: "morning_tales", pos: 20 },
  { time: "13:00", p: "music_box", pos: 50 },
  { time: "20:00", p: "bedtime", pos: 80 },
];
function kidsProgramNow(sec = nowS()) {
  const hr = new Date(sec * 1000).getHours();
  return hr >= 7 && hr < 13 ? "morning_tales" : hr >= 13 && hr < 20 ? "music_box" : "bedtime";
}
const grade = (s) => card.confidence(GRADE_LEVEL[s.grade] || 1, T().grades[s.grade] || s.grade);
const radioGradeChip = (g) => (g ? card.confidence(RADIO_GRADE_LEVEL[g] || 1, radioGradeLabel(g, lang)) : "");
const ruTag = (s) => (lang === "en" && !sceneText(s).musicTranslated ? `<span class="lang-tag" lang="en">RU</span>` : "");
const playable = (vid) => { const v = vid && state.catalog.videos[vid]; return !!v && v.playable !== false; };

function sceneFor(vid, playlist) {
  const list = state.scenesByVid.get(vid) || [];
  if (playlist && playlist.kind === "OST") {
    const hit = list.find((s) => s.book && playlist.about.includes(s.book.replace(/«|»/g, "").split(",")[0]));
    if (hit) return hit;
  }
  return list[0] || null;
}

const safeUrl = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : ""; } catch { return ""; } };
const decode = (s) => { const x = document.createElement("textarea"); x.innerHTML = String(s ?? ""); return x.value; };
const normRec = (x) => String(x || "").replace(/\.[a-z0-9]{2,4}$/i, "").replace(/\s+[—–-]\s+/g, " - ").trim().toLowerCase();

const creditTitle = (c) => decode(c.display_title?.[lang] || c.music);
let creditsRequest = null;
async function loadCredits() {
  if (state.credits) return state.credits;
  return creditsRequest ||= getJSON("data/radio-credits-titles-9077f4039414.json").then((data) => {
    if (!Array.isArray(data?.credits)) return null;
    const list = data.credits.filter(Boolean).map((c) =>
      c.id && CREDIT_FIXUPS[c.id] ? { ...c, ...CREDIT_FIXUPS[c.id] } : c
    );
    const byRec = new Map();
    for (const credit of list) {
      const key = normRec(credit.file);
      if (key) byRec.set(key, byRec.has(key) ? null : credit);
    }
    state.creditByRec = byRec;
    state.creditById = new Map(list.filter((c) => c.id).map((c) => [c.id, c]));
    state.credits = { ...data, credits: list };
    if (isAudioChannel()) renderAir();
    return state.credits;
  }).catch(() => null).finally(() => { creditsRequest = null; });
}

function refreshRadioCredits() {
  if (state.credits || creditsRequest) return;
  loadCredits().then((credits) => {
    if (credits && location.hash === "#credits") renderCredits();
  });
}

function radioMeta() {
  const m = radio.meta;
  const c = radio.ref ? state.creditById?.get(radio.ref) : state.creditByRec?.get(normRec(m.rec));
  if (state.channel === "kids") {
    return {
      ...m,
      rec: m.rec,
      artist: m.artist || m.book || "",
      book: "",
      licence: m.licence || c?.licence || "",
      licenceUrl: safeUrl(c?.licence_url),
      page: safeUrl(c?.page),
      year: c?.work_year || "",
      composer: c?.composer ? decode(c.composer) : "",
      label: "",
      catalogNo: "",
      matrix: "",
      source: "",
      program: radio.program || "",
      isPressing: false,
      scene: null,
    };
  }
  if (!c) {
    return {
      ...m,
      book: "",
      label: "",
      composer: "",
      catalogNo: "",
      matrix: "",
      source: "",
      program: radio.program || "",
      isPressing: false,
      scene: null,
    };
  }
  const hostScene = typeof c.scene === "number" ? state.sceneById.get(c.scene) || null : null;
  const rg = radioGrade(c, hostScene);
  const book = rg ? sceneText(hostScene).book : "";
  return {
    ...m,
    rec: creditTitle(c) || m.rec,
    artist: c.display_title ? decode(c.artist || "") : (c.artist ? decode(String(c.artist).split("\n")[0]) : m.artist),
    book,
    cardBook: rg === "likely" ? book : "",
    licence: c.licence || m.licence,
    licenceUrl: safeUrl(c.licence_url),
    page: safeUrl(c.page),
    year: c.work_year || "",
    composer: c.composer ? decode(c.composer) : "",
    label: c.label ? decode(c.label) : "",
    catalogNo: c.catalog_no ? decode(String(c.catalog_no)) : "",
    matrix: c.matrix ? decode(String(c.matrix)) : "",
    source: c.source ? decode(c.source) : "",
    program: radio.program || "",
    isPressing: Boolean((c.id && String(c.id).startsWith("g")) || c.matrix || c.catalog_no),
    scene: rg ? hostScene : null,
    radioGrade: rg,
  };
}

/* ------------------------------------------------------------------ chrome: language, variants, skins, tabs */
function syncLensLabel() {
  const ll = $(".lens-label");
  if (!ll) return;
  ll.textContent = state.channel === "tv1948" && html.dataset.skin === "ap1926" ? T().lensLabelCinema : T().lensLabel;
}

function syncMetersState() {
  const scopeLabel = $("#scopeLabel");
  syncLensLabel();
  if (state.channel === "tv1948" && tvHls.state === "playing") {
    if (tvHls.analyser) {
      meters.attach(tvHls.analyser);
      if (scopeLabel) scopeLabel.textContent = T().scope;
    } else {
      meters.attachCarrier();
      if (scopeLabel) scopeLabel.textContent = T().scopeSync;
    }
  } else if (radio.state === "playing" && (isAudioChannel() || state.projector)) {
    if (radio.analyser) {
      meters.attach(radio.analyser);
      if (scopeLabel) scopeLabel.textContent = T().scope;
    } else {
      meters.attachCarrier();
      if (scopeLabel) scopeLabel.textContent = T().scopeSync;
    }
  } else if (state.channel === "tv" && state.mode === "live" && !state.paused && set.dataset.screen === "video") {
    meters.attachCarrier();
    if (scopeLabel) scopeLabel.textContent = T().scopeSync;
  } else {
    meters.detach();
    if (scopeLabel) scopeLabel.textContent = T().scope;
  }
}

function applyLang() {
  const t = T();
  html.lang = lang;
  radio.lang = lang;
  document.title = t.docTitle;
  const desc = $('meta[name="description"]');
  if (desc) desc.setAttribute("content", t.docDesc);
  $("#wordmark")?.setAttribute("aria-label", t.stationName);
  const np = $("#nameplateText");
  if (np) np.textContent = t.stationName.toUpperCase();

  for (const el of document.querySelectorAll("[data-i18n]")) {
    const v = t[el.dataset.i18n];
    if (typeof v === "string") el.textContent = v;
  }
  for (const el of document.querySelectorAll("[data-tube]")) el.textContent = t.tubesLabel[+el.dataset.tube];
  const plate = $(".plate");
  if (plate) plate.innerHTML = esc(t.plate).replace("\n", "<br>");

  const lb = $("#lang");
  lb.textContent = t.langBtn;
  lb.setAttribute("aria-label", t.langAria);
  syncTavremPreview();
  $("#nav").setAttribute("aria-label", t.sections);
  $("#stage").setAttribute("aria-label", t.playerAria);
  $("#lamp").setAttribute("aria-label", t.lamp);
  for (const b of $("#lamp").querySelectorAll("[role=radio]")) b.setAttribute("aria-label", t["lamp_" + b.dataset.v]);
  $("#bgEq").setAttribute("aria-label", t.bgAria);
  for (const b of $("#bgEq").querySelectorAll("[role=radio]")) b.setAttribute("aria-label", t["bg_" + b.dataset.v]);
  $("#volume").setAttribute("aria-label", t.volume);
  $("#tuner").setAttribute("aria-label", t.tuner);

  const ch = $("#channel");
  ch.setAttribute("aria-label", t.channelAria);
  for (const b of ch.querySelectorAll("[role=radio]")) {
    const v = b.dataset.v;
    const label = v === "tv1948" ? t.tv1948 : v === "radio" ? t.radio : v === "kids" ? t.kids : t.tv;
    b.innerHTML = `${icon(v)}${esc(label)}`;
    b.setAttribute("aria-label", v === "kids" ? t.kidsFull : label);
  }

  $("#tabs").innerHTML = ["air", "shelf", "find", "about"].map((k) => `<a href="#${k}" data-tab="${k}">${icon(k)}<span>${esc(t["tab" + k[0].toUpperCase() + k.slice(1)])}</span></a>`).join("");
  $("#tabs").setAttribute("aria-label", t.sections);

  const ccl = $("#copyChannelLink");
  if (ccl) {
    ccl.innerHTML = icon("link");
    ccl.setAttribute("aria-label", t.copyLink);
    ccl.setAttribute("title", t.copyLink);
  }
  const rb = $("#reportBtn");
  if (rb) {
    rb.innerHTML = `${icon("flag")}<span>${esc(t.reportBtn)}</span>`;
    rb.setAttribute("aria-label", t.reportBtn);
  }
  if (reportState.open) renderReportPop({ preserveDraft: true });

  renderSharedFooter($("#siteFooter"), { lang, t, legalPublished: config.legalPublished, isPreview, isKids: state.channel === "kids", isTv: Boolean(state.tv || html.dataset.device === "tv") });
  syncOnairPassAlong(state.channel === "kids");
  renderTelemetrySlip();

  renderVariants();
  renderSkins();
  renderThemes();
  syncDeckDisclosure();
  syncDspCapabilities();
  volumeCtl?.set(volumeCtl.get());
  tunerCtl?.set(tunerCtl.get());
  rearPanel?.refresh();
  syncMetersState();
}

/* ------------------------------------------------------------------ dark theme, 3-way pill & analog lamp pull-cord */
const darkMql = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
let themeMode = THEMES.includes(params.get("theme") || load("theme", "system"))
  ? (params.get("theme") || load("theme", "system"))
  : "system";

function resolvedTheme(mode = themeMode) {
  return mode === "system" ? (darkMql?.matches ? "dark" : "light") : mode;
}

function syncThemeDom() {
  const eff = resolvedTheme(themeMode);
  html.dataset.themeMode = themeMode;
  html.dataset.theme = eff;
  const metaTheme = $('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute("content", eff === "dark" ? "#191918" : "#EFE5CF");
  renderThemes();
  requestAnimationFrame(() => meters.refresh());
}

let themeCtl = null;
function renderThemes() {
  const box = $("#themeSwitch"), cord = $("#pullCord");
  const t = T();
  if (box) {
    const iconFor = { system: "monitor", light: "sun", dark: "moon" };
    box.setAttribute("aria-label", t.themeAria);
    box.dataset.value = themeMode;
    box.innerHTML = THEMES.map((m) => {
      const label = t["theme_" + m];
      return `<button type="button" role="radio" data-v="${m}" aria-checked="${m === themeMode}" tabindex="${m === themeMode ? 0 : -1}" aria-label="${esc(label)}" title="${esc(label)}">${icon(iconFor[m])}</button>`;
    }).join("");
    themeCtl?.set?.(themeMode);
  }
  if (cord) {
    const isDark = html.dataset.theme === "dark";
    const cordLabel = isDark ? t.lampCordToLight : t.lampCordToDark;
    cord.setAttribute("aria-label", cordLabel);
    cord.setAttribute("title", cordLabel);
    cord.dataset.lampState = isDark ? "off" : "on";
  }
}

function setThemeMode(mode) {
  if (!THEMES.includes(mode)) return;
  const prev = themeMode;
  themeMode = mode;
  markEngaged();
  save("theme", mode);
  syncThemeDom();
  if (prev !== mode) noteFilterChange("theme", prev, mode);
}

darkMql?.addEventListener?.("change", () => {
  if (themeMode === "system") syncThemeDom();
});

window.__lampClicks = 0;
function playLampCordClick(turningOn) {
  window.__lampClicks += 1;
  try {
    const ctx = audioCtx();
    ctx.resume?.().catch?.(() => {});
    const sr = ctx.sampleRate;
    const t0 = ctx.currentTime + 0.004;

    const makeNoise = (durS) => {
      const len = Math.max(16, Math.round(sr * durS));
      const b = ctx.createBuffer(1, len, sr);
      const d = b.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.34));
      return b;
    };

    // Stage 1 (0 ms, chain pawl catch): 4 ms band-passed transient (~2.4 kHz, -22 dBFS ≈ 0.079)
    const s1 = ctx.createBufferSource();
    s1.buffer = makeNoise(0.0045);
    const bp1 = ctx.createBiquadFilter();
    bp1.type = "bandpass";
    bp1.frequency.value = 2400;
    bp1.Q.value = 3.2;
    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.079, t0);
    g1.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.005);
    s1.connect(bp1); bp1.connect(g1); g1.connect(ctx.destination);
    s1.start(t0); s1.stop(t0 + 0.006);

    // Stage 2 (38 ms, canopy rotary snap): 9 ms warm mechanical snap (~950 Hz woody body + ~3.6 kHz brass contact, -18 dBFS ≈ 0.126)
    const t2 = t0 + 0.038;
    const pitchMul = turningOn ? 1.07 : 0.92;

    const bodyOsc = ctx.createOscillator();
    bodyOsc.type = "triangle";
    bodyOsc.frequency.setValueAtTime(950 * pitchMul, t2);
    bodyOsc.frequency.exponentialRampToValueAtTime(420 * pitchMul, t2 + 0.009);
    const gBody = ctx.createGain();
    gBody.gain.setValueAtTime(0.11, t2);
    gBody.gain.exponentialRampToValueAtTime(0.0008, t2 + 0.010);
    bodyOsc.connect(gBody); gBody.connect(ctx.destination);
    bodyOsc.start(t2); bodyOsc.stop(t2 + 0.012);

    const s2 = ctx.createBufferSource();
    s2.buffer = makeNoise(0.009);
    const bp2 = ctx.createBiquadFilter();
    bp2.type = "bandpass";
    bp2.frequency.value = 3600 * pitchMul;
    bp2.Q.value = 4.0;
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.126, t2);
    g2.gain.exponentialRampToValueAtTime(0.0008, t2 + 0.0095);
    s2.connect(bp2); bp2.connect(g2); g2.connect(ctx.destination);
    s2.start(t2); s2.stop(t2 + 0.011);
  } catch {}
}

function triggerLampCordPull() {
  const cord = $("#pullCord");
  const next = html.dataset.theme === "dark" ? "light" : "dark";
  playLampCordClick(next === "light");
  if (cord && !reducedMotion()) {
    cord.style.setProperty("--cord-y", "12px");
    clearTimeout(triggerLampCordPull._t);
    triggerLampCordPull._t = setTimeout(() => cord.style.setProperty("--cord-y", "0px"), 140);
  }
  setThemeMode(next);
}

syncThemeDom();
themeCtl = radiogroup($("#themeSwitch"), { value: themeMode, onChange: setThemeMode });

(() => {
  const cord = $("#pullCord");
  if (!cord) return;
  let drag = null;
  cord.addEventListener("pointerdown", (e) => {
    if (e.button && e.button !== 0) return;
    drag = { id: e.pointerId, startY: e.clientY, pulled: false, moved: false };
    cord.classList.add("is-dragging");
    try { cord.setPointerCapture(e.pointerId); } catch {}
  });
  cord.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = Math.max(0, Math.min(14, e.clientY - drag.startY));
    if (dy > 2) drag.moved = true;
    if (!reducedMotion()) cord.style.setProperty("--cord-y", `${dy.toFixed(1)}px`);
    if (dy >= 10 && !drag.pulled) {
      drag.pulled = true;
      const next = html.dataset.theme === "dark" ? "light" : "dark";
      playLampCordClick(next === "light");
      setThemeMode(next);
    }
  });
  const finish = (e) => {
    if (!drag || (e.pointerId !== undefined && e.pointerId !== drag.id)) return;
    const wasPulled = drag.pulled;
    const wasMoved = drag.moved;
    drag = null;
    cord.classList.remove("is-dragging");
    cord.style.setProperty("--cord-y", "0px");
    if (!wasPulled && !wasMoved && e.type === "pointerup") {
      cord._handledPointer = true;
      triggerLampCordPull();
    }
  };
  cord.addEventListener("pointerup", finish);
  cord.addEventListener("pointercancel", finish);
  cord.addEventListener("click", () => {
    if (cord._handledPointer) { cord._handledPointer = false; return; }
    triggerLampCordPull();
  });
})();

function renderVariants() {
  const box = $("#variants");
  if (!box) return;
  box.hidden = false;
  const cur = html.dataset.variant, t = T();
  box.setAttribute("aria-label", t.variantAria);
  box.innerHTML = VARIANTS.map((v) => `<button type="button" role="radio" data-v="${v}" aria-checked="${v === cur}" tabindex="${v === cur ? 0 : -1}" title="${esc(t["variantNote_" + v])}">${esc(t["variant_" + v])}</button>`).join("");
}

function setVariant(v) {
  const prev = html.dataset.variant;
  if (!VARIANTS.includes(v) || prev === v) return;
  html.dataset.variant = v;
  markEngaged();
  save("variant", v);
  noteFilterChange("variant", prev, v);
  renderVariants();
  renderTvCtl();
  requestAnimationFrame(() => meters.refresh());
}

/* ------------------------------------------------------------------ PWA: Chrome App installability & Service Worker */
let deferredInstallPrompt = null;
const installBtn = $("#installApp");
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  if (installBtn) installBtn.hidden = false;
});
window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  if (installBtn) installBtn.hidden = true;
});
installBtn?.addEventListener("click", async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  try { await deferredInstallPrompt.userChoice; } catch {}
  deferredInstallPrompt = null;
  installBtn.hidden = true;
});
if ("serviceWorker" in navigator && (location.protocol === "https:" || ["localhost", "127.0.0.1"].includes(location.hostname))) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js?v=2026-12-04d").catch(() => {});
  });
}

function renderSkins() {
  const cur = html.dataset.skin, t = T();
  $("#skins").setAttribute("aria-label", t.skinsAria);
  $("#skins").innerHTML = SKINS.map((k) => `<button type="button" role="radio" data-v="${k}" aria-checked="${k === cur}" tabindex="${k === cur ? 0 : -1}" title="${esc(t["skin_" + k])}">${esc(t["skinShort_" + k])}${t["skinSub_" + k] ? `<small>${esc(t["skinSub_" + k])}</small>` : ""}</button>`).join("");
  const deckSkins = $("#deckSkins");
  if (deckSkins) {
    deckSkins.setAttribute("aria-label", t.skinsAria);
    deckSkins.innerHTML = SKINS.map((k) => `<button type="button" role="radio" data-v="${k}" aria-checked="${k === cur}" tabindex="${k === cur ? 0 : -1}">${esc(t["skinShort_" + k])}</button>`).join("");
  }
  $("#skinSheet").setAttribute("aria-label", t.skinsAria);
  $("#skinSheet").innerHTML = SKINS.map((k) => `<button type="button" role="radio" data-v="${k}" aria-checked="${k === cur}" tabindex="${k === cur ? 0 : -1}"><b>${esc(t["skin_" + k])}</b><span>${esc(t["skinNote_" + k])}</span></button>`).join("");
  $("#skinPick").innerHTML = `${esc(t["skinShort_" + cur])}${icon("down")}`;
  $("#skinPick").setAttribute("aria-label", `${t.skinsAria}: ${t["skin_" + cur]}`);
}

function setSkin(k) {
  const prev = html.dataset.skin;
  if (!SKINS.includes(k) || prev === k) return;
  html.dataset.skin = k;
  markEngaged();
  save("skin", k);
  noteFilterChange("skin", prev, k);
  renderSkins();
  if (state.shown) showCard(state.shown.kind, state.shown.data);
  if (state.crtFx) {
    state.crtFx.canvas.hidden = k === "plain";
    if (k !== "plain") state.crtFx.setKind(k === "ap1926" ? "baird" : "kinescope");
  }
  tvHls.syncSkin(k);
  syncMetersState();
  requestAnimationFrame(() => meters.refresh());
  renderTvCtl();
}

radiogroup($("#variants"), { value: html.dataset.variant, onChange: setVariant });
radiogroup($("#skins"), { value: html.dataset.skin, onChange: setSkin });
if ($("#deckSkins")) radiogroup($("#deckSkins"), { value: html.dataset.skin, onChange: setSkin });
radiogroup($("#skinSheet"), { value: html.dataset.skin, onChange: (k) => { setSkin(k); toggleSheet(false); } });

let deckOpen = Boolean(load("deck_open", false));
function syncDeckDisclosure() {
  const btn = $("#deckToggle");
  if (deckOpen) html.dataset.deckOpen = "true";
  else delete html.dataset.deckOpen;
  if (btn) {
    const t = T();
    btn.innerHTML = `${icon("eq")}<span>${esc(t.receiverControls)}</span>${icon("down", "icon deck-toggle__chev")}`;
    btn.setAttribute("aria-expanded", String(deckOpen));
    btn.setAttribute("aria-label", t.receiverControls);
  }
}
$("#deckToggle")?.addEventListener("click", () => {
  deckOpen = !deckOpen;
  markEngaged();
  save("deck_open", deckOpen);
  if (!deckOpen && rearPanel?.side === "rear") {
    rearPanel.flipTo("front", { silent: true });
  }
  if (!deckOpen && $("#skinSheet") && !$("#skinSheet").hidden) {
    toggleSheet(false);
  }
  syncDeckDisclosure();
  requestAnimationFrame(() => meters.refresh());
});

function toggleSheet(open = $("#skinSheet").hidden) {
  $("#skinSheet").hidden = !open;
  $("#skinPick").setAttribute("aria-expanded", String(open));
  if (open) $("#skinSheet [aria-checked=true]")?.focus();
}
$("#skinPick").addEventListener("click", () => toggleSheet());
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#skinSheet").hidden) { toggleSheet(false); $("#skinPick").focus(); } });
document.addEventListener("click", (e) => { if (!$("#skinSheet").hidden && !e.target.closest("#skinSheet, #skinPick")) toggleSheet(false); });

const tavremPicker = $("#tavrem-picker");
const tavremPreview = $("#tavrem-preview");
const tavremCopy = {
  "ru": {
    "intro": "Пример искусственного языка станции",
    "title": "Следующая пластинка.",
    "gloss": "Следующая пластинка. Вы слушаете Патефону.",
    "link": "Слушать примеры и читать справочник",
    "href": "/tavrem/#examples",
    "close": "Закрыть"
  },
  "en": {
    "intro": "A sample of the station’s constructed language",
    "title": "Next record.",
    "gloss": "Next record. You’re listening to Patefona.",
    "link": "Hear examples and read the reference",
    "href": "/tavrem/en/#examples",
    "close": "Close"
  }
};

function syncTavremPreview() {
  const kids = state.channel === "kids";
  tavremPicker.hidden = kids;
  if (kids && tavremPreview.open) tavremPreview.close();
  const copy = tavremCopy[lang];
  $("#tavrem-preview-intro").textContent = copy.intro;
  $("#tavrem-preview-title").textContent = copy.title;
  $("#tavrem-preview-gloss").textContent = copy.gloss;
  $("#tavrem-preview-close").textContent = copy.close;
  const reference = $("#tavrem-preview-ref");
  reference.textContent = copy.link;
  reference.href = copy.href;
}

function openTavremPreview() {
  if (state.channel === "kids" || tavremPreview.open) return;
  if (typeof tavremPreview.showModal === "function") tavremPreview.showModal();
  else location.assign(tavremCopy[lang].href);
}

tavremPicker.addEventListener("click", openTavremPreview);
tavremPreview.addEventListener("close", () => {
  if (state.channel === "kids") return;
  const picker = state.tv ? $('#tvCtl [data-tv="tavrem"]') : tavremPicker;
  picker?.focus();
});

$("#lang").addEventListener("click", () => {
  lang = lang === "ru" ? "en" : "ru";
  identVideoEl?._pfCancelStart?.();
  markEngaged();
  save("lang", lang);
  applyLang();
  route();
});

/* ------------------------------------------------------------------ the set: controls */
let volumeCtl = null, tunerCtl = null;
volumeCtl = slider($("#volume"), {
  value: channelVolume(state.channel), step: 5,
  text: (v) => (isIOS && !radio.nodes ? T().volumeIos : `${Math.round(v)}%`),
  render: (v) => {
    $("#volFill").style.width = `${v}%`;
    $("#volThumb").style.left = `${v}%`;
    const ro = $("#volReadout");
    if (ro) ro.textContent = `${Math.round(v)}%`;
  },
  onInput: (v) => {
    markEngaged();
    save(`volume:${state.channel}`, Math.round(v));
    applyChannelVolume(v);
  },
});

const tunerPos = (ch) => (ch === "kids" ? 90 : ch === "radio" ? 65 : ch === "tv1948" ? 38 : 12);
tunerCtl = slider($("#tuner"), {
  value: tunerPos(state.channel), detents: [12, 38, 65, 90], step: 26,
  text: (v) => (v <= 22 ? T().tv : v >= 80 ? T().kids : v >= 55 ? T().radio : v >= 30 && v <= 48 ? T().tv1948 : T().tunerBetween),
  render: (v) => {
    const d = $("#tunerDial");
    if (d) d.style.transform = `rotate(${(50 - v) * 2.4}deg)`;
    $("#tuner").dataset.station = v <= 22 ? "tv" : v >= 80 ? "kids" : v >= 55 ? "radio" : v >= 30 && v <= 48 ? "tv1948" : "";
    radio.setDetune(Math.min(Math.abs(v - 12), Math.abs(v - 38), Math.abs(v - 65), Math.abs(v - 90)) / 22);
  },
  onInput: (v) => {
    if (v === 12) setChannel("tv");
    else if (v === 38) setChannel("tv1948");
    else if (v === 65) setChannel("radio");
    else if (v === 90) setChannel("kids");
  },
});

function syncDspCapabilities() {
  const audioCh = isAudioChannel() || (state.channel === "tv" && state.projector);
  const canDsp = !(!radio.mayGraph());
  const tvTone = state.channel === "tv1948" && Boolean(tvHls.amM3u8);
  const showLamp = audioCh || tvTone;
  const showAm = tvTone || (state.channel === "radio" && Boolean(radio.urls.am));
  const showBg = (audioCh || state.channel === "tv1948") && canDsp;

  const lampEl = $("#lamp");
  if (lampEl) {
    lampEl.hidden = !showLamp;
    for (const b of lampEl.querySelectorAll('[data-v="am"], [data-v="warm"]')) {
      b.hidden = b.dataset.v === "am" ? !showAm : tvTone;
      if (b.hidden) b.setAttribute("aria-disabled", "true");
      else b.removeAttribute("aria-disabled");
    }
    syncToneControl();
  }

  const bgEl = $("#bgEq");
  if (bgEl) {
    bgEl.hidden = !showBg;
    for (const b of bgEl.querySelectorAll("[role=radio]")) {
      b.removeAttribute("aria-disabled");
      b.removeAttribute("title");
    }
  }
  if (!canDsp && radio.bgMode !== "off") {
    radio.bgMode = "off";
    tvHls.setBgMode("off");
    bgCtl?.set("off");
  }
}

function toneModes() {
  if (state.channel === "tv1948" && tvHls.amM3u8) return ["clean", "am"];
  if (state.channel === "radio" && radio.urls.am) return ["clean", "warm", "am"];
  return ["clean", "warm"];
}

function selectedTone() {
  return state.channel === "tv1948" ? (tvHls.am ? "am" : "clean") : radio.lamp;
}

function syncToneControl() {
  const tone = selectedTone();
  const hadToneFocus = document.activeElement?.closest("#lamp");
  if (lampCtl.get() !== tone) {
    lampCtl.set(tone);
    if (hadToneFocus) $("#lamp [aria-checked='true']")?.focus();
  }
  const fallback = state.channel === "tv1948" ? tvHls.amFallback : state.channel === "radio" && radio.amFallback;
  const pending = state.channel === "radio" && radio.standby?.url === radio.urls.am && Boolean(radio.urls.am);
  const message = pending ? (lang === "ru" ? "Подключаем AM. Текущий звук продолжается." : "Connecting AM. Current audio continues.")
    : fallback ? (lang === "ru" ? "AM недоступен. Включён чистый звук." : "AM unavailable. Playing Clean.") : "";
  if ($("#amFallback").textContent !== message) $("#amFallback").textContent = message;
}

function setTone(v) {
  if (!toneModes().includes(v)) return;
  markEngaged();
  if (state.channel === "tv1948" && tvHls.amM3u8) {
    if (v !== "warm") tvHls.setAm(v === "am");
  } else {
    const prev = radio.lamp;
    if (radio.setLamp(v) && v !== "am") {
      save("lamp", v);
      noteFilterChange("lamp", prev, v);
    }
    renderCaption();
    rearPanel?.refresh();
    if (state.shown?.kind === "radio") showCard("radio");
    syncMetersState();
  }
  syncToneControl();
  renderTvCtl();
}

const lampCtl = radiogroup($("#lamp"), { value: selectedTone(), onChange: setTone });

const bgCtl = radiogroup($("#bgEq"), {
  value: radio.bgMode,
  onChange: (v) => {
    const prev = radio.bgMode;
    if (!radio.setBgMode(v)) { bgCtl.set(radio.bgMode); syncDspCapabilities(); return; }
    tvHls.setBgMode(v);
    markEngaged();
    save("bg", v);
    noteFilterChange("bg", prev, v);
    renderOnair();
    renderTvCtl();
    syncMetersState();
  },
});

const channelCtl = radiogroup($("#channel"), { value: state.channel, onChange: (v) => setChannel(v) });
$("#airplay").addEventListener("click", () => radio.showAirPlay());

/* ------------------------------------------------------------------ screen cards & WebGL CRT video */
let film = null;
function clearScreenFx() { meters.unmountScreen(); film?.destroy(); film = null; }

function powerOn() {
  if (screenCard.classList.contains("is-power")) {
    screenCard.classList.remove("is-power");
    requestAnimationFrame(() => requestAnimationFrame(() => screenCard.classList.add("is-power")));
  } else screenCard.classList.add("is-power");
  clearTimeout(powerOn.t);
  powerOn.t = setTimeout(() => screenCard.classList.remove("is-power"), 650);
}

function projectorText(data) {
  const t = T();
  const playing = radio.busy;
  return {
    label: playing ? t.projectorLabel : t.projectorNoRadio,
    note: [data.reason === "gone" ? t.projGone : t.projBlocked, data.skip ? t.projSkip : data.until ? t.projNext(hhmm(data.until)) : "", playing || data.skip ? "" : t.projStatic].filter(Boolean).join(". "),
    action: !playing && !data.skip && state.mode === "live" && radio.urls.clean ? t.projRadioBtn : "",
  };
}

function radioCardCopy() {
  const t = T(), m = radioMeta();
  const isKids = state.channel === "kids";
  const fallbackTitle = isKids ? t.kidsFull : t.radio;
  const subParts = isKids
    ? [m.artist || m.book, programName(radio.program || kidsProgramNow())]
    : [m.artist, m.cardBook ?? m.book];
  return { title: m.rec || fallbackTitle, sub: subParts.filter(Boolean).join(" · ") };
}

function refreshRadioCard() {
  if (state.shown?.kind !== "radio") return;
  const title = $(".radiocard__title", screenCard), sub = $(".radiocard__sub", screenCard);
  if (!title || !sub) return;
  const copy = radioCardCopy();
  if (title.textContent !== copy.title) title.textContent = copy.title;
  if (sub.textContent !== copy.sub) sub.textContent = copy.sub;
  sub.hidden = !copy.sub;
}

function showCard(kind, data = {}) {
  const was = set.dataset.screen;
  if (set.dataset.ident) stopIdentVideo();
  state.shown = { kind, data };
  const t = T(), skin = html.dataset.skin;
  clearScreenFx();
  let h = "";
  if (kind === "ident") {
    h = state.channel === "kids"
      ? card.ident(t.kidsFull, t.kidsSting, `${t.stingSub} · ${programName(data.p || radio.program || kidsProgramNow())}`)
      : card.ident(t.identTag, t.stings[(data.seed || 0) % t.stings.length], `${t.stingSub} · ${programName(data.p || state.air?.block[2])}`);
  }
  else if (kind === "lost") h = card.bookOnly({ label: t.bookOnly, text: sceneText(data.s).scene, music: sceneText(data.s).music, book: bookLine(data.s) });
  else if (kind === "projector") {
    const s = data.s, x = s ? sceneText(s) : null;
    h = card.projector({ chapter: x?.chapter || (s ? author(s) : ""), text: x ? x.scene : "", music: s ? musicParts(s).title : "", ...projectorText(data) });
  } else if (kind === "radio") {
    const isKids = state.channel === "kids";
    const cardTag = isKids ? t.kidsCardTag(t["lamp_" + radio.lamp]) : t.radioCardTag(t["lamp_" + radio.lamp]);
    h = skin === "ap1926" ? card.baird(t.bairdLabel)
      : card.radioCard({ tag: cardTag, ...radioCardCopy(), tube: skin === "tr1948" });
  } else if (kind === "nosignal") h = card.noSignal(t.noSignal, data.sub || t.retryIn(data.wait || 10));
  else if (kind === "warmup") h = card.warmup(t.warmup);
  screenCard.innerHTML = h;
  set.dataset.screen = kind === "standby" ? "off" : "card";
  if (kind === "standby") {
    if (state.channel === "kids") {
      screenCard.innerHTML = card.ident(t.kidsFull, t.kidsSting, `${t.stingSub} · ${programName(radio.program || kidsProgramNow())}`);
    } else if (state.channel === "tv1948") {
      screenCard.innerHTML = card.ident(t.identTag, t.tv1948Note, `${t.stingSub} · ${t.tv1948}`);
    } else {
      const stProg = (state.channel === "radio" && radio.program) || state.air?.block?.[2];
      screenCard.innerHTML = card.ident(t.identTag, t.stings[0], `${t.stingSub}${stProg ? ` · ${programName(stProg)}` : ""}`);
    }
  }
  if (kind === "projector") film = attachFilm($(".projector", screenCard));
  if (kind === "radio") {
    if (skin === "ap1926") meters.mountScreen($(".baird30", screenCard), "baird");
    else if (skin === "tr1948") meters.mountScreen($(".radiocard", screenCard), "kinescope");
  }
  if (was === "off" && kind !== "standby") powerOn();
  syncMetersState();
}

function showVideo() {
  if (set.dataset.ident) stopIdentVideo();
  clearScreenFx();
  state.shown = null;
  screenCard.innerHTML = "";
  set.dataset.screen = "video";
  syncMetersState();
}

screenCard.addEventListener("click", (e) => { if (e.target.closest("[data-pj-radio]")) radio.play(); });

function tv1948Meta(n = tvHls.now) {
  if (!n || typeof n !== "object") {
    return { title: "", musicTitle: "", composer: "", performer: "", licence: "", licenceUrl: "", sourceUrl: "" };
  }
  const exactT17 = n.id === "t17-beethoven-dansegalskab-1917" && n.music_id === "c205d726561";
  let title = String(n.title || "").trim();
  let musicTitle = String(n.music_title || "").trim();
  if (n.id === "t11-brahms-trio-livligdrom-1916" && n.music_id === "c9b4ca40b6a") {
    title = "En livlig drøm (1916)";
    musicTitle = lang === "ru" ? "Трио для кларнета ля минор, соч. 114: III. Andantino grazioso"
      : "Clarinet Trio in A Minor, Op. 114: III. Andantino grazioso";
  } else if (exactT17) {
    title = "Dansegalskab (1917)";
    musicTitle = lang === "ru" ? "Струнный квартет № 6 си-бемоль мажор, соч. 18 № 6: III. Скерцо. Аллегро"
      : "String Quartet No. 6 in B-flat Major, Op. 18 No. 6: III. Scherzo. Allegro";
  }
  const composer = String(n.composer || n.music_composer || "").trim();
  const performer = exactT17 ? "Musopen String Quartet" : String(n.music_performer || n.performer || "").trim();
  const licence = String(n.music_licence || n.licence || "").trim();
  const licenceUrl = safeUrl(n.music_licence_url || n.licence_url);
  const sourceUrl = safeUrl(n.music_source_url || n.music_page || n.source_url);
  return { title, musicTitle, composer, performer, licence, licenceUrl, sourceUrl, exactT17 };
}

function tv1948FilmCredit(meta, className) {
  if (!meta.exactT17) return "";
  const credit = lang === "ru"
    ? "Режиссёр и сценарист — Lau Lauritzen Sr. · оператор — Hugo J. Fischer · Nordisk Films Kompagni"
    : "Direction and screenplay by Lau Lauritzen Sr. · Cinematography by Hugo J. Fischer · Nordisk Films Kompagni";
  const source = lang === "ru"
    ? "Датский институт кино через Wikimedia Commons"
    : "Danish Film Institute via Wikimedia Commons";
  const layout = className === "tv-rail__scene" ? ' style="-webkit-line-clamp: unset; line-clamp: unset"' : "";
  return `<p class="${className}"${layout} data-t17-film-credit>${esc(credit)} · <a href="https://commons.wikimedia.org/wiki/File:Dansegalskab_(1917).webm" target="_blank" rel="noopener noreferrer">${esc(source)}</a></p>`;
}

/* ------------------------------------------------------------------ on-air card, why, next, dial, caption */
function transportPhase() {
  if (state.tuneRequest) return "connecting";
  if (state.mode === "queue") return "queued";
  if (state.paused) return "paused";
  if (state.mode !== "live") return "stopped";
  const source = isAudioChannel() ? radio : state.channel === "tv1948" ? tvHls : null;
  if (!source || source.state === "playing") return "playing";
  return source.state === "off" ? "error" : "connecting";
}

function transportView(t) {
  const phase = transportPhase();
  switch (phase) {
    case "playing": return { action: t.pause, status: t.live, iconName: "pause", tone: "ghost", stamp: " stamp--live" };
    case "connecting": return { action: t.cancelConnection, status: t.tuning, iconName: "pause", tone: "ghost", stamp: "" };
    case "error": return { action: t.retry, status: t.noSignal, iconName: "play", tone: "primary", stamp: "" };
    case "paused": return { action: t.backLive, status: t.paused, iconName: "live", tone: "primary", stamp: " stamp--paused" };
    case "queued": return { action: t.backLive, status: t.now, iconName: "live", tone: "primary", stamp: "" };
    default: return { action: t.tuneIn, status: t.now, iconName: "play", tone: "primary", stamp: "" };
  }
}

function tuneUnavailable() {
  return state.channel === "tv" && !state.air && state.mode !== "queue";
}

function renderOnair() {
  const a = state.air, t = T();
  syncDspCapabilities();
  const transport = transportView(t);
  const stamp = $("#stamp");
  stamp.className = "stamp" + transport.stamp;
  stamp.textContent = transport.status;
  if (state.channel === "kids") {
    $("#onairEyebrow").textContent = `${t.onairNow} · 0+`;
    $("#h-onair").textContent = programName(radio.program || kidsProgramNow());
  } else if (state.channel === "tv1948") {
    $("#onairEyebrow").textContent = `${t.onairNow} · 1948`;
    $("#h-onair").textContent = t.tv1948;
  } else {
    const activeProg = (state.channel === "radio" && radio.program) || a?.block?.[2] || "";
    $("#onairEyebrow").textContent = a ? `${t.onairNow} · ${hhmm(a.block[0])}–${hhmm(a.block[1])}` : t.onairNow;
    $("#h-onair").textContent = activeProg ? programName(activeProg) : state.index ? "—" : t.onairNow;
  }

  const btn = $("#tuneBtn");
  btn.className = `btn btn--${transport.tone} btn--xl`;
  btn.innerHTML = `${icon(transport.iconName)}${esc(transport.action)}`;
  btn.setAttribute("aria-label", transport.action);
  btn.disabled = tuneUnavailable();

  const hint = $("#onairHint");
  if (DEMO === "crtvideo" && state.channel === "tv") {
    hint.hidden = false;
    hint.textContent = t.crtVideoBadge;
  } else {
    hint.hidden = true;
    hint.textContent = "";
  }

  const now = $("#onairNow");
  if (state.channel === "tv1948") {
    const tm = tv1948Meta();
    const musicLabel = tm.composer && tm.musicTitle
      ? `${tm.composer} — ${tm.musicTitle}`
      : (tm.musicTitle || tm.composer);
    const creditParts = [musicLabel, tm.performer].filter(Boolean);
    const lic = tm.licence
      ? (tm.licenceUrl ? `<a class="licence-badge" href="${esc(tm.licenceUrl)}" target="_blank" rel="noopener noreferrer">${esc(tm.licence)}</a>` : `<span class="licence-badge">${esc(tm.licence)}</span>`)
      : "";
    const hasMusicCredit = Boolean(creditParts.length || lic || tm.sourceUrl);
    const musicHtml = `${creditParts.length ? `<p class="performer">${esc(t.tv1948MusicPrefix)}: ${esc(creditParts.join(" · "))}</p>` : ""}`
      + `${lic || tm.sourceUrl ? `<p class="licence">${lic}${lic ? " " : ""}${tm.sourceUrl ? `<a href="${esc(tm.sourceUrl)}" target="_blank" rel="noopener noreferrer">${esc(t.source)}</a> · ` : ""}<a href="#credits">${esc(t.credits)}</a></p>` : ""}`;
    now.innerHTML = `<p class="kicker">${esc(t.playingTv1948)}</p>` + (tm.title || hasMusicCredit
      ? `${tm.title ? `<p class="onair__music">${esc(tm.title)}</p>` : ""}${musicHtml}${tv1948FilmCredit(tm, "scene__book")}<p class="scene__book">${esc(t.tv1948Note)}</p>`
      : `<p class="onair__hint">${esc(tvHls.state === "off" ? t.tv1948Off : t.tv1948Idle)}</p><p class="scene__book">${esc(t.tv1948Note)}</p>`);
  } else if (state.channel === "kids") {
    const m = radioMeta();
    const prog = radio.program ? programName(radio.program) : "";
    const lic = m.licence ? (m.licenceUrl ? `<a class="licence-badge" href="${esc(m.licenceUrl)}" rel="noopener">${esc(m.licence)}</a>` : `<span class="licence-badge">${esc(m.licence)}</span>`) : "";
    now.innerHTML = `<p class="kicker">${esc(t.playingKids)}${prog ? ` · ${esc(prog)}` : ""}</p>` + (m.rec
      ? `<p class="onair__music">${esc(m.rec)}</p>${m.artist || m.book ? `<p class="performer">${esc(m.artist || m.book)}</p>` : ""}
         ${lic || m.page ? `<p class="licence">${lic} ${m.page ? `<a href="${esc(m.page)}" rel="noopener">${esc(t.source)}</a> · ` : ""}<a href="#credits">${esc(t.credits)}</a></p>` : ""}
         <p class="scene__book">${esc(t.kidsNote)}</p>`
      : `<p class="onair__hint">${esc(radio.state === "off" ? t.kidsOff : t.kidsIdle)}</p><p class="scene__book">${esc(t.kidsNote)}</p>`);
  } else if (state.channel === "radio") {
    const m = radioMeta();
    const lic = m.licence ? (m.licenceUrl ? `<a class="licence-badge" href="${esc(m.licenceUrl)}" rel="noopener">${esc(m.licence)}</a>` : `<span class="licence-badge">${esc(m.licence)}</span>`) : "";
    now.innerHTML = `<p class="kicker">${esc(t.playingRadio)}</p>` + (m.rec
      ? `<p class="onair__music">${esc(m.rec)}</p>${m.artist ? `<p class="performer">${esc(m.artist)}</p>` : ""}
         <p class="licence">${lic} ${m.page ? `<a href="${esc(m.page)}" rel="noopener">${esc(t.source)}</a> · ` : ""}<a href="#credits">${esc(t.credits)}</a></p>
         ${m.book ? `<p class="scene__book">${esc(m.book)}${m.year ? ` · ${esc(m.year)}` : m.label ? ` · ${esc(m.label)}` : ""}</p>${radioGradeChip(m.radioGrade)}` : ""}`
      : `<p class="onair__hint">${esc(radio.state === "off" ? t.radioOff : t.radioIdle)}</p>`);
  } else if (state.mode === "queue" && state.queue[state.qpos]) {
    const s = state.queue[state.qpos].scene, mp = musicParts(s);
    now.innerHTML = `<p class="kicker">${esc(t.playingTv)} · ${esc(t.queueOf(state.qpos + 1, state.queue.length))}</p><p class="onair__music">${esc(mp.title)}${ruTag(s)}</p>${mp.performer ? `<p class="performer">${esc(mp.performer)}</p>` : ""}<p class="scene__book">${esc(bookLine(s))}</p>${grade(s)}`;
  } else if (a?.s) {
    const s = a.s, mp = musicParts(s);
    const lost = a.show.k === "lost";
    now.innerHTML = `<p class="kicker">${esc(a.it.k === "jingle" ? t.jingle + " · " + t.upNext.toLowerCase() : t.playingTv)}</p>
      <p class="onair__music">${esc(mp.title)}${ruTag(s)}</p>${mp.performer ? `<p class="performer">${esc(mp.performer)}</p>` : ""}
      ${lost ? `<p class="onair__hint">${esc(t.bookOnly)}</p>` : ""}<p class="scene__book">${esc(bookLine(s))}</p>${grade(s)}`;
  } else if (a) {
    now.innerHTML = `<p class="kicker">${esc(t.jingle)}</p><p class="onair__hint">${esc(t.stingSub)}</p>`;
  } else {
    now.innerHTML = `<p class="onair__hint">${esc(state.index ? t.scheduleGone : t.netError)}</p>`;
  }
}

function whyBodyHtml({ includeLinks = true } = {}) {
  const t = T();
  if (state.channel === "kids") {
    const activeP = radio.program || kidsProgramNow();
    const rm = radioMeta();
    const trackLine = [rm.rec, rm.artist, rm.licence].filter(Boolean).join(" · ");
    return `<p class="scene__book">${esc(t.kidsFull)} · ${esc(programName(activeP))}</p>
      <p class="why__note">${esc(t["kidsDaypartDesc_" + activeP] || "")}</p>
      ${trackLine ? `<p class="scene__chapter">${esc(trackLine)}</p>` : ""}
      <p class="why__note">${esc(t.kidsNote)}</p>`;
  }
  if (state.channel === "tv1948") {
    const tm = tv1948Meta();
    const facts = [];
    if (tm.musicTitle) {
      facts.push(`<div class="why__fact"><dt>${esc(t.whyFactMusic)}</dt><dd>${esc(tm.musicTitle)}</dd></div>`);
    }
    if (tm.composer) {
      facts.push(`<div class="why__fact"><dt>${esc(t.whyFactComposer)}</dt><dd>${esc(tm.composer)}</dd></div>`);
    }
    if (tm.performer) {
      facts.push(`<div class="why__fact"><dt>${esc(t.artistL)}</dt><dd>${esc(tm.performer)}</dd></div>`);
    }
    if (tm.licence) {
      const licVal = includeLinks
        ? `${tm.licenceUrl ? `<a class="licence-badge" href="${esc(tm.licenceUrl)}" target="_blank" rel="noopener noreferrer">${esc(tm.licence)}</a>` : `<span class="licence-badge">${esc(tm.licence)}</span>`} · <a href="#credits">${esc(t.credits)}</a>`
        : esc(tm.licence);
      facts.push(`<div class="why__fact"><dt>${esc(t.licence)}</dt><dd>${licVal}</dd></div>`);
    }
    return `<p class="scene__book">${esc(t.tv1948)}</p>
      ${tm.title ? `<p class="scene__chapter">${esc(tm.title)}</p>` : ""}
      <p class="why__note">${esc(t.whyTv1948Note)}</p>${facts.length ? `<dl class="why__facts">${facts.join("")}</dl>` : ""}`;
  }
  const rm = state.channel === "radio" ? radioMeta() : null;
  const s = rm ? rm.scene : state.mode === "queue" ? state.queue[state.qpos]?.scene : state.air?.s;
  if (rm && s) {
    // radio layer 1: book link + truthful grade only; no scene synopsis (it is not a verbatim quote)
    const x = sceneText(s);
    const linksHtml = includeLinks
      ? renderSceneLinksHtml(s, { lang, scope: radio.scope || "world", pdMeta: state.pdMeta, localizeAuthor, localizeBook, t, bookOnly: true })
      : "";
    return `<p class="scene__book">${esc(bookLine(s))}</p>${x.chapter ? `<p class="scene__chapter">${esc(x.chapter)}</p>` : ""}
      ${radioGradeChip(rm.radioGrade)}${linksHtml}`;
  }
  if (s) {
    const x = sceneText(s);
    const qTag = lang === "en" && !x.sceneTranslated ? `<span class="lang-tag" lang="en">RU</span>` : "";
    const glossHtml = includeLinks ? renderSceneGlossaryHtml(sceneGlossaryKeys(s, null, localizeAuthor), t) : "";
    const linksHtml = includeLinks
      ? renderSceneLinksHtml(s, {
          lang,
          scope: radio.scope || "world",
          pdMeta: state.pdMeta,
          localizeAuthor,
          localizeBook,
          t,
        })
      : "";
    return `<p class="scene__book">${esc(bookLine(s))}</p>${x.chapter ? `<p class="scene__chapter">${esc(x.chapter)}</p>` : ""}
      <blockquote class="scene__quote" lang="${x.sceneTranslated ? lang : "ru"}">${esc(x.scene)}${qTag}</blockquote>${grade(s)}
      <p class="why__note">${esc(t.whyNote[s.grade] || "")}</p>${glossHtml}${linksHtml}`;
  }
  if (rm) {
    if (!rm.rec) return `<p class="why__note">${esc(t.whyRadioIdle)}</p>`;
    const progKey = rm.program || state.air?.block?.[2] || "";
    const progTitle = progKey ? programName(progKey) : "";
    const tag = rm.isPressing ? t.whyPressingTag : t.whyArchiveTag;
    const kicker = [progTitle, tag].filter(Boolean).join(" · ");
    const note = rm.isPressing ? t.whyRadioPressing(progTitle) : t.whyRadioArchive(progTitle);
    const facts = [];
    if (rm.composer) {
      facts.push(`<div class="why__fact"><dt>${esc(t.whyFactComposer)}</dt><dd>${esc(rm.composer)}</dd></div>`);
    }
    const pressingLine = [rm.label, rm.catalogNo, rm.matrix ? `mx ${rm.matrix}` : "", rm.year].filter(Boolean).join(" · ");
    if (pressingLine) {
      facts.push(`<div class="why__fact"><dt>${esc(t.whyFactPressing)}</dt><dd>${esc(pressingLine)}</dd></div>`);
    }
    if (rm.source || rm.page) {
      const srcVal = includeLinks
        ? `${rm.page ? `<a href="${esc(rm.page)}" target="_blank" rel="noopener noreferrer">${esc(rm.source || t.source)}</a>` : esc(rm.source)} · <a href="#credits">${esc(t.credits)}</a>`
        : esc(rm.source || t.source);
      facts.push(`<div class="why__fact"><dt>${esc(t.whyFactSource)}</dt><dd>${srcVal}</dd></div>`);
    }
    return `<p class="scene__book">${esc(kicker)}</p>${rm.book ? `<p class="scene__chapter">${esc(rm.book)}</p>` : ""}
      <p class="why__note">${esc(note)}</p>${facts.length ? `<dl class="why__facts">${facts.join("")}</dl>` : ""}`;
  }
  return "";
}

function renderWhy() {
  const el = $("#why"), t = T();
  const body = whyBodyHtml({ includeLinks: true });
  el.innerHTML = body ? `<h3 class="section-title" id="h-why">${esc(t.why)}</h3>${body}` : "";
  const dialogBody = $(".tv-dialog__body");
  if (dialogBody) dialogBody.innerHTML = whyDialogBody();
}

function renderBernsteinProofHtml(t) {
  const recScope = state.channel === "kids" ? "kids" : (state.channel === "radio" && radio.scope === "world" ? "world" : "eu");
  const rec = resolveBroadcastReceiptLinks(state.receiptDoc, recScope);
  const rawHtml = rec.ok && rec.verifyUrl && rec.receiptUrl
    ? `<span aria-hidden="true">·</span><a class="proof__receipt-raw" href="${esc(rec.receiptUrl)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(t.rawReceiptAria)}">JSON</a>`
    : "";
  const receiptHtml = state.hasReceipt && rec.ok
    ? `<span aria-hidden="true">·</span><a class="proof__receipt" href="${esc(rec.href)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(t.verifyReceiptAria)}">${esc(t.verifyReceipt)}</a>${rawHtml}`
    : "";
  return `<span class="proof__bern"><a class="bern-badge" href="https://bernstein.run" target="_blank" rel="noopener noreferrer" aria-label="${esc(t.runsOnBernstein)}">${card.bernsteinBadge()}</a>${receiptHtml}</span>`;
}

async function renderNext() {
  const t = T(), el = $("#next"), proof = $("#proof");
  if (state.channel === "kids") {
    el.hidden = false;
    const activeP = radio.program || kidsProgramNow();
    el.innerHTML = `<h3 class="section-title" id="h-next">${esc(t.kidsScheduleTitle)}</h3><ol class="next__list">${KIDS_DAYPARTS.map((d) => `<li class="next__item${d.p === activeP ? " next__item--active" : ""}"><span class="next__time">${esc(d.time)}</span>
      <div><div class="next__music">${esc(programName(d.p))}</div>
      <div class="next__book">${esc(t["kidsDaypartDesc_" + d.p])}</div></div></li>`).join("")}</ol>`;
    proof.innerHTML = `${esc(t.kidsProof)}${radio.hash ? ` · <code>#${esc(radio.hash.slice(0, 12))}</code>` : ""}`;
    return;
  }
  if (state.channel === "tv1948") {
    el.hidden = true;
    el.innerHTML = "";
    proof.innerHTML = `${esc(t.tv1948Proof)}<br>${renderBernsteinProofHtml(t)}`;
    return;
  }
  if (state.channel === "radio") {
    const blocks = state.index ? await upcomingBlocks(nowS(), 5) : [];
    if (state.channel !== "radio") return;
    el.hidden = !blocks.length;
    el.innerHTML = blocks.length
      ? `<h3 class="section-title" id="h-next">${esc(t.radioScheduleTitle)}</h3><ol class="next__list">${blocks.map((b, i) => `<li class="next__item${i === 0 ? " next__item--active" : ""}"><span class="next__time">${hhmm(b[0])}</span>
        <div><div class="next__music">${esc(programName(b[2]))}</div>
        <div class="next__book">${esc(t.progDesc?.[b[2]] || "")}</div></div></li>`).join("")}</ol>`
      : "";
    proof.innerHTML = `${esc(t.aiLabel)}<br>${renderBernsteinProofHtml(t)}`;
    return;
  }
  const list = state.index ? await upcoming(nowS(), 5) : [];
  if (state.channel !== "tv") return;
  el.hidden = false;
  el.innerHTML = `<h3 class="section-title" id="h-next">${esc(t.upNext)}</h3><ol class="next__list">${list.map((it) => {
    const s = state.sceneById.get(it.s);
    if (!s) return "";
    const mp = musicParts(s);
    return `<li class="next__item${it.k === "lost" ? " next__item--lost" : ""}"><span class="next__time">${hhmm(it.t)}</span>
      <div><div class="next__music">${esc(mp.title)}${mp.performer ? ` — ${esc(mp.performer)}` : ""}${mp.note ? `<span class="music-note">${esc(mp.note)}</span>` : ""}</div>
      <div class="next__book">${esc(bookLine(s))}${it.k === "lost" ? ` · ${esc(t.lostShort)}` : ""}</div></div>${grade(s)}</li>`;
  }).join("")}</ol>`;
  const day = state.air?.day;
  const howHtml = config.sourceRepo && state.channel !== "kids"
    ? `<a href="${esc(config.sourceRepo)}" target="_blank" rel="noopener noreferrer">${esc(t.proofHow)}</a>`
    : esc(t.proofHow);
  proof.innerHTML = (day ? `${esc(t.proof)} #${esc(day.head.slice(0, 12))} · ${howHtml}: <code>python3 -I rotator/rotator.py verify</code><br>` : "")
    + `${esc(t.aiLabel)}<br>${renderBernsteinProofHtml(t)}`;
}

async function renderDial() {
  const el = $("#dial"), t = T();
  if (state.channel === "kids") {
    const activeP = radio.program || kidsProgramNow();
    const activeMark = KIDS_DAYPARTS.find((d) => d.p === activeP) || KIDS_DAYPARTS[1];
    el.setAttribute("aria-label", `${t.kidsFull}, ${programName(activeP)}`);
    el.innerHTML = KIDS_DAYPARTS.map((m, i) => `<span class="dial__mark${i % 2 ? " dial__mark--low" : ""}${m.p === activeP ? " dial__mark--now" : ""}" style="left:${m.pos}%"><i>${esc(programName(m.p))}</i><b>${esc(m.time)}</b></span>`).join("")
      + `<span class="dial__ptr" style="left:${activeMark.pos}%"></span>`;
    return;
  }
  if (state.channel === "tv1948") {
    el.setAttribute("aria-label", `${t.tv1948}, 24/7`);
    el.innerHTML = `<span class="dial__mark dial__mark--now" style="left:80%"><i>${esc(t.tv1948)}</i><b>24/7</b></span><span class="dial__ptr" style="left:80%"></span>`;
    return;
  }
  const a = state.air;
  if (!a) { el.innerHTML = ""; return; }
  const span = 16 * 3600, start = nowS() - span * 0.8;
  const marks = [];
  const day = a.day;
  let lastP = null;
  for (let i = 0; i < day.items.length; i++) {
    const it = day.items[i];
    if (it.p === lastP) continue;
    lastP = it.p;
    const pos = ((it.t - start) / span) * 100;
    if (pos < 10 || pos > 90) continue;
    marks.push({ pos, p: it.p, t: it.t });
  }
  el.setAttribute("aria-label", `${programName(a.block[2])}, ${hhmm(a.block[0])}–${hhmm(a.block[1])}`);
  el.innerHTML = marks.map((m, i) => `<span class="dial__mark${i % 2 ? " dial__mark--low" : ""}${m.p === a.block[2] && m.t === a.block[0] ? " dial__mark--now" : ""}" style="left:${m.pos.toFixed(1)}%"><i>${esc(programName(m.p))}</i><b>${hhmm(m.t)}</b></span>`).join("")
    + `<span class="dial__ptr" style="left:80%"></span>`;
}

function renderCaption() {
  const t = T(), el = $("#setTrack"), m = radioMeta();
  const sw = radio.switching ? ` · <span class="muted">${esc(t.lampSwitching)}</span>` : "";
  if (state.channel === "tv1948") {
    const tm = tv1948Meta();
    const musicNote = tm.musicTitle ? ` · ${esc(tm.musicTitle)}${tm.licence ? ` (${esc(tm.licence)})` : ""}` : "";
    el.innerHTML = tm.title ? `<b>${esc(t.tv1948)}:</b> ${esc(tm.title)}${musicNote}` : esc(tvHls.state === "off" ? t.tv1948Off : t.tv1948Idle);
  } else if (state.channel === "kids") {
    el.innerHTML = (m.rec ? `<b>${esc(t.kidsFull)}:</b> ${esc(m.rec)}${m.artist || m.book ? ` — ${esc(m.artist || m.book)}` : ""}` : esc(radio.state === "off" ? t.kidsOff : t.kidsIdle)) + sw;
  } else if (state.channel === "radio") {
    el.innerHTML = (m.rec ? `<b>${esc(t.radio)}:</b> ${esc(m.rec)}${m.artist ? ` — ${esc(m.artist)}` : ""}${m.licence ? ` · ${esc(m.licence)}` : ""}` : esc(radio.state === "off" ? t.radioOff : t.radioIdle)) + sw;
  } else {
    el.innerHTML = m.rec ? `<b>${esc(t.radioNow)}:</b> ${esc(m.rec)}${m.licence ? ` · ${esc(m.licence)}` : ""}` : `<span class="muted">${esc(t.metersIdle)}</span>`;
  }
  const ap = $("#airplay");
  ap.hidden = !(canAirPlay && (radio.airplay.available || DEMO));
  ap.innerHTML = `${icon("cast")}${esc(t.airplay)}`;
  ap.setAttribute("aria-label", radio.airplay.active ? t.airplayOn : t.airplayAria);
  ap.setAttribute("aria-pressed", String(radio.airplay.active));
  syncDspCapabilities();
  rearPanel?.refresh();
}

function renderAir() {
  refreshRadioCard();
  renderOnair();
  renderWhy();
  renderNext();
  renderDial();
  renderCaption();
  renderTvRail();
  renderTvCtl();
  updateWake();
}

async function updateWake() {
  const want = state.tv && !document.hidden && "wakeLock" in navigator && ((state.mode === "live" && !state.paused) || state.mode === "queue");
  if (want && !wake) {
    try { wake = await navigator.wakeLock.request("screen"); wake.addEventListener("release", () => { wake = null; }); } catch { wake = null; }
  } else if (!want && wake) { const w = wake; wake = null; w.release?.().catch(() => {}); }
}
document.addEventListener("visibilitychange", () => {
  updateWake();
  if (document.hidden && telSession.listenStartMs) flushListenDwell();
  else if (!document.hidden && ((state.mode === "live" && !state.paused) || state.mode === "queue") && !telSession.listenStartMs) {
    startListenTelemetry(state.channel);
  }
});

/* ------------------------------------------------------------------ sounds: static, stings & KVN-49 video idents */
let ac = null;
const audioCtx = () => (ac ||= new (window.AudioContext || window.webkitAudioContext)());
let staticNode = null, jingleEl = null, identVideoEl = null, identCreditEl = null, identsPromise = null;
let identSeq = 0, liveSeq = 0;
const scheduledIdentsPath = "data/idents-g05-4baf33bc9425.json";

function loadIdentsManifest() {
  if (!identsPromise) {
    identsPromise = getJSON(scheduledIdentsPath)
      .then((manifest) => {
        if (!Array.isArray(manifest?.spots) || manifest.spots.length === 0 ||
            manifest.spots.length !== manifest.count ||
            !manifest.spots.every((spot) => typeof spot?.video?.ru === "string" && spot.video.ru)) {
          throw new Error("Invalid scheduled ident manifest");
        }
        return manifest;
      })
      .catch(() => getJSON("data/idents.json"))
      .catch(() => null);
  }
  return identsPromise;
}

async function scheduledIdentsAreActive() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 600);
  try {
    // The station service worker only stores complete 200 responses. A
    // cached full index therefore cannot keep a withdrawn rotation active.
    const response = await fetch("/index.html", {
      cache: "no-store",
      headers: { Range: "bytes=0-1023" },
      redirect: "error",
      signal: controller.signal,
    });
    const total = Number(/^bytes 0-1023\/(\d+)$/.exec(response.headers.get("Content-Range") || "")?.[1]);
    if (response.status !== 206 || !Number.isSafeInteger(total) || total < 1024) return false;
    const prefix = await response.arrayBuffer();
    return prefix.byteLength === 1024 &&
      new TextDecoder().decode(prefix).includes(`<meta name="patefona-g05" content="${scheduledIdentsPath}">`);
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

function stopIdentVideo() {
  identSeq++;
  delete set.dataset.ident;
  if (!identVideoEl) return;
  const video = identVideoEl;
  video._pfCancelStart?.();
  try { video.pause(); } catch {}
  video.hidden = true;
  identCreditEl.hidden = true;
  if (video._pfScheduled) {
    video.removeAttribute("src");
    video.load();
    video.remove();
    identCreditEl.remove();
    identVideoEl = identCreditEl = null;
  }
}

function ensureIdentVideo() {
  if (identVideoEl) return identVideoEl;
  const host = $(".set__tube");
  if (!host) return null;
  const v = document.createElement("video");
  v.className = "ident-video";
  v.playsInline = true;
  v.preload = "auto";
  v.hidden = true;
  const onDone = () => {
    const activeSeq = v._pfIdentSeq;
    if (v !== identVideoEl || set.dataset.ident !== "on" || activeSeq !== identSeq) return;
    const activeLiveSeq = v._pfLiveSeq;
    stopIdentVideo();
    if (activeLiveSeq === liveSeq && state.mode === "live" && state.channel === "tv" && !state.paused) {
      const seed = Number.parseInt(String(state.air?.it?.h || "0").slice(0, 6), 16) || 0;
      showCard("ident", { seed, p: state.air?.it?.p });
    }
  };
  v.addEventListener("ended", onDone);
  v.addEventListener("error", () => {
    if (v._pfFallbackStart !== v._pfIdentSeq) onDone();
  });
  const credit = document.createElement("p");
  credit.className = "ident-credit";
  credit.hidden = true;
  host.append(v);
  host.after(credit);
  identVideoEl = v;
  identCreditEl = credit;
  return v;
}

function scheduledIdentSpot(manifest, cue) {
  if (!cue || DEMO || Number.isFinite(pinned)) return null;
  const firstPlacement = manifest?.scheduled_spots?.[cue.h];
  if (firstPlacement) return firstPlacement;
  const rotation = manifest?.scheduled_rotation;
  if (!Array.isArray(rotation?.protected_stock_slots) || cue.t < rotation.start_at) return null;
  const eligible = state.air?.day?.items?.find((item) => (
    item.k === "jingle" && item.t >= rotation.start_at && item.d >= rotation.min_slot_s &&
    !rotation.protected_stock_slots.includes(item.h)
  ));
  return eligible?.h === cue.h ? rotation.spot : null;
}

async function startScheduledIdentBefore(video, startBy) {
  let timeout;
  try {
    const started = await new Promise((resolve, reject) => {
      video._pfCancelStart = () => resolve(false);
      const budget = (startBy - nowS()) * 1000;
      if (budget <= 0) return resolve(false);
      timeout = setTimeout(video._pfCancelStart, budget);
      Promise.resolve(video.play()).then(() => resolve(true), reject);
    });
    return started && nowS() < startBy;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
    delete video._pfCancelStart;
  }
}

// Returns "played" | "skipped" | "aborted"
async function playIdentBumper({ seed = 0, off = 0, rem = 10, p = null, cue = null, guardLiveSeq = liveSeq } = {}) {
  const myIdentSeq = ++identSeq;
  if (state.paused || state.mode !== "live" || state.channel !== "tv" || guardLiveSeq !== liveSeq) return "aborted";
  const manifest = await loadIdentsManifest();
  const scheduledSpot = scheduledIdentSpot(manifest, cue);
  const hasRoom = () => cue.t + cue.d - nowS() >= scheduledSpot.duration_s + 1;
  const stillPlaying = () => myIdentSeq === identSeq && guardLiveSeq === liveSeq &&
    !state.paused && state.mode === "live" && state.channel === "tv";
  if (!stillPlaying()) return "aborted";
  const useScheduled = scheduledSpot && hasRoom() && await scheduledIdentsAreActive() && hasRoom();
  if (!stillPlaying()) return "aborted";
  const spots = manifest?.spots;
  const spot = useScheduled ? scheduledSpot : (Array.isArray(spots) && spots[Math.abs(seed) % spots.length]);
  if (useScheduled) {
    off = 0;
    rem = cue.t + cue.d - nowS();
  }
  const playbackLang = lang;
  const src = spot?.video?.[playbackLang] || spot?.video?.ru || "";
  const dur = spot?.duration_by_lang?.[playbackLang] || spot?.duration_s || 10.24;
  const minRem = DEMO === "ident" ? 2.5 : Math.min(9.0, Math.max(6.0, dur - 1.2));
  if (!src || rem < minRem || off >= dur - 1.2) return "skipped";
  const v = ensureIdentVideo();
  if (!v) return "skipped";
  clearScreenFx();
  state.shown = null;
  screenCard.innerHTML = "";
  v._pfIdentSeq = myIdentSeq;
  v._pfLiveSeq = guardLiveSeq;
  v._pfScheduled = !!useScheduled;
  const curVol = volumeCtl.get();
  v.volume = Math.max(0, Math.min(1, curVol / 100));
  v.muted = curVol <= 0;
  if (v.getAttribute("src") !== src) v.src = src;
  if (off > 0.35) {
    const seekTo = Math.min(off, Math.max(0, dur - 1.0));
    if (v.readyState >= 1) {
      try { v.currentTime = seekTo; } catch {}
    } else {
      v.addEventListener("loadedmetadata", () => {
        if (myIdentSeq === identSeq && guardLiveSeq === liveSeq) {
          try { v.currentTime = seekTo; } catch {}
        }
      }, { once: true });
    }
  } else {
    try { v.currentTime = 0; } catch {}
  }
  const showIdent = () => {
    set.dataset.ident = "on";
    set.dataset.screen = "video";
    const disclosure = spot?.disclosure?.[playbackLang] || "";
    identCreditEl.textContent = disclosure;
    identCreditEl.hidden = !disclosure;
    v.hidden = false;
    syncMetersState();
  };
  if (useScheduled) {
    const cueEnd = cue.t + cue.d;
    const started = await startScheduledIdentBefore(v, cueEnd - dur);
    if (!stillPlaying()) return "aborted";
    if (!started || lang !== playbackLang) {
      stopIdentVideo();
      const now = nowS();
      return playIdentBumper({
        seed, off: Math.max(0, now - cue.t), rem: Math.max(0, cueEnd - now),
        p, cue: lang !== playbackLang ? cue : null, guardLiveSeq,
      });
    }
    showIdent();
    return "played";
  }
  if (withdrawnLiteraryIdents.has(cue?.ref)) v._pfFallbackStart = myIdentSeq;
  showIdent();
  try {
    await v.play();
    if (!stillPlaying()) {
      if (myIdentSeq === identSeq) stopIdentVideo();
      return "aborted";
    }
    return "played";
  } catch {
    if (myIdentSeq !== identSeq || guardLiveSeq !== liveSeq) return "aborted";
    stopIdentVideo();
    return "skipped";
  } finally {
    if (v._pfFallbackStart === myIdentSeq) delete v._pfFallbackStart;
  }
}

function stopSounds() {
  if (staticNode) { try { staticNode.stop(); } catch {} staticNode = null; }
  if (jingleEl) { jingleEl.pause(); jingleEl = null; }
  stopIdentVideo();
}

const rearPanel = initRearPanel({
  setEl: set,
  rearEl: $("#setRear"),
  flipBtn: $("#flipSetBtn"),
  T,
  getLamp: selectedTone,
  getToneModes: toneModes,
  isAirplayActive: () => radio.airplay.active,
  isDspDisabled: () => !radio.mayGraph(),
  getAmReason: () => "",
  onSelectLamp: setTone,
  isAirActive: () => Boolean(views.air && !views.air.hidden && !state.tv && !reportState.open && $("#skinSheet")?.hidden !== false),
  audioCtx,
});
bindGlossaryPopovers(document);
function syntheticSting(level = 1) {
  if (level <= 0) return;
  const ctx = audioCtx(), t0 = ctx.currentTime + 0.05;
  const gain = ctx.createGain(); gain.gain.value = 0.16 * level; gain.connect(ctx.destination);
  const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 2400; lp.connect(gain);
  [[523.25, 0, 0.16], [659.25, 0.18, 0.16], [392.0, 0.38, 0.55]].forEach(([f, at, dur]) => {
    const o = ctx.createOscillator(); o.type = "triangle"; o.frequency.value = f;
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t0 + at); g.gain.linearRampToValueAtTime(1, t0 + at + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t0 + at + dur);
    o.connect(g); g.connect(lp); o.start(t0 + at); o.stop(t0 + at + dur + 0.05);
  });
}
let noiseBuf = null;
function quietStatic(seconds) {
  const ctx = audioCtx(), dur = Math.max(1, Math.min(seconds, 60));
  if (!noiseBuf || noiseBuf.sampleRate !== ctx.sampleRate) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const ch = noiseBuf.getChannelData(0);
    for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
  }
  const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
  const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 1800; bp.Q.value = 0.7;
  const g = ctx.createGain(), t = ctx.currentTime;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.03, t + 0.6); g.gain.setValueAtTime(0.03, t + Math.max(0.7, dur - 0.8)); g.gain.linearRampToValueAtTime(0, t + dur);
  src.connect(bp); bp.connect(g); g.connect(ctx.destination); src.start(); src.stop(t + dur);
  staticNode = src;
}
const withdrawnLiteraryIdents = new Set(["station_id__ru__vremya-moskovskoe", "station_id__ru__vremya-moskovskoe-2"]);
const jingleFile = (ref) => fetch("jingles/jingles.json").then((r) => (r.ok ? r.json() : { jingles: [] })).then((m) => (m.jingles || []).find((j) => j.id === ref)).catch(() => null);

/* ------------------------------------------------------------------ YouTube & Controlled <video> CRT */
let ytReady = null, player = null;
const retiredAnthemPlayers = new WeakSet();
let anthemPlayerRecovery = null;

function disconnectAnthemPlayer(instance) {
  retiredAnthemPlayers.add(instance);
  try { instance.destroy(); } catch {}
  if (player !== instance) return;
  player = null;
  const mount = document.createElement("div");
  mount.id = "yt";
  $("#playerBox").replaceChildren(mount);
}
function loadYT() {
  if (!isYtChannelActive()) return Promise.reject(new Error("yt-inactive"));
  if (ytReady) return ytReady;
  ytReady = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("yt-timeout")), 9000);
    window.onYouTubeIframeAPIReady = () => { clearTimeout(timer); resolve(window.YT); };
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.onerror = () => { clearTimeout(timer); reject(new Error("yt-blocked")); };
    document.head.append(s);
  });
  ytReady.catch(() => { ytReady = null; });
  return ytReady;
}

function demoPlayer() {
  let demoSec = 0;
  const noteLoad = (arg) => {
    const vid = typeof arg === "string" ? arg : (arg?.videoId || "");
    demoSec = cleanSec(arg?.startSeconds);
    window.__demoYtLast = { videoId: vid, startSeconds: demoSec };
  };
  if (DEMO === "crtvideo") {
    const srcCanvas = document.createElement("canvas");
    srcCanvas.width = 480;
    srcCanvas.height = 270;
    const g = srcCanvas.getContext("2d");
    const box = $("#playerBox");
    box.innerHTML = "";
    const kind = html.dataset.skin === "ap1926" ? "baird" : "kinescope";
    state.crtFx = attachWebglCrt(srcCanvas, {
      kind,
      isLive: () => !state.paused,
      before: (ts) => drawStation(g, srcCanvas.width, srcCanvas.height, ts, { lit: true, level: 0.78, title: "PATEFONA TV · CRT" }),
    });
    state.crtFx.canvas.hidden = html.dataset.skin === "plain";
    box.append(srcCanvas, state.crtFx.canvas);
    state.crtFx.kick();
    return {
      loadVideoById(arg) { noteLoad(arg); setTimeout(() => onYtState({ data: 1 }), 120); },
      playVideo() { onYtState({ data: 1 }); state.crtFx?.kick(); },
      pauseVideo() { onYtState({ data: 2 }); },
      stopVideo() {},
      setVolume() {},
      getCurrentTime: () => demoSec,
      getPlayerState: () => (state.paused ? 2 : 1),
    };
  }
  $("#playerBox").innerHTML = `<img src="img/still-record.jpg" alt="${esc(T().frameAlt)}">`;
  return {
    loadVideoById(arg) { noteLoad(arg); setTimeout(() => onYtState({ data: DEMO === "projector" ? -9 : 1 }), 250); if (DEMO === "projector") setTimeout(() => onYtError({ data: 150 }), 300); },
    playVideo() { onYtState({ data: 1 }); }, pauseVideo() {}, stopVideo() {}, setVolume() {},
    getCurrentTime: () => demoSec,
    getPlayerState: () => 1,
  };
}

async function getPlayer() {
  if (!isYtChannelActive()) throw new Error("yt-inactive");
  const recovery = anthemPlayerRecovery;
  if (recovery?.ready) return recovery.ready;
  if (player) return player;
  if (DEMO) return (player = demoPlayer());
  if (!recovery) return createYouTubePlayer();
  recovery.ready = createYouTubePlayer(recovery).catch((error) => {
    if (anthemPlayerRecovery === recovery) recovery.ready = null;
    throw error;
  });
  return recovery.ready;
}

async function createYouTubePlayer(recovery = null) {
  const YT = await loadYT();
  if (recovery && (anthemPlayerRecovery !== recovery || !isYtChannelActive())) {
    throw new Error("yt-inactive");
  }
  let instance;
  const playerVars = { playsinline: 1, rel: 0, iv_load_policy: 3 };
  if (/^https?:\/\//i.test(location.origin || "")) playerVars.origin = location.origin;
  await new Promise((resolve, reject) => {
    const readyTimer = setTimeout(() => reject(new Error("yt-ready-timeout")), 9000);
    player = instance = new YT.Player("yt", {
      host: "https://www.youtube-nocookie.com",
      playerVars,
      events: {
        onReady: () => { clearTimeout(readyTimer); resolve(); },
        onStateChange: onYtState,
        onError: onYtError,
      },
    });
  }).catch((err) => {
    if (recovery && instance) disconnectAnthemPlayer(instance);
    else player = null;
    throw err;
  });
  if (recovery && player !== instance) throw new Error("yt-inactive");
  applyYtVolume(volumeCtl.get());
  return player;
}

let ytWarmupTimer = 0;
const isYtChannelActive = () => (state.mode === "live" && state.channel === "tv" && !state.paused) || state.mode === "queue";

function applyYtVolume(vPct = volumeCtl?.get?.() ?? 80) {
  if (!player) return;
  const vol = Math.max(0, Math.min(100, Math.round(Number(vPct) || 0)));
  try {
    if (vol === 0) player.mute?.();
    else {
      if (player.isMuted?.()) player.unMute?.();
      player.setVolume?.(vol);
    }
  } catch {}
}

function silenceYt() {
  clearTimeout(ytWarmupTimer);
  ytWarmupTimer = 0;
  if (!player) return;
  try {
    const st = player.getPlayerState?.();
    if (st === 1 || st === 3 || st === undefined) player.pauseVideo?.();
  } catch {
    try { player.pauseVideo?.(); } catch {}
  }
}

function scheduledJingleOwnsSurface() {
  return !DEMO && state.mode === "live" && state.channel === "tv" && state.air?.it?.k === "jingle";
}

function onYtState(e) {
  if (retiredAnthemPlayers.has(e.target)) return;
  // During a scheduled jingle, the outgoing iframe no longer owns playback.
  if (scheduledJingleOwnsSurface()) {
    if (e.data === 1 || e.data === 3) silenceYt();
    return;
  }
  if (e.data === 1 || e.data === 3 || e.data === 5) clearTimeout(ytWarmupTimer);
  if (!isYtChannelActive()) {
    if (e.data === 1 || e.data === 3) {
      try { player?.pauseVideo?.(); } catch {}
    }
    return;
  }
  if (e.data === 3 && state.ytDiag.started) {
    const now = Date.now(), cut = now - 300000;
    state.ytDiag.stallTimes = state.ytDiag.stallTimes.filter((t) => t >= cut);
    state.ytDiag.stallTimes.push(now);
  }
  if (e.data === 1) {
    state.ytDiag.started = true;
    applyYtVolume(volumeCtl.get());
    stopIdentVideo();
    showVideo();
    if (state.projector) projectorOff();
    if (state.paused) { state.paused = false; set.dataset.state = ""; renderOnair(); }
    syncMetersState();
    renderTvCtl();
  }
  if (e.data === 2 && state.mode === "live" && !state.paused) {
    state.paused = true; set.dataset.state = "paused"; syncMetersState(); renderOnair(); renderTvCtl();
  }
  if (e.data !== 0) return;
  if (state.mode === "queue") playQueueAt(state.qpos + 1);
  else if (state.mode === "live" && state.channel === "tv" && !state.paused) {
    const reqLiveSeq = liveSeq;
    const rem = state.air ? Math.max(0, state.air.it.t + state.air.it.d - nowS()) : 0;
    const seed = Number.parseInt(String(state.air?.it?.h || "1").slice(0, 6), 16) || 1;
    const p = state.air?.it?.p;
    playIdentBumper({ seed, off: 0, rem, p, guardLiveSeq: reqLiveSeq }).then((status) => {
      if (status === "skipped" && reqLiveSeq === liveSeq && state.mode === "live" && state.channel === "tv" && !state.paused) {
        showCard("ident", { seed, p });
      }
    });
  }
}

function onYtError(e) {
  if (retiredAnthemPlayers.has(e?.target)) return;
  if (scheduledJingleOwnsSurface() || !isYtChannelActive()) return;
  console.info("yt-error", e && e.data);
  state.ytDiag.lastErrorCode = e && e.data !== undefined ? e.data : "yt_error";
  silenceYt();
  if (state.mode === "queue") {
    const at = state.qpos;
    showCard("projector", { s: state.queue[at]?.scene, reason: "gone", skip: true });
    announce(T().projSkip);
    setTimeout(() => { if (state.mode === "queue" && state.qpos === at) playQueueAt(at + 1); }, 2600);
    return;
  }
  if (state.mode === "live") projectorOn("gone");
}

function projectorOn(reason = "blocked") {
  state.projector = true;
  silenceYt();
  syncDspCapabilities();
  const until = state.air ? state.air.it.t + state.air.it.d : 0;
  if (radio.urls.clean && !radio.busy && radio.state !== "off") radio.play();
  else if (!radio.busy && state.air) quietStatic(Math.min(30, Math.max(2, until - nowS())));
  showCard("projector", { s: state.air?.s, reason, until });
  announce(T().projectorLabel);
}

function projectorOff() {
  if (!state.projector) return;
  state.projector = false;
  syncDspCapabilities();
  if (state.channel === "tv" && radio.busy) radio.pause();
}

/* ------------------------------------------------------------------ live: TV, TV 1948 (HLS), & Radio channels */
async function tuneIn({ auto = false } = {}) {
  const request = Symbol();
  state.tuneRequest = request;
  if (!auto) markEngaged();
  state.paused = false;
  state.queueHash = null;
  set.dataset.state = "";
  renderAir();
  try { await audioCtx().resume(); } catch {}
  if (state.tuneRequest !== request) return;
  state.tuneRequest = null;
  state.mode = "live";
  trackTelemetry("stream-play", { channel: state.channel });
  startListenTelemetry(state.channel);
  if (isAudioChannel()) { await startRadio(); return; }
  if (state.channel === "tv1948") { await startTv1948(); return; }
  if (radio.busy) radio.pause();
  if (tvHls.busy) { tvHls.pause(); delete set.dataset.hls; }
  await liveStep();
}

function startTv1948() {
  liveSeq++;
  silenceYt();
  if (radio.busy) radio.pause();
  stopSounds();
  state.mode = "live";
  syncChannelSurface("tv1948");
  set.dataset.hls = "on";
  showCard("warmup");
  renderAir();
  return tvHls.play($(".set__tube")).then(() => renderAir());
}

async function liveStep() {
  clearTimeout(state.liveTimer);
  if (state.mode !== "live") return;
  const myLiveSeq = ++liveSeq;
  const a = await airNow(nowS());
  if (myLiveSeq !== liveSeq || state.mode !== "live") return;
  state.air = a;
  if (!a) { stop(); renderAir(); return; }
  if (isAudioChannel() || state.channel === "tv1948") { renderAir(); state.liveTimer = setTimeout(liveStep, Math.max(500, (a.it.t + a.it.d - nowS()) * 1000 + 200)); return; }
  if (state.paused) return;
  const { it, s, off } = a;
  stopSounds();
  if (state.projector) projectorOff();
  const force = DEMO === "lost" ? "lost" : DEMO === "ident" ? "jingle" : DEMO === "crtvideo" ? "music" : null;
  const skipsStaleAnthem = state.channel === "tv" && it.k === "music" && it.ref === "8HLUpWIW860";
  const kind = skipsStaleAnthem ? "lost" : force || it.k;
  const cueTimerIsArmed = kind === "jingle" && !DEMO;
  if (cueTimerIsArmed) state.liveTimer = setTimeout(liveStep, Math.max(500, (it.t + it.d - nowS()) * 1000 + 200));
  if (kind === "music") {
    const recovery = anthemPlayerRecovery;
    if (set.dataset.screen !== "video") showCard("warmup");
    try {
      const p = await getPlayer();
      if (myLiveSeq !== liveSeq || state.paused || state.mode !== "live" || state.channel !== "tv") return;
      const readyAt = recovery ? nowS() : it.t + off;
      if (recovery && (readyAt < it.t || readyAt >= it.t + it.d)) return liveStep();
      p.loadVideoById({ videoId: it.ref, startSeconds: Math.floor(readyAt - it.t) });
      if (recovery && anthemPlayerRecovery === recovery) anthemPlayerRecovery = null;
      clearTimeout(ytWarmupTimer);
      ytWarmupTimer = setTimeout(() => {
        if (myLiveSeq === liveSeq && state.mode === "live" && state.channel === "tv" && !state.paused && set.dataset.screen !== "video") showVideo();
      }, 2800);
    } catch {
      if (myLiveSeq === liveSeq && state.mode === "live" && state.channel === "tv" && !state.paused) projectorOn();
    }
  } else {
    if (skipsStaleAnthem && !DEMO) {
      if (player) {
        const preceding = player;
        retiredAnthemPlayers.add(preceding);
        silenceYt();
        disconnectAnthemPlayer(preceding);
      }
      anthemPlayerRecovery = { ready: null };
    } else {
      silenceYt();
    }
    if (skipsStaleAnthem) showCard("standby");
    else if (kind === "lost" && s) { showCard("lost", { s }); quietStatic(Math.max(1, it.d - off)); }
    else {
      const seed = Number.parseInt(String(it.h || "0").slice(0, 6), 16) || 0;
      const rem = DEMO === "ident" ? 10.24 : Math.max(0, it.t + it.d - nowS());
      const status = await playIdentBumper({ seed, off: DEMO === "ident" ? 0 : off, rem,
        p: it.p, cue: kind === "jingle" ? it : null, guardLiveSeq: myLiveSeq });
      if (myLiveSeq !== liveSeq || state.mode !== "live" || state.channel !== "tv" || state.paused) return;
      if (status === "skipped") {
        showCard("ident", { seed, p: it.p });
        const withdrawn = withdrawnLiteraryIdents.has(it.ref);
        const j = withdrawn || /^(synthetic|time):/.test(String(it.ref || "")) ? null : await jingleFile(it.ref);
        if (myLiveSeq !== liveSeq || state.mode !== "live" || state.channel !== "tv" || state.paused) return;
        if (j) { const jVol = volumeCtl.get(); jingleEl = new Audio(j.file); jingleEl.volume = Math.max(0, Math.min(1, jVol / 100)) * 0.85; jingleEl.muted = jVol <= 0; jingleEl.currentTime = off; jingleEl.play().catch(() => {}); }
        else if (off < 1 && !DEMO) {
          syntheticSting(withdrawn ? Math.max(0, Math.min(1, Math.round(volumeCtl.get()) / 100)) : 1);
        }
      }
    }
  }
  if (myLiveSeq !== liveSeq || state.mode !== "live") return;
  renderAir();
  if (!cueTimerIsArmed) state.liveTimer = setTimeout(liveStep, Math.max(500, (it.t + it.d - nowS()) * 1000 + 200));
}

function pauseLive() {
  state.tuneRequest = null;
  liveSeq++;
  clearTimeout(ytWarmupTimer);
  flushListenDwell();
  state.paused = true;
  if (isAudioChannel()) { state.mode = "idle"; radio.pause(); announce(T().pausedNote); syncMetersState(); renderAir(); return; }
  if (state.channel === "tv1948") { state.mode = "idle"; tvHls.pause(); delete set.dataset.hls; showCard("standby"); announce(T().pausedNote); syncMetersState(); renderAir(); return; }
  set.dataset.state = "paused";
  clearTimeout(state.liveTimer);
  silenceYt();
  stopSounds();
  announce(T().pausedNote);
  syncMetersState();
  renderAir();
}

function stop() {
  state.tuneRequest = null;
  liveSeq++;
  flushListenDwell();
  state.mode = "idle";
  state.paused = false;
  state.queueHash = null;
  set.dataset.state = "";
  delete set.dataset.hls;
  clearTimeout(state.liveTimer);
  stopSounds();
  silenceYt();
  if (radio.busy) radio.pause();
  if (tvHls.busy) tvHls.pause();
  meters.detach();
  showCard("standby");
  renderAir();
}

async function startRadio() {
  liveSeq++;
  silenceYt();
  if (tvHls.busy) tvHls.pause();
  delete set.dataset.hls;
  stopSounds();
  state.mode = "live";
  syncChannelSurface(state.channel);
  showCard("radio");
  renderAir();
  await radio.play();
  renderAir();
}

async function setChannel(ch, { fromRoute = false } = {}) {
  if (!CHANNELS.includes(ch)) return;
  const prevCh = state.channel;
  const was = !state.paused && (state.mode === "live" || (prevCh !== ch && state.tuneRequest !== null));
  // A route back to the channel already playing is a no-op: keep the existing media
  // element, HLS/YouTube session and currentTime instead of re-tuning.
  const sameLive = prevCh === ch && state.mode === "live" && !state.paused;
  if (prevCh !== ch) {
    state.tuneRequest = null;
    liveSeq++;
    if (state.paused) {
      state.paused = false;
      state.mode = "idle";
      set.dataset.state = "";
    }
    const after_s = was ? flushListenDwell() : 0;
    // COPPA / GDPR-K guard: never log channel-switch into or out of Kids (0+)
    if (ch !== "kids" && prevCh !== "kids") {
      trackTelemetry("channel-switch", {
        from: prevCh,
        to: ch,
        after_s,
      });
    }
  }
  state.channel = ch;
  syncChannelSurface(ch);
  if (ch !== "tv") silenceYt();
  state.queueHash = null;
  window.__pfKidsActive = ch === "kids";
  syncTavremPreview();
  if ((prevCh === "kids") !== (ch === "kids")) refreshChannelEditorial(ch === "kids");
  maybeLoadUmami();
  const emailRow = $("#reportEmailRow"), emailIn = $("#reportEmail");
  if (emailRow) emailRow.hidden = ch === "kids";
  if (ch === "kids" && emailIn) emailIn.value = "";
  if (prevCh === "radio" && ch !== "radio" && radio.lamp === "am" && radio.busy) radio.pause();
  radio.setStation(radioStation(ch));
  adoptChannelVolume(ch);
  rearPanel?.refresh();
  if (!fromRoute) {
    markEngaged();
    save("channel", ch);
  }
  channelCtl.set(ch);
  tunerCtl.set(tunerPos(ch));
  renderSharedFooter($("#siteFooter"), { lang, t: T(), legalPublished: config.legalPublished, isPreview, isKids: ch === "kids", isTv: Boolean(state.tv || html.dataset.device === "tv") });
  if (ch === "kids" && (!views.studio?.hidden || !views.showcase?.hidden)) { setTab("air"); syncUrlState(); }
  syncOnairPassAlong(ch === "kids");
  renderTelemetrySlip();
  if (!fromRoute) syncUrlState();
  if (was && !sameLive) await tuneIn({ auto: fromRoute });
  else if (!was) {
    if (!isAudioChannel(ch) && radio.busy) radio.pause();
    if (ch !== "tv1948" && tvHls.busy) { tvHls.pause(); delete set.dataset.hls; }
    syncMetersState();
    renderAir();
  }
}

tvHls.addEventListener("change", () => {
  if (state.channel === "tv1948" && state.mode === "live") {
    if (tvHls.state === "playing") showVideo();
    else if (tvHls.state === "off") showCard("nosignal", { sub: T().tv1948Off });
  }
  syncMetersState();
  updateWake();
  renderOnair();
  renderCaption();
  renderWhy();
  renderTvRail();
  renderTvCtl();
});

radio.addEventListener("metadata", () => {
  if (isAudioChannel()) refreshRadioCredits();
});

radio.addEventListener("change", () => {
  syncMetersState();
  if (isAudioChannel() && state.mode === "live") {
    if (radio.state === "off") showCard("nosignal", { sub: state.channel === "kids" ? T().kidsOff : T().radioOff });
    else if (state.shown?.kind !== "radio") showCard("radio");
    else if (html.dataset.skin !== "ap1926" && state.shownTitle !== radio.title) showCard("radio");
    else refreshRadioCard();
    state.shownTitle = radio.title;
  }
  if (state.shown?.kind === "projector") {
    const p = projectorText(state.shown.data), foot = $(".projector__foot", screenCard);
    if (foot) foot.innerHTML = `<p class="projector__label">${esc(p.label)}</p>${p.note ? `<p class="projector__note">${esc(p.note)}</p>` : ""}${p.action ? `<button type="button" class="btn btn--ghost projector__radio" data-pj-radio>${esc(p.action)}</button>` : ""}`;
  }
  updateWake();
  renderOnair();
  renderCaption();
  renderWhy();
  renderTvRail();
  renderTvCtl();
});

$("#tuneBtn").addEventListener("click", () => {
  const phase = transportPhase();
  if (phase === "queued") { tuneIn(); syncUrlState(); return; }
  if (phase === "playing" || phase === "connecting") pauseLive();
  else tuneIn();
});

$("#copyChannelLink")?.addEventListener("click", () => {
  copyLinkWithToast(currentChannelShareUrl());
});

$("#reportBtn")?.addEventListener("click", () => {
  if (reportState.open) closeReportPop({ restoreFocus: true });
  else openReportPop();
});

$("#reportPop")?.addEventListener("click", (e) => {
  if (e.target.closest("[data-report-close]")) {
    closeReportPop({ restoreFocus: true });
    return;
  }
  const chip = e.target.closest("[data-report-cat]");
  if (chip) selectReportCat(chip.dataset.reportCat);
});

$("#reportPop")?.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    closeReportPop({ restoreFocus: true });
    return;
  }
  const chip = e.target.closest("[data-report-cat]");
  if (!chip) return;
  const idx = REPORT_CATS.indexOf(chip.dataset.reportCat);
  if (idx < 0) return;
  let nextIdx = -1;
  if (e.key === "ArrowRight" || e.key === "ArrowDown") nextIdx = (idx + 1) % REPORT_CATS.length;
  else if (e.key === "ArrowLeft" || e.key === "ArrowUp") nextIdx = (idx - 1 + REPORT_CATS.length) % REPORT_CATS.length;
  else if (e.key === "Home") nextIdx = 0;
  else if (e.key === "End") nextIdx = REPORT_CATS.length - 1;
  if (nextIdx >= 0) {
    e.preventDefault();
    selectReportCat(REPORT_CATS[nextIdx], { focusChip: true });
  }
});

$("#reportPop")?.addEventListener("submit", async (e) => {
  const form = e.target.closest("#reportForm");
  if (!form) return;
  e.preventDefault();
  const t = T();
  const msg = $("#reportMsg");
  const showErr = (text) => {
    if (!msg) return;
    msg.hidden = false;
    msg.textContent = text;
  };
  if (!reportState.category) {
    showErr(t.reportPickHint);
    $('#reportChips [tabindex="0"]')?.focus();
    return;
  }
  const isKids = state.channel === "kids" || window.__pfKidsActive === true;
  const commentEl = $("#reportComment");
  const emailEl = $("#reportEmail");
  const hpEl = $("#reportHp");
  const rawEmail = isKids ? "" : (emailEl?.value || "").trim().toLowerCase();
  if (rawEmail && !REPORT_EMAIL_RE.test(rawEmail)) {
    emailEl?.setAttribute("aria-invalid", "true");
    showErr(t.reportBadEmail);
    emailEl?.focus();
    return;
  }
  emailEl?.removeAttribute("aria-invalid");
  if (msg) msg.hidden = true;

  const sendBtn = $("#reportSendBtn");
  if (sendBtn) {
    sendBtn.disabled = true;
    sendBtn.setAttribute("aria-busy", "true");
    sendBtn.textContent = t.reportSending;
  }
  const payload = buildReportPayload({
    category: reportState.category,
    comment: commentEl?.value || "",
    email: rawEmail,
    website: hpEl?.value || "",
  });
  try {
    const r = await fetch(config.reportApi || "/api/mix/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const js = await r.json().catch(() => ({}));
    if (r.status === 429) {
      showErr(t.reportRate);
    } else if (r.status === 400 && js.error === "bad_email") {
      emailEl?.setAttribute("aria-invalid", "true");
      showErr(t.reportBadEmail);
      emailEl?.focus();
    } else if (r.ok && js.ok !== false) {
      reportState.thanks = true;
      renderReportPop();
      $("#reportBtn")?.focus({ preventScroll: true });
      clearTimeout(reportState.closeTimer);
      reportState.closeTimer = setTimeout(() => closeReportPop({ restoreFocus: false }), 3000);
      return;
    } else {
      showErr(t.reportErr);
    }
  } catch {
    showErr(t.reportErr);
  } finally {
    const curBtn = $("#reportSendBtn");
    if (curBtn) {
      curBtn.disabled = false;
      curBtn.removeAttribute("aria-busy");
      curBtn.textContent = T().reportSend;
    }
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && reportState.open && !$("#reportPop")?.contains(e.target)) {
    e.preventDefault();
    closeReportPop({ restoreFocus: true });
  }
});

if ("mediaSession" in navigator) {
  const onKey = (action, fn) => { try { navigator.mediaSession.setActionHandler(action, fn); } catch {} };
  const hush = () => { if (isAudioChannel() && (state.tuneRequest || state.mode === "live")) pauseLive(); else radio.pause(); };
  onKey("play", () => { if (isAudioChannel()) tuneIn(); else radio.play(); });
  onKey("pause", hush);
  onKey("stop", hush);
}

/* ------------------------------------------------------------------ queue (shelf, find, #tv/<clipId>?t=<sec>) */
function playQueue(list, start, { clipHash = null, fromRoute = false } = {}) {
  if (!list.length) return;
  state.tuneRequest = null;
  liveSeq++;
  if (!fromRoute) markEngaged();
  if (state.mode === "queue" || (state.mode === "live" && !state.paused)) {
    const heard_s = telSession.trackStartMs ? Math.max(0, Math.round((Date.now() - telSession.trackStartMs) / 1000)) : 0;
    trackTelemetry("track-skip", {
      mode: state.mode,
      heard_s,
    });
    flushListenDwell();
  }
  if (radio.busy) radio.pause();
  if (tvHls.busy) { tvHls.pause(); delete set.dataset.hls; }
  const wasKids = state.channel === "kids" || window.__pfKidsActive === true;
  state.mode = "queue";
  state.channel = "tv";
  syncChannelSurface("tv");
  adoptChannelVolume("tv");
  state.queueHash = clipHash;
  window.__pfKidsActive = false;
  maybeLoadUmami();
  const emailRow = $("#reportEmailRow");
  if (emailRow) emailRow.hidden = false;
  if (wasKids) {
    if (!fromRoute) save("channel", "tv");
    radio.setStation(state.adultRadioCfg);
    renderSharedFooter($("#siteFooter"), { lang, t: T(), legalPublished: config.legalPublished, isPreview, isKids: false, isTv: Boolean(state.tv || html.dataset.device === "tv") });
    syncOnairPassAlong(false);
    renderTelemetrySlip();
  }
  channelCtl.set("tv");
  tunerCtl.set(tunerPos("tv"));
  clearTimeout(state.liveTimer);
  stopSounds();
  state.queue = list;
  setTab("air");
  if (!state.tv) syncUrlState();
  if (set.dataset.screen !== "video") showCard("warmup");
  startListenTelemetry("tv");
  playQueueAt(start);
}

function playClip(clipId, startSec = 0, { fromRoute = false } = {}) {
  const vid = String(clipId || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24);
  if (!vid) return;
  const sec = cleanSec(startSec);
  const scene = (state.scenesByVid.get(vid) || [])[0] || {
    id: 0,
    author: T().stationName,
    book: "",
    music: vid,
    scene: "",
    grade: "association",
    vid,
  };
  const clipHash = `#tv/${encodeURIComponent(vid)}?t=${sec}`;
  playQueue([{ vid, scene, startSec: sec }], 0, { clipHash, fromRoute });
}

async function playQueueAt(i) {
  if (i >= state.queue.length) { stop(); return; }
  state.qpos = i;
  telSession.trackStartMs = Date.now();
  const item = state.queue[i];
  const { vid } = item;
  const startSeconds = cleanSec(item.startSec);
  item.startSec = 0;
  state.current = { vid, startSec: startSeconds };
  try { (await getPlayer()).loadVideoById({ videoId: vid, startSeconds }); } catch {
    showCard("projector", { s: item.scene, reason: "blocked", skip: true });
    setTimeout(() => { if (state.mode === "queue" && state.qpos === i) playQueueAt(i + 1); }, 2600);
  }
  renderAir();
}

document.addEventListener("click", (e) => {
  const copyBtn = e.target.closest("[data-copy-link]");
  if (copyBtn) {
    e.preventDefault();
    e.stopPropagation();
    copyLinkWithToast(copyBtn.dataset.copyLink);
    return;
  }
  const navLink = e.target.closest('a[href^="#"]');
  if (navLink && !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && !navLink.hasAttribute("download")) {
    const href = navLink.getAttribute("href");
    if (href && href !== "#" && href !== "#main") {
      const targetTab = href.slice(1).split(/[/?]/)[0];
      if (views[targetTab] || ["radio", "kids", "tv1948", "tv"].includes(targetTab)) {
        e.preventDefault();
        if (location.hash !== href) history.replaceState(null, "", href);
        route();
        if (!state.tv) $("#main").focus({ preventScroll: true });
        return;
      }
    }
  }
  if (e.target.closest("[data-tune-radio]")) {
    setTab("air");
    setChannel("radio").then(() => { syncUrlState(); return tuneIn(); });
    return;
  }
  const b = e.target.closest("[data-action]");
  if (!b) return;
  const [kind, a1, a2] = b.dataset.action.split(":");
  if (kind === "pl") {
    const p = state.playlistByKey.get(a1), clicked = p.ids[Number(a2)];
    const list = p.ids.filter(playable).map((vid) => ({ vid, scene: sceneFor(vid, p) })).filter((x) => x.scene);
    const idx = Math.max(0, list.findIndex((x) => x.vid === clicked));
    const picked = list[idx]?.scene;
    trackTelemetry("shelf-play", {
      playlist: p.key,
      grade: picked?.grade || "",
    });
    playQueue(list, idx);
  } else if (kind === "find" && state.lastFind) {
    const list = state.lastFind.ids.map((id) => state.sceneById.get(id)).filter((s) => s && playable(s.vid)).map((s) => ({ vid: s.vid, scene: s }));
    playQueue(list, Math.min(Number(a1), Math.max(0, list.length - 1)));
  }
});

/* ------------------------------------------------------------------ views: shelf, find, credits, editorial pages */
const views = {
  air: $("#view-air"),
  shelf: $("#view-shelf"),
  find: $("#view-find"),
  credits: $("#view-credits"),
  studio: $("#view-studio"),
  showcase: $("#view-showcase"),
  about: $("#view-about"),
  pricing: $("#view-pricing"),
  streams: $("#view-streams"),
  mcp: $("#view-mcp"),
  terms: $("#view-terms"),
  privacy: $("#view-privacy"),
  "404": $("#view-404"),
};

function coverHtml(p) {
  return `<span class="cover" data-cover="${esc(p.key)}"><img src="${esc(p.cover)}" alt="" loading="lazy" width="300" height="300"></span>`;
}
document.addEventListener("error", (e) => {
  const img = e.target;
  if (img.tagName !== "IMG" || !img.parentElement?.dataset.cover) return;
  const p = state.playlistByKey.get(img.parentElement.dataset.cover);
  if (p) {
    const lp = localizePlaylist(p, lang);
    img.parentElement.outerHTML = card.typeCover({ ...p, name: lp.name });
  }
}, true);

const EXTERNAL_BOOK_PLAYLISTS = [
  {
    "url": "https://www.youtube.com/playlist?list=PLArkQxwysXdw",
    "title": {
      "ru": "12 стульев: лёд тронулся",
      "en": "The Twelve Chairs: the ice is moving"
    },
    "description": {
      "ru": "Музыкальные упоминания, цитаты и переклички из романа Ильфа и Петрова — по ходу книги. Подробности связи указаны в описании подборки.",
      "en": "Musical mentions, quotations and connections from Ilf and Petrov's novel, following the book. The playlist notes explain each link."
    }
  },
  {
    "url": "https://www.youtube.com/playlist?list=PLWWQFLGmcEdM",
    "title": {
      "ru": "Золотой телёнок: пилите, Шура",
      "en": "The Little Golden Calf: keep sawing, Shura"
    },
    "description": {
      "ru": "От матчиша на клаксоне до музыкальных цитат Паниковского: ещё один маршрут по звуку у Ильфа и Петрова.",
      "en": "From a maxixe played on a car horn to Panikovsky's musical quotations: another route through Ilf and Petrov in sound."
    }
  }
];

function renderExternalBookPlaylists() {
  if (state.channel === "kids" || window.__pfKidsActive === true) return "";
  const ru = lang === "ru";
  return `<section class="prose prose__sec" aria-labelledby="external-book-playlists">
    <h2 class="prose__h2" id="external-book-playlists">${ru ? "Книжные подборки на YouTube" : "Book playlists on YouTube"}</h2>
    <ul class="stream-list">
      ${EXTERNAL_BOOK_PLAYLISTS.map(book => `<li class="stream-card">
        <h3 class="stream-card__title">${esc(book.title[lang])}</h3>
        <p class="stream-card__note">${esc(book.description[lang])}</p>
        <a class="btn btn--ghost" href="${esc(book.url)}" rel="noopener">${ru ? "Открыть подборку на YouTube" : "Open the playlist on YouTube"}</a>
      </li>`).join("")}
    </ul>
  </section>`;
}

function renderShelfEditorial() {
  if (state.channel === "kids" || window.__pfKidsActive === true) return "";
  const ru = lang === "ru";
  return `<div id="shelf-editorial">
    <article class="prose prose__sec" aria-labelledby="shelf-fried-chicken">
      <h2 class="prose__h2" id="shelf-fried-chicken">${ru ? "Цыплёнок жареный" : "Fried Chicken"}</h2>
      <p class="meta">${ru
        ? "Григорий Белых и Л. Пантелеев · «Республика ШКИД» · 1927"
        : "Grigory Belykh and L. Panteleyev · The Republic of ShKID · 1927"}</p>
      ${ru ? `<p class="prose__p">В <a href="https://www.100bestbooks.ru/files/Panteleev_Respublika_Shkid.pdf#page=199" rel="noopener">главе «Птенцы оперяются»</a> Янкель возвращается из отпуска. Он насвистывает и напевает «Цыплёнка жареного», отбивая такт каблуками. У дверей ШКИД он перестаёт петь, услышав предупреждение дежурного. В книге приведены куплеты песни.</p>
        <p class="prose__p">Та же песня звучит в «Выборгской стороне», третьем фильме трилогии о Максиме. <a href="https://www.shostakovich.ru/394ru" rel="noopener">Издатель партитуры</a> отмечает, что в фильме её поют под гитару. <a href="https://www.boosey.com/downloads/schostakowitsch_werkverzeichnis.pdf#page=139" rel="noopener">По каталогу Дымбу играет Михаил Жаров</a>. Фильм снят в 1938 году и <a href="https://www.shostakovich.ru/143ru" rel="noopener">вышел 2 февраля 1939 года</a>.</p>
        <p class="prose__p">На «Полке» песня также связана с «Мандатом» в постановке Сергея Женовача. В карточке этой сцены указано исполнение Бориса Рубашкина.</p>`
      : `<p class="prose__p">In the chapter <a href="https://www.100bestbooks.ru/files/Panteleev_Respublika_Shkid.pdf#page=199" rel="noopener">“The Fledglings Grow Their Feathers”</a>, Yankel returns from leave. He whistles and sings “Fried Chicken”, keeping time with his heels. He stops at the school door after a warning from the attendant. The book gives verses of the song.</p>
        <p class="prose__p">The same song appears in The Vyborg Side, the third film in the Maxim trilogy. <a href="https://www.shostakovich.ru/394ru" rel="noopener">The score publisher</a> notes that it is sung with guitar in the film. <a href="https://www.boosey.com/downloads/schostakowitsch_werkverzeichnis.pdf#page=139" rel="noopener">The catalogue credits Mikhail Zharov as Dymba</a>. The film was made in 1938 and <a href="https://www.shostakovich.ru/143ru" rel="noopener">premiered on 2 February 1939</a>.</p>
        <p class="prose__p">The Shelf also connects the song to Sergei Zhenovach’s production of The Mandate. That scene’s card credits a performance by Boris Rubashkin.</p>`}
      <div><a class="btn btn--ghost" href="https://www.lenfilm.ru/cinema/filmography/annotation_catalog/337/" rel="noopener">${ru ? "В каталоге Ленфильма" : "Lenfilm catalogue"}</a></div>
    </article>
    ${renderExternalBookPlaylists()}
  </div>`;
}

function refreshChannelEditorial(isKids) {
  if (isKids || !views.streams.hidden) refreshListenDirectory(views.streams, lang, isKids);
  if (state.openShelfKey) return;
  const editorial = $("#shelf-editorial", views.shelf);
  if (!isKids) {
    if (!views.shelf.hidden && !editorial) views.shelf.insertAdjacentHTML("beforeend", renderShelfEditorial());
    return;
  }
  const needsFocus = editorial?.contains(document.activeElement);
  editorial?.remove();
  if (needsFocus) $(".shelf .tile", views.shelf)?.focus({ preventScroll: true });
}

function renderShelf(key) {
  const el = views.shelf, t = T();
  if (key && state.playlistByKey.has(key)) {
    state.openShelfKey = key;
    const p = state.playlistByKey.get(key);
    trackTelemetry("shelf-open", { playlist: p.key, kind: p.kind });
    const lp = localizePlaylist(p, lang);
    const headScene = p.kind === "OST" ? p.ids.map((vid) => sceneFor(vid, p)).find(Boolean) : null;
    const headGlossHtml = renderSceneGlossaryHtml(sceneGlossaryKeys(headScene, p.key, localizeAuthor), t);
    const headBookLinksHtml = headScene
      ? renderSceneLinksHtml({ ...headScene, music: "" }, {
        lang,
        scope: radio.scope || "world",
        pdMeta: state.pdMeta,
        localizeAuthor,
        localizeBook,
        t,
      })
      : "";
    const rows = p.ids.map((vid, i) => {
      const s = sceneFor(vid, p);
      if (!s) return "";
      const mp = musicParts(s), x = sceneText(s), v = state.catalog.videos[vid];
      const ok = playable(vid);
      const cur = state.mode === "queue" && state.current?.vid === vid;
      const inner = `<span class="track__num">${i + 1}</span><span><span class="track__what">${esc(mp.title)}${mp.performer ? ` — ${esc(mp.performer)}` : ""}</span>
        <span class="track__where">${esc(bookLine(s))}${x.chapter ? ` · ${esc(x.chapter)}` : ""}${ok ? "" : ` · <a href="https://www.youtube.com/watch?v=${esc(vid)}" rel="noopener">${esc(t.ytOnly)}</a>`}</span></span>
        ${grade(s)}<span class="track__dur">${v ? mmss(v.dur) : "—"}</span>`;
      return `<li>${ok ? `<button type="button" class="track" data-action="pl:${esc(p.key)}:${i}"${cur ? ' aria-current="true"' : ""}>${inner}</button>` : `<div class="track track--off">${inner}</div>`}</li>`;
    }).join("");
    el.innerHTML = `<a class="more" href="#shelf">${icon("back")}${esc(t.back)}</a>
      <div class="pl-head">${coverHtml(p)}<div><p class="eyebrow">${esc(t["kind_" + p.kind] || p.kind)} · ${esc(t.tracks(p.ids.length))} · ${esc(hours(p.dur))}</p>
        <h1 class="pl-head__name" id="h-shelf">${esc(lp.name)}</h1><p class="pl-head__about">${esc(p.kind === "OST" ? lp.about : [lp.about, lp.authors].filter(Boolean).join(" · "))}</p>
        ${headGlossHtml}${headBookLinksHtml}
        <div class="onair__actions"><button type="button" class="btn btn--primary" data-action="pl:${esc(p.key)}:0">${icon("play")}${esc(t.playAll)}</button>
        ${p.yt ? `<a class="btn btn--ghost" href="https://www.youtube.com/playlist?list=${esc(p.yt)}" rel="noopener">${icon("ext")}${esc(t.openYt)}</a>` : ""}
        <button type="button" class="icon-btn" data-copy-link="#shelf/${esc(p.key)}" aria-label="${esc(t.copyLink)}: ${esc(lp.name)}" title="${esc(t.copyLink)}">${icon("link")}</button></div></div></div>
      <ol class="tracks">${rows}</ol>`;
    return;
  }
  state.openShelfKey = null;
  el.innerHTML = `<div class="page__head"><div><h1 class="page__title" id="h-shelf">${esc(t.shelfTitle)}</h1><p class="meta">${esc(t.shelfLead)}</p></div></div>
    <ul class="shelf">${state.catalog.playlists.map((p) => {
      const lp = localizePlaylist(p, lang);
      return `<li class="shelf__item"><a class="tile" href="#shelf/${esc(p.key)}">${coverHtml(p)}
        <span class="tile__name">${esc(lp.name)}</span><span class="tile__meta">${esc(t["kind_" + p.kind] || p.kind)} · ${esc(t.tracks(p.ids.length))} · ${esc(hours(p.dur))}</span></a>
        <button type="button" class="icon-btn shelf__copy" data-copy-link="#shelf/${esc(p.key)}" aria-label="${esc(t.copyLink)}: ${esc(lp.name)}" title="${esc(t.copyLink)}">${icon("link")}</button></li>`;
    }).join("")}</ul>
    ${renderShelfEditorial()}`;
}

function topShelfAuthors(limit = 18) {
  const counts = new Map();
  for (const s of state.catalog.scenes) {
    if (!s.author) continue;
    counts.set(s.author, (counts.get(s.author) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ru"))
    .slice(0, limit)
    .map(([ruAuthor, count]) => ({
      label: localizeAuthor(ruAuthor, lang),
      q: lang === "en" ? localizeAuthor(ruAuthor, "en") : ruAuthor,
      count,
    }));
}

function renderFindDirectoryHtml(t) {
  const conductors = CONDUCTORS_DIR.map((c) => {
    const label = lang === "ru" ? c.ru : c.en;
    return `<button type="button" class="chip" data-example="${esc(c.q)}">${esc(label)}</button>`;
  }).join("");
  const authors = topShelfAuthors(18).map((a) =>
    `<button type="button" class="chip" data-example="${esc(a.q)}"><span>${esc(a.label)}</span><span class="muted">· ${a.count}</span></button>`
  ).join("");
  const decades = DECADES_DIR.map((d) => {
    const label = lang === "ru" ? d.ru : d.en;
    return `<button type="button" class="chip" data-example="${esc(d.q)}">${esc(label)}</button>`;
  }).join("");
  return `<div class="find-dir">
    <section class="find-dir__group" aria-labelledby="h-dir-cond">
      <h2 class="section-title" id="h-dir-cond">${esc(t.dirConductors)}</h2>
      <div class="examples">${conductors}</div>
    </section>
    <section class="find-dir__group" aria-labelledby="h-dir-auth">
      <h2 class="section-title" id="h-dir-auth">${esc(t.dirAuthors)}</h2>
      <div class="examples">${authors}</div>
    </section>
    <section class="find-dir__group" aria-labelledby="h-dir-dec">
      <h2 class="section-title" id="h-dir-dec">${esc(t.dirDecades)}</h2>
      <div class="examples">${decades}</div>
    </section>
  </div>`;
}

function searchArchiveCredits(query, limit = 10) {
  const list = state.credits?.credits || [];
  if (!list.length) return [];
  const qn = norm(query);
  if (!qn) return [];
  const aliasMap = state.lexicon?.aliases || {};
  const extra = [];
  for (const [k, v] of Object.entries(aliasMap)) {
    const kn = norm(k);
    if (kn && ((" " + qn + " ").includes(" " + kn + " ") || (kn.length >= 5 && qn.includes(kn)))) {
      extra.push(norm(v));
    }
  }
  const decade = decadeOf(qn);
  const rawTokens = qn.split(" ").filter((tok) => tok.length >= 3 && !/^(19\d0s?|[2-9]0s|\u0433\u043e\u0434\u044b?)$/.test(tok));
  const needles = [...new Set([...rawTokens, ...extra])].filter(Boolean);
  if (!needles.length && !decade) return [];

  const hits = [];
  for (const c of list) {
    let score = 0;
    const hayMusic = norm(c.music);
    const hayArtist = norm(c.artist);
    const hayComp = norm(c.composer);
    const hayBook = norm(c.book) + " " + norm(localizeBook(c.book || "", "", "en"));
    const yr = Number(c.work_year) || 0;

    if (decade && yr >= decade && yr < decade + 10) score += 4;
    for (const nd of needles) {
      if (hayMusic.includes(nd)) score += 5;
      if (hayArtist.includes(nd) || hayComp.includes(nd)) score += 4;
      if (hayBook.includes(nd)) score += 3;
      if (String(yr) === nd) score += 4;
    }
    // Require multi-word queries like "Leonard Bernstein" to match all distinct tokens if no alias matched
    if (rawTokens.length >= 2 && score > 0 && !extra.some((ex) => hayMusic.includes(ex) || hayArtist.includes(ex) || hayBook.includes(ex))) {
      const fullHay = `${hayMusic} ${hayArtist} ${hayComp} ${hayBook} ${yr}`;
      if (!rawTokens.every((tok) => fullHay.includes(tok))) score = 0;
    }
    if (score > 0) hits.push({ c, score });
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, limit).map((h) => h.c);
}

function renderFind(q = "") {
  const el = views.find, t = T();
  const archiveTotal = state.credits?.credits?.length;
  el.innerHTML = `<div class="page__head"><h1 class="page__title" id="h-find">${esc(t.findTitle)}</h1></div>
    <form class="search" id="findForm" role="search"><label for="q">${esc(t.findLabel)}</label>
      <div class="search__field"><input id="q" name="q" type="search" autocomplete="off" enterkeyhint="search" value="${esc(q)}" placeholder="${esc(t.findPh)}">
      <button class="btn" type="submit">${icon("find")}${esc(t.findBtn)}</button></div>
      <div class="examples">${t.examples.map((x) => `<button type="button" class="chip" data-example="${esc(x)}">${esc(x)}</button>`).join("")}</div>
      <p class="meta" id="findHint">${esc(t.findHint(state.catalog.scenes.length, archiveTotal))}</p></form>
    <div class="find-grid"><div id="findOut"></div><aside id="aiOut"></aside></div>`;
  $("#findForm").addEventListener("submit", (e) => { e.preventDefault(); runFind($("#q").value); });
  el.addEventListener("click", (e) => {
    const b = e.target.closest("[data-example]");
    if (!b) return;
    $("#q").value = b.dataset.example;
    runFind(b.dataset.example);
  });
  runFind(q, { keepHash: true, silentTelemetry: !q });
}

async function runFind(q, { keepHash = false, silentTelemetry = false } = {}) {
  q = String(q || "").trim();
  const out = $("#findOut"), ai = $("#aiOut"), t = T();
  if (!out || !ai) return;
  if (!q) {
    state.lastFind = null;
    if (!keepHash && location.hash !== "#find") history.replaceState(null, "", "#find");
    out.innerHTML = renderFindDirectoryHtml(t);
    ai.innerHTML = "";
    return;
  }
  if (!keepHash) history.replaceState(null, "", "#find?q=" + encodeURIComponent(q));
  const res = rank(q, state.catalog, state.lexicon, { limit: 16 });
  const ok = res.filter((r) => playable(r.scene.vid));
  state.lastFind = { q, ids: ok.map((r) => r.scene.id) };

  await loadCredits();
  const hintEl = $("#findHint");
  if (hintEl) hintEl.textContent = t.findHint(state.catalog.scenes.length, state.credits?.credits?.length);
  const archiveHits = searchArchiveCredits(q, 10);

  if (!silentTelemetry) {
    trackTelemetry("find-search", {
      mode: "catalog",
      scene_hits: res.length,
      archive_hits: archiveHits.length,
    });
  }

  const scenesHtml = !res.length
    ? (archiveHits.length ? "" : `<p class="notice is-empty">${esc(t.findEmpty(state.catalog.scenes.length))}</p>`)
    : `<div class="page__head"><p class="section-title">${esc(t.found(res.length))}</p>${ok.length ? `<button type="button" class="btn btn--primary" data-action="find:0">${icon("play")}${esc(t.playFound)}</button>` : ""}</div>
      <ol class="tracks">${res.map((r) => {
        const s = r.scene, i = ok.indexOf(r), mp = musicParts(s), x = sceneText(s);
        const inner = `<span class="track__num">${i >= 0 ? i + 1 : "∅"}</span><span><span class="track__what">${esc(mp.title)}${mp.performer ? ` — ${esc(mp.performer)}` : ""}</span><span class="track__where">${esc(bookLine(s))}${x.chapter ? ` · ${esc(x.chapter)}` : ""}</span></span>${grade(s)}<span class="track__dur"></span>`;
        const linksHtml = renderSceneLinksHtml(s, {
          lang,
          scope: radio.scope || "world",
          pdMeta: state.pdMeta,
          localizeAuthor,
          localizeBook,
          t,
        });
        return `<li class="find-scene-row">${i >= 0 ? `<button type="button" class="track" data-action="find:${i}">${inner}</button>` : `<div class="track track--off">${inner}</div>`}${linksHtml}</li>`;
      }).join("")}</ol>`;

  const archiveHtml = archiveHits.length
    ? `<section class="archive-hits" aria-labelledby="h-arch-hits">
        <div class="page__head">
          <h2 class="section-title" id="h-arch-hits">${esc(t.archiveTitle(archiveHits.length))}</h2>
          <button type="button" class="btn btn--ghost" data-tune-radio>${icon("radio")}${esc(t.archiveTuneBtn)}</button>
        </div>
        <ul class="archive-list">${archiveHits.map((c) => {
          const performer = c.artist ? decode(String(c.artist).split("\n")[0]) : (c.composer || "");
          const locBook = localizeBook(decode(c.book || ""), "", lang);
          const metaLine = [performer, locBook, c.work_year].filter(Boolean).map(esc).join(" · ");
          const licUrl = safeUrl(c.licence_url);
          const srcUrl = safeUrl(c.page);
          const licHtml = c.licence
            ? (licUrl ? `<a class="licence-badge" href="${esc(licUrl)}" rel="noopener">${esc(c.licence)}</a>` : `<span class="licence-badge">${esc(c.licence)}</span>`)
            : "";
          return `<li class="archive-item">
            <div>
              <p class="track__what">${esc(decode(c.music || c.file || ""))}</p>
              ${metaLine ? `<p class="track__where">${metaLine}</p>` : ""}
            </div>
            <div class="archive-item__meta">
              ${licHtml}
              ${srcUrl ? `<a class="more" href="${esc(srcUrl)}" rel="noopener">${esc(t.source)}</a>` : ""}
            </div>
          </li>`;
        }).join("")}</ul>
      </section>`
    : "";

  out.innerHTML = scenesHtml + archiveHtml;
  ai.innerHTML = config.mixerApi ? `<section class="ai"><div class="ai__head">${icon("spark")}<h2 class="section-title">${esc(t.aiTitle)}</h2></div><p class="why__note">${esc(t.aiLead)}</p>
    <button type="button" class="btn btn--ghost" id="askAi">${icon("spark")}${esc(t.askAi)}</button><div id="aiRes"></div></section>` : "";
  $("#askAi")?.addEventListener("click", (e) => askAi(q, e.currentTarget));
}

async function askAi(q, btn) {
  const t = T(), box = $("#aiRes");
  btn.setAttribute("aria-busy", "true");
  btn.disabled = true;
  trackTelemetry("ai-mix-request", { lang });
  try {
    const r = await fetch(config.mixerApi, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ q, lang }) });
    const js = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(String(r.status)); e.apiMessage = typeof js.message === "string" ? js.message : ""; throw e; }
    const picks = (js.picks || []).map((p) => state.sceneById.get(p.id)).filter((s) => s && s.vid);
    trackTelemetry("find-search", { mode: "ai", scene_hits: picks.length, archive_hits: (js.wider || []).length });
    state.lastFind = { q, ids: picks.map((s) => s.id) };
    box.innerHTML = `${picks.length ? `<h3 class="section-title">${esc(t.aiPicks)}</h3><button type="button" class="btn btn--primary" data-action="find:0">${icon("play")}${esc(t.playFound)}</button>
      <ol class="tracks">${picks.map((s, i) => { const mp = musicParts(s); return `<li><button type="button" class="track" data-action="find:${i}"><span class="track__num">${i + 1}</span><span><span class="track__what">${esc(mp.title)}</span><span class="track__where">${esc(bookLine(s))}</span></span>${grade(s)}<span></span></button></li>`; }).join("")}</ol>` : ""}
      ${(js.wider || []).length ? `<h3 class="section-title">${esc(t.aiWider)}</h3><ul class="wider">${js.wider.map((w) => `<li><b>${esc(w.work)} — ${esc(w.artist)}</b><span>${esc(w.why)}${w.grade ? " · " + esc(t.grades[w.grade] || w.grade) : ""}</span>
        <a href="https://www.youtube.com/results?search_query=${encodeURIComponent(w.artist + " " + w.work)}" rel="noopener">${esc(t.searchYt)}</a></li>`).join("")}</ul>` : ""}`;
  } catch (e) {
    box.innerHTML = `<p class="notice">${esc((e && e.apiMessage) || t.aiBusy)}</p>`;
  } finally { btn.disabled = false; btn.removeAttribute("aria-busy"); }
}

async function renderCredits() {
  const el = views.credits, t = T();
  await loadCredits();
  const safe = safeUrl;
  const link = (u, text) => (safe(u) ? `<a href="${esc(safe(u))}" rel="noopener">${esc(text)}</a>` : `<span class="muted">—</span>`);
  const rows = (state.credits?.credits || []).map((c) => {
    const s = typeof c.scene === "number" ? state.sceneById.get(c.scene) : null;
    // radio layer 1 rules (js/radio-assoc.js): no synopsis, a book only where a truthful grade exists
    const rg = radioGrade(c, s);
    const locBook = rg ? sceneText(s).book : "";
    const gl = radioGradeLabel(rg, lang);
    return `<li class="credit"><div><p class="credit__what">${esc(creditTitle(c))}${gl ? ` <span class="muted">· ${esc(gl)}</span>` : ""}</p>
      <p class="credit__where">${[locBook, c.work_year].filter(Boolean).map(esc).join(" · ")}</p></div>
      <dl class="facts"><div><dt>${esc(t.artistL)}</dt><dd>${c.artist ? esc(String(c.artist).split("\n")[0]) : "—"}</dd></div>
      <div><dt>${esc(t.licence)}</dt><dd>${c.licence ? (safe(c.licence_url) ? link(c.licence_url, c.licence) : esc(c.licence)) : "—"}</dd></div>
      <div><dt>${esc(t.source)}</dt><dd>${link(c.page, t.source)}</dd></div>${c.file ? `<div><dt>${esc(t.fileL)}</dt><dd class="mono">${esc(c.file)}</dd></div>` : ""}</dl></li>`;
  }).join("");
  const m = radioMeta();
  el.innerHTML = `<a class="more" href="#air">${icon("back")}${esc(t.tabAir)}</a><div class="page__head"><div><h1 class="page__title" id="h-credits">${esc(t.creditsTitle)}</h1><p class="meta">${esc(t.creditsIntro)} <a href="#showcase">${esc(t.navShowcase)}</a></p></div></div>
    ${state.channel === "kids" ? "" : `<p class="meta" data-hill-showcase-credit>${esc(t.hillShowcaseCredit)}</p>`}
    ${renderCc0DatasetCardHtml(t)}
    ${rows ? `<ul class="credits">${rows}</ul>` : m.rec ? `<ul class="credits"><li class="credit"><div><p class="credit__what">${esc(m.rec)}</p><p class="credit__where">${esc([m.book, m.label].filter(Boolean).join(" · "))}</p></div>
      <dl class="facts"><div><dt>${esc(t.artistL)}</dt><dd>${esc(m.artist || "—")}</dd></div><div><dt>${esc(t.licence)}</dt><dd>${m.licence ? `<span class="licence-badge">${esc(m.licence)}</span>` : "—"}</dd></div></dl></li></ul>` : `<p class="notice is-empty">${esc(t.creditsEmpty)}</p>`}`;
}

async function loadPinnedShowcaseCatalogue(url, expectedSha256) {
  const response = await fetch(url, { cache: "no-cache" });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const bytes = await response.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const actualSha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (actualSha256 !== expectedSha256) throw new Error(`${url}: unexpected catalogue digest`);
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function loadShowcase() {
  return loadPinnedShowcaseCatalogue("data/showcase-iana-media-5becd8fd4d9c.json", "5becd8fd4d9c9d48eef8da9ed2a9244b24467a600473a8dc4f9cc2f2297adb01")
    .catch(() => loadPinnedShowcaseCatalogue("data/showcase-iana-media-890c59952e8a.json", "890c59952e8ad12fe052419fa96952a7af18c121ef1f78f69487c7b212a4cbd0"))
    .catch(() => loadPinnedShowcaseCatalogue("data/showcase-iana-media-103c04cce036.json", "103c04cce03603b404e4d6f0fd4a5c9a97917ffb886cfaeb1937c17600de3f1e"))
    .catch(() => state.showcase || ({ items: [] }));
}


let showcaseController = null;
let showcaseRender = 0;

async function renderShowcaseView() {
  const view = views.showcase;
  if (!view) return;
  const generation = ++showcaseRender;
  view.inert = true;
  view.setAttribute("aria-busy", "true");

  try {
    const manifest = await loadShowcase();
    if (generation !== showcaseRender || view.hidden) return;
    state.showcase = manifest;
    for (const media of view.querySelectorAll("audio, video")) {
      if (!media.paused) { try { media.pause(); } catch {} }
    }
    showcaseController = bindShowcaseActions(view, {
      getManifest: () => state.showcase || manifest,
      getLang: () => lang,
      T,
      r2MediaBase: config.r2MediaBase || "/media",
      onPauseStation: () => {
        if (state.mode === "live" && !state.paused) pauseLive();
        else if (radio.busy) radio.pause();
      },
    });
    view.innerHTML = renderShowcaseHtml(manifest, {
      lang,
      t: T(),
      filter: showcaseController?.getFilter?.() || "all",
      r2MediaBase: config.r2MediaBase || "/media",
    });
  } finally {
    if (generation === showcaseRender) {
      view.inert = false;
      view.removeAttribute("aria-busy");
    }
  }
}

function syncOnairPassAlong(isKids) {
  const box = $("#onairPassAlong");
  if (!box) return;
  if (isKids) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }
  box.innerHTML = renderPassAlongHtml(lang, T(), { idPrefix: "airPassAlong", isKids: false });
  box.hidden = false;
  bindPassAlongActions(box, { T });
}

function renderStudioView() {
  if (!views.studio) return;
  views.studio.innerHTML = renderStudioHtml(lang, T(), {
    stats: {
      scenes: state.catalog?.scenes?.length || 720,
      cc0Rows: 2017,
    },
  });
  bindStudioActions(views.studio, { getLang: () => lang, T });
}

views.about.addEventListener("keydown", (event) => {
  const details = views.about.querySelector("#tavrem-disclosure");
  if (!details) return;
  const downFromReference = html.dataset.device === "tv" && event.key === "ArrowDown"
    && event.target.matches('a[lang="art-x-tavrem"]');
  const closeDetails = event.key === "Escape" && details.open && details.contains(event.target);
  if (!downFromReference && !closeDetails) return;
  event.preventDefault();
  event.stopPropagation();
  if (closeDetails) details.open = false;
  details.querySelector("summary").focus();
});

function renderAbout() {
  views.about.innerHTML = renderAboutHtml(lang, T(), {
    scenes: state.catalog?.scenes?.length || 720,
    playlists: state.catalog?.playlists?.length || 31,
    archive: state.credits?.credits?.length,
    isKids: state.channel === "kids" || window.__pfKidsActive === true,
  });
  bindPassAlongActions(views.about, { T });
  bindSubscribeForm(views.about, {
    api: config.subscribeApi,
    getLang: () => lang,
    T,
    onTrack: (ev, d) => trackTelemetry(ev, d),
  });
}

/* ------------------------------------------------------------------ TV: 10-foot rail and D-pad control row */
function renderTvRail() {
  if (!state.tv) return;
  const a = state.air, t = T(), s = state.channel === "tv" ? a?.s : null;
  const m = radioMeta();
  const focused = document.activeElement?.dataset?.tv;
  const chLabel = state.channel === "kids" ? t.playingKids : state.channel === "radio" ? t.playingRadio : state.channel === "tv1948" ? t.playingTv1948 : a?.it.k === "jingle" ? (s ? `${t.jingle} · ${t.upNext.toLowerCase()}` : t.jingle) : t.playingTv;
  const tm = tv1948Meta();
  const nowLine = state.channel === "kids" ? (m.rec || t.kidsIdle) : state.channel === "radio" ? (m.rec || t.radioIdle) : state.channel === "tv1948" ? ((tm.exactT17 ? tm.title : tvHls.now?.title) || t.tv1948Idle) : s ? musicParts(s).title : a ? t.stingSub : "";
  const tv1948Sub = (tm.exactT17
    ? [tm.composer, tm.musicTitle, tm.performer, tm.licence]
    : [tm.composer || tm.performer, tm.musicTitle, tm.licence]).filter(Boolean).join(" · ") || t.tv1948Note;
  const transport = transportView(t);
  $("#tvRail").innerHTML = `<div class="tv-rail__top"><span class="tv-rail__station">${esc(t.stationName)}</span><time class="tv-rail__clock">${hhmm(nowS())}</time>${isTvUa ? "" : `<button class="tv-btn tv-rail__exit" data-tv="exit" type="button" aria-label="${esc(t.tvExit)}">${icon("exit")}${esc(t.tvExit)}</button>`}</div>
    <div class="onair__head"><span class="tv-rail__label">${esc(state.channel === "kids" ? "0+" : state.channel === "tv1948" ? "24/7" : a ? `${hhmm(a.block[0])}–${hhmm(a.block[1])}` : "")}</span><span class="stamp${transport.stamp}">${esc(transport.status)}</span></div>
    <p class="tv-rail__program">${esc(state.channel === "kids" ? programName(radio.program || kidsProgramNow()) : state.channel === "tv1948" ? t.tv1948 : a ? programName(a.block[2]) : "")}</p>
    <p class="tv-rail__label">${esc(chLabel)}</p>
    <p class="tv-rail__now">${esc(nowLine)}</p>
    ${s ? `<p class="tv-rail__book">${esc(bookLine(s))}</p><p class="tv-rail__scene">${esc(sceneText(s).scene)}</p>` : state.channel === "tv1948" ? `<p class="tv-rail__book">${esc(tv1948Sub)}</p>${tv1948FilmCredit(tm, "tv-rail__scene")}` : state.channel === "kids" ? `<p class="tv-rail__book">${esc(t.kidsNote)}</p>` : state.channel === "radio" && m.scene ? `<p class="tv-rail__book">${esc(bookLine(m.scene))}</p><p class="tv-rail__scene">${esc(radioGradeLabel(m.radioGrade, lang))}</p>` : state.channel === "radio" && m.rec ? `<p class="tv-rail__book">${esc([m.composer || m.artist, m.label, m.year, m.licence].filter(Boolean).join(" · "))}</p>` : ""}
    <div class="tv-rail__next" id="tvNext"></div>`;
  if (focused === "exit") $('#tvRail [data-tv="exit"]')?.focus();
  const tvNextBox = $("#tvNext");
  if (state.channel === "kids") {
    if (tvNextBox) {
      tvNextBox.innerHTML = `<p class="tv-rail__label">${esc(t.kidsScheduleTitle)}</p>` + KIDS_DAYPARTS.map((d) => `<p><time>${esc(d.time)}</time>${esc(programName(d.p))}</p>`).join("");
    }
  } else if (state.channel === "tv1948") {
    if (tvNextBox) tvNextBox.innerHTML = "";
  } else if (state.channel === "radio") {
    upcomingBlocks(nowS(), 3).then((blocks) => {
      const box = $("#tvNext");
      if (!box || state.channel !== "radio") return;
      box.innerHTML = blocks.length
        ? `<p class="tv-rail__label">${esc(t.radioScheduleTitle)}</p>` + blocks.map((b) => `<p><time>${hhmm(b[0])}</time>${esc(programName(b[2]))}</p>`).join("")
        : "";
    });
  } else {
    upcoming(nowS(), 2).then((list) => {
      const box = $("#tvNext");
      if (!box || state.channel !== "tv") return;
      box.innerHTML = `<p class="tv-rail__label">${esc(t.upNext)}</p>` + list.map((it) => { const sc = state.sceneById.get(it.s); return sc ? `<p><time>${hhmm(it.t)}</time>${esc(musicParts(sc).title)}</p>` : ""; }).join("");
    });
  }
}

function renderTvCtl() {
  if (!state.tv) return;
  const t = T(), focused = document.activeElement?.dataset?.tv;
  const transport = transportView(t);
  const k = html.dataset.skin;
  const chText = state.channel === "kids" ? t.kids : state.channel === "radio" ? t.radio : state.channel === "tv1948" ? t.tv1948 : t.tv;
  const audioControls = isAudioChannel() || (state.channel === "tv" && state.projector);
  const showLamp = audioControls || (state.channel === "tv1948" && tvHls.amM3u8);
  const showBg = (audioControls || state.channel === "tv1948") && radio.mayGraph();
  $("#tvCtl").innerHTML = `
    <button class="tv-btn tv-btn--primary" data-tv="play" type="button"${tuneUnavailable() ? " disabled" : ""}>${icon(transport.iconName)}${esc(transport.action)}</button>
    <button class="tv-btn" data-tv="channel" type="button">${icon(state.channel)}${esc(chText)} <small>${esc(t.tvChannel)}</small></button>
    <button class="tv-btn" data-tv="look" type="button">${esc(t["skinShort_" + k])} <small>${esc(t.tvLook)}</small></button>
    ${showLamp ? `<button class="tv-btn" data-tv="lamp" type="button">${esc(t["lamp_" + selectedTone()])} <small>${esc(t.lamp)}</small></button>` : ""}
    ${showBg ? `<button class="tv-btn" data-tv="bg" type="button">${icon("eq")}${esc(t["bgShort_" + radio.bgMode])} <small>${esc(t.tvBg)}</small></button>` : ""}
    <div class="tv-btn" data-tv="vol" role="slider" tabindex="0" aria-orientation="vertical" aria-label="${esc(t.volume)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(volumeCtl.get())}" aria-valuetext="${Math.round(volumeCtl.get())}%">${icon("vol")}${Math.round(volumeCtl.get())}% <small>▲▼</small></div>
    <button class="tv-btn" data-tv="scene" type="button">${icon("book")}${esc(t.tvScene)}</button>
    ${state.channel !== "kids" ? `<button class="tv-btn" data-tv="tavrem" type="button" aria-label="Tavrem" aria-haspopup="dialog" aria-controls="tavrem-preview">TAV</button>` : ""}
  `;
  $("#tvHint").textContent = t.tvHint;
  if (focused) $(`#tvCtl [data-tv="${focused}"]`)?.focus();
}

$("#tvRail").addEventListener("click", (e) => { if (e.target.closest('[data-tv="exit"]')) exitTv(); });
$("#tvCtl").addEventListener("click", (e) => {
  const b = e.target.closest("[data-tv]");
  if (!b) return;
  const act = b.dataset.tv;
  if (act === "play") $("#tuneBtn").click();
  else if (act === "channel") setChannel(CHANNELS[(CHANNELS.indexOf(state.channel) + 1) % CHANNELS.length]);
  else if (act === "look") setSkin(SKINS[(SKINS.indexOf(html.dataset.skin) + 1) % SKINS.length]);
  else if (act === "lamp") {
    const order = toneModes();
    setTone(order[(order.indexOf(selectedTone()) + 1) % order.length]);
  } else if (act === "bg") {
    if (!radio.mayGraph()) return;
    const prev = radio.bgMode;
    const nx = BG_MODES[(BG_MODES.indexOf(radio.bgMode) + 1) % BG_MODES.length];
    markEngaged();
    bgCtl.set(nx); radio.setBgMode(nx); tvHls.setBgMode(nx); save("bg", nx); noteFilterChange("bg", prev, nx); renderTvCtl();
  } else if (act === "scene") openSceneDialog();
  else if (act === "tavrem") openTavremPreview();
  else if (act === "exit") exitTv();
});

$("#tvCtl").addEventListener("keydown", (e) => {
  const b = e.target.closest('[data-tv="vol"]');
  if (!b || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
  e.preventDefault(); e.stopPropagation();
  const v = Math.max(0, Math.min(100, volumeCtl.get() + (e.key === "ArrowUp" ? 5 : -5)));
  markEngaged();
  volumeCtl.set(v);
  save(`volume:${state.channel}`, v);
  applyChannelVolume(v);
  renderTvCtl();
});

function whyDialogBody() {
  return whyBodyHtml({ includeLinks: false }) || `<p>${esc(T().whyRadioIdle)}</p>`;
}

function openSceneDialog() {
  if (state.dialogClose) return;
  const t = T();
  const box = document.createElement("div");
  box.className = "tv-dialog";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  box.setAttribute("aria-label", t.why);
  box.innerHTML = `<div class="tv-dialog__card"><p class="tv-rail__label">${esc(t.why)}</p><div class="tv-dialog__body">${whyDialogBody()}</div>
    <button class="tv-btn tv-btn--primary" type="button" data-close>${esc(t.tvExit)}</button></div>`;
  $("#air").append(box);
  const background = [];
  for (let branch = box; branch !== document.body; branch = branch.parentElement) {
    for (const sibling of branch.parentElement.children) {
      if (sibling !== branch && sibling instanceof HTMLElement && !sibling.hasAttribute("inert")) {
        sibling.setAttribute("inert", "");
        background.push(sibling);
      }
    }
  }
  const closeButton = box.querySelector("[data-close]");
  const close = ({ restoreFocus = true } = {}) => {
    state.dialogClose = null;
    box.remove();
    for (const sibling of background) sibling.removeAttribute("inert");
    if (restoreFocus) $('#tvCtl [data-tv="scene"]')?.focus();
  };
  closeButton.addEventListener("click", () => close());
  box.addEventListener("keydown", (event) => {
    // The scene dialog has one interactive control.
    if (event.key === "Tab") event.preventDefault();
  });
  state.dialogClose = close;
  closeButton.focus();
}

function enterTv() {
  rearPanel?.flipTo("front", { silent: true });
  if (!views.studio?.hidden) setTab("air");
  state.tv = true;
  html.dataset.device = "tv";
  $("#air").classList.add("tv");
  renderSharedFooter($("#siteFooter"), { lang, t: T(), legalPublished: config.legalPublished, isPreview, isKids: state.channel === "kids", isTv: true });
  renderTelemetrySlip();
  for (const el of document.querySelectorAll("#top, #tabs, #siteFooter, .skip")) el.inert = true;
  for (const el of document.querySelectorAll("#volume, #tuner, #deckToggle, #flipSetBtn, #lamp [role=radio], #bgEq [role=radio], #deckSkins [role=radio]")) el.tabIndex = -1;
  renderTvRail();
  renderTvCtl();
  requestAnimationFrame(() => {
    meters.refresh();
    if (state.tv && !document.activeElement?.closest?.("#tvCtl, #tvRail, .tv-dialog")) $('#tvCtl [data-tv="play"]')?.focus();
  });
  if (state.mode === "idle" && !state.tuneRequest) tuneIn({ auto: true }).then(() => renderTvCtl());
  clearInterval(state.tvClock);
  state.tvClock = setInterval(() => { const c = $(".tv-rail__clock"); if (c) c.textContent = hhmm(nowS()); }, 15000);
}

function exitTv() {
  if (!state.tv || isTvUa) return;
  state.dialogClose?.();
  state.tv = false;
  delete html.dataset.device;
  $("#air").classList.remove("tv");
  renderSharedFooter($("#siteFooter"), { lang, t: T(), legalPublished: config.legalPublished, isPreview, isKids: state.channel === "kids", isTv: false });
  renderTelemetrySlip();
  for (const el of document.querySelectorAll("#top, #tabs, #siteFooter, .skip")) el.inert = false;
  $("#volume").tabIndex = 0; $("#tuner").tabIndex = 0;
  if ($("#deckToggle")) $("#deckToggle").tabIndex = 0;
  if ($("#flipSetBtn")) $("#flipSetBtn").tabIndex = 0;
  renderSkins();
  syncToneControl();
  bgCtl.set(radio.bgMode);
  clearInterval(state.tvClock);
  if (location.hash === "#tv") history.replaceState(null, "", "#air");
  updateWake();
  route();
}

initSpatial(document, {
  onBack: () => {
    if (tavremPreview.open) { tavremPreview.close(); return true; }
    if (state.dialogClose) { state.dialogClose(); return true; }
    if (!isTvUa && state.tv) { exitTv(); return true; }
    return false;
  },
  onMediaKey: (key, code) => {
    if (key === "ChannelUp") {
      setChannel(CHANNELS[(CHANNELS.indexOf(state.channel) + 1) % CHANNELS.length]);
      return true;
    }
    if (key === "ChannelDown") {
      setChannel(CHANNELS[(CHANNELS.indexOf(state.channel) - 1 + CHANNELS.length) % CHANNELS.length]);
      return true;
    }
    if (key === "MediaPause" || key === "MediaStop" || code === 127) {
      pauseLive();
      return true;
    }
    if (key === "MediaPlay" || code === 126) {
      tuneIn();
      return true;
    }
    $("#tuneBtn").click();
    return true;
  },
});

/* ------------------------------------------------------------------ router (hash + clean pathname + 404) */
function setTab(name) {
  const leavingScene = name !== "air" && Boolean(state.dialogClose);
  if (leavingScene) state.dialogClose({ restoreFocus: false });
  if (telSession.viewName && telSession.viewName !== name && telSession.viewStartMs) {
    const dwell_s = Math.round((Date.now() - telSession.viewStartMs) / 1000);
    if (dwell_s >= 1) trackTelemetry("section-dwell", { view: telSession.viewName, dwell_s });
  }
  if (telSession.viewName !== name) {
    telSession.viewName = name;
    telSession.viewStartMs = Date.now();
  }
  if (name !== "air" && !views.air.hidden) {
    if (!isAudioChannel() && !state.paused && (state.tuneRequest || state.mode === "live")) pauseLive();
    else if (state.mode === "queue") player?.pauseVideo?.();
  }
  if (name !== "showcase" && views.showcase && !views.showcase.hidden) {
    for (const m of views.showcase.querySelectorAll("audio, video")) {
      if (!m.paused) { try { m.pause(); } catch {} }
    }
  }
  for (const [k, el] of Object.entries(views)) el.hidden = k !== name;
  if (leavingScene) $("#main").focus({ preventScroll: true });
  for (const a of document.querySelectorAll("[data-tab]")) {
    if (a.dataset.tab === name) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
}

function safeDecodeUri(raw) {
  try { return decodeURIComponent(raw); } catch { return raw; }
}

function resolveRouteTarget() {
  const rawHash = safeDecodeUri(location.hash.slice(1));
  if (rawHash) return rawHash;
  const cleanPath = safeDecodeUri(location.pathname).replace(/^\/+|\/+$/g, "");
  if (!cleanPath || cleanPath === "index.html") return "air";
  if (views[cleanPath]) return cleanPath;
  return "404";
}

async function route({ explicitHashChange = false } = {}) {
  const h = resolveRouteTarget();
  const [path, query] = h.split("?");
  const [tab, sub] = path.split("/");
  if (tab === "tv" && sub) {
    const qs = new URLSearchParams(query || "");
    const sec = cleanSec(qs.get("t"));
    setTab("air");
    await refreshAir();
    playClip(sub, sec, { fromRoute: true });
    return;
  }
  if (tab === "radio") { setTab("air"); await setChannel("radio", { fromRoute: true }); await refreshAir(); syncUrlState(); return; }
  if (tab === "kids") { setTab("air"); await setChannel("kids", { fromRoute: true }); await refreshAir(); syncUrlState(); return; }
  if (tab === "tv1948") { setTab("air"); await setChannel("tv1948", { fromRoute: true }); await refreshAir(); syncUrlState(); return; }
  if (tab === "tv" || (html.dataset.device === "tv" && !state.tv)) {
    setTab("air");
    if (tab === "tv" && state.channel !== "tv" && !params.get("channel")) await setChannel("tv", { fromRoute: true });
    await refreshAir();
    enterTv();
    syncUrlState();
    return;
  }
  const name = views[tab] ? tab : "404";
  if ((name === "studio" && (state.channel === "kids" || state.tv || html.dataset.device === "tv")) || (name === "showcase" && state.channel === "kids")) {
    setTab("air");
    await refreshAir();
    syncUrlState();
    return;
  }
  setTab(name);
  if (name === "air") {
    const fromInPageLink = !!state.inPageAirNav;
    state.inPageAirNav = false;
    if (explicitHashChange && !fromInPageLink && location.hash === "#air" && state.channel !== "tv") {
      await setChannel("tv", { fromRoute: true });
    }
    await refreshAir();
    syncUrlState({ preserveRootEmpty: true });
    return;
  }
  if (name === "shelf") { renderShelf(sub); syncUrlState(); return; }
  if (name === "find") { renderFind(query?.startsWith("q=") ? query.slice(2) : undefined); return; }
  if (name === "credits") await renderCredits();
  else if (name === "studio") renderStudioView();
  else if (name === "showcase") await renderShowcaseView();
  else if (name === "about") renderAbout();
  else if (name === "pricing") views.pricing.innerHTML = renderPricingHtml(lang, T());
  else if (name === "streams") {
    views.streams.innerHTML = renderStreamsHtml(lang, T(), { isKids: state.channel === "kids" || window.__pfKidsActive === true });
    bindStreamsActions(views.streams, { getLang: () => lang, T });
  }
  else if (name === "mcp") {
    views.mcp.innerHTML = renderMcpHtml(lang, T(), { isKids: state.channel === "kids" || window.__pfKidsActive === true });
    bindCopyActions(views.mcp, { T });
  }
  else if (name === "terms") views.terms.innerHTML = renderTermsHtml(lang, T(), { published: config.legalPublished, isPreview });
  else if (name === "privacy") renderPrivacyView();
  else if (name === "404") views["404"].innerHTML = renderNotFoundHtml(lang);
  syncUrlState();
}
// In-page "#air" links (wordmark, On-air tab, back links) return to the current channel;
// only a typed/bookmarked #air switches to TV.
document.addEventListener("click", (e) => {
  if (location.hash !== "#air" && e.target.closest?.('a[href="#air"]')) state.inPageAirNav = true;
}, true);
window.addEventListener("hashchange", () => { route({ explicitHashChange: true }); if (!state.tv) $("#main").focus({ preventScroll: true }); });

async function refreshAir() {
  clearTimeout(state.airTimer);
  state.air = await airNow(nowS());
  if (state.mode === "idle" && (!state.shown || ["standby", "warmup", "nosignal"].includes(state.shown.kind))) showCard("standby");
  renderAir();
  const it = state.air?.it;
  if (it) state.airTimer = setTimeout(() => { if (state.mode !== "live") refreshAir(); }, Math.max(1000, (it.t + it.d - nowS()) * 1000 + 250));
}

/* ------------------------------------------------------------------ boot */
(async function init() {
  applyLang();
  showCard("warmup");
  renderOnair();
  $("#h-onair").innerHTML = `<span class="skeleton" style="display:block;min-height:1em;width:70%"></span>`;
  if (DEMO === "warmup") return;
  let wait = 10;
  for (;;) {
    try {
      if (DEMO === "error") throw new Error("demo");
      await loadCore();
      break;
    } catch {
      showCard("nosignal", { wait });
      $("#onairNow").innerHTML = `<p class="notice notice--error is-error">${esc(T().netError)}</p><button class="btn btn--ghost" type="button" id="retryNow">${esc(T().retry)}</button>`;
      $("#h-onair").textContent = T().noSignal;
      if (DEMO === "error") return;
      await new Promise((r) => { const tm = setTimeout(r, wait * 1000); $("#retryNow")?.addEventListener("click", () => { clearTimeout(tm); r(); }); });
      wait = Math.min(60, wait * 2);
    }
  }
  refreshRadioCredits();
  if (!radio.title) radio.poll();
  if (!tvHls.now) tvHls.poll();
  await route();
  if (DEMO === "paused") { await tuneIn(); setTimeout(pauseLive, 600); }
  else if (DEMO === "radio") { await setChannel("radio"); await tuneIn(); }
  else if (DEMO === "kids") { await setChannel("kids"); await tuneIn(); }
  else if (DEMO === "tv1948") { await setChannel("tv1948"); await tuneIn(); }
  else if (["projector", "lost", "ident", "on", "play", "crtvideo"].includes(DEMO) && state.mode !== "queue") await tuneIn();
})();
