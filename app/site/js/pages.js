// Editorial pages (About, Pricing, Terms, Privacy, 404) & Resend Double Opt-In form.
// Editorial layout pacing (caption -> display H1 -> 65ch body).

import { esc, icon } from "./cards.js?v=2026-12-04a";
import { SHARED_LEGAL } from "./shared-legal.js?v=2026-12-14a";
import { renderPostApocNoteHtml, renderCc0DatasetCardHtml } from "./cabinet-extras.js?v=2026-12-04a";

const EMAIL_RE = /^[^\s@<>"'/\\]{1,64}@[^\s@<>"'./\\]+\.[^\s@<>"'/\\]{2,}$/;

// Shared Sisyphus-in-ouroboros vector art from sipyourdrink-ltd/legal (v1/not-found.json).
// Single ink (`currentColor`), zero raster images, identical across all SipYourDrink & author sites.
export function renderNotFoundArtSvg(cls = "nf__art") {
  const art = SHARED_LEGAL.notFound.art;
  const hc = art.headCircle;
  return `<svg class="${esc(cls)}" viewBox="${esc(art.viewBox)}" fill="none" aria-hidden="true" focusable="false">
  <path d="${esc(art.serpent)}" fill="currentColor" fill-rule="evenodd"/>
  <path d="${esc(art.head)}" fill="currentColor" fill-rule="evenodd"/>
  <path d="${esc(art.boulder)}" fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-width="3.2" stroke-linejoin="round"/>
  <path d="${esc(art.facets)}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="${esc(art.figure)}" fill="currentColor"/>
  <circle cx="${hc.cx}" cy="${hc.cy}" r="${hc.r}" fill="currentColor"/>
</svg>`;
}

export const NOT_FOUND_SVG = renderNotFoundArtSvg();

const REPO_URL = "https://github.com/sipyourdrink-ltd/patefona";
// Phosphor Icons v2 "github-logo" (MIT, credited in THIRD_PARTY.md).
const GITHUB_MARK_SVG = '<svg class="repo-plaque__icon" width="14" height="14" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" focusable="false"><path d="M216,104v8a56.06,56.06,0,0,1-48.44,55.47A39.8,39.8,0,0,1,176,192v40a8,8,0,0,1-8,8H104a8,8,0,0,1-8-8V216H72a40,40,0,0,1-40-40A24,24,0,0,0,8,152a8,8,0,0,1,0-16,40,40,0,0,1,40,40,24,24,0,0,0,24,24H96v-8a39.8,39.8,0,0,1,8.44-24.53A56.06,56.06,0,0,1,56,112v-8a58.14,58.14,0,0,1,7.69-28.32A59.78,59.78,0,0,1,69.07,28,8,8,0,0,1,76,24a59.75,59.75,0,0,1,48,24h24a59.75,59.75,0,0,1,48-24,8,8,0,0,1,6.93,4,59.74,59.74,0,0,1,5.37,47.68A58,58,0,0,1,216,104Z"/></svg>';

export function renderRepoPlaqueHtml(lang = "en", { card = false } = {}) {
  const aria = lang === "ru"
    ? "Исходный код на GitHub: sipyourdrink-ltd/patefona, Apache-2.0"
    : "Source code on GitHub: sipyourdrink-ltd/patefona, Apache-2.0";
  const cls = card ? "repo-plaque repo-plaque--card" : "repo-plaque";
  return `<a class="${cls}" href="${REPO_URL}" target="_blank" rel="noopener noreferrer" aria-label="${esc(aria)}">${GITHUB_MARK_SVG}<span>sipyourdrink-ltd/patefona</span><span class="repo-plaque__sep" aria-hidden="true">·</span><span>Apache-2.0</span></a>`;
}

export const SHARE_URL = "https://patefona.com";
export const SHARE_STRINGS = {
  en: {
    x: "Patefona: a free 24/7 radio station of 78 rpm records, mixed with music tied to scenes in novels, plus a late-1940s KVN-49 TV channel. No model picks the music. No ads, no sign-up.",
    threads: "Patefona is a free, non-commercial 24/7 radio station of 78 rpm records, mixed with music tied to scenes in novels. There is also a TV channel styled after a late-1940s KVN-49 set. No model picks the music. No ads, no sign-up: https://patefona.com",
    igCaption: "Patefona: a free, non-commercial 24/7 radio station of 78 rpm records, mixed with music tied to scenes in novels, plus a TV channel styled after a late-1940s KVN-49 set. No model picks the music. No ads, no sign-up.",
  },
  ru: {
    x: "Patefona: бесплатное радио 24/7 на пластинках 78 оборотов вперемешку с музыкой, связанной со сценами из книг, и телеканал под КВН-49 конца 1940-х. Музыку выбирает не модель. Без рекламы и регистрации.",
    threads: "Patefona: бесплатное некоммерческое радио 24/7 на пластинках 78 оборотов. Вперемешку с ними звучит музыка, связанная со сценами из книг. Есть и телеканал под КВН-49 конца сороковых. Музыку выбирает не модель. Без рекламы и регистрации: https://patefona.com",
    igCaption: "Patefona: бесплатное некоммерческое радио 24/7 на пластинках 78 оборотов вперемешку с музыкой, связанной со сценами из книг, и телеканал под КВН-49 конца сороковых. Музыку выбирает не модель. Без рекламы и регистрации.",
  },
};

function browserSupportsFileShare() {
  try {
    if (
      typeof navigator === "undefined" ||
      typeof navigator.share !== "function" ||
      typeof navigator.canShare !== "function" ||
      typeof File === "undefined"
    ) {
      return false;
    }
    return Boolean(navigator.canShare({ files: [new File([new Uint8Array([0])], "card.png", { type: "image/png" })] }));
  } catch {
    return false;
  }
}

export function renderPassAlongHtml(lang = "en", t = {}, { idPrefix = "passAlong", isKids = false, card = false } = {}) {
  if (isKids) return "";
  const isRu = lang === "ru";
  const langKey = isRu ? "ru" : "en";
  const s = SHARE_STRINGS[langKey];
  const pageTitle = (typeof document !== "undefined" && document.title) ? document.title : (t.docTitle || "Patefona");
  const encUrl = encodeURIComponent(SHARE_URL);
  const xHref = `https://x.com/intent/post?text=${encodeURIComponent(s.x)}&url=${encUrl}`;
  const liHref = `https://www.linkedin.com/sharing/share-offsite/?url=${encUrl}`;
  const rdHref = `https://www.reddit.com/submit?url=${encUrl}&title=${encodeURIComponent(pageTitle)}`;
  const fbHref = `https://www.facebook.com/sharer/sharer.php?u=${encUrl}`;
  const thHref = `https://www.threads.net/intent/post?text=${encodeURIComponent(s.threads)}`;

  const panelId = `${idPrefix}IgPanel`;
  const cardSrc = `/img/share-ig-1080x1350-${langKey}.png`;
  const cardDownloadName = `patefona-1080x1350-${langKey}.png`;
  const regionLabel = isRu ? "Поделиться станцией" : "Share the station";
  const rowLabel = isRu ? "Поделиться:" : "Share:";
  const shareAria = (net) => (isRu ? `Поделиться в ${net}` : `Share on ${net}`);
  const igAria = isRu ? "Поделиться в Instagram: подпись и карточка" : "Share on Instagram: caption and card";
  const copyBtnLabel = isRu ? "Скопировать подпись" : "Copy caption";
  const dlBtnLabel = isRu ? "Скачать карточку (1080×1350)" : "Download card (1080×1350)";
  const nativeBtnLabel = isRu ? "Поделиться карточкой…" : "Share card…";
  const nativeBtnHtml = browserSupportsFileShare()
    ? `<button type="button" class="btn btn--ghost" data-ig-native-share data-card-src="${esc(cardSrc)}" data-card-name="${esc(cardDownloadName)}"><span>${esc(nativeBtnLabel)}</span></button>`
    : "";

  const links = [
    ["X", xHref],
    ["LinkedIn", liHref],
    ["Reddit", rdHref],
    ["Facebook", fbHref],
    ["Threads", thHref],
  ]
    .map(([name, href]) => `<a class="pass-along__link" href="${esc(href)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(shareAria(name))}">${esc(name)}</a>`)
    .join('<span class="pass-along__sep" aria-hidden="true">·</span>');

  const cls = card ? "pass-along pass-along--card" : "pass-along";
  return `<div class="${cls}" role="region" aria-label="${esc(regionLabel)}">
    <div class="pass-along__row">
      <span class="pass-along__label">${esc(rowLabel)}</span>
      ${links}<span class="pass-along__sep" aria-hidden="true">·</span><button type="button" class="pass-along__btn" data-ig-toggle aria-expanded="false" aria-controls="${esc(panelId)}" aria-label="${esc(igAria)}">Instagram</button>
    </div>
    <div class="pass-along__panel" id="${esc(panelId)}" hidden>
      <p class="pass-along__caption">${esc(s.igCaption)}</p>
      <p class="pass-along__url"><code>patefona.com</code></p>
      <div class="pass-along__actions">
        <button type="button" class="btn btn--ghost" data-copy-text="${esc(s.igCaption)}"><span>${esc(copyBtnLabel)}</span></button>
        <a class="btn btn--ghost" href="${esc(cardSrc)}" download="${esc(cardDownloadName)}"><span>${esc(dlBtnLabel)}</span></a>
        ${nativeBtnHtml}
      </div>
    </div>
  </div>`;
}

export function bindPassAlongActions(root, { T }) {
  if (!root) return;
  bindCopyActions(root, { T });
  if (root._passAlongBound) return;
  root._passAlongBound = true;
  root.addEventListener("click", async (e) => {
    const toggleBtn = e.target.closest("[data-ig-toggle]");
    if (toggleBtn) {
      const panelId = toggleBtn.getAttribute("aria-controls");
      const panel = panelId ? root.querySelector(`#${typeof CSS !== "undefined" && CSS.escape ? CSS.escape(panelId) : panelId}`) : null;
      if (!panel) return;
      const nextOpen = panel.hidden;
      panel.hidden = !nextOpen;
      toggleBtn.setAttribute("aria-expanded", String(nextOpen));
      return;
    }
    const shareBtn = e.target.closest("[data-ig-native-share]");
    if (shareBtn) {
      const src = shareBtn.dataset.cardSrc;
      const name = shareBtn.dataset.cardName || "patefona.png";
      if (!src) return;
      try {
        const resp = await fetch(src, { credentials: "same-origin" });
        if (!resp.ok) return;
        const blob = await resp.blob();
        const file = new File([blob], name, { type: "image/png" });
        if (!navigator.canShare || !navigator.canShare({ files: [file] })) return;
        const pageTitle = (typeof document !== "undefined" && document.title) ? document.title : (T().docTitle || "Patefona");
        await navigator.share({ files: [file], title: pageTitle, url: SHARE_URL });
      } catch {
        // Silent by design: no share event, feature probe, or error is reported anywhere.
      }
    }
  });
}

export function renderSharedFooter(footerEl, { lang, t, legalPublished = false, isPreview = false, isKids = false, isTv = false }) {
  if (!footerEl) return;
  const credit = SHARED_LEGAL.footer.credit;
  const loc = credit.locales[lang] || credit.locales.en;
  const showDrafts = Boolean(legalPublished || SHARED_LEGAL.legalPublished || isPreview);

  const labelMap = {
    about: t.navAbout,
    studio: t.navStudio,
    showcase: t.navShowcase,
    streams: t.navStreams,
    mcp: t.navMcp,
    pricing: t.navPricing,
    credits: t.navCredits,
    terms: t.navTerms,
    privacy: t.navPrivacy,
    notFound: "404",
  };
  const hashHrefMap = {
    about: "#about",
    studio: "#studio",
    showcase: "#showcase",
    streams: "#streams",
    mcp: "#mcp",
    pricing: "#pricing",
    credits: "#credits",
    terms: "#terms",
    privacy: "#privacy",
    notFound: "#404",
  };

  // Start from sipyourdrink-ltd/legal bySite["patefona.com"] (About · Terms · Privacy · 404)
  // and keep Control Room (hidden in Kids 0+ and TV mode) + Showcase + For Cafés & Spaces + MCP + Pricing + Licences alongside About.
  const baseKeys = (SHARED_LEGAL.footer.links.bySite?.["patefona.com"] || SHARED_LEGAL.footer.links.default || []).map((x) => x.key);
  const orderedKeys = [];
  for (const k of baseKeys) {
    orderedKeys.push(k);
    if (k === "about") {
      if (!isKids && !isTv) orderedKeys.push("studio");
      if (!isKids) orderedKeys.push("showcase");
      orderedKeys.push("streams", "mcp", "pricing", "credits");
    }
  }
  const linksHtml = orderedKeys
    .filter((k, idx) => orderedKeys.indexOf(k) === idx)
    .filter((k) => showDrafts || (k !== "terms" && k !== "privacy"))
    .map((k) => `<a href="${esc(hashHrefMap[k] || `#${k}`)}"${k === "terms" ? ' id="footerTerms"' : k === "privacy" ? ' id="footerPrivacy"' : ""}>${esc(labelMap[k] || k)}</a>`)
    .join("");

  const ageBadge = isKids ? t.ageBadgeKids : t.ageBadge;
  const ageNote = isKids ? t.ageNoteKids : t.ageNote;
  const repoLine = isKids ? "" : `\n  <p class="site-footer__repo">${renderRepoPlaqueHtml(lang)}</p>`;
  // credit.locales.*.suffix stays in the generated legal snapshot; the footer renders prefix + link only.
  footerEl.innerHTML = `<p class="site-footer__note"><span>${esc(loc.prefix)} · </span><a href="${esc(credit.href)}" rel="noopener">${esc(credit.label)}</a> <span class="age-mark" title="${esc(ageNote)}">${esc(ageBadge)}</span></p>
  <nav class="site-footer__nav" id="footerNav" aria-label="${esc(t.footerNavAria)}">${linksHtml}</nav>${repoLine}`;
}

export function subscribeWidgetHtml(t) {
  return `<section class="prose-card sub-box" aria-labelledby="h-sub">
    <p class="eyebrow">${esc(t.subEyebrow)}</p>
    <h2 class="prose__h2" id="h-sub">${esc(t.subTitle)}</h2>
    <p class="prose__p">${esc(t.subLead)}</p>
    <form class="sub-form" id="subForm" novalidate>
      <label class="sub-form__label" for="subEmail">${esc(t.subLabel)}</label>
      <div class="sub-form__row">
        <input id="subEmail" name="email" type="email" autocomplete="email" inputmode="email" required placeholder="${esc(t.subPh)}">
        <button class="btn btn--primary" type="submit" id="subBtn">${esc(t.subBtn)}</button>
      </div>
      <p class="sub-form__msg" id="subMsg" role="status" aria-live="polite" hidden></p>
    </form>
  </section>`;
}

export function bindSubscribeForm(root, { api, getLang, T, onTrack }) {
  const form = root.querySelector("#subForm");
  if (!form || form._bound) return;
  form._bound = true;
  const input = form.querySelector("#subEmail");
  const btn = form.querySelector("#subBtn");
  const msg = form.querySelector("#subMsg");

  const showMsg = (text, kind) => {
    msg.hidden = false;
    msg.className = `sub-form__msg is-${kind}`;
    msg.textContent = text;
  };

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const t = T();
    const email = input.value.trim().toLowerCase();
    if (!EMAIL_RE.test(email)) {
      input.setAttribute("aria-invalid", "true");
      showMsg(t.subInvalid, "error");
      input.focus();
      return;
    }
    input.removeAttribute("aria-invalid");
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    btn.textContent = t.subBusy;
    msg.hidden = true;
    try {
      const r = await fetch(api, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, lang: getLang() }),
      });
      const js = await r.json().catch(() => ({}));
      if (r.status === 429) showMsg(t.subRate, "error");
      else if (r.status === 400) showMsg(t.subInvalid, "error");
      else if (r.ok && js.ok) {
        form.reset();
        onTrack?.("subscribe-submit", { lang: getLang() });
        showMsg(t.subDone, "success");
      } else if (r.ok && js.status === "noop") {
        onTrack?.("subscribe-submit", { lang: getLang(), preview: true });
        showMsg(t.subNoop, "info");
      } else {
        const isLocal = ["localhost", "127.0.0.1", ""].includes(location.hostname) || location.port !== "";
        showMsg(isLocal ? t.subNoop : t.subErr, isLocal ? "info" : "error");
      }
    } catch {
      // Offline / static preview without mixer running locally: surface transparent preview status on localhost, error on prod
      const isLocal = ["localhost", "127.0.0.1", ""].includes(location.hostname) || location.port !== "";
      showMsg(isLocal ? t.subNoop : t.subErr, isLocal ? "info" : "error");
    } finally {
      btn.disabled = false;
      btn.removeAttribute("aria-busy");
      btn.textContent = T().subBtn;
    }
  });
}

export function renderAboutHtml(lang, t, stats = {}) {
  const scenesN = stats.scenes || 720;
  const playlistsN = stats.playlists || 31;
  const archiveN = stats.archive;
  const isKids = Boolean(stats.isKids || (typeof window !== "undefined" && window.__pfKidsActive === true));
  const plaqueRu = isKids ? "" : `\n      <p class="prose__plaque">${renderRepoPlaqueHtml(lang, { card: true })}</p>`;
  const plaqueEn = isKids ? "" : `\n    <p class="prose__plaque">${renderRepoPlaqueHtml(lang, { card: true })}</p>`;
  if (lang === "ru") {
    return `<article class="prose">
      <a class="more" href="#air">${icon("back")}${esc(t.tabAir)}</a>
      <p class="eyebrow">Patefona · Литературное вещание</p>
      <h1 class="prose__h1" id="h-about">Музыка, которую слышат герои книг</h1>${plaqueRu}
      <p class="prose__lead">Патефона — круглосуточная литературная теле- и радиостанция. Каждая передача и каждая пластинка здесь привязаны к конкретной главе, сцене и цитате из книги.</p>

      <div class="prose__stats" role="list">
        <div class="stat-cell" role="listitem"><b>${scenesN}</b><span>книжных сцен с цитатами</span></div>
        <div class="stat-cell" role="listitem"><b>${playlistsN}</b><span>тематическая и книжная полка</span></div>
        ${archiveN ? `<div class="stat-cell" role="listitem"><b>${archiveN.toLocaleString("ru-RU")}</b><span>архивных пластинок в радиотеке</span></div>` : ""}
        <div class="stat-cell" role="listitem"><b>24 / 7</b><span>детерминированная сетка эфира</span></div>
      </div>

      <section class="prose__sec">
        <h2 class="prose__h2">Для кого эта станция?</h2>
        <p class="prose__p">Для моих любимых родителей, папы и мамы. И для ваших. И для их(них) детишек, и детишек их детишек. Ну и в целом, как водится, для людей.</p>
      </section>

      <section class="prose__sec">
        <h2 class="prose__h2">А если слушателей не будет?</h2>
        <p class="prose__p">Люди из SETI пятьдесят два года шлют радиосигналы в совершенно случайные участки космоса. Надеются, что слушатели найдутся. У нас, знаете ли, похожая ситуация, только шансов больше. Космос большой. Начнём с локальной ЦА.</p>
      </section>

      <section class="prose__sec">
        <h2 class="prose__h2">Как устроен эфир</h2>
        <p class="prose__p">Канал <strong>«EMPTY-V»</strong> синхронно по расписанию открывает видеозаписи из официального плеера YouTube ровно на той секунде, где сейчас идёт передача, а в паузах между номерами ставит позывные рубрик. Канал <strong>«EMPTY-V: 1948»</strong> круглосуточно передаёт наш собственный видеопоток раннего немого кино и хроники с кинескопной развёрткой КВН-49 (<code>tv.patefona.com</code>). Если ролик YouTube недоступен в вашей стране, автоматически включается резервный «кинопроектор» с цитатой на плёнке и живым звуком радио.</p>
        <p class="prose__p">Канал <strong>«Radio»</strong> ведёт собственный круглосуточный поток из записей в общественном достоянии (шеллак 78 об/мин после бережного декликинга) и музыки под свободными лицензиями Creative Commons. Переключатель тракта даёт мгновенный бесшовный переход между чистым потоком, ламповым окрасом и детекторным трактом «АМ 1926», а 6-каскадный <strong>Фоновый режим</strong> выносит звук «из головы в комнату» для чтения и работы.</p>
      </section>

      <section class="prose__sec">
        <h2 class="prose__h2">Оформление, приложения и собственные плееры</h2>
        <p class="prose__p">В оформлении — один бумажно-книжный шаблон на все сайты автора (при трёх местных вариантах корпуса и трёх эпохах на шкале). Как говаривал Козьма Прутков, зри в корень: станция гладко работает как устанавливаемое приложение Google Chrome и на телевизорах Android TV; отдельные нативные приложения для iOS и Android запланированы, но пока ждут свободных рук и ресурсов.</p>
        <p class="prose__p">Воспользуйтесь готовыми плейлистами <code>.m3u</code> в разделе <a href="#streams">${esc(t.navStreams)}</a>, если вашей милости будет угодно слушать нас во внешнем плеере, или напишите собственный — и мы скажем вам спасибо. Даже в эфире. Даже не голосом ИИ.</p>
      </section>

      <section class="prose__sec">
        <h2 class="prose__h2">Прозрачность и связь</h2>
        <p class="prose__p">Степень связи музыки с текстом помечена у каждой сцены открыто: <em>названо в тексте</em>, <em>цитата</em>, <em>экранизация</em>, <em>камео</em>, <em>вероятно</em> или <em>ассоциация</em>. Полный список источников и лицензий радиоэфира опубликован на странице <a href="#credits">${esc(t.credits)}</a>, витрина межпрограммных заставок и сигналов исторических часовых поясов с русскими и английскими текстами — в разделе <a href="#showcase">${esc(t.navShowcase)}</a>, а прямые ссылки потоков для VLC, кафе и читальных залов — в разделе <a href="#streams">${esc(t.navStreams)}</a>. Голоса дикторов и шумовые фактуры заставок синтезированы ИИ (ElevenLabs); танго-заставки — Suno.</p>
        ${renderPostApocNoteHtml(t)}
        <p class="prose__p"><strong>13+ / 0+:</strong> у нас нет формального возрастного оттиска, но основной эфир («EMPTY-V», «EMPTY-V: 1948», «Radio») явно <strong>13+</strong> — в книгах и сетке встречаются довоенное кабаре, жестокие баллады, нецензурная классика и едкие межпрограммные заставки. Для малышей работает отдельный бережный канал <strong>«Music Box 0+»</strong> на инструментальной классике и колыбельных (без рекламы и без телеметрии).</p>
        <p class="prose__p">Слушать Патефону можно бесплатно, без рекламной слежки и без подписки.</p>
        <p class="prose__p">Идеи, книги, пластинки и фотографии из кафе: <a href="mailto:studio@patefona.com">studio@patefona.com</a> (для Алекса). По вопросам авторских прав, атрибуции и приватности: <a href="mailto:concerns@patefona.com">concerns@patefona.com</a>.</p>
      </section>

      ${renderCc0DatasetCardHtml(t)}

      ${renderPassAlongHtml(lang, t, { idPrefix: "aboutPassAlong", card: true, isKids })}

      ${subscribeWidgetHtml(t)}
    </article>`;
  }

  return `<article class="prose">
    <a class="more" href="#air">${icon("back")}${esc(t.tabAir)}</a>
    <p class="eyebrow">Patefona · Literary Broadcasting</p>
    <h1 class="prose__h1" id="h-about">Music the characters heard</h1>${plaqueEn}
    <p class="prose__lead">Patefona is a 24-hour literary radio and television station. Every broadcast slot and recording is anchored to the exact book, chapter, and scene where that piece of music sounds.</p>

    <div class="prose__stats" role="list">
      <div class="stat-cell" role="listitem"><b>${scenesN}</b><span>book scenes with excerpts</span></div>
      <div class="stat-cell" role="listitem"><b>${playlistsN}</b><span>curated book & theme shelves</span></div>
      ${archiveN ? `<div class="stat-cell" role="listitem"><b>${archiveN.toLocaleString("en-US")}</b><span>archival pressings on radio</span></div>` : ""}
      <div class="stat-cell" role="listitem"><b>24 / 7</b><span>deterministic broadcast clock</span></div>
    </div>

    <section class="prose__sec">
      <h2 class="prose__h2">Who is this station for?</h2>
      <p class="prose__p">For my beloved parents, my dad and mum. And for yours. And for their (their'n) kiddos, and their kiddos' kiddos. And on the whole, as is customary, for people.</p>
    </section>

    <section class="prose__sec">
      <h2 class="prose__h2">What if nobody listens?</h2>
      <p class="prose__p">People at SETI have spent fifty-two years beaming radio signals into random patches of space, hoping somebody tunes in. Our situation is similar, in fairness, just with better odds. Space is big. We're starting with the local demographic.</p>
    </section>

    <section class="prose__sec">
      <h2 class="prose__h2">How the station works</h2>
      <p class="prose__p">The <strong>EMPTY-V</strong> channel cues performances inside the official YouTube player to the exact second of the published broadcast clock, framing them with station IDs between programmes. The <strong>EMPTY-V: 1948</strong> channel airs our own 24/7 KVN-49 kinescope HLS stream of public-domain silent cinema and early actualities (<code>tv.patefona.com</code>). Whenever a YouTube clip is region-blocked or missing, a standby film projector shows the literary intertitle while the live radio carries the sound.</p>
      <p class="prose__p">The <strong>Radio</strong> channel broadcasts our own continuous stream of restored 78 rpm public-domain shellac pressings and Creative Commons recordings. You can crossfade without a gap between Clean, Valve, and 1926 AM detector tone, or engage the 6-stage psychoacoustic <strong>Background Mode</strong> (My Room, Living Room, Cafe) designed for reading, writing, and long focus.</p>
    </section>

    <section class="prose__sec">
      <h2 class="prose__h2">House style, apps &amp; external players</h2>
      <p class="prose__p">The house style uses one warm paper-and-serif template across all the author's sites (with three cabinet layouts and three eras on the dial). Look to the root, as Kozma Prutkov said: it is built to run smoothly as an installable Google Chrome App and on Android TVs; native iOS and Android apps are planned, just resource-blocked for now.</p>
      <p class="prose__p">Use the <a href="#streams"><code>.m3u</code> playlists provided</a> if your graciousness would care to listen in an external player, or write your own — and we'll say thank you. Even on air. Even not in an AI voice.</p>
    </section>

    <section class="prose__sec">
      <h2 class="prose__h2">Provenance & contact</h2>
      <p class="prose__p">Every scene states how closely the music is tied to the page: <em>named in text</em>, <em>quoted</em>, <em>adaptation</em>, <em>cameo</em>, <em>likely</em>, or <em>association</em>. Full per-recording licences and sources live on <a href="#credits">${esc(t.credits)}</a>, station IDs, historic IANA meridian clocks, and KVN-49 bumpers with paired RU/EN scripts live on <a href="#showcase">${esc(t.navShowcase)}</a>, and direct stream URLs for VLC, cafés, and reading rooms are on <a href="#streams">${esc(t.navStreams)}</a>. Station announcer voices and jingle sound effects are AI-synthesised (ElevenLabs); tango station IDs are AI-synthesised (Suno).</p>
      ${renderPostApocNoteHtml(t)}
      <p class="prose__p"><strong>13+ / 0+:</strong> we carry no formal rating seal, yet the main dial (<strong>EMPTY-V</strong>, <strong>EMPTY-V: 1948</strong>, <strong>Radio</strong>) sits firmly at <strong>13+</strong> — pre-war literature, cabaret, murder ballads, and dry satirical TV spots air alongside the classics. For young listeners, tune to <strong>Music Box 0+</strong> for gentle instrumental classical and bedtime lullabies (zero ads, zero telemetry).</p>
      <p class="prose__p">Listening stays free, without ad-tech tracking or subscriptions.</p>
      <p class="prose__p">Creative ideas, book or record suggestions, and café photos: <a href="mailto:studio@patefona.com">studio@patefona.com</a> (to Alex). Rights, attribution, and privacy enquiries: <a href="mailto:concerns@patefona.com">concerns@patefona.com</a>.</p>
    </section>

    ${renderCc0DatasetCardHtml(t)}

    ${renderPassAlongHtml(lang, t, { idPrefix: "aboutPassAlong", card: true, isKids })}

    ${subscribeWidgetHtml(t)}
  </article>`;
}

export function renderPricingHtml(lang, t) {
  if (lang === "ru") {
    return `<article class="prose">
      <a class="more" href="#air">${icon("back")}${esc(t.tabAir)}</a>
      <p class="eyebrow">Тарифы · Некоммерческий проект</p>
      <h1 class="prose__h1" id="h-pricing">Фокус-покус!</h1>
      <p class="prose__lead">Если вы ожидали увидеть здесь цены, их тут нет. Проект некоммерческий и создан из любви к прекрасному.</p>

      <section class="prose__sec">
        <p class="prose__p">То есть слушать можно совершенно бесплатно (главное, не смывайте, пожалуйста, бумажные салфетки в туалет — у нас старые коммуникации).</p>
        <p class="prose__p">Если же вам было интересно, сколько денег приносит этот сайт, здесь вас тоже, вероятно, ждёт разочарование. Редакция трудится на чистом энтузиазме без ожиданий.</p>
      </section>

      <section class="prose__sec">
        <h2 class="prose__h2">Во сколько обходится станция</h2>
        <p class="prose__p">Если же, наконец, вам интересны технические и человеко-часовые подробности, то хостинг обходится примерно в $500 в год, а ИИ-ассистенты (код, брендинг, ресёрч, автоматизация и одежда эфира: джинглы, свиперы, лайнеры) — около $300 за первый месяц.</p>
        <dl class="cost-ledger">
          <div><dt>Хостинг и доставка потока</dt><dd>около $500 в год</dd></div>
          <div><dt>ИИ-ассистенты (код, брендинг, ресёрч, автоматизация и одежда эфира: джинглы, свиперы, лайнеры)</dt><dd>около $300 за 1-й месяц</dd></div>
          <div><dt>Подписка для слушателей</dt><dd>$0 · навсегда</dd></div>
        </dl>
        <p class="prose__p">Reaper, Waves — щедроты Киберпонедельника.<br>MOTU M2 — в копеечку, DT 770 Pro — бесценно.<br>Редактура и звукорежиссура — вложенный труд и отдача расходятся радикально.</p>
      </section>

      <section class="prose__sec">
        <h2 class="prose__h2">Как помочь</h2>
        <p class="prose__p">Если вы вспомнили книжную сцену, в которой звучит музыка, нашли неточность в карточке произведения или знаете архивную запись в общественном достоянии (или под лицензией CC0), пришлите находку через <a href="https://github.com/sipyourdrink-ltd/patefona" target="_blank" rel="noopener">GitHub</a> или напишите Алексу на <a href="mailto:studio@patefona.com">studio@patefona.com</a>. В эфире нет рекламы и спонсорских упоминаний. Источники и лицензии записей перечислены в разделе <a href="#credits">${esc(t.credits)}</a>. По вопросам авторских прав, атрибуции и официальных обращений работает адрес <a href="mailto:concerns@patefona.com">concerns@patefona.com</a>.</p>
        <p class="prose__p">Кафе, бары, книжные и читальные залы найдут прямые потоки в разделе <a href="#streams">${esc(t.navStreams)}</a>. Для залов предназначен поток <code>radio-world-warm.mp3</code>: записи, изданные до 1926 года, и музыка под свободными лицензиями. Правила публичного исполнения различаются по странам, поэтому это не юридическая гарантия: сверьтесь с местным авторским обществом, если оно у вас есть. Остальные потоки, включая кинескоп <code>live.m3u8</code> и «Music Box 0+» <code>radio-kids-warm.mp3</code>, там же. Часть записей в каждом радиопотоке, а в каталоге «Music Box 0+» около половины, идёт под лицензиями CC BY и CC BY-SA, которые требуют указывать авторов: заметная строка «Музыка: patefona.com/#credits» там, где звучит поток, — разумный способ это сделать. Если Патефона звучит у вас в зале, пришлите весточку или фотографию зала (без лиц гостей) Алексу на <a href="mailto:studio@patefona.com">studio@patefona.com</a>. Будьте добры.</p>
      </section>
    </article>`;
  }

  return `<article class="prose">
    <a class="more" href="#air">${icon("back")}${esc(t.tabAir)}</a>
    <p class="eyebrow">Pricing · Non-commercial</p>
    <h1 class="prose__h1" id="h-pricing">Ta-da!</h1>
    <p class="prose__lead">If you expected to see prices here, there aren't any. This is a non-commercial project built out of affection for beautiful things.</p>

    <section class="prose__sec">
      <p class="prose__p">Which means you can use the site completely free of charge (just please don't flush paper towels: the pipes are old).</p>
      <p class="prose__p">If you were curious how much money this site brings in, another disappointment awaits. The editorial desk runs on pure enthusiasm and no expectations.</p>
    </section>

    <section class="prose__sec">
      <h2 class="prose__h2">What it actually costs to run</h2>
      <p class="prose__p">If, finally, you came for the technical and person-hour details: servers and streaming run about $500 a year, and AI assistants (code, branding, research, automation, and station imaging: jingles, sweepers, liners) came to around $300 for the first month.</p>
      <dl class="cost-ledger">
        <div><dt>Servers &amp; stream delivery</dt><dd>~$500 / year</dd></div>
        <div><dt>AI assistants (code, branding, research, automation &amp; station imaging: jingles, sweepers, liners)</dt><dd>~$300 in month one</dd></div>
        <div><dt>Listener pass</dt><dd>$0 · always</dd></div>
      </dl>
      <p class="prose__p">Reaper, Waves — Cyber Monday generous.<br>MOTU M2 — pricey, DT 770 Pro — priceless.<br>Editorial &amp; sound engineering — effort and reward diverge drastically.</p>
    </section>

    <section class="prose__sec">
      <h2 class="prose__h2">How to help</h2>
      <p class="prose__p">If you recall a scene in a book where music plays, spot a catalogue error, or know a public-domain or CC0 archival recording that belongs on the shelf, open an issue on <a href="https://github.com/sipyourdrink-ltd/patefona" target="_blank" rel="noopener">GitHub</a> or write to Alex at <a href="mailto:studio@patefona.com">studio@patefona.com</a>. The streams carry no advertising and no sponsor mentions. Recording sources and licences are listed on <a href="#credits">${esc(t.credits)}</a>. For copyright inquiries, attribution questions, and takedown notices, write to <a href="mailto:concerns@patefona.com">concerns@patefona.com</a>.</p>
      <p class="prose__p">Cafés, bookshops, galleries, and reading rooms will find the direct streams on <a href="#streams">${esc(t.navStreams)}</a>. The feed meant for venues is <code>radio-world-warm.mp3</code>: recordings published before 1926 and free-licensed tracks. Rules on playing music in public differ by country, so this is not a legal warranty; check with your local collecting society where one applies. The other feeds, including the kinescope <code>live.m3u8</code> and Music Box 0+ <code>radio-kids-warm.mp3</code>, are on the same page. Some recordings on every radio feed, and about half of the Music Box 0+ catalogue, are under CC BY or CC BY-SA licences, which require credit: a visible line such as “Music: patefona.com/#credits” where the stream plays is a reasonable way to give it. If the station is playing in your space, feel free to send a note or a photo of the room (without guests' faces) to Alex at <a href="mailto:studio@patefona.com">studio@patefona.com</a>. Be kind.</p>
    </section>
  </article>`;
}

export const DIRECT_STREAMS = [
  {
    id: "radio-warm",
    url: "https://patefona.com/radio-warm.mp3",
    spec: "128 kbps MP3 · Icecast",
    en: { title: "Radio · Valve / Warm", note: "Tuned for room & ceiling speakers — gentle harmonic warmth and tamed upper presence." },
    ru: { title: "Radio · Ламповый / Тёплый", note: "Готовый баланс для колонок в зале и кофейне — мягкая середина без резких верхов." },
  },
  {
    id: "radio-clean",
    url: "https://patefona.com/radio.mp3",
    spec: "128 kbps MP3 · Icecast",
    en: { title: "Radio · Clean", note: "Uncoloured archival transfer for hi-fi systems, headphones, or your own room EQ." },
    ru: { title: "Radio · Чистый", note: "Прямой реставрированный поток без лампового окраса — для собственной акустики и эквалайзера." },
  },
  {
    id: "radio-world-warm",
    url: "https://patefona.com/radio-world-warm.mp3",
    spec: "128 kbps MP3 · Icecast",
    en: { title: "Radio (World) · Pre-1926 recordings", note: "Pre-1926 archival recordings and open-licensed works with warm room voicing — writers are checked against the applicable copyright term; report any error to concerns@patefona.com." },
    ru: { title: "Radio (Мир) · Записи до 1926 г.", note: "Архивные записи до 1926 г. и открытые лицензии с тёплым окрасом — авторы проверяются по сроку охраны; о любой неточности пишите на concerns@patefona.com." },
  },
  {
    id: "tv-audio",
    url: "https://tv.patefona.com/tv/audio.m3u8",
    m3uHref: "https://tv.patefona.com/tv/patefona-tv-audio.m3u",
    spec: "128 kbps AAC · HLS",
    en: { title: "EMPTY-V: 1948 · Audio", note: "Audio-only accompaniment from the 24/7 early-cinema reel (frame-synced with EMPTY-V: 1948)." },
    ru: { title: "EMPTY-V: 1948 · Аудио", note: "Звуковая дорожка круглосуточного киносеанса без видеопотока (синхронна с «EMPTY-V: 1948»)." },
  },
  {
    id: "tv-live",
    url: "https://tv.patefona.com/tv/live.m3u8",
    m3uHref: "https://tv.patefona.com/tv/patefona-tv.m3u",
    spec: "4:3 Video · HLS",
    en: { title: "EMPTY-V: 1948 · KVN-49 Kinescope", note: "Silent cinema & early actualities framed in 1948 phosphor raster — built for wall projectors and mute screens." },
    ru: { title: "EMPTY-V: 1948 · Кинескоп КВН-49", note: "Раннее немое кино и хроника 4:3 в кинескопной развёртке — для проектора на стену или экрана в зале." },
  },
  {
    id: "radio-kids-warm",
    url: "https://patefona.com/radio-kids-warm.mp3",
    m3uHref: "https://patefona.com/patefona-kids.m3u",
    spec: "0+ · 128 kbps MP3 · Warm",
    en: { title: "Music Box 0+ · Warm", note: "Gentle instrumental classical, celesta & bedtime lullabies (-18 LUFS music-box bus)." },
    ru: { title: "Music Box 0+ · Тёплый", note: "Инструментальная классика, челеста и колыбельные (бережный тракт шкатулки -18 LUFS)." },
  },
  {
    id: "radio-kids-clean",
    url: "https://patefona.com/radio-kids.mp3",
    m3uHref: "https://patefona.com/patefona-kids.m3u",
    spec: "0+ · 128 kbps MP3 · Clean",
    en: { title: "Music Box 0+ · Clean", note: "Uncoloured -18 LUFS clean feed of gentle instrumental classical, celesta & bedtime lullabies." },
    ru: { title: "Music Box 0+ · Чистый", note: "Прямой чистый поток (-18 LUFS) инструментальной классики, челесты и колыбельных без окраса." },
  },
];

export const COMBINED_M3U_URL = "https://patefona.com/patefona-streams.m3u";

export function refreshListenDirectory(root, lang, kidsOnly) {
  const list = root.querySelector("[data-listen-directory]");
  if (!list) return;
  const previews = [...root.querySelectorAll("[data-d115-preview]")];
  const previewHadFocus = kidsOnly && previews.some(row => row.contains(document.activeElement));
  for (const row of previews) row.hidden = kidsOnly;
  const adult = [...list.querySelectorAll("[data-adult-listing]")];
  if (!kidsOnly) {
    if (!adult.length) list.insertAdjacentHTML("afterbegin", renderListenDirectoryGroups(lang, false));
    return;
  }
  const needsFocus = previewHadFocus || adult.some(card => card.contains(document.activeElement));
  for (const card of adult) card.remove();
  if (needsFocus) list.querySelector("a")?.focus({ preventScroll: true });
}

export function renderStreamsHtml(lang, t, { isKids = false } = {}) {
  const isRu = lang === "ru";
  const historicalSignalsCredit = isRu
    ? "Исторические сигналы времени: голоса и звуковые эффекты созданы ИИ (ElevenLabs)"
    : "Historical time signals: AI-generated voices and sound effects (ElevenLabs)";
  const showcaseLink = `<a href="#showcase">${esc(t.navShowcase)}</a>`;
  const monroviaPreview = isRu
    ? `Записи «Монровия, 1972» пока доступны только в витрине «${showcaseLink}».`
    : `The Monrovia 1972 recordings are currently available only as previews in ${showcaseLink}.`;
  const cards = DIRECT_STREAMS.map((s) => {
    const loc = isRu ? s.ru : s.en;
    const dlControl = s.m3uHref
      ? `<a class="btn btn--ghost" href="${esc(s.m3uHref)}" download>${icon("dl")}<span>${esc(t.downloadM3u)}</span></a>`
      : `<button type="button" class="btn btn--ghost" data-m3u-id="${esc(s.id)}">${icon("dl")}<span>${esc(t.downloadM3u)}</span></button>`;
    return `<li class="stream-card">
      <div class="stream-card__head">
        <div>
          <h3 class="stream-card__title">${esc(loc.title)}</h3>
          <p class="stream-card__note">${esc(loc.note)}</p>
          ${s.adultRadio ? `<p class="stream-card__note">${esc(historicalSignalsCredit)}</p>
          <p class="stream-card__note" data-d115-preview${isKids ? " hidden" : ""}>${monroviaPreview}</p>` : ""}
        </div>
        <span class="licence-badge">${esc(s.spec)}</span>
      </div>
      <div class="stream-card__bar">
        <code class="stream-card__url">${esc(s.url)}</code>
        <div class="stream-card__btns">
          <button type="button" class="icon-btn" data-copy-link="${esc(s.url)}" aria-label="${esc(t.copyLink)}: ${esc(loc.title)}" title="${esc(t.copyLink)}">${icon("link")}</button>
          <button type="button" class="btn btn--ghost" data-copy-url="${esc(s.url)}">${icon("copy")}<span>${esc(t.copyUrl)}</span></button>
          ${dlControl}
        </div>
      </div>
    </li>`;
  }).join("");

  if (isRu) {
    return `<article class="prose">
      <a class="more" href="#air">${icon("back")}${esc(t.tabAir)}</a>
      <p class="eyebrow">Прямые потоки · VLC · Sonos · Проектор</p>
      <h1 class="prose__h1" id="h-streams">В кафе, книжную лавку и зал</h1>
      <p class="prose__lead">Потоки открытого достояния и свободных лицензий — без рекламы и без DRM. Вставьте ссылку в VLC, сетевой ресивер, Raspberry Pi или проектор.</p>

      <p><a class="btn btn--primary" href="${esc(COMBINED_M3U_URL)}" download="patefona-streams.m3u">${icon("dl")}${esc(t.downloadAllM3u)}</a></p>

      <ul class="stream-list">${cards}</ul>
      ${renderListenElsewhereHtml(isRu, isKids)}

      <section class="prose__sec">
        <h2 class="prose__h2">Google Chrome App, Android TV и свои плееры</h2>
        <p class="prose__p">Зри в корень, как учил Козьма Прутков: веб-версия устанавливается как самостоятельное приложение Google Chrome и управляется пультом на Android TV; нативные приложения для iOS и Android запланированы, но пока упираются в ресурсы. Берите <code>.m3u</code>-плейлисты выше, если вашей милости угодно слушать эфир во внешнем плеере, или напишите свой собственный — и мы скажем вам спасибо. Даже в эфире. Даже не голосом ИИ.</p>
      </section>

      <section class="prose__sec">
        <h2 class="prose__h2">Памятка для залов и заведений</h2>
        <p class="prose__p">В прямых потоках авторы каждого произведения проверяются по сроку охраны, а открытые лицензии и источники указаны в разделе <a href="#credits">${esc(t.credits)}</a> (без рекламы и без DRM; о любой неточности пишите на <a href="mailto:concerns@patefona.com">concerns@patefona.com</a>). Для кафе и других публичных пространств выберите подходящий региональный поток и проверьте местные условия публичного исполнения и условия конкретных лицензий. Географический фильтр станции не является универсальным разрешением на публичное использование записей.</p>
        <p class="prose__p">Если Патефона звучит у вас в кофейне, книжном магазине, мастерской или читальном зале — пришлите, пожалуйста, одну фотографию на <a href="mailto:studio@patefona.com">studio@patefona.com</a> (для Алекса). Нам будет очень тепло знать, где крутятся эти пластинки. Будьте добры.</p>
        <p class="prose__p">Правовые вопросы, атрибуция и поддержка инфраструктурой: <a href="mailto:concerns@patefona.com">concerns@patefona.com</a>.</p>
      </section>
    </article>`;
  }

  return `<article class="prose">
    <a class="more" href="#air">${icon("back")}${esc(t.tabAir)}</a>
    <p class="eyebrow">Direct feeds · VLC · Sonos · Wall Projector</p>
    <h1 class="prose__h1" id="h-streams">For Cafés &amp; Spaces</h1>
    <p class="prose__lead">Public-domain &amp; open-licensed streams, no ads, no DRM. Paste any address below straight into VLC, MPD, a network streamer, or a silent wall projector in a bookshop, studio, or café.</p>

    <p><a class="btn btn--primary" href="${esc(COMBINED_M3U_URL)}" download="patefona-streams.m3u">${icon("dl")}${esc(t.downloadAllM3u)}</a></p>

    <ul class="stream-list">${cards}</ul>
    ${renderListenElsewhereHtml(isRu, isKids)}

    <section class="prose__sec">
      <h2 class="prose__h2">Chrome App, Android TV &amp; custom players</h2>
      <p class="prose__p">Look to the root, as Kozma Prutkov said — Patefona installs cleanly as a standalone Google Chrome App and runs with D-pad remotes on Android TVs, while native iOS and Android apps are planned (currently resource-blocked). Use the <code>.m3u</code> playlists above if your graciousness would care to listen in an external player, or write your own — and we'll say thank you. Even on air. Even not in an AI voice.</p>
    </section>

    <section class="prose__sec">
      <h2 class="prose__h2">A gentle note on public spaces</h2>
      <p class="prose__p">On direct streams, each work's writers are checked against the applicable copyright term and open licences are listed on <a href="#credits">${esc(t.credits)}</a> (no ads, no DRM; report any mistake to <a href="mailto:concerns@patefona.com">concerns@patefona.com</a>). For cafés and other public spaces, choose the appropriate regional stream and check local public-performance requirements and the terms of the recordings' licences. The station's geographic filter is not a universal permission for public use.</p>
      <p class="prose__p">If you put Patefona on in your café, bookshop, gallery, or reading room, we would love to see a photo — send a note to <a href="mailto:studio@patefona.com">studio@patefona.com</a> (to Alex). Be kind.</p>
      <p class="prose__p">Rights, attribution, or in-kind infrastructure enquiries: <a href="mailto:concerns@patefona.com">concerns@patefona.com</a>.</p>
    </section>
  </article>`;
}

export function bindStreamsActions(root, { getLang, T }) {
  if (!root || root._streamsBound) return;
  root._streamsBound = true;

  const downloadBlob = (filename, body) => {
    const blob = new Blob([body], { type: "audio/x-mpegurl;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 400);
  };

  root.addEventListener("click", async (e) => {
    const copyBtn = e.target.closest("[data-copy-url]");
    if (copyBtn) {
      const url = copyBtn.dataset.copyUrl;
      const span = copyBtn.querySelector("span");
      try { await navigator.clipboard.writeText(url); } catch {}
      if (span) {
        span.textContent = T().copiedUrl;
        setTimeout(() => { span.textContent = T().copyUrl; }, 1600);
      }
      return;
    }
    const oneBtn = e.target.closest("[data-m3u-id]");
    if (oneBtn) {
      const item = DIRECT_STREAMS.find((x) => x.id === oneBtn.dataset.m3uId);
      if (!item) return;
      const title = (getLang() === "ru" ? item.ru : item.en).title;
      downloadBlob(`patefona-${item.id}.m3u`, `#EXTM3U\n#EXTINF:-1,Patefona — ${title}\n${item.url}\n`);
      return;
    }
    if (e.target.closest("[data-m3u-all]")) {
      const lines = ["#EXTM3U"];
      for (const item of DIRECT_STREAMS) {
        const title = (getLang() === "ru" ? item.ru : item.en).title;
        lines.push(`#EXTINF:-1,Patefona — ${title}`, item.url);
      }
      downloadBlob("patefona-streams.m3u", lines.join("\n") + "\n");
    }
  });
}

function linkifyLegalText(text) {
  let out = esc(text);
  out = out.replace(/\b([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/g, '<a href="mailto:$1">$1</a>');
  out = out.replace(/\b(https:\/\/[^\s)<>;]+[^.,;:\s)<>;])/g, '<a href="$1" rel="noopener">$1</a>');
  out = out.replace(/(^|\s)(#(?:credits|privacy|terms|streams|mcp|about|find|shelf|showcase))\b/g, '$1<a href="$2">$2</a>');
  return out;
}

function renderCanonicalLegalDoc(doc, lang, t, { headingId, extraTopHtml = "", bannerHtml = "" } = {}) {
  const loc = doc?.locales?.[lang] || doc?.locales?.[doc?.defaultLocale || "en"];
  if (!loc) return "";
  const secs = (loc.sections || []).map((sec) => {
    const ps = (sec.paragraphs || []).map((p) => `<p class="prose__p">${linkifyLegalText(p)}</p>`).join("");
    const bs = Array.isArray(sec.bullets) && sec.bullets.length
      ? `<ul class="prose__list">${sec.bullets.map((b) => `<li>${linkifyLegalText(b)}</li>`).join("")}</ul>`
      : "";
    return `<section class="prose__sec" id="${esc(sec.id || "")}">
      <h2 class="prose__h2">${esc(sec.heading)}</h2>
      ${ps}${bs}
    </section>`;
  }).join("");
  return `<article class="prose" dir="${esc(loc.dir || "ltr")}">
    <a class="more" href="#air">${icon("back")}${esc(t.tabAir)}</a>
    ${bannerHtml}
    <p class="eyebrow">${esc(loc.eyebrow)}</p>
    <h1 class="prose__h1" id="${esc(headingId)}">${esc(loc.title)}</h1>
    <p class="meta">${esc(loc.updatedLabel)}</p>
    ${extraTopHtml}
    ${secs}
  </article>`;
}

export function renderTermsHtml(lang, t, { published = false, isPreview = false } = {}) {
  const isPub = Boolean(published || SHARED_LEGAL.legalPublished);
  if (!isPub && !isPreview) {
    return `<article class="prose">
      <a class="more" href="#air">${icon("back")}${esc(t.tabAir)}</a>
      <p class="eyebrow">${esc(t.navTerms)}</p>
      <h1 class="prose__h1" id="h-terms">${lang === "ru" ? "Условия готовятся к публикации" : "Terms of Use — In Review"}</h1>
      <p class="prose__p">${lang === "ru" ? "Текст проходит финальную юридическую проверку перед публикацией. Связь: " : "The final text is completing legal review prior to publication. Contact: "}<a href="mailto:concerns@patefona.com">concerns@patefona.com</a>.</p>
    </article>`;
  }

  const banner = !isPub ? `<p class="notice">${esc(t.draftBadge)}</p>` : "";
  if (SHARED_LEGAL.terms?.locales) {
    return renderCanonicalLegalDoc(SHARED_LEGAL.terms, lang, t, { headingId: "h-terms", bannerHtml: banner });
  }
  if (lang === "ru") {
    return `<article class="prose">
      <a class="more" href="#air">${icon("back")}${esc(t.tabAir)}</a>
      ${banner}
      <p class="eyebrow">Условия · patefona.com</p>
      <h1 class="prose__h1" id="h-terms">Условия использования</h1>
      <p class="meta">Редакция: 2026-11-30 (черновик к ревью 02.12.2026)</p>

      <section class="prose__sec">
        <h2 class="prose__h2">Область действия</h2>
        <p class="prose__p">Настоящие условия регулируют использование некоммерческого культурного сайта <strong>patefona.com</strong>, его расписаний, радиопотоков (<code>/radio.mp3</code>, <code>/radio-warm.mp3</code>), поиска по книжной полке (<code>/api/mix</code>) и подписки на обновления (<code>/api/subscribe</code>). Оператор сайта — Alex Chernysh (Хайфа, Израиль).</p>
      </section>

      <section class="prose__sec">
        <h2 class="prose__h2">Медиаконтент и авторские права</h2>
        <p class="prose__p">Видеоролики на канале EMPTY-V и на «Полке» воспроизводятся напрямую через официальный встроенный плеер YouTube (<code>youtube-nocookie.com</code>) в строгом соответствии с правилами YouTube API без проксирования, скачивания или наложения модифицирующих слоёв поверх плеера. Все права на видео принадлежат их правообладателям.</p>
        <p class="prose__p">В собственных радиопотоках авторы каждого произведения проверяются по сроку охраны, а источники и открытые лицензии опубликованы в разделе <a href="#credits">${esc(t.credits)}</a> (о любой неточности можно сообщить на <a href="mailto:concerns@patefona.com">concerns@patefona.com</a>). Краткие литературные цитаты приводятся в библиографических и справочно-просветительских целях. Голоса дикторов и звуковые эффекты синтезированы (ElevenLabs), танго-позывные — Suno, а короткие эфирные заставки «EMPTY-V: 1948» используют сгенерированные ИИ видео, голос и звуковые эффекты (помечены как таковые).</p>
      </section>

      <section class="prose__sec">
        <h2 class="prose__h2">Правила пользования и отказ от гарантий</h2>
        <p class="prose__p">Станция предоставляется бесплатно по принципу «как есть» (as is). Запрещены высокочастотный парсинг, обход лимитов API и отправка вредоносного трафика. Применимое право — право Государства Израиль (компетентные суды г. Хайфа). Вопросы и обращения правообладателей: <a href="mailto:concerns@patefona.com">concerns@patefona.com</a>.</p>
      </section>
    </article>`;
  }

  return `<article class="prose">
    <a class="more" href="#air">${icon("back")}${esc(t.tabAir)}</a>
    ${banner}
    <p class="eyebrow">Terms · patefona.com</p>
    <h1 class="prose__h1" id="h-terms">Terms of Use</h1>
    <p class="meta">Draft dated 2026-11-30 (scheduled for Legal review 2026-12-02)</p>

    <section class="prose__sec">
      <h2 class="prose__h2">Scope</h2>
      <p class="prose__p">These terms cover <strong>patefona.com</strong>, a non-commercial cultural station operated by Alex Chernysh (Haifa, Israel), including its web player, public-domain/open-licensed radio streams (<code>/radio.mp3</code>, <code>/radio-warm.mp3</code>), published schedules, shelf search (<code>/api/mix</code>), and optional email updates (<code>/api/subscribe</code>).</p>
    </section>

    <section class="prose__sec">
      <h2 class="prose__h2">Media & copyright</h2>
      <p class="prose__p">TV channel and Shelf videos play directly via the official YouTube embed player (<code>youtube-nocookie.com</code>) without proxying, downloading, or placing modifying overlays over the video frame. Rights to embedded videos remain with their respective owners.</p>
      <p class="prose__p">On our own radio streams, each work's writers are checked against the applicable copyright term and open-licensed sources are listed on <a href="#credits">${esc(t.credits)}</a> (report any mistake to <a href="mailto:concerns@patefona.com">concerns@patefona.com</a>). Short book excerpts appear for bibliographic and critical context. Station announcer voices and SFX are AI-synthesised (ElevenLabs), tango IDs are AI-synthesised (Suno), and the short EMPTY-V: 1948 station bumpers use AI-generated picture, voice, and SFX (labelled as such).</p>
    </section>

    <section class="prose__sec">
      <h2 class="prose__h2">Acceptable use, warranty & governing law</h2>
      <p class="prose__p">Listen, share, and link freely. High-rate scraping, API flooding, and abusive traffic are rate-limited and blocked per IP. The site is provided as is without warranty. Governed by the law of the State of Israel (venue: courts of Haifa). Enquiries & takedown notices: <a href="mailto:concerns@patefona.com">concerns@patefona.com</a>.</p>
    </section>
  </article>`;
}

export function renderTelemetrySlipHtml(t) {
  return `<div class="telemetry-slip__inner">
    <div class="telemetry-slip__copy">
      <p class="eyebrow" id="telemetryEyebrow">${esc(t.telEyebrow)}</p>
      <p class="telemetry-slip__text">${esc(t.telBody)}</p>
    </div>
    <div class="telemetry-slip__actions">
      <button type="button" class="btn btn--ghost" data-tel-choice="granted">${esc(t.telAccept)}</button>
      <button type="button" class="btn btn--ghost" data-tel-choice="declined">${esc(t.telDecline)}</button>
      <a class="more" href="#privacy">${esc(t.telDetails)}</a>
      <button type="button" class="telemetry-slip__close" data-tel-dismiss aria-label="${esc(t.telDismissAria)}" title="${esc(t.telDismissAria)}">×</button>
    </div>
  </div>`;
}

export function renderPrivacyHtml(lang, t, { published = false, isPreview = false, telemetryState = null, analyticsOff = false, dntActive = false } = {}) {
  const statusLabel = telemetryState === "granted"
    ? t.privStatusGranted
    : telemetryState === "declined"
      ? t.privStatusDeclined
      : telemetryState === "dismissed"
        ? t.privStatusDismissed
        : t.privStatusDefault;
  const isGranted = telemetryState === "granted" && !analyticsOff && !dntActive;
  const badgeCls = isGranted ? "stamp stamp--live" : "stamp";
  const toggleBtnText = telemetryState === "granted" ? t.privBtnDisable : t.privBtnEnable;

  const baseStatusLabel = dntActive
    ? t.privBaseGpc
    : analyticsOff
      ? t.privBaseOff
      : t.privBaseOn;
  const baseBadgeCls = (!analyticsOff && !dntActive) ? "stamp" : "stamp stamp--paused";
  const baseBtnText = analyticsOff ? t.privBaseBtnOn : t.privBaseBtnOff;

  const controlCard = `<section class="prose-card privacy-ctl" aria-labelledby="h-priv-ctl">
    <div class="privacy-ctl__head">
      <p class="eyebrow" id="h-priv-ctl">${esc(t.privCtlEyebrow)}</p>
      <span class="${badgeCls}" id="privacyTelStatus">${esc(statusLabel)}</span>
    </div>
    <div class="privacy-ctl__bar">
      <p class="meta">${lang === "ru"
        ? "Управляет локальной настройкой patefona:telemetry (ст. 6(1)(a) и ст. 7(3) GDPR). По умолчанию выключено."
        : "Controls patefona:telemetry locally in your browser (GDPR Art. 6(1)(a) & Art. 7(3) withdrawal parity)."}</p>
      <button type="button" class="btn btn--ghost" id="privacyTelToggle" data-tel-toggle>${esc(toggleBtnText)}</button>
    </div>
    <div class="privacy-ctl__head privacy-ctl__sub">
      <p class="eyebrow" id="h-priv-base">${esc(t.privBaseEyebrow)}</p>
      <span class="${baseBadgeCls}" id="privacyBaseStatus">${esc(baseStatusLabel)}</span>
    </div>
    <div class="privacy-ctl__bar">
      <p class="meta">${lang === "ru"
        ? "Управляет patefona:analytics_off / umami:disabled (также автоматически соблюдаются сигналы браузера GPC и Do Not Track)."
        : "Toggles patefona:analytics_off & umami:disabled immediately (browser GPC and Do Not Track signals are honoured automatically)."}</p>
      <button type="button" class="btn btn--ghost" id="privacyBaseToggle" data-analytics-toggle>${esc(baseBtnText)}</button>
    </div>
  </section>`;

  const isPub = Boolean(published || SHARED_LEGAL.legalPublished);
  if (!isPub && !isPreview) {
    return `<article class="prose">
      <a class="more" href="#air">${icon("back")}${esc(t.tabAir)}</a>
      <p class="eyebrow">${esc(t.navPrivacy)}</p>
      <h1 class="prose__h1" id="h-privacy">${lang === "ru" ? "Политика приватности готовится к публикации" : "Privacy Policy — In Review"}</h1>
      ${controlCard}
      <p class="prose__p">${lang === "ru" ? "Текст проходит финальную юридическую проверку перед публикацией. Связь: " : "The final text is completing legal review prior to publication. Contact: "}<a href="mailto:concerns@patefona.com">concerns@patefona.com</a>.</p>
    </article>`;
  }

  const banner = !isPub ? `<p class="notice">${esc(t.draftBadge)}</p>` : "";
  if (SHARED_LEGAL.privacy?.locales) {
    return renderCanonicalLegalDoc(SHARED_LEGAL.privacy, lang, t, { headingId: "h-privacy", extraTopHtml: controlCard, bannerHtml: banner });
  }
  if (lang === "ru") {
    return `<article class="prose">
      <a class="more" href="#air">${icon("back")}${esc(t.tabAir)}</a>
      ${banner}
      <p class="eyebrow">Приватность · patefona.com</p>
      <h1 class="prose__h1" id="h-privacy">Приватность</h1>
      <p class="meta">Редакция: 2026-11-30 (черновик к ревью 02.12.2026)</p>

      ${controlCard}

      <section class="prose__sec">
        <h2 class="prose__h2">1. Пассивный первый визит: ноль cookie, ноль localStorage, ноль отпечатков</h2>
        <p class="prose__p">На <strong>patefona.com</strong> нет рекламных сетей, Google Analytics, пикселей соцсетей, записи сессий и снятия аппаратных/браузерных отпечатков (никаких canvas/WebGL/SHA-хешей устройства). При пассивном открытии сайта мы не показываем баннеров и <strong>не записываем ни одного ключа в <code>localStorage</code> или cookie</strong>.</p>
        <p class="prose__p">Для базового подсчёта посещаемости и контроля доступности (законный интерес, ст. 6(1)(f) GDPR) используется наш собственный экземпляр Umami в ЕС (<code>analytics.alexchernysh.com</code>, ежедневно ротируемая серверная соль, без межсуточного ID). Фильтр <code>patefonaBeforeSend</code> принудительно очищает <code>?query</code> и <code>#hash</code> до отправки (поисковые запросы <code>#find?q=…</code> никогда не попадают в Umami) и автоматически отключает отправку при сигналах браузера <code>Global Privacy Control (GPC)</code> или <code>Do Not Track</code>, а также по кнопке возражения (ст. 21 GDPR) выше.</p>
        <p class="prose__p">Только когда вы сами переключаете элементы станции (эфир, канал, корпус, эпоху, тему, язык, тембр или громкость), ваши настройки (<code>patefona:skin</code>, <code>patefona:variant</code>, <code>patefona:theme</code>, <code>patefona:lang</code>, <code>patefona:channel</code>, <code>patefona:lamp</code>, <code>patefona:bg</code>, <code>patefona:volume</code>) и булев признак взаимодействия <code>patefona:engaged = 1</code> (без счётчика визитов и меток времени) сохраняются локально в вашем браузере.</p>
      </section>

      <section class="prose__sec">
        <h2 class="prose__h2">2. Добровольная статистика прослушивания (ст. 6(1)(a) GDPR)</h2>
        <p class="prose__p">Разрешить или отклонить статистику прослушивания можно в любой момент переключателем на странице «Приватность» (<code>#privacy</code>); отдельного запроса сайт не показывает. Без явного выбора ничего не отправляется.</p>
        <p class="prose__p">Только при явном согласии (<code>patefona:telemetry = "granted"</code>) отправляются короткие перечислимые события о режимах плеера: <code>listen-start</code>, <code>listen-dwell</code>, <code>stream-play</code>, <code>channel-switch</code>, <code>track-skip</code>, <code>filter-change</code> / <code>filter-keep</code>, <code>shelf-open</code> / <code>shelf-play</code>, <code>section-dwell</code> и счётчик совпадений <code>find-search</code> / <code>ai-mix-request</code> / <code>subscribe-submit</code> (только короткие коды режимов и числа — <strong>никаких текстов поисковых запросов, свободного текста или адресов почты</strong>).</p>
      </section>

      <section class="prose__sec">
        <h2 class="prose__h2">3. Почта, ИИ-куратор, оператор и права</h2>
        <p class="prose__p"><strong>Подписка на новости (Resend, США, double opt-in):</strong> ввод почты доброволен; мы отправляем одно письмо с 24-часовой HMAC-ссылкой подтверждения и бессрочной ссылкой отписки в один клик (при переходе по ссылке подписанный параметр проходит по HTTPS через Cloudflare/Caddy, но сервер приложения логирует только путь без query-строки и без e-mail).</p>
        <p class="prose__p"><strong>Литературный подбор с ИИ (<code>/api/mix</code>):</strong> срабатывает только по кнопке «Подобрать по смыслу»; нормализованный текст запроса (до 200 символов, без IP-адреса, cookie и идентификаторов сессии) передаётся в <strong>OpenRouter, Inc. (США)</strong> для подбора книжных сцен и кешируется на нашем сервере в ЕС (<code>cache.jsonl</code>) исключительно по нормализованной строке запроса, чтобы не вызывать модель повторно. Пожалуйста, не вводите личные данные в строку литературного поиска.</p>
        <p class="prose__p"><strong>Оператор и права (GDPR / Закон Израиля о защите приватности):</strong> оператор — Alex Chernysh (частное лицо, Хайфа, Израиль; <em>Sip Your Drink</em> — незарегистрированное студийное имя, а не компания или юрлицо, независимо от домена <code>sipyourdrink.ltd</code> и организации <code>sipyourdrink-ltd</code> на GitHub). Хостинг — Netcup (ЕС), защита сети — Cloudflare, встроенный ТВ-плеер — <code>youtube-nocookie.com</code> (Google). Доступ, исправление, удаление и возражение (ответ в течение 30 дней): <a href="mailto:concerns@patefona.com">concerns@patefona.com</a>.</p>
      </section>
    </article>`;
  }

  return `<article class="prose">
    <a class="more" href="#air">${icon("back")}${esc(t.tabAir)}</a>
    ${banner}
    <p class="eyebrow">Privacy · patefona.com</p>
    <h1 class="prose__h1" id="h-privacy">Privacy</h1>
    <p class="meta">Draft dated 2026-11-30 (scheduled for Legal review 2026-12-02)</p>

    ${controlCard}

    <section class="prose__sec">
      <h2 class="prose__h2">1. Passive Visit 1: zero cookies, zero localStorage, zero fingerprinting</h2>
      <p class="prose__p"><strong>patefona.com</strong> runs zero ad networks, zero Google Analytics, zero Meta pixels, zero session replay, and zero canvas/WebGL/hardware SHA fingerprinting. On a passive first visit, we show no banners and <strong>write zero keys to <code>localStorage</code>, <code>sessionStorage</code>, or cookies</strong>.</p>
      <p class="prose__p">For baseline audience and outage measurement (legitimate interest, GDPR Art. 6(1)(f)), our self-hosted EU Umami instance (<code>analytics.alexchernysh.com</code>, daily-rotating server salt, no cross-day visitor ID) counts aggregate pageviews only. An inline <code>patefonaBeforeSend</code> guard strips all <code>?query</code> and <code>#hash</code> fragments before transmission (so <code>#find?q=…</code> searches can never reach Umami) and drops all requests automatically whenever browser <code>Global Privacy Control (GPC)</code> or <code>Do Not Track</code> is enabled, or when you click the Art. 21 switch above.</p>
      <p class="prose__p">Only when you actively use a station control (Tune in, channel, cabinet, era, theme, language, tone, or volume) does your browser store your requested UI preferences (<code>patefona:skin</code>, <code>patefona:variant</code>, <code>patefona:theme</code>, <code>patefona:lang</code>, <code>patefona:channel</code>, <code>patefona:lamp</code>, <code>patefona:bg</code>, <code>patefona:volume</code>) plus a capped boolean flag <code>patefona:engaged = 1</code> (never an incrementing visit counter or timestamp, never transmitted).</p>
    </section>

    <section class="prose__sec">
      <h2 class="prose__h2">2. Optional listening notes (GDPR Art. 6(1)(a))</h2>
      <p class="prose__p">You can enable or decline listening notes at any time with the switch on the Privacy page (<code>#privacy</code>); the site shows no prompt for it. Without an explicit choice nothing is sent.</p>
      <p class="prose__p">Only when explicitly granted (<code>patefona:telemetry = "granted"</code>) do we send short finite enum/count events: <code>listen-start</code>, <code>listen-dwell</code>, <code>stream-play</code>, <code>channel-switch</code>, <code>track-skip</code>, <code>filter-change</code> / <code>filter-keep</code>, <code>shelf-open</code> / <code>shelf-play</code>, <code>section-dwell</code>, and match counts on <code>find-search</code> / <code>ai-mix-request</code> / <code>subscribe-submit</code> (finite mode codes and integer counts only — <strong>never raw search queries, book/scene free text, or email addresses</strong>).</p>
    </section>

    <section class="prose__sec">
      <h2 class="prose__h2">3. Email dispatches, AI curation, controller &amp; rights</h2>
      <p class="prose__p"><strong>Email dispatches (Resend, US, double opt-in):</strong> providing your email is voluntary; entering it sends one 24-hour HMAC-signed confirmation link and a non-expiring one-click unsubscribe link (clicking confirmation/unsubscribe traverses HTTPS at our Cloudflare/Caddy edge, while our application server logs request path + status code only, stripping query strings and email addresses).</p>
      <p class="prose__p"><strong>AI shelf curation (<code>/api/mix</code>):</strong> runs only when you press “Curate with AI”. Normalised literary queries (≤200 chars, stripped of IP address, cookies, and session identifiers) are sent to <strong>OpenRouter, Inc. (US)</strong> to match catalogue scenes and cached on our EU server (<code>cache.jsonl</code>) by normalised query text alone so repeat lookups do not re-call the model. Please do not enter personal data into the literary search box.</p>
      <p class="prose__p"><strong>Controller &amp; statutory rights (GDPR &amp; Israeli PPL):</strong> operated by Alex Chernysh, an individual in Haifa, Israel (<em>Sip Your Drink</em> is an unincorporated studio name of Alex Chernysh and not a registered company or limited-liability entity, notwithstanding the <code>sipyourdrink.ltd</code> domain and <code>sipyourdrink-ltd</code> GitHub organization handle). Infrastructure runs on Netcup (EU) behind Cloudflare; playing TV videos loads <code>youtube-nocookie.com</code> (Google). Access, rectification, erasure, objection, or consent-withdrawal requests (answered within 30 days): <a href="mailto:concerns@patefona.com">concerns@patefona.com</a>.</p>
    </section>
  </article>`;
}

export function bindPrivacyActions(root, { getTelemetry, setTelemetry, getAnalyticsOff, setAnalyticsOff }) {
  const telBtn = root?.querySelector("[data-tel-toggle]");
  if (telBtn && !telBtn._bound) {
    telBtn._bound = true;
    telBtn.addEventListener("click", () => {
      const next = getTelemetry() === "granted" ? "declined" : "granted";
      setTelemetry(next);
    });
  }
  const baseBtn = root?.querySelector("[data-analytics-toggle]");
  if (baseBtn && !baseBtn._bound) {
    baseBtn._bound = true;
    baseBtn.addEventListener("click", () => {
      setAnalyticsOff(!getAnalyticsOff());
    });
  }
}

export function renderMcpHtml(lang, t, { isKids = false } = {}) {
  const isRu = lang === "ru";
  const kidsActive = Boolean(isKids || (typeof window !== "undefined" && window.__pfKidsActive === true));
  const plaqueRu = kidsActive ? "" : `\n      <p class="prose__plaque">${renderRepoPlaqueHtml(lang, { card: true })}</p>`;
  const plaqueEn = kidsActive ? "" : `\n    <p class="prose__plaque">${renderRepoPlaqueHtml(lang, { card: true })}</p>`;
  const mcpEndpoint = "https://mcp.patefona.com/mcp";
  const claudeCmd = "claude mcp add --transport http patefona https://mcp.patefona.com/mcp";
  const cursorCfg = encodeURIComponent(JSON.stringify({ url: mcpEndpoint }));
  const cursorHref = `cursor://anysphere.cursor-deeplink/mcp/install?name=patefona&config=${cursorCfg}`;
  const jsonCfg = JSON.stringify({ mcpServers: { patefona: { type: "http", url: mcpEndpoint } } }, null, 2);

  const promptText = isRu
    ? "Подключись к https://mcp.patefona.com/mcp (или прочитай https://patefona.com/SKILL.md) и настрой эфир Патефоны на моём телевизоре / колонках / компьютере."
    : "Connect to https://mcp.patefona.com/mcp (or read https://patefona.com/SKILL.md) and set up Patefona on my TV / speakers / computer.";

  if (isRu) {
    return `<article class="prose">
      <a class="more" href="#air">${icon("back")}${esc(t.tabAir)}</a>
      <p class="eyebrow">Model Context Protocol · Streamable HTTP · SKILL.md</p>
      <h1 class="prose__h1" id="h-mcp">Для ИИ-агентов и MCP</h1>${plaqueRu}
      <p class="prose__lead">Патефону можно подключить к Claude, Cursor, Codex, Antigravity или любому MCP-клиенту одной строкой — без ключей и регистрации. Ваш агент сам найдёт колонки или телевизор в локальной сети, подберёт поток под чтение или кофейню и покажет, какая книга и глава сейчас в эфире.</p>

      <section class="stream-card">
        <div class="stream-card__head">
          <div>
            <h2 class="stream-card__title">Промпт в один клик</h2>
            <p class="stream-card__note">Для настройки устройств в локальной сети рекомендуем Claude Code. Промпт можно отправить и другому ассистенту, который может подключиться к <code>mcp.patefona.com</code> или прочитать <code>SKILL.md</code>.</p>
          </div>
          <span class="licence-badge">Zero Auth</span>
        </div>
        <pre class="code-block">${esc(promptText)}</pre>
        <div class="stream-card__btns">
          <button type="button" class="btn btn--primary" data-copy-text="${esc(promptText)}">${icon("copy")}<span>${esc(t.copyAgentPrompt)}</span></button>
          <a class="btn btn--ghost" href="/SKILL.md" download="SKILL.md">${icon("dl")}<span>${esc(t.downloadSkillMd)}</span></a>
          <a class="btn btn--ghost" href="${esc(cursorHref)}">${icon("ext")}<span>${esc(t.installCursor)}</span></a>
        </div>
      </section>

      <section class="stream-card">
        <div class="stream-card__head">
          <div>
            <h2 class="stream-card__title">Подключение MCP-сервера</h2>
            <p class="stream-card__note">В Claude Code используйте команду ниже. Для другого совместимого MCP-клиента можно скопировать JSON.</p>
            <p class="stream-card__note">Stateless JSON-RPC 2.0 по адресу <code>${esc(mcpEndpoint)}</code> (протоколы <code>2025-06-18</code>, <code>2025-03-26</code>).</p>
          </div>
          <span class="licence-badge">HTTP POST</span>
        </div>
        <pre class="code-block">${esc(claudeCmd)}</pre>
        <div class="stream-card__btns">
          <button type="button" class="btn btn--ghost" data-copy-text="${esc(claudeCmd)}">${icon("copy")}<span>${esc(t.copyClaudeCli)}</span></button>
          <button type="button" class="btn btn--ghost" data-copy-text="${esc(jsonCfg)}">${icon("copy")}<span>${esc(t.copyMcpJson)}</span></button>
        </div>
        <pre class="code-block">${esc(jsonCfg)}</pre>
      </section>

      <section class="prose__sec">
        <h2 class="prose__h2">Восемь инструментов сервера</h2>
        <dl class="cost-ledger">
          <div><dt><code>now_playing(region?)</code> — живой трек на Radio, фильм на «EMPTY-V: 1948» и текущая книжная цитата с главой</dt><dd>Read-only</dd></div>
          <div><dt><code>setup_device(device, stream?, background_mode?)</code> — команды автопоиска в LAN и запуска на Android TV (ADB), Chromecast, Apple TV/HomePod, Sonos/WiiM, Home Assistant, Smart TV и macOS/Linux/Windows (с 6-каскадным FFmpeg <code>-af</code> Фоновым режимом)</dt><dd>10 платформ</dd></div>
          <div><dt><code>list_streams()</code> — все прямые MP3, HLS и <code>.m3u</code> потоки с кодеками и громкостью LUFS</dt><dd>все потоки</dd></div>
          <div><dt><code>search_archive(query, decade?, program?, limit?)</code> — поиск по архиву записей и книжных сцен</dt><dd>записи и сцены</dd></div>
          <div><dt><code>get_schedule(hours?, program?)</code> — расписание передач и номеров на ближайшие часы</dt><dd>24 / 7</dd></div>
          <div><dt><code>curate_for_activity(activity_or_mood)</code> — рекомендация потока, комнатного пресета EQ и книжной полки под занятие</dt><dd>Куратор</dd></div>
          <div><dt><code>get_broadcast_receipt(date?, scope?)</code> — криптографическая квитанция суточного эфира <code>run-receipt/v1</code> и ссылка проверки</dt><dd>Ed25519</dd></div>
          <div><dt><code>verify_day_receipt(date?, scope?)</code> — независимая сверка хеш-цепочек и подписи квитанции по публичному ключу</dt><dd>DSSE</dd></div>
        </dl>
        <p class="prose__p">Машиночитаемые карточки обнаружения: <a href="/.well-known/mcp.json"><code>/.well-known/mcp.json</code></a>, <a href="/.well-known/agent-skills/index.json"><code>/.well-known/agent-skills/index.json</code></a>, <a href="/SKILL.md"><code>/SKILL.md</code></a> и <a href="/llms.txt"><code>/llms.txt</code></a>.</p>
      </section>

      ${renderCc0DatasetCardHtml(t)}
    </article>`;
  }

  return `<article class="prose">
    <a class="more" href="#air">${icon("back")}${esc(t.tabAir)}</a>
    <p class="eyebrow">Model Context Protocol · Streamable HTTP · SKILL.md</p>
    <h1 class="prose__h1" id="h-mcp">MCP &amp; AI Agents</h1>${plaqueEn}
    <p class="prose__lead">Connect Claude, Cursor, Codex, Antigravity, or any MCP-capable agent to Patefona in one click — zero API keys, zero auth. Your agent can discover TVs and speakers on your LAN, launch the late-1940s KVN-49 kinescope or warm shellac stream with 6-stage room EQ, and look up the exact book chapter and quote on air.</p>

    <section class="stream-card">
      <div class="stream-card__head">
        <div>
          <h2 class="stream-card__title">1-Click Prompt for Your AI Agent</h2>
          <p class="stream-card__note">We recommend Claude Code for local device setup. You can also paste this prompt into another assistant that can connect to <code>mcp.patefona.com</code> or read <code>SKILL.md</code>.</p>
        </div>
        <span class="licence-badge">Zero Auth</span>
      </div>
      <pre class="code-block">${esc(promptText)}</pre>
      <div class="stream-card__btns">
        <button type="button" class="btn btn--primary" data-copy-text="${esc(promptText)}">${icon("copy")}<span>${esc(t.copyAgentPrompt)}</span></button>
        <a class="btn btn--ghost" href="/SKILL.md" download="SKILL.md">${icon("dl")}<span>${esc(t.downloadSkillMd)}</span></a>
        <a class="btn btn--ghost" href="${esc(cursorHref)}">${icon("ext")}<span>${esc(t.installCursor)}</span></a>
      </div>
    </section>

    <section class="stream-card">
      <div class="stream-card__head">
        <div>
          <h2 class="stream-card__title">Attach MCP Server Directly</h2>
          <p class="stream-card__note">Use the command below in Claude Code, or copy the JSON for another compatible MCP client.</p>
          <p class="stream-card__note">Stateless Streamable HTTP JSON-RPC 2.0 at <code>${esc(mcpEndpoint)}</code> (supports <code>2025-06-18</code> &amp; <code>2025-03-26</code>).</p>
        </div>
        <span class="licence-badge">HTTP POST</span>
      </div>
      <pre class="code-block">${esc(claudeCmd)}</pre>
      <div class="stream-card__btns">
        <button type="button" class="btn btn--ghost" data-copy-text="${esc(claudeCmd)}">${icon("copy")}<span>${esc(t.copyClaudeCli)}</span></button>
        <button type="button" class="btn btn--ghost" data-copy-text="${esc(jsonCfg)}">${icon("copy")}<span>${esc(t.copyMcpJson)}</span></button>
      </div>
      <pre class="code-block">${esc(jsonCfg)}</pre>
    </section>

    <section class="prose__sec">
      <h2 class="prose__h2">Eight Tools Exposed</h2>
      <dl class="cost-ledger">
        <div><dt><code>now_playing(region?)</code> — live track on Radio, silent film on EMPTY-V: 1948, and the active book chapter &amp; quote</dt><dd>Read-only</dd></div>
        <div><dt><code>setup_device(device, stream?, background_mode?)</code> — LAN discovery &amp; launch commands for Android TV (ADB), Chromecast, Apple TV/HomePod, Sonos/WiiM, Home Assistant, Smart TVs, and macOS/Linux/Windows CLI (with real-time 6-stage FFmpeg <code>-af</code> Background Mode)</dt><dd>10 platforms</dd></div>
        <div><dt><code>list_streams()</code> — all direct MP3, HLS, and <code>.m3u</code> feeds with codecs and LUFS loudness</dt><dd>all feeds</dd></div>
        <div><dt><code>search_archive(query, decade?, program?, limit?)</code> — search archival recordings and literary scenes</dt><dd>recordings and scenes</dd></div>
        <div><dt><code>get_schedule(hours?, program?)</code> — upcoming deterministic broadcast clock &amp; shows</dt><dd>24 / 7</dd></div>
        <div><dt><code>curate_for_activity(activity_or_mood)</code> — stream, Background Mode room preset, and shelf recommendation</dt><dd>Curator</dd></div>
        <div><dt><code>get_broadcast_receipt(date?, scope?)</code> — signed daily <code>run-receipt/v1</code> attestation metadata and Bernstein verifier URL</dt><dd>Ed25519</dd></div>
        <div><dt><code>verify_day_receipt(date?, scope?)</code> — cryptographic hash-chain and DSSE signature check against published JWKS</dt><dd>DSSE</dd></div>
      </dl>
      <p class="prose__p">Machine-readable discovery endpoints: <a href="/.well-known/mcp.json"><code>/.well-known/mcp.json</code></a>, <a href="/.well-known/agent-skills/index.json"><code>/.well-known/agent-skills/index.json</code></a>, <a href="/SKILL.md"><code>/SKILL.md</code></a>, and <a href="/llms.txt"><code>/llms.txt</code></a>.</p>
    </section>

    ${renderCc0DatasetCardHtml(t)}
  </article>`;
}

export function bindCopyActions(root, { T }) {
  if (!root || root._copyBound) return;
  root._copyBound = true;
  root.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-copy-text]");
    if (!btn) return;
    const text = btn.dataset.copyText;
    const span = btn.querySelector("span");
    const prev = span ? span.textContent : "";
    try { await navigator.clipboard.writeText(text); } catch {}
    if (span) {
      span.textContent = T().copiedUrl;
      setTimeout(() => { span.textContent = prev; }, 1600);
    }
  });
}

export function renderNotFoundHtml(lang = "en") {
  const copy = SHARED_LEGAL.notFound.locales[lang] || SHARED_LEGAL.notFound.locales.en;
  return `<section class="nf">
    ${NOT_FOUND_SVG}
    <h1 class="nf__title" id="h-notfound">${esc(copy.statement)} <span class="nf__sub">${esc(copy.question)}</span></h1>
    <p><a class="btn btn--primary" href="#air">${esc(copy.home)}</a></p>
  </section>`;
}
