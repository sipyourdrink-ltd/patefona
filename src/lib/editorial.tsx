import { createElement, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Lang } from "./usePreferences";
import { I18N } from "./i18n-full.ts";
import { UI_STATES } from "./i18n";
import edition from "../content/radio-notes.json";
import { Cc0DatasetCard } from "../views/ShowcaseView";
import streams from "../content/direct-streams.json";
import { analyticsOptedOut, maybeLoadUmami } from "./umami";
import { MCP_GUIDE_PATH } from "./spaRoutes";

const ROUTES = new Set(["air", "shelf", "find", "about", "credits", "pricing", "privacy", "terms", "showcase", "studio", "hanukkah", "streams"]);
const TAGS = new Set(["article", "a", "svg", "path", "p", "h1", "h2", "h3", "span", "div", "b", "section", "strong", "code", "em", "button", "form", "label", "input", "dl", "dt", "dd", "br", "ul", "li", "pre"]);
const ATTRIBUTE_NAMES: Record<string, string> = { class: "className", for: "htmlFor", tabindex: "tabIndex", viewbox: "viewBox", "fill-rule": "fillRule", "fill-opacity": "fillOpacity", "stroke-width": "strokeWidth", "stroke-linecap": "strokeLinecap", "stroke-linejoin": "strokeLinejoin", "stroke-miterlimit": "strokeMiterlimit", autocomplete: "autoComplete", inputmode: "inputMode" };

function internalRoute(href: string) {
  if (href === "#mcp") return MCP_GUIDE_PATH;
  const match = href.match(/^#([a-z]+)$/);
  if (match && ROUTES.has(match[1])) return `/${match[1]}`;
  return null;
}
function Glossary({ source }: { source: Element }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <span className="gloss-wrap" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
    <button type="button" className="gloss-term" aria-expanded={open} aria-describedby={id} onClick={() => setOpen((value) => !value)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>{source.querySelector("button")?.textContent}</button>
    <span className="gloss-pop" id={id} role="tooltip" hidden={!open}>{source.querySelector(".gloss-pop")?.textContent}</span>
  </span>;
}

function Subscription({ lang }: { lang: Lang }) {
  const t = I18N[lang];
  const id = useId();
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "pending" | "success" | "info" | "error">("idle");
  const [message, setMessage] = useState("");
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!event.currentTarget.reportValidity()) return;
    const local = ["localhost", "127.0.0.1", ""].includes(location.hostname) || location.port !== "";
    if (local) { setState("info"); setMessage(t.subNoop); return; }
    setState("pending"); setMessage("");
    try {
      const response = await fetch("/api/subscribe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: email.trim().toLowerCase(), lang }) });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.ok) { setState("success"); setMessage(t.subDone); setEmail(""); }
      else if (response.ok && data.status === "noop") { setState("info"); setMessage(t.subNoop); }
      else { setState("error"); setMessage(response.status === 429 ? t.subRate : response.status === 400 ? t.subInvalid : t.subErr); }
    } catch { setState("error"); setMessage(t.subErr); }
  }
  return <section className="prose-card sub-box" aria-labelledby={`${id}-title`}>
    <p className="eyebrow">{t.subEyebrow}</p><h2 className="prose__h2" id={`${id}-title`}>{t.subTitle}</h2><p className="prose__p">{t.subLead}</p>
    <form className="sub-form" onSubmit={submit}><label className="sub-form__label" htmlFor={id}>{t.subLabel}</label><div className="sub-form__row"><input id={id} aria-label={t.subLabel} name="email" type="email" autoComplete="email" inputMode="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder={t.subPh} /><button className="btn btn--primary" type="submit" disabled={state === "pending"} aria-busy={state === "pending"}>{t.subBtn}</button></div>
      {message && <p className={`sub-form__msg is-${state}`} role={state === "error" ? "alert" : "status"}>{message}</p>}
    </form>
  </section>;
}

function readPreference(key: string) {
  try { return JSON.parse(localStorage.getItem(key) ?? "null"); } catch { return null; }
}
function PrivacyControls({ lang, source }: { lang: Lang; source: Element }) {
  const t = I18N[lang];
  const [telemetry, setTelemetry] = useState(() => readPreference("patefona:telemetry"));
  // Pageviews are on for a consenting visitor until they object (Art. 21), as in the policy and the previous build.
  const [analyticsOff, setAnalyticsOff] = useState(() => analyticsOptedOut());
  const dnt = navigator.doNotTrack === "1" || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
  const notes = source.querySelectorAll(".privacy-ctl__bar .meta");
  function setChoice(key: string, value: unknown) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* memory-only when storage is blocked */ }
    maybeLoadUmami();
  }
  return <section className="prose-card privacy-ctl" aria-labelledby="h-priv-ctl">
    <div className="privacy-ctl__head"><p className="eyebrow" id="h-priv-ctl">{t.privCtlEyebrow}</p><span className="stamp" role="status">{dnt ? t.privBaseGpc : telemetry === "granted" ? t.privStatusGranted : telemetry === "declined" ? t.privStatusDeclined : t.privStatusDefault}</span></div>
    <div className="privacy-ctl__bar"><p className="meta">{notes[0]?.textContent}</p><button className="btn btn--ghost" type="button" disabled={dnt} onClick={() => { const value = telemetry === "granted" ? "declined" : "granted"; setTelemetry(value); setChoice("patefona:telemetry", value); }}>{telemetry === "granted" ? t.privBtnDisable : t.privBtnEnable}</button></div>
    <div className="privacy-ctl__head privacy-ctl__sub"><p className="eyebrow">{t.privBaseEyebrow}</p><span className="stamp" role="status">{dnt ? t.privBaseGpc : analyticsOff ? t.privBaseOff : t.privBaseOn}</span></div>
    <div className="privacy-ctl__bar"><p className="meta">{notes[1]?.textContent}</p><button className="btn btn--ghost" type="button" disabled={dnt} onClick={() => { const off = !analyticsOff; setAnalyticsOff(off); setChoice("patefona:analytics_off", off); try { if (off) localStorage.setItem("umami:disabled", "true"); else { localStorage.removeItem("umami:disabled"); localStorage.removeItem("umami.disabled"); } } catch { /* optional storage */ } maybeLoadUmami(); }}>{analyticsOff ? t.privBaseBtnOn : t.privBaseBtnOff}</button></div>
  </section>;
}

/** Only our statically bundled editorial templates enter this renderer, never fetched HTML.
 * Build-time snapshots preserve the exact approved copy. React owns every node and action.
 */
export function EditorialContent({ html, lang, radioNotes = false }: { html: string; lang: Lang; radioNotes?: boolean }) {
  const t = I18N[lang];
  const document = useMemo(() => new DOMParser().parseFromString(html, "text/html"), [html]);
  const [openPanels, setOpenPanels] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  useEffect(() => { setOpenPanels([]); setFeedback(null); }, [html]);
  useEffect(() => { if (!feedback) return; const timer = setTimeout(() => setFeedback(null), 2400); return () => clearTimeout(timer); }, [feedback]);
  async function copy(value: string) { try { await navigator.clipboard.writeText(value); setFeedback({ text: t.copiedUrl, error: false }); } catch { setFeedback({ text: UI_STATES[lang].copyFailed, error: true }); } }
  function download(id: string) {
    const item = streams.find((stream) => stream.id === id);
    if (!item) return;
    const url = URL.createObjectURL(new Blob([`#EXTM3U\n#EXTINF:-1,Patefona — ${item[lang === "ru" ? "ru" : "en"].title}\n${item.url}\n`], { type: "audio/x-mpegurl;charset=utf-8" }));
    const link = window.document.createElement("a"); link.href = url; link.download = `patefona-${item.id}.m3u`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 240);
  }
  function render(node: Node, key: number | string): ReactNode {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent;
    if (!(node instanceof Element)) return null;
    const tag = node.tagName.toLowerCase();
    if (!TAGS.has(tag)) return null;
    if (node.classList.contains("cc0-card")) {
      if (!radioNotes) return <Cc0DatasetCard lang={lang} key={key} />;
      const ru = lang === "ru";
      const count = edition.total.toLocaleString(ru ? "ru-RU" : "en-US");
      return <div key={key}>
        <section className="prose-card radio-notes-card">
          <p className="eyebrow">{ru ? "Радио · Книги и музыка" : "Radio · Books and music"}</p>
          <h2 className="prose__h2">{ru ? "Что почитать под эту музыку" : "What to read while you listen"}</h2>
          <p className="prose__p">{ru
            ? `У каждой из ${count} записей на сайте есть своя ремарка на русском и английском. «Выбор редакции» означает, что мы сами подобрали пару. Если музыку называют или исполняют в тексте, мы уточняем, что именно удалось подтвердить. В файлы CC0 ниже входят только данные библиографического указателя.`
            : `Each of the ${count} radio recordings has its own note in English and Russian. “Editor’s pick” means we paired the music with the reading. Where a text names a piece or describes a performance, we explain what the source confirms. The CC0 downloads below cover the bibliographic index only.`}</p>
          <Link className="more" to="/credits">{ru ? "Найти запись или книгу" : "Find a recording or a book"}</Link>
        </section>
        <Cc0DatasetCard lang={lang} />
      </div>;
    }
    if (node.classList.contains("sub-box")) return <Subscription lang={lang} key={key} />;
    if (node.classList.contains("privacy-ctl")) return <PrivacyControls lang={lang} source={node} key={`${key}-${lang}`} />;
    if (node.classList.contains("gloss-wrap")) return <Glossary source={node} key={key} />;
    const props: Record<string, unknown> = { key };
    for (const attr of node.attributes) {
      const name = attr.name;
      if (/^on/i.test(name) || name === "style") continue;
      if (name === "href" && /^\s*(?:javascript|data):/i.test(attr.value)) continue;
      props[ATTRIBUTE_NAMES[name] ?? name] = ["hidden", "disabled", "required", "novalidate"].includes(name) ? true : attr.value;
    }
    const children = Array.from(node.childNodes, (child, index) => render(child, `${key}-${index}`));
    if (tag === "a") {
      const route = internalRoute(node.getAttribute("href") || "");
      if (route) { delete props.href; return createElement(Link, { ...props, to: route }, children); }
    }
    if (tag === "button") {
      props.type = "button";
      const copyValue = node.getAttribute("data-copy-text") ?? node.getAttribute("data-copy-url") ?? node.getAttribute("data-copy-link");
      if (copyValue !== null) props.onClick = () => void copy(copyValue);
      const m3u = node.getAttribute("data-m3u-id");
      if (m3u) props.onClick = () => download(m3u);
      if (node.hasAttribute("data-ig-toggle")) {
        const id = node.getAttribute("aria-controls") || "";
        props["aria-expanded"] = openPanels.includes(id);
        props.onClick = () => setOpenPanels((panels) => panels.includes(id) ? panels.filter((panel) => panel !== id) : [...panels, id]);
      }
    }
    if (node.classList.contains("pass-along__panel")) props.hidden = !openPanels.includes(node.id);
    return createElement(tag, props, ["input", "br"].includes(tag) ? undefined : children);
  }
  return <>{Array.from(document.body.childNodes, (node, index) => render(node, index))}{feedback && <p className="toast" role={feedback.error ? "alert" : "status"}>{feedback.text}</p>}</>;
}
